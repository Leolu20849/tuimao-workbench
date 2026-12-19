import { useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  FileText,
  Loader2,
  Radar,
  Send,
  Sparkles,
  Table2,
  TriangleAlert,
} from 'lucide-react';
import { getChannelCheckinLabel } from '../../shared/sites.ts';
import { parseOptionalNumber } from '../../shared/state.ts';
import type { CaptureMode, ExtractedCandidate, TopMatchDemand } from '../../shared/types.ts';

interface ProfileFormCardProps {
  candidate: ExtractedCandidate;
  mode: CaptureMode;
  autoCheckin: boolean;
  capturing: boolean;
  scanningRadar: boolean;
  selectedDemand: TopMatchDemand | null;
  lastScreenshotUrl: string | null;
  onChangeCandidate: (patch: Partial<ExtractedCandidate>) => void;
  onChangeMode: (mode: CaptureMode) => void;
  onChangeAutoCheckin: (checked: boolean) => void;
  onRefreshRadar: () => void;
  onCapture: () => void;
}

const DEGREE_OPTIONS = ['', '博士后', '博士', '硕士', '本科', '大专'];

export function ProfileFormCard({
  candidate,
  mode,
  autoCheckin,
  capturing,
  scanningRadar,
  selectedDemand,
  lastScreenshotUrl,
  onChangeCandidate,
  onChangeMode,
  onChangeAutoCheckin,
  onRefreshRadar,
  onCapture,
}: ProfileFormCardProps) {
  const hasContactInfo = Boolean(candidate.phone || candidate.wechat || candidate.email);
  const [showContact, setShowContact] = useState(hasContactInfo);

  const modes: Array<{ id: CaptureMode; label: string; hint: string; icon: typeof Table2 }> = [
    { id: 'structured', label: '结构化速录', hint: '最快·零消耗', icon: Table2 },
    { id: 'text', label: '全文AI解析', hint: '深度提取', icon: FileText },
    { id: 'screenshot', label: '截屏视觉', hint: '防反爬/Canvas', icon: Camera },
  ];

  const primaryCtaLabel = (() => {
    if (capturing) {
      if (mode === 'screenshot') return '正在截屏并视觉解析入库...';
      if (mode === 'text') return '正在 AI 全文解析入库...';
      return '正在入库...';
    }
    if (selectedDemand) {
      return mode === 'screenshot'
        ? '截屏入库并复制破冰话术'
        : mode === 'text'
        ? 'AI入库并复制破冰话术'
        : '入库并复制破冰话术';
    }
    if (mode === 'screenshot') return '一键截屏视觉解析入库';
    if (mode === 'text') return '一键全文 AI 解析入库';
    return '一键结构化入库';
  })();

  const inputClass =
    'w-full rounded-md border border-slate-200 bg-slate-50/50 focus:bg-white px-2 py-1 text-[12px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-colors';

  return (
    <section className="bg-white rounded-xl border border-slate-200/90 shadow-xs p-3 space-y-2.5">
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <h2 className="text-[12.5px] font-semibold text-slate-900">候选人信息预览</h2>
          {candidate.selectionUsed && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-medium">
              划选 {candidate.raw_text.length} 字
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onRefreshRadar}
          disabled={scanningRadar}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-700 disabled:opacity-50 cursor-pointer"
          title="用当前微调后的字段重新查重并匹配岗位"
        >
          <Radar className={`w-3 h-3 ${scanningRadar ? 'animate-spin' : ''}`} />
          <span>重算雷达</span>
        </button>
      </div>

      {/* Font obfuscation hint */}
      {candidate.fontObfuscationDetected && mode !== 'screenshot' && (
        <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 border border-amber-200 px-2.5 py-1.5 text-[11px] text-amber-800">
          <div className="flex items-center gap-1.5 min-w-0">
            <TriangleAlert className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            <span className="truncate">检测到字体反爬混淆，建议改用截屏视觉模式</span>
          </div>
          <button
            type="button"
            onClick={() => onChangeMode('screenshot')}
            className="shrink-0 text-[11px] font-semibold text-amber-900 underline cursor-pointer"
          >
            切换
          </button>
        </div>
      )}

      {/* Editable fields grid */}
      <div className="space-y-2">
        <div className="grid grid-cols-5 gap-1.5">
          <div className="col-span-3">
            <label className="block text-[10px] text-slate-500 mb-0.5">姓名 / 称呼</label>
            <input
              type="text"
              value={candidate.name}
              onChange={(e) => onChangeCandidate({ name: e.target.value })}
              placeholder="如：张先生 / 陈博士"
              className={inputClass}
            />
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-slate-500 mb-0.5">最高学历</label>
            <select
              value={candidate.degree}
              onChange={(e) => onChangeCandidate({ degree: e.target.value })}
              className={inputClass}
            >
              {DEGREE_OPTIONS.map((opt) => (
                <option key={opt || 'empty'} value={opt}>
                  {opt || '待确认'}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="grid grid-cols-5 gap-1.5">
          <div className="col-span-3">
            <label className="block text-[10px] text-slate-500 mb-0.5">毕业院校</label>
            <input
              type="text"
              value={candidate.university}
              onChange={(e) => onChangeCandidate({ university: e.target.value })}
              placeholder="如：清华大学 / MIT"
              className={inputClass}
            />
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-slate-500 mb-0.5">所在城市</label>
            <input
              type="text"
              value={candidate.location}
              onChange={(e) => onChangeCandidate({ location: e.target.value })}
              placeholder="北京 / 上海"
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">现公司 / 单位</label>
            <input
              type="text"
              value={candidate.current_company}
              onChange={(e) => onChangeCandidate({ current_company: e.target.value })}
              placeholder="公司或科研院所"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">当前职位 / 头衔</label>
            <input
              type="text"
              value={candidate.current_title}
              onChange={(e) => onChangeCandidate({ current_title: e.target.value })}
              placeholder="专家 / 教授 / 研究员"
              className={inputClass}
            />
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">工作年限</label>
            <input
              type="number"
              min={0}
              max={50}
              step="0.5"
              value={candidate.work_years ?? ''}
              onChange={(e) => onChangeCandidate({ work_years: parseOptionalNumber(e.target.value) })}
              placeholder="年"
              className={`${inputClass} tabular-nums`}
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">海外年限</label>
            <input
              type="number"
              min={0}
              max={45}
              step="0.5"
              value={candidate.overseas_years ?? ''}
              onChange={(e) => onChangeCandidate({ overseas_years: parseOptionalNumber(e.target.value) })}
              placeholder="年"
              className={`${inputClass} tabular-nums`}
            />
          </div>
          <div>
            <label className="block text-[10px] text-slate-500 mb-0.5">年龄</label>
            <input
              type="number"
              min={18}
              max={70}
              value={candidate.age ?? ''}
              onChange={(e) => onChangeCandidate({ age: parseOptionalNumber(e.target.value) })}
              placeholder="岁"
              className={`${inputClass} tabular-nums`}
            />
          </div>
        </div>

        <div className="flex items-end gap-1.5">
          <div className="flex-1">
            <label className="block text-[10px] text-slate-500 mb-0.5">期望薪资</label>
            <input
              type="text"
              value={candidate.expected_salary}
              onChange={(e) => onChangeCandidate({ expected_salary: e.target.value })}
              placeholder="如：50-70K / 年薪80万"
              className={inputClass}
            />
          </div>
          <button
            type="button"
            onClick={() => setShowContact((prev) => !prev)}
            className="inline-flex items-center gap-0.5 px-2 py-1.5 rounded-md border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 shrink-0 cursor-pointer"
          >
            <span>联系方式</span>
            {showContact ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

        {showContact && (
          <div className="grid grid-cols-3 gap-1.5 pt-0.5">
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">手机号</label>
              <input
                type="text"
                value={candidate.phone}
                onChange={(e) => onChangeCandidate({ phone: e.target.value })}
                placeholder="手机"
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">微信号</label>
              <input
                type="text"
                value={candidate.wechat}
                onChange={(e) => onChangeCandidate({ wechat: e.target.value })}
                placeholder="微信号"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-[10px] text-slate-500 mb-0.5">邮箱</label>
              <input
                type="text"
                value={candidate.email}
                onChange={(e) => onChangeCandidate({ email: e.target.value })}
                placeholder="Email"
                className={inputClass}
              />
            </div>
          </div>
        )}
      </div>

      {/* 3-layer Capture Mode Selector */}
      <div className="pt-1 border-t border-slate-100 space-y-2">
        <div className="grid grid-cols-3 gap-1.5">
          {modes.map((m) => {
            const Icon = m.icon;
            const active = mode === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => onChangeMode(m.id)}
                className={`flex flex-col items-center justify-center rounded-lg border px-1.5 py-1.5 text-center transition-all cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                    : 'bg-slate-50/70 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div className="flex items-center gap-1 text-[11px] font-semibold leading-tight">
                  <Icon className="w-3 h-3 shrink-0" />
                  <span>{m.label}</span>
                </div>
                <span className={`text-[9.5px] mt-0.5 ${active ? 'text-slate-300' : 'text-slate-400'}`}>
                  {m.hint}
                </span>
              </button>
            );
          })}
        </div>

        {mode === 'text' && (
          <div className="text-[10.5px] text-slate-500 bg-slate-50 rounded-md px-2 py-1.5 border border-slate-200/70">
            将发送当前页面{candidate.selectionUsed ? '划选文本' : '正文'}（共{' '}
            <span className="font-medium text-slate-700 tabular-nums">{candidate.raw_text.length}</span>{' '}
            字）交由工作台 AI 深度解析结构化入库。
          </div>
        )}

        {mode === 'screenshot' && (
          <div className="text-[10.5px] text-slate-500 bg-slate-50 rounded-md px-2 py-1.5 border border-slate-200/70 space-y-1.5">
            <div>
              点击入库时将自动截取当前可视窗口，交由工作台多模态视觉模型解析，专克 BOSS/脉脉字体混淆与 Canvas 简历。
            </div>
            {lastScreenshotUrl && (
              <img
                src={lastScreenshotUrl}
                alt="最近一次截屏预览"
                className="w-full max-h-24 object-cover object-top rounded border border-slate-200"
              />
            )}
          </div>
        )}

        {/* Auto check-in switch */}
        <label className="flex items-center justify-between gap-2 text-[11.5px] text-slate-700 cursor-pointer select-none py-0.5">
          <span className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={autoCheckin}
              onChange={(e) => onChangeAutoCheckin(e.target.checked)}
              className="rounded border-slate-300 accent-slate-900"
            />
            <span>入库时自动计入今日渠道打卡 (+1)</span>
          </span>
          <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
            {getChannelCheckinLabel(candidate.channel)}
          </span>
        </label>

        {/* Primary Capture Button */}
        <button
          type="button"
          disabled={capturing}
          onClick={onCapture}
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 disabled:opacity-55 text-white text-[12.5px] font-semibold py-2.5 shadow-xs transition-colors cursor-pointer"
        >
          {capturing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : selectedDemand ? (
            <Send className="w-3.5 h-3.5" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          <span>{primaryCtaLabel}</span>
        </button>

        {selectedDemand && (
          <div className="text-[10.5px] text-center text-blue-700 bg-blue-50/70 border border-blue-200/80 rounded-md px-2 py-1 truncate">
            已选目标岗位：{selectedDemand.group_name ? `${selectedDemand.group_name} · ` : ''}
            {selectedDemand.company_name}（{selectedDemand.direction}）
          </div>
        )}
      </div>
    </section>
  );
}
