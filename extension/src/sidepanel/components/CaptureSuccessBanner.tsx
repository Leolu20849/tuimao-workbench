import { CheckCircle2, ExternalLink, X } from 'lucide-react';
import { getWorkbenchCandidateUrl } from '../../shared/sites.ts';
import { openExternalUrl } from '../runtime.ts';

export interface CaptureSuccessInfo {
  candidateId: number;
  candidateName: string;
  action: 'created' | 'merged';
  checkinUpdated: boolean;
}

interface CaptureSuccessBannerProps {
  apiBase: string;
  info: CaptureSuccessInfo;
  onClose: () => void;
}

export function CaptureSuccessBanner({ apiBase, info, onClose }: CaptureSuccessBannerProps) {
  const candidateUrl = getWorkbenchCandidateUrl(apiBase, info.candidateId);
  const title = info.action === 'merged' ? '已合并更新至人才库' : '已成功建档入库';

  return (
    <section className="animate-fade-in rounded-xl bg-emerald-50/95 border border-emerald-200/90 border-l-[3px] border-l-emerald-500 p-3 shadow-[0_1px_2px_rgba(16,185,129,0.08)] space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-start gap-2 min-w-0">
          <div className="w-6 h-6 rounded-md bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5">
            <CheckCircle2 className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[12.5px] font-semibold text-emerald-950 leading-tight">
                {title}
              </span>
              {info.checkinUpdated && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 text-[10px] font-semibold tabular-nums">
                  今日寻访记录 +1
                </span>
              )}
            </div>
            <div className="text-[11px] text-emerald-800/90 mt-0.5 truncate tabular-nums">
              {info.candidateName ? `${info.candidateName} · ` : ''}档案 #{info.candidateId}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-emerald-600/80 hover:text-emerald-900 hover:bg-emerald-100 transition-colors cursor-pointer"
          aria-label="关闭入库成功提示"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <button
        type="button"
        onClick={() => openExternalUrl(candidateUrl)}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11.5px] font-medium py-1.5 px-2.5 shadow-xs transition-colors cursor-pointer"
        title={candidateUrl}
      >
        <span>在工作台打开该候选人</span>
        <ExternalLink className="w-3.5 h-3.5" />
      </button>
    </section>
  );
}
