import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, ExternalLink, Globe, RefreshCw } from 'lucide-react';
import { detectSiteFromUrl, getWorkbenchSettingsUrl } from '../shared/sites.ts';
import {
  buildCapturePayload,
  buildRadarPayload,
  createConflictState,
  isCandidateDirty,
  normalizeCaptureResponse,
  normalizeRadarResponse,
  resolveKnownCandidateId,
  type ConflictState,
} from '../shared/state.ts';
import type {
  BackgroundErrorCode,
  CaptureMode,
  CaptureResponse,
  DedupCandidateMatch,
  DuplicatePolicy,
  ExtensionConfig,
  ExtractedCandidate,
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
import { ConflictBanner } from './components/ConflictBanner.tsx';
import { HeaderBar } from './components/HeaderBar.tsx';
import { OutreachBox, type OutreachBannerData } from './components/OutreachBox.tsx';
import { PairingCard } from './components/PairingCard.tsx';
import { ProfileFormCard } from './components/ProfileFormCard.tsx';
import { RadarSkeleton } from './components/RadarSkeleton.tsx';
import { ToastBar, type ToastMessage } from './components/ToastBar.tsx';
import { TopMatchesCard } from './components/TopMatchesCard.tsx';
import { TrafficLightCard } from './components/TrafficLightCard.tsx';
import { copyToClipboard, isMacPlatform, openExternalUrl, sendBgMessage } from './runtime.ts';

function createBlankCandidate(url = ''): ExtractedCandidate {
  const site = detectSiteFromUrl(url);
  return {
    url,
    source: site.source,
    channel: site.channel,
    siteId: site.siteId,
    siteLabel: site.label,
    name: '',
    phone: '',
    email: '',
    wechat: '',
    university: '',
    current_company: '',
    current_title: '',
    degree: '',
    work_years: null,
    overseas_years: null,
    age: null,
    expected_salary: '',
    location: '',
    summary: '',
    work_experience: [],
    education_history: [],
    project_experience: [],
    raw_text: '',
    selectionUsed: false,
    fontObfuscationDetected: false,
    isProfileDetected: true,
    extractedAt: Date.now(),
  };
}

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
  const [originalCandidate, setOriginalCandidate] = useState<ExtractedCandidate | null>(null);
  const [candidate, setCandidate] = useState<ExtractedCandidate | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanningRadar, setScanningRadar] = useState(false);

  const [radar, setRadar] = useState<RadarResponse | null>(null);
  const [radarError, setRadarError] = useState<string | null>(null);
  const [radarErrorCode, setRadarErrorCode] = useState<BackgroundErrorCode | null>(null);

  const [mode, setMode] = useState<CaptureMode>('structured');
  const [autoCheckin, setAutoCheckin] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [lastScreenshotUrl, setLastScreenshotUrl] = useState<string | null>(null);

  const [selectedDemandId, setSelectedDemandId] = useState<number | null>(null);
  const [capturedCandidateId, setCapturedCandidateId] = useState<number | null>(null);
  const [busyDemandId, setBusyDemandId] = useState<number | null>(null);

  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [captureSuccess, setCaptureSuccess] = useState<CaptureSuccessInfo | null>(null);
  const [outreachBanner, setOutreachBanner] = useState<OutreachBannerData | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const scanSeqRef = useRef(0);
  const radarSeqRef = useRef(0);
  const lastScannedFingerprintRef = useRef<string>('');
  const connectedRef = useRef(connected);
  connectedRef.current = connected;
  const radarRef = useRef(radar);
  radarRef.current = radar;

  const shortcutModLabel = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const runRadar = useCallback(async (target: ExtractedCandidate, seq?: number) => {
    const radarSeq = ++radarSeqRef.current;
    setScanningRadar(true);
    setRadarError(null);
    setRadarErrorCode(null);
    const res = await sendBgMessage<RadarResponse>({
      type: 'API_RADAR',
      payload: buildRadarPayload(target),
    });

    // Ignore stale responses from a superseded scan or radar refresh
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
      // Invalidate any in-flight radar request from the previous page so its result cannot overwrite this scan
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
        setOriginalCandidate(null);
        setCandidate(null);
        setRadar(null);
        setSite(null);
        setConflict(null);
        setCaptureSuccess(null);
        setOutreachBanner(null);
        setPageError(extractRes.error);
        return;
      }

      const extracted = extractRes.data;
      const nextFingerprint = extracted.fingerprint || `${extracted.url}||${extracted.name}`;

      // Auto-triggered duplicate event for the exact same page fingerprint -> avoid redundant radar call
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

      setConflict(null);
      setCaptureSuccess(null);
      setOutreachBanner(null);
      setCapturedCandidateId(null);
      setSelectedDemandId(null);
      setLastScreenshotUrl(null);
      setRadar(null);

      setOriginalCandidate(extracted);
      setCandidate(extracted);
      setSite(
        detectSiteFromUrl(extracted.url, extracted.siteId === 'linkedin' ? 'linkedin' : null)
      );

      if (extracted.fontObfuscationDetected) {
        setMode('screenshot');
      }

      await runRadar(extracted, seq);
      if (seq === scanSeqRef.current) {
        setScanning(false);
      }
    },
    [runRadar]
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

  // Listen to background-verified ACTIVE_TAB_CHANGED & PAGE_PROFILE_CHANGED broadcasts
  useEffect(() => {
    const listener = (
      message: SidePanelBroadcastEvent,
      sender: chrome.runtime.MessageSender
    ) => {
      if (!message || typeof message !== 'object') return;
      // Ignore raw content-script broadcasts; only accept active-tab-verified background relays
      if (sender?.tab) return;
      if (!connectedRef.current) return;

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
  }, [scanActiveTab]);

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
      setConnectionError(saveRes.error || '保存配对配置失败，请确认扩展存储权限后重试');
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

  const handleCandidatePatch = (patch: Partial<ExtractedCandidate>) => {
    setCandidate((prev) => (prev ? { ...prev, ...patch } : prev));
  };

  const handleResetCandidate = () => {
    if (!originalCandidate) return;
    setCandidate({ ...originalCandidate });
    pushToast('info', '已重置为页面识别值');
  };

  const dirty = useMemo(
    () => isCandidateDirty(originalCandidate, candidate),
    [originalCandidate, candidate]
  );

  const selectedDemand = useMemo<TopMatchDemand | null>(() => {
    if (selectedDemandId === null || !radar?.topMatches) return null;
    return radar.topMatches.find((m) => m.demand_id === selectedDemandId) ?? null;
  }, [radar, selectedDemandId]);

  const knownCandidateId = useMemo(
    () => resolveKnownCandidateId(capturedCandidateId, radar),
    [capturedCandidateId, radar]
  );

  const executeCapture = useCallback(
    async (opts: {
      captureMode: CaptureMode;
      onDuplicate: DuplicatePolicy;
      mergeTargetId?: number;
      demandForOutreach?: TopMatchDemand | null;
      cachedImageDataUrl?: string;
      preparsedData?: Record<string, unknown>;
    }) => {
      const targetCandidate = candidate ?? createBlankCandidate('');
      setCapturing(true);
      if (opts.demandForOutreach) {
        setBusyDemandId(opts.demandForOutreach.demand_id);
      }

      try {
        let imageDataUrl = opts.cachedImageDataUrl;
        if (opts.captureMode === 'screenshot' && !imageDataUrl) {
          const shotRes = await sendBgMessage<{ imageDataUrl: string }>({
            type: 'CAPTURE_SCREENSHOT',
          });
          if (!shotRes.ok) {
            pushToast('error', shotRes.error);
            return;
          }
          imageDataUrl = shotRes.data.imageDataUrl;
          setLastScreenshotUrl(imageDataUrl);
        }

        const payload = buildCapturePayload({
          mode: opts.captureMode,
          candidate: targetCandidate,
          autoCheckin,
          onDuplicate: opts.onDuplicate,
          mergeTargetId: opts.mergeTargetId,
          generateOutreachForDemandId: opts.demandForOutreach?.demand_id,
          imageDataUrl,
          parsedDataOverride: opts.preparsedData,
        });

        const res = await sendBgMessage<CaptureResponse>({
          type: 'API_CAPTURE',
          payload,
        });

        if (!res.ok) {
          if (res.code === 'UNAUTHORIZED') {
            setConnected(false);
            setConnectionError(res.error);
            setConnectionErrorCode(res.code);
            setShowSettings(true);
          } else if (res.code === 'NETWORK') {
            setConnectionError(res.error);
            setConnectionErrorCode(res.code);
            setShowSettings(true);
          }
          pushToast('error', res.error);
          return;
        }

        const data = normalizeCaptureResponse(res.data);
        if (!data) {
          pushToast('error', '工作台返回的入库结果格式异常，请重试');
          return;
        }

        if (data.action === 'duplicate_warning') {
          const nextConflict = createConflictState(
            data,
            opts.captureMode,
            opts.demandForOutreach?.demand_id,
            imageDataUrl
          );
          setConflict(nextConflict);
          pushToast('info', '检测到人才库中疑似重复候选人，请选择合并或新建');
          return;
        }

        setConflict(null);
        setConnectionError(null);
        setConnectionErrorCode(null);

        let nextCandidate = candidate;
        // Sync back AI-parsed fields if returned
        if (data.parsedData && candidate) {
          const pd = data.parsedData;
          nextCandidate = {
            ...candidate,
            name: String(pd.name || candidate.name || ''),
            degree: String(pd.highest_degree || pd.degree || candidate.degree || ''),
            university: String(pd.university || candidate.university || ''),
            current_company: String(pd.current_company || candidate.current_company || ''),
            current_title: String(pd.current_title || candidate.current_title || ''),
            location: String(pd.location || candidate.location || ''),
            expected_salary: String(
              pd.expected_salary_text || pd.expected_salary || candidate.expected_salary || ''
            ),
          };
          setCandidate(nextCandidate);
        }

        if (data.candidate?.id) {
          setCapturedCandidateId(data.candidate.id);
          setCaptureSuccess({
            candidateId: data.candidate.id,
            candidateName: data.candidate.name || nextCandidate?.name || '',
            action: data.action === 'merged' ? 'merged' : 'created',
            checkinUpdated: Boolean(data.checkinUpdated),
          });
        }

        const actionLabel = data.action === 'merged' ? '已合并更新至人才库' : '已成功入库';
        const checkinSuffix = data.checkinUpdated ? ' · 今日寻访记录 +1' : '';

        if (data.outreach?.script) {
          const copied = await copyToClipboard(data.outreach.script);
          const matchedDemand =
            opts.demandForOutreach ??
            radar?.topMatches.find((m) => m.demand_id === data.outreach?.demand_id) ??
            null;
          setOutreachBanner({
            demandLabel: matchedDemand
              ? `${matchedDemand.group_name ? `${matchedDemand.group_name} · ` : ''}${matchedDemand.company_name}（${matchedDemand.direction}）`
              : `岗位 #${data.outreach.demand_id}`,
            script: data.outreach.script,
            is_confidential: Boolean(matchedDemand?.is_confidential),
            no_ai_comment: Boolean(matchedDemand?.no_ai_comment),
          });
          pushToast(
            'success',
            copied
              ? `${actionLabel}${checkinSuffix}，触达话术已复制`
              : `${actionLabel}${checkinSuffix}，请手动复制话术`
          );
        } else {
          pushToast('success', `${actionLabel}${checkinSuffix}`);
        }

        // Refresh radar so traffic light reflects updated DB state
        if (nextCandidate) {
          await runRadar(nextCandidate);
        }
      } finally {
        setCapturing(false);
        setBusyDemandId(null);
      }
    },
    [autoCheckin, candidate, pushToast, radar, runRadar]
  );

  const handlePrimaryCapture = useCallback(() => {
    void executeCapture({
      captureMode: mode,
      onDuplicate: 'warn',
      demandForOutreach: selectedDemand,
    });
  }, [executeCapture, mode, selectedDemand]);

  // Keyboard shortcuts: Cmd/Ctrl + Enter to capture, R (non-input) to rescan
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!connected) return;

      // Cmd/Ctrl + Enter -> trigger current capture mode
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        if (capturing || showSettings || conflict || (!candidate && mode !== 'screenshot')) {
          return;
        }
        e.preventDefault();
        handlePrimaryCapture();
        return;
      }

      // R (when not typing in form fields) -> rescan active tab
      if (
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        (e.key === 'r' || e.key === 'R') &&
        !isEditableElement(e.target)
      ) {
        if (scanning) return;
        e.preventDefault();
        void scanActiveTab({ force: true });
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    candidate,
    capturing,
    conflict,
    connected,
    handlePrimaryCapture,
    mode,
    scanActiveTab,
    scanning,
    showSettings,
  ]);

  const handleQuickMerge = (match: DedupCandidateMatch) => {
    void executeCapture({
      captureMode: mode,
      onDuplicate: 'merge',
      mergeTargetId: match.id,
      demandForOutreach: selectedDemand,
    });
  };

  const handleDemandOutreachAction = async (demand: TopMatchDemand) => {
    setSelectedDemandId(demand.demand_id);

    // If candidate is already known in DB, directly call /api/extension/outreach
    if (knownCandidateId !== null) {
      setBusyDemandId(demand.demand_id);
      const res = await sendBgMessage<OutreachResponse>({
        type: 'API_OUTREACH',
        payload: {
          candidateId: knownCandidateId,
          demandId: demand.demand_id,
        },
      });
      setBusyDemandId(null);

      if (!res.ok) {
        if (res.code === 'UNAUTHORIZED') {
          setConnected(false);
          setConnectionError(res.error);
          setConnectionErrorCode(res.code);
          setShowSettings(true);
        } else if (res.code === 'NETWORK') {
          setConnectionError(res.error);
          setConnectionErrorCode(res.code);
          setShowSettings(true);
        }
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
        copied ? '脱敏触达话术已生成并复制到剪贴板' : '触达话术已生成，请点击下方复制'
      );
      return;
    }

    // Otherwise capture candidate + generate outreach in one step
    await executeCapture({
      captureMode: mode,
      onDuplicate: 'warn',
      demandForOutreach: demand,
    });
  };

  const handleConflictMerge = () => {
    if (!conflict || conflict.selectedMergeId === null) return;
    const targetDemand =
      conflict.pendingDemandId !== undefined
        ? radar?.topMatches.find((m) => m.demand_id === conflict.pendingDemandId) ?? null
        : null;
    const hasPreparsed = Boolean(conflict.pendingParsedData);
    void executeCapture({
      // Reuse the AI-parsed data returned with the duplicate warning instead of re-running AI parsing
      captureMode: hasPreparsed ? 'structured' : conflict.pendingMode,
      onDuplicate: 'merge',
      mergeTargetId: conflict.selectedMergeId,
      demandForOutreach: targetDemand,
      cachedImageDataUrl: hasPreparsed ? undefined : conflict.pendingImageDataUrl,
      preparsedData: conflict.pendingParsedData,
    });
  };

  const handleConflictCreateNew = () => {
    if (!conflict) return;
    const targetDemand =
      conflict.pendingDemandId !== undefined
        ? radar?.topMatches.find((m) => m.demand_id === conflict.pendingDemandId) ?? null
        : null;
    const hasPreparsed = Boolean(conflict.pendingParsedData);
    void executeCapture({
      captureMode: hasPreparsed ? 'structured' : conflict.pendingMode,
      onDuplicate: 'create',
      demandForOutreach: targetDemand,
      cachedImageDataUrl: hasPreparsed ? undefined : conflict.pendingImageDataUrl,
      preparsedData: conflict.pendingParsedData,
    });
  };

  const handleScreenshotOnlyFallback = () => {
    void executeCapture({
      captureMode: 'screenshot',
      onDuplicate: 'warn',
      demandForOutreach: null,
    });
  };

  const settingsUrl = getWorkbenchSettingsUrl(config.apiBase);

  return (
    <div className="min-h-screen flex flex-col bg-[#F6F7F9] text-slate-900">
      <HeaderBar
        connected={connected}
        appVersion={appVersion}
        site={site}
        scanning={scanning || scanningRadar}
        showSettings={showSettings}
        onRescan={() => void scanActiveTab({ force: true })}
        onToggleSettings={() => setShowSettings((prev) => !prev)}
      />

      <main className="flex-1 p-3 space-y-3 pb-16">
        {/* Pairing / Settings panel */}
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

        {/* Connected workspace */}
        {connected && (
          <>
            {/* Initial full-page skeleton */}
            {scanning && !candidate && <RadarSkeleton variant="full" />}

            {/* Restricted or unreadable page fallback */}
            {!scanning && pageError && !candidate && (
              <section className="animate-fade-in bg-white rounded-xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-4 space-y-3 text-center">
                <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <Globe className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <div className="text-[12.5px] font-semibold text-slate-800">
                    暂无法直接读取页面 DOM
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
                    onClick={handleScreenshotOnlyFallback}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11.5px] font-medium transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>截屏视觉采集</span>
                  </button>
                </div>
              </section>
            )}

            {/* Capture / Merge Success Banner with Workbench Deep Link */}
            {captureSuccess && (
              <CaptureSuccessBanner
                apiBase={config.apiBase}
                info={captureSuccess}
                onClose={() => setCaptureSuccess(null)}
              />
            )}

            {/* Inline duplicate conflict resolution */}
            {conflict && (
              <ConflictBanner
                conflict={conflict}
                submitting={capturing}
                onSelectMergeTarget={(id) =>
                  setConflict((prev) => (prev ? { ...prev, selectedMergeId: id } : prev))
                }
                onConfirmMerge={handleConflictMerge}
                onConfirmCreateNew={handleConflictCreateNew}
                onCancel={() => setConflict(null)}
              />
            )}

            {/* Generated editable outreach script preview */}
            {outreachBanner && (
              <OutreachBox
                outreach={outreachBanner}
                onClose={() => setOutreachBanner(null)}
                onCopied={() => pushToast('success', '触达话术已复制到剪贴板')}
              />
            )}

            {/* Radar error with one-click reconnect & settings link */}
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
                      title={settingsUrl}
                    >
                      <span>直达工作台设置页</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            )}

            {/* Inline radar-only skeleton when rescanning radar while candidate form is visible */}
            {scanningRadar && candidate && !radar && <RadarSkeleton variant="radar-only" />}

            {/* Traffic light card */}
            {radar && (
              <TrafficLightCard
                apiBase={config.apiBase}
                radar={radar}
                capturing={capturing}
                onQuickMerge={handleQuickMerge}
              />
            )}

            {/* Candidate editable preview & capture controls */}
            {candidate && (
              <ProfileFormCard
                candidate={candidate}
                isDirty={dirty}
                mode={mode}
                autoCheckin={autoCheckin}
                capturing={capturing}
                scanningRadar={scanningRadar}
                selectedDemand={selectedDemand}
                lastScreenshotUrl={lastScreenshotUrl}
                onChangeCandidate={handleCandidatePatch}
                onResetCandidate={handleResetCandidate}
                onChangeMode={setMode}
                onChangeAutoCheckin={setAutoCheckin}
                onRefreshRadar={() => void runRadar(candidate)}
                onCapture={handlePrimaryCapture}
              />
            )}

            {/* Top 3 matching demands radar */}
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

            {/* Subtle keyboard shortcut legend */}
            {candidate && (
              <footer className="pt-0.5 text-center text-[10px] text-slate-400 select-none">
                快捷键：<span className="font-mono text-slate-500">{shortcutModLabel}</span>{' '}
                立即入库 · <span className="font-mono text-slate-500">R</span> 重新扫描当前页
              </footer>
            )}
          </>
        )}
      </main>

      <ToastBar toasts={toasts} />
    </div>
  );
}
