import React, { useEffect, useRef, useState } from 'react';
import {
  Search,
  Upload,
  Plus,
  Sparkles,
  MessageSquare,
  FileText,
  Send,
  Trash2,
  Loader2,
  Copy,
  Check,
  Image as ImageIcon,
  ShieldAlert,
  FileWarning,
  Pencil,
  Save,
  MapPin,
  Phone,
  Mail,
  Archive,
  RotateCcw,
  GraduationCap,
  StickyNote,
  UserPlus,
  AlertTriangle,
  X,
  CalendarClock,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  CANDIDATE_STATUSES,
  DEGREES,
  REC_STAGES,
  SCHOOL_TAG_OPTIONS,
  TALENT_TYPE_OPTIONS,
  type Candidate,
  type ConflictItem,
  type Demand,
  type DuplicateMatch,
  type EducationEntry,
  type NLHardFilters,
  type NLSearchResponse,
  type PendingDuplicateResume,
  type SuggestedFollowUpTask,
} from '../types';
import { Modal, SchoolTag, SlideOver, StatusBadge } from '../components/ui';

export function CandidatesPage({
  onOpenMatchCandidate,
  toast,
}: {
  onOpenMatchCandidate: (candidateId: number) => void;
  toast: (type: 'success' | 'error' | 'info', msg: string) => void;
}) {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [demands, setDemands] = useState<Demand[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('all');
  const [degreeFilter, setDegreeFilter] = useState('all');
  const [schoolTagFilter, setSchoolTagFilter] = useState('all');
  const [query, setQuery] = useState('');

  // AI Natural Language Search state
  const [nlQuery, setNlQuery] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlResult, setNlResult] = useState<NLSearchResponse | null>(null);

  // Modals & SlideOver
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<Partial<Candidate>>({});
  const [editSkillsText, setEditSkillsText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [parsingResumes, setParsingResumes] = useState(false);
  const [pasteResumeText, setPasteResumeText] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Deduplication conflict queue modal (works for both manual create & batch resume upload)
  const [dupQueue, setDupQueue] = useState<
    Array<{
      mode: 'manual' | 'resume';
      file: string;
      parsed: Partial<Candidate>;
      matches: DuplicateMatch[];
    }>
  >([]);
  const [resolvingDup, setResolvingDup] = useState(false);

  // Anti-collision conflict modal for recommending from drawer
  const [conflictModal, setConflictModal] = useState<{
    candidateId: number;
    demandId: number;
    demandLabel: string;
    conflicts: ConflictItem[];
  } | null>(null);
  const [forcingRec, setForcingRec] = useState(false);

  // Recycle Bin state
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashList, setTrashList] = useState<Candidate[]>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);

  // Screenshot Lightbox Modal
  const [lightboxSrc, setLightboxSrc] = useState<string | null>(null);

  // WeChat quick update inside drawer (with parsed confirmation + follow-up task linkage)
  const [wxText, setWxText] = useState('');
  const [wxImage, setWxImage] = useState('');
  const [wxChannel, setWxChannel] = useState('微信');
  const [wxLoading, setWxLoading] = useState(false);
  const [wxPending, setWxPending] = useState<{
    parsed: any;
    createTask: boolean;
    taskTitle: string;
    taskDueAt: string;
    taskType: SuggestedFollowUpTask['task_type'];
    taskPriority: 'high' | 'normal' | 'low';
  } | null>(null);
  const [wxCommitting, setWxCommitting] = useState(false);

  // Outreach & Report tools inside drawer
  const [toolDemandId, setToolDemandId] = useState<number | ''>('');
  const [toolHintError, setToolHintError] = useState('');
  const [generatedOutput, setGeneratedOutput] = useState<{
    kind: 'outreach' | 'report';
    demandId?: number;
    title: string;
    content: string;
    warning?: string;
  } | null>(null);
  const [savingReport, setSavingReport] = useState(false);
  const [toolLoading, setToolLoading] = useState(false);
  const [toolPhase, setToolPhase] = useState<'connecting' | 'thinking' | 'streaming'>('connecting');
  const [toolElapsed, setToolElapsed] = useState(0);
  const streamAbortRef = useRef<AbortController | null>(null);
  const [copiedKey, setCopiedKey] = useState('');

  const emptyForm: Partial<Candidate> = {
    name: '',
    status: '新入库',
    highest_degree: '博士',
    university: '',
    school_tags: [],
    work_years: null,
    overseas_years: null,
    gender: '',
    age: null,
    birth_year: null,
    education_history: [],
    expected_salary_min: null,
    expected_salary_max: null,
    expected_salary_text: '',
    talent_types: [],
    current_company: '',
    current_title: '',
    location: '',
    phone: '',
    email: '',
    wechat: '',
    skills: [],
    summary: '',
    notes: '',
  };
  const [form, setForm] = useState<Partial<Candidate>>(emptyForm);

  const load = async () => {
    setLoading(true);
    try {
      const list = await api.getCandidates({
        status: statusFilter,
        degree: degreeFilter,
        school_tag: schoolTagFilter,
        q: query,
      });
      setCandidates(list);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, [statusFilter, degreeFilter, schoolTagFilter]);

  useEffect(() => {
    api.getDemands().then((d) => setDemands(d.filter((x) => x.priority !== '已停止'))).catch(() => {});
  }, []);

  const copyText = (val: string, key: string, label: string) => {
    if (!val) return;
    navigator.clipboard.writeText(val);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey((prev) => (prev === key ? '' : prev)), 1600);
    toast('success', `已复制${label}`);
  };

  const openDetail = async (id: number) => {
    try {
      const detail = await api.getCandidateDetail(id);
      setSelected(detail);
      setIsEditing(false);
      setGeneratedOutput(null);
      setWxText('');
      setWxImage('');
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const openTrash = async () => {
    setTrashOpen(true);
    setLoadingTrash(true);
    try {
      const list = await api.getCandidatesTrash();
      setTrashList(list);
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setLoadingTrash(false);
    }
  };

  const startEditing = () => {
    if (!selected) return;
    setEditForm({
      name: selected.name,
      status: selected.status,
      highest_degree: selected.highest_degree,
      university: selected.university,
      school_tags: [...(selected.school_tags || [])],
      work_years: selected.work_years,
      overseas_years: selected.overseas_years,
      gender: selected.gender,
      age: selected.age,
      birth_year: selected.birth_year ?? null,
      education_history: (selected.education_history || []).map((e) => ({ ...e })),
      expected_salary_min: selected.expected_salary_min,
      expected_salary_max: selected.expected_salary_max,
      expected_salary_text: selected.expected_salary_text,
      talent_types: [...(selected.talent_types || [])],
      current_company: selected.current_company,
      current_title: selected.current_title,
      location: selected.location,
      phone: selected.phone,
      email: selected.email,
      wechat: selected.wechat,
      skills: [...(selected.skills || [])],
      summary: selected.summary,
      notes: selected.notes,
    });
    setEditSkillsText((selected.skills || []).join('、'));
    setIsEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selected) return;
    setSavingEdit(true);
    try {
      const skills = editSkillsText
        .split(/[,，、;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const eduList = (editForm.education_history || []).filter(
        (ed) => (ed.school && ed.school.trim()) || (ed.degree && ed.degree.trim())
      );
      await api.updateCandidate(selected.id, {
        ...editForm,
        skills,
        education_history: eduList,
      });
      toast('success', '候选人档案已保存并重算院校属性');
      await openDetail(selected.id);
      await load();
    } catch (err: any) {
      toast('error', err.message);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleResumeFiles = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setParsingResumes(true);
    try {
      const res = await api.parseResumes({ files: Array.from(files), onDuplicate: 'warn' });
      const msgs: string[] = [];
      if (res.created.length > 0) msgs.push(`新增 ${res.created.length} 份`);
      if (res.merged.length > 0) msgs.push(`合并 ${res.merged.length} 份`);
      if (res.duplicates.length > 0) msgs.push(`${res.duplicates.length} 份命中查重待确认`);
      if (res.errors.length > 0) msgs.push(`${res.errors.length} 份失败`);
      toast('success', `简历处理结果：${msgs.join('，') || '完成'}`);

      setUploadModalOpen(false);
      await load();

      if (res.duplicates.length > 0) {
        setDupQueue(
          res.duplicates.map((d: PendingDuplicateResume) => ({
            mode: 'resume',
            file: d.file,
            parsed: d.parsed,
            matches: d.matches,
          }))
        );
      } else if (res.created.length === 1) {
        await openDetail(res.created[0].id);
      }
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setParsingResumes(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleResumeTextParse = async () => {
    if (!pasteResumeText.trim()) return;
    setParsingResumes(true);
    try {
      const res = await api.parseResumes({ text: pasteResumeText, onDuplicate: 'warn' });
      setPasteResumeText('');
      setUploadModalOpen(false);
      await load();
      if (res.duplicates.length > 0) {
        setDupQueue(
          res.duplicates.map((d: PendingDuplicateResume) => ({
            mode: 'resume',
            file: d.file,
            parsed: d.parsed,
            matches: d.matches,
          }))
        );
        toast('info', '检测到重复候选人，请选择合并更新、跳过或新建');
      } else if (res.created[0]) {
        toast('success', `已解析入库「${res.created[0].name}」`);
        await openDetail(res.created[0].id);
      }
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setParsingResumes(false);
    }
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const created = await api.createCandidate({ ...form, onDuplicate: 'warn' });
      setCreateModalOpen(false);
      setForm(emptyForm);
      toast('success', `候选人「${created.name}」已建档`);
      await load();
    } catch (err: any) {
      if (err instanceof ApiError && err.status === 409 && err.data?.duplicateWarning) {
        setDupQueue([
          {
            mode: 'manual',
            file: '手动建档',
            parsed: { ...form },
            matches: err.data.matches || [],
          },
        ]);
      } else {
        toast('error', err.message);
      }
    }
  };

  const handleResolveDup = async (action: 'merge' | 'skip' | 'create', targetId?: number) => {
    const current = dupQueue[0];
    if (!current) return;
    setResolvingDup(true);
    try {
      if (current.mode === 'manual') {
        if (action === 'skip') {
          toast('info', '已跳过重复建档');
        } else {
          const res = await api.createCandidate({
            ...current.parsed,
            onDuplicate: action,
            mergeTargetId: targetId,
          });
          setCreateModalOpen(false);
          setForm(emptyForm);
          if (action === 'merge') {
            toast('success', `已合并更新至「${res.candidate?.name || current.parsed.name}」（保留原历史跟进）`);
          } else {
            toast('success', `已新建候选人「${res.name || current.parsed.name}」`);
          }
        }
      } else {
        const res = await api.resolveDuplicateCandidate({
          action,
          targetId,
          candidateData: current.parsed,
          sourceLabel: current.file,
        });
        if (action === 'merge') {
          toast('success', `已合并「${current.file}」至原档案（保留历史跟进与推荐）`);
        } else if (action === 'skip') {
          toast('info', `已跳过重复简历「${current.file}」`);
        } else if (res.candidate) {
          toast('success', `已新建候选人「${res.candidate.name}」`);
        }
      }

      setDupQueue((prev) => prev.slice(1));
      await load();
      if (selected && targetId === selected.id) {
        await openDetail(selected.id);
      }
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setResolvingDup(false);
    }
  };

  const handleRecommendFromDrawer = async (force = false) => {
    if (!selected) return;
    if (!toolDemandId) {
      setToolHintError('请先在上方下拉框选择一个目标客户需求');
      return;
    }
    const demId = Number(toolDemandId);
    const dem = demands.find((d) => d.id === demId);
    const demandLabel = dem ? `${dem.group_name ? dem.group_name + ' · ' : ''}${dem.company_name}` : `需求 #${demId}`;

    try {
      await api.createRecommendation({
        candidate_id: selected.id,
        demand_id: demId,
        stage: '已推荐',
        report_content: generatedOutput?.kind === 'report' ? generatedOutput.content : '',
        force,
      });
      setConflictModal(null);
      toast('success', `已将「${selected.name}」推荐至「${demandLabel}」`);
      await openDetail(selected.id);
      await load();
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 409 && e.data?.conflictWarning) {
        setConflictModal({
          candidateId: selected.id,
          demandId: demId,
          demandLabel,
          conflicts: e.data.conflicts || [],
        });
      } else {
        toast('error', e.message);
      }
    }
  };

  const handleWxPaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        e.preventDefault();
        const file = item.getAsFile();
        if (!file) continue;
        const reader = new FileReader();
        reader.onload = () => setWxImage(String(reader.result || ''));
        reader.readAsDataURL(file);
        toast('info', '已捕获微信截图，点击「AI 识别并更新进度」或「仅记录文字/截图」即可落盘保存');
        return;
      }
    }
  };

  const runNLSearch = async (
    overrideQuery?: string,
    overrideFilters?: NLHardFilters,
    overrideSemantic?: string
  ) => {
    const q = (overrideQuery !== undefined ? overrideQuery : nlQuery).trim();
    if (!q && !overrideFilters) {
      setNlResult(null);
      await load();
      return;
    }
    setNlLoading(true);
    try {
      const res = await api.nlSearchCandidates({
        query: q,
        hardFilters: overrideFilters,
        semanticQuery: overrideSemantic,
      });
      setNlResult(res);
      setCandidates(res.candidates);
    } catch (e: any) {
      toast('error', e.message || '自然语言搜人失败');
    } finally {
      setNlLoading(false);
    }
  };

  const removeNLFilterKey = async (key: keyof NLHardFilters | 'semanticQuery') => {
    if (!nlResult) return;
    const nextFilters: NLHardFilters = { ...nlResult.hardFilters };
    let nextSemantic = nlResult.semanticQuery;
    if (key === 'semanticQuery') {
      nextSemantic = '';
    } else {
      delete nextFilters[key];
    }
    const hasAnyFilter = Object.values(nextFilters).some((v) => v !== null && v !== undefined && v !== '');
    if (!hasAnyFilter && !nextSemantic.trim()) {
      setNlResult(null);
      setNlQuery('');
      await load();
      return;
    }
    await runNLSearch(nlResult.query, nextFilters, nextSemantic);
  };

  const clearNLSearch = async () => {
    setNlQuery('');
    setNlResult(null);
    await load();
  };

  const handleWechatAIUpdate = async () => {
    if (!selected || (!wxText.trim() && !wxImage)) return;
    setWxLoading(true);
    try {
      const res = await api.parseWechatUpdate(selected.id, {
        text: wxText.trim() || undefined,
        imageDataUrl: wxImage || undefined,
        channel: wxChannel,
        autoApply: false,
      });
      const st = res.suggested_task || res.parsed?.suggested_task;
      const defaultTomorrow = (() => {
        const d = new Date(Date.now() + 86400_000);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T10:00`;
      })();
      const dueLocal = st?.due_at ? String(st.due_at).replace(' ', 'T').slice(0, 16) : defaultTomorrow;
      setWxPending({
        parsed: res.parsed,
        createTask: Boolean(st?.title || res.parsed?.next_action),
        taskTitle: st?.title || (res.parsed?.next_action ? `${selected.name}：${res.parsed.next_action}` : ''),
        taskDueAt: dueLocal,
        taskType: st?.task_type || 'follow_up',
        taskPriority: st?.priority || 'normal',
      });
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setWxLoading(false);
    }
  };

  const handleCommitWechatUpdate = async () => {
    if (!selected || !wxPending) return;
    setWxCommitting(true);
    try {
      const res = await api.commitWechatUpdate(selected.id, {
        channel: wxChannel,
        summary: wxPending.parsed.summary,
        suggested_status: wxPending.parsed.suggested_status,
        expected_salary_min: wxPending.parsed.expected_salary_min,
        expected_salary_max: wxPending.parsed.expected_salary_max,
        expected_salary_text: wxPending.parsed.expected_salary_text,
        next_action: wxPending.parsed.next_action,
        imageDataUrl: wxImage || undefined,
        createTask: wxPending.createTask && Boolean(wxPending.taskTitle.trim()),
        task:
          wxPending.createTask && wxPending.taskTitle.trim()
            ? {
                title: wxPending.taskTitle.trim(),
                task_type: wxPending.taskType,
                due_at: wxPending.taskDueAt.replace('T', ' '),
                priority: wxPending.taskPriority,
                note: wxPending.parsed.next_action || wxPending.parsed.summary || '',
              }
            : null,
      });
      toast(
        'success',
        `已更新跟进进度：${wxPending.parsed.suggested_status}${res.created_task ? ' + 已创建待办提醒' : ''}${res.screenshot_path ? '（截图已存档）' : ''}`
      );
      setWxPending(null);
      setWxText('');
      setWxImage('');
      await openDetail(selected.id);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setWxCommitting(false);
    }
  };

  const handleManualActivity = async () => {
    if (!selected || (!wxText.trim() && !wxImage)) return;
    try {
      await api.addActivity(selected.id, {
        channel: wxChannel,
        content: wxText.trim(),
        imageDataUrl: wxImage || undefined,
      });
      setWxText('');
      setWxImage('');
      toast('success', '跟进记录已保存');
      await openDetail(selected.id);
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  const runStreamTool = async (
    url: string,
    body: Record<string, any>,
    title: string,
    kind: 'outreach' | 'report',
    demandId?: number
  ) => {
    streamAbortRef.current?.abort();
    const ac = new AbortController();
    streamAbortRef.current = ac;

    setToolHintError('');
    setToolLoading(true);
    setToolPhase('connecting');
    setToolElapsed(0);
    setGeneratedOutput({ kind, demandId, title, content: '' });

    const startTs = Date.now();
    const timer = window.setInterval(() => {
      setToolElapsed(Math.round((Date.now() - startTs) / 100) / 10);
    }, 200);

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Workbench-Client': 'local-ui',
        },
        body: JSON.stringify(body),
        signal: ac.signal,
      });

      if (!resp.ok || !resp.body) {
        const errData = await resp.json().catch(() => ({}));
        throw new Error(errData.error || `请求失败 (${resp.status})`);
      }

      const reader = resp.body.getReader();
      const decoder = new TextDecoder('utf-8');
      let buf = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const raw = trimmed.slice(5).trim();
          if (!raw) continue;
          const ev = JSON.parse(raw);

          if (ev.type === 'meta') {
            let warning: string | undefined;
            if (ev.confidentialMasked) {
              warning = '已触发保密红线保护：自动隐藏了客户真实公司名称';
            } else if (ev.noAiCommentWarning) {
              warning = '注意：该客户要求「评述部分不可 AI 生成」，报告中评述栏已自动留白，请填入候选人原始自评后保存！';
            }
            setGeneratedOutput((prev) => (prev ? { ...prev, warning } : prev));
          } else if (ev.type === 'thinking') {
            setToolPhase('thinking');
          } else if (ev.type === 'chunk' && ev.chunk) {
            setToolPhase('streaming');
            setGeneratedOutput((prev) =>
              prev ? { ...prev, content: prev.content + ev.chunk } : { kind, demandId, title, content: ev.chunk }
            );
          } else if (ev.type === 'error') {
            throw new Error(ev.error || '生成失败');
          }
        }
      }
    } catch (e: any) {
      if (e?.name === 'AbortError') {
        toast('info', '已停止生成');
      } else {
        toast('error', e.message || '生成失败');
        setGeneratedOutput((prev) => (prev && prev.content ? prev : null));
      }
    } finally {
      window.clearInterval(timer);
      setToolLoading(false);
      streamAbortRef.current = null;
    }
  };

  const handleGenerateOutreach = () => {
    if (!selected) return;
    void runStreamTool(
      `/api/candidates/${selected.id}/outreach/stream`,
      { demandId: toolDemandId ? Number(toolDemandId) : undefined },
      'AI 定制破冰话术',
      'outreach',
      toolDemandId ? Number(toolDemandId) : undefined
    );
  };

  const handleGenerateReport = () => {
    if (!selected) return;
    if (!toolDemandId) {
      setToolHintError('请先在上方下拉框选择一个目标客户需求，再生成推荐报告');
      toast('info', '请先选择目标客户需求');
      return;
    }
    void runStreamTool(
      `/api/candidates/${selected.id}/report/stream`,
      { demandId: Number(toolDemandId) },
      '候选人推荐报告 (可编辑归档)',
      'report',
      Number(toolDemandId)
    );
  };

  const handleSaveReport = async () => {
    if (!selected || !generatedOutput || generatedOutput.kind !== 'report') return;
    const demId = generatedOutput.demandId || (toolDemandId ? Number(toolDemandId) : 0);
    if (!demId) {
      toast('info', '请先选择目标客户需求');
      return;
    }
    setSavingReport(true);
    try {
      await api.upsertRecommendationReport({
        candidate_id: selected.id,
        demand_id: demId,
        report_content: generatedOutput.content,
      });
      toast('success', '推荐报告已持久化保存至推荐记录');
      const refreshed = await api.getCandidateDetail(selected.id);
      setSelected(refreshed);
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setSavingReport(false);
    }
  };

  const selectedDemandSavedRec =
    selected && toolDemandId
      ? (selected.recommendations || []).find((r) => r.demand_id === Number(toolDemandId) && r.has_report)
      : null;

  const currentDup = dupQueue[0] || null;

  return (
    <div className="p-6 lg:p-8 max-w-[1440px] mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-slate-900 tracking-tight">人才库与跟进中枢</h1>
          <p className="text-xs text-slate-500 mt-1">
            多因子查重防重复入库 · 全字段可编辑 · 微信截图自动落盘预览 · 推荐报告存库归档与防撞单预警
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={openTrash}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 transition-colors"
          >
            <Archive className="w-3.5 h-3.5" />
            回收站
          </button>
          <button
            onClick={() => setUploadModalOpen(true)}
            className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1.5 transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            批量上传 / 解析简历
          </button>
          <button
            onClick={() => {
              setForm(emptyForm);
              setCreateModalOpen(true);
            }}
            className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 flex items-center gap-1.5 transition-colors"
          >
            <Plus className="w-3.5 h-3.5" />
            手动建档
          </button>
        </div>
      </div>

      {/* AI Natural Language Candidate Search Bar */}
      <div className="bg-white rounded-2xl border border-blue-200/80 p-4 space-y-3 shadow-xs">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runNLSearch();
          }}
          className="flex flex-wrap items-center gap-2.5"
        >
          <div className="relative flex-1 min-w-[260px]">
            <Sparkles className="w-4 h-4 text-blue-600 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={nlQuery}
              onChange={(e) => setNlQuery(e.target.value)}
              placeholder="AI 自然语言搜人：如 38岁以下、QS100博士、海外2年以上、做液冷或算电协同"
              className="w-full pl-10 pr-9 py-2.5 text-xs rounded-xl border border-slate-200 bg-slate-50/50 focus:bg-white focus:outline-none focus:border-blue-500"
            />
            {nlQuery && (
              <button
                type="button"
                onClick={clearNLSearch}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                title="清空自然语言搜索"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
          <button
            type="submit"
            disabled={nlLoading}
            className="px-4 py-2.5 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
          >
            {nlLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            AI 自然语言搜人
          </button>
          {nlResult && (
            <button
              type="button"
              onClick={clearNLSearch}
              className="px-3 py-2.5 rounded-xl bg-slate-100 text-slate-600 text-xs font-medium hover:bg-slate-200 transition-colors"
            >
              返回全库
            </button>
          )}
        </form>

        {/* Example Prompts */}
        {!nlResult && (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-slate-400">试试这样搜：</span>
            {[
              '38岁以下、QS100博士、海外2年以上、做液冷或算电协同',
              '985硕士以上、大模型或推理优化、北京',
              '博士后、海外3年以上、新型电力系统或储能',
            ].map((sample) => (
              <button
                key={sample}
                type="button"
                onClick={() => {
                  setNlQuery(sample);
                  void runNLSearch(sample);
                }}
                className="px-2.5 py-1 rounded-lg bg-slate-50 border border-slate-200/80 text-slate-600 hover:border-blue-300 hover:text-blue-700 hover:bg-blue-50/50 transition-colors"
              >
                {sample}
              </button>
            ))}
          </div>
        )}

        {/* Active Parsed Condition Chips (interactive tweakable) */}
        {nlResult && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-100 text-[11px]">
            <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 font-semibold border border-blue-200/80">
              {nlResult.mode === 'ai' ? 'AI 条件解析' : '本地规则解析'} ·{' '}
              {nlResult.usedVector ? 'FTS5 + 向量混合排序' : 'FTS5 混合检索'}
            </span>
            <span className="text-slate-500 mr-1">
              命中 <strong className="text-slate-900 tabular-nums">{nlResult.total}</strong> 人
            </span>
            {nlResult.hardFilters.maxAge != null && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                年龄 ≤{nlResult.hardFilters.maxAge}岁
                <button onClick={() => removeNLFilterKey('maxAge')} className="text-slate-400 hover:text-rose-600">
                  ×
                </button>
              </span>
            )}
            {nlResult.hardFilters.minDegree && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                学历 ≥{nlResult.hardFilters.minDegree}
                <button onClick={() => removeNLFilterKey('minDegree')} className="text-slate-400 hover:text-rose-600">
                  ×
                </button>
              </span>
            )}
            {nlResult.hardFilters.universityTag && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 border border-indigo-200/70">
                院校 {nlResult.hardFilters.universityTag}
                <button
                  onClick={() => removeNLFilterKey('universityTag')}
                  className="text-indigo-400 hover:text-rose-600"
                >
                  ×
                </button>
              </span>
            )}
            {nlResult.hardFilters.minOverseasYears != null && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                海外 ≥{nlResult.hardFilters.minOverseasYears}年
                <button
                  onClick={() => removeNLFilterKey('minOverseasYears')}
                  className="text-slate-400 hover:text-rose-600"
                >
                  ×
                </button>
              </span>
            )}
            {nlResult.hardFilters.minWorkYears != null && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                工作 ≥{nlResult.hardFilters.minWorkYears}年
                <button
                  onClick={() => removeNLFilterKey('minWorkYears')}
                  className="text-slate-400 hover:text-rose-600"
                >
                  ×
                </button>
              </span>
            )}
            {nlResult.hardFilters.maxSalary != null && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                薪酬 ≤{nlResult.hardFilters.maxSalary}W
                <button onClick={() => removeNLFilterKey('maxSalary')} className="text-slate-400 hover:text-rose-600">
                  ×
                </button>
              </span>
            )}
            {nlResult.hardFilters.location && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                城市 {nlResult.hardFilters.location}
                <button onClick={() => removeNLFilterKey('location')} className="text-slate-400 hover:text-rose-600">
                  ×
                </button>
              </span>
            )}
            {nlResult.hardFilters.talentType && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-slate-100 text-slate-700">
                专项 {nlResult.hardFilters.talentType}
                <button onClick={() => removeNLFilterKey('talentType')} className="text-slate-400 hover:text-rose-600">
                  ×
                </button>
              </span>
            )}
            {nlResult.semanticQuery && (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200/70">
                语义词：{nlResult.semanticQuery}
                <button
                  onClick={() => removeNLFilterKey('semanticQuery')}
                  className="text-emerald-500 hover:text-rose-600"
                >
                  ×
                </button>
              </span>
            )}
          </div>
        )}
      </div>

      {/* Filters */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            <option value="all">全部跟进状态</option>
            {CANDIDATE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>

          <select
            value={degreeFilter}
            onChange={(e) => setDegreeFilter(e.target.value)}
            className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 bg-white text-slate-700"
          >
            <option value="all">全部最高学历</option>
            {DEGREES.map((d) => (
              <option key={d} value={d}>
                {d}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1">
            {(['all', 'QS50', 'QS100', '985', '211', '海外高校'] as const).map((tag) => (
              <button
                key={tag}
                onClick={() => setSchoolTagFilter(tag)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-medium border transition-colors ${
                  schoolTagFilter === tag
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                }`}
              >
                {tag === 'all' ? '不限院校' : tag}
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
          className="relative min-w-[230px]"
        >
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜姓名、院校、技术方向、公司、城市..."
            className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
          />
        </form>
      </div>

      {/* Table with all 8 core fields */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        {loading ? (
          <div className="p-12 text-center text-xs text-slate-400">加载人才库中...</div>
        ) : candidates.length === 0 ? (
          <div className="p-14 text-center">
            <Upload className="w-9 h-9 text-slate-300 mx-auto mb-2.5" />
            <p className="text-sm font-medium text-slate-700">人才库暂无匹配人选</p>
            <p className="text-xs text-slate-400 mt-1">支持批量拖入 PDF / Word / 图片简历，AI 自动提取 8 大核心字段并打标 QS/985/211</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 px-4">候选人 / 现职</th>
                  <th className="py-3 px-3">跟进状态</th>
                  <th className="py-3 px-3">最高学历</th>
                  <th className="py-3 px-3">毕业院校 & 院校属性</th>
                  <th className="py-3 px-3">工作年限</th>
                  <th className="py-3 px-3">性别 / 年龄</th>
                  <th className="py-3 px-3">期望薪酬区间</th>
                  <th className="py-3 px-4 text-right">快捷操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {candidates.map((c) => (
                  <tr
                    key={c.id}
                    onClick={() => openDetail(c.id)}
                    className="hover:bg-slate-50/80 cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        {c.name}
                        {nlResult && typeof c.search_score === 'number' && c.search_score > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-semibold tabular-nums">
                            相关 {c.search_score}
                          </span>
                        )}
                        {(c.rec_count || 0) > 0 && (
                          <span className="px-1.5 py-0.5 text-[10px] rounded bg-violet-50 text-violet-700 font-medium tabular-nums">
                            推{c.rec_count}
                          </span>
                        )}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5 truncate max-w-[200px]">
                        {[c.current_company, c.current_title].filter(Boolean).join(' · ') || c.summary.slice(0, 28) || '—'}
                      </div>
                    </td>

                    <td className="py-3 px-3" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={c.status}
                        onChange={async (e) => {
                          await api.updateCandidate(c.id, { status: e.target.value });
                          toast('success', `${c.name} 状态已更新为「${e.target.value}」`);
                          await load();
                        }}
                        className="px-2 py-1 text-[11px] font-medium rounded-lg border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
                      >
                        {CANDIDATE_STATUSES.map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    </td>

                    <td className="py-3 px-3 font-medium text-slate-700">{c.highest_degree || '—'}</td>

                    <td className="py-3 px-3">
                      <div className="text-slate-800 font-medium truncate max-w-[210px]">{c.university || '—'}</div>
                      {c.school_tags.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {c.school_tags.slice(0, 5).map((t) => (
                            <SchoolTag key={t} tag={t} />
                          ))}
                        </div>
                      )}
                    </td>

                    <td className="py-3 px-3 tabular-nums text-slate-700">
                      {c.work_years != null ? `${c.work_years} 年` : '—'}
                      {c.overseas_years ? (
                        <span className="block text-[10px] text-blue-600">海外 {c.overseas_years}年</span>
                      ) : null}
                    </td>

                    <td className="py-3 px-3 tabular-nums text-slate-700">
                      {[c.gender, c.age ? `${c.age}岁` : ''].filter(Boolean).join(' / ') || '—'}
                    </td>

                    <td className="py-3 px-3 tabular-nums font-medium text-slate-800">
                      {c.expected_salary_text ||
                        (c.expected_salary_min || c.expected_salary_max
                          ? `${c.expected_salary_min ?? '?'}~${c.expected_salary_max ?? '?'}W`
                          : '—')}
                    </td>

                    <td className="py-3 px-4 text-right" onClick={(e) => e.stopPropagation()}>
                      <button
                        onClick={() => onOpenMatchCandidate(c.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
                      >
                        <Sparkles className="w-3 h-3" />
                        一鱼多吃
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Batch Upload Resume Modal */}
      <Modal
        open={uploadModalOpen}
        onClose={() => setUploadModalOpen(false)}
        title="批量上传与 AI 多模态解析简历"
        subtitle="支持 PDF、Word (.docx)、图片简历（最多一次 20 份），入库前自动多因子查重"
      >
        <div className="space-y-5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.txt,.png,.jpg,.jpeg,.webp"
            onChange={(e) => handleResumeFiles(e.target.files)}
            className="hidden"
          />
          <div
            onClick={() => !parsingResumes && fileInputRef.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!parsingResumes) void handleResumeFiles(e.dataTransfer.files);
            }}
            className="border-2 border-dashed border-slate-300 hover:border-blue-400 bg-slate-50/70 hover:bg-blue-50/30 rounded-2xl p-8 text-center cursor-pointer transition-all"
          >
            {parsingResumes ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
                <p className="text-xs font-medium text-slate-700">正在提取简历内容、查重并识别院校属性，请稍候...</p>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <Upload className="w-7 h-7 text-slate-400" />
                <p className="text-xs font-semibold text-slate-800">点击选择或拖拽简历文件到此处（支持批量）</p>
                <p className="text-[11px] text-slate-400">支持 .pdf / .docx / .png / .jpg / .txt</p>
              </div>
            )}
          </div>

          <div className="relative flex items-center justify-center">
            <div className="border-t border-slate-200 w-full" />
            <span className="bg-white px-3 text-[11px] text-slate-400 shrink-0">或者直接粘贴简历文本</span>
            <div className="border-t border-slate-200 w-full" />
          </div>

          <div className="space-y-2.5">
            <textarea
              rows={5}
              value={pasteResumeText}
              onChange={(e) => setPasteResumeText(e.target.value)}
              placeholder="从 BOSS / 猎聘 / 领英复制的候选人简介或完整简历文本粘贴到此处..."
              className="w-full p-3 text-xs rounded-xl border border-slate-200 focus:outline-none focus:border-blue-500"
            />
            <div className="flex justify-end">
              <button
                disabled={parsingResumes || !pasteResumeText.trim()}
                onClick={handleResumeTextParse}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-40"
              >
                解析文本入库
              </button>
            </div>
          </div>
        </div>
      </Modal>

      {/* Manual Create Candidate Modal */}
      <Modal open={createModalOpen} onClose={() => setCreateModalOpen(false)} title="手动建档候选人">
        <form onSubmit={handleCreateSubmit} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">姓名 *</label>
              <input
                required
                value={form.name || ''}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">跟进状态</label>
              <select
                value={form.status}
                onChange={(e) => setForm({ ...form, status: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                {CANDIDATE_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">最高学历</label>
              <select
                value={form.highest_degree}
                onChange={(e) => setForm({ ...form, highest_degree: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                {DEGREES.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">手机号（查重）</label>
              <input
                value={form.phone || ''}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
                placeholder="138..."
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">邮箱（查重）</label>
              <input
                value={form.email || ''}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
                placeholder="name@example.com"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">微信号（查重）</label>
              <input
                value={form.wechat || ''}
                onChange={(e) => setForm({ ...form, wechat: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">毕业院校（自动推断 QS/985/211/海外）</label>
              <input
                value={form.university || ''}
                onChange={(e) => setForm({ ...form, university: e.target.value })}
                placeholder="如 清华大学 / ETH Zurich"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">意向/所在城市</label>
              <input
                value={form.location || ''}
                onChange={(e) => setForm({ ...form, location: e.target.value })}
                placeholder="如 北京 / 深圳 / 新加坡（拟回国）"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-5 gap-2.5">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">性别</label>
              <select
                value={form.gender || ''}
                onChange={(e) => setForm({ ...form, gender: e.target.value })}
                className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200 bg-white"
              >
                <option value="">未知</option>
                <option value="男">男</option>
                <option value="女">女</option>
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">出生年份</label>
              <input
                type="number"
                placeholder="如 1992"
                value={form.birth_year ?? ''}
                onChange={(e) =>
                  setForm({ ...form, birth_year: e.target.value ? Number(e.target.value) : null })
                }
                className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">年龄</label>
              <input
                type="number"
                value={form.age ?? ''}
                onChange={(e) => setForm({ ...form, age: e.target.value ? Number(e.target.value) : null })}
                className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">工作年限</label>
              <input
                type="number"
                step="0.5"
                value={form.work_years ?? ''}
                onChange={(e) => setForm({ ...form, work_years: e.target.value ? Number(e.target.value) : null })}
                className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">海外年限</label>
              <input
                type="number"
                step="0.5"
                value={form.overseas_years ?? ''}
                onChange={(e) =>
                  setForm({ ...form, overseas_years: e.target.value ? Number(e.target.value) : null })
                }
                className="w-full px-2.5 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">当前单位 / 院校</label>
              <input
                value={form.current_company || ''}
                onChange={(e) => setForm({ ...form, current_company: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">当前职位</label>
              <input
                value={form.current_title || ''}
                onChange={(e) => setForm({ ...form, current_title: e.target.value })}
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">期望薪酬区间</label>
              <input
                value={form.expected_salary_text || ''}
                onChange={(e) => setForm({ ...form, expected_salary_text: e.target.value })}
                placeholder="如 50-70W/年"
                className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200"
              />
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1.5">适配专项类型</label>
            <div className="flex flex-wrap gap-1.5">
              {TALENT_TYPE_OPTIONS.map((tp) => {
                const active = (form.talent_types || []).includes(tp);
                return (
                  <button
                    key={tp}
                    type="button"
                    onClick={() =>
                      setForm({
                        ...form,
                        talent_types: active
                          ? (form.talent_types || []).filter((t) => t !== tp)
                          : [...(form.talent_types || []), tp],
                      })
                    }
                    className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                      active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'
                    }`}
                  >
                    {tp}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-slate-600 mb-1">核心亮点与研究方向</label>
            <textarea
              rows={2}
              value={form.summary || ''}
              onChange={(e) => setForm({ ...form, summary: e.target.value })}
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
              保存建档
            </button>
          </div>
        </form>
      </Modal>

      {/* Candidate Detail SlideOver */}
      <SlideOver
        open={Boolean(selected)}
        onClose={() => {
          setSelected(null);
          setIsEditing(false);
        }}
        width="max-w-3xl"
        title={selected ? `${selected.name} · ${selected.highest_degree || '学历待补'}` : ''}
        subtitle={
          selected
            ? `${selected.university || '院校待补'} · ${selected.current_company || ''} ${selected.current_title || ''}`
            : ''
        }
        headerRight={
          selected && !isEditing && (
            <div className="flex items-center gap-2">
              <button
                onClick={startEditing}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50 flex items-center gap-1"
              >
                <Pencil className="w-3.5 h-3.5" />
                编辑
              </button>
              <button
                onClick={() => {
                  const id = selected.id;
                  setSelected(null);
                  onOpenMatchCandidate(id);
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1"
              >
                <Sparkles className="w-3.5 h-3.5" />
                一鱼多吃匹配
              </button>
              <button
                onClick={async () => {
                  if (!confirm(`确定将候选人「${selected.name}」移入回收站吗？（可在回收站恢复）`)) return;
                  await api.deleteCandidate(selected.id);
                  setSelected(null);
                  toast('info', '候选人已移入回收站');
                  await load();
                }}
                title="移入回收站"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          )
        }
      >
        {selected && isEditing ? (
          <form onSubmit={handleSaveEdit} className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">姓名 *</label>
                <input
                  required
                  value={editForm.name || ''}
                  onChange={(e) => setEditForm({ ...editForm, name: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">跟进状态</label>
                <select
                  value={editForm.status || '新入库'}
                  onChange={(e) => setEditForm({ ...editForm, status: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  {CANDIDATE_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">最高学历</label>
                <select
                  value={editForm.highest_degree || ''}
                  onChange={(e) => setEditForm({ ...editForm, highest_degree: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">待补充</option>
                  {DEGREES.map((d) => (
                    <option key={d} value={d}>
                      {d}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Contacts */}
            <div className="grid grid-cols-3 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200/70">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">手机号</label>
                <input
                  value={editForm.phone || ''}
                  onChange={(e) => setEditForm({ ...editForm, phone: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">邮箱</label>
                <input
                  value={editForm.email || ''}
                  onChange={(e) => setEditForm({ ...editForm, email: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">微信号</label>
                <input
                  value={editForm.wechat || ''}
                  onChange={(e) => setEditForm({ ...editForm, wechat: e.target.value })}
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">毕业院校（保存自动重算标签）</label>
                <input
                  value={editForm.university || ''}
                  onChange={(e) => setEditForm({ ...editForm, university: e.target.value })}
                  placeholder="如 清华大学 / ETH Zurich"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">意向 / 所在城市</label>
                <input
                  value={editForm.location || ''}
                  onChange={(e) => setEditForm({ ...editForm, location: e.target.value })}
                  placeholder="如 北京 / 深圳"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-5 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">性别</label>
                <select
                  value={editForm.gender || ''}
                  onChange={(e) => setEditForm({ ...editForm, gender: e.target.value })}
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200 bg-white"
                >
                  <option value="">未知</option>
                  <option value="男">男</option>
                  <option value="女">女</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">出生年份</label>
                <input
                  type="number"
                  placeholder="1992"
                  value={editForm.birth_year ?? ''}
                  onChange={(e) =>
                    setEditForm({ ...editForm, birth_year: e.target.value ? Number(e.target.value) : null })
                  }
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">年龄</label>
                <input
                  type="number"
                  value={editForm.age ?? ''}
                  onChange={(e) =>
                    setEditForm({ ...editForm, age: e.target.value ? Number(e.target.value) : null })
                  }
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">工作年限</label>
                <input
                  type="number"
                  step="0.5"
                  value={editForm.work_years ?? ''}
                  onChange={(e) =>
                    setEditForm({ ...editForm, work_years: e.target.value ? Number(e.target.value) : null })
                  }
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">海外年限</label>
                <input
                  type="number"
                  step="0.5"
                  value={editForm.overseas_years ?? ''}
                  onChange={(e) =>
                    setEditForm({ ...editForm, overseas_years: e.target.value ? Number(e.target.value) : null })
                  }
                  className="w-full px-2.5 py-2 rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">当前单位 / 院校</label>
                <input
                  value={editForm.current_company || ''}
                  onChange={(e) => setEditForm({ ...editForm, current_company: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">当前职位</label>
                <input
                  value={editForm.current_title || ''}
                  onChange={(e) => setEditForm({ ...editForm, current_title: e.target.value })}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">期望薪酬文本</label>
                <input
                  value={editForm.expected_salary_text || ''}
                  onChange={(e) => setEditForm({ ...editForm, expected_salary_text: e.target.value })}
                  placeholder="如 50-70万/年"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">薪酬下限（万/年）</label>
                <input
                  type="number"
                  value={editForm.expected_salary_min ?? ''}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      expected_salary_min: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">薪酬上限（万/年）</label>
                <input
                  type="number"
                  value={editForm.expected_salary_max ?? ''}
                  onChange={(e) =>
                    setEditForm({
                      ...editForm,
                      expected_salary_max: e.target.value ? Number(e.target.value) : null,
                    })
                  }
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
            </div>

            {/* Education History Editor */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700">教育经历（本 / 硕 / 博）</span>
                <button
                  type="button"
                  onClick={() =>
                    setEditForm({
                      ...editForm,
                      education_history: [
                        ...(editForm.education_history || []),
                        { degree: '博士', school: '', major: '', start_year: null, end_year: null },
                      ],
                    })
                  }
                  className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  + 添加学历段
                </button>
              </div>
              {(editForm.education_history || []).length === 0 ? (
                <div className="text-[11px] text-slate-400">暂无分段教育经历，点击右上角可添加本/硕/博记录</div>
              ) : (
                <div className="space-y-2">
                  {(editForm.education_history || []).map((ed: EducationEntry, idx: number) => (
                    <div key={idx} className="grid grid-cols-12 gap-1.5 items-center">
                      <select
                        value={ed.degree || ''}
                        onChange={(e) => {
                          const next = [...(editForm.education_history || [])];
                          next[idx] = { ...ed, degree: e.target.value };
                          setEditForm({ ...editForm, education_history: next });
                        }}
                        className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                      >
                        <option value="本科">本科</option>
                        <option value="硕士">硕士</option>
                        <option value="博士">博士</option>
                        <option value="博士后">博士后</option>
                      </select>
                      <input
                        value={ed.school || ''}
                        onChange={(e) => {
                          const next = [...(editForm.education_history || [])];
                          next[idx] = { ...ed, school: e.target.value };
                          setEditForm({ ...editForm, education_history: next });
                        }}
                        placeholder="毕业院校"
                        className="col-span-4 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                      />
                      <input
                        value={ed.major || ''}
                        onChange={(e) => {
                          const next = [...(editForm.education_history || [])];
                          next[idx] = { ...ed, major: e.target.value };
                          setEditForm({ ...editForm, education_history: next });
                        }}
                        placeholder="专业"
                        className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                      />
                      <input
                        type="number"
                        value={ed.end_year ?? ''}
                        onChange={(e) => {
                          const next = [...(editForm.education_history || [])];
                          next[idx] = { ...ed, end_year: e.target.value ? Number(e.target.value) : null };
                          setEditForm({ ...editForm, education_history: next });
                        }}
                        placeholder="毕业年"
                        className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          const next = (editForm.education_history || []).filter((_, i) => i !== idx);
                          setEditForm({ ...editForm, education_history: next });
                        }}
                        className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1.5">院校属性标签（保存时同步自动推断）</label>
              <div className="flex flex-wrap gap-1.5">
                {SCHOOL_TAG_OPTIONS.map((tag) => {
                  const active = (editForm.school_tags || []).includes(tag);
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        setEditForm({
                          ...editForm,
                          school_tags: active
                            ? (editForm.school_tags || []).filter((t) => t !== tag)
                            : [...(editForm.school_tags || []), tag],
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                        active ? 'bg-blue-600 text-white border-blue-600' : 'bg-white text-slate-600 border-slate-200'
                      }`}
                    >
                      {tag}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1.5">适配专项类型</label>
              <div className="flex flex-wrap gap-1.5">
                {TALENT_TYPE_OPTIONS.map((tp) => {
                  const active = (editForm.talent_types || []).includes(tp);
                  return (
                    <button
                      key={tp}
                      type="button"
                      onClick={() =>
                        setEditForm({
                          ...editForm,
                          talent_types: active
                            ? (editForm.talent_types || []).filter((t) => t !== tp)
                            : [...(editForm.talent_types || []), tp],
                        })
                      }
                      className={`px-2.5 py-1 rounded-lg text-[11px] border ${
                        active ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'
                      }`}
                    >
                      {tp}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">技能 / 研究方向标签（用顿号、逗号分隔）</label>
              <input
                value={editSkillsText}
                onChange={(e) => setEditSkillsText(e.target.value)}
                placeholder="如：大模型、算力调度、液冷、具身机器人"
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">画像亮点总结</label>
              <textarea
                rows={3}
                value={editForm.summary || ''}
                onChange={(e) => setEditForm({ ...editForm, summary: e.target.value })}
                className="w-full p-3 rounded-xl border border-slate-200"
              />
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">顾问备注（离职动机、家庭/落户诉求、避坑等）</label>
              <textarea
                rows={3}
                value={editForm.notes || ''}
                onChange={(e) => setEditForm({ ...editForm, notes: e.target.value })}
                className="w-full p-3 rounded-xl border border-slate-200"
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
                保存档案
              </button>
            </div>
          </form>
        ) : (
          selected && (
            <div className="space-y-5">
              {/* 8 Core Fields Snapshot Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 bg-slate-50/80 p-4 rounded-2xl border border-slate-100 text-xs">
                <div>
                  <span className="text-[10px] text-slate-400 block">跟进状态</span>
                  <div className="mt-1">
                    <StatusBadge status={selected.status} />
                  </div>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">最高学历</span>
                  <span className="font-semibold text-slate-900 mt-1 block">{selected.highest_degree || '—'}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">性别 / 年龄</span>
                  <span className="font-semibold text-slate-900 mt-1 block tabular-nums">
                    {[selected.gender, selected.age ? `${selected.age}岁` : ''].filter(Boolean).join(' / ') || '—'}
                    {selected.birth_year ? (
                      <span className="text-[10px] text-slate-400 font-normal ml-1">({selected.birth_year}年生)</span>
                    ) : null}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 block">工作 / 海外年限</span>
                  <span className="font-semibold text-slate-900 mt-1 block tabular-nums">
                    {selected.work_years != null ? `${selected.work_years}年` : '—'}
                    {selected.overseas_years ? ` (海外${selected.overseas_years}年)` : ''}
                  </span>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-400 block">毕业院校 & 属性</span>
                  <div className="font-semibold text-slate-900 mt-1">{selected.university || '—'}</div>
                  <div className="flex flex-wrap gap-1 mt-1">
                    {selected.school_tags.map((t) => (
                      <SchoolTag key={t} tag={t} />
                    ))}
                  </div>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-400 block">期望薪酬区间 & 所在城市</span>
                  <span className="font-semibold text-slate-900 mt-1 block tabular-nums">
                    {selected.expected_salary_text || '待确认'}
                  </span>
                  <div className="flex flex-wrap items-center gap-3 mt-1 text-[11px] text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-slate-400" />
                      {selected.location || '城市待补'}
                    </span>
                    {selected.resume_stored_path && (
                      <a
                        href={`/uploads/${selected.resume_stored_path}`}
                        target="_blank"
                        rel="noreferrer"
                        className="text-blue-600 hover:underline"
                      >
                        原始简历：{selected.resume_file_name}
                      </a>
                    )}
                  </div>
                </div>
              </div>

              {/* Contacts Bar (Phone / Email / WeChat with One-Click Copy) */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white border border-slate-200/80">
                  <div className="min-w-0 flex items-center gap-2">
                    <Phone className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-[10px] text-slate-400 block">手机号</span>
                      <span className="font-medium text-slate-800 truncate block tabular-nums">
                        {selected.phone || '未填写'}
                      </span>
                    </div>
                  </div>
                  {selected.phone && (
                    <button
                      onClick={() => copyText(selected.phone, 'phone', '手机号')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 shrink-0"
                      title="复制手机号"
                    >
                      {copiedKey === 'phone' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white border border-slate-200/80">
                  <div className="min-w-0 flex items-center gap-2">
                    <MessageSquare className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-[10px] text-slate-400 block">微信号</span>
                      <span className="font-medium text-slate-800 truncate block">{selected.wechat || '未填写'}</span>
                    </div>
                  </div>
                  {selected.wechat && (
                    <button
                      onClick={() => copyText(selected.wechat, 'wechat', '微信号')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 shrink-0"
                      title="复制微信号"
                    >
                      {copiedKey === 'wechat' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>

                <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-white border border-slate-200/80">
                  <div className="min-w-0 flex items-center gap-2">
                    <Mail className="w-3.5 h-3.5 text-blue-500 shrink-0" />
                    <div className="min-w-0">
                      <span className="text-[10px] text-slate-400 block">邮箱</span>
                      <span className="font-medium text-slate-800 truncate block">{selected.email || '未填写'}</span>
                    </div>
                  </div>
                  {selected.email && (
                    <button
                      onClick={() => copyText(selected.email, 'email', '邮箱')}
                      className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 shrink-0"
                      title="复制邮箱"
                    >
                      {copiedKey === 'email' ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {/* Talent Types & Skills & Education History */}
              <div className="bg-white p-3.5 rounded-xl border border-slate-200/80 space-y-3 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold text-slate-500">专项适配：</span>
                  {(selected.talent_types || []).length > 0 ? (
                    selected.talent_types.map((t) => (
                      <span
                        key={t}
                        className="px-2 py-0.5 rounded-md bg-indigo-50 text-indigo-700 border border-indigo-200/70 text-[11px] font-semibold"
                      >
                        {t}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-slate-400">未标注</span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-semibold text-slate-500 mr-0.5">技能方向：</span>
                  {(selected.skills || []).length > 0 ? (
                    selected.skills.map((sk) => (
                      <span
                        key={sk}
                        className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 border border-slate-200/80 text-[11px]"
                      >
                        {sk}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-slate-400">暂无技能标签</span>
                  )}
                </div>

                {(selected.education_history || []).length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <div className="text-[11px] font-semibold text-slate-600 flex items-center gap-1">
                      <GraduationCap className="w-3.5 h-3.5 text-slate-400" />
                      教育经历（本 / 硕 / 博）
                    </div>
                    <div className="space-y-1">
                      {(selected.education_history || []).map((ed, i) => (
                        <div key={i} className="text-[11px] text-slate-700 flex items-center gap-2">
                          <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium">
                            {ed.degree || '学历'}
                          </span>
                          <span className="font-medium text-slate-900">{ed.school}</span>
                          {ed.major && <span className="text-slate-500">· {ed.major}</span>}
                          {(ed.start_year || ed.end_year) && (
                            <span className="text-slate-400 tabular-nums">
                              ({ed.start_year || '?'}–{ed.end_year || '?'})
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {selected.summary && (
                <div className="text-xs text-slate-700 leading-relaxed bg-white p-3.5 rounded-xl border border-slate-200/80">
                  <span className="text-[11px] font-semibold text-slate-900 block mb-1">画像亮点</span>
                  {selected.summary}
                </div>
              )}

              {selected.notes && (
                <div className="text-xs text-slate-700 leading-relaxed bg-amber-50/40 p-3.5 rounded-xl border border-amber-200/70">
                  <span className="text-[11px] font-semibold text-amber-900 flex items-center gap-1 mb-1">
                    <StickyNote className="w-3.5 h-3.5 text-amber-600" />
                    顾问备注
                  </span>
                  <div className="whitespace-pre-wrap">{selected.notes}</div>
                </div>
              )}

              {/* WeChat Screenshot / Text Quick Progress Updater */}
              <div
                onPaste={handleWxPaste}
                className="p-4 rounded-2xl border border-blue-200/80 bg-blue-50/30 space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                    <MessageSquare className="w-4 h-4 text-blue-600" />
                    微信沟通快录（支持直接 Cmd+V 贴微信截图，自动落盘存档并 AI 更新状态）
                  </div>
                  <select
                    value={wxChannel}
                    onChange={(e) => setWxChannel(e.target.value)}
                    className="px-2 py-1 text-[11px] rounded-lg border border-slate-200 bg-white"
                  >
                    <option value="微信">微信</option>
                    <option value="电话">电话</option>
                    <option value="邮件">邮件</option>
                  </select>
                </div>

                <textarea
                  rows={3}
                  value={wxText}
                  onChange={(e) => setWxText(e.target.value)}
                  placeholder="输入沟通纪要，或直接在此按 Cmd+V 粘贴微信聊天截图..."
                  className="w-full p-3 text-xs rounded-xl border border-slate-200 bg-white focus:outline-none focus:border-blue-500"
                />

                {wxImage && (
                  <div className="relative rounded-xl border border-slate-200 bg-white p-2">
                    <img src={wxImage} alt="微信截图" className="max-h-40 mx-auto rounded object-contain" />
                    <button
                      onClick={() => setWxImage('')}
                      className="absolute top-2 right-2 px-2 py-0.5 rounded bg-slate-900/80 text-white text-[10px]"
                    >
                      移除
                    </button>
                  </div>
                )}

                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-slate-400 flex items-center gap-1">
                    <ImageIcon className="w-3.5 h-3.5" /> 截图后 Cmd+V 即可识别并永久存盘
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      disabled={!wxText.trim() && !wxImage}
                      onClick={handleManualActivity}
                      className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    >
                      仅记录{wxImage ? '图文' : '文字'}
                    </button>
                    <button
                      disabled={wxLoading || (!wxText.trim() && !wxImage)}
                      onClick={handleWechatAIUpdate}
                      className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1.5"
                    >
                      {wxLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                      AI 识别并预览更新
                    </button>
                  </div>
                </div>

                {/* Parsed WeChat Confirmation Box + Optional Follow-up Task Creation */}
                {wxPending && (
                  <div className="mt-2 p-3.5 rounded-xl bg-white border border-blue-300/90 space-y-2.5 text-xs shadow-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-blue-900 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                        AI 解析结果确认
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-medium">
                        建议状态：{wxPending.parsed.suggested_status}
                      </span>
                    </div>
                    <div className="text-slate-700 leading-relaxed bg-slate-50 rounded-lg p-2.5">
                      <div>{wxPending.parsed.summary}</div>
                      {wxPending.parsed.expected_salary_text && (
                        <div className="text-[11px] text-slate-500 mt-1">
                          期望薪酬：{wxPending.parsed.expected_salary_text}
                        </div>
                      )}
                      {wxPending.parsed.next_action && (
                        <div className="text-[11px] text-blue-700 mt-1">
                          下一步建议：{wxPending.parsed.next_action}
                        </div>
                      )}
                    </div>

                    {/* Linked Follow-up Task Checkbox */}
                    <div className="p-2.5 rounded-lg bg-amber-50/50 border border-amber-200/70 space-y-2">
                      <label className="flex items-center gap-2 font-medium text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={wxPending.createTask}
                          onChange={(e) => setWxPending({ ...wxPending, createTask: e.target.checked })}
                          className="rounded border-slate-300"
                        />
                        <CalendarClock className="w-3.5 h-3.5 text-amber-600" />
                        同时创建待办提醒（可改日期）
                      </label>
                      {wxPending.createTask && (
                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                          <input
                            value={wxPending.taskTitle}
                            onChange={(e) => setWxPending({ ...wxPending, taskTitle: e.target.value })}
                            placeholder="待办标题..."
                            className="sm:col-span-7 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                          />
                          <input
                            type="datetime-local"
                            value={wxPending.taskDueAt}
                            onChange={(e) => setWxPending({ ...wxPending, taskDueAt: e.target.value })}
                            className="sm:col-span-5 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white"
                          />
                        </div>
                      )}
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setWxPending(null)}
                        className="px-3 py-1.5 rounded-lg border border-slate-200 text-slate-600 font-medium hover:bg-slate-50"
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        disabled={wxCommitting}
                        onClick={handleCommitWechatUpdate}
                        className="px-3.5 py-1.5 rounded-lg bg-blue-600 text-white font-medium hover:bg-blue-700 disabled:opacity-50 flex items-center gap-1.5"
                      >
                        {wxCommitting && <Loader2 className="w-3 h-3 animate-spin" />}
                        确认落库{wxPending.createTask ? '并创建待办' : ''}
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* AI Assistant Tools: Outreach + Editable/Persistent Recommendation Report + Quick Recommend */}
              <div className="p-4 rounded-2xl border border-slate-200/80 bg-white space-y-3">
                <div className="flex items-center justify-between">
                  <div className="text-xs font-semibold text-slate-900">AI 交付提效工具 & 防撞单推荐</div>
                  {selectedDemandSavedRec && (
                    <button
                      onClick={() =>
                        setGeneratedOutput({
                          kind: 'report',
                          demandId: selectedDemandSavedRec.demand_id,
                          title: `已存档推荐报告 · ${selectedDemandSavedRec.company_name}`,
                          content: selectedDemandSavedRec.report_content || '',
                          warning: selectedDemandSavedRec.no_ai_comment
                            ? '该客户要求评述部分禁止 AI 生成，请确保评述栏为候选人原始自评'
                            : undefined,
                        })
                      }
                      className="text-[11px] text-emerald-700 hover:underline font-medium"
                    >
                      加载该需求已存报告
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={toolDemandId}
                    onChange={(e) => {
                      setToolDemandId(e.target.value ? Number(e.target.value) : '');
                      setToolHintError('');
                    }}
                    className={`flex-1 min-w-[200px] px-3 py-2 text-xs rounded-xl border bg-slate-50/50 ${
                      toolHintError ? 'border-rose-400 ring-1 ring-rose-200' : 'border-slate-200'
                    }`}
                  >
                    <option value="">选择目标客户需求（生成话术 / 推荐报告 / 发起推荐）...</option>
                    {demands.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.group_name ? `${d.group_name}-` : ''}
                        {d.company_name} {d.is_confidential ? '[保密脱敏]' : ''} {d.no_ai_comment ? '[评述禁AI]' : ''}
                      </option>
                    ))}
                  </select>
                  <button
                    disabled={toolLoading}
                    onClick={handleGenerateOutreach}
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <Send className="w-3.5 h-3.5" />
                    破冰话术
                  </button>
                  <button
                    disabled={toolLoading}
                    onClick={handleGenerateReport}
                    className="px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 flex items-center gap-1.5"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    生成推荐报告
                  </button>
                  <button
                    disabled={toolLoading || !toolDemandId}
                    onClick={() => handleRecommendFromDrawer(false)}
                    className="px-3 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 disabled:opacity-40 flex items-center gap-1.5"
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    推荐至该需求
                  </button>
                </div>

                {toolHintError && <div className="text-[11px] text-rose-600 font-medium">{toolHintError}</div>}

                {generatedOutput && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-900">{generatedOutput.title}</span>
                        {toolLoading && (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 text-[11px] font-medium tabular-nums">
                            <Loader2 className="w-3 h-3 animate-spin" />
                            {toolPhase === 'connecting'
                              ? '连接模型中...'
                              : toolPhase === 'thinking'
                                ? '模型深度思考中...'
                                : '正在流式输出...'}
                            <span>{toolElapsed.toFixed(1)}s</span>
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {toolLoading ? (
                          <button
                            onClick={() => streamAbortRef.current?.abort()}
                            className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                          >
                            停止生成
                          </button>
                        ) : (
                          <>
                            {generatedOutput.kind === 'report' && (
                              <button
                                disabled={savingReport || !generatedOutput.content.trim()}
                                onClick={handleSaveReport}
                                className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-medium hover:bg-emerald-700 disabled:opacity-50 flex items-center gap-1"
                              >
                                {savingReport ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Save className="w-3 h-3" />
                                )}
                                保存至推荐记录
                              </button>
                            )}
                            <button
                              onClick={() => copyText(generatedOutput.content, 'output', '生成内容')}
                              className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-100 flex items-center gap-1"
                            >
                              {copiedKey === 'output' ? (
                                <Check className="w-3 h-3 text-emerald-600" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedKey === 'output' ? '已复制' : '一键复制'}
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {generatedOutput.warning && (
                      <div className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                        <FileWarning className="w-3.5 h-3.5 shrink-0" />
                        {generatedOutput.warning}
                      </div>
                    )}

                    <textarea
                      rows={generatedOutput.kind === 'report' ? 12 : 7}
                      value={generatedOutput.content}
                      readOnly={toolLoading}
                      onChange={(e) =>
                        setGeneratedOutput((prev) => (prev ? { ...prev, content: e.target.value } : prev))
                      }
                      placeholder={toolLoading ? '等待模型吐出首字...' : '可直接编辑内容，或粘贴候选人原始自评后保存归档'}
                      className="w-full p-3 text-xs text-slate-800 bg-white rounded-xl border border-slate-200 leading-relaxed focus:outline-none focus:border-blue-500 font-sans"
                    />
                  </div>
                )}
              </div>

              {/* Recommendations Pipeline */}
              {(selected.recommendations || []).length > 0 && (
                <div className="space-y-2">
                  <h4 className="text-xs font-semibold text-slate-900">已推荐客户与进展</h4>
                  <div className="space-y-2">
                    {(selected.recommendations || []).map((rec) => (
                      <div
                        key={rec.id}
                        className="p-3 rounded-xl border border-slate-200/80 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 flex flex-wrap items-center gap-1.5">
                            <span>
                              {rec.group_name ? `${rec.group_name} · ` : ''}
                              {rec.company_name}
                            </span>
                            {Boolean(rec.is_confidential) && <ShieldAlert className="w-3.5 h-3.5 text-rose-500" />}
                            {rec.has_report && (
                              <span className="px-1.5 py-0.5 text-[10px] rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-medium">
                                已存报告
                              </span>
                            )}
                          </div>
                          {rec.match_reason && <p className="text-[11px] text-slate-500 mt-0.5">{rec.match_reason}</p>}
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            onClick={() => {
                              setToolDemandId(rec.demand_id);
                              setGeneratedOutput({
                                kind: 'report',
                                demandId: rec.demand_id,
                                title: `推荐报告存档 · ${rec.company_name}`,
                                content: rec.report_content || '',
                                warning: rec.no_ai_comment
                                  ? '该客户要求评述部分禁止 AI 生成，请粘贴候选人原始自评后保存'
                                  : undefined,
                              });
                            }}
                            className="px-2.5 py-1 text-[11px] rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"
                          >
                            {rec.has_report ? '查看/编辑报告' : '写报告'}
                          </button>
                          <select
                            value={rec.stage}
                            onChange={async (e) => {
                              await api.updateRecommendationStage(rec.id, e.target.value);
                              toast('success', `推荐进展已更新为「${e.target.value}」`);
                              await openDetail(selected.id);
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
                </div>
              )}

              {/* Activity Timeline with Saved WeChat Screenshot Thumbnails */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-semibold text-slate-900">跟进时间轴</h4>
                <div className="space-y-2.5">
                  {(selected.activities || []).map((act) => (
                    <div key={act.id} className="p-3 rounded-xl bg-slate-50/70 border border-slate-100 text-xs space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-slate-400">
                        <span className="font-medium text-slate-600">
                          {act.channel} · {act.activity_type}
                          {act.new_status ? ` → ${act.new_status}` : ''}
                        </span>
                        <span className="tabular-nums">{act.created_at}</span>
                      </div>
                      <p className="text-slate-700 whitespace-pre-wrap leading-relaxed">{act.content}</p>
                      {act.screenshot_path && (
                        <div>
                          <img
                            src={`/uploads/${act.screenshot_path}`}
                            alt="沟通截图"
                            onClick={() => setLightboxSrc(`/uploads/${act.screenshot_path}`)}
                            className="max-h-36 rounded-lg border border-slate-200 cursor-zoom-in hover:opacity-90 transition-opacity object-contain bg-white"
                          />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )
        )}
      </SlideOver>

      {/* Deduplication Conflict Modal */}
      <Modal
        open={Boolean(currentDup)}
        onClose={() => {
          if (currentDup && currentDup.mode === 'resume') {
            void handleResolveDup('skip');
          } else {
            setDupQueue((prev) => prev.slice(1));
          }
        }}
        title={`查重提醒：检测到重复/疑似重复候选人${dupQueue.length > 1 ? `（剩余 ${dupQueue.length} 份）` : ''}`}
        subtitle={
          currentDup
            ? `来源：${currentDup.file} · 候选人「${currentDup.parsed.name || '未命名'}」（${currentDup.parsed.university || '院校未知'}）`
            : ''
        }
        maxWidth="max-w-2xl"
      >
        {currentDup && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                为防止重复建档导致微信跟进记录和客户推荐史割裂，建议优先点击<strong>「合并更新」</strong>
                ：将保留原候选人 ID、全部历史跟进与推荐记录，并用新简历补全现职、薪酬与附件。
              </div>
            </div>

            <div className="space-y-2.5">
              {currentDup.matches.map((m) => (
                <div
                  key={m.candidate.id}
                  className="p-3.5 rounded-xl border border-slate-200 bg-white space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-slate-900">{m.candidate.name}</span>
                      <StatusBadge status={m.candidate.status} />
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border ${
                          m.confidence === 'high'
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-amber-50 text-amber-700 border-amber-200'
                        }`}
                      >
                        {m.confidence === 'high' ? '高置信重复' : '疑似重复'}
                      </span>
                    </div>
                    <button
                      disabled={resolvingDup}
                      onClick={() => handleResolveDup('merge', m.candidate.id)}
                      className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-[11px] font-medium hover:bg-blue-700 disabled:opacity-50"
                    >
                      合并更新到此档案（保留历史跟进）
                    </button>
                  </div>

                  <div className="text-[11px] text-slate-600">
                    {m.candidate.highest_degree || '学历未知'} · {m.candidate.university || '院校未知'} ·{' '}
                    {m.candidate.current_company || '公司未知'} {m.candidate.current_title || ''}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {m.reasons.map((r, i) => (
                      <span
                        key={i}
                        className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px]"
                      >
                        匹配原因：{r}
                      </span>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                disabled={resolvingDup}
                onClick={() => handleResolveDup('skip')}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50"
              >
                跳过此条
              </button>
              <button
                type="button"
                disabled={resolvingDup}
                onClick={() => handleResolveDup('create')}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
              >
                仍作为新档案创建
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Anti-collision Conflict Warning Modal (from Candidate Drawer) */}
      <Modal
        open={Boolean(conflictModal)}
        onClose={() => setConflictModal(null)}
        title="防撞单预警：检测到同需求/同公司/同集团历史记录"
        subtitle={conflictModal ? `拟推荐至「${conflictModal.demandLabel}」` : ''}
      >
        {conflictModal && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2.5">
              <ShieldAlert className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <div>
                系统检测到该候选人存在同岗位、同公司或同集团的历史推荐/淘汰记录，请核对后再决定是否继续推荐。
              </div>
            </div>
            <div className="space-y-2">
              {conflictModal.conflicts.map((c, idx) => (
                <div
                  key={`${c.recommendation_id}-${idx}`}
                  className={`p-3 rounded-xl border text-xs space-y-1 ${
                    c.is_rejected ? 'bg-rose-50/70 border-rose-200' : 'bg-amber-50/70 border-amber-200'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900">
                      {c.group_name ? `${c.group_name} · ` : ''}
                      {c.company_name}
                    </span>
                    <StatusBadge status={c.stage} />
                  </div>
                  <p className={c.is_rejected ? 'text-rose-700 font-medium' : 'text-amber-900'}>{c.message}</p>
                </div>
              ))}
            </div>
            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setConflictModal(null)}
                className="px-4 py-2 rounded-xl border border-slate-200 text-xs font-medium text-slate-600"
              >
                取消推荐
              </button>
              <button
                type="button"
                disabled={forcingRec}
                onClick={async () => {
                  setForcingRec(true);
                  try {
                    await handleRecommendFromDrawer(true);
                  } finally {
                    setForcingRec(false);
                  }
                }}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-50"
              >
                已知悉风险，确认继续推荐
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Recycle Bin Modal */}
      <Modal
        open={trashOpen}
        onClose={() => setTrashOpen(false)}
        title="人才库回收站"
        subtitle="软删除的候选人保留在此，可一键找回；彻底删除将同时清除简历原件与沟通截图"
        maxWidth="max-w-2xl"
      >
        {loadingTrash ? (
          <div className="py-8 text-center text-xs text-slate-400">加载回收站中...</div>
        ) : trashList.length === 0 ? (
          <div className="py-10 text-center text-xs text-slate-400">回收站为空</div>
        ) : (
          <div className="space-y-2.5">
            {trashList.map((c) => (
              <div
                key={c.id}
                className="p-3.5 rounded-xl border border-slate-200 flex items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">
                    {c.name} · {c.highest_degree || '学历未知'}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5 truncate">
                    删除于 {c.deleted_at} · {c.university || '院校未知'} · {c.current_company || ''}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={async () => {
                      await api.restoreCandidate(c.id);
                      toast('success', `已恢复候选人「${c.name}」`);
                      setTrashList((prev) => prev.filter((x) => x.id !== c.id));
                      await load();
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[11px] font-medium hover:bg-emerald-100 flex items-center gap-1"
                  >
                    <RotateCcw className="w-3 h-3" />
                    恢复
                  </button>
                  <button
                    onClick={async () => {
                      if (!confirm(`确定彻底清除「${c.name}」及其所有简历、截图与跟进记录？此操作不可恢复！`)) return;
                      await api.permanentDeleteCandidate(c.id);
                      toast('info', '已彻底清理该候选人');
                      setTrashList((prev) => prev.filter((x) => x.id !== c.id));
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

      {/* Fullscreen Screenshot Lightbox Modal */}
      <Modal
        open={Boolean(lightboxSrc)}
        onClose={() => setLightboxSrc(null)}
        title="沟通截图原图预览"
        maxWidth="max-w-4xl"
      >
        {lightboxSrc && (
          <div className="flex flex-col items-center gap-3">
            <img src={lightboxSrc} alt="截图大图" className="max-h-[72vh] rounded-xl object-contain" />
            <a
              href={lightboxSrc}
              target="_blank"
              rel="noreferrer"
              className="text-xs text-blue-600 hover:underline"
            >
              在新标签页打开原图
            </a>
          </div>
        )}
      </Modal>
    </div>
  );
}
