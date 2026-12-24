import { detectSiteFromUrl, isNonProfileListingUrl, isRestrictedUrl } from '../shared/sites.ts';
import type {
  ActiveTabChangedEvent,
  BackgroundMessage,
  BackgroundResponse,
  CaptureCompletedEvent,
  ExtractedCandidate,
  OneClickCaptureRequest,
  OneClickCaptureResponse,
  PageProfileChangedEvent,
} from '../shared/types.ts';
import {
  apiCapture,
  apiExtract,
  apiGetCaptureJob,
  apiOneClickCapture,
  apiOutreach,
  apiPing,
  apiRadar,
} from './api.ts';
import { loadConfig, saveConfig } from './storage.ts';

// Automatically open the right-side Side Panel when clicking the extension toolbar icon
function configureSidePanelBehavior(): void {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
      // Ignore on unsupported environments
    });
  }
}

function setupContextMenu(): void {
  if (!chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      chrome.contextMenus.create({
        id: 'tuimao-quick-capture',
        title: '一键入库到腿毛工作台（后台自动补全）',
        contexts: ['page', 'selection', 'frame'],
      });
    });
  } catch {
    // ignore
  }
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
  setupContextMenu();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
  setupContextMenu();
});

configureSidePanelBehavior();
setupContextMenu();

function flashBadge(text: string, color: string, durationMs = 2800): void {
  if (!chrome.action?.setBadgeText) return;
  try {
    void chrome.action.setBadgeText({ text });
    void chrome.action.setBadgeBackgroundColor({ color });
    if (durationMs > 0) {
      setTimeout(() => {
        void chrome.action.setBadgeText({ text: '' });
      }, durationMs);
    }
  } catch {
    // ignore
  }
}

// Track last captured candidate per tab URL for smart incremental screenshot appending via Alt+S
const lastCaptureByUrl = new Map<string, { candidateId: number; at: number }>();

// Debounced active tab notification (500ms) so open Side Panel refreshes radar cleanly
const TAB_DEBOUNCE_MS = 500;
let tabNotifyTimer: ReturnType<typeof setTimeout> | null = null;
let pendingNotifyTabId: number | null = null;

function cancelPendingTabNotify(tabId?: number): void {
  if (tabNotifyTimer === null) return;
  if (tabId !== undefined && pendingNotifyTabId !== tabId) return;
  clearTimeout(tabNotifyTimer);
  tabNotifyTimer = null;
  pendingNotifyTabId = null;
}

function scheduleActiveTabNotify(tab: chrome.tabs.Tab | undefined): void {
  if (!tab?.id) return;
  const event: ActiveTabChangedEvent = {
    type: 'ACTIVE_TAB_CHANGED',
    tabId: tab.id,
    url: tab.url || '',
    title: tab.title || '',
  };

  cancelPendingTabNotify();
  pendingNotifyTabId = tab.id;

  tabNotifyTimer = setTimeout(() => {
    tabNotifyTimer = null;
    pendingNotifyTabId = null;
    chrome.runtime.sendMessage(event).catch(() => {
      // Side Panel is not currently open — ignore cleanly
    });
  }, TAB_DEBOUNCE_MS);
}

async function relayPageProfileChanged(
  event: PageProfileChangedEvent,
  sender: chrome.runtime.MessageSender
): Promise<void> {
  const senderTab = sender.tab;
  if (!senderTab?.id) return;

  if (!senderTab.active) {
    try {
      const activeTab = await getActiveTab();
      if (!activeTab?.id || activeTab.id !== senderTab.id) {
        return;
      }
    } catch {
      return;
    }
  }

  cancelPendingTabNotify(senderTab.id);

  const enriched: PageProfileChangedEvent = {
    ...event,
    tabId: senderTab.id,
  };

  chrome.runtime.sendMessage(enriched).catch(() => {
    // Side Panel is not currently open — ignore cleanly
  });
}

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const tab = await chrome.tabs.get(tabId);
    scheduleActiveTabNotify(tab);
  } catch {
    // Tab may have closed immediately
  }
});

chrome.tabs.onUpdated.addListener((_tabId, changeInfo, tab) => {
  if (!tab.active) return;
  if (changeInfo.status === 'complete' || typeof changeInfo.url === 'string') {
    scheduleActiveTabNotify(tab);
  }
});

