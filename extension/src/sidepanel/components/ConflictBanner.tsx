import { AlertTriangle, GitMerge, Loader2, UserPlus, X } from 'lucide-react';
import type { ConflictState } from '../../shared/state.ts';

interface ConflictBannerProps {
  conflict: ConflictState;
  submitting: boolean;
  onSelectMergeTarget: (id: number) => void;
  onConfirmMerge: () => void;
  onConfirmCreateNew: () => void;
  onCancel: () => void;
}

export function ConflictBanner({
  conflict,
  submitting,
  onSelectMergeTarget,
  onConfirmMerge,
  onConfirmCreateNew,
  onCancel,
}: ConflictBannerProps) {
  const candidates = [...conflict.exactMatches, ...conflict.possibleMatches];

  return (
    <section className="animate-fade-in rounded-xl bg-amber-50 border border-amber-300 border-l-[3px] border-l-amber-500 p-3 space-y-2.5 shadow-[0_2px_6px_rgba(245,158,11,0.12)]">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <h3 className="text-[12.5px] font-semibold text-amber-950">
              检测到重复候选人，请选择入库方式
            </h3>
            <p className="text-[11px] text-amber-800 mt-0.5">
              合并更新会保留原有跟进记录与推荐状态，仅补充新采集到的信息。
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onCancel}
          disabled={submitting}
          className="p-0.5 rounded text-amber-700 hover:bg-amber-100 cursor-pointer"
          aria-label="取消"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {candidates.length > 0 && (
        <div className="space-y-1.5">
          {candidates.map((item) => {
            const selected = conflict.selectedMergeId === item.id;
            return (
              <label
                key={item.id}
                className={`flex items-start gap-2 rounded-lg border px-2.5 py-2 cursor-pointer transition-colors ${
                  selected
                    ? 'bg-white border-amber-500 ring-1 ring-amber-400/50'
                    : 'bg-white/75 border-amber-200 hover:bg-white'
                }`}
              >
                <input
                  type="radio"
                  name="mergeTarget"
                  checked={selected}
                  onChange={() => onSelectMergeTarget(item.id)}
                  className="mt-0.5 accent-amber-600"
                />
                <div className="min-w-0 flex-1 text-[11px]">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-900">{item.name}</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[10px]">
                      {item.status}
                    </span>
                  </div>
                  <div className="text-slate-600 mt-0.5 truncate">
                    {[item.current_company, item.university, item.matchReason]
                      .filter(Boolean)
                      .join(' · ') || `档案 ID #${item.id}`}
                  </div>
                </div>
              </label>
            );
          })}
        </div>
      )}

      <div className="flex flex-col gap-1.5 pt-0.5">
        <button
          type="button"
          disabled={submitting || conflict.selectedMergeId === null}
          onClick={onConfirmMerge}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[12px] font-medium py-1.5 transition-colors cursor-pointer"
        >
          {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitMerge className="w-3.5 h-3.5" />}
          <span>合并更新（保留历史跟进）</span>
        </button>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            disabled={submitting}
            onClick={onConfirmCreateNew}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 text-[11.5px] font-medium py-1.5 transition-colors cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>仍新建档案</span>
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="inline-flex items-center justify-center gap-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-500 text-[11.5px] font-medium py-1.5 transition-colors cursor-pointer"
          >
            <span>取消</span>
          </button>
        </div>
      </div>
    </section>
  );
}
