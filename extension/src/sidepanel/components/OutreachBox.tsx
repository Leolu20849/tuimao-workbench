import { Ban, Check, Copy, MessageSquareText, RotateCcw, ShieldAlert, X } from 'lucide-react';
import { useEffect, useState } from 'react';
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
  const [draft, setDraft] = useState(outreach.script);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setDraft(outreach.script);
    setCopied(false);
  }, [outreach.script]);

  const isEdited = draft !== outreach.script;

  const handleCopy = async () => {
    const ok = await copyToClipboard(draft);
    if (ok) {
      setCopied(true);
      onCopied();
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <section className="animate-fade-in bg-white rounded-xl border border-blue-200/90 border-l-[3px] border-l-blue-600 shadow-[0_1px_2px_rgba(37,99,235,0.06)] p-3 space-y-2">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            <MessageSquareText className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            <h3 className="text-[12px] font-semibold text-slate-900 truncate">
              触达话术已就绪（支持微调）
            </h3>
          </div>
          <div className="text-[10.5px] text-slate-500 truncate mt-0.5">{outreach.demandLabel}</div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-0.5 rounded text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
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

      <div className="space-y-1">
        <textarea
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            if (copied) setCopied(false);
          }}
          rows={5}
          placeholder="可微调称呼、开场白或语气后再复制发送..."
          className="w-full rounded-lg bg-slate-50 focus:bg-white border border-slate-200/90 focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 p-2.5 text-[11.5px] text-slate-800 leading-relaxed resize-y min-h-[96px] max-h-56 focus:outline-none transition-colors"
        />
        <div className="flex items-center justify-between text-[10px] text-slate-400 px-0.5">
          <span className="tabular-nums">共 {draft.trim().length} 字</span>
          {isEdited ? (
            <button
              type="button"
              onClick={() => setDraft(outreach.script)}
              className="inline-flex items-center gap-0.5 text-slate-500 hover:text-slate-800 font-medium cursor-pointer"
            >
              <RotateCcw className="w-2.5 h-2.5" />
              <span>恢复原稿</span>
            </button>
          ) : (
            <span>可直接修改称呼与语气</span>
          )}
        </div>
      </div>

      <button
        type="button"
        onClick={handleCopy}
        disabled={!draft.trim()}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11.5px] font-medium py-1.5 transition-colors cursor-pointer"
      >
        {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
        <span>{copied ? '已复制到剪贴板' : isEdited ? '复制微调后话术' : '复制话术'}</span>
      </button>
    </section>
  );
}