async function getActiveTab(): Promise<chrome.tabs.Tab | null> {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true });
  return tabs[0] ?? null;
}

async function extractFromTab(tab: chrome.tabs.Tab): Promise<BackgroundResponse<ExtractedCandidate>> {
  if (!tab?.id) {
    return { ok: false, code: 'RESTRICTED_PAGE', error: '未检测到当前活跃标签页' };
  }

  if (isRestrictedUrl(tab.url)) {
    return {
      ok: false,
      code: 'RESTRICTED_PAGE',
      error: '当前为浏览器系统页，不支持采集，请切换到招聘网站或学者主页',
    };
  }

  const sendExtract = async (): Promise<BackgroundResponse<ExtractedCandidate>> => {
    const resp = (await chrome.tabs.sendMessage(tab.id!, {
      type: 'EXTRACT_PAGE',
    })) as BackgroundResponse<ExtractedCandidate> | undefined;
    if (!resp) {
      return { ok: false, code: 'UNKNOWN', error: '页面未返回提取结果，请刷新页面后重试' };
    }
    return resp;
  };

  try {
    return await sendExtract();
  } catch {
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['content.js'],
      });
      return await sendExtract();
    } catch (injectErr) {
      const reason = injectErr instanceof Error ? injectErr.message : '';
      return {
        ok: false,
        code: 'RESTRICTED_PAGE',
        error: reason
          ? `无法读取当前页面内容（${reason}），将尝试自动截屏采集`
          : '无法读取当前页面内容，将尝试自动截屏采集',
      };
    }
  }
}

async function extractFromActiveTab(): Promise<BackgroundResponse<ExtractedCandidate>> {
  const tab = await getActiveTab();
  if (!tab) return { ok: false, code: 'RESTRICTED_PAGE', error: '未检测到当前活跃标签页' };
  return extractFromTab(tab);
}

