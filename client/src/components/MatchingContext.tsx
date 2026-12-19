import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { api } from '../lib/api';
import type { MatchResultItem } from '../types';
import { useToast } from './ui';

export type MatchingTab = 'candidate' | 'demand';

export type MatchingTaskStatus = 'idle' | 'running' | 'done' | 'error' | 'cancelled';

export interface MatchEngineMeta {
  mode: 'ai' | 'local_rules' | string;
  providerName?: string;
  latencyMs?: number;
  scannedCount: number;
  hardPassCount: number;
  excludedCount: number;
}

export interface MatchCacheEntry {
  mode: MatchingTab;
  targetId: number;
  includeRecommended: boolean;
  results: MatchResultItem[];
  engineInfo: MatchEngineMeta;
  generatedAt: number;
  durationMs: number;
}

export interface MatchingTabTaskState {
  status: MatchingTaskStatus;
  selectedTargetId: number | null;
  targetId: number | null;
  includeRecommended: boolean;
  startedAt: number | null;
  finishedAt: number | null;
  requestId: string | null;
  results: MatchResultItem[];
  engineInfo: MatchEngineMeta | null;
  error: string | null;
  fromCache: boolean;
  cachedAt: number | null;
  onlyHardPass: boolean;
  minScoreFilter: 0 | 70 | 80;
  expandedKeys: string[];
  hasUnseenResult: boolean;
}

export function makeMatchCacheKey(mode: MatchingTab, targetId: number): string {
  return `${mode}:${targetId}`;
}

