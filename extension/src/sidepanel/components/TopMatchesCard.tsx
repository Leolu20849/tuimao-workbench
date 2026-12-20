import {
  Ban,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Flame,
  Loader2,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import { getWorkbenchDemandUrl } from '../../shared/sites.ts';
import type { TopMatchDemand } from '../../shared/types.ts';
import { openExternalUrl } from '../runtime.ts';

interface TopMatchesCardProps {
  apiBase: string;
  matches: TopMatchDemand[];
  selectedDemandId: number | null;
  knownCandidateId: number | null;
  busyDemandId: number | null;
  capturing: boolean;
  onSelectDemand: (demandId: number | null) => void;
  onOutreachAction: (demand: TopMatchDemand) => void;
}

export function TopMatchesCard({
  apiBase,
  matches,
  selectedDemandId,
  knownCandidateId,
  busyDemandId,
  capturing,
  onSelectDemand,
  onOutreachAction,
}: TopMatchesCardProps) {
  const topThree = matches.slice(0, 3);

  return (
    <section className="animate-fade-in bg-white rounded-xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-3 space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
          <h2 className="text-[12.5px] font-semibold text-slate-900 truncate">
            Top 3 重点缺口岗位匹配
          </h2>
        </div>
        <span className="text-[10px] text-slate-400 shrink-0">点选设为目标岗</span>
      </div>

      {topThree.length === 0 ? (
        <div className="rounded-lg bg-slate-50 border border-dashed border-slate-200 px-3 py-4 text-center text-[11px] text-slate-500">
          暂无高匹配需求，可完善学历/院校/公司后点击「重新匹配」
        </div>
      ) : (
        <div className="space-y-2">
          {topThree.map((match) => {
            const isSelected = selectedDemandId === match.demand_id;
            const isPriority = match.priority === '重点关注';
            const isBusy = busyDemandId === match.demand_id;
            const demandUrl = getWorkbenchDemandUrl(apiBase, match.demand_id);
            const scoreColor =
              match.score >= 80
                ? 'bg-emerald-50 text-emerald-700 border-emerald-200/90'
                : match.score >= 60
                ? 'bg-blue-50 text-blue-700 border-blue-200/90'
                : 'bg-slate-100 text-slate-600 border-slate-200/90';

            return (
              <div
                key={match.demand_id}
                onClick={() => onSelectDemand(isSelected ? null : match.demand_id)}
                className={`rounded-lg border p-2.5 space-y-2 transition-all cursor-pointer ${
                  isSelected
                    ? 'border-blue-500 bg-blue-50/35 ring-1 ring-blue-500/25'
                    : 'border-slate-200/85 bg-white hover:border-slate-300 hover:bg-slate-50/40'
                }`}
              >
                {/* Title & Score */}
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openExternalUrl(demandUrl);
                        }}
                        className="group inline-flex items-center gap-1 text-[12px] font-semibold text-slate-900 hover:text-blue-700 leading-tight text-left cursor-pointer max-w-full"
                        title={`在工作台打开岗位详情（${demandUrl}）`}
                      >
                        <span className="group-hover:underline truncate">
                          {match.group_name ? `${match.group_name} · ` : ''}
                          {match.company_name}
                        </span>
                        <ExternalLink className="w-3 h-3 shrink-0 text-slate-400 group-hover:text-blue-600 transition-colors" />
                      </button>
                      {isPriority && (
                        <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200/80 text-[10px] font-semibold">
                          <Flame className="w-2.5 h-2.5" />
                          重点关注
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-slate-600 mt-0.5 truncate">
                      {match.direction || '综合岗位方向'}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <span
                      className={`inline-flex items-center px-1.5 py-0.5 rounded-md border text-[11px] font-bold tabular-nums ${scoreColor}`}
                    >
                      {Math.round(match.score)}分
                    </span>
                    {isSelected && (
                      <span className="w-4 h-4 rounded-full bg-blue-600 text-white flex items-center justify-center">
                        <Check className="w-2.5 h-2.5" />
                      </span>
                    )}
                  </div>
                </div>

                {/* Redlines & Hard checks */}
                <div className="flex items-center flex-wrap gap-1">
                  {match.hardPass ? (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[10px] font-medium">
                      <CheckCircle2 className="w-3 h-3" />
                      硬性条件通过
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px] font-medium">
                      <XCircle className="w-3 h-3" />
                      硬性条件预警
                    </span>
                  )}

                  {match.is_confidential && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 border border-amber-300/80 text-[10px] font-semibold">
                      <ShieldAlert className="w-3 h-3" />
                      保密脱敏
                    </span>
                  )}

                  {match.no_ai_comment && (
                    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-100 text-purple-900 border border-purple-300/80 text-[10px] font-semibold">
                      <Ban className="w-3 h-3" />
                      评述禁AI
                    </span>
                  )}

                  {match.alreadyRecommendedStage && (
                    <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-sky-100 text-sky-800 text-[10px] font-medium">
                      已推·{match.alreadyRecommendedStage}
                    </span>
                  )}
                </div>

                {/* Hard fails list */}
                {!match.hardPass && match.hardFails.length > 0 && (
                  <div className="text-[10.5px] text-rose-700 bg-rose-50/75 rounded px-2 py-1 space-y-0.5">
                    {match.hardFails.slice(0, 3).map((fail, i) => (
                      <div key={i}>• {fail}</div>
                    ))}
                  </div>
                )}

                {/* Match reasons */}
                {match.reasons.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {match.reasons.slice(0, 4).map((reason, i) => (
                      <span
                        key={i}
                        className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100/90 text-slate-600 text-[10px]"
                      >
                        {reason}
                      </span>
                    ))}
                  </div>
                )}

                {/* Action button */}
                <div className="pt-0.5">
                  <button
                    type="button"
                    disabled={isBusy || capturing}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOutreachAction(match);
                    }}
                    className={`w-full inline-flex items-center justify-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      knownCandidateId !== null
                        ? 'bg-blue-600 hover:bg-blue-700 text-white'
                        : 'bg-slate-900 hover:bg-slate-800 text-white'
                    }`}
                  >
                    {isBusy ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>
                      {isBusy
                        ? '正在生成脱敏触达话术...'
                        : knownCandidateId !== null
                        ? '生成并复制触达话术'
                        : '入库并复制触达话术'}
                    </span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
