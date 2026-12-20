import React, { useEffect, useMemo, useState } from 'react';
import { CalendarClock, Loader2, Plus } from 'lucide-react';
import type { Candidate, Demand } from '../../types';
import { Modal, formatPriorityLabel } from '../ui';
import { SearchableSelect, type SearchableOption } from '../SearchableSelect';
import { ACTIVE_COLUMNS, fromDatetimeLocalValue } from './pipelineUtils';

export function NewPipelineModal({
  open,
  candidates,
  demands,
  loadingRefs,
  submitting,
  onClose,
  onSubmit,
}: {
  open: boolean;
  candidates: Candidate[];
  demands: Demand[];
  loadingRefs: boolean;
  submitting: boolean;
  onClose: () => void;
  onSubmit: (payload: {
    candidate_id: number;
    demand_id: number;
    stage: string;
    interview_at: string;
    notes: string;
  }) => Promise<void>;
}) {
  const [candidateId, setCandidateId] = useState<number | string | ''>('');
  const [demandId, setDemandId] = useState<number | string | ''>('');
  const [stage, setStage] = useState<string>('待推荐');
  const [interviewLocal, setInterviewLocal] = useState('');
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (!open) return;
    setCandidateId('');
    setDemandId('');
    setStage('待推荐');
    setInterviewLocal('');
    setNotes('');
  }, [open]);

  const candidateOptions: SearchableOption[] = useMemo(
    () =>
      candidates.map((c) => ({
        value: c.id,
        label: c.name,
        badge: c.status,
        sublabel: [c.highest_degree, c.university, c.current_company, c.current_title]
          .filter(Boolean)
          .join(' · '),
        tags: c.school_tags?.slice(0, 3),
        keywords: `${c.name} ${c.university} ${c.current_company} ${c.current_title} ${c.status}`,
      })),
    [candidates]
  );

  const demandOptions: SearchableOption[] = useMemo(
    () =>
      demands
        .filter((d) => d.priority !== '已停止')
        .map((d) => ({
          value: d.id,
          label: d.company_name,
          badge: formatPriorityLabel(d.priority),
          sublabel: [d.group_name, d.directions, d.location].filter(Boolean).join(' · '),
          tags: d.is_confidential ? ['保密'] : undefined,
          keywords: `${d.group_name} ${d.company_name} ${d.directions} ${d.location} ${d.priority}`,
        })),
    [demands]
  );

  const canSubmit = Number(candidateId) > 0 && Number(demandId) > 0 && !submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSubmit) return;
    await onSubmit({
      candidate_id: Number(candidateId),
      demand_id: Number(demandId),
      stage,
      interview_at: fromDatetimeLocalValue(interviewLocal),
      notes: notes.trim(),
    });
  };

  return (
    <Modal
      open={open}
      onClose={() => !submitting && onClose()}
      title="新建推进流程"
      subtitle="选择候选人与目标职位，一键创建正式推进卡片（内置 180 天重复推荐校验）"
      maxWidth="max-w-lg"
    >
      <form onSubmit={handleSubmit} className="space-y-4 text-xs">
        {loadingRefs ? (
          <div className="py-8 flex items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-4 h-4 animate-spin" />
            正在加载候选人与职位列表...
          </div>
        ) : (
          <>
            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-slate-700">
                1. 选择候选人 <span className="text-rose-500">*</span>
              </label>
              <SearchableSelect
                options={candidateOptions}
                value={candidateId}
                onChange={setCandidateId}
                placeholder="输入姓名、院校、现公司搜索候选人..."
                emptyText="人才库暂无匹配候选人"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-slate-700">
                2. 选择目标职位 <span className="text-rose-500">*</span>
              </label>
              <SearchableSelect
                options={demandOptions}
                value={demandId}
                onChange={setDemandId}
                placeholder="输入集团、公司名、岗位方向搜索职位..."
                emptyText="暂无在招职位"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-semibold text-slate-700">3. 初始推进阶段</label>
              <div className="grid grid-cols-3 sm:grid-cols-6 gap-1.5">
                {ACTIVE_COLUMNS.map((col) => (
                  <button
                    key={col.stage}
                    type="button"
                    onClick={() => setStage(col.stage)}
                    className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold border transition-all ${
                      stage === col.stage
                        ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                        : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-white hover:text-slate-900'
                    }`}
                  >
                    {col.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-slate-700 inline-flex items-center gap-1">
                  <CalendarClock className="w-3.5 h-3.5 text-blue-600" />
                  预约面试时间（可选）
                </label>
                <input
                  type="datetime-local"
                  value={interviewLocal}
                  onChange={(e) => setInterviewLocal(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500 tabular-nums"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-slate-700">推进备注（可选）</label>
                <input
                  type="text"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="如：已约 HR 周三初面"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={submitting}
                onClick={onClose}
                className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-medium hover:bg-slate-50"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={!canSubmit}
                data-testid="new-pipeline-submit-btn"
                className="px-4 py-2 rounded-xl bg-slate-900 text-white font-medium hover:bg-slate-800 disabled:opacity-45 inline-flex items-center gap-1.5"
              >
                {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                创建推进卡
              </button>
            </div>
          </>
        )}
      </form>
    </Modal>
  );
}
