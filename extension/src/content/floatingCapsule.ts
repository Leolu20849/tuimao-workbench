/**
 * Lightweight, zero-interference in-page floating capsule (Shadow DOM isolated).
 *
 * Inspired by twenty-crm-extension & goodhr 1.0.4:
 * - Shows instant 0-token dedup / 180-day collision status + top match score right on the page
 * - Lets recruiters 1-click save to formal `candidates` table in <0.3s without opening Side Panel
 * - Supports incremental "+补拍" for long Canvas resumes and detached background enrichment status
 * - Never mutates business DOM, never auto-scrolls, never auto-clicks
 */
import { getWorkbenchCandidateUrl, isNonProfileListingUrl } from '../shared/sites.ts';
import type {
  BackgroundResponse,
  CaptureJobStatus,
  ExtensionConfig,
  ExtractedCandidate,
  OneClickCaptureResponse,
  RadarResponse,
} from '../shared/types.ts';
import { extractCandidateFromPage } from './extractor.ts';
import { getCanvasHeaderChecksum, tryDirectCanvasHeaderStrip } from './fullCapture.ts';

const HOST_ID = 'tuimao-capsule-host';
const POS_KEY = 'tuimao_capsule_pos';

interface CapsuleState {
  visible: boolean;
  minimized: boolean;
  paired: boolean;
  apiBase: string;
  loadingRadar: boolean;
  capturing: boolean;
  error: string | null;
  candidate: ExtractedCandidate | null;
  radar: RadarResponse | null;
  capturedId: number | null;
  capturedName: string;
  capturedAction: 'created' | 'merged' | 'appended' | null;
  enrichStatus: '' | 'queued' | 'running' | 'done' | 'failed';
  enrichError: string;
  activeJobId: number | null;
  screenshotCount: number;
  checkinUpdated: boolean;
}

function sendMsg<T>(msg: unknown): Promise<BackgroundResponse<T>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(msg, (resp: BackgroundResponse<T> | undefined) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message || '通信失败' });
          return;
        }
        resolve(resp ?? { ok: false, error: '后台无响应' });
      });
    } catch (err) {
      resolve({ ok: false, error: err instanceof Error ? err.message : '插件上下文已失效' });
    }
  });
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const CAPSULE_CSS = `
  :host {
    all: initial;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
    font-size: 12px;
    line-height: 1.4;
    color: #0f172a;
  }
  .wrap {
    position: fixed;
    right: 20px;
    bottom: 24px;
    z-index: 2147483645;
    user-select: none;
  }
  .pill {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px 7px 9px;
    background: rgba(255, 255, 255, 0.96);
    backdrop-filter: blur(12px);
    -webkit-backdrop-filter: blur(12px);
    border: 1px solid rgba(15, 23, 42, 0.12);
    border-radius: 999px;
    box-shadow: 0 10px 28px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.06);
    max-width: 520px;
    transition: border-color 0.18s ease, box-shadow 0.18s ease;
  }
  .pill.tone-green { border-color: rgba(16, 185, 129, 0.45); }
  .pill.tone-yellow { border-color: rgba(245, 158, 11, 0.55); }
  .pill.tone-red { border-color: rgba(225, 29, 72, 0.55); background: rgba(255, 241, 242, 0.97); }
  .pill.tone-saved { border-color: rgba(16, 185, 129, 0.55); background: rgba(236, 253, 245, 0.97); }
  .drag {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: grab;
    width: 22px;
    height: 22px;
    border-radius: 999px;
    color: #fff;
    font-weight: 700;
    font-size: 11px;
    flex-shrink: 0;
  }
  .drag:active { cursor: grabbing; }
  .dot-green { background: #10b981; }
  .dot-yellow { background: #f59e0b; }
  .dot-red { background: #e11d48; }
  .dot-slate { background: #475569; }
  .dot-blue { background: #2563eb; }
  .info {
    display: flex;
    flex-direction: column;
    min-width: 0;
    max-width: 210px;
  }
  .title {
    font-size: 12px;
    font-weight: 600;
    color: #0f172a;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .sub {
    font-size: 10.5px;
    color: #64748b;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tone-red .sub { color: #be123c; }
  .tone-saved .sub { color: #047857; }
  .actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }
  button {
    font-family: inherit;
    font-size: 11.5px;
    font-weight: 600;
    border-radius: 999px;
    border: 1px solid transparent;
    padding: 5px 10px;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 0.14s ease, transform 0.1s ease, opacity 0.14s ease;
  }
  button:active { transform: scale(0.97); }
  button:disabled { opacity: 0.55; cursor: default; }
  .btn-primary {
    background: #0f172a;
    color: #ffffff;
  }
  .btn-primary:hover:not(:disabled) { background: #1e293b; }
  .btn-emerald {
    background: #059669;
    color: #ffffff;
  }
  .btn-emerald:hover:not(:disabled) { background: #047857; }
  .btn-amber {
    background: #d97706;
    color: #ffffff;
  }
  .btn-amber:hover:not(:disabled) { background: #b45309; }
  .btn-ghost {
    background: rgba(15, 23, 42, 0.05);
    color: #334155;
    padding: 5px 8px;
  }
  .btn-ghost:hover:not(:disabled) { background: rgba(15, 23, 42, 0.1); }
  .btn-icon {
    width: 22px;
    height: 22px;
    padding: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 999px;
    background: transparent;
    color: #94a3b8;
    font-size: 14px;
    font-weight: 500;
  }
  .btn-icon:hover { background: rgba(15, 23, 42, 0.07); color: #334155; }
  .fab {
    width: 34px;
    height: 34px;
    border-radius: 999px;
    background: #0f172a;
    color: #fff;
    border: 2px solid #fff;
    box-shadow: 0 8px 20px rgba(15, 23, 42, 0.2);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-size: 12px;
    font-weight: 700;
    cursor: pointer;
  }
  .fab.dot-green { background: #059669; }
  .fab.dot-yellow { background: #d97706; }
  .fab.dot-red { background: #e11d48; }
`;

