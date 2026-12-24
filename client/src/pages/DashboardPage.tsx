import React, { useEffect, useRef, useState } from 'react';
import {
  Target,
  Flame,
  Users,
  Briefcase,
  Send,
  CalendarCheck,
  BadgeDollarSign,
  Award,
  ArrowRight,
  AlertCircle,
  ShieldAlert,
  Sparkles,
  Plus,
  Minus,
  CheckCircle2,
  Clock,
  ListTodo,
  AlarmClock,
  Check,
  X,
  BellRing,
  UserPlus,
  Kanban,
  Loader2,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import type {
  Candidate,
  DashboardData,
  DashboardPeriod,
  Demand,
  FollowUpTask,
  MatchAlert,
  PageKey,
  TaskType,
} from '../types';
import { Modal, PriorityBadge, SkeletonBlock, useToast } from '../components/ui';

const TASK_TYPE_META: Record<TaskType, { label: string; cls: string }> = {
  client_nudge: { label: '催客户反馈', cls: 'bg-rose-50 text-rose-700 border-rose-200' },
  stale_demand: { label: '停滞缺口', cls: 'bg-amber-50 text-amber-700 border-amber-200' },
  interview_prep: { label: '面试准备', cls: 'bg-violet-50 text-violet-700 border-violet-200' },
  follow_up: { label: '候选人跟进', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
  guarantee_check: { label: '保证期跟进', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
  custom: { label: '自定义待办', cls: 'bg-slate-100 text-slate-700 border-slate-200' },
};

function defaultDueInputValue(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}T18:00`;
}

const PERIOD_OPTIONS: Array<{ key: DashboardPeriod; label: string }> = [
  { key: 'all', label: '全部' },
  { key: '7d', label: '近 7 天' },
  { key: '30d', label: '近 30 天' },
  { key: '90d', label: '近 90 天' },
];

export function DashboardPage({
  onNavigate,
  onOpenMatchDemand,
  onOpenMatchCandidate,
  onOpenCandidate,
  onOpenDemand,
  onAlertsChanged,
  initialOpenNewTask,
  onConsumedQuickAction,
}: {
  onNavigate: (page: PageKey) => void;
  onOpenMatchDemand: (demandId: number) => void;
  onOpenMatchCandidate?: (candidateId: number) => void;
  onOpenCandidate?: (candidateId: number) => void;
  onOpenDemand?: (demandId: number) => void;
  onAlertsChanged?: () => void;
  initialOpenNewTask?: boolean;
  onConsumedQuickAction?: () => void;
}) {
  const { toast } = useToast();
  const [data, setData] = useState<DashboardData | null>(null);
  const [period, setPeriod] = useState<DashboardPeriod>('all');
  const [periodLoading, setPeriodLoading] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [busyChannel, setBusyChannel] = useState<string | null>(null);
  const [creatingTask, setCreatingTask] = useState(false);
  const loadSeqRef = useRef(0);

  // 待办事项 state
  const [tasks, setTasks] = useState<FollowUpTask[]>([]);
  const [taskScope, setTaskScope] = useState<'all' | 'overdue' | 'today' | 'upcoming'>('all');
  const [busyTaskId, setBusyTaskId] = useState<number | null>(null);
  const [createTaskOpen, setCreateTaskOpen] = useState(false);
  const [candidatesList, setCandidatesList] = useState<Candidate[]>([]);
  const [demandsList, setDemandsList] = useState<Demand[]>([]);
  const [newTask, setNewTask] = useState<{
    title: string;
    task_type: TaskType;
    priority: 'high' | 'normal' | 'low';
    due_at: string;
    candidate_id: string;
    demand_id: string;
    note: string;
  }>({
    title: '',
    task_type: 'follow_up',
    priority: 'normal',
    due_at: defaultDueInputValue(),
    candidate_id: '',
    demand_id: '',
    note: '',
  });

  // Unread pre-match alerts
  const [alerts, setAlerts] = useState<MatchAlert[]>([]);

  const load = async (targetPeriod: DashboardPeriod = period, isPeriodSwitch = false) => {
    const seq = ++loadSeqRef.current;
    if (isPeriodSwitch) setPeriodLoading(true);
    setLoadError('');
    try {
      const [dashRes, tasksRes, alertsRes] = await Promise.all([
        api.getDashboard(targetPeriod),
        api.getTasks({ status: 'active' }),
        api.getMatchAlerts(true),
      ]);
      if (seq !== loadSeqRef.current) return;
      setData(dashRes);
      setTasks(tasksRes);
      setAlerts(alertsRes.alerts || []);
      onAlertsChanged?.();
    } catch (e: any) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(e.message || '加载失败');
      toast('error', e.message);
    } finally {
      if (seq === loadSeqRef.current) {
        setLoading(false);
        setPeriodLoading(false);
      }
    }
  };

  useEffect(() => {
    void load('all', false);
    return () => {
      loadSeqRef.current++;
    };
  }, []);

  useEffect(() => {
    if (initialOpenNewTask) {
      void openNewTaskModal();
      onConsumedQuickAction?.();
    }
  }, [initialOpenNewTask]);

  const handlePeriodChange = async (nextPeriod: DashboardPeriod) => {
    if (nextPeriod === period) return;
    const seq = ++loadSeqRef.current;
    setPeriod(nextPeriod);
    setPeriodLoading(true);
    try {
      const dashRes = await api.getDashboard(nextPeriod);
      if (seq !== loadSeqRef.current) return;
      setData(dashRes);
    } catch (e: any) {
      if (seq !== loadSeqRef.current) return;
      toast('error', e.message);
    } finally {
      if (seq === loadSeqRef.current) setPeriodLoading(false);
    }
  };

  const openNewTaskModal = async () => {
    setNewTask({
      title: '',
      task_type: 'follow_up',
      priority: 'normal',
      due_at: defaultDueInputValue(),
      candidate_id: '',
      demand_id: '',
      note: '',
    });
    setCreateTaskOpen(true);
    if (candidatesList.length === 0 || demandsList.length === 0) {
      try {
        const [cands, dems] = await Promise.all([api.getCandidates(), api.getDemands()]);
        setCandidatesList(cands);
        setDemandsList(dems.filter((d) => d.priority !== '已停止'));
      } catch {
        // non-fatal
      }
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTask.title.trim() || creatingTask) return;
    setCreatingTask(true);
    try {
      await api.createTask({
        title: newTask.title.trim(),
        task_type: newTask.task_type,
        priority: newTask.priority,
        due_at: newTask.due_at.replace('T', ' '),
        candidate_id: newTask.candidate_id ? Number(newTask.candidate_id) : null,
        demand_id: newTask.demand_id ? Number(newTask.demand_id) : null,
        note: newTask.note.trim(),
      });
      setCreateTaskOpen(false);
      toast('success', '已新建待办动作');
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setCreatingTask(false);
    }
  };

  const handleCompleteTask = async (task: FollowUpTask, logActivity: boolean) => {
    setBusyTaskId(task.id);
    try {
      await api.completeTask(task.id, {
        logActivity,
        activityNote: logActivity ? `完成待办：${task.title}` : undefined,
      });
      toast('success', logActivity && task.candidate_id ? '已完成待办并自动写入候选人跟进记录' : '待办已标记完成');
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleSnoozeTask = async (task: FollowUpTask, days: number) => {
    setBusyTaskId(task.id);
    try {
      await api.snoozeTask(task.id, { days });
      toast('info', `已将「${task.title}」延后 ${days} 天`);
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDismissTask = async (task: FollowUpTask) => {
    setBusyTaskId(task.id);
    try {
      await api.updateTask(task.id, { status: 'dismissed' });
      toast('info', '已忽略该待办');
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleReadAlert = async (alertId: number) => {
    try {
      await api.markAlertRead(alertId);
      setAlerts((prev) => prev.filter((a) => a.id !== alertId));
      onAlertsChanged?.();
    } catch (err: any) {
      toast('error', err.message);
    }
  };

  const handleQuickRecommendAlert = async (alert: MatchAlert) => {
    try {
      await api.createRecommendation({
        candidate_id: alert.candidate_id,
        demand_id: alert.demand_id,
        stage: '已推荐',
        match_score: alert.score,
        match_reason: alert.reasons.join('；'),
      });
      toast('success', `已将「${alert.candidate_name}」推荐至「${alert.demand_company_name}」`);
      setAlerts((prev) => prev.filter((a) => a.id !== alert.id));
      onAlertsChanged?.();
      await load();
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409) {
        toast('info', '检测到重复推荐/同集团风险，请前往「AI 人岗匹配」查看详情后确认');
        onOpenMatchCandidate?.(alert.candidate_id);
      } else {
        toast('error', err.message);
      }
    }
  };

  const handleDelta = async (channel: 'boss' | 'liepin' | 'linkedin' | 'maimai' | 'wechat', delta: number) => {
    if (busyChannel) return;
    setBusyChannel(channel);
    try {
      const prevTotal = data?.today.total || 0;
      const updated = await api.updateCheckin({ channel, delta });
      const actualDelta = updated.total - prevTotal;
      setData((prev) => {
        if (!prev) return prev;
        const entry = {
          checkin_date: updated.checkin_date,
          boss_count: updated.boss_count,
          liepin_count: updated.liepin_count,
          linkedin_count: updated.linkedin_count,
          maimai_count: updated.maimai_count || 0,
          wechat_count: updated.wechat_count || 0,
          target_count: updated.target_count,
          total: updated.total,
        };
        const exists = prev.checkinHistory.some((h) => h.checkin_date === updated.checkin_date);
        const nextHistory = exists
          ? prev.checkinHistory.map((h) => (h.checkin_date === updated.checkin_date ? entry : h))
          : [...prev.checkinHistory.slice(-13), entry];
        return {
          ...prev,
          today: updated,
          checkinHistory: nextHistory,
          funnel: {
            ...prev.funnel,
            outreach_total: Math.max(0, prev.funnel.outreach_total + actualDelta),
          },
        };
      });
      if (delta > 0 && updated.total >= updated.target_count && prevTotal < updated.target_count) {
        toast('success', `今日 ${updated.target_count} 条触达目标已达成！`);
      } else if (actualDelta !== 0) {
        const labelMap: Record<typeof channel, string> = {
          boss: 'BOSS 直聘',
          liepin: '猎聘网',
          linkedin: 'LinkedIn 领英',
          maimai: '脉脉',
          wechat: '微信 / 转介绍',
        };
        const chCount =
          channel === 'boss'
            ? updated.boss_count
            : channel === 'liepin'
              ? updated.liepin_count
              : channel === 'linkedin'
                ? updated.linkedin_count
                : channel === 'maimai'
                  ? updated.maimai_count || 0
                  : updated.wechat_count || 0;
        const sign = actualDelta > 0 ? `+${actualDelta}` : String(actualDelta);
        toast('info', `${labelMap[channel]} ${sign}（今日 ${chCount} 条）`);
      }
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setBusyChannel(null);
    }
  };

  if (loading || !data) {
    if (!loading && !data) {
      return (
        <div className="p-6 lg:p-8 max-w-[1440px] mx-auto">
          <div className="bg-rose-50 rounded-2xl border border-rose-200 p-5 flex flex-wrap items-center justify-between gap-3 text-xs text-rose-800">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                <div className="font-semibold">工作总览数据加载失败</div>
                <div className="mt-0.5">{loadError || '请确认本地服务已启动后重试'}</div>
              </div>
            </div>
            <button
              onClick={() => {
                setLoading(true);
                void load();
              }}
              className="px-3.5 py-2 rounded-xl bg-white border border-rose-200 text-rose-700 font-medium hover:bg-rose-100 transition-colors"
            >
              重新加载
            </button>
          </div>
        </div>
      );
    }
    return (
      <div className="p-6 lg:p-8 max-w-[1440px] mx-auto space-y-6">
        <div className="flex items-center justify-between">
          <div className="space-y-2">
            <SkeletonBlock className="h-7 w-44" />
            <SkeletonBlock className="h-3.5 w-80" />
          </div>
          <div className="flex gap-2">
            <SkeletonBlock className="h-9 w-24" />
            <SkeletonBlock className="h-9 w-28" />
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3">
          {Array.from({ length: 7 }).map((_, i) => (
            <div key={i} className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3">
              <SkeletonBlock className="h-3.5 w-16" />
              <SkeletonBlock className="h-7 w-12" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-5 h-80 bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <SkeletonBlock className="h-5 w-40" />
            <SkeletonBlock className="h-3 w-full" />
            <SkeletonBlock className="h-10 w-full" />
            <SkeletonBlock className="h-10 w-full" />
            <SkeletonBlock className="h-10 w-full" />
          </div>
          <div className="lg:col-span-7 h-80 bg-white rounded-2xl border border-slate-200/80 p-5 space-y-3">
            <SkeletonBlock className="h-5 w-52" />
            <SkeletonBlock className="h-16 w-full" />
            <SkeletonBlock className="h-16 w-full" />
            <SkeletonBlock className="h-16 w-full" />
          </div>
        </div>
      </div>
    );
  }

  const { today, funnel, gapDemands, checkinHistory, recentActivities, hasConfiguredModel } = data;
  const pct = Math.min(100, Math.round((today.total / Math.max(1, today.target_count)) * 100));
  const isDone = today.total >= today.target_count;
  const zeroRecGaps = gapDemands.filter((d) => (d.rec_count || 0) === 0);

  const overdueTasks = tasks.filter((t) => t.bucket === 'overdue');
  const todayTasks = tasks.filter((t) => t.bucket === 'today');
  const upcomingTasks = tasks.filter((t) => t.bucket === 'upcoming');
  const visibleTasks =
    taskScope === 'overdue'
      ? overdueTasks
      : taskScope === 'today'
        ? todayTasks
        : taskScope === 'upcoming'
          ? upcomingTasks
          : tasks;

  const funnelCards = [
    { label: '累计触达消息', value: funnel.outreach_total, icon: Send, color: 'text-blue-600 bg-blue-50' },
    { label: '人才库简历', value: funnel.candidates_total, icon: Users, color: 'text-indigo-600 bg-indigo-50' },
    { label: '在招职位', value: funnel.active_demands, icon: Briefcase, color: 'text-slate-700 bg-slate-100' },
    { label: '累计推荐', value: funnel.recommended, icon: Sparkles, color: 'text-violet-600 bg-violet-50' },
    { label: '进入面试', value: funnel.interviewing, icon: CalendarCheck, color: 'text-amber-600 bg-amber-50' },
    { label: '谈薪 / Offer', value: funnel.salary_talk, icon: BadgeDollarSign, color: 'text-orange-600 bg-orange-50' },
    { label: '成功入职', value: funnel.onboarded, icon: Award, color: 'text-emerald-600 bg-emerald-50' },
  ];

  return (
    <div className="p-6 lg:p-8 max-w-[1440px] mx-auto space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">工作总览</h1>
          <p className="text-xs text-slate-500 mt-1">
            {today.checkin_date} · 待办清单 · 高匹配预判预警 · 缺口岗位与 5 渠道寻访闭环
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openNewTaskModal}
            className="px-3.5 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors flex items-center gap-1.5"
          >
            <Plus className="w-3.5 h-3.5" />
            新建待办
          </button>
          <button
            onClick={() => onNavigate('pipeline')}
            className="px-3.5 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors flex items-center gap-1.5"
          >
            <Kanban className="w-3.5 h-3.5 text-blue-600" />
            推进看板
          </button>
          <button
            onClick={() => onNavigate('candidates')}
            className="px-3.5 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 hover:bg-slate-50 transition-colors"
          >
            上传新简历
          </button>
          <button
            onClick={() => onNavigate('matching')}
            className="px-3.5 py-2 text-xs font-medium rounded-xl bg-slate-900 text-white hover:bg-slate-800 transition-colors flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI 人岗匹配
          </button>
        </div>
      </div>

      {/* Model setup hint banner */}
      {!hasConfiguredModel && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-xl bg-blue-50/80 border border-blue-200/80 text-xs">
          <div className="flex items-center gap-2.5 text-blue-900">
            <AlertCircle className="w-4 h-4 text-blue-600 shrink-0" />
            <span>
              尚未配置大模型 API Key（已内置 <strong>MiniMax</strong> 国内/国际站预设）。配置后即可开启多模态简历解析、微信截图更新进度与深度语义匹配。
            </span>
          </div>
          <button
            onClick={() => onNavigate('settings')}
            className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 transition-colors shrink-0"
          >
            去填入 MiniMax Key
          </button>
        </div>
      )}

      {/* Unread Background Pre-Match High Score Alerts */}
      {alerts.length > 0 && (
        <div className="bg-white rounded-2xl border border-rose-200/90 p-4 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="w-7 h-7 rounded-lg bg-rose-50 text-rose-600 flex items-center justify-center">
                <BellRing className="w-4 h-4" />
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  AI 后台自动预匹配 · 发现 {alerts.length} 个 ≥80 分高契合机会
                  <span className="w-2 h-2 rounded-full bg-rose-500" />
                </div>
                <div className="text-[11px] text-slate-500">
                  新候选人入库或重点需求新增后自动完成硬性条件 + 混合检索预筛
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={async () => {
                  await api.markAllAlertsRead();
                  setAlerts([]);
                  onAlertsChanged?.();
                  toast('info', '已将全部高匹配机会标记已读');
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-medium"
              >
                全部已读
              </button>
              <button
                onClick={() => onNavigate('matching')}
                className="text-xs font-medium text-blue-600 hover:text-blue-700 flex items-center gap-0.5"
              >
                前往匹配页 <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            {alerts.slice(0, 3).map((al) => (
              <div
                key={al.id}
                className="p-3 rounded-xl bg-rose-50/35 border border-rose-200/70 flex flex-col justify-between gap-2.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-900 truncate">
                      {al.candidate_name} → {al.demand_company_name}
                    </span>
                    <span className="px-1.5 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-bold tabular-nums shrink-0">
                      {al.score}分
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 truncate">
                    {[al.candidate_degree, al.candidate_university].filter(Boolean).join(' · ')}
                  </div>
                  {al.reasons.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {al.reasons.slice(0, 2).map((r, i) => (
                        <span
                          key={i}
                          className="px-1.5 py-0.5 rounded bg-white border border-rose-200/60 text-[10px] text-slate-600 truncate max-w-full"
                        >
                          {r}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center justify-between gap-1.5 pt-1 border-t border-rose-100">
                  <button
                    onClick={() => onOpenMatchCandidate?.(al.candidate_id)}
                    className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                  >
                    查看详情
                  </button>
                  <div className="flex items-center gap-1">
                    {!al.existing_stage && (
                      <button
                        onClick={() => handleQuickRecommendAlert(al)}
                        className="px-2 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 flex items-center gap-1"
                      >
                        <UserPlus className="w-3 h-3" /> 标记已推
                      </button>
                    )}
                    <button
                      onClick={() => handleReadAlert(al.id)}
                      className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-white"
                      title="标为已读"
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

      {/* Prominent Daily Follow-up Tasks Card */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-slate-900 text-white flex items-center justify-center">
              <ListTodo className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">今日待办清单</h2>
              <p className="text-[11px] text-slate-500">
                自动汇聚催客户反馈、停滞重点需求告警与候选人跟进提醒，支持一键完结记跟进或延后
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex p-0.5 rounded-xl bg-slate-100 text-[11px] font-medium">
              {(
                [
                  { key: 'all', label: '全部待办', count: tasks.length, highlight: false },
                  { key: 'overdue', label: '已逾期', count: overdueTasks.length, highlight: overdueTasks.length > 0 },
                  { key: 'today', label: '今日必做', count: todayTasks.length, highlight: false },
                  { key: 'upcoming', label: '即将到期', count: upcomingTasks.length, highlight: false },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setTaskScope(tab.key)}
                  className={`px-2.5 py-1 rounded-lg transition-all flex items-center gap-1 ${
                    taskScope === tab.key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-full text-[10px] tabular-nums ${
                      tab.highlight ? 'bg-rose-500 text-white' : 'bg-slate-200/80 text-slate-700'
                    }`}
                  >
                    {tab.count}
                  </span>
                </button>
              ))}
            </div>
            <button
              onClick={openNewTaskModal}
              className="px-3 py-1.5 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 transition-colors flex items-center gap-1"
            >
              <Plus className="w-3.5 h-3.5" />
              新建待办
            </button>
          </div>
        </div>

        {visibleTasks.length === 0 ? (
          <div className="py-8 text-center rounded-xl bg-slate-50/70 border border-dashed border-slate-200">
            <CheckCircle2 className="w-7 h-7 text-emerald-500 mx-auto mb-1.5" />
            <div className="text-xs font-medium text-slate-700">当前分组暂无待办动作</div>
            <div className="text-[11px] text-slate-400 mt-0.5">
              点击右上角「新建待办」，或在候选人微信跟进解析时勾选自动生成待办提醒
            </div>
          </div>
        ) : (
          <div className="space-y-2.5 max-h-[340px] overflow-y-auto pr-1">
            {visibleTasks.map((task) => {
              const typeMeta = TASK_TYPE_META[task.task_type] || TASK_TYPE_META.custom;
              const isOverdue = task.bucket === 'overdue';
              const isBusy = busyTaskId === task.id;
              return (
                <div
                  key={task.id}
                  className={`p-3.5 rounded-xl border transition-all flex flex-wrap items-start justify-between gap-3 ${
                    isOverdue
                      ? 'bg-rose-50/40 border-rose-200/80'
                      : task.priority === 'high'
                        ? 'bg-amber-50/30 border-amber-200/70'
                        : 'bg-slate-50/60 border-slate-200/70'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border ${typeMeta.cls}`}>
                        {typeMeta.label}
                      </span>
                      {task.priority === 'high' && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-600 text-white">
                          高优
                        </span>
                      )}
                      {isOverdue && (
                        <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-100 text-rose-700">
                          已逾期
                        </span>
                      )}
                      {task.status === 'snoozed' && (
                        <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-slate-200 text-slate-600">
                          已延后
                        </span>
                      )}
                      <span className="text-xs font-semibold text-slate-900">{task.title}</span>
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                      <span className={`inline-flex items-center gap-1 tabular-nums ${isOverdue ? 'text-rose-600 font-medium' : ''}`}>
                        <AlarmClock className="w-3 h-3" />
                        截止：{task.due_at}
                      </span>
                      {task.candidate_name && (
                        <span className="text-slate-700 font-medium">
                          候选人：{task.candidate_name}
                          {task.candidate_company ? `（${task.candidate_company}）` : ''}
                        </span>
                      )}
                      {task.demand_company_name && (
                        <span className="text-slate-700">
                          岗位：{task.demand_group_name ? `${task.demand_group_name}·` : ''}
                          {task.demand_company_name}
                        </span>
                      )}
                    </div>

                    {task.note && <p className="text-[11px] text-slate-500 leading-relaxed">{task.note}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {task.candidate_id ? (
                      <button
                        disabled={isBusy}
                        onClick={() => handleCompleteTask(task, true)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1"
                        title="标记完成并写入候选人跟进记录"
                      >
                        <Check className="w-3 h-3" />
                        完成并记跟进
                      </button>
                    ) : (
                      <button
                        disabled={isBusy}
                        onClick={() => handleCompleteTask(task, false)}
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" />
                        完成
                      </button>
                    )}
                    {task.demand_id && task.task_type === 'stale_demand' && (
                      <button
                        onClick={() => onOpenMatchDemand(task.demand_id!)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-50 border border-blue-200 text-blue-700 text-[11px] font-medium hover:bg-blue-100"
                      >
                        匹配候选人
                      </button>
                    )}
                    <button
                      disabled={isBusy}
                      onClick={() => handleSnoozeTask(task, 1)}
                      className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                      延后 1 天
                    </button>
                    <button
                      disabled={isBusy}
                      onClick={() => handleSnoozeTask(task, 3)}
                      className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-600 hover:bg-slate-100 disabled:opacity-50"
                    >
                      +3天
                    </button>
                    <button
                      disabled={isBusy}
                      onClick={() => handleDismissTask(task)}
                      className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] text-slate-400 hover:text-rose-600 hover:border-rose-200 disabled:opacity-50"
                    >
                      忽略
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Funnel metrics section with period switcher */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-xs font-semibold text-slate-700 uppercase tracking-wider">业务转化漏斗</h2>
            {periodLoading && <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin" />}
          </div>
          <div className="inline-flex p-0.5 rounded-xl bg-slate-200/75 text-[11px] font-medium">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => void handlePeriodChange(opt.key)}
                className={`px-3 py-1 rounded-lg transition-all ${
                  period === opt.key
                    ? 'bg-white text-slate-900 shadow-xs font-semibold'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div
          className={`grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-3 transition-opacity ${
            periodLoading ? 'opacity-65' : 'opacity-100'
          }`}
        >
          {funnelCards.map((item) => {
            const Icon = item.icon;
            return (
              <div
                key={item.label}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 flex flex-col justify-between hover:border-slate-300 transition-colors"
              >
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-slate-500">{item.label}</span>
                  <span className={`w-7 h-7 rounded-lg flex items-center justify-center ${item.color}`}>
                    <Icon className="w-3.5 h-3.5" />
                  </span>
                </div>
                <div className="text-2xl font-semibold text-slate-900 tabular-nums mt-3">{item.value}</div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Main 2-column grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left: Daily 50 Outreach Checkin Card (5 channels including 脉脉 & 微信/转介绍) */}
        <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${isDone ? 'bg-emerald-50 text-emerald-600' : 'bg-blue-50 text-blue-600'}`}>
                  {isDone ? <CheckCircle2 className="w-4 h-4" /> : <Target className="w-4 h-4" />}
                </div>
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">今日寻访消息记录</h2>
                  <p className="text-[11px] text-slate-500">BOSS · 猎聘 · 领英 · 脉脉 · 微信 每日目标 {today.target_count} 条</p>
                </div>
              </div>
              <div className="text-right">
                <div className="text-2xl font-bold tabular-nums text-slate-900">
                  {today.total}
                  <span className="text-xs font-normal text-slate-400"> / {today.target_count}</span>
                </div>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mt-4">
              <div className="h-2.5 w-full bg-slate-100 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    isDone ? 'bg-emerald-500' : 'bg-blue-600'
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
              <div className="flex items-center justify-between mt-1.5 text-[11px] text-slate-500">
                <span>{isDone ? '今日寻访目标已达标' : `距离目标还差 ${today.target_count - today.total} 条`}</span>
                <span className="tabular-nums font-medium text-slate-700">{pct}%</span>
              </div>
            </div>

            {/* 5 Channels Quick Controls */}
            <div className="mt-4 space-y-2">
              {(
                [
                  { key: 'boss', label: 'BOSS 直聘', count: today.boss_count, dot: 'bg-teal-500' },
                  { key: 'liepin', label: '猎聘网', count: today.liepin_count, dot: 'bg-orange-500' },
                  { key: 'linkedin', label: 'LinkedIn 领英', count: today.linkedin_count, dot: 'bg-blue-600' },
                  { key: 'maimai', label: '脉脉', count: today.maimai_count || 0, dot: 'bg-sky-500' },
                  { key: 'wechat', label: '微信 / 转介绍', count: today.wechat_count || 0, dot: 'bg-emerald-500' },
                ] as const
              ).map((ch) => (
                <div
                  key={ch.key}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50/80 border border-slate-100"
                >
                  <div className="flex items-center gap-2">
                    <span className={`w-2 h-2 rounded-full ${ch.dot}`} />
                    <span className="text-xs font-medium text-slate-700">{ch.label}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold tabular-nums text-slate-900 w-8 text-right mr-1">
                      {ch.count}
                    </span>
                    <button
                      disabled={busyChannel !== null || ch.count === 0}
                      onClick={() => handleDelta(ch.key, -1)}
                      className="w-6 h-6 rounded-lg bg-white border border-slate-200 text-slate-500 hover:text-slate-800 hover:bg-slate-50 disabled:opacity-40 flex items-center justify-center transition-colors"
                      title="减 1"
                    >
                      <Minus className="w-3 h-3" />
                    </button>
                    <button
                      disabled={busyChannel !== null}
                      onClick={() => handleDelta(ch.key, 1)}
                      className="px-2 h-6 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:border-blue-300 hover:text-blue-700 transition-colors flex items-center"
                    >
                      +1
                    </button>
                    <button
                      disabled={busyChannel !== null}
                      onClick={() => handleDelta(ch.key, 5)}
                      className="px-2 h-6 rounded-lg bg-white border border-slate-200 text-[11px] font-semibold text-blue-700 hover:bg-blue-50 hover:border-blue-300 transition-colors"
                    >
                      +5
                    </button>
                    <button
                      disabled={busyChannel !== null}
                      onClick={() => handleDelta(ch.key, 10)}
                      className="px-2 h-6 rounded-lg bg-slate-900 text-[11px] font-medium text-white hover:bg-slate-800 transition-colors"
                    >
                      +10
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* 14-day Mini Bar Chart */}
          <div className="mt-5 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between text-[11px] text-slate-500 mb-3">
              <span>近 14 日触达记录</span>
              <span className="tabular-nums">目标线 {today.target_count}</span>
            </div>
            {checkinHistory.length === 0 ? (
              <div className="text-center py-4 text-xs text-slate-400">今天点击上方 +5 / +10 即可开始记录</div>
            ) : (
              <div className="flex items-end gap-1.5 h-20">
                {checkinHistory.map((item) => {
                  const maxVal = Math.max(today.target_count, ...checkinHistory.map((h) => h.total), 10);
                  const hPct = Math.max(8, Math.round((item.total / maxVal) * 100));
                  const hit = item.total >= item.target_count;
                  return (
                    <div key={item.checkin_date} className="flex-1 flex flex-col items-center gap-1 group">
                      <div className="w-full flex items-end justify-center h-14">
                        <div
                          className={`w-full max-w-[20px] rounded-t-md transition-all ${
                            hit ? 'bg-emerald-500' : 'bg-blue-500/80'
                          }`}
                          style={{ height: `${hPct}%` }}
                          title={`${item.checkin_date}: ${item.total} 条 (BOSS ${item.boss_count} / 猎聘 ${item.liepin_count} / 领英 ${item.linkedin_count} / 脉脉 ${item.maimai_count || 0} / 微信 ${item.wechat_count || 0})`}
                        />
                      </div>
                      <span className="text-[10px] text-slate-400 tabular-nums">
                        {item.checkin_date.slice(5)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Right: Gap Demands Alert (3 & 4 Linkage) */}
        <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200/80 p-5 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <div className="w-8 h-8 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center">
                <Flame className="w-4 h-4" />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  重点缺口岗位 · 今日优先发消息清单
                </h2>
                <p className="text-[11px] text-slate-500">
                  当前共有 <strong className="text-amber-700 tabular-nums">{zeroRecGaps.length}</strong> 个「重点关注」岗位尚无推荐，建议优先定向触达
                </p>
              </div>
            </div>
            <button
              onClick={() => onNavigate('demands')}
              className="text-xs font-medium text-blue-600 hover:text-blue-700 flex items-center gap-1"
            >
              全部职位 <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {gapDemands.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center py-12 text-center">
              <Briefcase className="w-8 h-8 text-slate-300 mb-2" />
              <p className="text-xs text-slate-500">暂无重点关注职位，请前往「职位管理」导入 Excel 职位列表。</p>
              <button
                onClick={() => onNavigate('demands')}
                className="mt-3 px-3.5 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium"
              >
                导入职位列表
              </button>
            </div>
          ) : (
            <div className="space-y-2.5 overflow-y-auto max-h-[420px] pr-1">
              {gapDemands.map((d) => {
                const isZero = (d.rec_count || 0) === 0;
                return (
                  <div
                    key={d.id}
                    className={`p-3.5 rounded-xl border transition-all flex items-start justify-between gap-3 ${
                      isZero
                        ? 'bg-amber-50/35 border-amber-200/70 hover:border-amber-300'
                        : 'bg-slate-50/50 border-slate-200/60 hover:border-slate-300'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenDemand?.(d.id)}
                          className="text-xs font-semibold text-slate-900 hover:text-blue-600 transition-colors text-left"
                        >
                          {d.group_name ? `${d.group_name} · ` : ''}
                          {d.company_name}
                        </button>
                        <PriorityBadge priority={d.priority} />
                        {d.category === 'special' && (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                            新专项
                          </span>
                        )}
                        {isZero ? (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-rose-50 text-rose-600 border border-rose-200/70">
                            0 推荐
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 text-[10px] font-medium rounded bg-emerald-50 text-emerald-700 border border-emerald-200/70 tabular-nums">
                            已推 {d.rec_count} 人
                          </span>
                        )}
                        {Boolean(d.is_confidential) && (
                          <span
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded bg-rose-100 text-rose-700"
                            title={d.confidential_note}
                          >
                            <ShieldAlert className="w-3 h-3" /> 保密/脱敏
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-600 mt-1.5 line-clamp-1">{d.directions || '暂无方向描述'}</p>
                      <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400">
                        {d.location && <span>地点：{d.location}</span>}
                        {d.contact_person && <span>对接：{d.contact_person}</span>}
                        {d.max_age && <span>≤{d.max_age}岁</span>}
                        {d.school_requirement && <span>{d.school_requirement}</span>}
                      </div>
                    </div>
                    <button
                      onClick={() => onOpenMatchDemand(d.id)}
                      className="shrink-0 px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors"
                    >
                      人才库检索
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Recent Activities */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-5">
        <div className="flex items-center justify-between mb-3.5">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-slate-500" />
            <h2 className="text-sm font-semibold text-slate-900">近期跟进与流转动态</h2>
          </div>
          <button
            onClick={() => onNavigate('candidates')}
            className="text-xs text-slate-500 hover:text-slate-800"
          >
            查看全部人才
          </button>
        </div>
        {recentActivities.length === 0 ? (
          <div className="text-xs text-slate-400 py-6 text-center">暂无跟进动态，录入简历或粘贴微信沟通记录后将实时展示</div>
        ) : (
          <div className="divide-y divide-slate-100">
            {recentActivities.map((act) => (
              <div key={act.id} className="py-2.5 flex items-start justify-between gap-4 text-xs">
                <div className="flex items-start gap-2.5 min-w-0">
                  <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px] font-medium shrink-0 mt-0.5">
                    {act.channel}
                  </span>
                  <div className="min-w-0">
                    <button
                      type="button"
                      onClick={() => onOpenCandidate?.(act.candidate_id)}
                      className="font-semibold text-slate-800 hover:text-blue-600 mr-2 transition-colors"
                    >
                      {act.candidate_name}
                    </button>
                    <span className="text-slate-600">{act.content}</span>
                  </div>
                </div>
                <span className="text-[11px] text-slate-400 tabular-nums shrink-0">{act.created_at}</span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Create New Follow-up Task Modal */}
      <Modal
        open={createTaskOpen}
        onClose={() => setCreateTaskOpen(false)}
        title="新建待办动作"
        subtitle="添加到工作总览待办清单，高优任务临近截止将触发 macOS 原生系统提醒"
      >
        <form onSubmit={handleCreateTask} className="space-y-3.5 text-xs">
          <div>
            <label className="block font-medium text-slate-700 mb-1">待办标题 *</label>
            <input
              required
              value={newTask.title}
              onChange={(e) => setNewTask({ ...newTask, title: e.target.value })}
              placeholder="如：电话跟进张博士初面准备 / 催南网客户简历反馈"
              className="w-full px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label className="block font-medium text-slate-700 mb-1">任务类型</label>
              <select
                value={newTask.task_type}
                onChange={(e) => setNewTask({ ...newTask, task_type: e.target.value as TaskType })}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="follow_up">候选人跟进</option>
                <option value="client_nudge">催客户反馈</option>
                <option value="interview_prep">面试准备</option>
                <option value="stale_demand">停滞缺口</option>
                <option value="guarantee_check">保证期跟进</option>
                <option value="custom">自定义</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">优先级</label>
              <select
                value={newTask.priority}
                onChange={(e) => setNewTask({ ...newTask, priority: e.target.value as 'high' | 'normal' | 'low' })}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="high">高优（弹窗提醒）</option>
                <option value="normal">普通</option>
                <option value="low">低优</option>
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">截止时间</label>
              <input
                type="datetime-local"
                value={newTask.due_at}
                onChange={(e) => setNewTask({ ...newTask, due_at: e.target.value })}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block font-medium text-slate-700 mb-1">关联候选人（可选）</label>
              <select
                value={newTask.candidate_id}
                onChange={(e) => setNewTask({ ...newTask, candidate_id: e.target.value })}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">不关联</option>
                {candidatesList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} · {c.current_company || c.university || c.highest_degree}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-700 mb-1">关联职位（可选）</label>
              <select
                value={newTask.demand_id}
                onChange={(e) => setNewTask({ ...newTask, demand_id: e.target.value })}
                className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
              >
                <option value="">不关联</option>
                {demandsList.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.group_name ? `${d.group_name}-` : ''}
                    {d.company_name}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block font-medium text-slate-700 mb-1">备注要点</label>
            <textarea
              rows={2}
              value={newTask.note}
              onChange={(e) => setNewTask({ ...newTask, note: e.target.value })}
              placeholder="补充沟通背景、薪资诉求或需确认事项..."
              className="w-full p-2.5 rounded-xl border border-slate-200"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCreateTaskOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-medium"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={creatingTask}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {creatingTask && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              创建待办
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
