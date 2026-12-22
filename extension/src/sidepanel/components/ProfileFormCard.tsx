import { useEffect, useState } from 'react';
import {
  Briefcase,
  Camera,
  ChevronDown,
  ChevronUp,
  FileSearch,
  FileText,
  FolderKanban,
  GraduationCap,
  Loader2,
  Radar,
  RotateCcw,
  Send,
  Sparkles,
  Table2,
  TriangleAlert,
} from 'lucide-react';
import { NON_PROFILE_HINT } from '../../shared/parsers.ts';
import { getChannelCheckinLabel } from '../../shared/sites.ts';
import { parseOptionalNumber } from '../../shared/state.ts';
import type { CaptureMode, ExtractedCandidate, TopMatchDemand } from '../../shared/types.ts';
import { isMacPlatform } from '../runtime.ts';

interface ProfileFormCardProps {
  candidate: ExtractedCandidate;
  isDirty: boolean;
  mode: CaptureMode;
  autoCheckin: boolean;
  capturing: boolean;
  scanningRadar: boolean;
  selectedDemand: TopMatchDemand | null;
  lastScreenshotUrl: string | null;
  onChangeCandidate: (patch: Partial<ExtractedCandidate>) => void;
  onResetCandidate: () => void;
  onChangeMode: (mode: CaptureMode) => void;
  onChangeAutoCheckin: (checked: boolean) => void;
  onRefreshRadar: () => void;
  onCapture: () => void;
}

const DEGREE_OPTIONS = ['', '博士后', '博士', '硕士', '本科', '大专'];

