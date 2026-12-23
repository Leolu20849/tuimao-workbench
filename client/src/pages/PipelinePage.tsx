import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Archive,
  ArrowRight,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Flame,
  Kanban,
  LayoutList,
  Link2,
  Loader2,
  Lock,
  MessageSquareText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  REC_STAGES,
  type Candidate,
  type Demand,
  type PageKey,
  type PipelineItem,
  type UnlinkedPipelineCandidate,
} from '../types';
import { EmptyState, KanbanSkeleton, StatusBadge, formatPriorityLabel, useToast } from '../components/ui';
import { SearchableSelect, type SearchableOption } from '../components/SearchableSelect';
import {
  ACTIVE_COLUMNS,
  computeInFlightCount,
  formatCoreTag,
  formatDemandLabel,
  formatInterviewShort,
  getNextStage,
  getStagnantInfo,
  isThisWeekInterview,
  loadPipelinePrefs,
  needsClientFeedback,
  savePipelinePrefs,
  sortPipelineItems,
  type PipelinePrefs,
  type PipelineViewMode,
} from '../components/pipeline/pipelineUtils';
import { NewPipelineModal } from '../components/pipeline/NewPipelineModal';

const COLUMN_PAGE_SIZE = 15;

export function PipelinePage({
  onOpenCandidate,
  onOpenDemand,
  onNavigate,
  onPipelineChanged,
}: {
  onOpenCandidate: (candidateId: number, section?: 'pipeline') => void;
  onOpenDemand: (demandId: number) => void;
  onNavigate: (page: PageKey) => void;
  onPipelineChanged?: (inFlightCount: number) => void;
}) {
  const { toast, confirm } = useToast();

  // Core data
  const [items, setItems] = useState<PipelineItem[]>([]);
  const [stageCounts, setStageCounts] = useState<Record<string, number>>({});
  const [unlinkedCandidates, setUnlinkedCandidates] = useState<UnlinkedPipelineCandidate[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Reference lists for Demand/Group filter, Unlinked binder, and New Pipeline Modal
  const [allDemands, setAllDemands] = useState<Demand[]>([]);
  const [allCandidates, setAllCandidates] = useState<Candidate[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(false);
  const refsLoadedRef = useRef(false);

  // Persisted UI preferences
  const [prefs, setPrefs] = useState<PipelinePrefs>(() => loadPipelinePrefs());
  const updatePrefs = useCallback((patch: Partial<PipelinePrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      savePipelinePrefs(next);
      return next;
    });
  }, []);

  // Navigation & filter state
  const [showRejected, setShowRejected] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [demandScopeFilter, setDemandScopeFilter] = useState<string>(''); // '' | 'demand:123' | 'group:xxx'
  const [onlyStagnant, setOnlyStagnant] = useState(false);
  const [onlyThisWeek, setOnlyThisWeek] = useState(false);
  const [onlyNeedFeedback, setOnlyNeedFeedback] = useState(false);

  // Board pagination state
  const [colLimits, setColLimits] = useState<Record<string, number>>({});

  // Unlinked candidates gentle strip state
  const [unlinkedExpanded, setUnlinkedExpanded] = useState(false);
  const [unlinkedDemandSelections, setUnlinkedDemandSelections] = useState<Record<number, number | string | ''>>({});
  const [bindingCandidateId, setBindingCandidateId] = useState<number | null>(null);

  // Drag & Drop state
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);

  // Modal & withdraw state
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [creatingRec, setCreatingRec] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<number | null>(null);

  const isFirstLoad = useRef(true);

  // 300ms debounced search
  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const loadRefs = useCallback(async (force = false) => {
    if (refsLoadedRef.current && !force) return;
    setLoadingRefs(true);
    try {
      const [dList, cList] = await Promise.all([api.getDemands(), api.getCandidates()]);
      setAllDemands(Array.isArray(dList) ? dList : []);
      setAllCandidates(Array.isArray(cList) ? cList : []);
      refsLoadedRef.current = true;
    } catch {
      // non-fatal, retry on modal open
    } finally {
      setLoadingRefs(false);
    }
  }, []);

  const loadPipeline = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await api.getPipeline({
          search: debouncedSearch || undefined,
        });
        setItems(res.items || []);
        setStageCounts(res.stageCounts || {});
        setUnlinkedCandidates(res.unlinkedCandidates || []);
        if (!debouncedSearch) {
          onPipelineChanged?.(computeInFlightCount(res.stageCounts || {}));
        }
      } catch (e: any) {
        toast('error', e.message || '加载推进记录失败');
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFirstLoad.current = false;
      }
    },
    [debouncedSearch, onPipelineChanged, toast]
  );

  useEffect(() => {
    void loadPipeline(!isFirstLoad.current);
  }, [loadPipeline]);

  // Load demands lazily when unlinked strip expands or new modal opens
  useEffect(() => {
    if (unlinkedExpanded || newModalOpen) {
      void loadRefs(false);
    }
  }, [unlinkedExpanded, newModalOpen, loadRefs]);

  // Build Demand / Group filter options from pipeline items
  const demandScopeOptions: SearchableOption[] = useMemo(() => {
    const groupCounts = new Map<string, { demands: Set<number>; items: number }>();
    const demandMap = new Map<
      number,
      {
        id: number;
        company: string;
        group: string;
        directions: string;
        priority: string;
        confidential: boolean;
        count: number;
      }
    >();

    for (const item of items) {
      if (item.stage === '已淘汰') continue;
      if (item.demand_group_name) {
        const g = groupCounts.get(item.demand_group_name) || { demands: new Set<number>(), items: 0 };
        g.demands.add(item.demand_id);
        g.items += 1;
        groupCounts.set(item.demand_group_name, g);
      }
      const existing = demandMap.get(item.demand_id);
      if (existing) {
        existing.count += 1;
      } else {
        demandMap.set(item.demand_id, {
          id: item.demand_id,
          company: item.demand_company_name,
          group: item.demand_group_name,
          directions: item.demand_directions,
          priority: item.demand_priority,
          confidential: item.demand_is_confidential,
          count: 1,
        });
      }
    }

    const opts: SearchableOption[] = [];
    const sortedGroups = [...groupCounts.entries()].sort((a, b) => b[1].items - a[1].items);
    for (const [groupName, info] of sortedGroups) {
      opts.push({
        value: `group:${groupName}`,
        label: groupName,
        badge: '集团',
        sublabel: `${info.demands.size} 个职位 · ${info.items} 位在途`,
        keywords: `集团 ${groupName}`,
      });
    }

    const sortedDemands = [...demandMap.values()].sort((a, b) => {
      if (a.priority === '重点关注' && b.priority !== '重点关注') return -1;
      if (b.priority === '重点关注' && a.priority !== '重点关注') return 1;
      return b.count - a.count;
    });
    for (const d of sortedDemands) {
      opts.push({
        value: `demand:${d.id}`,
        label: d.company,
        badge: `${d.count}人`,
        sublabel: [d.group, d.directions].filter(Boolean).join(' · '),
        tags: [
          ...(d.priority === '重点关注' ? ['重点'] : []),
          ...(d.confidential ? ['保密'] : []),
        ],
        keywords: `${d.group} ${d.company} ${d.directions} ${d.priority} ${formatPriorityLabel(d.priority)}`,
      });
    }

    return opts;
  }, [items]);

  // Active demand options for inline unlinked binding
  const bindDemandOptions: SearchableOption[] = useMemo(
    () =>
      allDemands
        .filter((d) => d.priority !== '已停止')
        .map((d) => ({
          value: d.id,
          label: d.company_name,
          badge: formatPriorityLabel(d.priority),
          sublabel: [d.group_name, d.directions].filter(Boolean).join(' · '),
          tags: d.is_confidential ? ['保密'] : undefined,
          keywords: `${d.group_name} ${d.company_name} ${d.directions}`,
        })),
    [allDemands]
  );

  const matchesDemandScope = useCallback(
    (item: PipelineItem) => {
      if (demandScopeFilter.startsWith('demand:')) {
        return item.demand_id === Number(demandScopeFilter.slice(7));
      }
      if (demandScopeFilter.startsWith('group:')) {
        return item.demand_group_name === demandScopeFilter.slice(6);
      }
      return true;
    },
    [demandScopeFilter]
  );

  const activeItemsRaw = useMemo(() => items.filter((i) => i.stage !== '已淘汰'), [items]);

  const filteredActiveItems = useMemo(() => {
    return activeItemsRaw.filter((item) => {
      if (!matchesDemandScope(item)) return false;
      if (onlyStagnant && !getStagnantInfo(item).level) return false;
      if (onlyThisWeek && !isThisWeekInterview(item.interview_at)) return false;
      if (onlyNeedFeedback && !needsClientFeedback(item)) return false;
      return true;
    });
  }, [activeItemsRaw, matchesDemandScope, onlyStagnant, onlyThisWeek, onlyNeedFeedback]);

  const rejectedItems = useMemo(
    () => sortPipelineItems(items.filter((i) => i.stage === '已淘汰' && matchesDemandScope(i)), 'latest_updated'),
    [items, matchesDemandScope]
  );

  // Flat list ordered "待处理优先"
  const orderedListItems = useMemo(
    () => sortPipelineItems(filteredActiveItems, 'stagnant_first'),
    [filteredActiveItems]
  );

  // Pre-group and sort active items by stage for Board View
  const stageItemsMap = useMemo(() => {
    const map: Record<string, PipelineItem[]> = {};
    for (const col of ACTIVE_COLUMNS) map[col.stage] = [];
    for (const item of filteredActiveItems) {
      if (!map[item.stage]) map[item.stage] = [];
      map[item.stage].push(item);
    }
    for (const stage of Object.keys(map)) {
      map[stage] = sortPipelineItems(map[stage], 'stagnant_first');
    }
    return map;
  }, [filteredActiveItems]);

  // Attention metric counts (based on all active items, independent of filters)
  const attentionCounts = useMemo(() => {
    let stagnant = 0;
    let thisWeek = 0;
    let needFeedback = 0;
    for (const item of activeItemsRaw) {
      if (getStagnantInfo(item).level) stagnant += 1;
      if (isThisWeekInterview(item.interview_at)) thisWeek += 1;
      if (needsClientFeedback(item)) needFeedback += 1;
    }
    return { stagnant, thisWeek, needFeedback };
  }, [activeItemsRaw]);

  const inFlightTotal = computeInFlightCount(stageCounts);
  const rejectedTotal = stageCounts['已淘汰'] || 0;

  const hasAnyFilter =
    Boolean(searchInput.trim()) ||
    Boolean(demandScopeFilter) ||
    onlyStagnant ||
    onlyThisWeek ||
    onlyNeedFeedback;

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setDemandScopeFilter('');
    setOnlyStagnant(false);
    setOnlyThisWeek(false);
    setOnlyNeedFeedback(false);
  };

  // Optimistic stage move (used by Drag & Drop, Quick-Advance, List inline select)
  const handleMoveStage = async (item: PipelineItem, targetStage: string) => {
    if (item.stage === targetStage) return;

    const prevItems = items;
    const prevCounts = stageCounts;

    const nowStr = new Date().toISOString().slice(0, 19).replace('T', ' ');
    const nextItems = items.map((x) =>
      x.id === item.id
        ? {
            ...x,
            stage: targetStage,
            days_in_stage: 0,
            stage_changed_at: nowStr,
            updated_at: nowStr,
          }
        : x
    );
    const nextCounts = { ...stageCounts };
    nextCounts[item.stage] = Math.max(0, (nextCounts[item.stage] || 0) - 1);
    nextCounts[targetStage] = (nextCounts[targetStage] || 0) + 1;

    setItems(nextItems);
    setStageCounts(nextCounts);

    try {
      const updated = await api.updateRecommendation(item.id, { stage: targetStage });
      setItems((curr) =>
        curr.map((x) =>
          x.id === item.id
            ? {
                ...x,
                stage: updated.stage ?? targetStage,
                days_in_stage: updated.days_in_stage ?? 0,
                stage_changed_at: updated.stage_changed_at ?? x.stage_changed_at,
                candidate_status: updated.candidate_status ?? x.candidate_status,
              }
            : x
        )
      );
      if (!debouncedSearch) {
        onPipelineChanged?.(computeInFlightCount(nextCounts));
      }
      toast(
        'success',
        `「${item.candidate_name} → ${item.demand_company_name}」已推进至「${targetStage}」${
          updated.candidate_status ? `（状态同步：${updated.candidate_status}）` : ''
        }`
      );
    } catch (e: any) {
      setItems(prevItems);
      setStageCounts(prevCounts);
      toast('error', `阶段更新失败，已回滚：${e.message}`);
    }
  };

  // Withdraw recommendation
  const handleWithdrawRecommendation = async (item: PipelineItem) => {
    const ok = await confirm({
      title: `撤回「${item.candidate_name} → ${item.demand_company_name}」的推荐记录？`,
      description:
        '撤回后将删除该推进记录，并自动根据候选人剩余在途推荐重新计算其人才库状态（无其他在途推荐时将回退至「沟通中」）。',
      confirmLabel: '确认撤回',
      cancelLabel: '保留记录',
      danger: true,
    });
    if (!ok) return;

    setWithdrawingId(item.id);
    try {
      const res = await api.deleteRecommendation(item.id);
      toast(
        'info',
        `已撤回该推荐${res.candidate_status ? `，候选人「${item.candidate_name}」状态已重算为「${res.candidate_status}」` : ''}`
      );
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '撤回失败');
    } finally {
      setWithdrawingId(null);
    }
  };

  // Shared helper to create recommendation with 409 anti-collision confirm dialog
  const submitRecommendationWithConflictGuard = async (payload: {
    candidate_id: number;
    demand_id: number;
    stage: string;
    interview_at?: string;
    notes?: string;
  }): Promise<boolean> => {
    try {
      await api.createRecommendation(payload);
      return true;
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409 && err.data?.conflictWarning) {
        const conflictLines = Array.isArray(err.data.conflicts)
          ? err.data.conflicts.map((c: any) => `• ${c.message || `${c.company_name} (${c.stage})`}`).join('\n')
          : '检测到同职位/同公司/同集团 180 天内推荐或淘汰记录。';
        const forceOk = await confirm({
          title: '检测到重复推荐风险预警，仍要继续创建推进？',
          description: conflictLines,
          confirmLabel: '已核实，继续创建',
          cancelLabel: '取消',
          danger: true,
        });
        if (!forceOk) return false;
        await api.createRecommendation({ ...payload, force: true });
        return true;
      }
      throw err;
    }
  };

  // Create new pipeline record from Modal
  const handleCreateNewPipeline = async (payload: {
    candidate_id: number;
    demand_id: number;
    stage: string;
    interview_at: string;
    notes: string;
  }) => {
    setCreatingRec(true);
    try {
      const ok = await submitRecommendationWithConflictGuard(payload);
      if (!ok) return;
      setNewModalOpen(false);
      setShowRejected(false);
      toast('success', `已新建推进流程（阶段：${payload.stage}）`);
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '创建推进失败');
    } finally {
      setCreatingRec(false);
    }
  };

  // Bind an unlinked candidate to a demand directly from the top strip
  const handleBindUnlinkedCandidate = async (cand: UnlinkedPipelineCandidate) => {
    const selectedDemandId = Number(unlinkedDemandSelections[cand.id]);
    if (!selectedDemandId) {
      toast('warning', `请先为「${cand.name}」选择要关联的目标职位`);
      return;
    }
    setBindingCandidateId(cand.id);
    try {
      const ok = await submitRecommendationWithConflictGuard({
        candidate_id: cand.id,
        demand_id: selectedDemandId,
        stage: cand.status,
      });
      if (!ok) return;
      setUnlinkedDemandSelections((prev) => {
        const next = { ...prev };
        delete next[cand.id];
        return next;
      });
      toast('success', `「${cand.name}」已关联职位并进入「${cand.status}」阶段`);
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '绑定失败');
    } finally {
      setBindingCandidateId(null);
    }
  };

  const openCandidatePipelineSection = (item: PipelineItem) => {
    onOpenCandidate(item.candidate_id, 'pipeline');
  };

  const renderEmptyState = () => {
    if (hasAnyFilter) {
      return (
        <EmptyState
          icon={<LayoutList className="w-5 h-5" />}
          title="当前筛选条件下无匹配推进记录"
          description="试试清空搜索词或重置筛选条件。"
          action={
            <button
              type="button"
              onClick={resetAllFilters}
              data-testid="empty-reset-filters-btn"
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium"
            >
              重置筛选
            </button>
          }
        />
      );
    }
    return (
      <EmptyState
        icon={<Sparkles className="w-5 h-5" />}
        title="暂无在途推进记录"
        description="可从 AI 人岗匹配一键发起推荐，或手动选择候选人与目标职位创建第一条推进记录。"
        action={
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => onNavigate('matching')}
              data-testid="empty-go-matching-btn"
              className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium inline-flex items-center gap-1"
            >
              <Sparkles className="w-3.5 h-3.5" /> 去 AI 匹配推荐
            </button>
            <button
              type="button"
              onClick={() => setNewModalOpen(true)}
              data-testid="empty-new-pipeline-btn"
              className="px-3.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1 hover:bg-slate-50"
            >
              <Plus className="w-3.5 h-3.5" /> 从人才库选人 / 新建推进
            </button>
          </div>
        }
      />
    );
  };

  // Render a single Board Card
  const renderBoardCard = (item: PipelineItem) => {
    const stagnant = getStagnantInfo(item);
    const isDragging = draggingId === item.id;
    const coreTag = formatCoreTag(item.candidate_degree, item.candidate_school_tags);
    const nextStage = getNextStage(item.stage);
    const interviewShort = formatInterviewShort(item.interview_at);
    const demandText = formatDemandLabel(item);

    return (
      <div
        key={item.id}
        draggable
        data-testid={`pipeline-card-${item.id}`}
        data-stage={item.stage}
        data-days={item.days_in_stage}
        onDragStart={(e) => {
          setDraggingId(item.id);
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', String(item.id));
        }}
        onDragEnd={() => {
          setDraggingId(null);
          setDragOverStage(null);
        }}
        onClick={() => openCandidatePipelineSection(item)}
        className={`group relative rounded-xl bg-white border px-2.5 py-2 space-y-1 transition-all cursor-pointer select-none ${
          isDragging
            ? 'opacity-40 scale-[0.98] border-blue-400'
            : stagnant.level === 'critical'
              ? 'border-rose-200/90 border-l-[3px] border-l-rose-500 hover:border-rose-300 hover:shadow-sm'
              : stagnant.level === 'warn'
                ? 'border-amber-200/90 border-l-[3px] border-l-amber-400 hover:border-amber-300 hover:shadow-sm'
                : 'border-slate-200/85 hover:border-slate-300 hover:shadow-sm'
        }`}
      >
        {/* Row 1: Candidate Name + Core Short Pill + Right Tabular Stay Days */}
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            <span className="text-[12.5px] font-semibold text-slate-900 truncate leading-tight">
              {item.candidate_name}
            </span>
            {coreTag && (
              <span className="shrink-0 px-1.5 py-[1px] rounded bg-slate-100 text-slate-600 border border-slate-200/70 text-[10px] font-medium leading-tight">
                {coreTag}
              </span>
            )}
          </div>

          <span
            title={`当前阶段已停留 ${item.days_in_stage} 天${stagnant.level ? '（已停滞超期）' : ''}`}
            className={`shrink-0 inline-flex items-center gap-0.5 px-1.5 py-[1px] rounded text-[10px] font-semibold tabular-nums leading-tight ${
              stagnant.level === 'critical'
                ? 'bg-rose-100 text-rose-700'
                : stagnant.level === 'warn'
                  ? 'bg-amber-100 text-amber-800'
                  : 'text-slate-400 bg-slate-50'
            }`}
          >
            {item.days_in_stage}d{stagnant.level ? '+' : ''}
          </span>
        </div>

        {/* Row 2: Demand + Micro Status Icons + Hover Quick-Advance */}
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div
            title={`${item.demand_group_name ? `${item.demand_group_name} · ` : ''}${demandText}`}
            className="text-[11px] text-slate-500 truncate min-w-0 flex-1 leading-tight"
          >
            {demandText}
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {item.demand_priority === '重点关注' && (
              <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" aria-label="重点关注职位" />
            )}
            {item.demand_is_confidential && (
              <Lock className="w-2.5 h-2.5 text-rose-500 shrink-0" aria-label="保密职位" />
            )}
            {interviewShort && (
              <span
                title={`预约面试：${item.interview_at}`}
                className="inline-flex items-center gap-0.5 px-1 py-[1px] rounded bg-blue-50 text-blue-700 text-[10px] font-medium tabular-nums leading-tight"
              >
                <CalendarClock className="w-2.5 h-2.5 shrink-0" />
                {interviewShort}
              </span>
            )}
            {nextStage && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  void handleMoveStage(item, nextStage);
                }}
                title={`快捷推进至「${nextStage}」`}
                data-testid={`card-quick-advance-${item.id}`}
                className="hidden group-hover:inline-flex items-center gap-0.5 px-1.5 py-[2px] rounded-md bg-slate-900 text-white hover:bg-blue-600 text-[10px] font-medium leading-tight transition-colors shadow-2xs"
              >
                推进
                <ArrowRight className="w-2.5 h-2.5" />
              </button>
            )}
            <button
              type="button"
              disabled={withdrawingId === item.id}
              onClick={(e) => {
                e.stopPropagation();
                void handleWithdrawRecommendation(item);
              }}
              title="删除 / 撤回推荐"
              aria-label={`删除 ${item.candidate_name} 的推进记录`}
              data-testid={`card-delete-${item.id}`}
              className="hidden group-hover:inline-flex items-center justify-center p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 disabled:opacity-50 transition-colors"
            >
              {withdrawingId === item.id ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Trash2 className="w-3 h-3" />
              )}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      className="h-screen flex flex-col overflow-hidden px-4 lg:px-5 pt-3 pb-2.5 max-w-[1920px] mx-auto gap-2"
      data-testid="pipeline-page-root"
    >
      {/* Single-Row Command Bar */}
      <header className="shrink-0 bg-white rounded-2xl border border-slate-200/80 shadow-2xs px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {/* Title + In-Flight */}
          <div className="flex items-center gap-2 pr-1 shrink-0">
            <h1 className="text-[15px] font-semibold text-slate-900 tracking-tight whitespace-nowrap">
              推进看板
            </h1>
            <span
              className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 text-[11px] font-semibold tabular-nums whitespace-nowrap"
              data-testid="pipeline-inflight-badge"
            >
              在途 {inFlightTotal}
            </span>
          </div>

          {/* 300ms Debounced Search */}
          <div className="relative w-40 sm:w-48">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="搜姓名 / 公司 / 职位 / 院校..."
              data-testid="pipeline-search-input"
              className="w-full pl-8 pr-6 py-1.5 text-xs rounded-lg border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:border-blue-500 transition-colors"
            />
            {searchInput && (
              <button
                type="button"
                onClick={() => setSearchInput('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                aria-label="清空搜索"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          {/* Demand / Group Filter */}
          <div className="w-40 sm:w-48">
            <SearchableSelect
              compact
              options={demandScopeOptions}
              value={demandScopeFilter}
              onChange={(val) => setDemandScopeFilter(String(val || ''))}
              placeholder="按具体职位 / 集团筛选..."
              emptyText="暂无匹配职位或集团"
            />
          </div>

          {/* Attention Metrics (clickable filters) */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyStagnant((v) => !v)}
              data-testid="filter-stagnant-btn"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 tabular-nums ${
                onlyStagnant
                  ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                  : attentionCounts.stagnant > 0
                    ? 'bg-amber-50/80 text-amber-800 border-amber-200/80 hover:bg-amber-100/70'
                    : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Flame className={`w-3 h-3 ${onlyStagnant ? 'text-white' : 'text-amber-600'}`} />
              停滞超时
              <span className="font-semibold">{attentionCounts.stagnant}</span>
            </button>

            <button
              type="button"
              onClick={() => setOnlyThisWeek((v) => !v)}
              data-testid="filter-this-week-btn"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 tabular-nums ${
                onlyThisWeek
                  ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                  : attentionCounts.thisWeek > 0
                    ? 'bg-blue-50/80 text-blue-800 border-blue-200/80 hover:bg-blue-100/70'
                    : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <CalendarClock className={`w-3 h-3 ${onlyThisWeek ? 'text-white' : 'text-blue-600'}`} />
              本周面试
              <span className="font-semibold">{attentionCounts.thisWeek}</span>
            </button>

            <button
              type="button"
              onClick={() => setOnlyNeedFeedback((v) => !v)}
              data-testid="filter-need-feedback-btn"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 tabular-nums ${
                onlyNeedFeedback
                  ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                  : attentionCounts.needFeedback > 0
                    ? 'bg-violet-50/80 text-violet-800 border-violet-200/80 hover:bg-violet-100/70'
                    : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <MessageSquareText className={`w-3 h-3 ${onlyNeedFeedback ? 'text-white' : 'text-violet-600'}`} />
              待客户反馈
              <span className="font-semibold">{attentionCounts.needFeedback}</span>
            </button>

            {hasAnyFilter && (
              <button
                type="button"
                onClick={resetAllFilters}
                data-testid="reset-filters-btn"
                className="px-2 py-1 rounded-lg text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200/80 hover:bg-blue-100/70 inline-flex items-center gap-1"
              >
                <RotateCcw className="w-3 h-3" />
                重置筛选
              </button>
            )}
          </div>

          {/* Right: Archive Toggle + View Toggle + Refresh + New */}
          <div className="ml-auto flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowRejected((v) => !v)}
              data-testid="toggle-rejected-btn"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 tabular-nums whitespace-nowrap ${
                showRejected
                  ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                  : 'bg-white text-slate-500 border-slate-200/80 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50/50'
              }`}
            >
              <Archive className="w-3 h-3" />
              已淘汰
              <span className="font-semibold">({rejectedTotal})</span>
            </button>

            <div
              className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] font-medium"
              role="group"
              aria-label="视图切换"
            >
              {(
                [
                  { key: 'list', label: '列表', icon: LayoutList },
                  { key: 'board', label: '看板', icon: Kanban },
                ] as Array<{ key: PipelineViewMode; label: string; icon: React.ComponentType<any> }>
              ).map(({ key, label, icon: Icon }) => {
                const active = !showRejected && prefs.viewMode === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => {
                      setShowRejected(false);
                      updatePrefs({ viewMode: key });
                    }}
                    data-testid={`view-toggle-${key}`}
                    className={`px-2 py-1 rounded-md transition-all inline-flex items-center gap-1 ${
                      active
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    {label}
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadPipeline(true)}
              title="刷新数据"
              className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={() => setNewModalOpen(true)}
              data-testid="new-pipeline-btn"
              className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-semibold hover:bg-slate-800 inline-flex items-center gap-1 shadow-2xs whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              新建推进
            </button>
          </div>
        </div>
      </header>

      {/* Gentle Collapsible Banner for Unlinked In-Flight Candidates */}
      {unlinkedCandidates.length > 0 && (
        <section
          className="shrink-0 rounded-xl bg-amber-50/85 border border-amber-200/80 overflow-hidden"
          data-testid="unlinked-candidates-banner"
        >
          <div className="px-3.5 py-1.5 flex items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2 min-w-0 text-amber-900">
              <AlertCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
              <span className="truncate">
                发现 <strong className="tabular-nums">{unlinkedCandidates.length}</strong>{' '}
                位在途候选人尚未关联具体职位（如：
                <span className="font-semibold">{unlinkedCandidates[0].name}</span> ·{' '}
                {unlinkedCandidates[0].status}
                {unlinkedCandidates.length > 1 ? ' 等' : ''}）
              </span>
            </div>
            <button
              type="button"
              onClick={() => setUnlinkedExpanded((v) => !v)}
              data-testid="unlinked-expand-btn"
              className="px-2.5 py-1 rounded-lg bg-white/90 border border-amber-300/80 text-[11px] font-semibold text-amber-900 hover:bg-white inline-flex items-center gap-1 shrink-0"
            >
              <Link2 className="w-3 h-3" />
              {unlinkedExpanded ? '收起' : '展开绑定'}
              {unlinkedExpanded ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
            </button>
          </div>

          {unlinkedExpanded && (
            <div className="border-t border-amber-200/70 bg-white/85 px-3.5 py-2 max-h-52 overflow-y-auto divide-y divide-amber-100">
              {unlinkedCandidates.map((cand) => {
                const isBinding = bindingCandidateId === cand.id;
                const coreTag = formatCoreTag(cand.highest_degree, cand.school_tags);
                return (
                  <div
                    key={cand.id}
                    className="py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => onOpenCandidate(cand.id, 'pipeline')}
                        className="font-semibold text-slate-900 hover:text-blue-600 inline-flex items-center gap-1 shrink-0"
                      >
                        {cand.name}
                        <ExternalLink className="w-3 h-3 opacity-45" />
                      </button>
                      <StatusBadge status={cand.status} />
                      {coreTag && (
                        <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium shrink-0">
                          {coreTag}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500 truncate">
                        {[cand.current_company, cand.current_title, cand.university].filter(Boolean).join(' · ')}
                      </span>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="w-56">
                        <SearchableSelect
                          compact
                          options={bindDemandOptions}
                          value={unlinkedDemandSelections[cand.id] ?? ''}
                          onChange={(val) =>
                            setUnlinkedDemandSelections((prev) => ({ ...prev, [cand.id]: val }))
                          }
                          placeholder={loadingRefs ? '加载职位中...' : '选择关联职位...'}
                          emptyText="暂无可选职位"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={isBinding || !unlinkedDemandSelections[cand.id]}
                        onClick={() => void handleBindUnlinkedCandidate(cand)}
                        data-testid={`bind-unlinked-btn-${cand.id}`}
                        className="px-2.5 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        {isBinding ? <Loader2 className="w-3 h-3 animate-spin" /> : <Link2 className="w-3 h-3" />}
                        绑定
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Main Workspace */}
      <div className="flex-1 min-h-0 flex flex-col">
        {loading ? (
          <div className="flex-1 min-h-0 overflow-hidden">
            <KanbanSkeleton />
          </div>
        ) : showRejected ? (
          /* ================= REJECTED ARCHIVE VIEW ================= */
          <div
            className="flex-1 min-h-0 bg-white rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col overflow-hidden"
            data-testid="pipeline-rejected-view"
          >
            <div className="px-4 py-2.5 border-b border-slate-100 bg-rose-50/45 flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
                <Archive className="w-4 h-4 text-rose-500" />
                已淘汰归档（<span className="tabular-nums">{rejectedItems.length}</span>）
              </div>
              <span className="text-[11px] text-slate-500">
                点击任意行可前往候选人详情；支持直接恢复阶段或撤回推荐（保留 180 天重复推荐校验记录）
              </span>
            </div>

            {rejectedItems.length === 0 ? (
              <div className="flex-1 flex items-center justify-center">
                <EmptyState
                  icon={<Archive className="w-5 h-5" />}
                  title={hasAnyFilter ? '当前筛选条件下无淘汰记录' : '暂无已淘汰归档记录'}
                  description={
                    hasAnyFilter
                      ? '试试清空搜索词或重置筛选条件。'
                      : '当推进记录终止并移入「已淘汰」时，会自动归档于此。'
                  }
                  action={
                    hasAnyFilter ? (
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium"
                      >
                        重置筛选
                      </button>
                    ) : undefined
                  }
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50/95 border-b border-slate-200/80 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2 pl-4 pr-3 font-medium w-[190px]">候选人</th>
                      <th className="py-2 px-3 font-medium w-[230px]">目标公司与职位</th>
                      <th className="py-2 px-3 font-medium">淘汰原因 / 反馈</th>
                      <th className="py-2 px-3 font-medium w-[100px] text-right">更新日期</th>
                      <th className="py-2 pl-3 pr-4 font-medium w-[170px] text-right">恢复 / 操作</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {rejectedItems.map((item) => {
                      const coreTag = formatCoreTag(item.candidate_degree, item.candidate_school_tags);
                      return (
                        <tr
                          key={item.id}
                          onClick={() => openCandidatePipelineSection(item)}
                          className="h-[44px] hover:bg-slate-50/90 cursor-pointer transition-colors"
                        >
                          <td className="py-1.5 pl-4 pr-3">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-semibold text-slate-900 truncate">
                                {item.candidate_name}
                              </span>
                              {coreTag && (
                                <span className="px-1.5 py-[1px] rounded bg-slate-100 text-slate-600 text-[10px] shrink-0">
                                  {coreTag}
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="py-1.5 px-3">
                            <div
                              className="truncate max-w-[220px] font-medium text-slate-800"
                              title={formatDemandLabel(item)}
                            >
                              {formatDemandLabel(item)}
                            </div>
                          </td>
                          <td className="py-1.5 px-3">
                            <div
                              className="truncate max-w-[360px] text-rose-700"
                              title={item.reject_reason || item.client_feedback}
                            >
                              {item.reject_reason || item.client_feedback || '未填写淘汰原因'}
                            </div>
                          </td>
                          <td className="py-1.5 px-3 text-right text-[11px] text-slate-400 tabular-nums whitespace-nowrap">
                            {(item.updated_at || '').slice(0, 10)}
                          </td>
                          <td
                            className="py-1.5 pl-3 pr-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1.5">
                              <select
                                aria-label={`恢复 ${item.candidate_name} 阶段`}
                                value={item.stage}
                                onChange={(e) => void handleMoveStage(item, e.target.value)}
                                className="px-1.5 py-1 text-[11px] rounded-md border border-slate-200 bg-white text-slate-700"
                              >
                                {REC_STAGES.map((st) => (
                                  <option key={st} value={st}>
                                    {st}
                                  </option>
                                ))}
                              </select>
                              <button
                                type="button"
                                disabled={withdrawingId === item.id}
                                onClick={() => void handleWithdrawRecommendation(item)}
                                title="删除 / 撤回推荐"
                                className="p-1 rounded-md text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200 disabled:opacity-50"
                              >
                                {withdrawingId === item.id ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : prefs.viewMode === 'list' ? (
          /* ================= LIST VIEW (Default, Pending-First) ================= */
          <div
            className="flex-1 min-h-0 bg-white rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col overflow-hidden"
            data-testid="pipeline-list-view"
          >
            {orderedListItems.length === 0 ? (
              <div className="flex-1 flex items-center justify-center">{renderEmptyState()}</div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                <table className="w-full min-w-[960px] text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200/80 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2 pl-4 pr-2 font-medium w-[195px]">候选人</th>
                      <th className="py-2 px-2.5 font-medium w-[240px]">目标公司与职位</th>
                      <th className="py-2 px-2.5 font-medium w-[112px]">当前阶段</th>
                      <th className="py-2 px-2.5 font-medium w-[84px] text-right">停留天数</th>
                      <th className="py-2 px-2.5 font-medium w-[116px]">面试时间</th>
                      <th className="py-2 px-2.5 font-medium">最新反馈</th>
                      <th className="py-2 pl-2 pr-4 font-medium w-[156px] text-right">快捷操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {orderedListItems.map((item) => {
                      const stagnant = getStagnantInfo(item);
                      const coreTag = formatCoreTag(item.candidate_degree, item.candidate_school_tags);
                      const nextStage = getNextStage(item.stage);
                      const interviewShort = formatInterviewShort(item.interview_at);

                      return (
                        <tr
                          key={item.id}
                          onClick={() => openCandidatePipelineSection(item)}
                          data-testid={`pipeline-list-row-${item.id}`}
                          className={`h-[44px] border-b border-slate-100 cursor-pointer transition-colors ${
                            stagnant.level === 'critical'
                              ? 'bg-rose-50/20 hover:bg-rose-50/45'
                              : stagnant.level === 'warn'
                                ? 'bg-amber-50/15 hover:bg-amber-50/35'
                                : 'hover:bg-slate-50/90'
                          }`}
                        >
                          {/* Candidate */}
                          <td className="py-1.5 pl-4 pr-2">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-semibold text-slate-900 truncate max-w-[95px]">
                                {item.candidate_name}
                              </span>
                              {coreTag ? (
                                <span className="px-1.5 py-[1px] rounded bg-slate-100 text-slate-600 text-[10px] font-medium shrink-0">
                                  {coreTag}
                                </span>
                              ) : item.candidate_university ? (
                                <span className="text-[10.5px] text-slate-400 truncate max-w-[85px]">
                                  {item.candidate_university}
                                </span>
                              ) : null}
                            </div>
                          </td>

                          {/* Target Company & Demand */}
                          <td className="py-1.5 px-2.5">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {item.demand_priority === '重点关注' && (
                                <Star className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0" />
                              )}
                              {item.demand_is_confidential && (
                                <Lock className="w-3 h-3 text-rose-500 shrink-0" />
                              )}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenDemand(item.demand_id);
                                }}
                                title={`${item.demand_group_name ? `${item.demand_group_name} · ` : ''}${formatDemandLabel(item)}（点击打开职位）`}
                                className="truncate max-w-[205px] text-slate-800 font-medium hover:text-blue-600 hover:underline text-left"
                              >
                                {formatDemandLabel(item)}
                              </button>
                            </div>
                          </td>

                          {/* Inline Stage Selector */}
                          <td className="py-1.5 px-2.5" onClick={(e) => e.stopPropagation()}>
                            <select
                              aria-label={`切换 ${item.candidate_name} 阶段`}
                              value={item.stage}
                              onChange={(e) => void handleMoveStage(item, e.target.value)}
                              className="px-1.5 py-1 text-[11px] font-medium rounded-md border border-slate-200 bg-white hover:border-slate-300 text-slate-700 focus:outline-none focus:border-blue-500"
                            >
                              {REC_STAGES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </td>

                          {/* Days in Stage */}
                          <td className="py-1.5 px-2.5 text-right whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-semibold tabular-nums ${
                                stagnant.level === 'critical'
                                  ? 'bg-rose-100 text-rose-700'
                                  : stagnant.level === 'warn'
                                    ? 'bg-amber-100 text-amber-800'
                                    : 'text-slate-500'
                              }`}
                            >
                              {item.days_in_stage}d{stagnant.level ? '+' : ''}
                            </span>
                          </td>

                          {/* Interview Time */}
                          <td className="py-1.5 px-2.5 whitespace-nowrap">
                            {interviewShort ? (
                              <span
                                title={item.interview_at}
                                className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 tabular-nums"
                              >
                                <CalendarClock className="w-3 h-3 shrink-0" />
                                {interviewShort}
                              </span>
                            ) : (
                              <span className="text-slate-300">—</span>
                            )}
                          </td>

                          {/* Latest Feedback */}
                          <td className="py-1.5 px-2.5">
                            <div
                              className="truncate max-w-[280px] text-[11px] text-slate-600"
                              title={item.client_feedback || item.notes || ''}
                            >
                              {item.client_feedback || item.notes || (
                                <span className="text-slate-300">—</span>
                              )}
                            </div>
                          </td>

                          {/* Quick Advance / Detail / Withdraw */}
                          <td
                            className="py-1.5 pl-2 pr-4 text-right whitespace-nowrap"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <div className="inline-flex items-center gap-1">
                              {nextStage && (
                                <button
                                  type="button"
                                  onClick={() => void handleMoveStage(item, nextStage)}
                                  title={`推进至「${nextStage}」`}
                                  className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-900 text-slate-700 hover:text-white text-[10.5px] font-medium inline-flex items-center gap-0.5 transition-colors"
                                >
                                  推进
                                  <ArrowRight className="w-2.5 h-2.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openCandidatePipelineSection(item)}
                                className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:border-blue-400 hover:text-blue-700 text-[10.5px] font-medium text-slate-600 transition-colors"
                              >
                                详情
                              </button>
                              <button
                                type="button"
                                disabled={withdrawingId === item.id}
                                onClick={() => void handleWithdrawRecommendation(item)}
                                title="删除 / 撤回推荐"
                                className="p-1 rounded-md text-slate-400 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                              >
                                {withdrawingId === item.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Trash2 className="w-3 h-3" />
                                )}
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* ================= BOARD VIEW (Secondary, Draggable Columns) ================= */
          <div className="flex-1 min-h-0 flex flex-col" data-testid="pipeline-board-view">
            {filteredActiveItems.length === 0 ? (
              <div className="flex-1 min-h-0 bg-white rounded-2xl border border-slate-200/80 shadow-2xs flex items-center justify-center">
                {renderEmptyState()}
              </div>
            ) : (
              <div className="flex-1 min-h-0 flex gap-2.5 overflow-x-auto overflow-y-hidden pb-0.5">
                {ACTIVE_COLUMNS.map((col) => {
                  const colItems = stageItemsMap[col.stage] || [];
                  const stagnantInCol = colItems.filter((i) => Boolean(getStagnantInfo(i).level)).length;
                  const isOver = dragOverStage === col.stage;

                  const handleDragOver = (e: React.DragEvent) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    if (dragOverStage !== col.stage) setDragOverStage(col.stage);
                  };

                  const handleDragLeave = (e: React.DragEvent) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                      setDragOverStage((curr) => (curr === col.stage ? null : curr));
                    }
                  };

                  const handleDrop = (e: React.DragEvent) => {
                    e.preventDefault();
                    setDragOverStage(null);
                    const rawId = e.dataTransfer.getData('text/plain');
                    const recId = Number(rawId || draggingId);
                    setDraggingId(null);
                    const dragged = items.find((x) => x.id === recId);
                    if (dragged && dragged.stage !== col.stage) {
                      void handleMoveStage(dragged, col.stage);
                    }
                  };

                  const currentLimit = colLimits[col.stage] ?? COLUMN_PAGE_SIZE;
                  const visibleItems = colItems.slice(0, currentLimit);
                  const remainingCount = Math.max(0, colItems.length - visibleItems.length);

                  return (
                    <div
                      key={col.stage}
                      onDragOver={handleDragOver}
                      onDragLeave={handleDragLeave}
                      onDrop={handleDrop}
                      data-testid={`pipeline-col-${col.stage}`}
                      className={`h-full rounded-2xl border transition-all flex flex-col overflow-hidden min-w-[250px] flex-1 basis-[260px] ${
                        isOver ? col.dropRing : 'bg-slate-100/65 border-slate-200/80'
                      }`}
                    >
                      {/* Sticky Column Header */}
                      <div
                        className={`px-3 py-2 border-b flex items-center justify-between gap-2 shrink-0 ${col.headerBg}`}
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className={`w-2 h-2 rounded-full shrink-0 ${col.dot}`} />
                          <span className="text-xs font-semibold text-slate-800 truncate">{col.label}</span>
                          <span className="px-1.5 py-0.2 rounded-full bg-white/95 border border-slate-200/80 text-[10.5px] font-semibold text-slate-700 tabular-nums">
                            {colItems.length}
                          </span>
                          {stagnantInCol > 0 && (
                            <span
                              title={`本列有 ${stagnantInCol} 条停滞超期`}
                              className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-rose-100/90 text-rose-700 text-[10px] font-semibold tabular-nums"
                            >
                              <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                              {stagnantInCol}
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Independent Scrollable Cards Area */}
                      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5">
                        {colItems.length === 0 ? (
                          <div
                            className={`py-8 px-3 text-center rounded-xl border border-dashed text-[11px] transition-colors ${
                              isOver
                                ? 'border-blue-400 bg-white/80 text-blue-700 font-medium'
                                : 'border-slate-200/90 text-slate-400'
                            }`}
                          >
                            {isOver ? `松开以移入「${col.label}」` : '暂无记录，可拖拽卡片至此'}
                          </div>
                        ) : (
                          visibleItems.map((item) => renderBoardCard(item))
                        )}

                        {/* Progressive Column Truncation Controls */}
                        {remainingCount > 0 && (
                          <div className="pt-1 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() =>
                                setColLimits((prev) => ({
                                  ...prev,
                                  [col.stage]: (prev[col.stage] ?? COLUMN_PAGE_SIZE) + COLUMN_PAGE_SIZE,
                                }))
                              }
                              data-testid={`expand-remaining-${col.stage}`}
                              className="flex-1 py-1.5 px-2.5 rounded-xl bg-white hover:bg-blue-50/60 border border-slate-200/90 hover:border-blue-300 text-[11px] font-semibold text-slate-700 hover:text-blue-700 transition-colors tabular-nums"
                            >
                              展开剩余 {remainingCount} 条
                            </button>
                            {remainingCount > COLUMN_PAGE_SIZE && (
                              <button
                                type="button"
                                onClick={() =>
                                  setColLimits((prev) => ({
                                    ...prev,
                                    [col.stage]: colItems.length,
                                  }))
                                }
                                className="py-1.5 px-2.5 rounded-xl bg-white/80 hover:bg-white border border-slate-200/80 text-[11px] font-medium text-slate-500 hover:text-slate-800 transition-colors whitespace-nowrap"
                              >
                                全部
                              </button>
                            )}
                          </div>
                        )}

                        {remainingCount === 0 && colItems.length > COLUMN_PAGE_SIZE && (
                          <div className="pt-1 text-center">
                            <button
                              type="button"
                              onClick={() =>
                                setColLimits((prev) => ({
                                  ...prev,
                                  [col.stage]: COLUMN_PAGE_SIZE,
                                }))
                              }
                              className="py-1 px-3 rounded-lg text-[11px] text-slate-400 hover:text-slate-700 hover:bg-white/80 transition-colors"
                            >
                              收起至前 {COLUMN_PAGE_SIZE} 条
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* New Pipeline Modal */}
      <NewPipelineModal
        open={newModalOpen}
        candidates={allCandidates}
        demands={allDemands}
        loadingRefs={loadingRefs}
        submitting={creatingRec}
        onClose={() => setNewModalOpen(false)}
        onSubmit={handleCreateNewPipeline}
      />
    </div>
  );
}
