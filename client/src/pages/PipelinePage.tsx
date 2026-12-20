import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowRight,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Columns3,
  ExternalLink,
  Flame,
  FolderKanban,
  Kanban,
  LayoutList,
  Link2,
  Loader2,
  Lock,
  Maximize2,
  MessageSquareText,
  Minimize2,
  PanelLeftClose,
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
  loadPipelinePrefs,
  savePipelinePrefs,
  sortPipelineItems,
  type PipelineDensity,
  type PipelinePrefs,
  type PipelineSortKey,
  type PipelineViewMode,
} from '../components/pipeline/pipelineUtils';
import {
  PipelineDetailDrawer,
  type PipelineEditPayload,
} from '../components/pipeline/PipelineDetailDrawer';
import { NewPipelineModal } from '../components/pipeline/NewPipelineModal';

const COLUMN_PAGE_SIZE = 15;

export function PipelinePage({
  onOpenCandidate,
  onOpenDemand,
  onNavigate,
  onPipelineChanged,
}: {
  onOpenCandidate: (candidateId: number) => void;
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
  const [focusedStage, setFocusedStage] = useState<string | null>(null);
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [demandScopeFilter, setDemandScopeFilter] = useState<string>(''); // '' | 'demand:123' | 'group:xxx'
  const [onlyStagnant, setOnlyStagnant] = useState(false);
  const [onlyKeyPriority, setOnlyKeyPriority] = useState(false);
  const [onlyConfidential, setOnlyConfidential] = useState(false);

  // Column UI state (collapse, progressive limit, demand-group collapse, list section collapse)
  const [manualCollapsedCols, setManualCollapsedCols] = useState<Record<string, boolean>>({});
  const [colLimits, setColLimits] = useState<Record<string, number>>({});
  const [collapsedDemandGroups, setCollapsedDemandGroups] = useState<Record<string, boolean>>({});
  const [collapsedListStages, setCollapsedListStages] = useState<Record<string, boolean>>({});

  // Unlinked candidates gentle strip state
  const [unlinkedExpanded, setUnlinkedExpanded] = useState(false);
  const [unlinkedDemandSelections, setUnlinkedDemandSelections] = useState<Record<number, number | string | ''>>({});
  const [bindingCandidateId, setBindingCandidateId] = useState<number | null>(null);

  // Drag & Drop state
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);

  // Drawer & Modal state
  const [activeDrawerItemId, setActiveDrawerItemId] = useState<number | null>(null);
  const [savingDrawer, setSavingDrawer] = useState(false);
  const [deletingRec, setDeletingRec] = useState(false);
  const [newModalOpen, setNewModalOpen] = useState(false);
  const [creatingRec, setCreatingRec] = useState(false);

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
        toast('error', e.message || '加载推进看板失败');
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

  // Filtered & sorted active / rejected items
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (demandScopeFilter.startsWith('demand:')) {
        const targetId = Number(demandScopeFilter.slice(7));
        if (item.demand_id !== targetId) return false;
      } else if (demandScopeFilter.startsWith('group:')) {
        const targetGroup = demandScopeFilter.slice(6);
        if (item.demand_group_name !== targetGroup) return false;
      }
      if (onlyStagnant && !getStagnantInfo(item).level) return false;
      if (onlyKeyPriority && item.demand_priority !== '重点关注') return false;
      if (onlyConfidential && !item.demand_is_confidential) return false;
      return true;
    });
  }, [items, demandScopeFilter, onlyStagnant, onlyKeyPriority, onlyConfidential]);

  const activeItems = useMemo(
    () => filteredItems.filter((i) => i.stage !== '已淘汰'),
    [filteredItems]
  );

  const rejectedItems = useMemo(
    () => sortPipelineItems(filteredItems.filter((i) => i.stage === '已淘汰'), 'latest_updated'),
    [filteredItems]
  );

  // Pre-group and sort active items by stage
  const stageItemsMap = useMemo(() => {
    const map: Record<string, PipelineItem[]> = {};
    for (const col of ACTIVE_COLUMNS) map[col.stage] = [];
    for (const item of activeItems) {
      if (!map[item.stage]) map[item.stage] = [];
      map[item.stage].push(item);
    }
    for (const stage of Object.keys(map)) {
      map[stage] = sortPipelineItems(map[stage], prefs.sortBy);
    }
    return map;
  }, [activeItems, prefs.sortBy]);

  // Flat ordered visible list for Drawer ↑/↓ navigation
  const orderedVisibleItems = useMemo(() => {
    if (showRejected) return rejectedItems;
    const stages = focusedStage ? [focusedStage] : ACTIVE_COLUMNS.map((c) => c.stage);
    const list: PipelineItem[] = [];
    for (const st of stages) {
      const arr = stageItemsMap[st] || [];
      list.push(...arr);
    }
    return list;
  }, [showRejected, rejectedItems, focusedStage, stageItemsMap]);

  const activeDrawerItem = useMemo(() => {
    if (activeDrawerItemId === null) return null;
    return items.find((x) => x.id === activeDrawerItemId) || null;
  }, [items, activeDrawerItemId]);

  const activeDrawerIndex = useMemo(() => {
    if (activeDrawerItemId === null) return -1;
    return orderedVisibleItems.findIndex((x) => x.id === activeDrawerItemId);
  }, [orderedVisibleItems, activeDrawerItemId]);

  const handleDrawerNavigateRelative = useCallback(
    (delta: -1 | 1) => {
      if (orderedVisibleItems.length === 0) return;
      const idx = orderedVisibleItems.findIndex((x) => x.id === activeDrawerItemId);
      if (idx === -1) return;
      const nextIdx = idx + delta;
      if (nextIdx >= 0 && nextIdx < orderedVisibleItems.length) {
        setActiveDrawerItemId(orderedVisibleItems[nextIdx].id);
      }
    },
    [orderedVisibleItems, activeDrawerItemId]
  );

  // Counts
  const stagnantTotal = useMemo(
    () => items.filter((i) => i.stage !== '已淘汰' && Boolean(getStagnantInfo(i).level)).length,
    [items]
  );
  const inFlightTotal = computeInFlightCount(stageCounts);
  const rejectedTotal = stageCounts['已淘汰'] || 0;

  const hasAnyFilter =
    Boolean(searchInput.trim()) ||
    Boolean(demandScopeFilter) ||
    Boolean(focusedStage) ||
    onlyStagnant ||
    onlyKeyPriority ||
    onlyConfidential;

  const resetAllFilters = () => {
    setSearchInput('');
    setDebouncedSearch('');
    setDemandScopeFilter('');
    setFocusedStage(null);
    setOnlyStagnant(false);
    setOnlyKeyPriority(false);
    setOnlyConfidential(false);
  };

  // Optimistic stage move (used by Drag & Drop, hover Quick-Advance, List inline select)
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

    // If user moved into a manually collapsed column, auto-uncollapse it so they see the moved card
    if (manualCollapsedCols[targetStage]) {
      setManualCollapsedCols((prev) => ({ ...prev, [targetStage]: false }));
    }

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

  // Save from Detail Drawer
  const handleSaveDrawer = async (item: PipelineItem, payload: PipelineEditPayload) => {
    setSavingDrawer(true);
    try {
      const updated = await api.updateRecommendation(item.id, payload);
      toast(
        'success',
        `推进记录已保存${updated.candidate_status ? `（候选人状态：${updated.candidate_status}）` : ''}`
      );
      // If moved to 已淘汰 while viewing active board/list, close drawer cleanly
      if (!showRejected && payload.stage === '已淘汰') {
        setActiveDrawerItemId(null);
      }
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '保存失败');
    } finally {
      setSavingDrawer(false);
    }
  };

  // Withdraw recommendation
  const handleWithdrawRecommendation = async (item: PipelineItem) => {
    const ok = await confirm({
      title: `撤回「${item.candidate_name} → ${item.demand_company_name}」的推荐记录？`,
      description:
        '撤回后将删除该推进卡片，并自动根据候选人剩余在途推荐重新计算其人才库状态（无其他在途推荐时将回退至「沟通中」）。',
      confirmLabel: '确认撤回',
      cancelLabel: '保留记录',
      danger: true,
    });
    if (!ok) return;

    setDeletingRec(true);
    try {
      const res = await api.deleteRecommendation(item.id);
      if (activeDrawerItemId === item.id) setActiveDrawerItemId(null);
      toast(
        'info',
        `已撤回该推荐${res.candidate_status ? `，候选人「${item.candidate_name}」状态已重算为「${res.candidate_status}」` : ''}`
      );
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '撤回失败');
    } finally {
      setDeletingRec(false);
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

  // Create new pipeline card from Modal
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
      toast('success', `「${cand.name}」已关联职位并上线至「${cand.status}」列`);
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '绑定失败');
    } finally {
      setBindingCandidateId(null);
    }
  };

  // Render a single Board Card (Compact ~62px or Standard ~88px)
  const renderBoardCard = (item: PipelineItem, hideDemandLine = false) => {
    const stagnant = getStagnantInfo(item);
    const isDragging = draggingId === item.id;
    const coreTag = formatCoreTag(item.candidate_degree, item.candidate_school_tags);
    const nextStage = getNextStage(item.stage);
    const interviewShort = formatInterviewShort(item.interview_at);
    const demandText = formatDemandLabel(item);
    const candSubText = [item.candidate_company, item.candidate_title || item.candidate_university]
      .filter(Boolean)
      .join(' · ');
    const isSelectedInDrawer = activeDrawerItemId === item.id;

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
        onClick={() => setActiveDrawerItemId(item.id)}
        className={`group relative rounded-xl bg-white border transition-all cursor-pointer select-none ${
          prefs.density === 'compact' ? 'px-2.5 py-2 space-y-1' : 'px-3 py-2.5 space-y-1.5'
        } ${
          isDragging
            ? 'opacity-40 scale-[0.98] border-blue-400'
            : isSelectedInDrawer
              ? 'border-blue-500 ring-2 ring-blue-100 shadow-xs'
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

        {/* Row 2: Demand (or Candidate background when grouped by demand) + Micro Status Icons + Hover Quick-Advance */}
        <div className="flex items-center justify-between gap-1.5 min-w-0">
          <div
            title={
              hideDemandLine
                ? candSubText || item.candidate_university || ''
                : `${item.demand_group_name ? `${item.demand_group_name} · ` : ''}${demandText}`
            }
            className="text-[11px] text-slate-500 truncate min-w-0 flex-1 leading-tight"
          >
            {hideDemandLine ? candSubText || item.candidate_university || '背景待补充' : demandText}
          </div>

          {/* Right side: micro icons + hover '推进 →' button */}
          <div className="flex items-center gap-1 shrink-0">
            {item.demand_priority === '重点关注' && (
              <Star
                className="w-3 h-3 text-amber-500 fill-amber-400 shrink-0"
                aria-label="重点关注职位"
              />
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
          </div>
        </div>

        {/* Row 3 (Standard mode only): Single-line feedback / company / match summary */}
        {prefs.density === 'standard' && (
          <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-slate-100/90 text-[10.5px] text-slate-500 min-w-0">
            <div className="flex items-center gap-1 truncate min-w-0 flex-1">
              {item.client_feedback ? (
                <>
                  <MessageSquareText className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate text-slate-600" title={item.client_feedback}>
                    {item.client_feedback}
                  </span>
                </>
              ) : (
                <span className="truncate text-slate-400">
                  {candSubText || item.notes || '点击记录反馈或预约面试'}
                </span>
              )}
            </div>
            {item.match_score != null && (
              <span className="shrink-0 text-[10px] font-semibold text-slate-400 tabular-nums">
                {item.match_score}分
              </span>
            )}
          </div>
        )}
      </div>
    );
  };

  // Columns to display in Board View
  const visibleBoardColumns = useMemo(() => {
    if (focusedStage) {
      return ACTIVE_COLUMNS.filter((c) => c.stage === focusedStage);
    }
    return ACTIVE_COLUMNS;
  }, [focusedStage]);

  return (
    <div
      className="h-screen flex flex-col overflow-hidden px-4 lg:px-5 pt-3 pb-2.5 max-w-[1920px] mx-auto gap-2"
      data-testid="pipeline-page-root"
    >
      {/* Top Minimalist 2-Row Command Bar */}
      <header className="shrink-0 bg-white rounded-2xl border border-slate-200/80 shadow-2xs px-3.5 py-2 space-y-2">
        {/* Row 1: Primary Title + Stage Quick-Pills + Segmented Controls + New Action */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Left: Title + In-Flight + Clickable Stage Quick-Pills + Rejected Toggle */}
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <div className="flex items-center gap-2 pr-1">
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

            <div className="h-4 w-px bg-slate-200 hidden sm:block" />

            {/* Clickable Stage Quick-Pills */}
            <div className="flex flex-wrap items-center gap-1" role="group" aria-label="阶段快览">
              {ACTIVE_COLUMNS.map((col) => {
                const count = stageCounts[col.stage] || 0;
                const isFocused = !showRejected && focusedStage === col.stage;
                return (
                  <button
                    key={col.stage}
                    type="button"
                    onClick={() => {
                      setShowRejected(false);
                      setFocusedStage((prev) => (prev === col.stage ? null : col.stage));
                    }}
                    data-testid={`stage-pill-${col.stage}`}
                    title={isFocused ? '点击取消单列聚焦' : `点击聚焦「${col.label}」阶段`}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1.5 tabular-nums whitespace-nowrap ${
                      isFocused
                        ? col.pillActive
                        : count > 0
                          ? 'bg-slate-50/90 text-slate-700 border-slate-200/80 hover:bg-slate-100'
                          : 'bg-white text-slate-400 border-slate-200/60 hover:text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                        isFocused ? 'bg-white' : col.dot
                      }`}
                    />
                    <span>{col.label}</span>
                    <span className={`font-semibold ${isFocused ? 'text-white/95' : ''}`}>
                      {count}
                    </span>
                  </button>
                );
              })}

              {/* Rejected Archive Toggle */}
              <button
                type="button"
                onClick={() => {
                  setShowRejected((v) => !v);
                  setFocusedStage(null);
                }}
                data-testid="toggle-rejected-btn"
                className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 tabular-nums whitespace-nowrap ml-0.5 ${
                  showRejected
                    ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                    : 'bg-white text-slate-500 border-slate-200/80 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50/50'
                }`}
              >
                <Archive className="w-3 h-3" />
                已淘汰
                <span className="font-semibold">({rejectedTotal})</span>
              </button>
            </div>
          </div>

          {/* Right: Persisted Segmented Controls + New Action */}
          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            {/* 1. View Toggle: Board / List */}
            <div
              className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] font-medium"
              role="group"
              aria-label="视图切换"
            >
              {(
                [
                  { key: 'board', label: '看板', icon: Kanban },
                  { key: 'list', label: '列表', icon: LayoutList },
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

            {/* Board-only controls: Density, Group-by-Demand, Collapse Empty */}
            {!showRejected && prefs.viewMode === 'board' && (
              <>
                {/* 2. Density Toggle */}
                <div
                  className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] font-medium"
                  role="group"
                  aria-label="卡片密度"
                >
                  {(
                    [
                      { key: 'compact', label: '紧凑' },
                      { key: 'standard', label: '标准' },
                    ] as Array<{ key: PipelineDensity; label: string }>
                  ).map(({ key, label }) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => updatePrefs({ density: key })}
                      data-testid={`density-toggle-${key}`}
                      className={`px-2 py-1 rounded-md transition-all ${
                        prefs.density === key
                          ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* 3. Grouping Toggle: Flat / Group by Demand */}
                <div
                  className="inline-flex p-0.5 rounded-lg bg-slate-100 border border-slate-200/80 text-[11px] font-medium"
                  role="group"
                  aria-label="列内分组"
                >
                  <button
                    type="button"
                    onClick={() => updatePrefs({ groupByDemand: false })}
                    data-testid="group-toggle-flat"
                    className={`px-2 py-1 rounded-md transition-all ${
                      !prefs.groupByDemand
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    平铺
                  </button>
                  <button
                    type="button"
                    onClick={() => updatePrefs({ groupByDemand: true })}
                    data-testid="group-toggle-demand"
                    className={`px-2 py-1 rounded-md transition-all inline-flex items-center gap-1 ${
                      prefs.groupByDemand
                        ? 'bg-white text-slate-900 shadow-2xs font-semibold'
                        : 'text-slate-500 hover:text-slate-800'
                    }`}
                  >
                    <FolderKanban className="w-3 h-3" />
                    按职位分组
                  </button>
                </div>

                {/* 4. Collapse Empty Columns Toggle */}
                <button
                  type="button"
                  onClick={() => {
                    setManualCollapsedCols({});
                    updatePrefs({ collapseEmpty: !prefs.collapseEmpty });
                  }}
                  data-testid="toggle-collapse-empty"
                  title="开启后，0 条卡片的空列自动折成 44px 窄条（仍支持拖拽落点）"
                  className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 ${
                    prefs.collapseEmpty
                      ? 'bg-blue-50 text-blue-700 border-blue-200/90'
                      : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <Columns3 className="w-3 h-3" />
                  折叠空列
                </button>
              </>
            )}

            {/* Refresh Button */}
            <button
              type="button"
              disabled={refreshing}
              onClick={() => void loadPipeline(true)}
              title="刷新看板"
              className="p-1.5 rounded-lg bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            </button>

            {/* 5. + New Pipeline Button */}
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

        {/* Row 2: Search + Demand/Group SearchableSelect + Smart Sort + Quick Filter Capsules */}
        <div className="flex flex-wrap items-center gap-2 pt-1.5 border-t border-slate-100">
          {/* 300ms Debounced Search */}
          <div className="relative w-52 sm:w-60">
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

          {/* Demand / Group Filter (SearchableSelect compact) */}
          <div className="w-52 sm:w-64">
            <SearchableSelect
              compact
              options={demandScopeOptions}
              value={demandScopeFilter}
              onChange={(val) => setDemandScopeFilter(String(val || ''))}
              placeholder="按具体职位 / 集团筛选..."
              emptyText="暂无匹配职位或集团"
            />
          </div>

          {/* Smart Sort Selector */}
          <div className="inline-flex items-center gap-1.5">
            <span className="text-[11px] text-slate-400 hidden md:inline">排序</span>
            <select
              aria-label="排序方式"
              value={prefs.sortBy}
              onChange={(e) => updatePrefs({ sortBy: e.target.value as PipelineSortKey })}
              data-testid="pipeline-sort-select"
              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white text-slate-700 font-medium focus:outline-none focus:border-blue-500"
            >
              <option value="stagnant_first">停滞超时优先</option>
              <option value="priority_first">重点关注优先</option>
              <option value="latest_updated">最新动态</option>
              <option value="interview_soon">预约面试临近</option>
            </select>
          </div>

          <div className="h-4 w-px bg-slate-200 hidden md:block" />

          {/* Quick Filter Capsules */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setOnlyStagnant((v) => !v)}
              data-testid="filter-stagnant-btn"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 tabular-nums ${
                onlyStagnant
                  ? 'bg-rose-600 text-white border-rose-600 shadow-2xs'
                  : stagnantTotal > 0
                    ? 'bg-amber-50/80 text-amber-800 border-amber-200/80 hover:bg-amber-100/70'
                    : 'bg-slate-50 text-slate-500 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Flame className={`w-3 h-3 ${onlyStagnant ? 'text-white' : 'text-amber-600'}`} />
              仅看停滞超时
              <span className="font-semibold">({stagnantTotal})</span>
            </button>

            <button
              type="button"
              onClick={() => setOnlyKeyPriority((v) => !v)}
              data-testid="filter-priority-btn"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 ${
                onlyKeyPriority
                  ? 'bg-amber-500 text-white border-amber-500 shadow-2xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Star className={`w-3 h-3 ${onlyKeyPriority ? 'fill-white text-white' : 'text-amber-500'}`} />
              仅看重点关注
            </button>

            <button
              type="button"
              onClick={() => setOnlyConfidential((v) => !v)}
              data-testid="filter-confidential-btn"
              className={`px-2 py-1 rounded-lg text-[11px] font-medium border transition-all inline-flex items-center gap-1 ${
                onlyConfidential
                  ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                  : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Lock className={`w-3 h-3 ${onlyConfidential ? 'text-white' : 'text-rose-500'}`} />
              仅看保密职位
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
              {unlinkedExpanded ? '收起' : '展开绑定上看板'}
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
                        onClick={() => onOpenCandidate(cand.id)}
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
                        绑定上看板
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Main Workspace (Occupies Remaining 85%+ Viewport, Strictly Contained) */}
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
                点击任意行可在右侧抽屉查看淘汰复盘、恢复推进阶段或撤回推荐（保留 180 天重复推荐校验记录）
              </span>
            </div>

            {rejectedItems.length === 0 ? (
              <div className="flex-1 flex items-center justify-center">
                <EmptyState
                  icon={<Archive className="w-5 h-5" />}
                  title="暂无已淘汰归档记录"
                  description="当推进记录终止并移入「已淘汰」时，会自动归档于此。"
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
                          onClick={() => setActiveDrawerItemId(item.id)}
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
                                onClick={() => void handleWithdrawRecommendation(item)}
                                title="撤回推荐"
                                className="p-1 rounded-md text-rose-600 hover:bg-rose-50 border border-transparent hover:border-rose-200"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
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
          /* ================= HIGH-DENSITY LIST VIEW (Linear Style) ================= */
          <div
            className="flex-1 min-h-0 bg-white rounded-2xl border border-slate-200/80 shadow-2xs flex flex-col overflow-hidden"
            data-testid="pipeline-list-view"
          >
            {orderedVisibleItems.length === 0 ? (
              <div className="flex-1 flex items-center justify-center">
                <EmptyState
                  icon={<LayoutList className="w-5 h-5" />}
                  title={hasAnyFilter ? '当前筛选条件下无匹配推进记录' : '暂无在途推进流程'}
                  description={
                    hasAnyFilter
                      ? '试试清空搜索词或重置筛选条件。'
                      : '点击右上角「+ 新建推进」或前往「AI 人岗匹配」生成首条推荐。'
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
                    ) : (
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setNewModalOpen(true)}
                          className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Plus className="w-3.5 h-3.5" /> 新建推进
                        </button>
                        <button
                          type="button"
                          onClick={() => onNavigate('matching')}
                          className="px-3.5 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-medium inline-flex items-center gap-1"
                        >
                          <Sparkles className="w-3.5 h-3.5" /> 去人岗匹配
                        </button>
                      </div>
                    )
                  }
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto overflow-x-auto">
                <table className="w-full min-w-[920px] text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-20 bg-slate-50/95 backdrop-blur-xs border-b border-slate-200/80 text-[11px] text-slate-500">
                    <tr>
                      <th className="py-2 pl-4 pr-2 font-medium w-[195px]">候选人</th>
                      <th className="py-2 px-2.5 font-medium w-[240px]">目标公司与职位</th>
                      <th className="py-2 px-2.5 font-medium w-[112px]">当前阶段</th>
                      <th className="py-2 px-2.5 font-medium w-[84px] text-right">停留天数</th>
                      <th className="py-2 px-2.5 font-medium w-[116px]">面试时间</th>
                      <th className="py-2 px-2.5 font-medium">最新反馈</th>
                      <th className="py-2 pl-2 pr-4 font-medium w-[116px] text-right">快捷操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleBoardColumns.map((col) => {
                      const colItems = stageItemsMap[col.stage] || [];
                      if (colItems.length === 0 && !focusedStage) return null;
                      const isSectionCollapsed = Boolean(collapsedListStages[col.stage]);
                      const stagnantInSection = colItems.filter((i) => Boolean(getStagnantInfo(i).level)).length;

                      return (
                        <React.Fragment key={col.stage}>
                          {/* Collapsible Stage Group Header */}
                          <tr
                            onClick={() =>
                              setCollapsedListStages((prev) => ({
                                ...prev,
                                [col.stage]: !prev[col.stage],
                              }))
                            }
                            data-testid={`list-stage-header-${col.stage}`}
                            className="bg-slate-50/90 hover:bg-slate-100/80 border-y border-slate-200/70 cursor-pointer select-none"
                          >
                            <td colSpan={7} className="py-1.5 px-3.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                  {isSectionCollapsed ? (
                                    <ChevronRight className="w-3.5 h-3.5 text-slate-400" />
                                  ) : (
                                    <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                  <span className={`w-2 h-2 rounded-full ${col.dot}`} />
                                  <span className="text-xs font-semibold text-slate-800">{col.label}</span>
                                  <span className="px-1.5 py-0.2 rounded-full bg-white border border-slate-200/80 text-[10.5px] font-semibold text-slate-600 tabular-nums">
                                    {colItems.length}
                                  </span>
                                  {stagnantInSection > 0 && (
                                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full bg-rose-50 text-rose-700 border border-rose-200/80 text-[10px] font-semibold tabular-nums">
                                      <AlertTriangle className="w-2.5 h-2.5" />
                                      超时 {stagnantInSection}
                                    </span>
                                  )}
                                </div>
                                <span className="text-[10.5px] text-slate-400">
                                  {isSectionCollapsed ? '点击展开' : '点击折叠'}
                                </span>
                              </div>
                            </td>
                          </tr>

                          {/* Stage Rows (~44px single-line high-density) */}
                          {!isSectionCollapsed &&
                            colItems.map((item) => {
                              const stagnant = getStagnantInfo(item);
                              const coreTag = formatCoreTag(item.candidate_degree, item.candidate_school_tags);
                              const nextStage = getNextStage(item.stage);
                              const interviewShort = formatInterviewShort(item.interview_at);
                              const isSelected = activeDrawerItemId === item.id;

                              return (
                                <tr
                                  key={item.id}
                                  onClick={() => setActiveDrawerItemId(item.id)}
                                  data-testid={`pipeline-list-row-${item.id}`}
                                  className={`h-[44px] border-b border-slate-100 cursor-pointer transition-colors ${
                                    isSelected
                                      ? 'bg-blue-50/70'
                                      : stagnant.level === 'critical'
                                        ? 'bg-rose-50/20 hover:bg-rose-50/45'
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
                                      <span
                                        className="truncate max-w-[205px] text-slate-800 font-medium"
                                        title={`${item.demand_group_name ? `${item.demand_group_name} · ` : ''}${formatDemandLabel(item)}`}
                                      >
                                        {formatDemandLabel(item)}
                                      </span>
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
                                      className="truncate max-w-[260px] text-[11px] text-slate-600"
                                      title={item.client_feedback || item.notes || ''}
                                    >
                                      {item.client_feedback || item.notes || (
                                        <span className="text-slate-300">—</span>
                                      )}
                                    </div>
                                  </td>

                                  {/* Quick Advance / Detail */}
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
                                        onClick={() => setActiveDrawerItemId(item.id)}
                                        className="px-2 py-1 rounded-md border border-slate-200 bg-white hover:border-blue-400 hover:text-blue-700 text-[10.5px] font-medium text-slate-600 transition-colors"
                                      >
                                        详情
                                      </button>
                                    </div>
                                  </td>
                                </tr>
                              );
                            })}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : (
          /* ================= BOARD VIEW (Viewport-Locked, Independent Scroll Columns) ================= */
          <div
            className="flex-1 min-h-0 flex gap-2.5 overflow-x-auto overflow-y-hidden pb-0.5"
            data-testid="pipeline-board-view"
          >
            {visibleBoardColumns.map((col) => {
              const colItems = stageItemsMap[col.stage] || [];
              const stagnantInCol = colItems.filter((i) => Boolean(getStagnantInfo(i).level)).length;
              const isOver = dragOverStage === col.stage;
              const isFocusedCol = focusedStage === col.stage;

              // Collapsed when: NOT focused AND (manually collapsed OR (collapseEmpty enabled && 0 items && user didn't explicitly uncollapse))
              const isManuallyCollapsed = manualCollapsedCols[col.stage] === true;
              const isManuallyUncollapsed = manualCollapsedCols[col.stage] === false;
              const isAutoEmptyCollapsed =
                prefs.collapseEmpty && colItems.length === 0 && !isManuallyUncollapsed;
              const isCollapsed = !isFocusedCol && (isManuallyCollapsed || isAutoEmptyCollapsed);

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

              /* --- Collapsed 44px Vertical Strip (Still a live HTML5 Drop Target!) --- */
              if (isCollapsed) {
                return (
                  <div
                    key={col.stage}
                    onDragOver={handleDragOver}
                    onDragLeave={handleDragLeave}
                    onDrop={handleDrop}
                    onClick={() =>
                      setManualCollapsedCols((prev) => ({
                        ...prev,
                        [col.stage]: false,
                      }))
                    }
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setManualCollapsedCols((prev) => ({ ...prev, [col.stage]: false }));
                      }
                    }}
                    title={`点击展开「${col.label}」列（当前 ${colItems.length} 条），或直接拖拽卡片至此`}
                    data-testid={`pipeline-col-collapsed-${col.stage}`}
                    className={`w-[44px] shrink-0 h-full rounded-2xl border flex flex-col items-center py-3 gap-2.5 cursor-pointer transition-all select-none ${
                      isOver
                        ? 'ring-2 ring-blue-500 bg-blue-50/90 border-blue-400 shadow-md scale-[1.01]'
                        : 'bg-slate-100/75 border-slate-200/80 hover:bg-slate-100 hover:border-slate-300'
                    }`}
                  >
                    <span className={`w-2 h-2 rounded-full shrink-0 ${col.dot}`} />
                    <span
                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold tabular-nums leading-none ${
                        isOver
                          ? 'bg-blue-600 text-white'
                          : colItems.length > 0
                            ? 'bg-white text-slate-700 border border-slate-200'
                            : 'bg-slate-200/70 text-slate-500'
                      }`}
                    >
                      {colItems.length}
                    </span>
                    <span
                      className={`text-[11px] font-semibold tracking-widest flex-1 flex items-center ${
                        isOver ? 'text-blue-700' : 'text-slate-500'
                      }`}
                      style={{ writingMode: 'vertical-rl' }}
                    >
                      {isOver ? `松开移入${col.label}` : col.label}
                    </span>
                  </div>
                );
              }

              /* --- Expanded Column --- */
              const currentLimit = colLimits[col.stage] ?? COLUMN_PAGE_SIZE;
              const visibleItems = colItems.slice(0, currentLimit);
              const remainingCount = Math.max(0, colItems.length - visibleItems.length);

              // Group visible items by demand when groupByDemand is enabled
              const demandGroups = prefs.groupByDemand
                ? (() => {
                    const gMap = new Map<
                      number,
                      {
                        demandId: number;
                        title: string;
                        groupName: string;
                        priority: string;
                        confidential: boolean;
                        items: PipelineItem[];
                        stagnantCount: number;
                      }
                    >();
                    for (const it of visibleItems) {
                      let g = gMap.get(it.demand_id);
                      if (!g) {
                        g = {
                          demandId: it.demand_id,
                          title: formatDemandLabel(it),
                          groupName: it.demand_group_name,
                          priority: it.demand_priority,
                          confidential: it.demand_is_confidential,
                          items: [],
                          stagnantCount: 0,
                        };
                        gMap.set(it.demand_id, g);
                      }
                      g.items.push(it);
                      if (getStagnantInfo(it).level) g.stagnantCount += 1;
                    }
                    return [...gMap.values()];
                  })()
                : [];

              return (
                <div
                  key={col.stage}
                  onDragOver={handleDragOver}
                  onDragLeave={handleDragLeave}
                  onDrop={handleDrop}
                  data-testid={`pipeline-col-${col.stage}`}
                  className={`h-full rounded-2xl border transition-all flex flex-col overflow-hidden ${
                    isFocusedCol ? 'flex-1 min-w-0' : 'min-w-[272px] flex-1 basis-[280px]'
                  } ${
                    isOver
                      ? col.dropRing
                      : 'bg-slate-100/65 border-slate-200/80'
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

                    <div className="flex items-center gap-0.5 shrink-0">
                      {!isFocusedCol && (
                        <button
                          type="button"
                          onClick={() =>
                            setManualCollapsedCols((prev) => ({ ...prev, [col.stage]: true }))
                          }
                          title={`折叠「${col.label}」列`}
                          className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/70 transition-colors"
                        >
                          <PanelLeftClose className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setFocusedStage(isFocusedCol ? null : col.stage)}
                        title={isFocusedCol ? '退出单列聚焦' : `单列聚焦放大「${col.label}」`}
                        data-testid={`col-focus-btn-${col.stage}`}
                        className="p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/70 transition-colors"
                      >
                        {isFocusedCol ? (
                          <Minimize2 className="w-3.5 h-3.5 text-blue-600" />
                        ) : (
                          <Maximize2 className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Independent Scrollable Cards Area */}
                  <div
                    className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1.5"
                    data-testid={`pipeline-col-scroll-${col.stage}`}
                  >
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
                    ) : prefs.groupByDemand ? (
                      /* Grouped by Demand Mode */
                      <div className="space-y-2" data-testid={`col-grouped-${col.stage}`}>
                        {demandGroups.map((group) => {
                          const gKey = `${col.stage}:${group.demandId}`;
                          const isGCollapsed = Boolean(collapsedDemandGroups[gKey]);
                          return (
                            <div
                              key={gKey}
                              className="rounded-xl bg-white/65 border border-slate-200/80 overflow-hidden"
                            >
                              <button
                                type="button"
                                onClick={() =>
                                  setCollapsedDemandGroups((prev) => ({
                                    ...prev,
                                    [gKey]: !prev[gKey],
                                  }))
                                }
                                data-testid={`demand-group-header-${col.stage}-${group.demandId}`}
                                className="w-full px-2.5 py-1.5 bg-slate-50/90 hover:bg-slate-100/80 flex items-center justify-between gap-1.5 text-left transition-colors"
                              >
                                <div className="flex items-center gap-1 min-w-0 flex-1">
                                  {isGCollapsed ? (
                                    <ChevronRight className="w-3 h-3 text-slate-400 shrink-0" />
                                  ) : (
                                    <ChevronDown className="w-3 h-3 text-slate-400 shrink-0" />
                                  )}
                                  {group.priority === '重点关注' && (
                                    <Star className="w-2.5 h-2.5 text-amber-500 fill-amber-400 shrink-0" />
                                  )}
                                  {group.confidential && (
                                    <Lock className="w-2.5 h-2.5 text-rose-500 shrink-0" />
                                  )}
                                  <span
                                    className="text-[11px] font-semibold text-slate-800 truncate"
                                    title={`${group.groupName ? `${group.groupName} · ` : ''}${group.title}`}
                                  >
                                    {group.title}
                                  </span>
                                </div>
                                <div className="flex items-center gap-1 shrink-0">
                                  {group.stagnantCount > 0 && (
                                    <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                                  )}
                                  <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                                    {group.items.length}人
                                  </span>
                                </div>
                              </button>

                              {!isGCollapsed && (
                                <div
                                  className={`p-1.5 ${
                                    isFocusedCol
                                      ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-1.5'
                                      : 'space-y-1.5'
                                  }`}
                                >
                                  {group.items.map((item) => renderBoardCard(item, true))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    ) : (
                      /* Flat Cards Mode (multi-column grid when single-column focused) */
                      <div
                        className={
                          isFocusedCol
                            ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2'
                            : 'space-y-1.5'
                        }
                      >
                        {visibleItems.map((item) => renderBoardCard(item, false))}
                      </div>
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

      {/* Right Slide-Over Detail Drawer */}
      <PipelineDetailDrawer
        item={activeDrawerItem}
        currentIndex={activeDrawerIndex}
        totalCount={orderedVisibleItems.length}
        saving={savingDrawer}
        deleting={deletingRec}
        onClose={() => setActiveDrawerItemId(null)}
        onNavigateRelative={handleDrawerNavigateRelative}
        onSave={handleSaveDrawer}
        onWithdraw={handleWithdrawRecommendation}
        onOpenCandidate={onOpenCandidate}
        onOpenDemand={onOpenDemand}
      />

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
