import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Briefcase,
  CalendarClock,
  Clock,
  ExternalLink,
  FileText,
  FileWarning,
  Loader2,
  Lock,
  Save,
  Star,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { type PipelineItem } from '../../types';
import { SchoolTag } from '../ui';
import {
  ACTIVE_COLUMNS,
  fromDatetimeLocalValue,
  getStagnantInfo,
  toDatetimeLocalValue,
} from './pipelineUtils';

export interface PipelineEditPayload {
  stage: string;
  interview_at: string;
  client_feedback: string;
  reject_reason: string;
  notes: string;
  risk_notes: string;
}

export function PipelineDetailDrawer({
  item,
  currentIndex,
  totalCount,
  saving,
  deleting,
  onClose,
  onNavigateRelative,
  onSave,
  onWithdraw,
  onOpenCandidate,
  onOpenDemand,
}: {
  item: PipelineItem | null;
  currentIndex: number;
  totalCount: number;
  saving: boolean;
  deleting: boolean;
  onClose: () => void;
  onNavigateRelative: (delta: -1 | 1) => void;
  onSave: (item: PipelineItem, payload: PipelineEditPayload) => Promise<void>;
  onWithdraw: (item: PipelineItem) => Promise<void>;
  onOpenCandidate: (candidateId: number) => void;
  onOpenDemand: (demandId: number) => void;
}) {
  const [stage, setStage] = useState('已推荐');
  const [interviewLocal, setInterviewLocal] = useState('');
  const [interviewLegacyNote, setInterviewLegacyNote] = useState('');
  const [clientFeedback, setClientFeedback] = useState('');
  const [rejectReason, setRejectReason] = useState('');
  const [notes, setNotes] = useState('');
  const [riskNotes, setRiskNotes] = useState('');

  useEffect(() => {
    if (!item) return;
    setStage(item.stage);
    const parsedDt = toDatetimeLocalValue(item.interview_at);
    setInterviewLocal(parsedDt.value);
    setInterviewLegacyNote(parsedDt.legacyNote);
    setClientFeedback(item.client_feedback || '');
    setRejectReason(item.reject_reason || '');
    setNotes(item.notes || '');
    setRiskNotes(item.risk_notes || '');
  }, [item]);

  // Keyboard shortcuts: Esc to close, ArrowUp / ArrowDown to switch records (when not editing form fields)
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (!saving && !deleting) {
          e.preventDefault();
          onClose();
        }
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase() || '';
      const isEditingField =
        tag === 'input' || tag === 'textarea' || tag === 'select' || Boolean(target?.isContentEditable);

      if (!isEditingField && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (totalCount > 1) {
          e.preventDefault();
          onNavigateRelative(e.key === 'ArrowUp' ? -1 : 1);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, saving, deleting, totalCount, onClose, onNavigateRelative]);

  if (!item) return null;

  const stagnant = getStagnantInfo(item);
  const canPrev = currentIndex > 0;
  const canNext = currentIndex >= 0 && currentIndex < totalCount - 1;
  const composedInterviewAt = fromDatetimeLocalValue(interviewLocal, interviewLegacyNote);

  const isDirty =
    stage !== item.stage ||
    composedInterviewAt !== (item.interview_at || '') ||
    clientFeedback.trim() !== (item.client_feedback || '').trim() ||
    rejectReason.trim() !== (item.reject_reason || '').trim() ||
    notes.trim() !== (item.notes || '').trim() ||
    riskNotes.trim() !== (item.risk_notes || '').trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await onSave(item, {
      stage,
      interview_at: composedInterviewAt,
      client_feedback: clientFeedback.trim(),
      reject_reason: rejectReason.trim(),
      notes: notes.trim(),
      risk_notes: riskNotes.trim(),
    });
  };

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-900/15"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving && !deleting) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="推进详情抽屉"
      data-testid="pipeline-detail-drawer"
    >
      <div className="w-full max-w-[520px] bg-white h-full border-l border-slate-200/90 shadow-2xl flex flex-col animate-slide-in-right">
        {/* Top Control Bar: Prev/Next & Close */}
        <div className="px-5 py-3 border-b border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!canPrev || saving}
              onClick={() => onNavigateRelative(-1)}
              title="上一条（快捷键 ↑）"
              data-testid="drawer-prev-btn"
              className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
            >
              <ArrowUp className="w-3 h-3" />
              上一条
            </button>
            <button
              type="button"
              disabled={!canNext || saving}
              onClick={() => onNavigateRelative(1)}
              title="下一条（快捷键 ↓）"
              data-testid="drawer-next-btn"
              className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1"
            >
              <ArrowDown className="w-3 h-3" />
              下一条
            </button>
            {totalCount > 0 && currentIndex >= 0 && (
              <span
                className="text-[11px] text-slate-400 tabular-nums ml-1"
                data-testid="drawer-position-indicator"
              >
                {currentIndex + 1} / {totalCount}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline text-[10px] text-slate-400">↑↓ 切换 · Esc 关闭</span>
            <button
              type="button"
              onClick={() => !saving && !deleting && onClose()}
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/60 transition-colors"
              aria-label="关闭抽屉"
              data-testid="drawer-close-btn"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col">
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 text-xs">
            {/* Candidate & Demand Direct Links */}
            <div className="space-y-2.5 pb-3 border-b border-slate-100">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const cid = item.candidate_id;
                        onClose();
                        onOpenCandidate(cid);
                      }}
                      data-testid="drawer-candidate-link"
                      className="text-base font-semibold text-slate-900 hover:text-blue-600 inline-flex items-center gap-1.5 transition-colors text-left"
                    >
                      <User className="w-4 h-4 text-slate-400 shrink-0" />
                      <span>{item.candidate_name}</span>
                      <ExternalLink className="w-3 h-3 opacity-50 shrink-0" />
                    </button>
                    {item.candidate_degree && (
                      <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium">
                        {item.candidate_degree}
                      </span>
                    )}
                    {item.candidate_school_tags.slice(0, 3).map((tag) => (
                      <SchoolTag key={tag} tag={tag} />
                    ))}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1 truncate">
                    {[item.candidate_company, item.candidate_title, item.candidate_university]
                      .filter(Boolean)
                      .join(' · ') || '档案信息待补充'}
                  </div>
                </div>

                <span
                  className={`shrink-0 inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold tabular-nums border ${
                    stagnant.level === 'critical'
                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                      : stagnant.level === 'warn'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-slate-100 text-slate-600 border-slate-200/80'
                  }`}
                >
                  {stagnant.level ? <AlertTriangle className="w-3 h-3" /> : <Clock className="w-3 h-3" />}
                  停留 {item.days_in_stage} 天
                </span>
              </div>

              {/* Demand Link Strip */}
              <div className="p-2.5 rounded-xl bg-slate-50/90 border border-slate-200/70 flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const did = item.demand_id;
                    onClose();
                    onOpenDemand(did);
                  }}
                  data-testid="drawer-demand-link"
                  className="min-w-0 flex-1 text-left group"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-800 group-hover:text-blue-600 transition-colors">
                    <Briefcase className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-500 shrink-0" />
                    <span className="truncate">
                      {item.demand_group_name ? `${item.demand_group_name} · ` : ''}
                      {item.demand_company_name}
                    </span>
                    <ExternalLink className="w-3 h-3 opacity-45 shrink-0" />
                  </div>
                  {item.demand_directions && (
                    <div className="text-[11px] text-slate-500 truncate mt-0.5 pl-5">
                      {item.demand_directions}
                    </div>
                  )}
                </button>
                <div className="flex items-center gap-1 shrink-0">
                  {item.demand_priority === '重点关注' && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-semibold">
                      <Star className="w-2.5 h-2.5 fill-amber-500 text-amber-500" />
                      重点
                    </span>
                  )}
                  {item.demand_is_confidential && (
                    <span
                      title={item.demand_confidential_note || '保密职位'}
                      className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-semibold"
                    >
                      <Lock className="w-2.5 h-2.5" />
                      保密
                    </span>
                  )}
                  {item.demand_no_ai_comment && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 text-[10px] font-semibold">
                      <FileWarning className="w-2.5 h-2.5" />
                      禁AI
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Stage Stepper */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-700">阶段步进（点击一键切换）</label>
                <span className="text-[10px] text-slate-400">
                  人才库状态：{item.candidate_status || '未知'}
                </span>
              </div>
              <div className="grid grid-cols-6 gap-1 p-1 rounded-xl bg-slate-100/90 border border-slate-200/70">
                {ACTIVE_COLUMNS.map((col, idx) => {
                  const activeIdx = ACTIVE_COLUMNS.findIndex((c) => c.stage === stage);
                  const isCurrent = stage === col.stage;
                  const isPassed = activeIdx >= 0 && idx < activeIdx;
                  return (
                    <button
                      key={col.stage}
                      type="button"
                      onClick={() => setStage(col.stage)}
                      data-testid={`drawer-stage-step-${col.stage}`}
                      className={`py-1.5 px-1 rounded-lg text-[11px] font-semibold transition-all text-center truncate ${
                        isCurrent
                          ? 'bg-slate-900 text-white shadow-xs'
                          : isPassed
                            ? 'bg-white/90 text-slate-700 border border-slate-200/70 hover:bg-white'
                            : 'text-slate-500 hover:text-slate-800 hover:bg-white/60'
                      }`}
                    >
                      {col.label}
                    </button>
                  );
                })}
              </div>
              <div className="flex items-center justify-between pt-0.5">
                <span className="text-[10px] text-slate-400">
                  {stage !== item.stage ? `即将从「${item.stage}」切换至「${stage}」` : '切换阶段将双向同步候选人状态'}
                </span>
                <button
                  type="button"
                  onClick={() => setStage(stage === '已淘汰' ? item.stage === '已淘汰' ? '待推荐' : item.stage : '已淘汰')}
                  data-testid="drawer-stage-step-已淘汰"
                  className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                    stage === '已淘汰'
                      ? 'bg-rose-600 text-white border-rose-600'
                      : 'bg-white text-slate-500 border-slate-200 hover:text-rose-600 hover:border-rose-200 hover:bg-rose-50/60'
                  }`}
                >
                  {stage === '已淘汰' ? '已选：已淘汰' : '标记为已淘汰'}
                </button>
              </div>
            </div>

            {/* Interview Time (datetime-local) */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1">
                  <CalendarClock className="w-3.5 h-3.5 text-blue-600" />
                  预约面试时间
                </label>
                {(interviewLocal || interviewLegacyNote) && (
                  <button
                    type="button"
                    onClick={() => {
                      setInterviewLocal('');
                      setInterviewLegacyNote('');
                    }}
                    className="text-[10px] text-slate-400 hover:text-slate-700"
                  >
                    清空时间
                  </button>
                )}
              </div>
              <input
                type="datetime-local"
                value={interviewLocal}
                onChange={(e) => setInterviewLocal(e.target.value)}
                data-testid="drawer-interview-input"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500 tabular-nums text-xs"
              />
              {interviewLegacyNote && (
                <div className="text-[10px] text-slate-500 bg-slate-50 px-2.5 py-1 rounded-lg border border-slate-100">
                  附带备注：{interviewLegacyNote}
                </div>
              )}
            </div>

            {/* Client Feedback */}
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-slate-700">客户反馈摘要</label>
              <textarea
                rows={3}
                value={clientFeedback}
                onChange={(e) => setClientFeedback(e.target.value)}
                placeholder="记录用人部门评价、HR 反馈、薪资审批进展或需补齐材料..."
                data-testid="drawer-feedback-input"
                className="w-full p-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 leading-relaxed"
              />
            </div>

            {/* Reject Reason (highlighted when 已淘汰) */}
            <div
              className={
                stage === '已淘汰'
                  ? 'p-3 rounded-xl bg-rose-50/80 border border-rose-300 space-y-1.5'
                  : 'space-y-1'
              }
            >
              <label
                className={`block text-[11px] ${
                  stage === '已淘汰' ? 'text-rose-800 font-semibold' : 'text-slate-700 font-semibold'
                }`}
              >
                淘汰 / 放弃原因
                {stage === '已淘汰' ? '（建议必填，便于复盘与重复推荐核查留档）' : '（可选）'}
              </label>
              <input
                type="text"
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="如：年龄超线 / 期望薪酬超预算 / 候选人拒 Offer / 方向不匹配"
                className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
              />
            </div>

            {/* Advisor Notes & Risk Notes */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700">推进备注</label>
                <textarea
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="推进策略、谈判筹码、背调进度..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700">风险提示</label>
                <textarea
                  rows={2}
                  value={riskNotes}
                  onChange={(e) => setRiskNotes(e.target.value)}
                  placeholder="竞品 Offer、搬迁顾虑、离职周期..."
                  className="w-full p-2.5 rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Quick Report Link */}
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <FileText
                  className={`w-4 h-4 shrink-0 ${item.has_report ? 'text-emerald-600' : 'text-slate-400'}`}
                />
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-800">
                    {item.has_report ? '已存档推荐报告' : '尚未生成推荐报告'}
                  </div>
                  <div className="text-[10px] text-slate-500 truncate">
                    {item.has_report
                      ? '可前往候选人抽屉预览、编辑或导出 Word/盲推版'
                      : '前往候选人抽屉可一键生成并导出推荐报告'}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  const cid = item.candidate_id;
                  onClose();
                  onOpenCandidate(cid);
                }}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 shrink-0 inline-flex items-center gap-1"
              >
                {item.has_report ? '查看报告' : '去生成'}
                <ExternalLink className="w-3 h-3 opacity-60" />
              </button>
            </div>
          </div>

          {/* Sticky Drawer Footer */}
          <div className="px-5 py-3 border-t border-slate-100 bg-white flex items-center justify-between gap-2 shrink-0">
            <button
              type="button"
              disabled={deleting || saving}
              onClick={() => void onWithdraw(item)}
              className="px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-medium hover:bg-rose-100 disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
            >
              {deleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              撤回推荐
            </button>

            <div className="flex items-center gap-2">
              {isDirty && <span className="text-[10px] text-amber-600 font-medium">有未保存修改</span>}
              <button
                type="submit"
                disabled={saving}
                data-testid="drawer-save-btn"
                className="px-4 py-1.5 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5 shadow-2xs"
              >
                {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                保存推进状态
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