async function cropScreenshotDataUrl(
  dataUrl: string,
  rect: { x: number; y: number; w: number; h: number }
): Promise<string> {
  if (typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') {
    return dataUrl;
  }
  try {
    if (rect.w < 0.15 || rect.h < 0.2 || (rect.w > 0.94 && rect.h > 0.94)) {
      return dataUrl;
    }
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bitmap = await createImageBitmap(blob);
    const sx = Math.max(0, Math.round(rect.x * bitmap.width));
    const sy = Math.max(0, Math.round(rect.y * bitmap.height));
    const sw = Math.max(1, Math.min(bitmap.width - sx, Math.round(rect.w * bitmap.width)));
    const sh = Math.max(1, Math.min(bitmap.height - sy, Math.round(rect.h * bitmap.height)));
    if (sw < 200 || sh < 200) {
      bitmap.close?.();
      return dataUrl;
    }
    const canvas = new OffscreenCanvas(sw, sh);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      bitmap.close?.();
      return dataUrl;
    }
    ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
    bitmap.close?.();
    const outBlob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
    const buf = new Uint8Array(await outBlob.arrayBuffer());
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) {
      bin += String.fromCharCode(...buf.subarray(i, i + chunk));
    }
    return `data:image/jpeg;base64,${btoa(bin)}`;
  } catch {
    return dataUrl;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFrameSignature(dataUrl: string): string {
  const len = dataUrl.length;
  if (len <= 256) return `${len}:${dataUrl}`;
  const mid = Math.floor(len / 2);
  return `${len}:${dataUrl.slice(64, 160)}:${dataUrl.slice(mid, mid + 96)}:${dataUrl.slice(len - 96)}`;
}

type CaptureMethod = 'canvas_direct' | 'scroll_capture' | 'single_viewport';

async function captureFullResumeScreenshots(
  tab: chrome.tabs.Tab,
  opts?: { allowFullCapture?: boolean }
): Promise<BackgroundResponse<{ imageDataUrls: string[]; captureMethod: CaptureMethod }>> {
  if (isRestrictedUrl(tab.url)) {
    return {
      ok: false,
      code: 'RESTRICTED_PAGE',
      error: '浏览器系统页不支持截屏采集，请切换到候选人简历页面',
    };
  }

  const allowFullCapture = opts?.allowFullCapture !== false;
  let cropRect: { x: number; y: number; w: number; h: number } | null = null;
  let mode: CaptureMethod = 'single_viewport';
  let steps: number[] = [];

  if (tab.id) {
    try {
      const prep = (await chrome.tabs.sendMessage(tab.id, {
        type: 'PREPARE_SCREENSHOT_CAPTURE',
        allowFullCapture,
      })) as
        | {
            ok?: boolean;
            mode?: CaptureMethod;
            slices?: string[];
            steps?: number[];
            rect?: { x: number; y: number; w: number; h: number } | null;
          }
        | undefined;

      if (prep?.rect) cropRect = prep.rect;

      // Strategy 1 succeeded: zero-scroll direct <canvas> pixel slices
      if (prep?.mode === 'canvas_direct' && Array.isArray(prep.slices) && prep.slices.length > 0) {
        return {
          ok: true,
          data: {
            imageDataUrls: prep.slices.slice(0, 8),
            captureMethod: 'canvas_direct',
          },
        };
      }

      if (prep?.mode === 'scroll_capture' && Array.isArray(prep.steps) && prep.steps.length > 1) {
        mode = 'scroll_capture';
        steps = prep.steps.slice(0, 8);
      }
    } catch {
      // Content script may not be loaded on this page — capture single viewport cleanly
    }
  }

  const MIN_CAPTURE_INTERVAL_MS = 560; // Keep safely below Chrome's 2 calls/sec quota
  let lastCaptureAt = 0;

  const grabCroppedFrame = async (rectOverride?: { x: number; y: number; w: number; h: number } | null) => {
    const elapsed = Date.now() - lastCaptureAt;
    if (lastCaptureAt > 0 && elapsed < MIN_CAPTURE_INTERVAL_MS) {
      await sleep(MIN_CAPTURE_INTERVAL_MS - elapsed);
    }
    const rawDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'jpeg',
      quality: 90,
    });
    lastCaptureAt = Date.now();
    if (!rawDataUrl) return '';
    const r = rectOverride ?? cropRect;
    return r ? await cropScreenshotDataUrl(rawDataUrl, r) : rawDataUrl;
  };

  try {
    // Strategy 2: step through scrollable resume container from top to bottom
    if (mode === 'scroll_capture' && tab.id && steps.length > 1) {
      const captured: string[] = [];
      const seenSigs = new Set<string>();

      for (let i = 0; i < steps.length; i++) {
        flashBadge(`${i + 1}/${steps.length}`, '#2563eb', 0);

        let stepRect = cropRect;
        // Step 0 was already scrolled into position during PREPARE_SCREENSHOT_CAPTURE
        if (i > 0) {
          try {
            const sr = (await chrome.tabs.sendMessage(tab.id, {
              type: 'SCROLL_CAPTURE_STEP',
              targetTop: steps[i],
            })) as { ok?: boolean; rect?: { x: number; y: number; w: number; h: number } | null } | undefined;
            if (!sr?.ok) break;
            if (sr.rect) stepRect = sr.rect;
          } catch {
            break;
          }
        }

        const frame = await grabCroppedFrame(stepRect);
        if (!frame) continue;
        const sig = getFrameSignature(frame);
        if (seenSigs.has(sig)) {
          // Scroll didn't advance the visual viewport (hit bottom / scroll locked) — stop cleanly
          if (i >= 1) break;
          continue;
        }
        seenSigs.add(sig);
        captured.push(frame);
      }

      if (captured.length > 0) {
        return {
          ok: true,
          data: {
            imageDataUrls: captured,
            captureMethod: captured.length > 1 ? 'scroll_capture' : 'single_viewport',
          },
        };
      }
    }

    // Fallback: single cropped viewport screenshot
    const single = await grabCroppedFrame(cropRect);
    if (!single) {
      return { ok: false, code: 'UNKNOWN', error: '截屏失败，请确保当前标签页可见' };
    }
    return { ok: true, data: { imageDataUrls: [single], captureMethod: 'single_viewport' } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '截屏失败';
    return {
      ok: false,
      code: 'UNKNOWN',
      error: `截屏失败：${msg}`,
    };
  } finally {
    if (tab.id) {
      chrome.tabs.sendMessage(tab.id, { type: 'RESTORE_AFTER_SCREENSHOT' }).catch(() => {});
    }
  }
}

