import { useState } from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  Radar,
  Send,
  Sparkles,
  Zap,
} from 'lucide-react';
import { getChannelCheckinLabel, getWorkbenchCandidateUrl } from '../../shared/sites.ts';
import type { ExtractedCandidate, TopMatchDemand } from '../../shared/types.ts';
import { isMacPlatform, openExternalUrl } from '../runtime.ts';

interface ProfileFormCardProps {
  apiBase: string;
  candidate: ExtractedCandidate;
  autoCheckin: boolean;
  capturing: boolean;
  scanningRadar: boolean;
  selectedDemand: TopMatchDemand | null;
  capturedId: number | null;
  capturedAction: 'created' | 'merged' | 'appended' | null;
  enrichStatus: '' | 'queued' | 'running' | 'done' | 'failed';
  enrichError: string;
  screenshotCount: number;
  onChangeCandidate: (patch: Partial<ExtractedCandidate>) => void;
  onChangeAutoCheckin: (checked: boolean) => void;
  onRefreshRadar: () => void;
  onOneClickCapture: () => void;
  onAppendScreenshot: () => void;
}

export function ProfileFormCard({
  apiBase,
  candidate,
  autoCheckin,
  capturing,
  scanningRadar,
  selectedDemand,
  capturedId,
  capturedAction,
  enrichStatus,
  enrichError,
  screenshotCount,
  onChangeCandidate,
  onChangeAutoCheckin,
  onRefreshRadar,
  onOneClickCapture,
  onAppendScreenshot,
}: ProfileFormCardProps) {
  const [showQuickEdit, setShowQuickEdit] = useState(false);
  const shortcutCaptureLabel = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  const inputClass =
    'w-full rounded-md border border-slate-200/90 bg-slate-50/60 focus:bg-white px-2 py-1 text-[12px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-colors';

  const summaryChips = [
    candidate.degree,
    candidate.university,
    candidate.current_company,
    candidate.work_years !== null ? `${candidate.work_years}年经验` : '',
    candidate.overseas_years !== null && candidate.overseas_years > 0 ? `海外${candidate.overseas_years}年` : '',
    candidate.location,
  ].filter(Boolean);

  const isVisualPage =
    Boolean(candidate.hasLargeCanvas) ||
    candidate.readability === 'visual_only' ||
    candidate.readability === 'obfuscated' ||
    candidate.readability === 'sparse';

  const isEnriching = enrichStatus === 'queued' || enrichStatus === 'running';

  return (
    <section className="animate-fade-in bg-white rounded-xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-3 space-y-2.5">
      {/* Compact Detected Profile Summary */}
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex items-center gap-1.5 flex-wrap">
            <h2 className="text-[13.5px] font-semibold text-slate-900 truncate">
              {candidate.name || '待识别候选人'}
            </h2>
            {candidate.selectionUsed && (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[10px] font-medium tabular-nums">
                划选 {candidate.raw_text.length}字
              </span>
            )}
            <span
              className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-medium border ${
                isVisualPage
                  ? 'bg-amber-50 text-amber-800 border-amber-200/80'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200/80'
              }`}
            >
              {isVisualPage ? '自动截屏 + 本机OCR' : '正文/PDF直读'}
            </span>
          </div>

          {summaryChips.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {summaryChips.slice(0, 5).map((chip, idx) => (
                <span
                  key={idx}
                  className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[10.5px] truncate max-w-[180px]"
                >
                  {chip}
                </span>
              ))}
            </div>
          ) : (
            <p className="text-[11px] text-slate-500 leading-snug">
              {candidate.readabilityHint || '点击下方按钮 0.3 秒立即入库，完整履历将在后台自动补全'}
            </p>
          )}
        </div>

        <button
          type="button"
          onClick={onRefreshRadar}
          disabled={scanningRadar}
          className="inline-flex items-center gap-1 px-1.5 py-1 rounded-md text-[11px] font-medium text-slate-500 hover:text-blue-700 hover:bg-blue-50/70 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
          title="重新查重并刷新匹配"
        >
          <Radar className={`w-3.5 h-3.5 ${scanningRadar ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Saved / Enriching Status Banner (non-blocking) */}
      {capturedId !== null && (
        <div
          className={`rounded-lg border px-2.5 py-2 space-y-1.5 ${
            enrichStatus === 'failed'
              ? 'bg-rose-50/80 border-rose-200 text-rose-900'
              : 'bg-emerald-50/85 border-emerald-200/90 text-emerald-950'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 min-w-0">
              {isEnriching ? (
                <Loader2 className="w-3.5 h-3.5 text-emerald-600 animate-spin shrink-0" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              )}
              <span className="text-[11.5px] font-semibold truncate">
                {capturedAction === 'merged'
                  ? '已合并更新至正式人才库'
                  : capturedAction === 'appended'
                  ? `已补拍第 ${screenshotCount} 屏并重跑补全`
                  : '已立即入库（正式人才库）'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => openExternalUrl(getWorkbenchCandidateUrl(apiBase, capturedId))}
              className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-emerald-700 hover:text-emerald-900 hover:underline shrink-0 cursor-pointer"
            >
              <span>打开精修</span>
              <ExternalLink className="w-3 h-3" />
            </button>
          </div>
          <p className="text-[10.5px] opacity-85 leading-snug">
            {isEnriching
              ? '服务端正在后台自动补全教育/工作/项目经历，现在就可以关页或看下一个人。'
              : enrichStatus === 'failed'
              ? `后台补全失败：${enrichError || '可在工作台打开档案查看原件'}`
              : enrichError
              ? enrichError
              : '完整履历与院校标签已补全就绪。'}
          </p>
          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              disabled={capturing}
              onClick={onAppendScreenshot}
              className="flex-1 inline-flex items-center justify-center gap-1 rounded-md border border-emerald-300/80 bg-white hover:bg-emerald-50 text-emerald-800 text-[11px] font-medium py-1 px-2 transition-colors cursor-pointer disabled:opacity-50"
              title="如果这是长 Canvas 简历，下滑页面后点此补拍并自动合并到同一档案"
            >
              <Camera className="w-3 h-3" />
              <span>{capturing ? '截屏补拍中…' : '+ 补拍当前屏（长简历下滑用）'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Primary 1-Click Action */}
      <button
        type="button"
        disabled={capturing}
        onClick={onOneClickCapture}
        className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 active:scale-[0.995] disabled:opacity-60 text-white text-[12.5px] font-semibold py-2.5 px-3 shadow-[0_1px_2px_rgba(15,23,42,0.18)] transition-all cursor-pointer"
        title={`0.3 秒立即入库，完整履历后台自动补全（快捷键 ${shortcutCaptureLabel} / 全局 Alt+S）`}
      >
        {capturing ? (
          <>
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
            <span>正在极速入库…</span>
          </>
        ) : (
          <>
            {selectedDemand ? <Send className="w-3.5 h-3.5" /> : <Zap className="w-3.5 h-3.5 text-amber-300" />}
            <span>
              {capturedId !== null
                ? '重新同步并后台补全'
                : selectedDemand
                ? '一键入库并复制脱敏话术'
                : '一键入库（后台自动补全）'}
            </span>
            <kbd className="ml-1 hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-medium text-slate-200 tracking-tight">
              {shortcutCaptureLabel}
            </kbd>
          </>
        )}
      </button>

      {/* Auto check-in & collapsible 5-field quick edit */}
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <label className="flex items-center gap-1.5 text-slate-600 cursor-pointer select-none min-w-0">
          <input
            type="checkbox"
            checked={autoCheckin}
            onChange={(e) => onChangeAutoCheckin(e.target.checked)}
            className="rounded border-slate-300 text-blue-600 focus:ring-blue-500/20"
          />
          <span className="truncate">{getChannelCheckinLabel(candidate.channel)}</span>
        </label>

        <button
          type="button"
          onClick={() => setShowQuickEdit((prev) => !prev)}
          className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-500 hover:text-slate-900 shrink-0 cursor-pointer"
        >
          <Sparkles className="w-3 h-3 text-slate-400" />
          <span>{showQuickEdit ? '收起微调' : '补手机/备注'}</span>
          {showQuickEdit ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
        </button>
      </div>

      {showQuickEdit && (
        <div className="animate-fade-in pt-2 border-t border-slate-100 space-y-1.5">
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">姓名</label>
              <input
                type="text"
                value={candidate.name}
                onChange={(e) => onChangeCandidate({ name: e.target.value })}
                placeholder="自动识别或手填"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">毕业院校</label>
              <input
                type="text"
                value={candidate.university}
                onChange={(e) => onChangeCandidate({ university: e.target.value })}
                placeholder="如：清华大学"
                className={inputClass}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">手机号</label>
              <input
                type="text"
                value={candidate.phone}
                onChange={(e) => onChangeCandidate({ phone: e.target.value })}
                placeholder="补充后查重更准"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">微信号</label>
              <input
                type="text"
                value={candidate.wechat}
                onChange={(e) => onChangeCandidate({ wechat: e.target.value })}
                placeholder="可选"
                className={inputClass}
              />
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">一句话备注</label>
            <input
              type="text"
              value={candidate.summary}
              onChange={(e) => onChangeCandidate({ summary: e.target.value })}
              placeholder="如：主动看机会，可联系约电面"
              className={inputClass}
            />
          </div>
        </div>
      )}
    </section>
  );
}