export function formatTimeHHMM(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function createInitialTabState(): MatchingTabTaskState {
  return {
    status: 'idle',
    selectedTargetId: null,
    targetId: null,
    includeRecommended: false,
    startedAt: null,
    finishedAt: null,
    requestId: null,
    results: [],
    engineInfo: null,
    error: null,
    fromCache: false,
    cachedAt: null,
    onlyHardPass: false,
    minScoreFilter: 0,
    expandedKeys: [],
    hasUnseenResult: false,
  };
}

interface MatchingContextValue {
  activeTab: MatchingTab;
  setActiveTab: (tab: MatchingTab) => void;
  tasks: Record<MatchingTab, MatchingTabTaskState>;
  cacheMap: Record<string, MatchCacheEntry>;
  recommendedStages: Record<string, string>;
  nowMs: number;
  anyRunning: boolean;
  hasAnyUnseenResult: boolean;
  setMatchingPageActive: (active: boolean) => void;
  selectTarget: (mode: MatchingTab, targetId: number | null) => void;
  selectTargetAndOpen: (mode: MatchingTab, targetId: number) => void;
  setIncludeRecommended: (mode: MatchingTab, value: boolean) => void;
  setOnlyHardPass: (mode: MatchingTab, value: boolean) => void;
  setMinScoreFilter: (mode: MatchingTab, value: 0 | 70 | 80) => void;
  toggleExpandedCard: (mode: MatchingTab, cardKey: string) => void;
  startMatch: (
    mode: MatchingTab,
    options?: { targetId?: number; includeRecommended?: boolean }
  ) => Promise<{ started: boolean; reason?: string }>;
  cancelMatch: (mode: MatchingTab) => void;
  getElapsedSeconds: (mode: MatchingTab) => number;
  getCacheEntry: (mode: MatchingTab, targetId: number | null) => MatchCacheEntry | null;
  markRecommendationStage: (candidateId: number, demandId: number, stage: string) => void;
}

const MatchingContext = createContext<MatchingContextValue | null>(null);

export function MatchingProvider({ children }: { children: React.ReactNode }) {
  const { toast } = useToast();

  const [activeTab, setActiveTabState] = useState<MatchingTab>('candidate');
  const [tasks, setTasks] = useState<Record<MatchingTab, MatchingTabTaskState>>(() => ({
    candidate: createInitialTabState(),
    demand: createInitialTabState(),
  }));
  const [cacheMap, setCacheMap] = useState<Record<string, MatchCacheEntry>>({});
  const [recommendedStages, setRecommendedStages] = useState<Record<string, string>>({});

  // Refs for stable async access without stale closures or unmount resets
  const tasksRef = useRef(tasks);
  tasksRef.current = tasks;
  const cacheRef = useRef<Record<string, MatchCacheEntry>>(cacheMap);
  cacheRef.current = cacheMap;
  const activeTabRef = useRef<MatchingTab>(activeTab);
  activeTabRef.current = activeTab;
  const isMatchingPageActiveRef = useRef<boolean>(false);

  const abortControllersRef = useRef<Record<MatchingTab, AbortController | null>>({
    candidate: null,
    demand: null,
  });
  const inFlightRef = useRef<Record<MatchingTab, { requestId: string; targetId: number } | null>>({
    candidate: null,
    demand: null,
  });

  const anyRunning = tasks.candidate.status === 'running' || tasks.demand.status === 'running';
  const hasAnyUnseenResult = tasks.candidate.hasUnseenResult || tasks.demand.hasUnseenResult;

  // Real wall-clock ticker ONLY while at least one tab is running
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    if (!anyRunning) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(timer);
  }, [anyRunning]);

  const setMatchingPageActive = useCallback((active: boolean) => {
    isMatchingPageActiveRef.current = active;
    if (active) {
      const currentTab = activeTabRef.current;
      setTasks((prev) => {
        if (!prev[currentTab].hasUnseenResult) return prev;
        return {
          ...prev,
          [currentTab]: {
            ...prev[currentTab],
            hasUnseenResult: false,
          },
        };
      });
    }
  }, []);

  const setActiveTab = useCallback((tab: MatchingTab) => {
    activeTabRef.current = tab;
    setActiveTabState(tab);
    if (isMatchingPageActiveRef.current) {
      setTasks((prev) => {
        if (!prev[tab].hasUnseenResult) return prev;
        return {
          ...prev,
          [tab]: {
            ...prev[tab],
            hasUnseenResult: false,
          },
        };
      });
    }
  }, []);

  const applyTargetSelection = useCallback((mode: MatchingTab, targetId: number | null) => {
    setTasks((prev) => {
      const current = prev[mode];
      const nextSelected = targetId && targetId > 0 ? targetId : null;

      // If this tab is currently running, keep the running task completely intact (never cancel or re-trigger!)
      if (current.status === 'running') {
        return {
          ...prev,
          [mode]: {
            ...current,
            selectedTargetId: nextSelected,
          },
        };
      }

      if (!nextSelected) {
        return {
          ...prev,
          [mode]: {
            ...current,
            selectedTargetId: null,
            targetId: null,
            status: 'idle',
            results: [],
            engineInfo: null,
            error: null,
            fromCache: false,
            cachedAt: null,
            startedAt: null,
            finishedAt: null,
            hasUnseenResult: false,
          },
        };
      }

      // Check session cache `${mode}:${targetId}` (0-Token instant restore!)
      const cached = cacheRef.current[makeMatchCacheKey(mode, nextSelected)];
      if (cached) {
        return {
          ...prev,
          [mode]: {
            ...current,
            selectedTargetId: nextSelected,
            targetId: nextSelected,
            includeRecommended: cached.includeRecommended,
            status: 'done',
            results: cached.results,
            engineInfo: cached.engineInfo,
            error: null,
            fromCache: true,
            cachedAt: cached.generatedAt,
            startedAt: cached.generatedAt - cached.durationMs,
            finishedAt: cached.generatedAt,
            hasUnseenResult: false,
          },
        };
      }

      // No cache yet -> clean idle state (0-Token, wait for explicit user click!)
      return {
        ...prev,
        [mode]: {
          ...current,
          selectedTargetId: nextSelected,
          targetId: nextSelected,
          status: 'idle',
          results: [],
          engineInfo: null,
          error: null,
          fromCache: false,
          cachedAt: null,
          startedAt: null,
          finishedAt: null,
          hasUnseenResult: false,
        },
      };
    });
  }, []);

  const selectTarget = useCallback(
    (mode: MatchingTab, targetId: number | null) => {
      applyTargetSelection(mode, targetId);
    },
    [applyTargetSelection]
  );

  const selectTargetAndOpen = useCallback(
    (mode: MatchingTab, targetId: number) => {
      activeTabRef.current = mode;
      setActiveTabState(mode);
      applyTargetSelection(mode, targetId);
    },
    [applyTargetSelection]
  );

  const setIncludeRecommended = useCallback((mode: MatchingTab, value: boolean) => {
    setTasks((prev) => ({
      ...prev,
      [mode]: {
        ...prev[mode],
        includeRecommended: value,
      },
    }));
  }, []);

  const setOnlyHardPass = useCallback((mode: MatchingTab, value: boolean) => {
    setTasks((prev) => ({
      ...prev,
      [mode]: {
        ...prev[mode],
        onlyHardPass: value,
      },
    }));
  }, []);

  const setMinScoreFilter = useCallback((mode: MatchingTab, value: 0 | 70 | 80) => {
    setTasks((prev) => ({
      ...prev,
      [mode]: {
        ...prev[mode],
        minScoreFilter: value,
      },
    }));
  }, []);

  const toggleExpandedCard = useCallback((mode: MatchingTab, cardKey: string) => {
    setTasks((prev) => {
      const exists = prev[mode].expandedKeys.includes(cardKey);
      const nextKeys = exists
        ? prev[mode].expandedKeys.filter((k) => k !== cardKey)
        : [...prev[mode].expandedKeys, cardKey];
      return {
        ...prev,
        [mode]: {
          ...prev[mode],
          expandedKeys: nextKeys,
        },
      };
    });
  }, []);

  const startMatch = useCallback(
    async (
      mode: MatchingTab,
      options?: { targetId?: number; includeRecommended?: boolean }
    ): Promise<{ started: boolean; reason?: string }> => {
      // Single-flight protection: never allow overlapping requests on the same tab
      if (inFlightRef.current[mode]) {
        toast('info', '当前匹配任务正在后台进行中，请等待完成或先取消后再重跑');
        return { started: false, reason: 'already_running' };
      }

      const currentTabState = tasksRef.current[mode];
      const targetId = options?.targetId ?? currentTabState.selectedTargetId;
      if (!targetId || targetId <= 0) {
        toast('info', mode === 'candidate' ? '请先选择一位候选人' : '请先选择一个目标职位');
        return { started: false, reason: 'missing_target' };
      }

      const includeRec = options?.includeRecommended ?? currentTabState.includeRecommended;
      const startedAt = Date.now();
      const requestId = `${mode}:${targetId}:${startedAt}`;
      const ac = new AbortController();

      abortControllersRef.current[mode] = ac;
      inFlightRef.current[mode] = { requestId, targetId };
      setNowMs(startedAt);

      setTasks((prev) => ({
        ...prev,
        [mode]: {
          ...prev[mode],
          status: 'running',
          selectedTargetId: targetId,
          targetId,
          includeRecommended: includeRec,
          startedAt,
          finishedAt: null,
          requestId,
          error: null,
          fromCache: false,
          hasUnseenResult: false,
        },
      }));

      try {
        const res =
          mode === 'candidate'
            ? await api.matchByCandidate(targetId, ac.signal, includeRec)
            : await api.matchByDemand(targetId, ac.signal, includeRec);

        // Guard against stale/cancelled completion
        if (inFlightRef.current[mode]?.requestId !== requestId || ac.signal.aborted) {
          return { started: true, reason: 'cancelled' };
        }

        const finishedAt = Date.now();
        const durationMs = Math.max(0, finishedAt - startedAt);
        const hardPassCount =
          typeof res.hardPassCount === 'number'
            ? res.hardPassCount
            : res.results.filter((r) => r.hard_pass).length;

        const engineInfo: MatchEngineMeta = {
          mode: res.mode,
          providerName: res.providerName,
          latencyMs: res.latencyMs ?? durationMs,
          scannedCount: res.scannedCount ?? res.results.length,
          hardPassCount,
          excludedCount: res.excludedCount ?? 0,
        };

        const cacheEntry: MatchCacheEntry = {
          mode,
          targetId,
          includeRecommended: includeRec,
          results: res.results,
          engineInfo,
          generatedAt: finishedAt,
          durationMs,
        };

        const cacheKey = makeMatchCacheKey(mode, targetId);
        cacheRef.current = { ...cacheRef.current, [cacheKey]: cacheEntry };
        setCacheMap((prev) => ({ ...prev, [cacheKey]: cacheEntry }));

        const userViewingThisTab = isMatchingPageActiveRef.current && activeTabRef.current === mode;

        setTasks((prev) => {
          const cur = prev[mode];
          // If the user switched dropdown to another target while this ran, restore that target's cache or idle
          if (cur.selectedTargetId && cur.selectedTargetId !== targetId) {
            const selectedCached = cacheRef.current[makeMatchCacheKey(mode, cur.selectedTargetId)];
            if (selectedCached) {
              return {
                ...prev,
                [mode]: {
                  ...cur,
                  status: 'done',
                  targetId: cur.selectedTargetId,
                  startedAt: selectedCached.generatedAt - selectedCached.durationMs,
                  finishedAt: selectedCached.generatedAt,
                  requestId: null,
                  results: selectedCached.results,
                  engineInfo: selectedCached.engineInfo,
                  error: null,
                  fromCache: true,
                  cachedAt: selectedCached.generatedAt,
                  hasUnseenResult: !userViewingThisTab,
                },
              };
            }
            return {
              ...prev,
              [mode]: {
                ...cur,
                status: 'done',
                targetId,
                selectedTargetId: targetId,
                startedAt,
                finishedAt,
                requestId,
                results: res.results,
                engineInfo,
                error: null,
                fromCache: false,
                cachedAt: finishedAt,
                hasUnseenResult: !userViewingThisTab,
              },
            };
          }

          return {
            ...prev,
            [mode]: {
              ...cur,
              status: 'done',
              targetId,
              selectedTargetId: targetId,
              startedAt,
              finishedAt,
              requestId,
              results: res.results,
              engineInfo,
              error: null,
              fromCache: false,
              cachedAt: finishedAt,
              hasUnseenResult: !userViewingThisTab,
            },
          };
        });

        if (!isMatchingPageActiveRef.current) {
          toast(
            'success',
            `${mode === 'demand' ? '岗找人' : '人找岗'}匹配已在后台完成（精选 ${res.results.length} 条），点击左侧「AI 人岗匹配」即可查看`
          );
        } else if (res.results.length === 0) {
          toast('info', '暂未匹配到新的合适对象，可勾选「包含已推/已淘汰」查看历史记录');
        }

        return { started: true };
      } catch (e: any) {
        const isCurrent = inFlightRef.current[mode]?.requestId === requestId;
        if (!isCurrent) {
          return { started: true, reason: 'superseded' };
        }
        const finishedAt = Date.now();
        if (ac.signal.aborted || e?.name === 'AbortError') {
          setTasks((prev) => ({
            ...prev,
            [mode]: {
              ...prev[mode],
              status: 'cancelled',
              finishedAt,
              error: null,
              hasUnseenResult: false,
            },
          }));
        } else {
          const msg = e?.message || '匹配请求失败';
          setTasks((prev) => ({
            ...prev,
            [mode]: {
              ...prev[mode],
              status: 'error',
              finishedAt,
              error: msg,
              hasUnseenResult: false,
            },
          }));
          toast('error', msg);
        }
        return { started: true, reason: 'error' };
      } finally {
        if (inFlightRef.current[mode]?.requestId === requestId) {
          inFlightRef.current[mode] = null;
          abortControllersRef.current[mode] = null;
        }
      }
    },
    [toast]
  );

  const cancelMatch = useCallback(
    (mode: MatchingTab) => {
      const ac = abortControllersRef.current[mode];
      if (!ac && !inFlightRef.current[mode]) return;
      inFlightRef.current[mode] = null;
      abortControllersRef.current[mode] = null;
      ac?.abort();

      setTasks((prev) => ({
        ...prev,
        [mode]: {
          ...prev[mode],
          status: 'cancelled',
          finishedAt: Date.now(),
          error: null,
          hasUnseenResult: false,
        },
      }));
      toast('info', '已取消本次 AI 匹配，服务端同步中止以节省 Token');
    },
    [toast]
  );

  const getElapsedSeconds = useCallback(
    (mode: MatchingTab): number => {
      const task = tasks[mode];
      if (!task.startedAt) return 0;
      if (task.status === 'running') {
        return Math.max(0, Math.floor((nowMs - task.startedAt) / 1000));
      }
      if (task.finishedAt) {
        return Math.max(0, Math.floor((task.finishedAt - task.startedAt) / 1000));
      }
      return 0;
    },
    [tasks, nowMs]
  );

  const getCacheEntry = useCallback(
    (mode: MatchingTab, targetId: number | null): MatchCacheEntry | null => {
      if (!targetId || targetId <= 0) return null;
      return cacheMap[makeMatchCacheKey(mode, targetId)] || null;
    },
    [cacheMap]
  );

  const markRecommendationStage = useCallback((candidateId: number, demandId: number, stage: string) => {
    const key = `${candidateId}-${demandId}`;
    setRecommendedStages((prev) => ({ ...prev, [key]: stage }));

    const patchResults = (list: MatchResultItem[]) =>
      list.map((item) =>
        item.candidate_id === candidateId && item.demand_id === demandId
          ? { ...item, existing_recommendation_stage: stage }
          : item
      );

    setTasks((prev) => ({
      candidate: { ...prev.candidate, results: patchResults(prev.candidate.results) },
      demand: { ...prev.demand, results: patchResults(prev.demand.results) },
    }));

    setCacheMap((prev) => {
      const next: Record<string, MatchCacheEntry> = {};
      for (const [k, entry] of Object.entries(prev)) {
        next[k] = { ...entry, results: patchResults(entry.results) };
      }
      cacheRef.current = next;
      return next;
    });
  }, []);

  const value = useMemo<MatchingContextValue>(
    () => ({
      activeTab,
      setActiveTab,
      tasks,
      cacheMap,
      recommendedStages,
      nowMs,
      anyRunning,
      hasAnyUnseenResult,
      setMatchingPageActive,
      selectTarget,
      selectTargetAndOpen,
      setIncludeRecommended,
      setOnlyHardPass,
      setMinScoreFilter,
      toggleExpandedCard,
      startMatch,
      cancelMatch,
      getElapsedSeconds,
      getCacheEntry,
      markRecommendationStage,
    }),
    [
      activeTab,
      setActiveTab,
      tasks,
      cacheMap,
      recommendedStages,
      nowMs,
      anyRunning,
      hasAnyUnseenResult,
      setMatchingPageActive,
      selectTarget,
      selectTargetAndOpen,
      setIncludeRecommended,
      setOnlyHardPass,
      setMinScoreFilter,
      toggleExpandedCard,
      startMatch,
      cancelMatch,
      getElapsedSeconds,
      getCacheEntry,
      markRecommendationStage,
    ]
  );

  return <MatchingContext.Provider value={value}>{children}</MatchingContext.Provider>;
}

export function useMatching(): MatchingContextValue {
  const ctx = useContext(MatchingContext);
  if (!ctx) {
    throw new Error('useMatching must be used inside MatchingProvider');
  }
  return ctx;
}