async function captureActiveTabScreenshot(): Promise<BackgroundResponse<{ imageDataUrl: string }>> {
  const tab = await getActiveTab();
  if (!tab) {
    return { ok: false, code: 'RESTRICTED_PAGE', error: '未检测到当前活跃标签页' };
  }
  const res = await captureFullResumeScreenshots(tab, { allowFullCapture: false });
  if (!res.ok) return res;
  return { ok: true, data: { imageDataUrl: res.data.imageDataUrls[0] } };
}

function buildOneClickRequestKey(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Unified background 1-click capture pipeline (invoked by Alt+S hotkey, context menu,
 * in-page floating capsule, or slim Side Panel).
 * Decoupled from Side Panel lifecycle — switching tabs or closing panel NEVER cancels it!
 */
async function performOneClickCapture(opts: {
  tab?: chrome.tabs.Tab | null;
  candidate?: ExtractedCandidate;
  appendToCandidateId?: number;
  mergeTargetId?: number;
  autoCheckin?: boolean;
  allowSmartAppend?: boolean;
}): Promise<BackgroundResponse<OneClickCaptureResponse>> {
  const config = await loadConfig();
  if (!config.token) {
    flashBadge('!', '#e11d48', 3000);
    return {
      ok: false,
      code: 'UNAUTHORIZED',
      error: '请先打开腿毛工作台（http://127.0.0.1:3888）自动配对，或在侧边栏填写 Token',
    };
  }

  const tab = opts.tab ?? (await getActiveTab());
  if (!tab) {
    return { ok: false, code: 'RESTRICTED_PAGE', error: '未检测到当前活跃标签页' };
  }

  flashBadge('…', '#2563eb', 0);

  let cand = opts.candidate;
  if (!cand) {
    const extRes = await extractFromTab(tab);
    if (extRes.ok) cand = extRes.data;
  }

  const url = cand?.url || tab.url || '';
  const isAppendExplicit = Boolean(opts.appendToCandidateId);
  let appendTargetId = opts.appendToCandidateId;

  // Guard against accidental Option+S / context-menu / capsule capture on search/feed/messaging listing pages
  const detectedSite = detectSiteFromUrl(url, cand?.siteId === 'linkedin' ? 'linkedin' : null);
  const effectiveSiteId = cand?.siteId || detectedSite.siteId;
  if (!appendTargetId && isNonProfileListingUrl(url, effectiveSiteId) && !cand?.hasLargeCanvas) {
    flashBadge('×', '#d97706', 2800);
    return {
      ok: false,
      code: 'RESTRICTED_PAGE',
      error: `当前为${detectedSite.shortLabel}列表/搜索页，请打开具体候选人详情页后再入库`,
    };
  }

  // Smart append: if user presses Alt+S again on the exact same URL within 3 minutes and
  // the page is a Canvas/image resume, automatically attach the scrolled screenshot to the same candidate!
  if (!appendTargetId && opts.allowSmartAppend && url) {
    const recent = lastCaptureByUrl.get(url);
    const isVisualPage =
      !cand || cand.readability !== 'readable' || Boolean(cand.hasLargeCanvas);
    if (recent && Date.now() - recent.at < 3 * 60 * 1000 && isVisualPage) {
      appendTargetId = recent.candidateId;
    }
  }

  // Automatically grab a cropped viewport screenshot when DOM isn't cleanly readable, has a large Canvas (hybrid BOSS resumes!), when appending, or when extraction failed
  const needScreenshot =
    Boolean(appendTargetId) ||
    isAppendExplicit ||
    !cand ||
    cand.readability !== 'readable' ||
    Boolean(cand.hasLargeCanvas) ||
    Boolean(cand.fontObfuscationDetected) ||
    cand.raw_text.trim().length < 500;

  let shotDataUrls: string[] = [];
  let captureMethod: CaptureMethod | undefined;
  if (needScreenshot) {
    const shotRes = await captureFullResumeScreenshots(tab, {
      allowFullCapture: !isAppendExplicit,
    });
    if (shotRes.ok) {
      shotDataUrls = shotRes.data.imageDataUrls;
      captureMethod = shotRes.data.captureMethod;
    }
  }

  const payload: OneClickCaptureRequest = {
    request_key: buildOneClickRequestKey(appendTargetId ? 'append' : 'oc'),
    url,
    pageTitle: cand?.pageTitle || tab.title || '',
    source: cand?.source || '',
    channel: cand?.channel,
    raw_text: cand?.raw_text || '',
    fontObfuscationDetected: cand?.fontObfuscationDetected,
    hasLargeCanvas: cand?.hasLargeCanvas,
    preferVision: needScreenshot,
    imageDataUrls: shotDataUrls.length > 0 ? shotDataUrls : undefined,
    mergeTargetId: opts.mergeTargetId,
    appendToCandidateId: appendTargetId,
    autoCheckin: opts.autoCheckin !== false,
    data: cand
      ? {
          name: cand.name || undefined,
          phone: cand.phone || undefined,
          email: cand.email || undefined,
          wechat: cand.wechat || undefined,
          university: cand.university || undefined,
          current_company: cand.current_company || undefined,
          current_title: cand.current_title || undefined,
          highest_degree: cand.degree || undefined,
          work_years: cand.work_years ?? undefined,
          overseas_years: cand.overseas_years ?? undefined,
          age: cand.age ?? undefined,
          gender: cand.gender || undefined,
          expected_salary: cand.expected_salary || undefined,
          location: cand.location || undefined,
          notes: cand.summary || undefined,
        }
      : undefined,
  };

  const res = await apiOneClickCapture(config, payload);
  if (!res.ok) {
    flashBadge('!', '#e11d48', 3500);
    return res;
  }

  if (res.data.candidate?.id && url) {
    lastCaptureByUrl.set(url, { candidateId: res.data.candidate.id, at: Date.now() });
  }

  flashBadge('✓', '#059669', 2600);

  const payloadOut: OneClickCaptureResponse = captureMethod
    ? { ...res.data, captureMethod }
    : res.data;

  const event: CaptureCompletedEvent = {
    type: 'CAPTURE_COMPLETED',
    url,
    result: payloadOut,
  };
  chrome.runtime.sendMessage(event).catch(() => {});
  if (tab.id) {
    chrome.tabs.sendMessage(tab.id, event).catch(() => {});
  }

  return { ok: true, data: payloadOut };
}

if (chrome.commands?.onCommand) {
  chrome.commands.onCommand.addListener((command) => {
    if (command === 'quick-capture-candidate') {
      void performOneClickCapture({ allowSmartAppend: true, autoCheckin: true });
    }
  });
}

if (chrome.contextMenus?.onClicked) {
  chrome.contextMenus.onClicked.addListener((_info, tab) => {
    void performOneClickCapture({ tab: tab ?? null, allowSmartAppend: true, autoCheckin: true });
  });
}

async function handleMessage(
  message: BackgroundMessage,
  sender: chrome.runtime.MessageSender
): Promise<BackgroundResponse<unknown>> {
  switch (message.type) {
    case 'GET_CONFIG': {
      const config = await loadConfig();
      return { ok: true, data: config };
    }

    case 'SAVE_CONFIG': {
      const saved = await saveConfig(message.config);
      return { ok: true, data: saved };
    }

    case 'PAIR_FROM_WORKBENCH': {
      const existing = await loadConfig();
      if (existing.token && !message.force) {
        return { ok: true, data: existing };
      }
      const nextCfg = {
        apiBase: message.apiBase || existing.apiBase || 'http://127.0.0.1:3888',
        token: message.token,
      };
      const ping = await apiPing(nextCfg);
      if (!ping.ok) return ping;
      const saved = await saveConfig(nextCfg);
      flashBadge('连', '#059669', 2000);
      return { ok: true, data: saved };
    }

    case 'API_PING': {
      const config = message.configOverride ?? (await loadConfig());
      return apiPing(config);
    }

    case 'API_RADAR': {
      const config = await loadConfig();
      let payload = message.payload;
      const hasIdentityClue = Boolean(
        payload.name || payload.phone || payload.email || payload.wechat
      );
      if (!payload.headerImageDataUrl && !hasIdentityClue) {
        try {
          const tab = sender.tab ?? (await getActiveTab());
          if (tab?.id && !isRestrictedUrl(tab.url)) {
            const resp = (await chrome.tabs.sendMessage(tab.id, {
              type: 'GET_CANVAS_HEADER_STRIP',
            })) as { ok?: boolean; headerImageDataUrl?: string | null } | undefined;
            if (resp?.ok && resp.headerImageDataUrl) {
              payload = { ...payload, headerImageDataUrl: resp.headerImageDataUrl };
            }
          }
        } catch {
          // ignore cleanly if tab has no content script
        }
      }
      return apiRadar(config, payload);
    }

    case 'API_EXTRACT': {
      const config = await loadConfig();
      return apiExtract(config, message.payload);
    }

    case 'API_CAPTURE': {
      const config = await loadConfig();
      return apiCapture(config, message.payload);
    }

    case 'API_ONE_CLICK_CAPTURE': {
      const config = await loadConfig();
      return apiOneClickCapture(config, message.payload);
    }

    case 'API_GET_CAPTURE_JOB': {
      const config = await loadConfig();
      return apiGetCaptureJob(config, message.jobId);
    }

    case 'CAPSULE_ONE_CLICK_CAPTURE': {
      return performOneClickCapture({
        tab: sender.tab ?? null,
        candidate: message.candidate,
        appendToCandidateId: message.appendToCandidateId,
        mergeTargetId: message.mergeTargetId,
        autoCheckin: message.autoCheckin,
        allowSmartAppend: false,
      });
    }

    case 'API_OUTREACH': {
      const config = await loadConfig();
      return apiOutreach(config, message.payload);
    }

    case 'OPEN_SIDE_PANEL': {
      if (chrome.sidePanel?.open && sender.tab?.id) {
        try {
          await chrome.sidePanel.open({ tabId: sender.tab.id });
          return { ok: true, data: { opened: true } };
        } catch (err) {
          return { ok: false, error: err instanceof Error ? err.message : '无法打开侧边栏' };
        }
      }
      return { ok: false, error: '当前浏览器不支持编程打开侧边栏' };
    }

    case 'OPEN_URL': {
      if (message.url && chrome.tabs?.create) {
        await chrome.tabs.create({ url: message.url });
        return { ok: true, data: { opened: true } };
      }
      return { ok: false, error: '无效链接' };
    }

    case 'EXTRACT_ACTIVE_TAB': {
      return extractFromActiveTab();
    }

    case 'CAPTURE_SCREENSHOT': {
      return captureActiveTabScreenshot();
    }

    default:
      return { ok: false, code: 'UNKNOWN', error: '未知消息类型' };
  }
}

chrome.runtime.onMessage.addListener(
  (message: BackgroundMessage | PageProfileChangedEvent, sender, sendResponse) => {
    if (!message || typeof message !== 'object' || !('type' in message)) {
      return false;
    }

    if (message.type === 'PAGE_PROFILE_CHANGED') {
      if (sender.tab?.id) {
        void relayPageProfileChanged(message, sender);
      }
      return false;
    }

    const handledTypes = new Set<string>([
      'GET_CONFIG',
      'SAVE_CONFIG',
      'PAIR_FROM_WORKBENCH',
      'API_PING',
      'API_RADAR',
      'API_EXTRACT',
      'API_CAPTURE',
      'API_ONE_CLICK_CAPTURE',
      'API_GET_CAPTURE_JOB',
      'CAPSULE_ONE_CLICK_CAPTURE',
      'API_OUTREACH',
      'OPEN_SIDE_PANEL',
      'OPEN_URL',
      'EXTRACT_ACTIVE_TAB',
      'CAPTURE_SCREENSHOT',
    ]);
    if (!handledTypes.has(message.type)) {
      return false;
    }

    handleMessage(message as BackgroundMessage, sender)
      .then((result) => sendResponse(result))
      .catch((err) => {
        const msg = err instanceof Error ? err.message : '后台服务异常';
        sendResponse({ ok: false, code: 'UNKNOWN', error: msg });
      });

    return true;
  }
);
