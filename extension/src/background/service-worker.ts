import { isRestrictedUrl } from '../shared/sites.ts';
import type {
  ActiveTabChangedEvent,
  BackgroundMessage,
  BackgroundResponse,
  ExtractedCandidate,
  PageProfileChangedEvent,
} from '../shared/types.ts';
import { apiCapture, apiOutreach, apiPing, apiRadar } from './api.ts';
import { loadConfig, saveConfig } from './storage.ts';

// Automatically open the right-side Side Panel when clicking the extension toolbar icon
function configureSidePanelBehavior(): void {
  if (chrome.sidePanel?.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {
      // Ignore on unsupported environments
    });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
});

configureSidePanelBehavior();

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

  // Only forward SPA profile changes from the currently active tab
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

  // Suppress redundant pending ACTIVE_TAB_CHANGED for the same tab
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

async function extractFromActiveTab(): Promise<BackgroundResponse<ExtractedCandidate>> {
  const tab = await getActiveTab();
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
    // Content script not yet injected (e.g., non-predeclared domain or pre-existing tab)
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
          ? `无法读取当前页面内容（${reason}），可尝试使用「截屏视觉解析」或刷新页面`
          : '无法读取当前页面内容，可尝试使用「截屏视觉解析」模式',
      };
    }
  }
}

async function captureActiveTabScreenshot(): Promise<BackgroundResponse<{ imageDataUrl: string }>> {
  const tab = await getActiveTab();
  if (!tab) {
    return { ok: false, code: 'RESTRICTED_PAGE', error: '未检测到当前活跃标签页' };
  }
  if (isRestrictedUrl(tab.url)) {
    return {
      ok: false,
      code: 'RESTRICTED_PAGE',
      error: '浏览器系统页不支持截屏采集，请切换到候选人简历页面',
    };
  }

  try {
    const imageDataUrl = await chrome.tabs.captureVisibleTab(tab.windowId, {
      format: 'png',
    });
    if (!imageDataUrl) {
      return { ok: false, code: 'UNKNOWN', error: '截屏失败，请确保当前标签页可见' };
    }
    return { ok: true, data: { imageDataUrl } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : '截屏失败';
    return {
      ok: false,
      code: 'UNKNOWN',
      error: `截屏失败：${msg}。请先点击扩展图标激活当前页面权限后再试`,
    };
  }
}

async function handleMessage(message: BackgroundMessage): Promise<BackgroundResponse<unknown>> {
  switch (message.type) {
    case 'GET_CONFIG': {
      const config = await loadConfig();
      return { ok: true, data: config };
    }

    case 'SAVE_CONFIG': {
      const saved = await saveConfig(message.config);
      return { ok: true, data: saved };
    }

    case 'API_PING': {
      const config = message.configOverride ?? (await loadConfig());
      return apiPing(config);
    }

    case 'API_RADAR': {
      const config = await loadConfig();
      return apiRadar(config, message.payload);
    }

    case 'API_CAPTURE': {
      const config = await loadConfig();
      return apiCapture(config, message.payload);
    }

    case 'API_OUTREACH': {
      const config = await loadConfig();
      return apiOutreach(config, message.payload);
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
      // Only relay messages originating from a content script tab (not our own re-broadcast)
      if (sender.tab?.id) {
        void relayPageProfileChanged(message, sender);
      }
      return false;
    }

    // Only handle messages directed to background
    const handledTypes = new Set<string>([
      'GET_CONFIG',
      'SAVE_CONFIG',
      'API_PING',
      'API_RADAR',
      'API_CAPTURE',
      'API_OUTREACH',
      'EXTRACT_ACTIVE_TAB',
      'CAPTURE_SCREENSHOT',
    ]);
    if (!handledTypes.has(message.type)) {
      return false;
    }

    handleMessage(message)
      .then((result) => sendResponse(result))
      .catch((err) => {
        const msg = err instanceof Error ? err.message : '后台服务异常';
        sendResponse({ ok: false, code: 'UNKNOWN', error: msg });
      });

    return true; // keep async message channel open
  }
);