export class FloatingCapsuleController {
  private doc: Document;
  private win: Window;
  private host: HTMLDivElement | null = null;
  private wrap: HTMLDivElement | null = null;
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private radarSeq = 0;
  private dismissedFingerprint = '';
  private lastFingerprint = '';
  private pos: { right?: number; bottom?: number; left?: number; top?: number } | null = null;

  private state: CapsuleState = {
    visible: false,
    minimized: false,
    paired: false,
    apiBase: 'http://127.0.0.1:3888',
    loadingRadar: false,
    capturing: false,
    error: null,
    candidate: null,
    radar: null,
    capturedId: null,
    capturedName: '',
    capturedAction: null,
    enrichStatus: '',
    enrichError: '',
    activeJobId: null,
    screenshotCount: 0,
    checkinUpdated: false,
  };

  constructor(doc: Document, win: Window) {
    this.doc = doc;
    this.win = win;
    this.loadPosition();
  }

  private loadPosition() {
    try {
      chrome.storage?.local?.get(POS_KEY, (res) => {
        const saved = res?.[POS_KEY];
        if (saved && typeof saved === 'object') {
          this.pos = saved as typeof this.pos;
          this.applyPosition();
        }
      });
    } catch {
      // ignore
    }
  }

  private savePosition() {
    if (!this.pos) return;
    try {
      chrome.storage?.local?.set({ [POS_KEY]: this.pos });
    } catch {
      // ignore
    }
  }

  private ensureMounted() {
    if (this.host && this.doc.documentElement.contains(this.host)) return;
    if (!this.doc.body) return;
    const host = this.doc.createElement('div');
    host.id = HOST_ID;
    const shadow = host.attachShadow({ mode: 'open' });
    const style = this.doc.createElement('style');
    style.textContent = CAPSULE_CSS;
    const wrap = this.doc.createElement('div');
    wrap.className = 'wrap';
    shadow.appendChild(style);
    shadow.appendChild(wrap);
    this.doc.documentElement.appendChild(host);
    this.host = host;
    this.wrap = wrap;
    this.applyPosition();
  }

