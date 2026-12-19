import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Camera, Globe, Loader2, RefreshCw } from 'lucide-react';
import { detectSiteFromUrl } from '../shared/sites.ts';
import {
  buildCapturePayload,
  buildRadarPayload,
  createConflictState,
  resolveKnownCandidateId,
  type ConflictState,
} from '../shared/state.ts';
import type {
  ActiveTabChangedEvent,
  CaptureMode,
  CaptureResponse,
  DedupCandidateMatch,
  DuplicatePolicy,
  ExtensionConfig,
  ExtractedCandidate,
  OutreachResponse,
  PingResponse,
  RadarResponse,
  SiteInfo,
  TopMatchDemand,
} from '../shared/types.ts';
import { ConflictBanner } from './components/ConflictBanner.tsx';
import { HeaderBar } from './components/HeaderBar.tsx';
import { OutreachBox, type OutreachBannerData } from './components/OutreachBox.tsx';
import { PairingCard } from './components/PairingCard.tsx';
import { ProfileFormCard } from './components/ProfileFormCard.tsx';
import { ToastBar, type ToastMessage } from './components/ToastBar.tsx';
import { TopMatchesCard } from './components/TopMatchesCard.tsx';
import { TrafficLightCard } from './components/TrafficLightCard.tsx';
import { copyToClipboard, sendBgMessage } from './runtime.ts';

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
    raw_text: '',
    selectionUsed: false,
    fontObfuscationDetected: false,
    extractedAt: Date.now(),
  };
}

