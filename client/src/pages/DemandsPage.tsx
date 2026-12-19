import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Sparkles,
  Plus,
  ShieldAlert,
  Paperclip,
  MapPin,
  User,
  Trash2,
  Loader2,
  FileText,
  Image as ImageIcon,
  FileWarning,
  Users,
  Pencil,
  Save,
  RotateCcw,
  Archive,
} from 'lucide-react';
import { api } from '../lib/api';
import { DEGREES, PRIORITIES, REC_STAGES, type Demand } from '../types';
import { Modal, PriorityBadge, SlideOver } from '../components/ui';

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}年${now.getMonth() + 1}月`;
}

export function DemandsPage({
  onOpenMatchDemand,
  toast,
}: {
  onOpenMatchDemand: (demandId: number) => void;
  toast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [demands, setDemands] = useState<Demand[]>([]);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<'all' | 'non_special' | 'special' | 'gap'>('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [query, setQuery] = useState('');

  // Modals & SlideOver
  const [selectedDemand, setSelectedDemand] = useState<Demand | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<Partial<Demand>>({});
  const [savingEdit, setSavingEdit] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [importingExcel, setImportingExcel] = useState(false);
  const [uploadingAtt, setUploadingAtt] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const attInputRef = useRef<HTMLInputElement>(null);

  // Recycle Bin state
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashList, setTrashList] = useState<Demand[]>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);

  // Saved Report Viewer/Editor Modal inside Demand Detail
  const [reportModal, setReportModal] = useState<{
    recId: number;
    candidateName: string;
    content: string;
    noAiComment: boolean;
  } | null>(null);
  const [savingReport, setSavingReport] = useState(false);

  // AI Paste Parse state
  const [aiText, setAiText] = useState('');
  const [aiImageDataUrl, setAiImageDataUrl] = useState('');
  const [aiParsing, setAiParsing] = useState(false);

  // Form state for create
  const makeEmptyForm = (): Partial<Demand> => ({
    category: 'non_special',
    start_time: getCurrentYearMonth(),
    group_name: '',
    company_name: '',
    priority: '重点关注',
    directions: '',
    requirements: '',
    location: '',
    contact_person: '',
    notes: '',
    talent_cc: 0,
    talent_bsh: 0,
    talent_phd: 0,
  });
  const [form, setForm] = useState<Partial<Demand>>(makeEmptyForm);

  const load = async () => {
    setLoading(true);
    try {
      const list = await api.getDemands({
        category: tab === 'non_special' || tab === 'special' ? tab : 'all',
        priority: priorityFilter,
        q: query,
        only_gap: tab === 'gap',
      });
      setDemands(list);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [tab, priorityFilter]);

  const openDetail = async (id: number) => {
    try {
      const detail = await api.getDemandDetail(id);
      setSelectedDemand(detail);
      setIsEditing(false);
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const openTrash = async () => {
    setTrashOpen(true);
    setLoadingTrash(true);
    try {
      const list = await api.getDemandsTrash();
      setTrashList(list);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setLoadingTrash(false);
    }
  };

  const startEditing = () => {
    if (!selectedDemand) return;
    setEditForm({
      category: selectedDemand.category,
      start_time: selectedDemand.start_time,
      group_name: selectedDemand.group_name,
      company_name: selectedDemand.company_name,
      priority: selectedDemand.priority,
      directions: selectedDemand.directions,
      requirements: selectedDemand.requirements,
      location: selectedDemand.location,
      contact_person: selectedDemand.contact_person,
      notes: selectedDemand.notes,
      talent_cc: selectedDemand.talent_cc,
      talent_bsh: selectedDemand.talent_bsh,
      talent_phd: selectedDemand.talent_phd,
      max_age: selectedDemand.max_age,
      min_degree: selectedDemand.min_degree,
      min_work_years: selectedDemand.min_work_years,
      min_overseas_years: selectedDemand.min_overseas_years ?? null,
      salary_min: selectedDemand.salary_min,
      salary_max: selectedDemand.salary_max,
      school_requirement: selectedDemand.school_requirement,
      is_confidential: selectedDemand.is_confidential,
      confidential_note: selectedDemand.confidential_note,
      no_ai_comment: selectedDemand.no_ai_comment,
    });
    setIsEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDemand) return;
    setSavingEdit(true);
    try {
      const updated = await api.updateDemand(selectedDemand.id, {
        ...editForm,
        rules_locked: true,
      });
      setSelectedDemand({ ...selectedDemand, ...updated });
      setIsEditing(false);
      toast('success', '需求详情与硬门槛已保存');
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleExcelUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportingExcel(true);
    try {
      const res = await api.importDemandsExcel(file);
      toast('success', `台账导入完成：解析 ${res.totalParsed} 条，新增 ${res.inserted} 条，跳过重复 ${res.skipped} 条`);
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setImportingExcel(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handlePasteInAI = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = () => setAiImageDataUrl(String(reader.result || ''));
        reader.readAsDataURL(file);
        toast('info', '已捕获剪贴板需求截图，点击「开始 AI 解析」即可自动填表');
        return;
      }
    }
  };

  const handleRunAiParse = async () => {
    if (!aiText.trim() && !aiImageDataUrl) {
      toast('info', '请粘贴客户微信需求文字或按 Cmd+V 粘贴截图');
      return;
    }
    setAiParsing(true);
    try {
      const parsed = await api.parseDemandAI({
        text: aiText.trim() || undefined,
        imageDataUrl: aiImageDataUrl || undefined,
      });
      setForm({ ...makeEmptyForm(), ...parsed });
      setAiModalOpen(false);
      setCreateModalOpen(true);
      setAiText('');
      setAiImageDataUrl('');
      toast('success', 'AI 已提取需求字段，请核对后保存入库');
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setAiParsing(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.createDemand(form);
      setCreateModalOpen(false);
      setForm(makeEmptyForm());
      toast('success', '客户需求已归档入库');
      await load();
    } catch (err: any) {
      toast('error', err.message);
    }
  };

  const handleUploadAttachment = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedDemand) return;
    setUploadingAtt(true);
    try {
      await api.uploadDemandAttachment(selectedDemand.id, file);
      toast('success', '附件已上传并完成 AI 要点提炼');
      await openDetail(selectedDemand.id);
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setUploadingAtt(false);
      if (attInputRef.current) attInputRef.current.value = '';
    }
  };

  const handleSaveRecReport = async () => {
    if (!reportModal || !selectedDemand) return;
    setSavingReport(true);
    try {
      await api.saveRecommendationReport(reportModal.recId, reportModal.content);
      toast('success', '推荐报告已保存归档');
      setReportModal(null);
      await openDetail(selectedDemand.id);
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setSavingReport(false);
    }
  };

  return (
    <div className="p-6 lg:p-8 max-w-[1440px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">客户需求台账</h1>
          <p className="text-xs text-slate-500 mt-1">
            统一管理非专项与新专项（CC / BSH / 应届博士）需求，支持全字段编辑、硬门槛精调、保密红线与软删除找回
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={handleExcelUpload}
            className="hidden"
          />
          <button
            onClick={openTrash}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 transition-colors"
          >
            <Archive className="w-3.5 h-3.5" />
            回收站
          </button>
          <button
            disabled={importingExcel}
            onClick={() => excelInputRef.current?.click()}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 transition-colors"
          >
            {importingExcel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
            导入 Excel 台账
          </button>
          <button
            onClick={() => setAiModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1.5 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI 贴图/文字建需求
          </button>
          <button
            onClick={() => {
              setForm(makeEmptyForm());
              setCreateModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            手动新建
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-xl">
          {(
            [
              { key: 'all', label: '全部需求' },
              { key: 'non_special', label: '非专项台账' },
              { key: 'special', label: '新专项 (CC/BSH/博士)' },
              { key: 'gap', label: '0 推荐缺口' },
            ] as const
          ).map((t) => (
            <button
              key={t.key}
              onClick={() => setTab(t.key)}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all ${
                tab === t.key ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
          <select
            value={priorityFilter}
            onChange={(e) => setPriorityFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            <option value="all">全部优先级</option>
            {PRIORITIES.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void load();
            }}
            className="relative min-w-[220px]"
          >
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜集团、公司、技术方向、对接人..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
            />
          </form>
        </div>
      </div>

      {/* Demands List */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400">正在加载台账数据...</div>
        ) : demands.length === 0 ? (
          <div className="p-14 text-center">
            <FileText className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
            <p className="text-sm font-medium text-slate-700">当前筛选条件下暂无需求</p>
            <p className="text-xs text-slate-400 mt-1">
              点击右上角「导入 Excel 台账」可直接导入你的《非专项》《新专项》表格
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {demands.map((d) => (
              <div
                key={d.id}
                onClick={() => openDetail(d.id)}
                className="p-4 hover:bg-slate-50/80 cursor-pointer transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3"
              >
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900">
                      {d.group_name ? `${d.group_name} · ` : ''}
                      {d.company_name}
                    </span>
                    <PriorityBadge priority={d.priority} />
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-medium rounded border ${
                        d.category === 'special'
                          ? 'bg-indigo-50 text-indigo-700 border-indigo-200/70'
                          : 'bg-slate-50 text-slate-600 border-slate-200/70'
                      }`}
                    >
                      {d.category === 'special' ? '新专项' : '非专项'}
                    </span>

                    {d.category === 'special' && (
                      <div className="flex items-center gap-1">
                        {Boolean(d.talent_cc) && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-blue-50 text-blue-700">
                            CC
                          </span>
                        )}
                        {Boolean(d.talent_bsh) && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-violet-50 text-violet-700">
                            BSH
                          </span>
                        )}
                        {Boolean(d.talent_phd) && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-teal-50 text-teal-700">
                            应届博士
                          </span>
                        )}
                      </div>
                    )}

                    {Boolean(d.is_confidential) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded bg-rose-50 text-rose-700 border border-rose-200">
                        <ShieldAlert className="w-3 h-3" />
                        {d.confidential_note || '保密/脱敏'}
                      </span>
                    )}
                    {Boolean(d.no_ai_comment) && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-medium rounded bg-amber-50 text-amber-800 border border-amber-200">
                        <FileWarning className="w-3 h-3" /> 评述不可AI
                      </span>
                    )}
                  </div>

                  <p className="text-xs text-slate-700 line-clamp-2 leading-relaxed">
                    {d.directions || '暂无方向描述'}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    {d.location && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> {d.location}
                      </span>
                    )}
                    {d.contact_person && (
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3 h-3" /> 对接：{d.contact_person}
                      </span>
                    )}
                    {d.start_time && <span>启动：{d.start_time}</span>}
                    {d.max_age && <span className="text-slate-600 font-medium">≤{d.max_age}岁</span>}
                    {d.min_overseas_years ? (
                      <span className="text-indigo-600 font-medium">海外≥{d.min_overseas_years}年</span>
                    ) : null}
                    {d.school_requirement && <span className="text-blue-600 font-medium">{d.school_requirement}</span>}
                    {(d.attachment_count || 0) > 0 && (
                      <span className="inline-flex items-center gap-1 text-indigo-600 font-medium">
                        <Paperclip className="w-3 h-3" /> {d.attachment_count} 个附件
                      </span>
                    )}
                  </div>
                </div>

                {/* Right stats & action */}
                <div className="flex items-center gap-3 shrink-0" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-2 text-xs tabular-nums">
                    <span
                      className={`px-2 py-1 rounded-lg border font-medium ${
                        (d.rec_count || 0) === 0 && d.priority === '重点关注'
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      推 {d.rec_count || 0}
                    </span>
                    <span className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-600">
                      面 {d.interview_count || 0}
                    </span>
                  </div>
                  <button
                    onClick={() => onOpenMatchDemand(d.id)}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:border-blue-400 hover:text-blue-700 transition-colors"
                  >
                    库内捞人
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* AI Paste Demand Modal */}
      <Modal
        open={aiModalOpen}
        onClose={() => setAiModalOpen(false)}
        title="AI 极速解析客户需求"
        subtitle="把微信需求文字贴进来，或直接按 Cmd+V 粘贴客户聊天截图，自动提取全部字段与保密红线"
      >
        <div className="space-y-4" onPaste={handlePasteInAI}>
          <textarea
            rows={6}
            value={aiText}
            onChange={(e) => setAiText(e.target.value)}
            placeholder="在此粘贴微信聊天文字，或直接按 Cmd+V 粘贴需求截图..."
            className="w-full p-3.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500 leading-relaxed"
          />

          {aiImageDataUrl ? (
            <div className="relative rounded-xl border border-slate-200 overflow-hidden bg-slate-50 p-2">
              <img src={aiImageDataUrl} alt="已粘贴截图" className="max-h-56 mx-auto rounded-lg object-contain" />
              <button
                type="button"
                onClick={() => setAiImageDataUrl('')}
                className="absolute top-3 right-3 px-2 py-1 rounded-lg bg-slate-900/80 text-white text-[11px]"
              >
                移除截图
              </button>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-2 py-4 rounded-xl border border-dashed border-slate-300 bg-slate-50/70 text-xs text-slate-500">
              <ImageIcon className="w-4 h-4 text-slate-400" />
              支持直接 <kbd className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px]">Cmd+V</kbd> 粘贴微信需求截图
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setAiModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
            >
              取消
            </button>
            <button
              type="button"
              disabled={aiParsing}
              onClick={handleRunAiParse}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
            >
              {aiParsing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
              {aiParsing ? '正在多模态识别...' : '开始 AI 解析'}
            </button>
          </div>
        </div>
      </Modal>

      {/* Create Demand Modal */}
      <Modal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        title="新建客户需求"
        subtitle="保存时系统将自动识别年龄、学历、海外年限、QS/985/211 与保密脱敏红线"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">台账分类</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as any })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="non_special">非专项需求</option>
                <option value="special">新专项需求</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">优先级</label>
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                {PRIORITIES.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">启动时间</label>
              <input
                value={form.start_time || ''}
                onChange={(e) => setForm({ ...form, start_time: e.target.value })}
                placeholder={`如 ${getCurrentYearMonth()}`}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">所属集团</label>
              <input
                value={form.group_name || ''}
                onChange={(e) => setForm({ ...form, group_name: e.target.value })}
                placeholder="如 南网集团 / 中广核集团"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">招聘公司 / 研究院 *</label>
              <input
                required
                value={form.company_name || ''}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                placeholder="如 南网电算"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          {form.category === 'special' && (
            <div className="flex items-center gap-5 px-3.5 py-2.5 rounded-xl bg-indigo-50/60 border border-indigo-100 text-xs">
              <span className="font-medium text-indigo-900">需求人才类型：</span>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(form.talent_cc)}
                  onChange={(e) => setForm({ ...form, talent_cc: e.target.checked ? 1 : 0 })}
                />
                CC
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(form.talent_bsh)}
                  onChange={(e) => setForm({ ...form, talent_bsh: e.target.checked ? 1 : 0 })}
                />
                BSH
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={Boolean(form.talent_phd)}
                  onChange={(e) => setForm({ ...form, talent_phd: e.target.checked ? 1 : 0 })}
                />
                应届博士
              </label>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">工作地点</label>
              <input
                value={form.location || ''}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="如 北京 / 深圳 / 广州"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">对接人</label>
              <input
                value={form.contact_person || ''}
                onChange={(e) => setForm({ ...form, contact_person: e.target.value })}
                placeholder="如 宋凯 / 李梦飞"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">需求方向 / 岗位关键词</label>
            <textarea
              rows={3}
              value={form.directions || ''}
              onChange={(e) => setForm({ ...form, directions: e.target.value })}
              placeholder="人工智能、大模型、新型电力系统、储能..."
              className="w-full p-3 text-xs rounded-xl border border-slate-200"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">硬性要求（学历、年龄、院校、年限、薪酬）</label>
            <textarea
              rows={2}
              value={form.requirements || ''}
              onChange={(e) => setForm({ ...form, requirements: e.target.value })}
              placeholder="如：40岁以下，本硕博211，QS前100，3年以上海外工作经验..."
              className="w-full p-3 text-xs rounded-xl border border-slate-200"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">备注与保密/避坑提示</label>
            <textarea
              rows={2}
              value={form.notes || ''}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="如：信息保密不要发公开平台、目标挖猎公司、无集团补贴..."
              className="w-full p-3 text-xs rounded-xl border border-slate-200"
            />
          </div>

          <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
            <button
              type="button"
              onClick={() => setCreateModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
            >
              保存入库
            </button>
          </div>
        </form>
      </Modal>

      {/* Demand Detail SlideOver */}
      <SlideOver
        open={Boolean(selectedDemand)}
        onClose={() => {
          setSelectedDemand(null);
          setIsEditing(false);
        }}
        title={
          selectedDemand
            ? `${selectedDemand.group_name ? selectedDemand.group_name + ' · ' : ''}${selectedDemand.company_name}`
            : ''
        }
        subtitle={
          selectedDemand
            ? `${selectedDemand.category === 'special' ? '新专项需求' : '非专项需求'} · ${selectedDemand.location || '地点待定'} · 对接人：${selectedDemand.contact_person || '未填'}`
            : ''
        }
        headerRight={
          selectedDemand && (
            <div className="flex items-center gap-2">
              {!isEditing && (
                <>
                  <button
                    onClick={startEditing}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50 flex items-center gap-1"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    编辑
                  </button>
                  <button
                    onClick={() => {
                      const id = selectedDemand.id;
                      setSelectedDemand(null);
                      onOpenMatchDemand(id);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                  >
                    库内捞人
                  </button>
                  <button
                    onClick={async () => {
                      if (!confirm(`确定将「${selectedDemand.company_name}」移入回收站吗？（可在回收站随时恢复）`)) return;
                      await api.deleteDemand(selectedDemand.id);
                      setSelectedDemand(null);
                      toast('info', '需求已移入回收站');
                      await load();
                    }}
                    title="移入回收站"
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </>
              )}
            </div>
          )
        }
      >
        {selectedDemand && isEditing ? (
          <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">台账分类</label>
                <select
                  value={editForm.category || 'non_special'}
                  onChange={(e) => setEditForm({ ...editForm, category: e.target.value as any })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                >
                  <option value="non_special">非专项需求</option>
                  <option value="special">新专项需求</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">优先级/状态</label>
                <select
                  value={editForm.priority || '重点关注'}
                  onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                >
                  {PRIORITIES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">启动时间</label>
                <input
                  value={editForm.start_time || ''}
                  onChange={(e) => setEditForm({ ...editForm, start_time: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">所属集团</label>
                <input
                  value={editForm.group_name || ''}
                  onChange={(e) => setEditForm({ ...editForm, group_name: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">招聘公司 / 研究院 *</label>
                <input
                  required
                  value={editForm.company_name || ''}
                  onChange={(e) => setEditForm({ ...editForm, company_name: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
            </div>

            {editForm.category === 'special' && (
              <div className="flex items-center gap-5 px-3.5 py-2.5 rounded-xl bg-indigo-50/60 border border-indigo-100">
                <span className="font-medium text-indigo-900">专项人才类型：</span>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editForm.talent_cc)}
                    onChange={(e) => setEditForm({ ...editForm, talent_cc: e.target.checked ? 1 : 0 })}
                  />
                  CC
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editForm.talent_bsh)}
                    onChange={(e) => setEditForm({ ...editForm, talent_bsh: e.target.checked ? 1 : 0 })}
                  />
                  BSH
                </label>
                <label className="flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={Boolean(editForm.talent_phd)}
                    onChange={(e) => setEditForm({ ...editForm, talent_phd: e.target.checked ? 1 : 0 })}
                  />
                  应届博士
                </label>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">工作地点</label>
                <input
                  value={editForm.location || ''}
                  onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">对接人</label>
                <input
                  value={editForm.contact_person || ''}
                  onChange={(e) => setEditForm({ ...editForm, contact_person: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">需求方向</label>
              <textarea
                rows={3}
                value={editForm.directions || ''}
                onChange={(e) => setEditForm({ ...editForm, directions: e.target.value })}
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">核心要求原文</label>
              <textarea
                rows={3}
                value={editForm.requirements || ''}
                onChange={(e) => setEditForm({ ...editForm, requirements: e.target.value })}
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>

            {/* Structured Hard Rules Editor */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
              <div className="text-[11px] font-semibold text-slate-700">硬门槛规则精调（人工修改后切换优先级不会被覆写）</div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">最高年龄（岁）</label>
                  <input
                    type="number"
                    value={editForm.max_age ?? ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, max_age: e.target.value ? Number(e.target.value) : null })
                    }
                    placeholder="如 40"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">最低学历</label>
                  <select
                    value={editForm.min_degree || ''}
                    onChange={(e) => setEditForm({ ...editForm, min_degree: e.target.value })}
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="">不限</option>
                    {DEGREES.map((deg) => (
                      <option key={deg} value={deg}>
                        {deg}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">最低工作年限</label>
                  <input
                    type="number"
                    value={editForm.min_work_years ?? ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, min_work_years: e.target.value ? Number(e.target.value) : null })
                    }
                    placeholder="如 3"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">最低海外年限</label>
                  <input
                    type="number"
                    step="0.5"
                    value={editForm.min_overseas_years ?? ''}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        min_overseas_years: e.target.value ? Number(e.target.value) : null,
                      })
                    }
                    placeholder="如 2"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">薪资下限（万/年）</label>
                  <input
                    type="number"
                    value={editForm.salary_min ?? ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, salary_min: e.target.value ? Number(e.target.value) : null })
                    }
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">薪资上限（万/年）</label>
                  <input
                    type="number"
                    value={editForm.salary_max ?? ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, salary_max: e.target.value ? Number(e.target.value) : null })
                    }
                    placeholder="如 80"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">院校要求（如：QS前100 / 985 / 211 / 海外背景）</label>
                <input
                  value={editForm.school_requirement || ''}
                  onChange={(e) => setEditForm({ ...editForm, school_requirement: e.target.value })}
                  placeholder="QS前100 / 985 / 211 / 海外背景"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                />
              </div>
            </div>

            {/* Redline Switches */}
            <div className="p-3.5 rounded-xl bg-rose-50/50 border border-rose-200/70 space-y-2.5">
              <div className="text-[11px] font-semibold text-rose-800">红线保护开关</div>
              <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editForm.is_confidential)}
                  onChange={(e) => setEditForm({ ...editForm, is_confidential: e.target.checked ? 1 : 0 })}
                />
                开启保密 / 脱敏红线（破冰话术自动隐藏公司名，台账高亮提示）
              </label>
              {Boolean(editForm.is_confidential) && (
                <input
                  value={editForm.confidential_note || ''}
                  onChange={(e) => setEditForm({ ...editForm, confidential_note: e.target.value })}
                  placeholder="保密具体要求，如：禁止发布公开平台、仅限口头沟通"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-rose-200 bg-white"
                />
              )}
              <label className="flex items-center gap-2 text-xs text-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(editForm.no_ai_comment)}
                  onChange={(e) => setEditForm({ ...editForm, no_ai_comment: e.target.checked ? 1 : 0 })}
                />
                评述部分禁 AI（推荐报告自动留白并提示填入候选人原始自评）
              </label>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">备注与避坑</label>
              <textarea
                rows={3}
                value={editForm.notes || ''}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100 sticky bottom-0 bg-white py-3">
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={savingEdit}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
              >
                {savingEdit ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                保存修改
              </button>
            </div>
          </form>
        ) : (
          selectedDemand && (
            <div className="space-y-6">
              {/* Confidentiality Banner */}
              {(Boolean(selectedDemand.is_confidential) || Boolean(selectedDemand.no_ai_comment)) && (
                <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-1">
                  {Boolean(selectedDemand.is_confidential) && (
                    <div className="flex items-center gap-1.5 font-semibold">
                      <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0" />
                      保密红线：{selectedDemand.confidential_note || '信息保密/需脱敏'}
                    </div>
                  )}
                  {Boolean(selectedDemand.no_ai_comment) && (
                    <div className="flex items-center gap-1.5 font-medium text-amber-900">
                      <FileWarning className="w-4 h-4 text-amber-600 shrink-0" />
                      推荐报告红线：评述部分不可 AI 生成，仅可填写候选人原始自评
                    </div>
                  )}
                </div>
              )}

              {/* Quick Priority Switch */}
              <div className="flex items-center justify-between p-3.5 rounded-xl bg-slate-50 border border-slate-100">
                <span className="text-xs font-medium text-slate-600">当前推进优先级</span>
                <div className="flex items-center gap-1.5">
                  {PRIORITIES.map((p) => (
                    <button
                      key={p}
                      onClick={async () => {
                        const updated = await api.updateDemand(selectedDemand.id, { priority: p });
                        setSelectedDemand({ ...selectedDemand, ...updated });
                        toast('success', `优先级已切换为「${p}」`);
                        await load();
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        selectedDemand.priority === p
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
              </div>

              {/* Structured Hard Rules Summary */}
              {(selectedDemand.max_age ||
                selectedDemand.min_degree ||
                selectedDemand.min_work_years ||
                selectedDemand.min_overseas_years ||
                selectedDemand.salary_max ||
                selectedDemand.school_requirement) && (
                <div className="flex flex-wrap gap-1.5">
                  {selectedDemand.max_age && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium">
                      年龄 ≤ {selectedDemand.max_age}岁
                    </span>
                  )}
                  {selectedDemand.min_degree && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium">
                      学历 ≥ {selectedDemand.min_degree}
                    </span>
                  )}
                  {selectedDemand.min_work_years != null && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium">
                      工作 ≥ {selectedDemand.min_work_years}年
                    </span>
                  )}
                  {selectedDemand.min_overseas_years != null && (
                    <span className="px-2.5 py-1 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-medium">
                      海外 ≥ {selectedDemand.min_overseas_years}年
                    </span>
                  )}
                  {(selectedDemand.salary_min || selectedDemand.salary_max) && (
                    <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70 text-[11px] font-medium">
                      预算 {selectedDemand.salary_min ?? '?'}~{selectedDemand.salary_max ?? '?'}万
                    </span>
                  )}
                  {selectedDemand.school_requirement && (
                    <span className="px-2.5 py-1 rounded-lg bg-blue-50 text-blue-700 border border-blue-200/70 text-[11px] font-medium">
                      院校：{selectedDemand.school_requirement}
                    </span>
                  )}
                </div>
              )}

              {/* Core Details */}
              <div className="space-y-3 text-xs">
                <div>
                  <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">需求方向</h4>
                  <p className="text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                    {selectedDemand.directions || '暂无'}
                  </p>
                </div>
                <div>
                  <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">硬性要求</h4>
                  <p className="text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                    {selectedDemand.requirements || '暂无'}
                  </p>
                </div>
                {selectedDemand.notes && (
                  <div>
                    <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">备注与避坑</h4>
                    <p className="text-slate-700 whitespace-pre-wrap leading-relaxed bg-amber-50/40 p-3 rounded-xl border border-amber-100">
                      {selectedDemand.notes}
                    </p>
                  </div>
                )}
              </div>

              {/* Attachments & AI Parsing */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                    <Paperclip className="w-3.5 h-3.5 text-slate-500" />
                    客户需求文档附件（上传后自动 AI 提炼并参与匹配）
                  </h4>
                  <input
                    ref={attInputRef}
                    type="file"
                    accept=".pdf,.docx,.doc,.xlsx,.xls,.txt,.png,.jpg,.jpeg"
                    onChange={handleUploadAttachment}
                    className="hidden"
                  />
                  <button
                    disabled={uploadingAtt}
                    onClick={() => attInputRef.current?.click()}
                    className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 flex items-center gap-1"
                  >
                    {uploadingAtt ? <Loader2 className="w-3 h-3 animate-spin" /> : <Upload className="w-3 h-3" />}
                    {uploadingAtt ? '解析中...' : '上传附件'}
                  </button>
                </div>

                {(selectedDemand.attachments || []).length === 0 ? (
                  <div className="p-4 rounded-xl border border-dashed border-slate-200 text-center text-xs text-slate-400">
                    可将台账中的 Word / PDF / Excel 需求表拖入此处，AI 自动提取细分岗位纳入人岗匹配
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(selectedDemand.attachments || []).map((att) => (
                      <div key={att.id} className="p-3 rounded-xl border border-slate-200/80 bg-white space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <a
                            href={`/uploads/${att.stored_path}`}
                            target="_blank"
                            rel="noreferrer"
                            className="text-xs font-medium text-blue-600 hover:underline truncate"
                          >
                            {att.file_name}
                          </a>
                          <button
                            onClick={async () => {
                              await api.deleteDemandAttachment(selectedDemand.id, att.id);
                              toast('info', '附件已删除并刷新摘要');
                              await openDetail(selectedDemand.id);
                              await load();
                            }}
                            className="text-slate-400 hover:text-rose-600"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {att.ai_summary && (
                          <p className="text-[11px] text-slate-600 whitespace-pre-wrap leading-relaxed bg-slate-50 p-2.5 rounded-lg">
                            {att.ai_summary}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Linked Recommendations */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-slate-500" />
                  已推荐人选与推进状态（{(selectedDemand.recommendations || []).length}）
                </h4>
                {(selectedDemand.recommendations || []).length === 0 ? (
                  <div className="p-4 rounded-xl bg-slate-50 text-xs text-slate-400 text-center">
                    尚无推荐记录，点击右上角「库内捞人」快速匹配存量候选人
                  </div>
                ) : (
                  <div className="space-y-2">
                    {(selectedDemand.recommendations || []).map((rec: any) => (
                      <div
                        key={rec.id}
                        className="p-3 rounded-xl border border-slate-200/80 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                            {rec.candidate_name}
                            {rec.has_report && (
                              <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                                已存报告
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {rec.highest_degree} · {rec.university}
                            {rec.match_score ? ` · 匹配度 ${rec.match_score}` : ''}
                          </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() =>
                              setReportModal({
                                recId: rec.id,
                                candidateName: rec.candidate_name,
                                content: rec.report_content || '',
                                noAiComment: Boolean(selectedDemand.no_ai_comment),
                              })
                            }
                            className="px-2.5 py-1 text-[11px] rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                          >
                            {rec.has_report ? '查看/编辑报告' : '存档报告'}
                          </button>
                          <select
                            value={rec.stage}
                            onChange={async (e) => {
                              await api.updateRecommendationStage(rec.id, e.target.value);
                              toast('success', `推荐进展已更新为「${e.target.value}」`);
                              await openDetail(selectedDemand.id);
                              await load();
                            }}
                            className="px-2.5 py-1 text-xs rounded-lg border border-slate-200 bg-white"
                          >
                            {REC_STAGES.map((s) => (
                              <option key={s} value={s}>
                                {s}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        )}
      </SlideOver>

      {/* Recommendation Report Modal */}
      <Modal
        open={Boolean(reportModal)}
        onClose={() => setReportModal(null)}
        title={reportModal ? `推荐报告存档 · ${reportModal.candidateName}` : '推荐报告'}
        subtitle="支持直接编辑润色、粘贴候选人原始自评并持久化保存到 SQLite"
        maxWidth="max-w-3xl"
      >
        {reportModal && (
          <div className="space-y-3">
            {reportModal.noAiComment && (
              <div className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-800">
                <FileWarning className="w-4 h-4 shrink-0" />
                该客户要求评述部分禁止 AI 生成，请将候选人原始自评粘贴于对应栏目后保存。
              </div>
            )}
            <textarea
              rows={14}
              value={reportModal.content}
              onChange={(e) => setReportModal({ ...reportModal, content: e.target.value })}
              placeholder="在此编辑或粘贴候选人推荐报告（Markdown）..."
              className="w-full p-3.5 text-xs rounded-xl border border-slate-200 font-mono leading-relaxed focus:outline-none focus:border-blue-500"
            />
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setReportModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
              >
                关闭
              </button>
              <button
                type="button"
                disabled={savingReport}
                onClick={handleSaveRecReport}
                className="px-4 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
              >
                {savingReport ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                保存至推荐记录
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Recycle Bin Modal */}
      <Modal
        open={trashOpen}
        onClose={() => setTrashOpen(false)}
        title="需求回收站"
        subtitle="软删除的需求保留在此，可一键恢复；彻底删除将同时清除磁盘上的关联附件"
        maxWidth="max-w-2xl"
      >
        {loadingTrash ? (
          <div className="py-8 text-center text-xs text-slate-400">加载回收站中...</div>
        ) : trashList.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">回收站为空</div>
        ) : (
          <div className="space-y-2.5">
            {trashList.map((d) => (
              <div
                key={d.id}
                className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">
                    {d.group_name ? `${d.group_name} · ` : ''}
                    {d.company_name}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                    删除于 {d.deleted_at} · {d.directions || '无方向描述'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={async () => {
                      await api.restoreDemand(d.id);
                      toast('success', `已恢复需求「${d.company_name}」`);
                      setTrashList((prev) => prev.filter((x) => x.id !== d.id));
                      await load();
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-medium hover:bg-emerald-100 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复
                  </button>
                  <button
                    onClick={async () => {
                      if (!confirm(`确定彻底清除「${d.company_name}」及其所有附件？此操作不可恢复！`)) return;
                      await api.permanentDeleteDemand(d.id);
                      toast('info', '已彻底清理该需求');
                      setTrashList((prev) => prev.filter((x) => x.id !== d.id));
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[11px] font-medium hover:bg-rose-100"
                  >
                    彻底删除
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
