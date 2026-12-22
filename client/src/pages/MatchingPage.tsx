import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Sparkles,
  UserCheck,
  Briefcase,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldAlert,
  Loader2,
  Send,
  FileWarning,
  BellRing,
  X,
  FileText,
  Download,
  Printer,
  Save,
  EyeOff,
  BookmarkPlus,
  MessageSquare,
  ExternalLink,
  Copy,
  Check,
  RefreshCw,
  Clock,
  ChevronDown,
  ChevronUp,
  SlidersHorizontal,
  ShieldCheck,
  Ban,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { openPrintableReportWindow } from '../lib/reportPrint';
import type { Candidate, ConflictItem, Demand, MatchAlert, MatchResultItem, ReportTemplate } from '../types';
import { Modal, PriorityBadge, SchoolTag, StatusBadge, formatPriorityLabel, useToast } from '../components/ui';
import { SearchableSelect, type SearchableOption } from '../components/SearchableSelect';
import {
  formatTimeHHMM,
  useMatching,
  type MatchingTab,
} from '../components/MatchingContext';
import { useReportTasks } from '../components/ReportTaskContext';

export function MatchingPage({
  onAlertsChanged,
  onPipelineChanged,
  onOpenCandidate,
  onOpenDemand,
}: {
  onAlertsChanged?: () => void;
  onPipelineChanged?: () => void;
  onOpenCandidate?: (candidateId: number) => void;
  onOpenDemand?: (demandId: number) => void;
}) {
  const { toast } = useToast();
  const reportTasks = useReportTasks();
  const {
    activeTab: mode,
    setActiveTab: setMode,
    tasks,
    recommendedStages,
    selectTarget,
    selectTargetAndOpen,
    setIncludeRecommended,
    setOnlyHardPass,
    setMinScoreFilter,
    toggleExpandedCard,
    startMatch,
    cancelMatch,
    getElapsedSeconds,
    markRecommendationStage,
  } = useMatching();

  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [demands, setDemands] = useState<Demand[]>([]);
  const [busyActionKey, setBusyActionKey] = useState<string | null>(null);
  const recommendInFlightRef = useRef<Set<string>>(new Set());
  const [alerts, setAlerts] = useState<MatchAlert[]>([]);
  const [reportTemplates, setReportTemplates] = useState<ReportTemplate[]>([]);

  // Anti-collision warning modal state
  const [conflictModal, setConflictModal] = useState<{
    item: MatchResultItem;
    stage: '待推荐' | '已推荐';
    conflicts: ConflictItem[];
  } | null>(null);
  const [forcingRecommend, setForcingRecommend] = useState(false);

  // Outreach Modal state
  const [outreachModal, setOutreachModal] = useState<{
    item: MatchResultItem;
    loading: boolean;
    content: string;
    confidentialMasked: boolean;
    copied: boolean;
  } | null>(null);

  // Report Delivery Modal state (Phase 2C: Word .docx export + blind push + no_ai_comment)
  const [reportModal, setReportModal] = useState<{
    item: MatchResultItem;
    templateId: number | '';
    blindMode: boolean;
    reportContent: string;
    candidateSelfComment: string;
    generating: boolean;
    saving: boolean;
    exporting: boolean;
  } | null>(null);

  const task = tasks[mode];
  const candidateTask = tasks.candidate;
  const demandTask = tasks.demand;

  const isRunning = task.status === 'running';
  const isRunningCurrentSelection = isRunning && task.targetId === task.selectedTargetId;
  const isRunningOtherTarget = isRunning && task.targetId !== null && task.targetId !== task.selectedTargetId;
  const elapsedSec = getElapsedSeconds(mode);
  const candidateElapsedSec = getElapsedSeconds('candidate');
  const demandElapsedSec = getElapsedSeconds('demand');

  const loadAlerts = async () => {
    try {
      const res = await api.getMatchAlerts(true);
      setAlerts(res.alerts || []);
      onAlertsChanged?.();
    } catch {
      // non-fatal
    }
  };

  useEffect(() => {
    Promise.all([api.getCandidates(), api.getDemands(), api.getReportTemplates()])
      .then(([cands, dems, tplRes]) => {
        setCandidates(cands);
        setDemands(dems.filter((d) => d.priority !== '已停止'));
        setReportTemplates(tplRes.templates || []);
      })
      .catch((e) => toast('error', e.message));
    void loadAlerts();
  }, []);

  const candidatesById = useMemo(() => {
    const map = new Map<number, Candidate>();
    for (const c of candidates) map.set(c.id, c);
    return map;
  }, [candidates]);

  const demandsById = useMemo(() => {
    const map = new Map<number, Demand>();
    for (const d of demands) map.set(d.id, d);
    return map;
  }, [demands]);

  const selectedCandidate =
    mode === 'candidate' && task.selectedTargetId ? candidatesById.get(task.selectedTargetId) || null : null;
  const selectedDemand =
    mode === 'demand' && task.selectedTargetId ? demandsById.get(task.selectedTargetId) || null : null;

  const activeCandidatePoolCount = useMemo(
    () => candidates.filter((c) => c.status !== '暂不考虑').length,
    [candidates]
  );

  const runningTargetLabel = useMemo(() => {
    if (!task.targetId) return '';
    if (mode === 'demand') {
      const d = demandsById.get(task.targetId);
      return d ? `${d.group_name ? `${d.group_name} · ` : ''}${d.company_name}` : `职位 #${task.targetId}`;
    }
    const c = candidatesById.get(task.targetId);
    return c ? c.name : `候选人 #${task.targetId}`;
  }, [mode, task.targetId, demandsById, candidatesById]);

  const filteredResults = useMemo(() => {
    return task.results.filter((item) => {
      if (task.onlyHardPass && !item.hard_pass) return false;
      if (task.minScoreFilter > 0 && item.score < task.minScoreFilter) return false;
      return true;
    });
  }, [task.results, task.onlyHardPass, task.minScoreFilter]);

  const handleStartMatch = async (targetMode: MatchingTab = mode) => {
    await startMatch(targetMode);
  };

  const submitRecommend = async (item: MatchResultItem, stage: '待推荐' | '已推荐' = '已推荐', force = false) => {
    const key = `${item.candidate_id}-${item.demand_id}`;
    if (recommendInFlightRef.current.has(key)) return;
    recommendInFlightRef.current.add(key);
    setBusyActionKey(`${key}-${stage}`);
    try {
      await api.createRecommendation({
        candidate_id: item.candidate_id,
        demand_id: item.demand_id,
        stage,
        match_score: item.score,
        match_reason: item.reason,
        risk_notes: item.risks.join('；'),
        force,
      });
      markRecommendationStage(item.candidate_id, item.demand_id, stage);
      setConflictModal(null);
      void loadAlerts();
      onPipelineChanged?.();
      toast(
        'success',
        stage === '待推荐'
          ? `已将「${item.candidate_name} → ${item.company_name}」加入待推荐（Shortlist）`
          : `已将「${item.candidate_name}」标记推荐至「${item.company_name}」`
      );
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 409 && e.data?.conflictWarning) {
        setConflictModal({ item, stage, conflicts: e.data.conflicts || [] });
      } else {
        toast('error', e.message);
      }
    } finally {
      recommendInFlightRef.current.delete(key);
      setBusyActionKey(null);
    }
  };

  const handleRecommend = async (item: MatchResultItem, stage: '待推荐' | '已推荐' = '已推荐') => {
    await submitRecommend(item, stage, false);
  };

  const handleForceRecommend = async () => {
    if (!conflictModal) return;
    setForcingRecommend(true);
    try {
      await submitRecommend(conflictModal.item, conflictModal.stage, true);
    } finally {
      setForcingRecommend(false);
    }
  };

  const handleOpenOutreach = async (item: MatchResultItem) => {
    setOutreachModal({
      item,
      loading: true,
      content: '',
      confidentialMasked: Boolean(item.confidential_alert),
      copied: false,
    });
    try {
      const res = await api.generateOutreach(item.candidate_id, item.demand_id);
      setOutreachModal((prev) =>
        prev
          ? {
              ...prev,
              loading: false,
              content: res.content,
              confidentialMasked: res.confidentialMasked,
            }
          : prev
      );
    } catch (e: any) {
      toast('error', e.message || '生成触达话术失败');
      setOutreachModal(null);
    }
  };

  const candidateOptions: SearchableOption[] = useMemo(
    () =>
      candidates.map((c) => ({
        value: c.id,
        label: c.name,
        badge: c.highest_degree || undefined,
        tags: c.school_tags || [],
        sublabel: [c.university, c.current_company, c.current_title, c.location].filter(Boolean).join(' · '),
        keywords: [c.summary, ...(c.skills || []), ...(c.talent_types || []), c.status].join(' '),
      })),
    [candidates]
  );

  const demandOptions: SearchableOption[] = useMemo(
    () =>
      demands.map((d) => ({
        value: d.id,
        label: `${d.group_name ? `${d.group_name} · ` : ''}${d.company_name}`,
        badge: formatPriorityLabel(d.priority),
        tags: [d.category === 'special' ? '新专项' : '非专项', ...(d.location ? [d.location] : [])],
        sublabel: d.directions || d.requirements || '暂无方向描述',
        keywords: [d.requirements, d.contact_person, d.school_requirement, d.notes].join(' '),
      })),
    [demands]
  );

  const openReportModal = (item: MatchResultItem) => {
    const defaultTpl = reportTemplates.find((t) => t.is_default === 1) || reportTemplates[0];
    const autoBlind = Boolean(item.confidential_alert) || defaultTpl?.template_type === 'builtin_blind';
    const existingTask = reportTasks.getTask(item.candidate_id, item.demand_id);
    const initialBody =
      existingTask?.content ||
      [
        `## 人岗契合亮点`,
        item.reason || '候选人综合背景与目标岗位高度契合。',
        item.risks.length > 0 ? `\n## 需重点关注事项\n${item.risks.map((r) => `- ${r}`).join('\n')}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

    setReportModal({
      item,
      templateId: defaultTpl ? defaultTpl.id : '',
      blindMode: autoBlind,
      reportContent: initialBody,
      candidateSelfComment: '',
      generating: existingTask?.status === 'running',
      saving: false,
      exporting: false,
    });
  };

  const activeModalReportTask = reportModal
    ? reportTasks.getTask(reportModal.item.candidate_id, reportModal.item.demand_id)
    : null;

  useEffect(() => {
    if (!reportModal || !activeModalReportTask) return;
    setReportModal((prev) => {
      if (!prev) return prev;
      const nextGenerating = activeModalReportTask.status === 'running';
      const nextContent =
        activeModalReportTask.content &&
        (nextGenerating || activeModalReportTask.status === 'done')
          ? activeModalReportTask.content
          : prev.reportContent;
      if (prev.generating === nextGenerating && prev.reportContent === nextContent) {
        return prev;
      }
      return {
        ...prev,
        generating: nextGenerating,
        reportContent: nextContent,
      };
    });
  }, [activeModalReportTask?.status, activeModalReportTask?.content]);

  const handleGenerateModalReport = async () => {
    if (!reportModal) return;
    setReportModal((prev) => (prev ? { ...prev, generating: true } : prev));
    void reportTasks.startReportGeneration({
      candidateId: reportModal.item.candidate_id,
      demandId: reportModal.item.demand_id,
      candidateName: reportModal.item.candidate_name,
      demandTitle: reportModal.item.company_name,
    });
  };

  const handleSaveModalReport = async () => {
    if (!reportModal) return;
    setReportModal((prev) => (prev ? { ...prev, saving: true } : prev));
    try {
      await api.upsertRecommendationReport({
        candidate_id: reportModal.item.candidate_id,
        demand_id: reportModal.item.demand_id,
        report_content: reportModal.reportContent,
      });
      toast('success', '推荐报告已归档保存至推荐记录');
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setReportModal((prev) => (prev ? { ...prev, saving: false } : prev));
    }
  };

  const handleExportModalDocx = async () => {
    if (!reportModal) return;
    setReportModal((prev) => (prev ? { ...prev, exporting: true } : prev));
    try {
      const res = await api.exportReportDocx({
        candidateId: reportModal.item.candidate_id,
        demandId: reportModal.item.demand_id,
        templateId: reportModal.templateId ? Number(reportModal.templateId) : undefined,
        blindMode: reportModal.blindMode,
        reportContent: reportModal.reportContent,
        candidateSelfComment: reportModal.candidateSelfComment,
      });
      toast('success', `已导出 Word 报告：${res.fileName}${res.blindMode ? '（已自动盲推脱敏）' : ''}`);
    } catch (e: any) {
      toast('error', e.message || '导出 Word 失败');
    } finally {
      setReportModal((prev) => (prev ? { ...prev, exporting: false } : prev));
    }
  };

  const showResultsSection = !isRunningCurrentSelection && task.status === 'done' && task.engineInfo !== null;
  const showPrecheckCard =
    !isRunningCurrentSelection &&
    task.selectedTargetId !== null &&
    task.status !== 'done' &&
    Boolean(selectedDemand || selectedCandidate);

  return (
    <div className="p-6 lg:p-8 max-w-[1300px] mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">AI 双层人岗匹配引擎</h1>
          <p className="text-xs text-slate-500 mt-1">
            硬性条件规则校验（年龄 / 学历 / QS与985·211 / 海外年限 / 城市 / 薪酬 / CC·BSH）+ 按匹配分排序召回 + 重复推荐预警
          </p>
        </div>

        {/* Mode Switcher — Completely Isolated Tabs (NEVER clears either tab's results!) */}
        <div className="inline-flex p-1 rounded-xl bg-slate-200/70">
          <button
            type="button"
            data-testid="tab-candidate-to-demands"
            onClick={() => setMode('candidate')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
              mode === 'candidate' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <UserCheck className="w-3.5 h-3.5" />
            <span>人找岗（多岗匹配）</span>
            {candidateTask.status === 'running' ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-semibold tabular-nums">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                {candidateElapsedSec}s
              </span>
            ) : candidateTask.hasUnseenResult ? (
              <span className="w-2 h-2 rounded-full bg-emerald-500" title="后台匹配结果已就绪" />
            ) : candidateTask.results.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold tabular-nums">
                {candidateTask.results.length}
              </span>
            ) : null}
          </button>
          <button
            type="button"
            data-testid="tab-demand-to-candidates"
            onClick={() => setMode('demand')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-all flex items-center gap-1.5 ${
              mode === 'demand' ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            <Briefcase className="w-3.5 h-3.5" />
            <span>岗找人（人才库检索）</span>
            {demandTask.status === 'running' ? (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-blue-100 text-blue-700 text-[10px] font-semibold tabular-nums">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                {demandElapsedSec}s
              </span>
            ) : demandTask.hasUnseenResult ? (
              <span className="w-2 h-2 rounded-full bg-emerald-500" title="后台匹配结果已就绪" />
            ) : demandTask.results.length > 0 ? (
              <span className="px-1.5 py-0.5 rounded-full bg-slate-100 text-slate-600 text-[10px] font-semibold tabular-nums">
                {demandTask.results.length}
              </span>
            ) : null}
          </button>
        </div>
      </div>

      {/* Unread Pre-Match Alerts Strip */}
      {alerts.length > 0 && (
        <div className="bg-white rounded-2xl border border-rose-200/90 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                <BellRing className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-900">
                  自动预匹配高分机会（{alerts.length} 条未读 · ≥80 分）
                </div>
                <div className="text-[11px] text-slate-500">
                  候选人建档或新增重点需求时后台自动预筛命中，可先预选目标查看（0 Token）或一键标记推荐
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={async () => {
                await api.markAllAlertsRead();
                setAlerts([]);
                onAlertsChanged?.();
                toast('info', '已全部标为已读');
              }}
              className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-[11px] font-medium text-slate-600"
            >
              全部已读
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {alerts.slice(0, 6).map((al) => (
              <div
                key={al.id}
                className="p-3 rounded-xl bg-rose-50/30 border border-rose-200/60 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {al.candidate_name} → {al.demand_company_name}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold tabular-nums shrink-0">
                      {al.score}分
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                    {al.candidate_degree} · {al.candidate_university}
                  </div>
                  {al.reasons.length > 0 && (
                    <div className="text-[10px] text-slate-600 mt-1 line-clamp-1">{al.reasons.join(' · ')}</div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-rose-100">
                  <button
                    type="button"
                    onClick={() => {
                      selectTargetAndOpen('candidate', al.candidate_id);
                    }}
                    className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    预选去匹配
                  </button>
                  <div className="flex items-center gap-1">
                    {!al.existing_stage && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await api.createRecommendation({
                              candidate_id: al.candidate_id,
                              demand_id: al.demand_id,
                              stage: '已推荐',
                              match_score: al.score,
                              match_reason: al.reasons.join('；'),
                            });
                            markRecommendationStage(al.candidate_id, al.demand_id, '已推荐');
                            toast('success', `已标记推荐：${al.candidate_name} → ${al.demand_company_name}`);
                            await loadAlerts();
                          } catch (e: any) {
                            toast('error', e.message);
                          }
                        }}
                        className="px-2 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800"
                      >
                        标记已推
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        await api.markAlertRead(al.id);
                        setAlerts((prev) => prev.filter((x) => x.id !== al.id));
                        onAlertsChanged?.();
                      }}
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white"
                      title="已读"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Selector Bar (Searchable Combobox) — Zero implicit auto-trigger! */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-wrap items-center gap-3">
        {mode === 'candidate' ? (
          <SearchableSelect
            className="flex-1 min-w-[280px]"
            options={candidateOptions}
            value={task.selectedTargetId ?? ''}
            onChange={(val) => selectTarget('candidate', val ? Number(val) : null)}
            placeholder="搜索并选择一位候选人（支持姓名 / 院校 / 公司 / 标签）..."
            emptyText="未找到匹配的候选人"
          />
        ) : (
          <SearchableSelect
            className="flex-1 min-w-[280px]"
            options={demandOptions}
            value={task.selectedTargetId ?? ''}
            onChange={(val) => selectTarget('demand', val ? Number(val) : null)}
            placeholder="搜索并选择一个在招职位（支持集团 / 公司 / 方向 / 地点）..."
            emptyText="未找到匹配的职位"
          />
        )}

        <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 select-none cursor-pointer px-2">
          <input
            type="checkbox"
            checked={task.includeRecommended}
            disabled={isRunning}
            onChange={(e) => setIncludeRecommended(mode, e.target.checked)}
            className="rounded border-slate-300"
          />
          包含已推/已淘汰
        </label>

        {isRunning ? (
          <button
            type="button"
            data-testid="btn-cancel-match"
            onClick={() => cancelMatch(mode)}
            className="px-4 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-100 flex items-center gap-2 transition-colors"
          >
            <Loader2 className="w-4 h-4 animate-spin" />
            <span>取消匹配（已耗时 {elapsedSec}s）</span>
          </button>
        ) : (
          <button
            type="button"
            data-testid="btn-start-match"
            disabled={!task.selectedTargetId}
            onClick={() => void handleStartMatch(mode)}
            className="px-5 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed flex items-center gap-2 transition-colors"
          >
            {task.status === 'done' ? <RefreshCw className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
            <span>{task.status === 'done' ? '重新 AI 匹配' : '开始 AI 匹配'}</span>
          </button>
        )}
      </div>

      {/* Live Loading Progress Card (when running for currently selected target) */}
      {isRunningCurrentSelection && (
        <div
          data-testid="matching-running-banner"
          className="bg-white rounded-2xl border border-blue-200/90 p-5 flex flex-wrap items-center justify-between gap-4 shadow-2xs"
        >
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 flex flex-wrap items-center gap-2">
                <span>正在后台持续匹配中（未重复发起请求）</span>
                {runningTargetLabel && (
                  <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-medium">
                    {runningTargetLabel}
                  </span>
                )}
              </div>
              <div className="text-[11px] text-slate-500 mt-1">
                可切换左侧菜单栏或切换「人找岗 / 岗找人」Tab，任务将在后台持续完成且耗时连续累计，不会重新计算或重复消耗 Token
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              data-testid="matching-elapsed-timer"
              className="text-sm font-semibold tabular-nums text-blue-700 bg-blue-50 border border-blue-200/70 px-3 py-1.5 rounded-lg"
            >
              已耗时 {elapsedSec}s
            </span>
            <button
              type="button"
              onClick={() => cancelMatch(mode)}
              className="px-3.5 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 hover:bg-rose-100 text-xs font-medium transition-colors"
            >
              取消匹配
            </button>
          </div>
        </div>
      )}

      {/* Notice when ANOTHER target in this same tab is currently running in background */}
      {isRunningOtherTarget && (
        <div className="bg-blue-50/70 rounded-2xl border border-blue-200/80 p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-blue-900">
            <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
            <span>
              本 Tab 另有任务 <strong>{runningTargetLabel}</strong> 正在后台匹配中（已耗时{' '}
              <span className="tabular-nums font-semibold">{elapsedSec}s</span>），已开启任务互斥保护防止重复消耗 Token。
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (task.targetId) selectTarget(mode, task.targetId);
              }}
              className="px-3 py-1.5 rounded-lg bg-white border border-blue-200 text-blue-700 font-medium hover:bg-blue-50"
            >
              切回查看进度
            </button>
            <button
              type="button"
              onClick={() => cancelMatch(mode)}
              className="px-3 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 font-medium hover:bg-rose-100"
            >
              取消进行中任务
            </button>
          </div>
        </div>
      )}

      {/* Cancelled Notice */}
      {task.status === 'cancelled' && (
        <div className="bg-amber-50/70 rounded-2xl border border-amber-200/80 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900">
          <div className="flex items-center gap-2.5">
            <Ban className="w-4 h-4 text-amber-600 shrink-0" />
            <span>已手动取消上次 AI 匹配，服务端上游请求已同步中止，避免额外消耗 Token。</span>
          </div>
          {task.selectedTargetId && (
            <button
              type="button"
              onClick={() => void handleStartMatch(mode)}
              className="px-3.5 py-1.5 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800 inline-flex items-center gap-1.5"
            >
              <Sparkles className="w-3.5 h-3.5" />
              重新开始 AI 匹配
            </button>
          )}
        </div>
      )}

      {/* Error Card */}
      {task.status === 'error' && task.error && (
        <div className="bg-rose-50 rounded-2xl border border-rose-200 p-4 flex flex-wrap items-start justify-between gap-3 text-xs text-rose-800">
          <div className="flex items-start gap-2.5">
            <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
            <div>
              <div className="font-semibold">匹配未完成</div>
              <div className="mt-0.5">{task.error}</div>
            </div>
          </div>
          {task.selectedTargetId && (
            <button
              type="button"
              onClick={() => void handleStartMatch(mode)}
              className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 hover:bg-rose-100 font-medium"
            >
              重试匹配
            </button>
          )}
        </div>
      )}

      {/* 0-Token Target Summary + Local Precheck Card (shown before user manually starts AI matching) */}
      {showPrecheckCard && selectedDemand && (
        <div
          data-testid="target-summary-card"
          className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-4 shadow-2xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/70 text-[11px] font-semibold">
                  已预选目标职位 · 0 Token
                </span>
                <PriorityBadge priority={selectedDemand.priority} />
                <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 text-slate-600">
                  {selectedDemand.category === 'special' ? '新专项' : '非专项'}
                </span>
                {selectedDemand.location && (
                  <span className="text-xs text-slate-500">地点：{selectedDemand.location}</span>
                )}
              </div>
              <h2 className="text-base font-semibold text-slate-900">
                {selectedDemand.group_name ? `${selectedDemand.group_name} · ` : ''}
                {selectedDemand.company_name}
              </h2>
              {selectedDemand.directions && (
                <p className="text-xs text-slate-700 leading-relaxed">
                  <strong className="text-slate-900">招聘方向：</strong>
                  {selectedDemand.directions}
                </p>
              )}
              {selectedDemand.requirements && (
                <p className="text-xs text-slate-600 leading-relaxed">
                  <strong className="text-slate-800">核心要求：</strong>
                  {selectedDemand.requirements}
                </p>
              )}

              {/* Hard rule preview pills */}
              <div className="flex flex-wrap gap-1.5 pt-1">
                {selectedDemand.max_age && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]">
                    年龄 ≤ {selectedDemand.max_age}岁
                  </span>
                )}
                {selectedDemand.min_degree && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]">
                    学历 ≥ {selectedDemand.min_degree}
                  </span>
                )}
                {selectedDemand.school_requirement && (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]">
                    院校：{selectedDemand.school_requirement}
                  </span>
                )}
                {selectedDemand.min_overseas_years ? (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]">
                    海外 ≥ {selectedDemand.min_overseas_years}年
                  </span>
                ) : null}
                {selectedDemand.salary_max ? (
                  <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]">
                    预算上限 {selectedDemand.salary_max}W
                  </span>
                ) : null}
                {Boolean(selectedDemand.is_confidential) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700 text-[11px] font-medium">
                    <ShieldAlert className="w-3 h-3" />
                    保密脱敏红线
                  </span>
                )}
                {Boolean(selectedDemand.no_ai_comment) && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-medium">
                    <FileWarning className="w-3 h-3" />
                    评述禁 AI 生成
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-col items-end gap-2 shrink-0">
              <button
                type="button"
                onClick={() => onOpenDemand?.(selectedDemand.id)}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-600 hover:text-blue-700 hover:border-blue-300 inline-flex items-center gap-1"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                查看完整 JD
              </button>
            </div>
          </div>

          <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-slate-600">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-medium text-slate-800">
                  本地 0-Token 预检就绪：当前人才库可扫描候选人共{' '}
                  <strong className="tabular-nums text-slate-900">{activeCandidatePoolCount}</strong> 位
                </span>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  已彻底禁止隐式自动调用大模型，点击右侧按钮开始 AI 匹配，不会自动消耗 Token
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="btn-card-start-match"
              disabled={isRunning}
              onClick={() => void handleStartMatch('demand')}
              className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-45 inline-flex items-center gap-2 shadow-xs transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              开始 AI 匹配（人才库检索）
            </button>
          </div>
        </div>
      )}

      {showPrecheckCard && selectedCandidate && (
        <div
          data-testid="target-summary-card"
          className="bg-white rounded-2xl border border-slate-200/90 p-5 space-y-4 shadow-2xs"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-2 min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200/70 text-[11px] font-semibold">
                  已预选目标候选人 · 0 Token
                </span>
                <StatusBadge status={selectedCandidate.status} />
                {selectedCandidate.school_tags?.map((t) => (
                  <SchoolTag key={t} tag={t} />
                ))}
              </div>
              <div className="flex flex-wrap items-baseline gap-2.5">
                <h2 className="text-base font-semibold text-slate-900">{selectedCandidate.name}</h2>
                <span className="text-xs text-slate-600">
                  {[
                    selectedCandidate.highest_degree,
                    selectedCandidate.university,
                    selectedCandidate.current_company,
                    selectedCandidate.current_title,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </div>
              <div className="flex flex-wrap gap-2 text-[11px] text-slate-600">
                {selectedCandidate.age != null && <span>年龄：{selectedCandidate.age}岁</span>}
                {selectedCandidate.work_years != null && <span>工作：{selectedCandidate.work_years}年</span>}
                {selectedCandidate.overseas_years ? <span>海外：{selectedCandidate.overseas_years}年</span> : null}
                {selectedCandidate.location && <span>地点：{selectedCandidate.location}</span>}
                {(selectedCandidate.expected_salary_text || selectedCandidate.expected_salary_min) && (
                  <span>
                    期望薪酬：
                    {selectedCandidate.expected_salary_text ||
                      `${selectedCandidate.expected_salary_min ?? '?'}~${selectedCandidate.expected_salary_max ?? '?'}W`}
                  </span>
                )}
              </div>
              {selectedCandidate.summary && (
                <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">{selectedCandidate.summary}</p>
              )}
              {selectedCandidate.skills && selectedCandidate.skills.length > 0 && (
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {selectedCandidate.skills.slice(0, 10).map((sk) => (
                    <span key={sk} className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 text-[11px]">
                      {sk}
                    </span>
                  ))}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => onOpenCandidate?.(selectedCandidate.id)}
              className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs text-slate-600 hover:text-blue-700 hover:border-blue-300 inline-flex items-center gap-1 shrink-0"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              查看完整档案
            </button>
          </div>

          <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-start gap-2 text-xs text-slate-600">
              <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
              <div>
                <span className="font-medium text-slate-800">
                  本地 0-Token 预检就绪：当前在招活跃职位共{' '}
                  <strong className="tabular-nums text-slate-900">{demands.length}</strong> 个
                </span>
                <div className="text-[11px] text-slate-500 mt-0.5">
                  已彻底禁止隐式自动调用大模型，点击右侧按钮开始 AI 匹配，不会自动消耗 Token
                </div>
              </div>
            </div>
            <button
              type="button"
              data-testid="btn-card-start-match"
              disabled={isRunning}
              onClick={() => void handleStartMatch('candidate')}
              className="px-5 py-2.5 rounded-xl bg-blue-600 text-white text-xs font-semibold hover:bg-blue-700 disabled:opacity-45 inline-flex items-center gap-2 shadow-xs transition-colors"
            >
              <Sparkles className="w-4 h-4" />
              开始 AI 匹配（多岗匹配）
            </button>
          </div>
        </div>
      )}

      {/* Empty state when nothing selected yet */}
      {!task.selectedTargetId && !isRunning && task.status === 'idle' && (
        <div className="bg-white rounded-2xl border border-dashed border-slate-300/90 p-10 text-center space-y-2">
          <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-500 mx-auto flex items-center justify-center">
            {mode === 'candidate' ? <UserCheck className="w-5 h-5" /> : <Briefcase className="w-5 h-5" />}
          </div>
          <div className="text-sm font-medium text-slate-800">
            {mode === 'candidate' ? '请先在上方选择一位候选人' : '请先在上方选择一个目标职位'}
          </div>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            选择目标后将先展示 0-Token 本地摘要与预检信息；只有点击「开始 AI 匹配」时才会消耗大模型 Token，且「人找岗」与「岗找人」结果独立保留。
          </p>
        </div>
      )}

      {/* Cached Result Banner */}
      {showResultsSection && task.fromCache && task.cachedAt && (
        <div
          data-testid="cached-result-banner"
          className="bg-indigo-50/70 rounded-2xl border border-indigo-200/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
        >
          <div className="flex items-center gap-2 text-indigo-900">
            <Clock className="w-4 h-4 text-indigo-600 shrink-0" />
            <span>
              <strong>缓存结果 · {formatTimeHHMM(task.cachedAt)} 生成</strong>
              <span className="text-indigo-700/85 ml-1.5">
                本次切换直接命中当前会话缓存（零 Token 消耗），如需按最新简历/职位重算可手动重跑
              </span>
            </span>
          </div>
          <button
            type="button"
            data-testid="btn-rerun-from-cache"
            onClick={() => void handleStartMatch(mode)}
            className="px-3.5 py-1.5 rounded-lg bg-white border border-indigo-200 text-indigo-700 hover:bg-indigo-100/70 font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            重新 AI 匹配
          </button>
        </div>
      )}

      {/* Engine Mode Meta Info + Per-Tab Filter Controls */}
      {showResultsSection && task.engineInfo && (
        <div className="space-y-3">
          <div
            data-testid="matching-meta-bar"
            className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 px-1"
          >
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span>
                已扫描 <strong className="text-slate-900 tabular-nums">{task.engineInfo.scannedCount}</strong> 条候选记录
              </span>
              <span>·</span>
              <span>
                硬性条件全通过 <strong className="text-emerald-700 tabular-nums">{task.engineInfo.hardPassCount}</strong> 条
              </span>
              {(task.engineInfo.excludedCount || 0) > 0 && (
                <>
                  <span>·</span>
                  <span>
                    已过滤已推/淘汰 <strong className="text-slate-700 tabular-nums">{task.engineInfo.excludedCount}</strong> 条
                  </span>
                </>
              )}
              <span>·</span>
              <span>
                精选输出 <strong className="text-slate-900 tabular-nums">{task.results.length}</strong> 条
              </span>
            </span>
            <span className="tabular-nums flex items-center gap-2">
              {task.cachedAt && (
                <span className="text-[11px] text-slate-400">
                  {task.fromCache ? `缓存 · ${formatTimeHHMM(task.cachedAt)}` : `${formatTimeHHMM(task.cachedAt)} 生成`}
                </span>
              )}
              <span>
                引擎：
                <strong className="text-slate-700">
                  {task.engineInfo.mode === 'ai'
                    ? `AI 深度语义 (${task.engineInfo.providerName}${
                        task.engineInfo.latencyMs ? ` · ${(task.engineInfo.latencyMs / 1000).toFixed(1)}s` : ''
                      })`
                    : `本地硬性条件与关键词规则${
                        task.engineInfo.latencyMs ? ` · ${(task.engineInfo.latencyMs / 1000).toFixed(1)}s` : ''
                      }`}
                </strong>
              </span>
            </span>
          </div>

          {task.results.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white rounded-xl border border-slate-200/80 px-3.5 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1 text-slate-500 font-medium">
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  结果筛选：
                </span>
                <button
                  type="button"
                  onClick={() => setOnlyHardPass(mode, !task.onlyHardPass)}
                  className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium transition-colors ${
                    task.onlyHardPass
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-300'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  仅看硬性条件通过
                </button>
                <div className="inline-flex rounded-lg border border-slate-200 overflow-hidden">
                  {([0, 70, 80] as const).map((threshold) => (
                    <button
                      key={threshold}
                      type="button"
                      onClick={() => setMinScoreFilter(mode, threshold)}
                      className={`px-2.5 py-1 text-[11px] font-medium transition-colors ${
                        task.minScoreFilter === threshold
                          ? 'bg-slate-900 text-white'
                          : 'bg-white text-slate-600 hover:bg-slate-50'
                      }`}
                    >
                      {threshold === 0 ? '全部分数' : `≥${threshold}分`}
                    </button>
                  ))}
                </div>
              </div>
              <span className="text-[11px] text-slate-400 tabular-nums">
                当前展示 {filteredResults.length} / {task.results.length} 条
              </span>
            </div>
          )}
        </div>
      )}

      {/* Empty Results Notice (after matching finished with 0 results or all filtered out) */}
      {showResultsSection && filteredResults.length === 0 && (
        <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center space-y-2">
          <div className="text-sm font-medium text-slate-700">
            {task.results.length === 0
              ? '暂未匹配到符合条件的推荐方案'
              : '当前筛选条件下暂无结果，可放宽分数或硬性条件筛选'}
          </div>
          {task.results.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setOnlyHardPass(mode, false);
                setMinScoreFilter(mode, 0);
              }}
              className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-xs font-medium text-slate-700"
            >
              重置筛选条件
            </button>
          )}
        </div>
      )}

      {/* Results List */}
      {showResultsSection && filteredResults.length > 0 && (
        <div data-testid="matching-results-list" className="space-y-3.5">
          {filteredResults.map((item, idx) => {
            const key = `${item.candidate_id}-${item.demand_id}`;
            const isExpanded = task.expandedKeys.includes(key);
            const activeRecStage = recommendedStages[key] || item.existing_recommendation_stage || null;
            const isShortlisted = activeRecStage === '待推荐';
            const isAdvancedRec = Boolean(activeRecStage && activeRecStage !== '待推荐');
            const itemBusy =
              busyActionKey === `${key}-待推荐` || busyActionKey === `${key}-已推荐`;
            const scoreColor =
              item.score >= 85
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                : item.score >= 70
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-amber-50 text-amber-700 border-amber-200';
            const detailDemand = demandsById.get(item.demand_id);
            const detailCandidate = candidatesById.get(item.candidate_id);

            return (
              <div
                key={`${key}-${idx}`}
                data-testid="match-result-card"
                className="bg-white rounded-2xl border border-slate-200/80 p-5 hover:border-slate-300 transition-all"
              >
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="flex items-start gap-4 min-w-0 flex-1">
                    {/* Score Box */}
                    <div
                      className={`w-14 h-14 rounded-2xl border flex flex-col items-center justify-center shrink-0 ${scoreColor}`}
                    >
                      <span className="text-xl font-bold tabular-nums leading-none">{item.score}</span>
                      <span className="text-[10px] mt-0.5 opacity-80">匹配分</span>
                    </div>

                    <div className="min-w-0 flex-1">
                      {mode === 'candidate' ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">
                            {item.group_name ? `${item.group_name} · ` : ''}
                            {item.company_name}
                          </h3>
                          <PriorityBadge priority={item.priority} />
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-100 text-slate-600">
                            {item.category === 'special' ? '新专项' : '非专项'}
                          </span>
                          {activeRecStage && (
                            <span className="inline-flex items-center gap-1">
                              <StatusBadge status={activeRecStage} />
                              <span className="text-[10px] text-slate-400">已有推荐记录</span>
                            </span>
                          )}
                          {item.location && <span className="text-xs text-slate-400">{item.location}</span>}
                        </div>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-slate-900">{item.candidate_name}</h3>
                          <span className="text-xs text-slate-600">
                            {item.candidate_degree} · {item.candidate_university}
                          </span>
                          {item.candidate_school_tags.map((t) => (
                            <SchoolTag key={t} tag={t} />
                          ))}
                          {activeRecStage && (
                            <span className="inline-flex items-center gap-1">
                              <StatusBadge status={activeRecStage} />
                              <span className="text-[10px] text-slate-400">已有推荐记录</span>
                            </span>
                          )}
                        </div>
                      )}

                      {mode === 'candidate' && (
                        <p className="text-xs text-slate-500 mt-1 line-clamp-1">{item.directions}</p>
                      )}

                      {/* Hard checks pills */}
                      {item.hard_checks.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-2.5">
                          {item.hard_checks.map((hc, i) => (
                            <span
                              key={i}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] border ${
                                hc.status === 'pass'
                                  ? 'bg-emerald-50/70 text-emerald-700 border-emerald-200/70'
                                  : hc.status === 'warn'
                                    ? 'bg-amber-50/80 text-amber-800 border-amber-200/80'
                                    : 'bg-rose-50 text-rose-700 border-rose-200'
                              }`}
                            >
                              {hc.status === 'pass' && <CheckCircle2 className="w-3 h-3" />}
                              {hc.status === 'warn' && <AlertTriangle className="w-3 h-3" />}
                              {hc.status === 'fail' && <XCircle className="w-3 h-3" />}
                              <span>
                                {hc.label}：{hc.detail}
                              </span>
                            </span>
                          ))}
                        </div>
                      )}

                      {/* AI Reason */}
                      <p className="text-xs text-slate-700 leading-relaxed mt-3 bg-slate-50/80 rounded-xl px-3.5 py-2.5 border border-slate-100">
                        <strong className="text-slate-900">契合亮点：</strong>
                        {item.reason}
                      </p>

                      {/* Risks & Confidential Alerts */}
                      {(item.risks.length > 0 || item.confidential_alert || item.no_ai_comment) && (
                        <div className="mt-2.5 flex flex-wrap gap-2">
                          {item.confidential_alert && (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-700">
                              <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                              {item.confidential_alert}
                            </div>
                          )}
                          {item.no_ai_comment && (
                            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-[11px] font-medium text-amber-800">
                              <FileWarning className="w-3.5 h-3.5 shrink-0" />
                              注意：该客户要求推荐报告评述不可 AI 生成
                            </div>
                          )}
                          {item.risks.map((r, ri) => (
                            <div
                              key={ri}
                              className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-50/70 border border-amber-200/70 text-[11px] text-amber-800"
                            >
                              <AlertTriangle className="w-3 h-3 shrink-0" />
                              {r}
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Expandable detail panel (state persisted per tab!) */}
                      {isExpanded && (
                        <div className="mt-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 text-xs text-slate-600 space-y-1.5">
                          {mode === 'candidate' && detailDemand ? (
                            <>
                              {detailDemand.requirements && (
                                <div>
                                  <strong className="text-slate-800">岗位要求：</strong>
                                  {detailDemand.requirements}
                                </div>
                              )}
                              {detailDemand.notes && (
                                <div>
                                  <strong className="text-slate-800">客户备注：</strong>
                                  {detailDemand.notes}
                                </div>
                              )}
                              {detailDemand.contact_person && (
                                <div>
                                  <strong className="text-slate-800">对接人：</strong>
                                  {detailDemand.contact_person}
                                </div>
                              )}
                            </>
                          ) : mode === 'demand' && detailCandidate ? (
                            <>
                              <div>
                                <strong className="text-slate-800">现职背景：</strong>
                                {[detailCandidate.current_company, detailCandidate.current_title, detailCandidate.location]
                                  .filter(Boolean)
                                  .join(' · ') || '暂无'}
                              </div>
                              <div>
                                <strong className="text-slate-800">核心参数：</strong>
                                {[
                                  detailCandidate.age != null ? `${detailCandidate.age}岁` : '',
                                  detailCandidate.work_years != null ? `工作${detailCandidate.work_years}年` : '',
                                  detailCandidate.overseas_years ? `海外${detailCandidate.overseas_years}年` : '',
                                  detailCandidate.expected_salary_text ||
                                    (detailCandidate.expected_salary_min
                                      ? `期望${detailCandidate.expected_salary_min}~${detailCandidate.expected_salary_max ?? '?'}W`
                                      : ''),
                                ]
                                  .filter(Boolean)
                                  .join(' · ') || '暂无'}
                              </div>
                              {detailCandidate.summary && (
                                <div>
                                  <strong className="text-slate-800">简历摘要：</strong>
                                  {detailCandidate.summary}
                                </div>
                              )}
                            </>
                          ) : (
                            <div className="text-slate-500">暂无更多补充摘要，可点击右侧「详情」查看完整档案。</div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Action buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0 lg:justify-end">
                    <button
                      type="button"
                      onClick={() => toggleExpandedCard(mode, key)}
                      className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1 transition-colors"
                    >
                      {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {isExpanded ? '收起' : '摘要'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        mode === 'candidate'
                          ? onOpenDemand?.(item.demand_id)
                          : onOpenCandidate?.(item.candidate_id)
                      }
                      className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-blue-700 hover:border-blue-300 text-xs font-medium inline-flex items-center gap-1 transition-colors"
                      title={mode === 'candidate' ? '打开该职位详情抽屉' : '打开该候选人详情抽屉'}
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      详情
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenOutreach(item)}
                      className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-indigo-600" />
                      触达话术
                    </button>
                    <button
                      type="button"
                      onClick={() => openReportModal(item)}
                      className="px-2.5 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-500" />
                      Word 报告
                    </button>
                    <button
                      type="button"
                      disabled={isShortlisted || isAdvancedRec || itemBusy}
                      onClick={() => void handleRecommend(item, '待推荐')}
                      className={`px-2.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors border ${
                        isShortlisted
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50 disabled:opacity-45'
                      }`}
                    >
                      {busyActionKey === `${key}-待推荐` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <BookmarkPlus className="w-3.5 h-3.5" />
                      )}
                      {isShortlisted ? '已在待推荐' : '加入待推荐'}
                    </button>
                    <button
                      type="button"
                      disabled={isAdvancedRec || itemBusy}
                      onClick={() => void handleRecommend(item, '已推荐')}
                      className={`px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors ${
                        isAdvancedRec
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50'
                      }`}
                    >
                      {busyActionKey === `${key}-已推荐` ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : isAdvancedRec ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      {isAdvancedRec ? `已推进（${activeRecStage}）` : '标记已推荐'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recommendation Report Delivery Modal (.docx + Blind Push + no_ai_comment) */}
      <Modal
        open={Boolean(reportModal)}
        onClose={() => setReportModal(null)}
        title="推荐报告交付引擎（Word .docx 模板导出 & 一键盲推脱敏）"
        subtitle={
          reportModal
            ? `候选人「${reportModal.item.candidate_name}」 → 「${reportModal.item.group_name ? reportModal.item.group_name + ' · ' : ''}${reportModal.item.company_name}」`
            : ''
        }
        maxWidth="max-w-3xl"
      >
        {reportModal && (
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
              <div className="sm:col-span-7">
                <label className="block text-[11px] font-medium text-slate-600 mb-1">选择报告模板</label>
                <select
                  value={reportModal.templateId}
                  onChange={(e) => {
                    const nextId = e.target.value ? Number(e.target.value) : '';
                    const tpl = reportTemplates.find((t) => t.id === nextId);
                    setReportModal((prev) =>
                      prev
                        ? {
                            ...prev,
                            templateId: nextId,
                            blindMode: tpl?.template_type === 'builtin_blind' ? true : prev.blindMode,
                          }
                        : prev
                    );
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  {reportTemplates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.name}
                      {tpl.template_type === 'custom_docx' ? ' [自定义 .docx]' : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="sm:col-span-5">
                <label className="flex items-center gap-2 px-3 py-2 rounded-xl border border-amber-200 bg-amber-50/70 text-amber-900 font-medium cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={reportModal.blindMode}
                    onChange={(e) =>
                      setReportModal((prev) => (prev ? { ...prev, blindMode: e.target.checked } : prev))
                    }
                    className="rounded border-amber-400"
                  />
                  <EyeOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  <span>一键盲推脱敏</span>
                </label>
              </div>
            </div>

            {reportModal.item.confidential_alert && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                该职位标记为保密/脱敏（{reportModal.item.confidential_alert}），已自动默认开启盲推脱敏保护。
              </div>
            )}

            {reportModal.item.no_ai_comment && (
              <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 space-y-2">
                <div className="flex items-center gap-1.5 text-amber-900 font-semibold">
                  <FileWarning className="w-4 h-4 text-amber-600 shrink-0" />
                  候选人原始自评（该客户明确要求评述禁 AI 改写，导出 Word 时原样置入评述区）
                </div>
                <textarea
                  rows={3}
                  value={reportModal.candidateSelfComment}
                  onChange={(e) =>
                    setReportModal((prev) => (prev ? { ...prev, candidateSelfComment: e.target.value } : prev))
                  }
                  placeholder="在此原样粘贴候选人本人撰写的自评内容（绝不做 AI 改写）..."
                  className="w-full p-2.5 rounded-xl border border-amber-300 bg-white focus:outline-none focus:border-amber-500"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-medium text-slate-600">
                  推荐报告正文（按中智 CIIC 标准结构生成，导出 Word 自动套用官方模板）
                </label>
                <div className="flex items-center gap-1.5">
                  {reportModal.generating && (
                    <button
                      type="button"
                      onClick={() =>
                        reportTasks.cancelReportGeneration(
                          reportModal.item.candidate_id,
                          reportModal.item.demand_id
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-medium"
                    >
                      取消生成
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={reportModal.generating}
                    onClick={handleGenerateModalReport}
                    className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] font-medium flex items-center gap-1 disabled:opacity-50"
                  >
                    {reportModal.generating ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    {reportModal.generating ? '后台生成中...' : 'AI 一键生成 CIIC 报告'}
                  </button>
                </div>
              </div>
              {reportModal.generating && (
                <div className="px-3 py-1.5 rounded-lg bg-blue-50 border border-blue-200/70 text-[11px] text-blue-700">
                  正在流式生成推荐报告——现在关闭弹窗或切换页面，任务会继续在后台跑完并保留结果，不会浪费 Token。
                </div>
              )}
              <textarea
                rows={10}
                value={reportModal.reportContent}
                onChange={(e) => {
                  const val = e.target.value;
                  setReportModal((prev) => (prev ? { ...prev, reportContent: val } : prev));
                  reportTasks.updateTaskContent(
                    reportModal.item.candidate_id,
                    reportModal.item.demand_id,
                    val
                  );
                }}
                className="w-full p-3 rounded-xl border border-slate-200 bg-white leading-relaxed focus:outline-none focus:border-blue-500"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() =>
                  openPrintableReportWindow({
                    title: '候选人推荐报告',
                    candidateName: reportModal.blindMode
                      ? `${reportModal.item.candidate_name.slice(0, 1)}（盲推）`
                      : reportModal.item.candidate_name,
                    demandTitle: reportModal.item.company_name,
                    blindMode: reportModal.blindMode,
                    noAiComment: reportModal.item.no_ai_comment,
                    reportContent: reportModal.reportContent,
                    candidateSelfComment: reportModal.candidateSelfComment,
                  })
                }
                className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-slate-700 font-medium hover:bg-slate-50 flex items-center gap-1.5"
              >
                <Printer className="w-3.5 h-3.5" />
                打印 / 另存 PDF
              </button>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={reportModal.saving || !reportModal.reportContent.trim()}
                  onClick={handleSaveModalReport}
                  className="px-3.5 py-2 rounded-xl bg-emerald-600 text-white font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {reportModal.saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  保存归档
                </button>
                <button
                  type="button"
                  disabled={reportModal.exporting}
                  onClick={handleExportModalDocx}
                  className="px-4 py-2 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
                >
                  {reportModal.exporting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  一键导出 Word (.docx)
                </button>
              </div>
            </div>
          </div>
        )}
      </Modal>

      {/* Outreach Message Modal */}
      <Modal
        open={Boolean(outreachModal)}
        onClose={() => setOutreachModal(null)}
        title="AI 触达话术生成"
        subtitle={
          outreachModal
            ? `候选人「${outreachModal.item.candidate_name}」 × 「${outreachModal.item.group_name ? outreachModal.item.group_name + ' · ' : ''}${outreachModal.item.company_name}」`
            : ''
        }
        maxWidth="max-w-2xl"
      >
        {outreachModal && (
          <div className="space-y-4 text-xs">
            {outreachModal.confidentialMasked && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-[11px]">
                <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                已触发保密红线保护：触达话术已自动脱敏隐藏客户真实公司名称，可用于初步触达。
              </div>
            )}
            {outreachModal.loading ? (
              <div className="py-12 flex flex-col items-center gap-2 text-slate-500">
                <Loader2 className="w-6 h-6 text-blue-600 animate-spin" />
                <span>正在结合候选人背景与岗位亮点撰写高回复率触达话术...</span>
              </div>
            ) : (
              <>
                <textarea
                  rows={9}
                  value={outreachModal.content}
                  onChange={(e) =>
                    setOutreachModal((prev) => (prev ? { ...prev, content: e.target.value } : prev))
                  }
                  className="w-full p-3.5 rounded-xl border border-slate-200 bg-slate-50/40 focus:bg-white focus:outline-none focus:border-blue-500 leading-relaxed"
                />
                <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => void handleOpenOutreach(outreachModal.item)}
                    className="px-3 py-2 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 font-medium inline-flex items-center gap-1.5"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    重新生成
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOutreachModal(null)}
                      className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-medium"
                    >
                      关闭
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard.writeText(outreachModal.content);
                        setOutreachModal((prev) => (prev ? { ...prev, copied: true } : prev));
                        toast('success', '触达话术已复制到剪贴板');
                        setTimeout(() => {
                          setOutreachModal((prev) => (prev ? { ...prev, copied: false } : prev));
                        }, 1800);
                      }}
                      className="px-4 py-2 rounded-xl bg-slate-900 text-white font-medium hover:bg-slate-800 inline-flex items-center gap-1.5"
                    >
                      {outreachModal.copied ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                      {outreachModal.copied ? '已复制' : '一键复制话术'}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </Modal>

      {/* Anti-collision Conflict Warning Modal */}
      <Modal
        open={Boolean(conflictModal)}
        onClose={() => setConflictModal(null)}
        title="重复推荐预警：检测到同需求/同公司/同集团历史记录"
        subtitle={
          conflictModal
            ? `拟推荐「${conflictModal.item.candidate_name}」至「${conflictModal.item.group_name ? conflictModal.item.group_name + ' · ' : ''}${conflictModal.item.company_name}」`
            : ''
        }
      >
        {conflictModal && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div className="leading-relaxed">
                系统检测到该候选人近期或历史上存在同岗位、同公司或同集团的推荐/淘汰记录。为避免重复推荐纠纷或影响客户信任，请仔细核对以下历史记录后再决定是否继续。
              </div>
            </div>

            <div className="space-y-2.5">
              {conflictModal.conflicts.map((c, idx) => (
                <div
                  key={`${c.recommendation_id}-${idx}`}
                  className={`p-3.5 rounded-xl border text-xs space-y-1.5 ${
                    c.is_rejected
                      ? 'bg-rose-50/70 border-rose-200'
                      : 'bg-amber-50/70 border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="font-semibold text-slate-900 flex items-center gap-2">
                      <span>
                        {c.group_name ? `${c.group_name} · ` : ''}
                        {c.company_name}
                      </span>
                      <StatusBadge status={c.stage} />
                    </div>
                    <span className="text-[11px] text-slate-500 tabular-nums">{c.updated_at}</span>
                  </div>
                  <p className={c.is_rejected ? 'text-rose-700 font-medium' : 'text-amber-900'}>{c.message}</p>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConflictModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                取消推荐
              </button>
              <button
                type="button"
                disabled={forcingRecommend}
                onClick={handleForceRecommend}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-50 flex items-center gap-1.5"
              >
                {forcingRecommend && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                已知悉重复推荐风险，确认继续推荐
              </button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