export function App() {
  const [config, setConfig] = useState<ExtensionConfig>({
    apiBase: 'http://127.0.0.1:3888',
    token: '',
  });
  const [connected, setConnected] = useState(false);
  const [appVersion, setAppVersion] = useState('');
  const [connectionError, setConnectionError] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [testingConn, setTestingConn] = useState(false);

  const [site, setSite] = useState<SiteInfo | null>(null);
  const [candidate, setCandidate] = useState<ExtractedCandidate | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [scanningRadar, setScanningRadar] = useState(false);

  const [radar, setRadar] = useState<RadarResponse | null>(null);
  const [radarError, setRadarError] = useState<string | null>(null);

  const [mode, setMode] = useState<CaptureMode>('structured');
  const [autoCheckin, setAutoCheckin] = useState(true);
  const [capturing, setCapturing] = useState(false);
  const [lastScreenshotUrl, setLastScreenshotUrl] = useState<string | null>(null);

  const [selectedDemandId, setSelectedDemandId] = useState<number | null>(null);
  const [capturedCandidateId, setCapturedCandidateId] = useState<number | null>(null);
  const [busyDemandId, setBusyDemandId] = useState<number | null>(null);

  const [conflict, setConflict] = useState<ConflictState | null>(null);
  const [outreachBanner, setOutreachBanner] = useState<OutreachBannerData | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  const scanSeqRef = useRef(0);
  const connectedRef = useRef(connected);
  connectedRef.current = connected;

  const pushToast = useCallback((type: ToastMessage['type'], text: string) => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-2), { id, type, text }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((item) => item.id !== id));
    }, 3600);
  }, []);

  const runRadar = useCallback(
    async (target: ExtractedCandidate, seq?: number) => {
      setScanningRadar(true);
      setRadarError(null);
      const res = await sendBgMessage<RadarResponse>({
        type: 'API_RADAR',
        payload: buildRadarPayload(target),
      });

      if (seq !== undefined && seq !== scanSeqRef.current) {
        return;
      }

      setScanningRadar(false);

      if (!res.ok) {
        if (res.code === 'UNAUTHORIZED') {
          setConnected(false);
          setConnectionError(res.error);
          setShowSettings(true);
        }
        setRadarError(res.error);
        return;
      }

      setRadar(res.data);
    },
    []
  );

  const scanActiveTab = useCallback(async () => {
    const seq = ++scanSeqRef.current;
    setScanning(true);
    setPageError(null);
    setRadarError(null);
    setConflict(null);
    setOutreachBanner(null);
    setCapturedCandidateId(null);
    setSelectedDemandId(null);
    setLastScreenshotUrl(null);

    const extractRes = await sendBgMessage<ExtractedCandidate>({
      type: 'EXTRACT_ACTIVE_TAB',
    });

    if (seq !== scanSeqRef.current) return;

    if (!extractRes.ok) {
      setScanning(false);
      setCandidate(null);
      setRadar(null);
      setSite(null);
      setPageError(extractRes.error);
      return;
    }

    const extracted = extractRes.data;
    setCandidate(extracted);
    setSite(
      detectSiteFromUrl(
        extracted.url,
        extracted.siteId === 'linkedin' ? 'linkedin' : null
      )
    );

    if (extracted.fontObfuscationDetected) {
      setMode('screenshot');
    }

    await runRadar(extracted, seq);
    if (seq === scanSeqRef.current) {
      setScanning(false);
    }
  }, [runRadar]);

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
        setShowSettings(false);
        scanActiveTab();
      } else {
        setConnected(false);
        setConnectionError(pingRes.error);
        setShowSettings(true);
      }
    })();

    return () => {
      active = false;
    };
  }, [scanActiveTab]);

  // Listen to debounced ACTIVE_TAB_CHANGED broadcasts from background service worker
  useEffect(() => {
    const listener = (message: ActiveTabChangedEvent) => {
      if (message?.type !== 'ACTIVE_TAB_CHANGED') return;
      if (!connectedRef.current) return;
      scanActiveTab();
    };
    chrome.runtime.onMessage.addListener(listener);
    return () => {
      chrome.runtime.onMessage.removeListener(listener);
    };
  }, [scanActiveTab]);

  const handleSaveAndTestConfig = async (nextConfig: ExtensionConfig) => {
    setTestingConn(true);
    setConnectionError(null);

    const pingRes = await sendBgMessage<PingResponse>({
      type: 'API_PING',
      configOverride: nextConfig,
    });

    if (!pingRes.ok) {
      setTestingConn(false);
      setConnected(false);
      setConnectionError(pingRes.error);
      return;
    }

    const saveRes = await sendBgMessage<ExtensionConfig>({
      type: 'SAVE_CONFIG',
      config: nextConfig,
    });

    setTestingConn(false);
    setConfig(saveRes.ok ? saveRes.data : nextConfig);
    setConnected(true);
    setAppVersion(pingRes.data.version || '');
    setConnectionError(null);
    setShowSettings(false);
    pushToast('success', `已连接 ${pingRes.data.appName || '腿毛工作台'}`);
    await scanActiveTab();
  };

  const handleCandidatePatch = (patch: Partial<ExtractedCandidate>) => {
    setCandidate((prev) => (prev ? { ...prev, ...patch } : prev));
  };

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
        });

        const res = await sendBgMessage<CaptureResponse>({
          type: 'API_CAPTURE',
          payload,
        });

        if (!res.ok) {
          if (res.code === 'UNAUTHORIZED') {
            setConnected(false);
            setConnectionError(res.error);
            setShowSettings(true);
          }
          pushToast('error', res.error);
          return;
        }

        const data = res.data;

        if (data.action === 'duplicate_warning') {
          const nextConflict = createConflictState(
            data,
            opts.captureMode,
            opts.demandForOutreach?.demand_id,
            imageDataUrl
          );
          setConflict(nextConflict);
          pushToast('info', '检测到库内疑似重复候选人，请选择合并或新建');
          return;
        }

        setConflict(null);

        if (data.candidate?.id) {
          setCapturedCandidateId(data.candidate.id);
        }

        // Sync back AI-parsed fields if returned
        if (data.parsedData && candidate) {
          const pd = data.parsedData;
          setCandidate((prev) =>
            prev
              ? {
                  ...prev,
                  name: String(pd.name || prev.name || ''),
                  degree: String(pd.highest_degree || pd.degree || prev.degree || ''),
                  university: String(pd.university || prev.university || ''),
                  current_company: String(pd.current_company || prev.current_company || ''),
                  current_title: String(pd.current_title || prev.current_title || ''),
                  location: String(pd.location || prev.location || ''),
                  expected_salary: String(pd.expected_salary_text || pd.expected_salary || prev.expected_salary || ''),
                }
              : prev
          );
        }

        const actionLabel = data.action === 'merged' ? '已合并更新至人才库' : '已成功入库';
        const checkinSuffix = data.checkinUpdated ? ' · 今日打卡 +1' : '';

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
              ? `${actionLabel}${checkinSuffix}，破冰话术已复制`
              : `${actionLabel}${checkinSuffix}，请手动复制话术`
          );
        } else {
          pushToast('success', `${actionLabel}${checkinSuffix}`);
        }

        // Refresh radar so traffic light reflects updated DB state
        if (candidate) {
          await runRadar(candidate);
        }
      } finally {
        setCapturing(false);
        setBusyDemandId(null);
      }
    },
    [autoCheckin, candidate, pushToast, radar, runRadar]
  );

  const handlePrimaryCapture = () => {
    void executeCapture({
      captureMode: mode,
      onDuplicate: 'warn',
      demandForOutreach: selectedDemand,
    });
  };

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
        copied ? '脱敏破冰话术已生成并复制到剪贴板' : '破冰话术已生成，请点击下方复制'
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
    void executeCapture({
      captureMode: conflict.pendingMode,
      onDuplicate: 'merge',
      mergeTargetId: conflict.selectedMergeId,
      demandForOutreach: targetDemand,
      cachedImageDataUrl: conflict.pendingImageDataUrl,
    });
  };

  const handleConflictCreateNew = () => {
    if (!conflict) return;
    const targetDemand =
      conflict.pendingDemandId !== undefined
        ? radar?.topMatches.find((m) => m.demand_id === conflict.pendingDemandId) ?? null
        : null;
    void executeCapture({
      captureMode: conflict.pendingMode,
      onDuplicate: 'create',
      demandForOutreach: targetDemand,
      cachedImageDataUrl: conflict.pendingImageDataUrl,
    });
  };

  const handleScreenshotOnlyFallback = () => {
    void executeCapture({
      captureMode: 'screenshot',
      onDuplicate: 'warn',
      demandForOutreach: null,
    });
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F7F8FA] text-slate-900">
      <HeaderBar
        connected={connected}
        appVersion={appVersion}
        site={site}
        scanning={scanning}
        showSettings={showSettings}
        onRescan={() => void scanActiveTab()}
        onToggleSettings={() => setShowSettings((prev) => !prev)}
      />

      <main className="flex-1 p-3 space-y-3 pb-16">
        {/* Pairing / Settings panel */}
        {(!connected || showSettings) && (
          <PairingCard
            config={config}
            connected={connected}
            connectionError={connectionError}
            testing={testingConn}
            canClose={connected}
            onSaveAndTest={handleSaveAndTestConfig}
            onClose={() => setShowSettings(false)}
          />
        )}

        {/* Connected workspace */}
        {connected && (
          <>
            {/* Scanning skeleton */}
            {scanning && !candidate && (
              <div className="bg-white rounded-xl border border-slate-200/80 p-5 flex flex-col items-center justify-center gap-2 text-slate-500">
                <Loader2 className="w-5 h-5 animate-spin text-blue-600" />
                <div className="text-[12px] font-medium text-slate-700">正在读取当前页面并扫描雷达...</div>
              </div>
            )}

            {/* Restricted or unreadable page fallback */}
            {!scanning && pageError && !candidate && (
              <section className="bg-white rounded-xl border border-slate-200/90 p-4 space-y-3 text-center">
                <div className="w-9 h-9 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center mx-auto">
                  <Globe className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <div className="text-[12.5px] font-semibold text-slate-800">暂无法直接读取页面 DOM</div>
                  <p className="text-[11px] text-slate-500 leading-relaxed">{pageError}</p>
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void scanActiveTab()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-[11.5px] font-medium text-slate-700 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>重新检测</span>
                  </button>
                  <button
                    type="button"
                    disabled={capturing}
                    onClick={handleScreenshotOnlyFallback}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[11.5px] font-medium cursor-pointer disabled:opacity-50"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    <span>截屏视觉采集</span>
                  </button>
                </div>
              </section>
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

            {/* Generated outreach script preview */}
            {outreachBanner && (
              <OutreachBox
                outreach={outreachBanner}
                onClose={() => setOutreachBanner(null)}
                onCopied={() => pushToast('success', '破冰话术已复制到剪贴板')}
              />
            )}

            {/* Radar error */}
            {radarError && (
              <div className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-[11.5px] text-rose-700 flex items-center justify-between gap-2">
                <span>雷达检测失败：{radarError}</span>
                {candidate && (
                  <button
                    type="button"
                    onClick={() => void runRadar(candidate)}
                    className="shrink-0 underline font-medium cursor-pointer"
                  >
                    重试
                  </button>
                )}
              </div>
            )}

            {/* Traffic light card */}
            {radar && (
              <TrafficLightCard
                radar={radar}
                capturing={capturing}
                onQuickMerge={handleQuickMerge}
              />
            )}

            {/* Candidate editable preview & capture controls */}
            {candidate && (
              <ProfileFormCard
                candidate={candidate}
                mode={mode}
                autoCheckin={autoCheckin}
                capturing={capturing}
                scanningRadar={scanningRadar}
                selectedDemand={selectedDemand}
                lastScreenshotUrl={lastScreenshotUrl}
                onChangeCandidate={handleCandidatePatch}
                onChangeMode={setMode}
                onChangeAutoCheckin={setAutoCheckin}
                onRefreshRadar={() => void runRadar(candidate)}
                onCapture={handlePrimaryCapture}
              />
            )}

            {/* Top 3 matching demands radar */}
            {radar && (
              <TopMatchesCard
                matches={radar.topMatches}
                selectedDemandId={selectedDemandId}
                knownCandidateId={knownCandidateId}
                busyDemandId={busyDemandId}
                capturing={capturing}
                onSelectDemand={setSelectedDemandId}
                onOutreachAction={(demand) => void handleDemandOutreachAction(demand)}
              />
            )}
          </>
        )}
      </main>

      <ToastBar toasts={toasts} />
    </div>
  );
}
