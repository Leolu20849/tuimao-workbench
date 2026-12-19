import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  Briefcase,
  CalendarClock,
  Clock,
  ExternalLink,
  FileText,
  FileWarning,
  GripVertical,
  Kanban,
  Loader2,
  MessageSquareText,
  RefreshCw,
  Save,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { PRIORITIES, REC_STAGES, type PageKey, type PipelineItem } from '../types';
import {
  EmptyState,
  KanbanSkeleton,
  Modal,
  PriorityBadge,
  SchoolTag,
  StatusBadge,
  useToast,
} from '../components/ui';

const ACTIVE_COLUMNS = [
  {
    stage: '待推荐',
    label: '待推荐',
    dot: 'bg-slate-400',
    headerBg: 'bg-slate-100/90 border-slate-200/80',
    dropRing: 'ring-slate-400 bg-slate-100/90',
  },
  {
    stage: '已推荐',
    label: '已推荐',
    dot: 'bg-violet-500',
    headerBg: 'bg-violet-50/80 border-violet-200/70',
    dropRing: 'ring-violet-400 bg-violet-50/70',
  },
  {
    stage: '面试中',
    label: '面试中',
    dot: 'bg-amber-500',
    headerBg: 'bg-amber-50/80 border-amber-200/70',
    dropRing: 'ring-amber-400 bg-amber-50/70',
  },
  {
    stage: '谈薪中',
    label: '谈薪中',
    dot: 'bg-orange-500',
    headerBg: 'bg-orange-50/80 border-orange-200/70',
    dropRing: 'ring-orange-400 bg-orange-50/70',
  },
  {
    stage: 'Offer',
    label: 'Offer',
    dot: 'bg-teal-500',
    headerBg: 'bg-teal-50/80 border-teal-200/70',
    dropRing: 'ring-teal-400 bg-teal-50/70',
  },
  {
    stage: '已入职',
    label: '已入职',
    dot: 'bg-emerald-500',
    headerBg: 'bg-emerald-50/80 border-emerald-200/70',
    dropRing: 'ring-emerald-400 bg-emerald-50/70',
  },
] as const;

type RedlineFilter = 'all' | 'confidential' | 'no_ai' | 'stagnant';

