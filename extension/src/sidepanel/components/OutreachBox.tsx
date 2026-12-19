import { Ban, Check, Copy, MessageSquareText, ShieldAlert, X } from 'lucide-react';
import { useState } from 'react';
import { copyToClipboard } from '../runtime.ts';

export interface OutreachBannerData {
  demandLabel: string;
  script: string;
  is_confidential: boolean;
  no_ai_comment: boolean;
}

interface OutreachBoxProps {
  outreach: OutreachBannerData;
  onClose: () => void;
  onCopied: () => void;
}

export function OutreachBox({ outreach, onClose, onCopied }: OutreachBoxProps) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    const ok = await copyToClipboard(outreach.script);
    if (ok) {
      setCopied(true);
      onCopied();
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <section className="bg-white rounded-xl border border-blue-200 shadow-xs p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <MessageSquareText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <h3 className="text-[12px] font-semibold text-slate-900 truncate">
              破冰话术已就绪
            </h3>
          </div>
          <div className="text-[10.5px] text-slate-500 truncate mt-0.5">{outreach.demandLabel}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
          aria-label="关闭话术面板"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {(outreach.is_confidential || outreach.no_ai_comment) && (
        <div className="flex flex-wrap gap-1">
          {outreach.is_confidential && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-amber-100 text-amber-900 text-[10px] font-semibold">
              <ShieldAlert className="w-3 h-3" />
              已自动触发保密脱敏，发送前请复核
            </span>
          )}
          {outreach.no_ai_comment && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-purple-100 text-purple-900 text-[10px] font-semibold">
              <Ban className="w-3 h-3" />
              该客户禁止 AI 评述
            </span>
          )}
        </div>
      )}

      <div className="rounded-lg bg-slate-50 border border-slate-200/80 p-2.5 text-[11.5px] text-slate-800 whitespace-pre-wrap leading-relaxed max-h-48 overflow-y-auto select-text">
        {outreach.script}
      </div>

      <button
        type="button"
        onClick={handleCopy}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-[11.5px] font-medium py-1.5 transition-colors cursor-pointer"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        <span>{copied ? '已复制到剪贴板' : '再次复制话术'}</span>
      </button>
    </section>
  );
}