export function ProfileFormCard({
  candidate,
  isDirty,
  mode,
  autoCheckin,
  capturing,
  scanningRadar,
  selectedDemand,
  lastScreenshotUrl,
  onChangeCandidate,
  onResetCandidate,
  onChangeMode,
  onChangeAutoCheckin,
  onRefreshRadar,
  onCapture,
}: ProfileFormCardProps) {
  const hasContactInfo = Boolean(candidate.phone || candidate.wechat || candidate.email);
  const [showContact, setShowContact] = useState(hasContactInfo);
  const shortcutLabel = isMacPlatform() ? '⌘↵' : 'Ctrl+↵';

  useEffect(() => {
    setShowContact(Boolean(candidate.phone || candidate.wechat || candidate.email));
  }, [candidate.extractedAt]);

  const modes: Array<{ id: CaptureMode; label: string; hint: string; icon: typeof Table2 }> = [
    { id: 'structured', label: '结构化速录', hint: '零模型消耗', icon: Table2 },
    { id: 'text', label: '全文AI解析', hint: '深度提取', icon: FileText },
    { id: 'screenshot', label: '截屏视觉', hint: '字体混淆适配', icon: Camera },
  ];

  const primaryCtaLabel = (() => {
    if (capturing) {
      if (mode === 'screenshot') return '正在截屏并视觉解析入库...';
      if (mode === 'text') return '正在 AI 全文解析入库...';
      return '正在入库...';
    }
    if (selectedDemand) {
      return mode === 'screenshot'
        ? '截屏入库并复制触达话术'
        : mode === 'text'
        ? 'AI入库并复制触达话术'
        : '入库并复制触达话术';
    }
    if (mode === 'screenshot') return '一键截屏视觉解析入库';
    if (mode === 'text') return '一键全文 AI 解析入库';
    return '一键结构化入库';
  })();

  const inputClass =
    'w-full rounded-md border border-slate-200/90 bg-slate-50/50 focus:bg-white px-2 py-1 text-[12px] text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/15 transition-colors';

  const isNonProfilePage = candidate.isProfileDetected === false;
  const workExperience = candidate.work_experience || [];
  const educationHistory = candidate.education_history || [];
  const projectExperience = candidate.project_experience || [];
  const showEducationHistory = candidate.siteId === 'boss' || educationHistory.length > 0;
  const showProjectExperience = candidate.siteId === 'boss' || projectExperience.length > 0;

  return (
    <section className="animate-fade-in bg-white rounded-xl border border-slate-200/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] p-3 space-y-2.5">
      {/* Header row */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <h2 className="text-[12.5px] font-semibold text-slate-900 truncate">候选人信息预览</h2>
          {candidate.selectionUsed && (
            <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[10px] font-medium tabular-nums shrink-0">
              划选 {candidate.raw_text.length} 字
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={onRefreshRadar}
          disabled={scanningRadar}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] font-medium text-blue-600 hover:text-blue-700 hover:bg-blue-50/70 transition-colors disabled:opacity-50 shrink-0 cursor-pointer"
          title="用当前表单中的候选人信息重新查重并匹配岗位"
        >
          <Radar className={`w-3 h-3 ${scanningRadar ? 'animate-spin' : ''}`} />
          <span>重新匹配</span>
        </button>
      </div>

      {/* Dirty bar: reset to page-extracted values or rerun radar with edited fields */}
      {isDirty && (
        <div className="animate-fade-in flex items-center justify-between gap-2 rounded-lg bg-blue-50/70 border border-blue-200/80 px-2.5 py-1.5 text-[11px]">
          <button
            type="button"
            onClick={onResetCandidate}
            className="inline-flex items-center gap-1 font-medium text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            <span>重置为页面识别值</span>
          </button>
          <button
            type="button"
            onClick={onRefreshRadar}
            disabled={scanningRadar}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[10.5px] font-medium transition-colors cursor-pointer shrink-0"
          >
            <Radar className={`w-3 h-3 ${scanningRadar ? 'animate-spin' : ''}`} />
            <span>用修改后信息重新匹配</span>
          </button>
        </div>
      )}

      {/* Non-profile page guidance */}
      {isNonProfilePage && (
        <div className="rounded-lg bg-slate-50 border border-slate-200/90 border-l-[3px] border-l-slate-400 p-2.5 space-y-2">
          <div className="flex items-start gap-1.5 text-[11px] text-slate-700 leading-snug">
            <FileSearch className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" />
            <span>{candidate.profileHint || NON_PROFILE_HINT}</span>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onChangeMode('text')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-medium border transition-colors cursor-pointer ${
                mode === 'text'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <FileText className="w-3 h-3" />
              <span>全文 AI 解析</span>
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('screenshot')}
              className={`inline-flex items-center gap-1 px-2 py-1 rounded-md text-[10.5px] font-medium border transition-colors cursor-pointer ${
                mode === 'screenshot'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
              }`}
            >
              <Camera className="w-3 h-3" />
              <span>截屏视觉解析</span>
            </button>
          </div>
        </div>
      )}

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
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">姓名 / 称呼</label>
            <input
              type="text"
              value={candidate.name}
              onChange={(e) => onChangeCandidate({ name: e.target.value })}
              placeholder="如：张先生 / 陈博士"
              className={inputClass}
            />
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">最高学历</label>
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
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">毕业院校</label>
            <input
              type="text"
              value={candidate.university}
              onChange={(e) => onChangeCandidate({ university: e.target.value })}
              placeholder="如：清华大学 / MIT"
              className={inputClass}
            />
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">所在城市</label>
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
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">现公司 / 单位</label>
            <input
              type="text"
              value={candidate.current_company}
              onChange={(e) => onChangeCandidate({ current_company: e.target.value })}
              placeholder="公司或科研院所"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">当前职位 / 头衔</label>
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
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">工作年限</label>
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
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">海外年限</label>
            <input
              type="number"
              min={0}
              max={45}
              step="0.5"
              value={candidate.overseas_years ?? ''}
              onChange={(e) =>
                onChangeCandidate({ overseas_years: parseOptionalNumber(e.target.value) })
              }
              placeholder="年"
              className={`${inputClass} tabular-nums`}
            />
          </div>
          <div>
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">年龄</label>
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
          <div className="flex-1 min-w-0">
            <label className="block text-[10px] font-medium text-slate-500 mb-0.5">期望薪资</label>
            <input
              type="text"
              value={candidate.expected_salary}
              onChange={(e) => onChangeCandidate({ expected_salary: e.target.value })}
              placeholder="如：50-70K / 年薪80万"
              className={`${inputClass} tabular-nums`}
            />
          </div>
          <button
            type="button"
            onClick={() => setShowContact((prev) => !prev)}
            className={`inline-flex items-center gap-0.5 px-2 py-1.5 rounded-md border text-[11px] shrink-0 transition-colors cursor-pointer ${
              hasContactInfo
                ? 'border-blue-200 bg-blue-50/50 text-blue-700 hover:bg-blue-50'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <span>联系方式</span>
            {showContact ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
          </button>
        </div>

        {showContact && (
          <div className="grid grid-cols-3 gap-1.5 pt-0.5 animate-fade-in">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">手机号</label>
              <input
                type="text"
                value={candidate.phone}
                onChange={(e) => onChangeCandidate({ phone: e.target.value })}
                placeholder="手机"
                className={`${inputClass} tabular-nums`}
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">微信号</label>
              <input
                type="text"
                value={candidate.wechat}
                onChange={(e) => onChangeCandidate({ wechat: e.target.value })}
                placeholder="微信号"
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-0.5">邮箱</label>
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

      {/* Recognized work experience */}
      <div className="rounded-lg border border-slate-200/80 bg-slate-50/50 px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
            <Briefcase className="w-3 h-3 text-slate-400" />
            <span>工作经历</span>
          </span>
          <span className="text-[10px] text-slate-400 tabular-nums">
            {workExperience.length > 0 ? `识别 ${workExperience.length} 段` : '未识别'}
          </span>
        </div>
        {workExperience.length > 0 ? (
          <div className="space-y-1.5">
            {workExperience.map((exp, idx) => {
              const dates = [exp.start_date, exp.end_date].filter(Boolean).join(' - ');
              return (
                <div
                  key={`${exp.company}-${exp.title}-${idx}`}
                  className="rounded-md border border-slate-200/70 bg-white px-2 py-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-medium text-slate-800 truncate">
                        {exp.company || '未识别公司'}
                      </div>
                      <div className="text-[10.5px] text-slate-600 truncate">
                        {exp.title || '未识别职位'}
                      </div>
                    </div>
                    {dates && (
                      <span className="shrink-0 text-[10px] text-slate-400 tabular-nums">{dates}</span>
                    )}
                  </div>
                  {exp.description && (
                    <div
                      className="mt-0.5 text-[10px] leading-snug text-slate-500 whitespace-pre-line line-clamp-4"
                      title={exp.description}
                    >
                      {exp.description}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-[10.5px] text-slate-400">
            当前页面未识别到工作经历，可切换「全文AI解析」或「截屏视觉」提取。
          </div>
        )}
      </div>

      {/* Recognized education history */}
      {showEducationHistory && (
      <div className="rounded-lg border border-slate-200/80 bg-slate-50/50 px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
            <GraduationCap className="w-3 h-3 text-slate-400" />
            <span>教育经历</span>
          </span>
          <span className="text-[10px] text-slate-400 tabular-nums">
            {educationHistory.length > 0 ? `识别 ${educationHistory.length} 段` : '未识别'}
          </span>
        </div>
        {educationHistory.length > 0 ? (
          <div className="space-y-1.5">
            {educationHistory.map((edu, idx) => {
              const years = [edu.start_year, edu.end_year].filter((v) => v !== null && v !== undefined).join(' - ');
              const majorAndDegree = [edu.major, edu.degree].filter(Boolean).join(' · ');
              return (
                <div
                  key={`${edu.school || ''}-${edu.major || ''}-${idx}`}
                  className="rounded-md border border-slate-200/70 bg-white px-2 py-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-medium text-slate-800 truncate">
                        {edu.school || '未识别院校'}
                      </div>
                      <div className="text-[10.5px] text-slate-600 truncate">
                        {majorAndDegree || '未识别专业 / 学历'}
                      </div>
                    </div>
                    {years && (
                      <span className="shrink-0 text-[10px] text-slate-400 tabular-nums">{years}</span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-[10.5px] text-slate-400">
            当前页面未识别到教育经历，可切换「全文AI解析」或「截屏视觉」提取。
          </div>
        )}
      </div>
      )}

      {/* Recognized project experience */}
      {showProjectExperience && (
      <div className="rounded-lg border border-slate-200/80 bg-slate-50/50 px-2.5 py-2 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-slate-500">
            <FolderKanban className="w-3 h-3 text-slate-400" />
            <span>项目经验</span>
          </span>
          <span className="text-[10px] text-slate-400 tabular-nums">
            {projectExperience.length > 0 ? `识别 ${projectExperience.length} 段` : '未识别'}
          </span>
        </div>
        {projectExperience.length > 0 ? (
          <div className="space-y-1.5">
            {projectExperience.map((project, idx) => {
              const dates = [project.start_date, project.end_date].filter(Boolean).join(' - ');
              return (
                <div
                  key={`${project.name}-${project.role || ''}-${idx}`}
                  className="rounded-md border border-slate-200/70 bg-white px-2 py-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-[11.5px] font-medium text-slate-800 truncate">
                        {project.name || '未识别项目名称'}
                      </div>
                      {project.role && (
                        <div className="text-[10.5px] text-slate-600 truncate">{project.role}</div>
                      )}
                    </div>
                    {dates && (
                      <span className="shrink-0 text-[10px] text-slate-400 tabular-nums">{dates}</span>
                    )}
                  </div>
                  {project.description && (
                    <div
                      className="mt-0.5 text-[10px] leading-snug text-slate-500 whitespace-pre-line line-clamp-4"
                      title={project.description}
                    >
                      {project.description}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ) : (
          <div className="text-[10.5px] text-slate-400">
            当前页面未识别到项目经验，可切换「全文AI解析」或「截屏视觉」提取。
          </div>
        )}
      </div>
      )}

      {/* 3-layer Capture Mode Selector */}
      <div className="pt-2 border-t border-slate-100 space-y-2">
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
                    : 'bg-slate-50/70 text-slate-700 border-slate-200/90 hover:bg-slate-100/90'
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
            <span className="font-semibold text-slate-700 tabular-nums">
              {candidate.raw_text.length}
            </span>{' '}
            字）交由工作台 AI 深度解析结构化入库。
          </div>
        )}

        {mode === 'screenshot' && (
          <div className="text-[10.5px] text-slate-500 bg-slate-50 rounded-md px-2 py-1.5 border border-slate-200/70 space-y-1.5">
            <div>
              点击入库时将自动截取当前可视窗口，交由工作台多模态视觉模型解析，适用于 BOSS/脉脉字体混淆与 Canvas 简历。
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
            <span>入库时自动计入今日渠道寻访记录 (+1)</span>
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
          className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 active:scale-[0.995] disabled:opacity-55 text-white text-[12.5px] font-semibold py-2.5 px-3 shadow-[0_1px_2px_rgba(15,23,42,0.16)] transition-all cursor-pointer"
          title={`触发当前模式入库（快捷键 ${shortcutLabel}）`}
        >
          {capturing ? (
            <Loader2 className="w-4 h-4 animate-spin" />
          ) : selectedDemand ? (
            <Send className="w-3.5 h-3.5" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
          <span>{primaryCtaLabel}</span>
          {!capturing && (
            <kbd className="ml-1 hidden sm:inline-flex items-center px-1.5 py-0.5 rounded bg-white/15 text-[10px] font-medium text-slate-200 tracking-tight">
              {shortcutLabel}
            </kbd>
          )}
        </button>

        {selectedDemand && (
          <div className="text-[10.5px] text-center text-blue-700 bg-blue-50/75 border border-blue-200/80 rounded-md px-2 py-1 truncate">
            已选目标岗位：{selectedDemand.group_name ? `${selectedDemand.group_name} · ` : ''}
            {selectedDemand.company_name}（{selectedDemand.direction}）
          </div>
        )}
      </div>
    </section>
  );
}