  private applyPosition() {
    if (!this.wrap || !this.pos) return;
    const vw = this.win.innerWidth || 1280;
    const vh = this.win.innerHeight || 800;
    if (typeof this.pos.left === 'number' && typeof this.pos.top === 'number') {
      const left = Math.max(8, Math.min(vw - 80, this.pos.left));
      const top = Math.max(8, Math.min(vh - 48, this.pos.top));
      this.wrap.style.left = `${left}px`;
      this.wrap.style.top = `${top}px`;
      this.wrap.style.right = 'auto';
      this.wrap.style.bottom = 'auto';
    }
  }

  private stopPolling() {
    if (this.pollTimer !== null) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  public setTemporarilyHidden(hidden: boolean) {
    if (!this.host) return;
    if (hidden) {
      this.host.style.visibility = 'hidden';
      this.host.style.opacity = '0';
    } else {
      this.host.style.visibility = 'visible';
      this.host.style.opacity = '1';
    }
  }

  private startPollingJob(jobId: number) {
    this.stopPolling();
    let attempts = 0;
    this.pollTimer = setInterval(async () => {
      attempts++;
      if (attempts > 45) {
        this.stopPolling();
        return;
      }
      const res = await sendMsg<CaptureJobStatus>({
        type: 'API_GET_CAPTURE_JOB',
        jobId,
      });
      if (!res.ok) return;
      if (this.state.activeJobId !== jobId) return;
      const st = res.data.status;
      if (st === 'done') {
        this.state.enrichStatus = 'done';
        this.state.enrichError = res.data.error_message || res.data.enrich_error || '';
        if (res.data.candidate_id) this.state.capturedId = res.data.candidate_id;
        if (res.data.action) this.state.capturedAction = res.data.action;
        if (res.data.candidate_name) this.state.capturedName = res.data.candidate_name;
        this.state.screenshotCount = res.data.screenshot_count || this.state.screenshotCount;
        this.stopPolling();
        this.render();
      } else if (st === 'failed') {
        this.state.enrichStatus = 'failed';
        this.state.enrichError = res.data.error_message || '补全失败';
        this.stopPolling();
        this.render();
      } else {
        this.state.enrichStatus = st;
        this.render();
      }
    }, 2500);
  }

  public async scanAndShow(opts?: { force?: boolean; fingerprint?: string }) {
    const seq = ++this.radarSeq;
    const cfgRes = await sendMsg<ExtensionConfig>({ type: 'GET_CONFIG' });
    if (seq !== this.radarSeq) return;
    if (!cfgRes.ok || !cfgRes.data?.token) {
      this.state.paired = false;
      this.state.visible = false;
      this.render();
      return;
    }
    this.state.paired = true;
    this.state.apiBase = cfgRes.data.apiBase || 'http://127.0.0.1:3888';

    let extracted: ExtractedCandidate;
    try {
      extracted = await extractCandidateFromPage(this.doc, this.win, opts?.fingerprint);
    } catch {
      return;
    }
    if (seq !== this.radarSeq) return;

    const canvasSig = extracted.hasLargeCanvas ? getCanvasHeaderChecksum(this.doc, this.win) : '';
    const fp = `${extracted.fingerprint || `${extracted.url}||${extracted.name}`}${canvasSig ? `||c:${canvasSig}` : ''}`;
    const isDifferentProfile = Boolean(fp && fp !== this.lastFingerprint);
    if (!opts?.force && !isDifferentProfile && this.state.radar) {
      return;
    }

    // Never auto-show floating capsule on non-profile listing/search/feed pages (unless a Canvas resume modal is open)
    if (isNonProfileListingUrl(extracted.url, extracted.siteId) && !extracted.hasLargeCanvas) {
      this.state.visible = false;
      this.render();
      return;
    }

    // Only auto-show when the page looks like a candidate profile / resume / canvas / pdf
    const shouldShow =
      Boolean(extracted.name) ||
      Boolean(extracted.phone) ||
      Boolean(extracted.email) ||
      Boolean(extracted.hasLargeCanvas) ||
      extracted.readability === 'obfuscated' ||
      extracted.readability === 'readable' && extracted.raw_text.length >= 120;

    if (!shouldShow && !opts?.force) {
      this.state.visible = false;
      this.render();
      return;
    }

    this.lastFingerprint = fp;
    if (isDifferentProfile) {
      this.stopPolling();
      this.state.capturedId = null;
      this.state.capturedName = '';
      this.state.capturedAction = null;
      this.state.enrichStatus = '';
      this.state.enrichError = '';
      this.state.activeJobId = null;
      this.state.screenshotCount = 0;
      this.state.checkinUpdated = false;
      this.state.error = null;
      this.state.minimized = fp === this.dismissedFingerprint;
    }

    this.state.candidate = extracted;
    this.state.visible = true;
    this.state.loadingRadar = true;
    this.render();

    const needHeaderStrip =
      Boolean(extracted.hasLargeCanvas) &&
      !extracted.name &&
      !extracted.phone &&
      !extracted.email &&
      !extracted.wechat;
    const headerImageDataUrl = needHeaderStrip
      ? tryDirectCanvasHeaderStrip(this.doc, this.win) || undefined
      : undefined;

    const radarRes = await sendMsg<RadarResponse>({
      type: 'API_RADAR',
      payload: {
        url: extracted.url,
        source: extracted.source,
        name: extracted.name || undefined,
        phone: extracted.phone || undefined,
        email: extracted.email || undefined,
        wechat: extracted.wechat || undefined,
        university: extracted.university || undefined,
        current_company: extracted.current_company || undefined,
        current_title: extracted.current_title || undefined,
        degree: extracted.degree || undefined,
        work_years: extracted.work_years ?? undefined,
        overseas_years: extracted.overseas_years ?? undefined,
        age: extracted.age ?? undefined,
        expected_salary: extracted.expected_salary || undefined,
        location: extracted.location || undefined,
        raw_text: extracted.raw_text || undefined,
        headerImageDataUrl,
      },
    });
    if (seq !== this.radarSeq) return;
    this.state.loadingRadar = false;
    if (radarRes.ok) {
      this.state.radar = radarRes.data;
      const pv = radarRes.data.preview;
      if (pv && this.state.candidate) {
        if (!this.state.candidate.name && pv.name) this.state.candidate.name = pv.name;
        if (!this.state.candidate.degree && pv.degree) this.state.candidate.degree = pv.degree;
        if (!this.state.candidate.university && pv.university) this.state.candidate.university = pv.university;
        if (!this.state.candidate.current_company && pv.current_company) this.state.candidate.current_company = pv.current_company;
        if (!this.state.candidate.current_title && pv.current_title) this.state.candidate.current_title = pv.current_title;
        if (this.state.candidate.work_years == null && pv.work_years != null) this.state.candidate.work_years = pv.work_years;
        if (!this.state.candidate.location && pv.location) this.state.candidate.location = pv.location;
      }
      this.state.error = null;
    } else {
      this.state.error = radarRes.code === 'UNAUTHORIZED' ? 'Token 失效' : '未连工作台';
    }
    this.render();
  }

  public applyExternalCaptureResult(result: OneClickCaptureResponse) {
    this.state.visible = true;
    this.state.minimized = false;
    this.state.capturing = false;
    this.state.error = null;
    if (result.candidate?.id) {
      this.state.capturedId = result.candidate.id;
      this.state.capturedName = result.candidate.name || this.state.candidate?.name || '候选人';
    }
    this.state.capturedAction = result.action;
    this.state.enrichStatus = result.enrichStatus;
    this.state.activeJobId = result.jobId;
    this.state.screenshotCount = result.screenshotCount || this.state.screenshotCount;
    this.state.checkinUpdated = result.checkinUpdated;
    if (result.radar) this.state.radar = result.radar;
    if (result.enrichStatus === 'queued' || result.enrichStatus === 'running') {
      this.startPollingJob(result.jobId);
    }
    this.render();
  }

  private async handleOneClickCapture(opts?: { append?: boolean; mergeTargetId?: number }) {
    if (this.state.capturing) return;
    this.state.capturing = true;
    this.state.error = null;
    this.render();

    try {
      const freshCandidate = await extractCandidateFromPage(this.doc, this.win);
      this.state.candidate = freshCandidate;
      const res = await sendMsg<OneClickCaptureResponse>({
        type: 'CAPSULE_ONE_CLICK_CAPTURE',
        candidate: freshCandidate,
        appendToCandidateId: opts?.append && this.state.capturedId ? this.state.capturedId : undefined,
        mergeTargetId: opts?.mergeTargetId,
        autoCheckin: true,
      });

      if (!res.ok) {
        this.state.error = res.error || '入库失败';
        this.state.capturing = false;
        this.render();
        return;
      }

      this.applyExternalCaptureResult(res.data);
    } catch (err) {
      this.state.error = err instanceof Error ? err.message : '入库异常';
      this.state.capturing = false;
      this.render();
    }
  }

  private bindDrag(el: HTMLElement | null) {
    if (!el || !this.wrap) return;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      const wrap = this.wrap!;
      const rect = wrap.getBoundingClientRect();
      const startX = e.clientX;
      const startY = e.clientY;
      el.setPointerCapture(e.pointerId);
      const onMove = (ev: PointerEvent) => {
        const vw = this.win.innerWidth || 1280;
        const vh = this.win.innerHeight || 800;
        const left = Math.max(8, Math.min(vw - 80, rect.left + ev.clientX - startX));
        const top = Math.max(8, Math.min(vh - 48, rect.top + ev.clientY - startY));
        this.pos = { left, top };
        this.applyPosition();
      };
      const onUp = () => {
        el.removeEventListener('pointermove', onMove);
        el.removeEventListener('pointerup', onUp);
        this.savePosition();
      };
      el.addEventListener('pointermove', onMove);
      el.addEventListener('pointerup', onUp);
    });
  }

  private render() {
    if (!this.state.visible) {
      if (this.host) this.host.style.display = 'none';
      return;
    }
    this.ensureMounted();
    if (!this.wrap || !this.host) return;
    this.host.style.display = 'block';

    const radar = this.state.radar;
    const isSaved = Boolean(this.state.capturedId);
    const tone: 'green' | 'yellow' | 'red' | 'saved' = isSaved
      ? 'saved'
      : radar?.status === 'collision'
      ? 'red'
      : radar?.status === 'existing'
      ? 'yellow'
      : 'green';

    const dotClass =
      tone === 'red' ? 'dot-red' : tone === 'yellow' ? 'dot-yellow' : 'dot-green';

    if (this.state.minimized) {
      this.wrap.innerHTML = `<button class="fab ${dotClass}" data-action="expand" title="展开腿毛伴侣">腿</button>`;
      this.wrap.querySelector('[data-action="expand"]')?.addEventListener('click', () => {
        this.state.minimized = false;
        this.render();
      });
      return;
    }

    let title = this.state.candidate?.name || '当前简历';
    let sub = '';
    let actionsHtml = '';

    if (isSaved) {
      const actionLabel =
        this.state.capturedAction === 'merged'
          ? '已合并'
          : this.state.capturedAction === 'appended'
          ? `已补拍(${this.state.screenshotCount})`
          : '已入库';
      title = `${actionLabel} · ${this.state.capturedName}`;
      if (this.state.enrichStatus === 'queued' || this.state.enrichStatus === 'running') {
        sub =
          this.state.screenshotCount > 1
            ? `已自动存下 ${this.state.screenshotCount} 屏 · 后台补全中`
            : '后台补全履历中，可立刻看下一人';
      } else if (this.state.enrichStatus === 'failed') {
        sub = `补全失败：${this.state.enrichError || '可打开档案重试'}`;
      } else if (this.state.enrichError) {
        sub = '未配AI Key，仅本地粗提';
      } else {
        sub = this.state.checkinUpdated ? '档案已就绪 · 今日寻访 +1' : '档案已就绪';
      }
      const openUrl = getWorkbenchCandidateUrl(this.state.apiBase, this.state.capturedId!);
      actionsHtml = `
        <button class="btn-ghost" data-action="append" ${this.state.capturing ? 'disabled' : ''} title="滚屏后补拍并合并进同一档案">${this.state.capturing ? '截屏中…' : '+补拍'}</button>
        <button class="btn-emerald" data-action="open" data-url="${escapeHtml(openUrl)}">打开 ↗</button>
      `;
    } else if (this.state.loadingRadar) {
      sub = '正在 0-Token 查重与匹配…';
      actionsHtml = `<button class="btn-primary" disabled>检测中…</button>`;
    } else if (this.state.error) {
      sub = this.state.error;
      actionsHtml = `<button class="btn-primary" data-action="capture" ${this.state.capturing ? 'disabled' : ''}>${this.state.capturing ? '保存中…' : '重试入库'}</button>`;
    } else if (radar?.status === 'collision') {
      const c = radar.collisions[0];
      title = `180天撞单 · ${this.state.candidate?.name || '候选人'}`;
      sub = c ? `${c.company_name} · ${c.stage}` : '存在历史推荐/淘汰记录';
      const existingId = radar.dedup.exactMatches[0]?.id || radar.dedup.possibleMatches[0]?.id || c?.candidate_id;
      actionsHtml = `
        <button class="btn-ghost" data-action="sidepanel">查看详情</button>
        ${existingId ? `<button class="btn-primary" data-action="open" data-url="${escapeHtml(getWorkbenchCandidateUrl(this.state.apiBase, existingId))}">档案 ↗</button>` : ''}
      `;
    } else if (radar?.status === 'existing') {
      const m = radar.dedup.exactMatches[0] || radar.dedup.possibleMatches[0];
      title = `已在库 · ${m?.name || this.state.candidate?.name || '候选人'}`;
      sub = m ? `状态：${m.status}${m.current_company ? ` · ${m.current_company}` : ''}` : '命中历史档案';
      actionsHtml = `
        <button class="btn-amber" data-action="merge" data-id="${m?.id || ''}" ${this.state.capturing ? 'disabled' : ''}>${this.state.capturing ? '合并中…' : '合并更新'}</button>
        ${m ? `<button class="btn-ghost" data-action="open" data-url="${escapeHtml(getWorkbenchCandidateUrl(this.state.apiBase, m.id))}">↗</button>` : ''}
      `;
    } else {
      const top = radar?.topMatches?.[0];
      const tagText = this.state.candidate?.hasLargeCanvas
        ? '画布简历 · 自动OCR'
        : this.state.candidate?.degree || '';
      title = `未入库${this.state.candidate?.name ? ` · ${this.state.candidate.name}` : ''}`;
      sub = top
        ? `最高匹配：${top.company_name} ${Math.round(top.score)}分`
        : tagText || '点一下即刻入库，后台补全';
      actionsHtml = `
        <button class="btn-primary" data-action="capture" ${this.state.capturing ? 'disabled' : ''} title="快捷键 Alt+S">${this.state.capturing ? '入库中…' : '一键入库'}</button>
        <button class="btn-ghost" data-action="sidepanel" title="查看 Top 3 匹配与触达话术">匹配</button>
      `;
    }

    this.wrap.innerHTML = `
      <div class="pill tone-${tone}">
        <span class="drag ${dotClass}" data-action="drag" title="拖动位置">腿</span>
        <div class="info">
          <div class="title">${escapeHtml(title)}</div>
          <div class="sub">${escapeHtml(sub)}</div>
        </div>
        <div class="actions">
          ${actionsHtml}
          <button class="btn-icon" data-action="minimize" title="收起">×</button>
        </div>
      </div>
    `;

    this.bindDrag(this.wrap.querySelector('[data-action="drag"]'));

    this.wrap.querySelector('[data-action="capture"]')?.addEventListener('click', () => {
      void this.handleOneClickCapture();
    });
    this.wrap.querySelector('[data-action="append"]')?.addEventListener('click', () => {
      void this.handleOneClickCapture({ append: true });
    });
    this.wrap.querySelector('[data-action="merge"]')?.addEventListener('click', (e) => {
      const id = Number((e.currentTarget as HTMLElement).getAttribute('data-id')) || undefined;
      void this.handleOneClickCapture({ mergeTargetId: id });
    });
    this.wrap.querySelector('[data-action="open"]')?.addEventListener('click', (e) => {
      const url = (e.currentTarget as HTMLElement).getAttribute('data-url') || '';
      if (url) void sendMsg({ type: 'OPEN_URL', url });
    });
    this.wrap.querySelector('[data-action="sidepanel"]')?.addEventListener('click', () => {
      void sendMsg({ type: 'OPEN_SIDE_PANEL' });
    });
    this.wrap.querySelector('[data-action="minimize"]')?.addEventListener('click', () => {
      this.dismissedFingerprint = this.lastFingerprint;
      this.state.minimized = true;
      this.render();
    });
  }
}
