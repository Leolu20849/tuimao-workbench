import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ExternalLink, Globe, RefreshCw } from 'lucide-react';
import { detectSiteFromUrl, getWorkbenchSettingsUrl } from '../shared/sites.ts';
import {
  buildRadarPayload,
  normalizeRadarResponse,
  resolveKnownCandidateId,
} from '../shared/state.ts';
import type {
  BackgroundErrorCode,
  CaptureJobStatus,
  DedupCandidateMatch,
  ExtensionConfig,
  ExtractedCandidate,
  OneClickCaptureResponse,
  OutreachResponse,
  PingResponse,
  RadarResponse,
  SidePanelBroadcastEvent,
  SiteInfo,
  TopMatchDemand,
} from '../shared/types.ts';
import {
  CaptureSuccessBanner,
  type CaptureSuccessInfo,
} from './components/CaptureSuccessBanner.tsx';
import { HeaderBar } from './components/HeaderBar.tsx';
import { OutreachBox, type OutreachBannerData } from './components/OutreachBox.tsx';
import { PairingCard } from './components/PairingCard.tsx';
import { ProfileFormCard } from './components/ProfileFormCard.tsx';
import { RadarSkeleton } from './components/RadarSkeleton.tsx';
import { ToastBar, type ToastMessage } from './components/ToastBar.tsx';
import { TopMatchesCard } from './components/TopMatchesCard.tsx';
import { TrafficLightCard } from './components/TrafficLightCard.tsx';
import {
  copyToClipboard,
  isMacPlatform,
  openExternalUrl,
  sendBgMessage,
} from './runtime.ts';

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function App() {
  const [config, setConfig] = useState<ExtensionConfig>({
    apiBase: 'http://127.0.0.1:3888',
    token: '',
  });
  const [connected, setConnected] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [connectionErrorCode, setConnectionErrorCode] = useState<BackgroundErrorCode | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [testingConn, setTestingConn] = useState(false);

  const [site, setSite] = useState<SiteInfo | null>(null);
  const [candidate, setCandidate] = useState<ExtractedCandidate | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanningRadar, setScanningRadar] = useState(false);

  const [radar, setRadar] = useState<RadarResponse | null>(null);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarErrorCode, setRadarErrorCode] = useState<BackgroundErrorCode | null>(null);

  const [autoCheckin, setAutoCheckin] = useState(true);
  const [capturing, setCapturing] = useState(false);

  const [selectedDemandId, setSelectedDemandId] = useState<number | null>(null);
  const [capturedCandidateId, setCapturedCandidateId] = useState<number | null>(null);
  const [capturedAction, setCapturedAction] = useState<'created' | 'merged' | 'appended' | null>(null);
  const [enrichStatus, setEnrichStatus] = useState<'' | 'queued' | 'running' | 'done' | 'failed'>('');
  const [enrichError, setEnrichError] = useState('');
  const [screenshotCount, setScreenshotCount] = useState(0);
  const [busyDemandId, setBusyDemandId] = useState<number | null>(null);

  const [captureSuccess, setCaptureSuccess] = useState<CaptureSuccessInfo | null>(null);
  const [outreachBanner, setOutreachBanner] = useState<OutreachBannerData | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const scanSeqRef = useRef(0);
  const radarSeqRef = useRef(0);
  const lastScannedFingerprintRef = useRef<string>('');
  const pollTimerRef = useRef<number | null>(null);
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const radarRef = useRef(radar);
  radarRef.current = radar;
  const candidateRef = useRef(candidate);
  candidateRef.current = candidate;

  const shortcutModLabel = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  const stopPolling = useCallback(() => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => stopPolling(), [stopPolling]);

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const startPollingJob = useCallback(
    (jobId: number) => {
      stopPolling();
      let attempts = 0;
      pollTimerRef.current = window.setInterval(async () => {
        attempts++;
        if (attempts > 45) {
          stopPolling();
          return;
        }
        const res = await sendBgMessage<CaptureJobStatus>({
          type: 'API_GET_CAPTURE_JOB',
          jobId,
        });
        if (!res.ok) return;
        const st = res.data.status;
        if (st === 'done') {
          setEnrichStatus('done');
          setEnrichError(res.data.error_message || res.data.enrich_error || '');
          setScreenshotCount(res.data.screenshot_count || 0);
          setCandidate((prev) =>
            prev
              ? {
                  ...prev,
                  name: res.data.candidate_name || prev.name,
                  degree: res.data.highest_degree || prev.degree,
                  university: res.data.university || prev.university,
                  current_company: res.data.current_company || prev.current_company,
                }
              : prev
          );
          stopPolling();
          pushToast('success', `后台履历补全完成：${res.data.candidate_name || '候选人'}`);
        } else if (st === 'failed') {
          setEnrichStatus('failed');
          setEnrichError(res.data.error_message || '补全失败');
          stopPolling();
        } else {
          setEnrichStatus(st);
        }
      }, 2500);
    },
    [pushToast, stopPolling]
  );

  const runRadar = useCallback(async (target: ExtractedCandidate, seq?: number) => {
    const radarSeq = ++radarSeqRef.current;
    setScanningRadar(true);
    setRadarError(null);
    setRadarErrorCode(null);
    const res = await sendBgMessage<RadarResponse>({
      type: 'API_RADAR',
      payload: buildRadarPayload(target),
    });

    if (radarSeq !== radarSeqRef.current || (seq !== undefined && seq !== scanSeqRef.current)) {
      return;
    }

    setScanningRadar(false);

    if (!res.ok) {
      const code = res.code ?? 'UNKNOWN';
      setRadarErrorCode(code);
      if (code === 'UNAUTHORIZED') {
        setConnected(false);
        setConnectionError(res.error);
        setConnectionErrorCode(code);
        setShowSettings(true);
      } else if (code === 'NETWORK') {
        setConnectionError(res.error);
        setConnectionErrorCode(code);
      }
      setRadarError(res.error);
      return;
    }

    const normalized = normalizeRadarResponse(res.data);
    if (!normalized) {
      setRadarErrorCode('HTTP_ERROR');
      setRadarError('工作台返回的匹配数据格式异常，请确认本地服务为最新版本');
      return;
    }

    setConnectionError(null);
    setConnectionErrorCode(null);
    setRadar(normalized);
  }, []);

  const scanActiveTab = useCallback(
    async (opts?: { force?: boolean }) => {
      const force = Boolean(opts?.force);
      const seq = ++scanSeqRef.current;
      radarSeqRef.current += 1;
      setScanning(true);
      setScanningRadar(false);
      setPageError(null);
      setRadarError(null);
      setRadarErrorCode(null);

      const extractRes = await sendBgMessage<ExtractedCandidate>({
        type: 'EXTRACT_ACTIVE_TAB',
      });

      if (seq !== scanSeqRef.current) return;

      if (!extractRes.ok) {
        setScanning(false);
        setScanningRadar(false);
        lastScannedFingerprintRef.current = '';
        stopPolling();
        setCandidate(null);
        setRadar(null);
        setSite(null);
        setCaptureSuccess(null);
        setOutreachBanner(null);
        setCapturedCandidateId(null);
        setCapturedAction(null);
        setEnrichStatus('');
        setEnrichError('');
        setPageError(extractRes.error);
        return;
      }

      const extracted = extractRes.data;
      const nextFingerprint = extracted.fingerprint || `${extracted.url}||${extracted.name}`;

      if (
        !force &&
        nextFingerprint &&
        nextFingerprint === lastScannedFingerprintRef.current &&
        radarRef.current !== null &&
        !extracted.selectionUsed
      ) {
        setScanning(false);
        setScanningRadar(false);
        return;
      }

      lastScannedFingerprintRef.current = nextFingerprint;
      stopPolling();
      setCaptureSuccess(null);
      setOutreachBanner(null);
      setCapturedCandidateId(null);
      setCapturedAction(null);
      setEnrichStatus('');
      setEnrichError('');
      setScreenshotCount(0);
      setSelectedDemandId(null);
      setRadar(null);

      setSite(detectSiteFromUrl(extracted.url, extracted.siteId === 'linkedin' ? 'linkedin' : null));
      setCandidate(extracted);

      // 0-token instant radar check (with locally pre-extracted degree/school/company)
      await runRadar(extracted, seq);
      if (seq === scanSeqRef.current) {
        setScanning(false);
      }
    },
    [runRadar, stopPolling]
  );

  // Initial load: fetch config & ping backend
  useEffect(() => {
    let active = true;
    (async () => {
      const cfgRes = await sendBgMessage<ExtensionConfig>({ type: 'GET_CONFIG' });
      if (!active) return;

      const loaded: ExtensionConfig = cfgRes.ok
        ? cfgRes.data
        : { apiBase: 'http://127.0.0.1:3888', token: '' };
      setConfig(loaded);

      if (!loaded.token) {
        setConnected(false);
        setConnectionError(null);
        setConnectionErrorCode(null);
        setShowSettings(true);
        return;
      }

      setTestingConn(true);
      const pingRes = await sendBgMessage<PingResponse>({
        type: 'API_PING',
        configOverride: loaded,
      });
      if (!active) return;
      setTestingConn(false);

      if (pingRes.ok) {
        setConnected(true);
        setAppVersion(pingRes.data.version || '');
        setConnectionError(null);
        setConnectionErrorCode(null);
        setShowSettings(false);
        void scanActiveTab({ force: true });
      } else {
        setConnected(false);
        setConnectionError(pingRes.error);
        setConnectionErrorCode(pingRes.code ?? 'UNKNOWN');
        setShowSettings(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [scanActiveTab]);

  // Listen to background broadcasts (tab switches, SPA switches, and Alt+S / capsule capture completion)
  useEffect(() => {
    const listener = (
      message: SidePanelBroadcastEvent,
      sender: chrome.runtime.MessageSender
    ) => {
      if (!message || typeof message !== 'object') return;
      if (sender?.tab) return;
      if (!connectedRef.current) return;

      if (message.type === 'CAPTURE_COMPLETED') {
        const currentUrl = candidateRef.current?.url || '';
        if (!currentUrl || currentUrl === message.url) {
          const data = message.result;
          if (data.candidate?.id) {
            setCapturedCandidateId(data.candidate.id);
            setCapturedAction(data.action);
            setEnrichStatus(data.enrichStatus);
            setScreenshotCount(data.screenshotCount || 0);
            setCaptureSuccess({
              candidateId: data.candidate.id,
              candidateName: data.candidate.name || '',
              action: data.action === 'merged' ? 'merged' : 'created',
              checkinUpdated: Boolean(data.checkinUpdated),
            });
            if (data.enrichStatus === 'queued' || data.enrichStatus === 'running') {
              startPollingJob(data.jobId);
            }
          }
          if (data.radar) {
            const norm = normalizeRadarResponse(data.radar);
            if (norm) setRadar(norm);
          }
        }
        return;
      }

      if (message.type === 'PAGE_PROFILE_CHANGED') {
        if (message.fingerprint && message.fingerprint === lastScannedFingerprintRef.current) {
          return;
        }
        void scanActiveTab({ force: false });
        return;
      }

      if (message.type === 'ACTIVE_TAB_CHANGED') {
        void scanActiveTab({ force: false });
      }
    };

    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [scanActiveTab, startPollingJob]);

  const handleSaveAndTestConfig = async (nextConfig: ExtensionConfig) => {
    setTestingConn(true);
    setConnectionError(null);
    setConnectionErrorCode(null);

    const pingRes = await sendBgMessage<PingResponse>({
      type: 'API_PING',
      configOverride: nextConfig,
    });

    if (!pingRes.ok) {
      setTestingConn(false);
      setConnected(false);
      setConnectionError(pingRes.error);
      setConnectionErrorCode(pingRes.code ?? 'UNKNOWN');
      return;
    }

    const saveRes = await sendBgMessage<ExtensionConfig>({
      type: 'SAVE_CONFIG',
      config: nextConfig,
    });

    setTestingConn(false);
    if (!saveRes.ok) {
      setConnected(false);
      setConnectionError(saveRes.error || '保存配对配置失败');
      setConnectionErrorCode(saveRes.code ?? 'UNKNOWN');
      return;
    }
    setConfig(saveRes.data);
    setConnected(true);
    setAppVersion(pingRes.data.version || '');
    setConnectionError(null);
    setConnectionErrorCode(null);
    setShowSettings(false);
    pushToast('success', `已连接 ${pingRes.data.appName || '腿毛工作台'}`);
    await scanActiveTab({ force: true });
  };

  const handleRetryConnection = useCallback(async () => {
    setTestingConn(true);
    setConnectionError(null);
    setConnectionErrorCode(null);

    const pingRes = await sendBgMessage<PingResponse>({
      type: 'API_PING',
      configOverride: config,
    });

    setTestingConn(false);

    if (!pingRes.ok) {
      setConnected(false);
      setConnectionError(pingRes.error);
      setConnectionErrorCode(pingRes.code ?? 'UNKNOWN');
      if (pingRes.code === 'UNAUTHORIZED') {
        setShowSettings(true);
      }
      pushToast('error', pingRes.error);
      return;
    }

    setConnected(true);
    setAppVersion(pingRes.data.version || '');
    setConnectionError(null);
    setConnectionErrorCode(null);
    setRadarError(null);
    setRadarErrorCode(null);
    setShowSettings(false);
    pushToast('success', `已重新连接 ${pingRes.data.appName || '腿毛工作台'}`);
    await scanActiveTab({ force: true });
  }, [config, pushToast, scanActiveTab]);

  const selectedDemand = useMemo<TopMatchDemand | null>(() => {
    if (selectedDemandId === null || !radar?.topMatches) return null;
    return radar.topMatches.find((m) => m.demand_id === selectedDemandId) ?? null;
  }, [radar, selectedDemandId]);

  const knownCandidateId = useMemo(
    () => resolveKnownCandidateId(capturedCandidateId, radar),
    [capturedCandidateId, radar]
  );

  const generateOutreachFor = useCallback(
    async (candidateId: number, demand: TopMatchDemand) => {
      setBusyDemandId(demand.demand_id);
      try {
        const res = await sendBgMessage<OutreachResponse>({
          type: 'API_OUTREACH',
          payload: { candidateId, demandId: demand.demand_id },
        });
        if (!res.ok) {
          pushToast('error', res.error);
          return;
        }
        const copied = await copyToClipboard(res.data.script);
        setOutreachBanner({
          demandLabel: `${demand.group_name ? `${demand.group_name} · ` : ''}${demand.company_name}（${demand.direction}）`,
          script: res.data.script,
          is_confidential: res.data.is_confidential,
          no_ai_comment: res.data.no_ai_comment,
        });
        pushToast(
          'success',
          copied ? '脱敏触达话术已生成并复制到剪贴板' : '触达话术已生成，请点击复制'
        );
      } finally {
        setBusyDemandId(null);
      }
    },
    [pushToast]
  );

  const executeOneClickCapture = useCallback(
    async (opts?: {
      mergeTargetId?: number;
      append?: boolean;
      demandForOutreach?: TopMatchDemand | null;
    }) => {
      setCapturing(true);
      try {
        const res = await sendBgMessage<OneClickCaptureResponse>({
          type: 'CAPSULE_ONE_CLICK_CAPTURE',
          candidate: candidate ?? undefined,
          mergeTargetId: opts?.mergeTargetId,
          appendToCandidateId:
            opts?.append && capturedCandidateId ? capturedCandidateId : undefined,
          autoCheckin,
        });

        if (!res.ok) {
          if (res.code === 'UNAUTHORIZED' || res.code === 'NETWORK') {
            setConnected(false);
            setConnectionError(res.error);
            setConnectionErrorCode(res.code);
            setShowSettings(true);
          }
          pushToast('error', res.error);
          return;
        }

        const data = res.data;
        if (data.candidate?.id) {
          setCapturedCandidateId(data.candidate.id);
          setCapturedAction(data.action);
          setEnrichStatus(data.enrichStatus);
          setEnrichError('');
          setScreenshotCount(data.screenshotCount || 0);
          setCaptureSuccess({
            candidateId: data.candidate.id,
            candidateName: data.candidate.name || candidate?.name || '',
            action: data.action === 'merged' ? 'merged' : 'created',
            checkinUpdated: Boolean(data.checkinUpdated),
          });
          if (data.enrichStatus === 'queued' || data.enrichStatus === 'running') {
            startPollingJob(data.jobId);
          }
        }

        if (data.radar) {
          const norm = normalizeRadarResponse(data.radar);
          if (norm) setRadar(norm);
        }

        const screenNote =
          (data.screenshotCount || 0) > 1
            ? `（已存 ${data.screenshotCount} 屏${data.captureMethod === 'canvas_direct' ? ' · 直读完整画布' : ' · 自动滚动连截'}）`
            : '';
        const msg =
          data.action === 'appended'
            ? `已补拍第 ${data.screenshotCount || 1} 屏，后台重跑补全中`
            : data.action === 'merged'
            ? `已合并更新至正式人才库${screenNote}，后台补全中`
            : `已极速入库${screenNote}${data.checkinUpdated ? ' · 寻访 +1' : ''}，可立刻看下一个人`;
        pushToast('success', msg);

        if (opts?.demandForOutreach && data.candidate?.id) {
          await generateOutreachFor(data.candidate.id, opts.demandForOutreach);
        }
      } finally {
        setCapturing(false);
      }
    },
    [autoCheckin, candidate, capturedCandidateId, generateOutreachFor, pushToast, startPollingJob]
  );

  // Global keyboard shortcuts inside sidepanel: Cmd/Ctrl+Enter capture, R rescan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!connected || showSettings) return;
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (!capturing) {
          void executeOneClickCapture({ demandForOutreach: selectedDemand });
        }
        return;
      }
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        (e.key === 'r' || e.key === 'R') &&
        !isEditableElement(e.target)
      ) {
        e.preventDefault();
        void scanActiveTab({ force: true });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [capturing, connected, executeOneClickCapture, scanActiveTab, selectedDemand, showSettings]);

  const handleQuickMerge = (match: DedupCandidateMatch) => {
    void executeOneClickCapture({ mergeTargetId: match.id });
  };

  const handleDemandOutreachAction = async (demand: TopMatchDemand) => {
    if (knownCandidateId !== null) {
      await generateOutreachFor(knownCandidateId, demand);
      return;
    }
    await executeOneClickCapture({ demandForOutreach: demand });
  };

  const settingsUrl = getWorkbenchSettingsUrl(config.apiBase);

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F7F9] text-slate-900">
      <HeaderBar
        connected={connected}
        appVersion={appVersion}
        site={site}
        scanning={scanning || scanningRadar || capturing}
        showSettings={showSettings}
        onRescan={() => void scanActiveTab({ force: true })}
        onToggleSettings={() => setShowSettings((prev) => !prev)}
      />

      <main className="flex-1 p-3 space-y-3 pb-10">
        {(!connected || showSettings) && (
          <PairingCard
            config={config}
            connected={connected}
            connectionError={connectionError}
            connectionErrorCode={connectionErrorCode}
            testing={testingConn}
            canClose={connected}
            onSaveAndTest={handleSaveAndTestConfig}
            onRetryConnection={handleRetryConnection}
            onClose={() => setShowSettings(false)}
          />
        )}

        {connected && (
          <>
            {scanning && !candidate && <RadarSkeleton variant="full" />}

            {!scanning && pageError && !candidate && (
              <section className="animate-fade-in bg-white rounded-xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 space-y-3 text-center">
                <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <Globe className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <div className="text-[12.5px] font-semibold text-slate-800">
                    无法读取页面正文，可一键截屏入库
                  </div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">{pageError}</p>
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void scanActiveTab({ force: true })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] font-medium text-slate-700 transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>重新检测</span>
                  </button>
                  <button
                    type="button"
                    disabled={capturing}
                    onClick={() => void executeOneClickCapture()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>一键截屏入库</span>
                  </button>
                </div>
              </section>
            )}

            {captureSuccess && (
              <CaptureSuccessBanner
                apiBase={config.apiBase}
                info={captureSuccess}
                onClose={() => setCaptureSuccess(null)}
              />
            )}

            {outreachBanner && (
              <OutreachBox
                outreach={outreachBanner}
                onClose={() => setOutreachBanner(null)}
                onCopied={() => pushToast('success', '触达话术已复制到剪贴板')}
              />
            )}

            {radarError && (
              <div className="animate-fade-in rounded-xl bg-rose-50/90 border border-rose-200 border-l-[3px] border-l-rose-500 p-3 text-[11.5px] text-rose-800 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <span className="leading-snug">匹配检测失败：{radarError}</span>
                  {candidate && radarErrorCode !== 'NETWORK' && radarErrorCode !== 'UNAUTHORIZED' && (
                    <button
                      type="button"
                      onClick={() => void runRadar(candidate)}
                      className="shrink-0 underline font-medium cursor-pointer"
                    >
                      重试
                    </button>
                  )}
                </div>
                {(radarErrorCode === 'NETWORK' || radarErrorCode === 'UNAUTHORIZED') && (
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      disabled={testingConn}
                      onClick={() => void handleRetryConnection()}
                      className="inline-flex items-center justify-center gap-1 rounded-md bg-white hover:bg-rose-50 border border-rose-200 text-rose-800 text-[11px] font-medium py-1.5 px-2 transition-colors cursor-pointer disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3 h-3 ${testingConn ? 'animate-spin' : ''}`} />
                      <span>重新检测连接</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => openExternalUrl(settingsUrl)}
                      className="inline-flex items-center justify-center gap-1 rounded-md bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-medium py-1.5 px-2 transition-colors cursor-pointer"
                    >
                      <span>直达设置页</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {candidate && (
              <ProfileFormCard
                apiBase={config.apiBase}
                candidate={candidate}
                autoCheckin={autoCheckin}
                capturing={capturing}
                scanningRadar={scanningRadar}
                selectedDemand={selectedDemand}
                capturedId={capturedCandidateId}
                capturedAction={capturedAction}
                enrichStatus={enrichStatus}
                enrichError={enrichError}
                screenshotCount={screenshotCount}
                onChangeCandidate={(patch) =>
                  setCandidate((prev) => (prev ? { ...prev, ...patch } : prev))
                }
                onChangeAutoCheckin={setAutoCheckin}
                onRefreshRadar={() => void runRadar(candidate)}
                onOneClickCapture={() =>
                  void executeOneClickCapture({ demandForOutreach: selectedDemand })
                }
                onAppendScreenshot={() => void executeOneClickCapture({ append: true })}
              />
            )}

            {scanningRadar && candidate && !radar && <RadarSkeleton variant="radar-only" />}

            {radar && (
              <TrafficLightCard
                apiBase={config.apiBase}
                radar={radar}
                capturing={capturing}
                onQuickMerge={handleQuickMerge}
              />
            )}

            {radar && (
              <TopMatchesCard
                apiBase={config.apiBase}
                matches={radar.topMatches}
                selectedDemandId={selectedDemandId}
                knownCandidateId={knownCandidateId}
                busyDemandId={busyDemandId}
                capturing={capturing}
                onSelectDemand={setSelectedDemandId}
                onOutreachAction={(demand) => void handleDemandOutreachAction(demand)}
              />
            )}

            {candidate && (
              <footer className="pt-0.5 text-center text-[10px] text-slate-400 select-none">
                快捷键：<span className="font-mono text-slate-500">Alt+S</span> 全局一键入库 ·{' '}
                <span className="font-mono text-slate-500">{shortcutModLabel}</span> 侧栏入库 ·{' '}
                <span className="font-mono text-slate-500">R</span> 重扫
              </footer>
            )}
          </>
        )}
      </main>

      <ToastBar toasts={toasts} />
    </div>
  );
}
