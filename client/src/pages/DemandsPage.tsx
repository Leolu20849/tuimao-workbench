import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Download,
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
  X,
  FileSpreadsheet,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { api } from '../lib/api';
import { DEGREES, PRIORITIES, REC_STAGES, type Demand, type DemandImportPreview } from '../types';
import {
  CardListSkeleton,
  EmptyState,
  Modal,
  PriorityBadge,
  SlideOver,
  formatPriorityLabel,
  useToast,
} from '../components/ui';

const DEMAND_FIELD_LABELS: Record<string, string> = {
  start_time: '启动时间',
  demand_year: '所属年份',
  group_name: '所属集团',
  direct_unit: '直属单位',
  job_title: '岗位名称',
  job_level: '职位层级',
  business_field: '业务领域',
  priority: '优先级',
  directions: '需求方向/岗位关键词',
  job_responsibilities: '职责描述',
  requirements: '能力要求',
  salary_text: '岗位薪酬',
  hard_requirements_text: '硬性要求',
  location: '工作地点',
  province: '省份',
  city: '城市',
  headcount: '招聘人数',
  contact_person: '对接人',
  notes: '备注与保密/注意事项',
  talent_cc: 'CC',
  talent_bsh: 'BSH',
  talent_phd: '应届博士',
  talent_type: '专项类型',
  max_age: '年龄上限',
  min_age: '年龄下限',
  min_degree: '学历',
};

const DEMAND_TALENT_TYPES = ['BSH', 'CC青年', 'CC创新', '应届博士', '卓越工程师'] as const;

function demandLocationLabel(d: Pick<Demand, 'location' | 'province' | 'city'>): string {
  return (d.location || '').trim() || [d.province, d.city].filter(Boolean).join('');
}

function splitLocationToProvinceCity(location: string): { province: string; city: string } {
  const s = String(location || '').trim();
  if (!s) return { province: '', city: '' };
  const m = s.match(/^(.{2,10}?(?:省|自治区|特别行政区))([\s·,，]*)(.+)$/);
  if (m && m[3].trim()) return { province: m[1].trim(), city: m[3].trim() };
  return { province: '', city: s };
}

function formatAgeRequirement(minAge?: number | null, maxAge?: number | null): string {
  if (minAge && maxAge) return `${minAge}-${maxAge}岁`;
  if (minAge) return `≥${minAge}岁`;
  if (maxAge) return `≤${maxAge}岁`;
  return '';
}

function getCurrentYearMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}年${now.getMonth() + 1}月`;
}

export function DemandsPage({
  onOpenMatchDemand,
  initialDemandId,
  initialOpenImport,
  onConsumedQuickAction,
  onSelectDemandId,
}: {
  onOpenMatchDemand: (demandId: number) => void;
  initialDemandId?: number | null;
  initialOpenImport?: boolean;
  onConsumedQuickAction?: () => void;
  onSelectDemandId?: (id: number | null) => void;
}) {
  const { toast, confirm } = useToast();
  const [demands, setDemands] = useState<Demand[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const loadSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const [tab, setTab] = useState<'all' | 'non_special' | 'special' | 'gap'>('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Modals & SlideOver
  const [selectedDemand, setSelectedDemand] = useState<Demand | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<Partial<Demand>>({});
  const [savingEdit, setSavingEdit] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [creatingDemand, setCreatingDemand] = useState(false);
  const [aiModalOpen, setAiModalOpen] = useState(false);

  // Two-step Excel Import Modal state
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [importPreview, setImportPreview] = useState<DemandImportPreview | null>(null);
  const [importMode, setImportMode] = useState<'skip' | 'upsert'>('upsert');
  const [importingExcel, setImportingExcel] = useState(false);
  const [downloadingTemplate, setDownloadingTemplate] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);

  const [uploadingAtt, setUploadingAtt] = useState(false);
  const excelInputRef = useRef<HTMLInputElement>(null);
  const attInputRef = useRef<HTMLInputElement>(null);

  // Recycle Bin state
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashList, setTrashList] = useState<Demand[]>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);

  // Batch selection state
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchDeleting, setBatchDeleting] = useState(false);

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
    demand_year: String(new Date().getFullYear()),
    group_name: '',
    direct_unit: '',
    company_name: '',
    job_title: '',
    job_level: '',
    business_field: '',
    priority: '重点关注',
    directions: '',
    job_responsibilities: '',
    requirements: '',
    salary_text: '',
    hard_requirements_text: '',
    province: '',
    city: '',
    contact_person: '',
    notes: '',
    talent_cc: 0,
    talent_bsh: 0,
    talent_phd: 0,
    talent_type: '',
  });
  const [form, setForm] = useState<Partial<Demand>>(makeEmptyForm);

  // 300ms debounce search (immediate refresh when cleared)
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  const load = async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const list = await api.getDemands({
        category: tab === 'non_special' || tab === 'special' ? tab : 'all',
        priority: priorityFilter,
        q: debouncedQuery,
        only_gap: tab === 'gap',
      });
      if (seq !== loadSeqRef.current) return;
      setDemands(list);
    } catch (e: any) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(e.message || '加载失败');
      toast('error', e.message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedIds([]);
  }, [tab, priorityFilter, debouncedQuery]);

  useEffect(() => {
    setSelectedIds((prev) => prev.filter((id) => demands.some((d) => d.id === id)));
  }, [demands]);

  useEffect(() => {
    void load();
    return () => {
      loadSeqRef.current++;
    };
  }, [tab, priorityFilter, debouncedQuery]);

  // Deep link: auto-open demand drawer when initialDemandId changes
  useEffect(() => {
    if (initialDemandId && selectedDemand?.id !== initialDemandId) {
      void openDetail(initialDemandId, false);
    }
  }, [initialDemandId]);

  useEffect(() => {
    if (initialOpenImport) {
      setImportFile(null);
      setImportPreview(null);
      setImportModalOpen(true);
      onConsumedQuickAction?.();
    }
  }, [initialOpenImport]);

  const openDetail = async (id: number, syncHash = true) => {
    const seq = ++detailSeqRef.current;
    try {
      const detail = await api.getDemandDetail(id);
      if (seq !== detailSeqRef.current) return;
      setSelectedDemand(detail);
      setIsEditing(false);
      if (syncHash) onSelectDemandId?.(id);
    } catch (e: any) {
      if (seq !== detailSeqRef.current) return;
      toast('error', e.message);
    }
  };

  const closeDetail = () => {
    detailSeqRef.current++;
    setSelectedDemand(null);
    setIsEditing(false);
    onSelectDemandId?.(null);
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

  const handleToggleSelectAll = () => {
    if (demands.length === 0) return;
    if (selectedIds.length === demands.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(demands.map((d) => d.id));
    }
  };

  const handleToggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleDeleteDemand = async (d: Demand) => {
    const ok = await confirm({
      title: `将「${d.company_name}」移入回收站？`,
      description: '移入回收站后该职位将暂不参与匹配，可在右上角「回收站」随时恢复。',
      confirmLabel: '移入回收站',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteDemand(d.id);
      toast('info', '职位已移入回收站');
      if (selectedDemand?.id === d.id) closeDetail();
      setSelectedIds((prev) => prev.filter((id) => id !== d.id));
      await load();
    } catch (e: any) {
      toast('error', e.message || '删除失败');
    }
  };

  const handleBatchDelete = async () => {
    if (selectedIds.length === 0 || batchDeleting) return;
    const ids = [...selectedIds];
    const ok = await confirm({
      title: `将选中的 ${ids.length} 个职位移入回收站？`,
      description: '移入回收站后这些职位将暂不参与匹配，可在右上角「回收站」随时恢复。',
      confirmLabel: '批量移入回收站',
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await api.batchDeleteDemands(ids);
      toast('info', `已将 ${res.deletedCount} 个职位移入回收站`);
      if (selectedDemand && ids.includes(selectedDemand.id)) closeDetail();
      setSelectedIds([]);
      await load();
    } catch (e: any) {
      toast('error', e.message || '批量删除失败');
    } finally {
      setBatchDeleting(false);
    }
  };

  const startEditing = () => {
    if (!selectedDemand) return;
    const locParts = splitLocationToProvinceCity(selectedDemand.location || '');
    setEditForm({
      category: selectedDemand.category,
      start_time: selectedDemand.start_time,
      demand_year: selectedDemand.demand_year || '',
      group_name: selectedDemand.group_name,
      direct_unit: selectedDemand.direct_unit || '',
      company_name: selectedDemand.company_name,
      job_title: selectedDemand.job_title || '',
      job_level: selectedDemand.job_level || '',
      business_field: selectedDemand.business_field || '',
      priority: selectedDemand.priority,
      directions: selectedDemand.directions,
      job_responsibilities: selectedDemand.job_responsibilities || '',
      requirements: selectedDemand.requirements,
      salary_text: selectedDemand.salary_text || '',
      hard_requirements_text: selectedDemand.hard_requirements_text || '',
      province: selectedDemand.province || locParts.province,
      city: selectedDemand.city || locParts.city,
      headcount: selectedDemand.headcount ?? null,
      contact_person: selectedDemand.contact_person,
      notes: selectedDemand.notes,
      talent_cc: selectedDemand.talent_cc,
      talent_bsh: selectedDemand.talent_bsh,
      talent_phd: selectedDemand.talent_phd,
      talent_type: selectedDemand.talent_type || '',
      min_age: selectedDemand.min_age ?? null,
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
      toast('success', '职位详情与硬性条件已保存');
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleSelectExcelForPreview = async (file: File | null) => {
    if (!file) return;
    setImportFile(file);
    setImportPreview(null);
    setPreviewLoading(true);
    try {
      const preview = await api.previewDemandsImport(file);
      setImportPreview(preview);
      setImportMode(preview.toUpdate.length > 0 ? 'upsert' : 'skip');
    } catch (err: any) {
      toast('error', err.message || 'Excel 预览解析失败');
      setImportFile(null);
    } finally {
      setPreviewLoading(false);
      if (excelInputRef.current) excelInputRef.current.value = '';
    }
  };

  const handleConfirmExcelImport = async () => {
    if (!importFile || importingExcel) return;
    setImportingExcel(true);
    try {
      const res = await api.importDemandsExcel(importFile, importMode);
      const parts = [
        `解析 ${res.totalParsed} 条`,
        `新增 ${res.inserted} 条`,
        res.updated > 0 ? `增量更新 ${res.updated} 条` : '',
        res.skipped > 0 ? `跳过重复 ${res.skipped} 条` : '',
        res.unchanged > 0 ? `无变更 ${res.unchanged} 条` : '',
      ].filter(Boolean);
      toast('success', `职位列表导入完成：${parts.join('，')}`);
      setImportModalOpen(false);
      setImportFile(null);
      setImportPreview(null);
      await load();
    } catch (err: any) {
      toast('error', err.message || 'Excel 导入失败');
    } finally {
      setImportingExcel(false);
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
    if (creatingDemand) return;
    setCreatingDemand(true);
    try {
      const payload: Partial<Demand> = { ...form };
      if (!payload.min_degree) delete payload.min_degree;
      if (payload.min_age === null || payload.min_age === undefined) delete payload.min_age;
      if (payload.max_age === null || payload.max_age === undefined) delete payload.max_age;
      if (payload.headcount === null || payload.headcount === undefined) delete payload.headcount;
      await api.createDemand(payload);
      setCreateModalOpen(false);
      setForm(makeEmptyForm());
      toast('success', '职位已归档入库');
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setCreatingDemand(false);
    }
  };

  const handleDownloadTemplate = async () => {
    if (downloadingTemplate) return;
    setDownloadingTemplate(true);
    try {
      const { fileName } = await api.downloadDemandImportTemplate();
      toast('success', `标准岗位模板已下载：${fileName}`);
    } catch (err: any) {
      toast('error', err.message || '模板下载失败');
    } finally {
      setDownloadingTemplate(false);
    }
  };

  const handleExportDemandsExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      const { fileName } = await api.exportDemandsExcel();
      toast('success', `全部岗位已按标准双表导出：${fileName}`);
    } catch (err: any) {
      toast('error', err.message || '导出岗位 Excel 失败');
    } finally {
      setExportingExcel(false);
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
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">职位管理</h1>
          <p className="text-xs text-slate-500 mt-1">
            统一管理专项与非专项职位，支持全字段编辑、硬性条件精调、保密红线与数据导入导出
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={openTrash}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 transition-colors"
          >
            <Archive className="w-3.5 h-3.5" />
            回收站
          </button>
          <button
            onClick={() => void handleExportDemandsExcel()}
            disabled={exportingExcel}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
          >
            {exportingExcel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-600" />
            ) : (
              <Download className="w-3.5 h-3.5 text-blue-600" />
            )}
            导出数据
          </button>
          <button
            onClick={() => {
              setImportFile(null);
              setImportPreview(null);
              setImportModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-1.5 transition-colors"
          >
            <Upload className="w-3.5 h-3.5 text-emerald-600" />
            导入数据
          </button>
          <button
            onClick={() => setAiModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1.5 transition-colors"
          >
            <Sparkles className="w-3.5 h-3.5" />
            AI 贴图/文字建职位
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
              { key: 'all', label: '全部职位' },
              { key: 'non_special', label: '非专项职位' },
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
                {formatPriorityLabel(p)}
              </option>
            ))}
          </select>

          <div className="relative min-w-[240px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="实时搜集团、公司、技术方向、对接人..."
              className="w-full pl-8 pr-7 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700"
                aria-label="清空搜索"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {loadError && !loading && (
        <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex flex-wrap items-center justify-between gap-3">
          <span>职位列表加载失败：{loadError}</span>
          <button
            onClick={() => void load()}
            className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 font-medium hover:bg-rose-100"
          >
            重新加载
          </button>
        </div>
      )}

      {/* Demands List */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        {!loading && demands.length > 0 && (
          <div className="px-4 py-2.5 border-b border-slate-100 bg-slate-50/60 flex flex-wrap items-center justify-between gap-2 text-xs">
            <label className="flex items-center gap-2 text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                aria-label="全选当前列表职位"
                checked={demands.length > 0 && selectedIds.length === demands.length}
                ref={(el) => {
                  if (el) {
                    el.indeterminate = selectedIds.length > 0 && selectedIds.length < demands.length;
                  }
                }}
                onChange={handleToggleSelectAll}
                className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
              <span>
                全选当前列表（{demands.length}）
                {selectedIds.length > 0 && (
                  <span className="ml-1.5 text-blue-700 font-medium">已选 {selectedIds.length} 个</span>
                )}
              </span>
            </label>
            <button
              type="button"
              disabled={selectedIds.length === 0 || batchDeleting}
              onClick={() => void handleBatchDelete()}
              className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-600 font-medium hover:bg-rose-50 disabled:opacity-40 disabled:cursor-not-allowed inline-flex items-center gap-1.5 transition-colors"
            >
              {batchDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {batchDeleting ? '正在删除...' : `批量删除${selectedIds.length > 0 ? `（${selectedIds.length}）` : ''}`}
            </button>
          </div>
        )}
        {loading ? (
          <CardListSkeleton rows={5} />
        ) : demands.length === 0 ? (
          <EmptyState
            icon={<FileText className="w-5 h-5" />}
            title="当前筛选条件下暂无职位"
            description="点击「导入数据」可直接上传标准《专项》《非专项》表格并自动识别表头与硬性条件。"
            action={
              <button
                type="button"
                onClick={() => {
                  setImportFile(null);
                  setImportPreview(null);
                  setImportModalOpen(true);
                }}
                className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <Upload className="w-3.5 h-3.5" />
                导入数据
              </button>
            }
          />
        ) : (
          <div className="divide-y divide-slate-100">
            {demands.map((d) => {
              const checked = selectedIds.includes(d.id);
              return (
              <div
                key={d.id}
                onClick={() => openDetail(d.id)}
                className={`p-4 cursor-pointer transition-colors flex flex-col lg:flex-row lg:items-center justify-between gap-3 ${
                  checked ? 'bg-blue-50/40 hover:bg-blue-50/70' : 'hover:bg-slate-50/80'
                }`}
              >
                <div className="shrink-0 pt-0.5 lg:pt-0" onClick={(e) => e.stopPropagation()}>
                  <input
                    type="checkbox"
                    aria-label={`选择职位 ${d.job_title || d.company_name}`}
                    checked={checked}
                    onChange={() => handleToggleSelectOne(d.id)}
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    {d.job_title ? (
                      <span className="text-sm font-semibold text-slate-900">
                        {d.job_title}
                        <span className="mx-1.5 text-slate-300 font-normal">|</span>
                        <span className="font-medium text-slate-700">{d.company_name}</span>
                      </span>
                    ) : (
                      <span className="text-sm font-semibold text-slate-900">
                        {d.group_name ? `${d.group_name} · ` : ''}
                        {d.company_name}
                      </span>
                    )}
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
                        {d.talent_type && (
                          <span className="px-1.5 py-0.5 text-[10px] font-semibold rounded bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                            {d.talent_type}
                          </span>
                        )}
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

                  {(d.direct_unit || d.group_name || d.job_level || d.business_field) && (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-500">
                      {d.direct_unit && <span>直属单位：{d.direct_unit}</span>}
                      {d.group_name && <span>集团：{d.group_name}</span>}
                      {d.job_level && (
                        <span className="px-1.5 py-0.5 rounded bg-violet-50 text-violet-700 border border-violet-100 font-medium">
                          {d.job_level}
                        </span>
                      )}
                      {d.business_field && (
                        <span className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-100 font-medium">
                          {d.business_field}
                        </span>
                      )}
                    </div>
                  )}

                  <p className="text-xs text-slate-700 line-clamp-2 leading-relaxed">
                    {d.directions ? (
                      <>
                        <span className="text-slate-400">专业方向：</span>
                        {d.directions}
                      </>
                    ) : (
                      '暂无专业方向描述'
                    )}
                  </p>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
                    {demandLocationLabel(d) && (
                      <span className="inline-flex items-center gap-1">
                        <MapPin className="w-3 h-3" /> {demandLocationLabel(d)}
                      </span>
                    )}
                    {d.headcount != null && (
                      <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                        <Users className="w-3 h-3" /> 需求 {d.headcount} 人
                      </span>
                    )}
                    {d.min_degree && <span>学历：{d.min_degree}</span>}
                    {formatAgeRequirement(d.min_age, d.max_age) && (
                      <span className="text-slate-600 font-medium">
                        {formatAgeRequirement(d.min_age, d.max_age)}
                      </span>
                    )}
                    {d.contact_person && (
                      <span className="inline-flex items-center gap-1">
                        <User className="w-3 h-3" /> 对接：{d.contact_person}
                      </span>
                    )}
                    {d.start_time && <span>启动：{d.start_time}</span>}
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
                    人才库检索
                  </button>
                  <button
                    onClick={() => void handleDeleteDemand(d)}
                    title="移入回收站"
                    aria-label={`删除职位 ${d.job_title || d.company_name}`}
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>

      {/* AI Paste Demand Modal */}
      <Modal
        open={aiModalOpen}
        onClose={() => {
          if (!aiParsing) setAiModalOpen(false);
        }}
        title="AI 智能解析职位需求"
        subtitle="将微信需求文字粘贴至此处，或直接按 Cmd+V 粘贴客户聊天截图，自动提取全部字段与保密红线"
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
              disabled={aiParsing}
              onClick={() => setAiModalOpen(false)}
              className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 disabled:opacity-50"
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
        title="新建职位"
        subtitle="保存时系统将自动识别年龄、学历、海外年限、QS/985/211 与保密脱敏红线"
      >
        <form onSubmit={handleCreateSubmit} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">职位分类</label>
              <select
                value={form.category}
                onChange={(e) => setForm({ ...form, category: e.target.value as any })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="non_special">非专项职位</option>
                <option value="special">新专项职位</option>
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
                    {formatPriorityLabel(p)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">所属年份</label>
              <input
                value={form.demand_year || ''}
                onChange={(e) => setForm({ ...form, demand_year: e.target.value })}
                placeholder={`如 ${new Date().getFullYear()}`}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">招聘公司 *</label>
              <input
                required
                value={form.company_name || ''}
                onChange={(e) => setForm({ ...form, company_name: e.target.value })}
                placeholder="如 南网电算 / 研究院"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">岗位名称</label>
              <input
                value={form.job_title || ''}
                onChange={(e) => setForm({ ...form, job_title: e.target.value })}
                placeholder="如 首席科学家 / 高级工程师"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">岗位薪酬</label>
              <input
                value={form.salary_text || ''}
                onChange={(e) => setForm({ ...form, salary_text: e.target.value })}
                placeholder="如 60-100万/年 / 面议"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">职位层级</label>
              <input
                value={form.job_level || ''}
                onChange={(e) => setForm({ ...form, job_level: e.target.value })}
                placeholder="如 高层次 / 领军 / 骨干"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">直属单位（可选）</label>
              <input
                value={form.direct_unit || ''}
                onChange={(e) => setForm({ ...form, direct_unit: e.target.value })}
                placeholder="如 安全工程研究院"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          {form.category === 'special' && (
            <div className="flex flex-wrap items-center gap-5 px-3.5 py-2.5 rounded-xl bg-indigo-50/60 border border-indigo-100 text-xs">
              <label className="flex items-center gap-2 font-medium text-indigo-900">
                需求人才类型：
                <select
                  value={form.talent_type || ''}
                  onChange={(e) => setForm({ ...form, talent_type: e.target.value })}
                  className="px-2.5 py-1.5 text-xs rounded-lg border border-indigo-200 bg-white text-slate-800"
                >
                  <option value="">请选择（可不选）</option>
                  {DEMAND_TALENT_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {type}
                    </option>
                  ))}
                </select>
              </label>
              <span className="font-medium text-indigo-900">专项标签：</span>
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

          <div className="grid grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">工作地点（省份）</label>
              <input
                value={form.province || ''}
                onChange={(e) => setForm({ ...form, province: e.target.value })}
                placeholder="如 山东省"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">工作地点（城市）</label>
              <input
                value={form.city || ''}
                onChange={(e) => setForm({ ...form, city: e.target.value })}
                placeholder="如 青岛市"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">需求人数</label>
              <input
                type="number"
                min={1}
                value={form.headcount ?? ''}
                onChange={(e) =>
                  setForm({ ...form, headcount: e.target.value ? Number(e.target.value) : null })
                }
                placeholder="如 2"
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

          {form.category === 'special' && (
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">需求方向 / 岗位关键词</label>
              <textarea
                rows={2}
                value={form.directions || ''}
                onChange={(e) => setForm({ ...form, directions: e.target.value })}
                placeholder="人工智能、大模型、新型电力系统、储能..."
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">职责描述</label>
            <textarea
              rows={2}
              value={form.job_responsibilities || ''}
              onChange={(e) => setForm({ ...form, job_responsibilities: e.target.value })}
              placeholder="岗位主要工作职责、项目交付目标等..."
              className="w-full p-3 text-xs rounded-xl border border-slate-200"
            />
          </div>

          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
            <div className="text-[11px] font-semibold text-slate-700">硬性要求（学历、年龄、院校、年限）与能力要求</div>
            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">学历</label>
                <select
                  value={form.min_degree || ''}
                  onChange={(e) => setForm({ ...form, min_degree: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                >
                  <option value="">自动识别 / 不限</option>
                  {DEGREES.map((deg) => (
                    <option key={deg} value={deg}>
                      {deg}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">年龄下限（岁）</label>
                <input
                  type="number"
                  value={form.min_age ?? ''}
                  onChange={(e) =>
                    setForm({ ...form, min_age: e.target.value ? Number(e.target.value) : null })
                  }
                  placeholder="如 30"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">年龄上限（岁）</label>
                <input
                  type="number"
                  value={form.max_age ?? ''}
                  onChange={(e) =>
                    setForm({ ...form, max_age: e.target.value ? Number(e.target.value) : null })
                  }
                  placeholder="如 45"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">硬性要求说明（学历、年龄、院校、年限）</label>
              <textarea
                rows={2}
                value={form.hard_requirements_text || ''}
                onChange={(e) => setForm({ ...form, hard_requirements_text: e.target.value })}
                placeholder="如：博士学历，40岁以下，QS前100/985院校，3年以上海外科研或工作经验..."
                className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">能力要求</label>
              <textarea
                rows={2}
                value={form.requirements || ''}
                onChange={(e) => setForm({ ...form, requirements: e.target.value })}
                placeholder="专业能力、项目经验、技术栈及成果要求..."
                className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">备注与保密/注意事项</label>
            <textarea
              rows={2}
              value={form.notes || ''}
              onChange={(e) => setForm({ ...form, notes: e.target.value })}
              placeholder="如：信息保密、不得发布至公开平台、目标寻访公司、无集团补贴等"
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
              disabled={creatingDemand}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {creatingDemand && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              保存入库
            </button>
          </div>
        </form>
      </Modal>

      {/* Two-Step Excel Ledger Import Preview Modal */}
      <Modal
        open={importModalOpen}
        onClose={() => !importingExcel && !previewLoading && setImportModalOpen(false)}
        title="导入数据（预览与增量确认）"
        subtitle="支持最新《专项》《非专项》标准双表模板（含专项类型、所属年份、职责描述、能力要求、岗位薪酬、硬性要求等），同时兼容历史台账格式"
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4 text-xs">
          <input
            ref={excelInputRef}
            type="file"
            accept=".xlsx,.xls,.csv"
            onChange={(e) => void handleSelectExcelForPreview(e.target.files?.[0] || null)}
            className="hidden"
          />

          {/* Step 1: File Picker / Dropzone */}
          {!importPreview ? (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
                <div className="text-[11px] text-emerald-900">
                  <span className="font-semibold">标准岗位模板（专项 + 非专项双表）：</span>
                  专项包含 BSH/CC青年/CC创新/应届博士/卓越工程师 及需求方向关键词，非专项包含 12 项标准字段，下载填写后即可一键导入。
                </div>
                <button
                  type="button"
                  disabled={downloadingTemplate}
                  onClick={() => void handleDownloadTemplate()}
                  className="px-3 py-1.5 rounded-lg bg-white border border-emerald-300 text-emerald-800 text-[11px] font-medium hover:bg-emerald-50 disabled:opacity-50 inline-flex items-center gap-1.5 shrink-0"
                >
                  {downloadingTemplate ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                  )}
                  下载标准模板
                </button>
              </div>
              <div
                onClick={() => !previewLoading && excelInputRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  if (!previewLoading) {
                    void handleSelectExcelForPreview(e.dataTransfer.files?.[0] || null);
                  }
                }}
                className="border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50/70 hover:bg-blue-50/30 rounded-2xl p-10 text-center cursor-pointer transition-all"
              >
                {previewLoading ? (
                  <div className="flex flex-col items-center gap-2.5">
                    <Loader2 className="w-8 h-8 text-blue-600 animate-spin" />
                    <p className="text-xs font-semibold text-slate-800">
                      正在解析工作表结构并比对现有职位列表差异...
                    </p>
                    <p className="text-[11px] text-slate-400">{importFile?.name}</p>
                  </div>
                ) : (
                  <div className="flex flex-col items-center gap-2">
                    <FileSpreadsheet className="w-8 h-8 text-emerald-600" />
                    <p className="text-xs font-semibold text-slate-800">
                      点击选择或拖拽 Excel 职位列表文件（.xlsx / .xls）
                    </p>
                    <p className="text-[11px] text-slate-400">
                      自动识别标准岗位模板与《非专项》《新专项》表头，导入前可完整核对差异
                    </p>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* Step 2: Preview Summary & Mode Confirmation */
            <div className="space-y-4">
              {/* File header & re-select */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
                <div className="flex items-center gap-2 min-w-0">
                  <FileSpreadsheet className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span className="font-semibold text-slate-900 truncate">{importFile?.name}</span>
                  <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                    共解析 {importPreview.totalParsed} 条
                  </span>
                </div>
                <button
                  type="button"
                  disabled={importingExcel}
                  onClick={() => {
                    setImportPreview(null);
                    setImportFile(null);
                  }}
                  className="text-[11px] text-blue-600 hover:underline font-medium"
                >
                  重新选择文件
                </button>
              </div>

              {/* Detected Sheets Meta */}
              {importPreview.sheets.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-600">识别到的工作表与表头映射</div>
                  <div className="flex flex-wrap gap-2">
                    {importPreview.sheets.map((sh) => (
                      <div
                        key={sh.sheetName}
                        className="px-3 py-1.5 rounded-xl bg-white border border-slate-200/90 text-[11px] flex items-center gap-2"
                      >
                        <span className="font-semibold text-slate-800">{sh.sheetName}</span>
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-medium">
                          {sh.category === 'special' ? '新专项' : '非专项'}
                        </span>
                        <span className="text-slate-400 tabular-nums">
                          {sh.parsedCount} 行 · {Object.keys(sh.mappedColumns || {}).length} 列匹配
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Diff Summary Cards */}
              <div className="grid grid-cols-3 gap-3">
                <div className="p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80">
                  <div className="text-[11px] text-emerald-700 font-medium">将新增职位</div>
                  <div className="text-2xl font-bold text-emerald-800 tabular-nums mt-1">
                    {importPreview.toCreate.length}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-blue-50/70 border border-blue-200/80">
                  <div className="text-[11px] text-blue-700 font-medium">存在字段变更（可更新）</div>
                  <div className="text-2xl font-bold text-blue-800 tabular-nums mt-1">
                    {importPreview.toUpdate.length}
                  </div>
                </div>
                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80">
                  <div className="text-[11px] text-slate-500 font-medium">与当前台账完全一致（无变更）</div>
                  <div className="text-2xl font-bold text-slate-700 tabular-nums mt-1">
                    {importPreview.unchanged.length}
                  </div>
                </div>
              </div>

              {/* Warnings */}
              {importPreview.warnings.length > 0 && (
                <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200 text-[11px] text-amber-900 space-y-1 max-h-28 overflow-y-auto">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                    解析提示（{importPreview.warnings.length}）
                  </div>
                  {importPreview.warnings.map((w, idx) => (
                    <div key={idx} className="text-amber-800">
                      • {w}
                    </div>
                  ))}
                </div>
              )}

              {/* Preview Changes Table */}
              {(importPreview.toCreate.length > 0 || importPreview.toUpdate.length > 0) && (
                <div className="rounded-xl border border-slate-200/80 overflow-hidden max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {importPreview.toCreate.slice(0, 12).map((row, idx) => (
                    <div key={`create-${idx}`} className="px-3.5 py-2 flex items-center justify-between gap-3 bg-white">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {row.job_title ? `${row.job_title} · ` : ''}
                          {row.company_name}
                          {(row.province || row.city) && (
                            <span className="ml-1.5 font-normal text-slate-400 text-[11px]">
                              {[row.province, row.city].filter(Boolean).join('')}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">{row.directions || '—'}</div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold shrink-0">
                        新增
                      </span>
                    </div>
                  ))}
                  {importPreview.toUpdate.slice(0, 12).map((u) => (
                    <div key={`upd-${u.existingId}`} className="px-3.5 py-2 flex items-center justify-between gap-3 bg-blue-50/25">
                      <div className="min-w-0">
                        <div className="font-semibold text-slate-900 truncate">
                          {u.incoming?.job_title ? `${u.incoming.job_title} · ` : ''}
                          {u.company_name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          变更字段：{u.changedFields.map((f) => DEMAND_FIELD_LABELS[f] || f).join('、')}
                        </div>
                      </div>
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 text-[10px] font-semibold shrink-0">
                        {importMode === 'upsert' ? '增量更新' : '将跳过'}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Import Mode Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setImportMode('upsert')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    importMode === 'upsert'
                      ? 'bg-blue-50/70 border-blue-400 ring-1 ring-blue-200'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-900">增量更新（Upsert · 推荐）</span>
                    {importMode === 'upsert' && <CheckCircle2 className="w-4 h-4 text-blue-600" />}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    新增 {importPreview.toCreate.length} 条，并同步更新 {importPreview.toUpdate.length} 条已有职位的最新优先级、要求与对接人
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => setImportMode('skip')}
                  className={`p-3 rounded-xl border text-left transition-all ${
                    importMode === 'skip'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="font-semibold">跳过重复（仅新增）</span>
                    {importMode === 'skip' && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                  </div>
                  <p className={`text-[11px] mt-1 ${importMode === 'skip' ? 'text-slate-300' : 'text-slate-500'}`}>
                    仅导入 {importPreview.toCreate.length} 条全新职位，已存在记录全部保持现有数据不变
                  </p>
                </button>
              </div>

              {/* Confirm Actions */}
              <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  disabled={importingExcel}
                  onClick={() => setImportModalOpen(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 text-slate-600 font-medium hover:bg-slate-50"
                >
                  取消
                </button>
                <button
                  type="button"
                  disabled={importingExcel || importPreview.totalParsed === 0}
                  onClick={handleConfirmExcelImport}
                  className="px-4 py-2 rounded-xl bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-1.5"
                >
                  {importingExcel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                  {importingExcel ? '正在事务落库...' : '确认提交导入'}
                </button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      {/* Demand Detail SlideOver */}
      <SlideOver
        open={Boolean(selectedDemand)}
        onClose={closeDetail}
        title={
          selectedDemand
            ? selectedDemand.job_title
              ? `${selectedDemand.job_title} · ${selectedDemand.company_name}`
              : `${selectedDemand.group_name ? selectedDemand.group_name + ' · ' : ''}${selectedDemand.company_name}`
            : ''
        }
        subtitle={
          selectedDemand
            ? `${selectedDemand.category === 'special' ? '新专项职位' : '非专项职位'} · ${demandLocationLabel(selectedDemand) || '地点待定'} · 对接人：${selectedDemand.contact_person || '未填'}`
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
                      closeDetail();
                      onOpenMatchDemand(id);
                    }}
                    className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700"
                  >
                    人才库检索
                  </button>
                  <button
                    onClick={() => void handleDeleteDemand(selectedDemand)}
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
                <label className="block text-[11px] font-medium text-slate-600 mb-1">职位分类</label>
                <select
                  value={editForm.category || 'non_special'}
                  onChange={(e) => setEditForm({ ...editForm, category: e.target.value as any })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
                >
                  <option value="non_special">非专项职位</option>
                  <option value="special">新专项职位</option>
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
                      {formatPriorityLabel(p)}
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

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">直属单位</label>
                <input
                  value={editForm.direct_unit || ''}
                  onChange={(e) => setEditForm({ ...editForm, direct_unit: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">所属集团</label>
                <input
                  value={editForm.group_name || ''}
                  onChange={(e) => setEditForm({ ...editForm, group_name: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">单位名称 *</label>
                <input
                  required
                  value={editForm.company_name || ''}
                  onChange={(e) => setEditForm({ ...editForm, company_name: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">岗位名称</label>
                <input
                  value={editForm.job_title || ''}
                  onChange={(e) => setEditForm({ ...editForm, job_title: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">所属年份</label>
                <input
                  value={editForm.demand_year || ''}
                  onChange={(e) => setEditForm({ ...editForm, demand_year: e.target.value })}
                  placeholder="如 2026"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">岗位薪酬</label>
                <input
                  value={editForm.salary_text || ''}
                  onChange={(e) => setEditForm({ ...editForm, salary_text: e.target.value })}
                  placeholder="如 60-100万/年 / 面议"
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
            </div>

            {editForm.category === 'special' && (
              <div className="flex flex-wrap items-center gap-5 px-3.5 py-2.5 rounded-xl bg-indigo-50/60 border border-indigo-100 text-xs">
                <label className="flex items-center gap-2 font-medium text-indigo-900">
                  需求人才类型：
                  <select
                    value={editForm.talent_type || ''}
                    onChange={(e) => setEditForm({ ...editForm, talent_type: e.target.value })}
                    className="px-2.5 py-1.5 text-xs rounded-lg border border-indigo-200 bg-white text-slate-800"
                  >
                    <option value="">请选择（可不选）</option>
                    {DEMAND_TALENT_TYPES.map((type) => (
                      <option key={type} value={type}>
                        {type}
                      </option>
                    ))}
                  </select>
                </label>
                <span className="font-medium text-indigo-900">专项标签：</span>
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

            <div className="grid grid-cols-4 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">工作地点（省份）</label>
                <input
                  value={editForm.province || ''}
                  onChange={(e) => setEditForm({ ...editForm, province: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">工作地点（城市）</label>
                <input
                  value={editForm.city || ''}
                  onChange={(e) => setEditForm({ ...editForm, city: e.target.value })}
                  className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">需求人数</label>
                <input
                  type="number"
                  min={1}
                  value={editForm.headcount ?? ''}
                  onChange={(e) =>
                    setEditForm({ ...editForm, headcount: e.target.value ? Number(e.target.value) : null })
                  }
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">需求方向 / 岗位关键词</label>
              <textarea
                rows={2}
                value={editForm.directions || ''}
                onChange={(e) => setEditForm({ ...editForm, directions: e.target.value })}
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">职责描述</label>
              <textarea
                rows={3}
                value={editForm.job_responsibilities || ''}
                onChange={(e) => setEditForm({ ...editForm, job_responsibilities: e.target.value })}
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">能力要求</label>
              <textarea
                rows={3}
                value={editForm.requirements || ''}
                onChange={(e) => setEditForm({ ...editForm, requirements: e.target.value })}
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">硬性要求（学历、年龄、院校、年限）</label>
              <textarea
                rows={2}
                value={editForm.hard_requirements_text || ''}
                onChange={(e) => setEditForm({ ...editForm, hard_requirements_text: e.target.value })}
                className="w-full p-3 text-xs rounded-xl border border-slate-200"
              />
            </div>

            {/* Structured Hard Rules Editor */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/80 space-y-3">
              <div className="text-[11px] font-semibold text-slate-700">硬性条件规则精调（人工修改后切换优先级不会被覆写）</div>
              <div className="grid grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">年龄下限（岁）</label>
                  <input
                    type="number"
                    value={editForm.min_age ?? ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, min_age: e.target.value ? Number(e.target.value) : null })
                    }
                    placeholder="如 30"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">年龄上限（岁）</label>
                  <input
                    type="number"
                    value={editForm.max_age ?? ''}
                    onChange={(e) =>
                      setEditForm({ ...editForm, max_age: e.target.value ? Number(e.target.value) : null })
                    }
                    placeholder="如 45"
                    className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">学历</label>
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
                开启保密 / 脱敏红线（触达话术自动隐藏公司名，职位列表高亮提示）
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">备注与注意事项</label>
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
                        if (selectedDemand.priority === p) return;
                        try {
                          const updated = await api.updateDemand(selectedDemand.id, { priority: p });
                          setSelectedDemand((prev) =>
                            prev && prev.id === updated.id ? { ...prev, ...updated } : prev
                          );
                          toast('success', `优先级已切换为「${formatPriorityLabel(p)}」`);
                          await load();
                        } catch (e: any) {
                          toast('error', e.message || '优先级更新失败');
                        }
                      }}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                        selectedDemand.priority === p
                          ? 'bg-slate-900 text-white border-slate-900'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {formatPriorityLabel(p)}
                    </button>
                  ))}
                </div>
              </div>

              {/* Standard Position Basic Info */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-900">岗位基本信息</h4>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {[
                    { label: '所属集团', value: selectedDemand.group_name },
                    { label: '招聘公司', value: selectedDemand.company_name },
                    { label: '直属单位', value: selectedDemand.direct_unit },
                    {
                      label: '专项类型',
                      value: selectedDemand.category === 'special' ? selectedDemand.talent_type : '',
                    },
                    { label: '所属年份', value: selectedDemand.demand_year || selectedDemand.start_time },
                    { label: '岗位名称', value: selectedDemand.job_title },
                    { label: '岗位薪酬', value: selectedDemand.salary_text },
                    { label: '职位层级', value: selectedDemand.job_level },
                    { label: '业务领域', value: selectedDemand.business_field },
                    {
                      label: '工作地点',
                      value:
                        [selectedDemand.province, selectedDemand.city].filter(Boolean).join('') ||
                        selectedDemand.location,
                    },
                    {
                      label: '招聘人数',
                      value: selectedDemand.headcount != null ? `${selectedDemand.headcount} 人` : '',
                    },
                    { label: '学历', value: selectedDemand.min_degree },
                    {
                      label: '年龄',
                      value: formatAgeRequirement(selectedDemand.min_age, selectedDemand.max_age),
                    },
                    { label: '对接人', value: selectedDemand.contact_person },
                  ]
                    .filter((item) => item.value)
                    .map((item) => (
                      <div
                        key={item.label}
                        className="flex items-baseline gap-2 px-3 py-2 rounded-xl bg-slate-50/80 border border-slate-100"
                      >
                        <span className="text-[11px] text-slate-400 shrink-0">{item.label}</span>
                        <span className="text-slate-800 font-medium break-all">{item.value}</span>
                      </div>
                    ))}
                </div>
              </div>

              {/* Structured Hard Rules Summary */}
              {(selectedDemand.min_age ||
                selectedDemand.max_age ||
                selectedDemand.min_degree ||
                selectedDemand.min_work_years ||
                selectedDemand.min_overseas_years ||
                selectedDemand.salary_max ||
                selectedDemand.school_requirement) && (
                <div className="flex flex-wrap gap-1.5">
                  {formatAgeRequirement(selectedDemand.min_age, selectedDemand.max_age) && (
                    <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-700 text-[11px] font-medium">
                      年龄 {formatAgeRequirement(selectedDemand.min_age, selectedDemand.max_age)}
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
                {selectedDemand.directions && (
                  <div>
                    <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                      需求方向 / 岗位关键词
                    </h4>
                    <p className="text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                      {selectedDemand.directions}
                    </p>
                  </div>
                )}
                {selectedDemand.job_responsibilities && (
                  <div>
                    <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">职责描述</h4>
                    <p className="text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                      {selectedDemand.job_responsibilities}
                    </p>
                  </div>
                )}
                <div>
                  <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">能力要求</h4>
                  <p className="text-slate-800 whitespace-pre-wrap leading-relaxed bg-slate-50/70 p-3 rounded-xl border border-slate-100">
                    {selectedDemand.requirements || '暂无'}
                  </p>
                </div>
                {selectedDemand.hard_requirements_text && (
                  <div>
                    <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                      硬性要求（学历、年龄、院校、年限）
                    </h4>
                    <p className="text-slate-800 whitespace-pre-wrap leading-relaxed bg-blue-50/40 p-3 rounded-xl border border-blue-100">
                      {selectedDemand.hard_requirements_text}
                    </p>
                  </div>
                )}
                {selectedDemand.notes && (
                  <div>
                    <h4 className="text-[11px] font-semibold text-slate-400 uppercase tracking-wider mb-1">
                      备注与保密/注意事项
                    </h4>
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
                    职位需求文档附件（上传后自动 AI 提炼并参与匹配）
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
                    可将职位表中的 Word / PDF / Excel 需求文档拖入此处，AI 自动提取细分岗位纳入人岗匹配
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
                              try {
                                await api.deleteDemandAttachment(selectedDemand.id, att.id);
                                toast('info', '附件已删除并刷新摘要');
                                await openDetail(selectedDemand.id);
                                await load();
                              } catch (e: any) {
                                toast('error', e.message || '附件删除失败');
                              }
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
                    尚无推荐记录，点击右上角「人才库检索」快速匹配存量候选人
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
                              const nextStage = e.target.value;
                              try {
                                await api.updateRecommendationStage(rec.id, nextStage);
                                toast('success', `推荐进展已更新为「${nextStage}」`);
                                await openDetail(selectedDemand.id);
                                await load();
                              } catch (err: any) {
                                toast('error', err.message || '推荐进展更新失败');
                                await openDetail(selectedDemand.id);
                              }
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
        title="职位回收站"
        subtitle="软删除的职位保留在此，可一键恢复；彻底删除将同时清除磁盘上的关联附件"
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
                      toast('success', `已恢复职位「${d.company_name}」`);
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
                      const ok = await confirm({
                        title: `彻底清除「${d.company_name}」？`,
                        description: '将同时永久删除其全部附件文件与关联记录，此操作不可恢复。',
                        confirmLabel: '确认彻底清除',
                        danger: true,
                      });
                      if (!ok) return;
                      await api.permanentDeleteDemand(d.id);
                      toast('info', '已彻底清理该职位');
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