function isStagnantCard(item: PipelineItem): 'critical' | 'warn' | null {
  if (item.stage === '已入职' || item.stage === '已淘汰') return null;
  if (item.stage === '已推荐') {
    if (item.days_in_stage >= 5) return 'critical';
    if (item.days_in_stage >= 3) return 'warn';
  }
  if (item.stage === '面试中' || item.stage === '谈薪中' || item.stage === 'Offer') {
    if (item.days_in_stage >= 7) return 'critical';
    if (item.days_in_stage >= 4) return 'warn';
  }
  return null;
}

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
  const [items, setItems] = useState<PipelineItem[]>([]);
  const [stageCounts, setStageCounts] = useState<Record<string, number>>({});
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters
  const [viewMode, setViewMode] = useState<'board' | 'rejected'>('board');
  const [searchInput, setSearchInput] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [redlineFilter, setRedlineFilter] = useState<RedlineFilter>('all');

  // Drag & Drop state
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);

  // Edit Modal state
  const [editingItem, setEditingItem] = useState<PipelineItem | null>(null);
  const [editForm, setEditForm] = useState({
    stage: '已推荐',
    interview_at: '',
    client_feedback: '',
    reject_reason: '',
    notes: '',
    risk_notes: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [deletingRec, setDeletingRec] = useState(false);

  const isFirstLoad = useRef(true);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (!trimmed) {
      setDebouncedSearch('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedSearch(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const computeInFlight = (counts: Record<string, number>) =>
    (counts['待推荐'] || 0) +
    (counts['已推荐'] || 0) +
    (counts['面试中'] || 0) +
    (counts['谈薪中'] || 0) +
    (counts['Offer'] || 0);

  const loadPipeline = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await api.getPipeline({
          priority: priorityFilter !== 'all' ? priorityFilter : undefined,
          search: debouncedSearch || undefined,
        });
        setItems(res.items || []);
        setStageCounts(res.stageCounts || {});
        if (priorityFilter === 'all' && !debouncedSearch) {
          onPipelineChanged?.(computeInFlight(res.stageCounts || {}));
        }
      } catch (e: any) {
        toast('error', e.message || '加载推进看板失败');
      } finally {
        setLoading(false);
        setRefreshing(false);
        isFirstLoad.current = false;
      }
    },
    [priorityFilter, debouncedSearch, onPipelineChanged, toast]
  );

  useEffect(() => {
    void loadPipeline(!isFirstLoad.current);
  }, [loadPipeline]);

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (redlineFilter === 'confidential' && !item.demand_is_confidential) return false;
      if (redlineFilter === 'no_ai' && !item.demand_no_ai_comment) return false;
      if (redlineFilter === 'stagnant' && !isStagnantCard(item)) return false;
      return true;
    });
  }, [items, redlineFilter]);

  const stagnantCount = useMemo(
    () => items.filter((item) => Boolean(isStagnantCard(item))).length,
    [items]
  );

  const rejectedItems = useMemo(
    () => filteredItems.filter((i) => i.stage === '已淘汰'),
    [filteredItems]
  );

  const openEditModal = (item: PipelineItem) => {
    setEditingItem(item);
    setEditForm({
      stage: item.stage,
      interview_at: item.interview_at || '',
      client_feedback: item.client_feedback || '',
      reject_reason: item.reject_reason || '',
      notes: item.notes || '',
      risk_notes: item.risk_notes || '',
    });
  };

  const handleMoveStage = async (item: PipelineItem, targetStage: string) => {
    if (item.stage === targetStage) return;

    const prevItems = items;
    const prevCounts = stageCounts;

    // Optimistic update
    const nextItems = items.map((x) =>
      x.id === item.id
        ? {
            ...x,
            stage: targetStage,
            days_in_stage: 0,
            stage_changed_at: new Date().toISOString().slice(0, 19).replace('T', ' '),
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
      if (priorityFilter === 'all' && !debouncedSearch) {
        onPipelineChanged?.(computeInFlight(nextCounts));
      }
      toast(
        'success',
        `「${item.candidate_name} → ${item.demand_company_name}」已推进至「${targetStage}」${
          updated.candidate_status ? `（候选人状态同步：${updated.candidate_status}）` : ''
        }`
      );
    } catch (e: any) {
      // Rollback on failure
      setItems(prevItems);
      setStageCounts(prevCounts);
      toast('error', `阶段更新失败，已回滚：${e.message}`);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setSavingEdit(true);
    try {
      const updated = await api.updateRecommendation(editingItem.id, {
        stage: editForm.stage,
        interview_at: editForm.interview_at.trim(),
        client_feedback: editForm.client_feedback.trim(),
        reject_reason: editForm.reject_reason.trim(),
        notes: editForm.notes.trim(),
        risk_notes: editForm.risk_notes.trim(),
      });
      toast(
        'success',
        `推进记录已更新${updated.candidate_status ? `（候选人状态：${updated.candidate_status}）` : ''}`
      );
      setEditingItem(null);
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '保存失败');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleWithdrawRecommendation = async (item: PipelineItem) => {
    const ok = await confirm({
      title: `撤回「${item.candidate_name} → ${item.demand_company_name}」的推荐记录？`,
      description:
        '撤回后将删除该推荐推进卡片，并自动根据候选人剩余在途推荐重新计算其人才库跟进状态（若无其他在途推荐将回退至「沟通中」）。',
      confirmLabel: '确认撤回推荐',
      cancelLabel: '保留记录',
      danger: true,
    });
    if (!ok) return;

    setDeletingRec(true);
    try {
      const res = await api.deleteRecommendation(item.id);
      setEditingItem(null);
      toast(
        'info',
        `已撤回该推荐记录${res.candidate_status ? `，候选人「${item.candidate_name}」状态已重算为「${res.candidate_status}」` : ''}`
      );
      await loadPipeline(true);
    } catch (err: any) {
      toast('error', err.message || '撤回推荐失败');
    } finally {
      setDeletingRec(false);
    }
  };

  const inFlightTotal = computeInFlight(stageCounts);
  const onboardedTotal = stageCounts['已入职'] || 0;
  const rejectedTotal = stageCounts['已淘汰'] || 0;

  return (
    <div className="p-6 lg:p-7 max-w-[1680px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-semibold text-slate-900 tracking-tight">全局推进看板</h1>
            <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 border border-blue-200/80 text-[11px] font-semibold tabular-nums">
              在途 {inFlightTotal}
            </span>
            {onboardedTotal > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200/80 text-[11px] font-semibold tabular-nums">
                已入职 {onboardedTotal}
              </span>
            )}
            {stagnantCount > 0 && (
              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200/80 text-[11px] font-semibold tabular-nums inline-flex items-center gap-1">
                <AlertTriangle className="w-3 h-3 text-amber-600" />
                停滞预警 {stagnantCount}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-1">
            支持跨列拖拽实时推进阶段（自动双向同步候选人状态）、停滞超期提醒、预约面试时间与客户反馈追踪
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex p-1 rounded-xl bg-slate-200/70 text-xs font-medium">
            <button
              type="button"
              onClick={() => setViewMode('board')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                viewMode === 'board' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Kanban className="w-3.5 h-3.5" />
              在途看板
              <span className="px-1.5 py-0.2 rounded-full bg-slate-100 text-slate-700 text-[10px] tabular-nums">
                {inFlightTotal + onboardedTotal}
              </span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('rejected')}
              className={`px-3 py-1.5 rounded-lg transition-all flex items-center gap-1.5 ${
                viewMode === 'rejected' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Archive className="w-3.5 h-3.5" />
              已淘汰归档
              <span
                className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                  rejectedTotal > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-500'
                }`}
              >
                {rejectedTotal}
              </span>
            </button>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => loadPipeline(true)}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
            刷新
          </button>

          <button
            type="button"
            onClick={() => onNavigate('matching')}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            去匹配新推荐
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            <option value="all">全部需求优先级</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1">
            {(
              [
                { key: 'all', label: '全部卡片' },
                { key: 'stagnant', label: `停滞预警 (${stagnantCount})` },
                { key: 'confidential', label: '仅保密需求' },
                { key: 'no_ai', label: '仅评述禁AI' },
              ] as const
            ).map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setRedlineFilter(f.key)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-medium border transition-colors tabular-nums ${
                  redlineFilter === f.key
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
        </div>

        <div className="relative min-w-[240px] flex-1 max-w-sm">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="实时搜候选人、院校、客户公司、反馈备注..."
            className="w-full pl-8 pr-7 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => setSearchInput('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
              aria-label="清空搜索"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <KanbanSkeleton />
      ) : viewMode === 'board' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3.5 items-start">
          {ACTIVE_COLUMNS.map((col) => {
            const colItems = filteredItems.filter((i) => i.stage === col.stage);
            const isOver = dragOverStage === col.stage;

            return (
              <div
                key={col.stage}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                  if (dragOverStage !== col.stage) setDragOverStage(col.stage);
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOverStage((curr) => (curr === col.stage ? null : curr));
                  }
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragOverStage(null);
                  const rawId = e.dataTransfer.getData('text/plain');
                  const recId = Number(rawId || draggingId);
                  setDraggingId(null);
                  const dragged = items.find((x) => x.id === recId);
                  if (dragged && dragged.stage !== col.stage) {
                    void handleMoveStage(dragged, col.stage);
                  }
                }}
                className={`rounded-2xl border transition-all flex flex-col min-h-[540px] ${
                  isOver
                    ? `ring-2 ${col.dropRing} border-transparent`
                    : 'bg-slate-100/70 border-slate-200/80'
                }`}
              >
                {/* Column Header */}
                <div
                  className={`px-3.5 py-2.5 rounded-t-2xl border-b flex items-center justify-between ${col.headerBg}`}
                >
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${col.dot}`} />
                    <span className="text-xs font-semibold text-slate-800">{col.label}</span>
                  </div>
                  <span className="px-2 py-0.5 rounded-full bg-white/90 border border-slate-200/80 text-[11px] font-semibold text-slate-700 tabular-nums">
                    {colItems.length}
                  </span>
                </div>

                {/* Column Cards */}
                <div className="p-2.5 space-y-2.5 flex-1">
                  {colItems.length === 0 ? (
                    <div
                      className={`py-10 px-3 text-center rounded-xl border border-dashed text-[11px] transition-colors ${
                        isOver
                          ? 'border-blue-400 bg-white/70 text-blue-700 font-medium'
                          : 'border-slate-200/90 text-slate-400'
                      }`}
                    >
                      {isOver ? `松开以移入「${col.label}」` : '拖拽卡片到此列'}
                    </div>
                  ) : (
                    colItems.map((item) => {
                      const stagnant = isStagnantCard(item);
                      const isDragging = draggingId === item.id;
                      return (
                        <div
                          key={item.id}
                          draggable
                          onDragStart={(e) => {
                            setDraggingId(item.id);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', String(item.id));
                          }}
                          onDragEnd={() => {
                            setDraggingId(null);
                            setDragOverStage(null);
                          }}
                          onClick={() => openEditModal(item)}
                          className={`group rounded-xl bg-white border p-3 shadow-2xs hover:shadow-md hover:border-slate-300 transition-all cursor-pointer space-y-2 ${
                            isDragging
                              ? 'opacity-45 scale-[0.98] border-blue-400'
                              : stagnant === 'critical'
                                ? 'border-rose-300/90 bg-rose-50/20'
                                : stagnant === 'warn'
                                  ? 'border-amber-300/90 bg-amber-50/15'
                                  : 'border-slate-200/85'
                          }`}
                        >
                          {/* Top Row: Candidate + Drag Grip + Days */}
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="min-w-0 flex items-center gap-1">
                              <GripVertical className="w-3.5 h-3.5 text-slate-300 group-hover:text-slate-500 shrink-0 -ml-1 cursor-grab" />
                              <span className="text-xs font-semibold text-slate-900 truncate">
                                {item.candidate_name}
                              </span>
                            </div>
                            <span
                              title={`当前阶段已停留 ${item.days_in_stage} 天`}
                              className={`shrink-0 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold tabular-nums border ${
                                stagnant === 'critical'
                                  ? 'bg-rose-100 text-rose-700 border-rose-200'
                                  : stagnant === 'warn'
                                    ? 'bg-amber-100 text-amber-800 border-amber-200'
                                    : 'bg-slate-100 text-slate-500 border-slate-200/70'
                              }`}
                            >
                              {stagnant ? <AlertTriangle className="w-2.5 h-2.5" /> : <Clock className="w-2.5 h-2.5" />}
                              {item.days_in_stage}天
                            </span>
                          </div>

                          {/* Candidate Meta + School Tags */}
                          <div className="space-y-1">
                            <div className="text-[11px] text-slate-500 truncate">
                              {[item.candidate_degree, item.candidate_company || item.candidate_university]
                                .filter(Boolean)
                                .join(' · ') || '档案待补充'}
                            </div>
                            {item.candidate_school_tags.length > 0 && (
                              <div className="flex flex-wrap gap-1">
                                {item.candidate_school_tags.slice(0, 3).map((tag) => (
                                  <SchoolTag key={tag} tag={tag} />
                                ))}
                              </div>
                            )}
                          </div>

                          {/* Target Demand Block */}
                          <div className="p-2 rounded-lg bg-slate-50/90 border border-slate-100 space-y-1">
                            <div className="text-[11px] font-semibold text-slate-800 truncate">
                              {item.demand_group_name ? `${item.demand_group_name} · ` : ''}
                              {item.demand_company_name}
                            </div>
                            {item.demand_directions && (
                              <div className="text-[10px] text-slate-500 line-clamp-1">{item.demand_directions}</div>
                            )}
                            <div className="flex flex-wrap items-center gap-1 pt-0.5">
                              {item.demand_priority === '重点关注' && <PriorityBadge priority={item.demand_priority} />}
                              {item.demand_is_confidential && (
                                <span
                                  title={item.demand_confidential_note || '保密需求'}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-medium"
                                >
                                  <ShieldAlert className="w-2.5 h-2.5" /> 保密
                                </span>
                              )}
                              {item.demand_no_ai_comment && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-medium">
                                  <FileWarning className="w-2.5 h-2.5" /> 禁AI
                                </span>
                              )}
                              {item.has_report && (
                                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-medium">
                                  <FileText className="w-2.5 h-2.5" /> 报告
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Interview Time */}
                          {item.interview_at && (
                            <div className="flex items-center gap-1.5 px-2 py-1 rounded-lg bg-blue-50/80 border border-blue-200/70 text-[10px] font-medium text-blue-800 tabular-nums">
                              <CalendarClock className="w-3 h-3 text-blue-600 shrink-0" />
                              <span className="truncate">面试：{item.interview_at}</span>
                            </div>
                          )}

                          {/* Client Feedback Snippet */}
                          {item.client_feedback && (
                            <div className="flex items-start gap-1.5 text-[11px] text-slate-600 leading-snug">
                              <MessageSquareText className="w-3 h-3 text-slate-400 shrink-0 mt-0.5" />
                              <span className="line-clamp-2">{item.client_feedback}</span>
                            </div>
                          )}

                          {/* Card Footer: Quick Stage Select */}
                          <div
                            className="pt-1.5 border-t border-slate-100 flex items-center justify-between gap-2"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {item.match_score != null ? (
                              <span className="text-[10px] font-semibold text-slate-500 tabular-nums">
                                匹配 {item.match_score}分
                              </span>
                            ) : (
                              <span className="text-[10px] text-slate-400">点击编辑</span>
                            )}
                            <select
                              aria-label={`切换 ${item.candidate_name} 推进阶段`}
                              value={item.stage}
                              onChange={(e) => void handleMoveStage(item, e.target.value)}
                              className="px-1.5 py-0.5 text-[10px] font-medium rounded-md border border-slate-200 bg-slate-50 hover:bg-white text-slate-700 focus:outline-none focus:border-blue-500"
                            >
                              {REC_STAGES.map((st) => (
                                <option key={st} value={st}>
                                  {st}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* Rejected Archive View */
        <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-100 bg-rose-50/40 flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold text-slate-800">
              <Archive className="w-4 h-4 text-rose-500" />
              已淘汰归档记录（<span className="tabular-nums">{rejectedItems.length}</span>）
            </div>
            <span className="text-[11px] text-slate-500">点击任意记录可查看淘汰原因、恢复阶段或撤回推荐</span>
          </div>
          {rejectedItems.length === 0 ? (
            <EmptyState
              icon={<Archive className="w-5 h-5" />}
              title="暂无已淘汰归档记录"
              description="当推荐在客户侧终止并移入「已淘汰」时，会自动归档于此并保留 180 天防撞单记录。"
            />
          ) : (
            <div className="divide-y divide-slate-100">
              {rejectedItems.map((item) => (
                <div
                  key={item.id}
                  onClick={() => openEditModal(item)}
                  className="p-4 hover:bg-slate-50/80 cursor-pointer transition-colors flex flex-wrap items-center justify-between gap-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900">{item.candidate_name}</span>
                      <StatusBadge status={item.stage} />
                      <span className="text-xs text-slate-400">→</span>
                      <span className="text-xs font-semibold text-slate-800">
                        {item.demand_group_name ? `${item.demand_group_name} · ` : ''}
                        {item.demand_company_name}
                      </span>
                      {item.candidate_school_tags.slice(0, 3).map((t) => (
                        <SchoolTag key={t} tag={t} />
                      ))}
                    </div>
                    <div className="text-xs text-rose-700">
                      淘汰原因：{item.reject_reason || item.client_feedback || '未填写'}
                    </div>
                    <div className="text-[11px] text-slate-400 tabular-nums">
                      更新于 {item.updated_at} · 停留 {item.days_in_stage} 天
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                    <select
                      value={item.stage}
                      onChange={(e) => void handleMoveStage(item, e.target.value)}
                      className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                    >
                      {REC_STAGES.map((st) => (
                        <option key={st} value={st}>
                          {st}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleWithdrawRecommendation(item)}
                      className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-xs font-medium hover:bg-rose-100"
                    >
                      撤回推荐
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Pipeline Card Detail & Edit Modal */}
      <Modal
        open={Boolean(editingItem)}
        onClose={() => !savingEdit && !deletingRec && setEditingItem(null)}
        title={
          editingItem
            ? `${editingItem.candidate_name} → ${
                editingItem.demand_group_name ? `${editingItem.demand_group_name} · ` : ''
              }${editingItem.demand_company_name}`
            : ''
        }
        subtitle={
          editingItem
            ? `当前阶段：${editingItem.stage}（已停留 ${editingItem.days_in_stage} 天） · 候选人当前状态：${editingItem.candidate_status}`
            : ''
        }
        maxWidth="max-w-2xl"
      >
        {editingItem && (
          <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
            {/* Quick Jump Strip */}
            <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200/70">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const id = editingItem.candidate_id;
                    setEditingItem(null);
                    onOpenCandidate(id);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:border-blue-400 hover:text-blue-700 font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <User className="w-3.5 h-3.5" />
                  打开候选人抽屉
                  <ExternalLink className="w-3 h-3 opacity-60" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const id = editingItem.demand_id;
                    setEditingItem(null);
                    onOpenDemand(id);
                  }}
                  className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 hover:border-blue-400 hover:text-blue-700 font-medium inline-flex items-center gap-1.5 transition-colors"
                >
                  <Briefcase className="w-3.5 h-3.5" />
                  打开需求抽屉
                  <ExternalLink className="w-3 h-3 opacity-60" />
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                {editingItem.demand_is_confidential && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold">
                    <ShieldAlert className="w-3 h-3" /> 保密需求
                  </span>
                )}
                {editingItem.demand_no_ai_comment && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                    <FileWarning className="w-3 h-3" /> 评述禁AI
                  </span>
                )}
              </div>
            </div>

            {/* Stage + Interview Time */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">推进阶段</label>
                <select
                  value={editForm.stage}
                  onChange={(e) => setEditForm({ ...editForm, stage: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
                >
                  {REC_STAGES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">
                  预约面试时间（可选，如 2026-12-25 14:30 腾讯会议）
                </label>
                <input
                  type="text"
                  value={editForm.interview_at}
                  onChange={(e) => setEditForm({ ...editForm, interview_at: e.target.value })}
                  placeholder="2026-12-25 14:30 初面 / 现场复试"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 tabular-nums"
                />
              </div>
            </div>

            {/* Client Feedback */}
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">客户反馈摘要</label>
              <textarea
                rows={3}
                value={editForm.client_feedback}
                onChange={(e) => setEditForm({ ...editForm, client_feedback: e.target.value })}
                placeholder="记录用人部门评价、HR 反馈、薪资审批进展或需补齐材料..."
                className="w-full p-3 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 leading-relaxed"
              />
            </div>

            {/* Reject Reason (prominent if 已淘汰 or already filled) */}
            <div
              className={
                editForm.stage === '已淘汰'
                  ? 'p-3.5 rounded-xl bg-rose-50/70 border border-rose-200 space-y-1.5'
                  : ''
              }
            >
              <label
                className={`block text-[11px] font-medium mb-1 ${
                  editForm.stage === '已淘汰' ? 'text-rose-800 font-semibold' : 'text-slate-600'
                }`}
              >
                淘汰原因{editForm.stage === '已淘汰' ? '（建议必填，便于后续复盘与避坑）' : '（若淘汰时填写）'}
              </label>
              <input
                type="text"
                value={editForm.reject_reason}
                onChange={(e) => setEditForm({ ...editForm, reject_reason: e.target.value })}
                placeholder="如：年龄超线 / 期望薪酬超出预算 / 候选人拒 Offer / 专业方向偏学术"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Notes & Risk notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">顾问推进备注</label>
                <textarea
                  rows={2}
                  value={editForm.notes}
                  onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                  placeholder="推进策略、谈判筹码、背景核验..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">风险提示</label>
                <textarea
                  rows={2}
                  value={editForm.risk_notes}
                  onChange={(e) => setEditForm({ ...editForm, risk_notes: e.target.value })}
                  placeholder="竞品 Offer、家庭搬迁、离职周期..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={deletingRec || savingEdit}
                onClick={() => handleWithdrawRecommendation(editingItem)}
                className="px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-medium hover:bg-rose-100 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
              >
                {deletingRec ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                撤回此推荐
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingEdit}
                  onClick={() => setEditingItem(null)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-medium hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  保存推进状态
                </button>
              </div>
            </div>
          </form>
        )}
      </Modal>
    </div>
  );
}
