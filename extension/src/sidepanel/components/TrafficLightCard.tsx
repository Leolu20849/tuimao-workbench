import { AlertTriangle, CheckCircle2, Clock, GitMerge, ShieldAlert, UserCheck } from 'lucide-react';
import { summarizeTrafficLight } from '../../shared/state.ts';
import type { DedupCandidateMatch, RadarResponse } from '../../shared/types.ts';

interface TrafficLightCardProps {
  radar: RadarResponse;
  capturing: boolean;
  onQuickMerge: (match: DedupCandidateMatch) => void;
}

function formatDateShort(raw: string | null | undefined): string {
  if (!raw) return '暂无跟进';
  return raw.slice(0, 16).replace('T', ' ');
}

export function TrafficLightCard({ radar, capturing, onQuickMerge }: TrafficLightCardProps) {
  const summary = summarizeTrafficLight(radar);
  const allMatches = [
    ...(radar.dedup?.exactMatches ?? []).map((m) => ({ ...m, _tier: 'exact' as const })),
    ...(radar.dedup?.possibleMatches ?? []).map((m) => ({ ...m, _tier: 'possible' as const })),
  ];

  const toneStyles = {
    green: {
      wrap: 'bg-emerald-50/75 border-emerald-200',
      iconWrap: 'bg-emerald-500 text-white',
      title: 'text-emerald-900',
      sub: 'text-emerald-700',
      Icon: CheckCircle2,
    },
    yellow: {
      wrap: 'bg-amber-50/85 border-amber-200',
      iconWrap: 'bg-amber-500 text-white',
      title: 'text-amber-950',
      sub: 'text-amber-800',
      Icon: AlertTriangle,
    },
    red: {
      wrap: 'bg-rose-50/90 border-rose-300',
      iconWrap: 'bg-rose-600 text-white',
      title: 'text-rose-950',
      sub: 'text-rose-800',
      Icon: ShieldAlert,
    },
  }[summary.tone];

  const StatusIcon = toneStyles.Icon;

  return (
    <section className={`rounded-xl border p-3 space-y-2.5 ${toneStyles.wrap}`}>
      <div className="flex items-start gap-2.5">
        <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 mt-0.5 shadow-xs ${toneStyles.iconWrap}`}>
          <StatusIcon className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className={`text-[13px] font-semibold leading-tight ${toneStyles.title}`}>
            {summary.title}
          </div>
          <p className={`text-[11px] mt-0.5 leading-snug ${toneStyles.sub}`}>
            {summary.subtitle}
          </p>
        </div>
      </div>

      {/* Red alert: 180-day collision records */}
      {radar.collisions.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          {radar.collisions.map((c, idx) => (
            <div
              key={`${c.candidate_id}-${c.demand_id}-${idx}`}
              className="rounded-lg bg-white/95 border border-rose-200 px-2.5 py-2 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12px] font-semibold text-rose-900 truncate">
                  {c.group_name ? `${c.group_name} · ` : ''}
                  {c.company_name}
                </span>
                <span className="shrink-0 inline-flex items-center px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 text-[10px] font-semibold">
                  {c.stage}
                </span>
              </div>
              {c.direction && (
                <div className="text-[11px] text-slate-600 truncate">方向：{c.direction}</div>
              )}
              <div className="flex items-center gap-1 text-[10px] text-slate-400 tabular-nums">
                <Clock className="w-3 h-3" />
                <span>最近更新：{formatDateShort(c.updated_at)}</span>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Existing / possible matched candidates */}
      {allMatches.length > 0 && (
        <div className="space-y-1.5 pt-0.5">
          {allMatches.slice(0, 3).map((match) => (
            <div
              key={`${match._tier}-${match.id}`}
              className="rounded-lg bg-white/95 border border-slate-200/90 px-2.5 py-2 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex items-center gap-1.5 min-w-0">
                  <UserCheck className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="text-[12px] font-semibold text-slate-900 truncate">
                    {match.name}
                  </span>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10px] font-medium shrink-0">
                    {match.status}
                  </span>
                  <span
                    className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
                      match._tier === 'exact'
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {match._tier === 'exact' ? '精准命中' : '疑似重复'}
                  </span>
                </div>
              </div>

              <div className="text-[11px] text-slate-600 flex flex-wrap gap-x-2 gap-y-0.5">
                {match.current_company && <span>现公司：{match.current_company}</span>}
                {match.university && <span>院校：{match.university}</span>}
                {match.matchReason && (
                  <span className="text-amber-700">命中依据：{match.matchReason}</span>
                )}
              </div>

              {(match.last_activity_at || match.last_activity_summary) && (
                <div className="rounded bg-slate-50 px-2 py-1 text-[10.5px] text-slate-600 space-y-0.5">
                  <div className="text-slate-400 tabular-nums">
                    上次跟进：{formatDateShort(match.last_activity_at)}
                  </div>
                  {match.last_activity_summary && (
                    <div className="line-clamp-2 text-slate-700">{match.last_activity_summary}</div>
                  )}
                </div>
              )}

              <div className="pt-0.5">
                <button
                  type="button"
                  disabled={capturing}
                  onClick={() => onQuickMerge(match)}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-medium transition-colors cursor-pointer"
                >
                  <GitMerge className="w-3.5 h-3.5" />
                  <span>合并更新简历（保留历史跟进）</span>
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
