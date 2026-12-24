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
  Mic,
  Download,
  Printer,
  EyeOff,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  ChevronUp,
  Briefcase,
  FolderKanban,
  FlaskConical,
  BookOpen,
  Award,
  Languages,
  Volume2,
  SlidersHorizontal,
  FileSpreadsheet,
  CheckCircle2,
  XCircle,
  ScanEye,
  RotateCw,
  ExternalLink,
  UserRound,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { ENABLE_WHISPER_FEATURES } from '../lib/features';
import { openPrintableReportWindow } from '../lib/reportPrint';
import { useReportTasks } from '../components/ReportTaskContext';
import {
  CANDIDATE_STATUSES,
  DEGREES,
  REC_STAGES,
  SCHOOL_TAG_OPTIONS,
  TALENT_TYPE_OPTIONS,
  type AsrStatus,
  type Candidate,
  type CandidateFilterParams,
  type ConflictItem,
  type Demand,
  type DuplicateMatch,
  type EducationEntry,
  type WorkExperienceEntry,
  type ProjectExperienceEntry,
  type ResearchExperienceEntry,
  type InterviewSummary6D,
  type NLHardFilters,
  type NLSearchResponse,
  type PendingDuplicateResume,
  type ReportTemplate,
  type ResumeParseSseDone,
  type SuggestedFollowUpTask,
} from '../types';
import {
  EmptyState,
  Modal,
  SchoolTag,
  SlideOver,
  StatusBadge,
  TableSkeleton,
  useToast,
} from '../components/ui';
import {
  fromDatetimeLocalValue,
  getNextStage,
  toDatetimeLocalValue,
} from '../components/pipeline/pipelineUtils';

interface ResumeFileProgressItem {
  index: number;
  filename: string;
  status: 'pending' | 'parsed' | 'duplicate' | 'error';
  action?: 'created' | 'merged' | 'skipped';
  ocrFallback?: boolean;
  candidateName?: string;
  error?: string;
}

type DetailTabKey = 'profile' | 'communication' | 'delivery';

function DetailSection({
  id,
  icon,
  title,
  description,
  action,
  children,
  className = '',
  onPaste,
  onDragOver,
  onDrop,
}: {
  id?: string;
  icon: React.ReactNode;
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  onPaste?: React.ClipboardEventHandler<HTMLElement>;
  onDragOver?: React.DragEventHandler<HTMLElement>;
  onDrop?: React.DragEventHandler<HTMLElement>;
}) {
  return (
    <section
      id={id}
      onPaste={onPaste}
      onDragOver={onDragOver}
      onDrop={onDrop}
      className={`scroll-mt-16 overflow-hidden rounded-2xl border border-slate-200/80 bg-white ${className}`}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-[13px] font-semibold text-slate-900">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-500">
              {icon}
            </span>
            {title}
          </h4>
          {description && <p className="mt-1 text-[11px] leading-relaxed text-slate-400">{description}</p>}
        </div>
        {action && <div className="flex shrink-0 items-center gap-1.5">{action}</div>}
      </header>
      <div className="p-4">{children}</div>
    </section>
  );
}

function parseNoteProvenance(notes: string) {
  const sources: Array<{ channel: string; url?: string }> = [];
  const noteLines: string[] = [];
  for (const raw of (notes || '').split(/\r?\n/)) {
    const line = raw.trim();
    const match = line.match(/^\[插件采集(?:·([^\]]+))?\]\s*(\S+)?\s*$/);
    if (match) {
      const maybeUrl = match[2];
      const url = maybeUrl && /^https?:\/\//i.test(maybeUrl) ? maybeUrl : undefined;
      sources.push({ channel: match[1] || '插件', url });
      if (maybeUrl && !url) noteLines.push(maybeUrl);
      continue;
    }
    noteLines.push(raw);
  }
  return { sources, humanNotes: noteLines.join('\n').trim() };
}

function renderLinkifiedText(text: string) {
  const input = text || '';
  const urlRe = /https?:\/\/[^\s\uFF08\uFF09<>"]+/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = urlRe.exec(input)) !== null) {
    let rawUrl = match[0];
    let trailing = '';
    // Trim unbalanced trailing ASCII ')' or punctuation without breaking URLs that contain balanced (...) query params
    while (rawUrl.length > 0) {
      const lastChar = rawUrl[rawUrl.length - 1];
      if (lastChar === ')') {
        const opens = (rawUrl.match(/\(/g) || []).length;
        const closes = (rawUrl.match(/\)/g) || []).length;
        if (closes > opens) {
          trailing = lastChar + trailing;
          rawUrl = rawUrl.slice(0, -1);
          continue;
        }
      } else if (lastChar === ',' || lastChar === '.' || lastChar === ';') {
        trailing = lastChar + trailing;
        rawUrl = rawUrl.slice(0, -1);
        continue;
      }
      break;
    }

    if (match.index > lastIndex) {
      nodes.push(<React.Fragment key={`t-${keyIdx++}`}>{input.slice(lastIndex, match.index)}</React.Fragment>);
    }

    let label = '查看原链接';
    try {
      const host = new URL(rawUrl).hostname.replace(/^www\./, '');
      if (host) label = `${host} 链接`;
    } catch {}

    nodes.push(
      <a
        key={`a-${keyIdx++}`}
        href={rawUrl}
        target="_blank"
        rel="noreferrer"
        className="font-medium text-blue-600 hover:underline break-all"
      >
        {label}
      </a>
    );

    if (trailing) {
      nodes.push(<React.Fragment key={`p-${keyIdx++}`}>{trailing}</React.Fragment>);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex === 0) return input;
  if (lastIndex < input.length) {
    nodes.push(<React.Fragment key={`t-${keyIdx++}`}>{input.slice(lastIndex)}</React.Fragment>);
  }
  return nodes;
}

export function CandidatesPage({
  onOpenMatchCandidate,
  initialCandidateId,
  initialTab,
  initialOpenUpload,
  onConsumedQuickAction,
  onSelectCandidateId,
}: {
  onOpenMatchCandidate: (candidateId: number) => void;
  initialCandidateId?: number | null;
  initialTab?: DetailTabKey | null;
  initialOpenUpload?: boolean;
  onConsumedQuickAction?: () => void;
  onSelectCandidateId?: (id: number | null) => void;
}) {
  const { toast, confirm } = useToast();
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [demands, setDemands] = useState<Demand[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const loadSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const scrollToRecRef = useRef(false);
  const [statusFilter, setStatusFilter] = useState('all');
  const [degreeFilter, setDegreeFilter] = useState('all');
  const [schoolTagFilter, setSchoolTagFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  // Multi-dimensional advanced filters
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [advFilters, setAdvFilters] = useState({
    minAge: '',
    maxAge: '',
    minWorkYears: '',
    minOverseasYears: '',
    maxSalary: '',
    location: '',
    talentType: 'all',
    minDegree: 'all',
    sortBy: 'updated_at',
    sortOrder: 'desc' as 'asc' | 'desc',
  });
  const [debouncedLocation, setDebouncedLocation] = useState('');

  // Batch selection & status update + Excel export
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [batchStatus, setBatchStatus] = useState<string>('已触达');
  const [batchNote, setBatchNote] = useState('');
  const [batchUpdating, setBatchUpdating] = useState(false);
  const [batchDeleting, setBatchDeleting] = useState(false);
  const [exportingExcel, setExportingExcel] = useState(false);
  const [creatingCandidate, setCreatingCandidate] = useState(false);

  // SSE Batch Resume Parse progress state
  const [sseProgressList, setSseProgressList] = useState<ResumeFileProgressItem[]>([]);
  const [sseDoneSummary, setSseDoneSummary] = useState<ResumeParseSseDone | null>(null);

  // AI Natural Language Search state
  const [nlQuery, setNlQuery] = useState('');
  const [nlLoading, setNlLoading] = useState(false);
  const [nlResult, setNlResult] = useState<NLSearchResponse | null>(null);

  // Modals & SlideOver
  const [selected, setSelected] = useState<Candidate | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTabKey>('profile');
  const [isEditing, setIsEditing] = useState(false);
  const [editForm, setEditForm] = useState<Partial<Candidate>>({});
  const [editSkillsText, setEditSkillsText] = useState('');
  const [editPublicationsText, setEditPublicationsText] = useState('');
  const [editCertificatesText, setEditCertificatesText] = useState('');
  const [editLanguagesText, setEditLanguagesText] = useState('');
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

  // Inline recommendation actions inside detail drawer
  const [quickRecDemandId, setQuickRecDemandId] = useState<number | ''>('');
  const [quickRecStage, setQuickRecStage] = useState('已推荐');
  const [quickRecSubmitting, setQuickRecSubmitting] = useState(false);
  const [recActionId, setRecActionId] = useState<number | null>(null);
  const [editingRecId, setEditingRecId] = useState<number | null>(null);
  const [recEditForm, setRecEditForm] = useState({
    interview_at: '',
    client_feedback: '',
    notes: '',
    risk_notes: '',
    reject_reason: '',
  });
  const [savingRecEdit, setSavingRecEdit] = useState(false);

  // Recycle Bin state
  const [trashOpen, setTrashOpen] = useState(false);
  const [trashList, setTrashList] = useState<Candidate[]>([]);
  const [loadingTrash, setLoadingTrash] = useState(false);

  // Screenshot Lightbox Modal (supports multi-image gallery navigation)
  const [lightboxGallery, setLightboxGallery] = useState<{ images: string[]; index: number } | null>(null);

  // WeChat quick update inside drawer (multi-image queue up to 6 + recommendation stage sync + follow-up task)
  const [wxText, setWxText] = useState('');
  const [wxImages, setWxImages] = useState<string[]>([]);
  const [wxChannel, setWxChannel] = useState('微信');
  const [wxLoading, setWxLoading] = useState(false);
  const wxFileInputRef = useRef<HTMLInputElement>(null);
  const [wxPending, setWxPending] = useState<{
    parsed: any;
    syncRec: boolean;
    recommendationId: number | '';
    recommendationStage: string;
    createTask: boolean;
    taskTitle: string;
    taskDueAt: string;
    taskType: SuggestedFollowUpTask['task_type'];
    taskPriority: 'high' | 'normal' | 'low';
  } | null>(null);
  const [wxCommitting, setWxCommitting] = useState(false);

  // Phase 2C: Phone Call Audio Transcription & 6-Dim Interview Summary inside drawer
  const [asrStatus, setAsrStatus] = useState<AsrStatus | null>(null);
  const [audioPanelOpen, setAudioPanelOpen] = useState(false);
  const [audioTranscriptInput, setAudioTranscriptInput] = useState('');
  const [audioTranscribing, setAudioTranscribing] = useState(false);
  const audioFileInputRef = useRef<HTMLInputElement>(null);
  const [interviewDraft, setInterviewDraft] = useState<{
    audio_path: string;
    transcript: string;
    mode: 'ai' | 'local_rules';
    backend?: string;
    summary: InterviewSummary6D;
    backfillProfile: boolean;
    createTask: boolean;
    taskTitle: string;
    taskDueAt: string;
  } | null>(null);
  const [applyingInterview, setApplyingInterview] = useState(false);
  const [expandedActivityIds, setExpandedActivityIds] = useState<Record<number, boolean>>({});

  // Outreach & Report Delivery Pipeline inside drawer (Phase 2C: Word .docx + blind mode + no_ai_comment)
  const [reportTemplates, setReportTemplates] = useState<ReportTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<number | ''>('');
  const [reportBlindMode, setReportBlindMode] = useState(false);
  const [candidateSelfComment, setCandidateSelfComment] = useState('');
  const [exportingDocx, setExportingDocx] = useState(false);
  const [toolDemandId, setToolDemandId] = useState<number | ''>('');
  const [toolHintError, setToolHintError] = useState('');
  const [generatedOutput, setGeneratedOutput] = useState<{
    kind: 'outreach' | 'report';
    demandId?: number;
    recommendationId?: number;
    title: string;
    content: string;
    warning?: string;
  } | null>(null);
  const [savingReport, setSavingReport] = useState(false);
  const [toolLoading, setToolLoading] = useState(false);
  const [toolPhase, setToolPhase] = useState<'connecting' | 'thinking' | 'streaming'>('connecting');
  const [toolElapsed, setToolElapsed] = useState(0);
  const streamAbortRef = useRef<AbortController | null>(null);
  const reportTasks = useReportTasks();
  const activeDrawerReportTask =
    selected && toolDemandId ? reportTasks.getTask(selected.id, Number(toolDemandId)) : null;
  const isDrawerReportRunning = activeDrawerReportTask?.status === 'running';

  // Auto-sync background report generation progress & cached result into drawer
  useEffect(() => {
    if (!selected || !toolDemandId || !activeDrawerReportTask) return;
    if (activeDrawerReportTask.status === 'error' && !activeDrawerReportTask.content) return;
    const demId = Number(toolDemandId);
    const matchedRec = (selected.recommendations || []).find((r) => r.demand_id === demId);
    setGeneratedOutput((prev) => {
      if (
        prev &&
        prev.kind === 'report' &&
        prev.demandId === demId &&
        prev.content === activeDrawerReportTask.content &&
        (prev.warning || '') === (activeDrawerReportTask.warning || '')
      ) {
        return prev;
      }
      return {
        kind: 'report',
        demandId: demId,
        recommendationId: matchedRec?.id,
        title: '候选人推荐报告 (中智 CIIC 标准模板)',
        content: activeDrawerReportTask.content,
        warning: activeDrawerReportTask.warning || undefined,
      };
    });
  }, [
    selected?.id,
    toolDemandId,
    activeDrawerReportTask?.status,
    activeDrawerReportTask?.content,
    activeDrawerReportTask?.warning,
  ]);
  const [copiedKey, setCopiedKey] = useState('');
  const copiedTimerRef = useRef<number | null>(null);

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
    work_experience: [],
    project_experience: [],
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

  // 300ms debounced search & location filter (immediate refresh when cleared)
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedQuery(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const trimmed = advFilters.location.trim();
    if (!trimmed) {
      setDebouncedLocation('');
      return;
    }
    const timer = window.setTimeout(() => setDebouncedLocation(trimmed), 300);
    return () => window.clearTimeout(timer);
  }, [advFilters.location]);

  const buildCurrentFilters = (): CandidateFilterParams => ({
    status: statusFilter,
    degree: degreeFilter,
    minDegree: advFilters.minDegree,
    universityTag: schoolTagFilter,
    search: debouncedQuery,
    minAge: advFilters.minAge,
    maxAge: advFilters.maxAge,
    minWorkYears: advFilters.minWorkYears,
    minOverseasYears: advFilters.minOverseasYears,
    maxSalary: advFilters.maxSalary,
    location: debouncedLocation,
    talentType: advFilters.talentType,
    sortBy: advFilters.sortBy,
    sortOrder: advFilters.sortOrder,
  });

  const activeAdvancedCount = [
    advFilters.minAge,
    advFilters.maxAge,
    advFilters.minWorkYears,
    advFilters.minOverseasYears,
    advFilters.maxSalary,
    advFilters.location.trim(),
    advFilters.talentType !== 'all' ? advFilters.talentType : '',
    advFilters.minDegree !== 'all' ? advFilters.minDegree : '',
  ].filter(Boolean).length;

  const totalActiveFilterCount =
    activeAdvancedCount +
    (statusFilter !== 'all' ? 1 : 0) +
    (degreeFilter !== 'all' ? 1 : 0) +
    (schoolTagFilter !== 'all' ? 1 : 0) +
    (query.trim() ? 1 : 0);

  const clearAllFilters = () => {
    setStatusFilter('all');
    setDegreeFilter('all');
    setSchoolTagFilter('all');
    setQuery('');
    setDebouncedQuery('');
    setAdvFilters({
      minAge: '',
      maxAge: '',
      minWorkYears: '',
      minOverseasYears: '',
      maxSalary: '',
      location: '',
      talentType: 'all',
      minDegree: 'all',
      sortBy: 'updated_at',
      sortOrder: 'desc',
    });
    setDebouncedLocation('');
    setNlResult(null);
    setNlQuery('');
  };

  const load = async () => {
    const seq = ++loadSeqRef.current;
    setLoading(true);
    setLoadError('');
    try {
      const list = await api.getCandidates(buildCurrentFilters());
      if (seq !== loadSeqRef.current) return;
      setCandidates(list);
      setSelectedIds((prev) => prev.filter((id) => list.some((c) => c.id === id)));
    } catch (e: any) {
      if (seq !== loadSeqRef.current) return;
      setLoadError(e.message || '加载失败');
      toast('error', e.message);
    } finally {
      if (seq === loadSeqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (nlResult) return;
    void load();
    return () => {
      loadSeqRef.current++;
    };
  }, [
    statusFilter,
    degreeFilter,
    schoolTagFilter,
    debouncedQuery,
    advFilters.minAge,
    advFilters.maxAge,
    advFilters.minWorkYears,
    advFilters.minOverseasYears,
    advFilters.maxSalary,
    debouncedLocation,
    advFilters.talentType,
    advFilters.minDegree,
    advFilters.sortBy,
    advFilters.sortOrder,
  ]);

  // Deep link: auto-open candidate drawer when initialCandidateId / tab is provided
  useEffect(() => {
    if (!initialCandidateId) return;
    if (selected?.id !== initialCandidateId) {
      void openDetail(initialCandidateId, false, {
        tab: initialTab === 'communication' ? 'communication' : undefined,
      });
    } else if (initialTab === 'communication' && detailTab !== 'communication') {
      scrollToRecRef.current = true;
      setDetailTab('communication');
    }
  }, [initialCandidateId, initialTab]);

  // Scroll to recommendation block after jumping from Pipeline
  useEffect(() => {
    if (!scrollToRecRef.current || !selected || detailTab !== 'communication') return;
    const timer = window.setTimeout(() => {
      scrollToRecRef.current = false;
      document
        .getElementById('candidate-recommendations')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [selected?.id, detailTab]);

  useEffect(() => {
    if (initialOpenUpload) {
      setSseProgressList([]);
      setSseDoneSummary(null);
      setUploadModalOpen(true);
      onConsumedQuickAction?.();
    }
  }, [initialOpenUpload]);

  useEffect(() => {
    api.getDemands().then((d) => setDemands(d.filter((x) => x.priority !== '已停止'))).catch(() => {});
    api
      .getReportTemplates()
      .then((res) => {
        setReportTemplates(res.templates || []);
        const def = (res.templates || []).find((t) => t.is_default === 1) || res.templates?.[0];
        if (def) setSelectedTemplateId(def.id);
      })
      .catch(() => {});
    if (ENABLE_WHISPER_FEATURES) {
      api.getAsrStatus().then(setAsrStatus).catch(() => {});
    }
  }, []);

  const copyText = async (val: string, key: string, label: string) => {
    if (!val) return;
    try {
      await navigator.clipboard.writeText(val);
      setCopiedKey(key);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
      }
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedKey((prev) => (prev === key ? '' : prev));
      }, 1600);
      toast('success', `已复制${label}`);
    } catch {
      toast('error', '复制失败，请手动选择文本复制');
    }
  };

  const stopActiveStream = (silent = false) => {
    const ac = streamAbortRef.current;
    if (!ac) return;
    streamAbortRef.current = null;
    ac.abort();
    if (silent) setToolLoading(false);
  };

  useEffect(() => {
    return () => {
      detailSeqRef.current++;
      stopActiveStream(true);
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const openDetail = async (
    id: number,
    syncHash = true,
    options?: { preserveTools?: boolean; tab?: DetailTabKey }
  ) => {
    const seq = ++detailSeqRef.current;
    const preserveTools = options?.preserveTools === true;
    try {
      const detail = await api.getCandidateDetail(id);
      if (seq !== detailSeqRef.current) return;
      if (!preserveTools) {
        stopActiveStream(true);
        setGeneratedOutput(null);
        setWxText('');
        setWxImages([]);
        setWxPending(null);
        setInterviewDraft(null);
        setAudioTranscriptInput('');
        setCandidateSelfComment('');
        setToolHintError('');
        setCopiedKey('');
        setDetailTab(options?.tab ?? 'profile');
        setQuickRecDemandId('');
        setQuickRecStage('已推荐');
        setEditingRecId(null);
        setRecActionId(null);
        if (options?.tab === 'communication') scrollToRecRef.current = true;
      }
      setSelected(detail);
      setIsEditing(false);
      if (syncHash) onSelectCandidateId?.(id);
    } catch (e: any) {
      if (seq !== detailSeqRef.current) return;
      toast('error', e.message);
    }
  };

  const closeDetail = () => {
    detailSeqRef.current++;
    stopActiveStream(true);
    setSelected(null);
    setIsEditing(false);
    setDetailTab('profile');
    onSelectCandidateId?.(null);
  };

  const handleToggleSelectAll = () => {
    if (candidates.length === 0) return;
    if (selectedIds.length === candidates.length) {
      setSelectedIds([]);
    } else {
      setSelectedIds(candidates.map((c) => c.id));
    }
  };

  const handleToggleSelectOne = (id: number) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const handleBatchStatusUpdate = async () => {
    if (selectedIds.length === 0 || batchUpdating) return;
    setBatchUpdating(true);
    try {
      const res = await api.batchUpdateCandidateStatus({
        ids: selectedIds,
        status: batchStatus,
        note: batchNote.trim() || undefined,
      });
      toast(
        'success',
        `已批量将 ${res.updatedCount} 位候选人更新为「${res.status}」${
          res.skippedCount > 0 ? `（${res.skippedCount} 位原状态一致已跳过）` : ''
        }`
      );
      setSelectedIds([]);
      setBatchNote('');
      await load();
    } catch (e: any) {
      toast('error', e.message || '批量更新状态失败');
    } finally {
      setBatchUpdating(false);
    }
  };

  const handleDeleteCandidate = async (c: Pick<Candidate, 'id' | 'name'>) => {
    const ok = await confirm({
      title: `将候选人「${c.name}」移入回收站？`,
      description: '移入后该候选人将暂不参与匹配与列表展示，可在右上角「回收站」随时恢复。',
      confirmLabel: '移入回收站',
      danger: true,
    });
    if (!ok) return;
    try {
      await api.deleteCandidate(c.id);
      if (selected?.id === c.id) closeDetail();
      setSelectedIds((prev) => prev.filter((id) => id !== c.id));
      toast('info', '候选人已移入回收站');
      await load();
    } catch (err: any) {
      toast('error', err.message || '删除失败');
    }
  };

  const handleBatchDelete = async () => {
    if (selectedIds.length === 0 || batchDeleting) return;
    const ids = [...selectedIds];
    const ok = await confirm({
      title: `将选中的 ${ids.length} 位候选人移入回收站？`,
      description: '移入回收站后这些候选人将暂不参与匹配与列表展示，可在右上角「回收站」随时恢复。',
      confirmLabel: '批量移入回收站',
      danger: true,
    });
    if (!ok) return;
    setBatchDeleting(true);
    try {
      const res = await api.batchDeleteCandidates(ids);
      if (selected && ids.includes(selected.id)) closeDetail();
      setSelectedIds([]);
      toast('info', `已将 ${res.deletedCount} 位候选人移入回收站`);
      await load();
    } catch (e: any) {
      toast('error', e.message || '批量删除失败');
    } finally {
      setBatchDeleting(false);
    }
  };

  const handleExportExcel = async () => {
    if (exportingExcel) return;
    setExportingExcel(true);
    try {
      const res = await api.exportCandidatesExcel(buildCurrentFilters());
      toast('success', `已导出筛选结果：${res.fileName}`);
    } catch (e: any) {
      toast('error', e.message || '导出 Excel 失败');
    } finally {
      setExportingExcel(false);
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
      work_experience: (selected.work_experience || []).map((w) => ({ ...w })),
      project_experience: (selected.project_experience || []).map((p) => ({ ...p })),
      research_experience: (selected.research_experience || []).map((r) => ({ ...r })),
      publications: [...(selected.publications || [])],
      certificates: [...(selected.certificates || [])],
      languages: [...(selected.languages || [])],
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
    setEditPublicationsText((selected.publications || []).join('\n'));
    setEditCertificatesText((selected.certificates || []).join('、'));
    setEditLanguagesText((selected.languages || []).join('、'));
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
      const workList = (editForm.work_experience || []).filter(
        (w) =>
          (w.company && w.company.trim()) ||
          (w.title && w.title.trim()) ||
          (w.description && w.description.trim())
      );
      const projectList = (editForm.project_experience || []).filter(
        (p) =>
          (p.name && p.name.trim()) ||
          (p.role && p.role.trim()) ||
          (p.description && p.description.trim())
      );
      const researchList = (editForm.research_experience || []).filter(
        (r) =>
          (r.title && r.title.trim()) ||
          (r.institution && r.institution.trim()) ||
          (r.description && r.description.trim())
      );
      const publications = editPublicationsText
        .split(/\r?\n+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const certificates = editCertificatesText
        .split(/[,，、;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const languages = editLanguagesText
        .split(/[,，、;；\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      await api.updateCandidate(selected.id, {
        ...editForm,
        skills,
        education_history: eduList,
        work_experience: workList,
        project_experience: projectList,
        research_experience: researchList,
        publications,
        certificates,
        languages,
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
    const fileArr = Array.from(files);
    setParsingResumes(true);
    setSseDoneSummary(null);
    setSseProgressList(
      fileArr.map((f, idx) => ({
        index: idx,
        filename: f.name,
        status: 'pending',
      }))
    );

    try {
      const res = await api.parseResumesStream(
        { files: fileArr, onDuplicate: 'warn' },
        (ev) => {
          setSseProgressList((prev) =>
            prev.map((item) =>
              item.index === ev.index
                ? {
                    ...item,
                    filename: ev.filename || item.filename,
                    status: ev.status,
                    action: ev.action,
                    ocrFallback: Boolean(ev.ocrFallback),
                    candidateName: ev.candidate?.name,
                    error: ev.error,
                  }
                : item
            )
          );
        }
      );

      setSseDoneSummary(res);
      const msgs: string[] = [];
      if (res.created.length > 0) msgs.push(`新增 ${res.created.length} 份`);
      if (res.merged.length > 0) msgs.push(`合并 ${res.merged.length} 份`);
      if (res.duplicates.length > 0) msgs.push(`${res.duplicates.length} 份命中查重待确认`);
      if (res.errors.length > 0) msgs.push(`${res.errors.length} 份失败`);
      if ((res.ocrFallbackFiles || []).length > 0) {
        msgs.push(`${res.ocrFallbackFiles.length} 份触发扫描 PDF 视觉识别`);
      }
      toast('success', `简历解析完成：${msgs.join('，') || '完成'}`);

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
      } else if (res.created.length === 1 && fileArr.length === 1 && res.errors.length === 0) {
        setUploadModalOpen(false);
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
    if (creatingCandidate) return;
    setCreatingCandidate(true);
    const workList = (form.work_experience || []).filter(
      (w) =>
        (w.company && w.company.trim()) ||
        (w.title && w.title.trim()) ||
        (w.description && w.description.trim())
    );
    const projectList = (form.project_experience || []).filter(
      (p) =>
        (p.name && p.name.trim()) ||
        (p.role && p.role.trim()) ||
        (p.description && p.description.trim())
    );
    const createPayload = {
      ...form,
      work_experience: workList,
      project_experience: projectList,
    };
    try {
      const created = await api.createCandidate({ ...createPayload, onDuplicate: 'warn' });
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
            parsed: createPayload,
            matches: err.data.matches || [],
          },
        ]);
      } else {
        toast('error', err.message);
      }
    } finally {
      setCreatingCandidate(false);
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
      setToolHintError('请先在上方下拉框选择一个目标职位');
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

  const submitQuickRecommendation = async (force: boolean): Promise<boolean> => {
    if (!selected) return false;
    const demandId = Number(quickRecDemandId);
    if (!demandId) return false;
    try {
      await api.createRecommendation({
        candidate_id: selected.id,
        demand_id: demandId,
        stage: quickRecStage,
        force,
      });
      return true;
    } catch (e: any) {
      if (e instanceof ApiError && e.status === 409 && e.data?.conflictWarning) {
        const lines = Array.isArray(e.data.conflicts)
          ? e.data.conflicts
              .map((c: ConflictItem) => `• ${c.message || `${c.company_name}（${c.stage}）`}`)
              .join('\n')
          : '检测到同职位/同公司/同集团 180 天内推荐或淘汰记录。';
        const ok = await confirm({
          title: '检测到重复推荐风险预警，仍要继续创建？',
          description: lines,
          confirmLabel: '已核实，继续创建',
          cancelLabel: '取消',
          danger: true,
        });
        if (!ok) return false;
        return submitQuickRecommendation(true);
      }
      throw e;
    }
  };

  const handleQuickCreateRecommendation = async () => {
    if (!selected || quickRecSubmitting) return;
    if (!quickRecDemandId) {
      toast('warning', '请先选择要推荐的目标职位');
      return;
    }
    const dem = demands.find((d) => d.id === Number(quickRecDemandId));
    setQuickRecSubmitting(true);
    try {
      const ok = await submitQuickRecommendation(false);
      if (!ok) return;
      toast(
        'success',
        `已推荐至「${dem ? `${dem.group_name ? `${dem.group_name} · ` : ''}${dem.company_name}` : `职位 #${quickRecDemandId}`}」`
      );
      setQuickRecDemandId('');
      await openDetail(selected.id, true, { preserveTools: true });
      await load();
    } catch (e: any) {
      toast('error', e.message || '创建推荐失败');
    } finally {
      setQuickRecSubmitting(false);
    }
  };

  const handleRecStageUpdate = async (rec: { id: number; demand_id: number }, nextStage: string) => {
    if (!selected) return;
    setRecActionId(rec.id);
    try {
      const updated = await api.updateRecommendationStage(rec.id, nextStage);
      toast(
        'success',
        `推荐进展已更新为「${nextStage}」${updated?.candidate_status ? `（候选人状态：${updated.candidate_status}）` : ''}`
      );
      await openDetail(selected.id, true, { preserveTools: true });
      await load();
    } catch (err: any) {
      toast('error', err.message || '推荐进展更新失败');
      await openDetail(selected.id, true, { preserveTools: true });
    } finally {
      setRecActionId(null);
    }
  };

  const handleRecWithdraw = async (rec: { id: number; company_name?: string }) => {
    if (!selected) return;
    const ok = await confirm({
      title: `撤回「${selected.name} → ${rec.company_name || '该职位'}」的推荐记录？`,
      description:
        '撤回后将删除该推进卡片，并自动根据候选人剩余在途推荐重新计算其人才库状态（无其他在途推荐时将回退至「沟通中」）。',
      confirmLabel: '确认撤回',
      cancelLabel: '保留记录',
      danger: true,
    });
    if (!ok) return;
    setRecActionId(rec.id);
    try {
      const res = await api.deleteRecommendation(rec.id);
      if (editingRecId === rec.id) setEditingRecId(null);
      toast(
        'info',
        `已撤回该推荐${res.candidate_status ? `，候选人状态已重算为「${res.candidate_status}」` : ''}`
      );
      await openDetail(selected.id, true, { preserveTools: true });
      await load();
    } catch (err: any) {
      toast('error', err.message || '撤回推荐失败');
    } finally {
      setRecActionId(null);
    }
  };

  const startEditRec = (rec: {
    id: number;
    interview_at?: string;
    client_feedback?: string;
    notes?: string;
    risk_notes?: string;
    reject_reason?: string;
  }) => {
    if (editingRecId === rec.id) {
      setEditingRecId(null);
      return;
    }
    setEditingRecId(rec.id);
    setRecEditForm({
      interview_at: toDatetimeLocalValue(rec.interview_at).value,
      client_feedback: rec.client_feedback || '',
      notes: rec.notes || '',
      risk_notes: rec.risk_notes || '',
      reject_reason: rec.reject_reason || '',
    });
  };

  const handleSaveRecEdit = async (rec: { id: number }) => {
    if (!selected || savingRecEdit) return;
    setSavingRecEdit(true);
    try {
      await api.updateRecommendation(rec.id, {
        interview_at: fromDatetimeLocalValue(recEditForm.interview_at),
        client_feedback: recEditForm.client_feedback.trim(),
        notes: recEditForm.notes.trim(),
        risk_notes: recEditForm.risk_notes.trim(),
        reject_reason: recEditForm.reject_reason.trim(),
      });
      toast('success', '推进记录已保存');
      setEditingRecId(null);
      await openDetail(selected.id, true, { preserveTools: true });
      await load();
    } catch (err: any) {
      toast('error', err.message || '保存推进记录失败');
    } finally {
      setSavingRecEdit(false);
    }
  };

  const appendWxImageFiles = (files: File[]) => {
    const remaining = Math.max(0, 6 - wxImages.length);
    if (remaining === 0) {
      toast('info', '单次最多支持 6 张微信聊天截图');
      return;
    }
    const valid = files.filter((f) => f.type.startsWith('image/')).slice(0, remaining);
    if (valid.length === 0) return;

    for (const file of valid) {
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        if (!dataUrl) return;
        setWxImages((prev) => (prev.length >= 6 ? prev : [...prev, dataUrl]));
      };
      reader.readAsDataURL(file);
    }
    toast('info', `已加入 ${valid.length} 张截图到队列（支持继续 Cmd+V 累加，最多 6 张）`);
  };

  const handleWxPaste = (e: React.ClipboardEvent) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    const imgFiles: File[] = [];
    for (const item of Array.from(items)) {
      if (item.type.startsWith('image/')) {
        const f = item.getAsFile();
        if (f) imgFiles.push(f);
      }
    }
    if (imgFiles.length > 0) {
      e.preventDefault();
      appendWxImageFiles(imgFiles);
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
    if (!selected || (!wxText.trim() && wxImages.length === 0)) return;
    setWxLoading(true);
    try {
      const res = await api.parseWechatUpdate(selected.id, {
        text: wxText.trim() || undefined,
        imageDataUrls: wxImages.length > 0 ? wxImages : undefined,
        channel: wxChannel,
        autoApply: false,
      });
      const st = res.suggested_task || res.parsed?.suggested_task;
      const defaultTomorrow = (() => {
        const d = new Date(Date.now() + 86400_000);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T10:00`;
      })();
      const dueLocal = st?.due_at ? String(st.due_at).replace(' ', 'T').slice(0, 16) : defaultTomorrow;
      const matchedRecId = res.parsed?.matched_recommendation_id ? Number(res.parsed.matched_recommendation_id) : '';
      const matchedRecStage = String(res.parsed?.suggested_recommendation_stage || '');
      const fallbackRec = (selected.recommendations || [])[0];
      setWxPending({
        parsed: res.parsed,
        syncRec: Boolean(matchedRecId && matchedRecStage),
        recommendationId: matchedRecId || (fallbackRec ? fallbackRec.id : ''),
        recommendationStage: matchedRecStage || (fallbackRec ? fallbackRec.stage : '面试中'),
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
        imageDataUrls: wxImages.length > 0 ? wxImages : undefined,
        syncRecommendation: wxPending.syncRec && Boolean(wxPending.recommendationId) && Boolean(wxPending.recommendationStage),
        recommendationId: wxPending.recommendationId ? Number(wxPending.recommendationId) : null,
        recommendationStage: wxPending.recommendationStage || '',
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
      const badges = [
        `状态：${wxPending.parsed.suggested_status}`,
        res.updated_recommendation ? `客户阶段已同步为「${res.updated_recommendation.stage}」` : '',
        res.created_task ? '已创建待办提醒' : '',
        res.screenshots?.length ? `已存档 ${res.screenshots.length} 张截图` : '',
      ].filter(Boolean);
      toast('success', `已落库更新（${badges.join(' · ')}）`);
      setWxPending(null);
      setWxText('');
      setWxImages([]);
      await openDetail(selected.id, true, { preserveTools: true });
      await load();
    } catch (e: any) {
      toast('error', e.message);
    } finally {
      setWxCommitting(false);
    }
  };

  const handleManualActivity = async () => {
    if (!selected || (!wxText.trim() && wxImages.length === 0)) return;
    try {
      await api.addActivity(selected.id, {
        channel: wxChannel,
        content: wxText.trim(),
        imageDataUrls: wxImages.length > 0 ? wxImages : undefined,
      });
      setWxText('');
      setWxImages([]);
      toast('success', '跟进记录已保存');
      await openDetail(selected.id, true, { preserveTools: true });
    } catch (e: any) {
      toast('error', e.message);
    }
  };

  // Phase 2C: Audio Upload -> Whisper Transcribe -> 6-Dim Interview Summary
  const buildInterviewDraft = (res: {
    audio_path: string;
    transcript: string;
    mode: 'ai' | 'local_rules';
    backend?: string;
    summary: InterviewSummary6D;
  }) => {
    const defaultTomorrow = (() => {
      const d = new Date(Date.now() + 86400_000);
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}T10:00`;
    })();
    const st = res.summary.suggested_task;
    const dueLocal = st?.due_at ? String(st.due_at).replace(' ', 'T').slice(0, 16) : defaultTomorrow;
    setInterviewDraft({
      audio_path: res.audio_path || '',
      transcript: res.transcript || '',
      mode: res.mode,
      backend: res.backend,
      summary: res.summary,
      backfillProfile: true,
      createTask: Boolean(st?.title || res.summary.risks_and_next_action),
      taskTitle: st?.title || (selected ? `${selected.name}：电话访谈后续跟进` : '电话访谈后续跟进'),
      taskDueAt: dueLocal,
    });
  };

  const handleAudioFileUpload = async (file: File | null) => {
    if (!selected || !file) return;
    setAudioTranscribing(true);
    try {
      const res = await api.transcribeCandidateAudio(selected.id, { file });
      setAudioTranscriptInput(res.transcript);
      buildInterviewDraft(res);
      toast('success', `录音转写并提炼 6 维访谈纪要完成（${res.backend}）`);
    } catch (e: any) {
      toast('error', e.message || '音频转写失败');
    } finally {
      setAudioTranscribing(false);
      if (audioFileInputRef.current) audioFileInputRef.current.value = '';
    }
  };

  const handleSummarizeTranscriptText = async () => {
    if (!selected || !audioTranscriptInput.trim()) return;
    setAudioTranscribing(true);
    try {
      const res = await api.summarizeCandidateInterview(selected.id, {
        transcript: audioTranscriptInput.trim(),
        audio_path: interviewDraft?.audio_path || '',
      });
      buildInterviewDraft(res);
      toast('success', `已提炼 6 维猎头访谈纪要（${res.mode === 'ai' ? 'AI 结构化' : '本地规则摘录'}）`);
    } catch (e: any) {
      toast('error', e.message || '提炼访谈纪要失败');
    } finally {
      setAudioTranscribing(false);
    }
  };

  const handleApplyInterviewSummary = async () => {
    if (!selected || !interviewDraft) return;
    setApplyingInterview(true);
    try {
      const res = await api.applyCandidateInterviewSummary(selected.id, {
        audio_path: interviewDraft.audio_path,
        transcript: interviewDraft.transcript,
        summary: interviewDraft.summary,
        backfillProfile: interviewDraft.backfillProfile,
        createTask: interviewDraft.createTask && Boolean(interviewDraft.taskTitle.trim()),
        task:
          interviewDraft.createTask && interviewDraft.taskTitle.trim()
            ? {
                title: interviewDraft.taskTitle.trim(),
                task_type: interviewDraft.summary.suggested_task?.task_type || 'follow_up',
                due_at: interviewDraft.taskDueAt.replace('T', ' '),
                priority: interviewDraft.summary.suggested_task?.priority || 'high',
                note: interviewDraft.summary.risks_and_next_action || '',
              }
            : null,
      });
      toast(
        'success',
        `6 维访谈纪要已存入时间轴${interviewDraft.backfillProfile ? '并回填档案' : ''}${res.created_task ? ' + 已建待办' : ''}`
      );
      setInterviewDraft(null);
      setAudioTranscriptInput('');
      setAudioPanelOpen(false);
      await openDetail(selected.id);
      await load();
    } catch (e: any) {
      toast('error', e.message || '保存访谈纪要失败');
    } finally {
      setApplyingInterview(false);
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
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = null;
    }
    setCopiedKey('');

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
        if (streamAbortRef.current !== ac) {
          await reader.cancel().catch(() => {});
          return;
        }
        if (done) break;
        buf += decoder.decode(value, { stream: true });
        const lines = buf.split('\n');
        buf = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const raw = trimmed.slice(5).trim();
          if (!raw) continue;
          let ev: any;
          try {
            ev = JSON.parse(raw);
          } catch {
            continue;
          }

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
      if (streamAbortRef.current !== ac) return;
      if (e?.name === 'AbortError') {
        toast('info', '已停止生成');
        setGeneratedOutput((prev) => (prev && prev.content ? prev : null));
      } else {
        toast('error', e.message || '生成失败');
        setGeneratedOutput((prev) => (prev && prev.content ? prev : null));
      }
    } finally {
      window.clearInterval(timer);
      if (streamAbortRef.current === ac) {
        setToolLoading(false);
        streamAbortRef.current = null;
      }
    }
  };

  const handleGenerateOutreach = () => {
    if (!selected) return;
    void runStreamTool(
      `/api/candidates/${selected.id}/outreach/stream`,
      { demandId: toolDemandId ? Number(toolDemandId) : undefined },
      'AI 定制触达话术',
      'outreach',
      toolDemandId ? Number(toolDemandId) : undefined
    );
  };

  const handleGenerateReport = () => {
    if (!selected) return;
    if (!toolDemandId) {
      setToolHintError('请先在上方下拉框选择一个目标职位，再生成推荐报告');
      toast('info', '请先选择目标职位');
      return;
    }
    setToolHintError('');
    const demId = Number(toolDemandId);
    const matchedDemand = demands.find((d) => d.id === demId);
    const matchedRec = (selected.recommendations || []).find((r) => r.demand_id === demId);
    void reportTasks.startReportGeneration({
      candidateId: selected.id,
      demandId: demId,
      candidateName: selected.name,
      demandTitle: matchedDemand?.company_name || `职位 #${demId}`,
      autoSaveRecommendationId: matchedRec?.id ?? null,
    });
  };

  const handleSaveReport = async () => {
    if (!selected || !generatedOutput || generatedOutput.kind !== 'report') return;
    const demId = generatedOutput.demandId || (toolDemandId ? Number(toolDemandId) : 0);
    if (!demId) {
      toast('info', '请先选择目标职位');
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

  const handleExportReportDocx = async () => {
    if (!selected) return;
    const demId = generatedOutput?.demandId || (toolDemandId ? Number(toolDemandId) : 0);
    if (!demId) {
      setToolHintError('请先选择目标职位，再导出 Word 推荐报告');
      toast('info', '请先选择目标职位');
      return;
    }
    setExportingDocx(true);
    try {
      const matchedRec = (selected.recommendations || []).find((r) => r.demand_id === demId);
      const res = await api.exportReportDocx({
        recommendationId: generatedOutput?.recommendationId || matchedRec?.id,
        candidateId: selected.id,
        demandId: demId,
        templateId: selectedTemplateId ? Number(selectedTemplateId) : undefined,
        blindMode: reportBlindMode,
        reportContent:
          generatedOutput?.kind === 'report'
            ? generatedOutput.content
            : matchedRec?.report_content || '',
        candidateSelfComment,
      });
      toast('success', `已导出 Word 推荐报告：${res.fileName}${res.blindMode ? '（已自动盲推脱敏）' : ''}`);
    } catch (e: any) {
      toast('error', e.message || '导出 Word 报告失败');
    } finally {
      setExportingDocx(false);
    }
  };

  const handlePrintReportPdf = () => {
    if (!selected) return;
    const demId = generatedOutput?.demandId || (toolDemandId ? Number(toolDemandId) : 0);
    const dem = demands.find((d) => d.id === demId);
    const matchedRec = (selected.recommendations || []).find((r) => r.demand_id === demId);
    const body =
      generatedOutput?.kind === 'report'
        ? generatedOutput.content
        : matchedRec?.report_content || selected.summary || '';
    openPrintableReportWindow({
      title: '候选人推荐报告',
      candidateName: reportBlindMode ? `${selected.name.slice(0, 1)}（盲推脱敏）` : selected.name,
      demandTitle: dem ? `${dem.group_name ? dem.group_name + ' · ' : ''}${dem.company_name}` : '目标岗位',
      blindMode: reportBlindMode,
      noAiComment: Boolean(dem?.no_ai_comment),
      reportContent: body,
      candidateSelfComment,
    });
  };

  const activeToolDemand = toolDemandId ? demands.find((d) => d.id === Number(toolDemandId)) || null : null;

  const noteMeta = parseNoteProvenance(selected?.notes || '');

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
            多因子查重防重复入库 · 全字段可编辑 · 微信截图自动保存预览 · 推荐报告存库归档与重复推荐预警
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={exportingExcel}
            onClick={() => void handleExportExcel()}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 flex items-center gap-1.5 transition-colors"
            title="导出当前筛选条件下的人才台账为 Excel (.xlsx)"
          >
            {exportingExcel ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-600" />
            ) : (
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
            )}
            导出数据
          </button>
          <button
            onClick={openTrash}
            className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium text-slate-600 hover:bg-slate-50 flex items-center gap-1.5 transition-colors"
          >
            <Archive className="w-3.5 h-3.5" />
            回收站
          </button>
          <button
            onClick={() => {
              setSseProgressList([]);
              setSseDoneSummary(null);
              setUploadModalOpen(true);
            }}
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

      {/* Filters + Collapsible Multi-dimensional Advanced Filter Bar */}
      <div className="bg-white rounded-2xl border border-slate-200/80 p-3 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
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

            <div className="flex flex-wrap items-center gap-1">
              {(['all', 'QS50', 'QS100', '985', '211', '海外高校'] as const).map((tag) => (
                <button
                  key={tag}
                  type="button"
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

            <button
              type="button"
              onClick={() => setAdvancedOpen((v) => !v)}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-medium border inline-flex items-center gap-1.5 transition-colors ${
                advancedOpen || activeAdvancedCount > 0
                  ? 'bg-blue-50 text-blue-700 border-blue-200'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              多维筛选
              {activeAdvancedCount > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-blue-600 text-white text-[10px] font-bold tabular-nums">
                  {activeAdvancedCount}
                </span>
              )}
              {advancedOpen ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
            </button>

            {totalActiveFilterCount > 0 && (
              <button
                type="button"
                onClick={clearAllFilters}
                className="px-2.5 py-1.5 rounded-xl text-[11px] font-medium text-rose-600 hover:bg-rose-50 inline-flex items-center gap-1 transition-colors"
              >
                <RotateCw className="w-3 h-3" />
                一键清空（{totalActiveFilterCount}）
              </button>
            )}
          </div>

          <div className="relative min-w-[240px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="实时搜姓名、院校、技术方向、公司、城市..."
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

        {/* Collapsible Advanced Filter Panel */}
        {advancedOpen && (
          <div className="pt-3 border-t border-slate-100 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 text-xs animate-fade-in-scale">
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">年龄上限（≤岁）</label>
              <input
                type="number"
                min={18}
                max={75}
                value={advFilters.maxAge}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, maxAge: e.target.value }))}
                placeholder="如 40"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">最低工作年限（≥年）</label>
              <input
                type="number"
                min={0}
                max={50}
                step="0.5"
                value={advFilters.minWorkYears}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, minWorkYears: e.target.value }))}
                placeholder="如 3"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">最低海外年限（≥年）</label>
              <input
                type="number"
                min={0}
                max={40}
                step="0.5"
                value={advFilters.minOverseasYears}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, minOverseasYears: e.target.value }))}
                placeholder="如 2"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">期望薪酬上限（≤万/年）</label>
              <input
                type="number"
                min={0}
                value={advFilters.maxSalary}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, maxSalary: e.target.value }))}
                placeholder="如 80"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">所在 / 意向城市</label>
              <input
                type="text"
                value={advFilters.location}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, location: e.target.value }))}
                placeholder="如 北京 / 深圳"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">专项类型</label>
              <select
                value={advFilters.talentType}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, talentType: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">全部专项</option>
                {TALENT_TYPE_OPTIONS.map((tp) => (
                  <option key={tp} value={tp}>
                    {tp}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">年龄下限（≥岁）</label>
              <input
                type="number"
                min={18}
                max={75}
                value={advFilters.minAge}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, minAge: e.target.value }))}
                placeholder="不限"
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 tabular-nums focus:outline-none focus:border-blue-500"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">最低学历门槛（≥）</label>
              <select
                value={advFilters.minDegree}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, minDegree: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">不限最低学历</option>
                <option value="本科">本科及以上</option>
                <option value="硕士">硕士及以上</option>
                <option value="博士">博士及以上</option>
                <option value="博士后">博士后</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">院校标签（含 C9/QS200）</label>
              <select
                value={schoolTagFilter}
                onChange={(e) => setSchoolTagFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="all">全部院校</option>
                {SCHOOL_TAG_OPTIONS.map((tag) => (
                  <option key={tag} value={tag}>
                    {tag}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">排序字段</label>
              <select
                value={advFilters.sortBy}
                onChange={(e) => setAdvFilters((prev) => ({ ...prev, sortBy: e.target.value }))}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="updated_at">最近更新</option>
                <option value="created_at">入库时间</option>
                <option value="age">年龄</option>
                <option value="work_years">工作年限</option>
                <option value="overseas_years">海外年限</option>
                <option value="expected_salary_min">期望薪酬</option>
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium text-slate-500 mb-1">排序方向</label>
              <select
                value={advFilters.sortOrder}
                onChange={(e) =>
                  setAdvFilters((prev) => ({ ...prev, sortOrder: e.target.value as 'asc' | 'desc' }))
                }
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white"
              >
                <option value="desc">降序（高到低 / 最新）</option>
                <option value="asc">升序（低到高 / 最早）</option>
              </select>
            </div>
            <div className="flex items-end">
              <div className="w-full px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px] text-slate-500 tabular-nums text-center">
                当前命中 <strong className="text-slate-900">{candidates.length}</strong> 人
              </div>
            </div>
          </div>
        )}
      </div>

      {loadError && !loading && (
        <div className="px-4 py-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 flex flex-wrap items-center justify-between gap-3">
          <span>人才库加载失败：{loadError}</span>
          <button
            onClick={() => void load()}
            className="px-3 py-1.5 rounded-lg bg-white border border-rose-200 text-rose-700 font-medium hover:bg-rose-100"
          >
            重新加载
          </button>
        </div>
      )}

      {/* Table with all 8 core fields + batch selection */}
      <div className="bg-white rounded-2xl border border-slate-200/80 overflow-hidden">
        {loading ? (
          <TableSkeleton rows={6} />
        ) : candidates.length === 0 ? (
          <EmptyState
            icon={<Upload className="w-5 h-5" />}
            title="人才库暂无匹配人选"
            description="支持批量拖入 PDF / Word (.docx/.doc) / 图片简历，实时 SSE 解析 8 大核心字段并自动打标 QS/985/211。"
            action={
              totalActiveFilterCount > 0 ? (
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800"
                >
                  清空全部筛选条件
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSseProgressList([]);
                    setSseDoneSummary(null);
                    setUploadModalOpen(true);
                  }}
                  className="px-3.5 py-2 rounded-xl bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  批量上传简历
                </button>
              )
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-500">
                  <th className="py-3 pl-4 pr-2 w-9">
                    <input
                      type="checkbox"
                      aria-label="全选当前列表候选人"
                      checked={candidates.length > 0 && selectedIds.length === candidates.length}
                      ref={(el) => {
                        if (el) {
                          el.indeterminate = selectedIds.length > 0 && selectedIds.length < candidates.length;
                        }
                      }}
                      onChange={handleToggleSelectAll}
                      className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                    />
                  </th>
                  <th className="py-3 px-3">候选人 / 现职</th>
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
                {candidates.map((c) => {
                  const checked = selectedIds.includes(c.id);
                  return (
                  <tr
                    key={c.id}
                    onClick={() => openDetail(c.id)}
                    className={`cursor-pointer transition-colors ${
                      checked ? 'bg-blue-50/45 hover:bg-blue-50/70' : 'hover:bg-slate-50/80'
                    }`}
                  >
                    <td className="py-3 pl-4 pr-2" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="checkbox"
                        aria-label={`选择 ${c.name}`}
                        checked={checked}
                        onChange={() => handleToggleSelectOne(c.id)}
                        className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                      />
                    </td>
                    <td className="py-3 px-3">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5 flex-wrap">
                        {c.name}
                        {(c.enrich_status === 'queued' || c.enrich_status === 'running') && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 text-[10px] rounded bg-blue-50 text-blue-700 border border-blue-200 font-medium">
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            后台补全中
                          </span>
                        )}
                        {c.enrich_status === 'failed' && (
                          <span
                            title={c.enrich_error || '后台履历补全失败'}
                            className="px-1.5 py-0.5 text-[10px] rounded bg-rose-50 text-rose-700 border border-rose-200 font-medium"
                          >
                            补全失败
                          </span>
                        )}
                        {c.enrich_status === 'done' && c.enrich_error && (
                          <span
                            title={c.enrich_error}
                            className="px-1.5 py-0.5 text-[10px] rounded bg-amber-50 text-amber-800 border border-amber-200 font-medium"
                          >
                            仅本地粗提
                          </span>
                        )}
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
                          const nextStatus = e.target.value;
                          try {
                            await api.updateCandidate(c.id, { status: nextStatus });
                            toast('success', `${c.name} 状态已更新为「${nextStatus}」`);
                            await load();
                          } catch (err: any) {
                            toast('error', err.message || '状态更新失败');
                            await load();
                          }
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
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => onOpenMatchCandidate(c.id)}
                          className="px-2.5 py-1.5 rounded-lg bg-blue-50 text-blue-700 hover:bg-blue-100 text-[11px] font-medium inline-flex items-center gap-1 transition-colors"
                        >
                          <Sparkles className="w-3 h-3" />
                          多岗匹配
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCandidate(c)}
                          title="移入回收站"
                          aria-label={`删除候选人 ${c.name}`}
                          className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Floating Batch Action Bar */}
      {selectedIds.length > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-30 w-[calc(100%-2rem)] max-w-2xl bg-slate-900 text-white rounded-2xl shadow-2xl border border-slate-700/80 px-4 py-3 flex flex-wrap items-center justify-between gap-3 animate-fade-in-scale">
          <div className="flex items-center gap-2 text-xs">
            <span className="px-2 py-0.5 rounded-full bg-blue-600 text-white font-bold tabular-nums">
              {selectedIds.length}
            </span>
            <span className="font-medium">位候选人已勾选</span>
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-[11px] text-slate-400 hover:text-white underline ml-1"
            >
              取消全选
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="批量修改目标状态"
              value={batchStatus}
              onChange={(e) => setBatchStatus(e.target.value)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white focus:outline-none focus:border-blue-500"
            >
              {CANDIDATE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  状态 → {s}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={batchNote}
              onChange={(e) => setBatchNote(e.target.value)}
              placeholder="变更备注（选填）"
              className="px-2.5 py-1.5 rounded-xl bg-slate-800 border border-slate-700 text-xs text-white placeholder:text-slate-400 w-36 focus:outline-none focus:border-blue-500"
            />
            <button
              type="button"
              disabled={batchUpdating || batchDeleting}
              onClick={() => void handleBatchStatusUpdate()}
              className="px-3.5 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-medium disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
            >
              {batchUpdating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              批量改状态
            </button>
            <button
              type="button"
              disabled={batchDeleting || batchUpdating}
              onClick={() => void handleBatchDelete()}
              className="px-3.5 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-medium disabled:opacity-50 inline-flex items-center gap-1.5 transition-colors"
            >
              {batchDeleting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
              {batchDeleting ? '正在删除...' : '批量删除'}
            </button>
          </div>
        </div>
      )}

      {/* Batch Upload Resume Modal (Real-time SSE Streaming Progress + OCR Fallback Badge) */}
      <Modal
        open={uploadModalOpen}
        onClose={() => !parsingResumes && setUploadModalOpen(false)}
        title="批量上传与 AI 多模态解析简历"
        subtitle="支持 PDF（含扫描 PDF 自动视觉 OCR）、Word (.docx / .doc)、图片简历，并发 3 实时推送进度并自动查重"
        maxWidth="max-w-2xl"
      >
        <div className="space-y-5">
          <input
            ref={fileInputRef}
            type="file"
            multiple
            accept=".pdf,.docx,.doc,.txt,.png,.jpg,.jpeg,.webp"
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
            className={`border-2 border-dashed rounded-2xl p-7 text-center transition-all ${
              parsingResumes
                ? 'border-blue-300 bg-blue-50/30 cursor-wait'
                : 'border-slate-300 hover:border-blue-400 bg-slate-50/70 hover:bg-blue-50/30 cursor-pointer'
            }`}
          >
            {parsingResumes ? (
              <div className="flex flex-col items-center gap-2">
                <Loader2 className="w-7 h-7 text-blue-600 animate-spin" />
                <p className="text-xs font-semibold text-slate-800">
                  正在并发解析简历（支持扫描件视觉 OCR 与多因子查重）...
                </p>
                {sseProgressList.length > 0 && (
                  <p className="text-[11px] text-blue-700 tabular-nums font-medium">
                    已完成 {sseProgressList.filter((i) => i.status !== 'pending').length} / {sseProgressList.length} 份
                  </p>
                )}
              </div>
            ) : (
              <div className="flex flex-col items-center gap-2">
                <Upload className="w-7 h-7 text-slate-400" />
                <p className="text-xs font-semibold text-slate-800">点击选择或拖拽简历文件到此处（最多一次 20 份）</p>
                <p className="text-[11px] text-slate-400">支持 .pdf / .docx / .doc / .png / .jpg / .txt</p>
              </div>
            )}
          </div>

          {/* Live Per-File SSE Progress List */}
          {sseProgressList.length > 0 && (
            <div className="space-y-2.5">
              {(() => {
                const doneCount = sseProgressList.filter((x) => x.status !== 'pending').length;
                const pct = Math.round((doneCount / Math.max(1, sseProgressList.length)) * 100);
                return (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="font-semibold text-slate-700">实时解析进度</span>
                      <span className="text-slate-500 tabular-nums">
                        {doneCount} / {sseProgressList.length}（{pct}%）
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          pct === 100 ? 'bg-emerald-500' : 'bg-blue-600'
                        }`}
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </div>
                );
              })()}

              <div className="max-h-52 overflow-y-auto rounded-xl border border-slate-200/80 divide-y divide-slate-100 text-xs">
                {sseProgressList.map((item) => (
                  <div key={item.index} className="px-3 py-2 flex items-center justify-between gap-2 bg-white">
                    <div className="min-w-0 flex items-center gap-2 flex-1">
                      {item.status === 'pending' && <Loader2 className="w-3.5 h-3.5 text-blue-600 animate-spin shrink-0" />}
                      {item.status === 'parsed' && <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                      {item.status === 'duplicate' && <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                      {item.status === 'error' && <XCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />}
                      <div className="min-w-0 flex-1">
                        <div className="font-medium text-slate-800 truncate">{item.filename}</div>
                        {item.candidateName && (
                          <div className="text-[10px] text-emerald-700 truncate">候选人：{item.candidateName}</div>
                        )}
                        {item.error && (
                          <div className="text-[10px] text-rose-600 truncate">{item.error}</div>
                        )}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {item.ocrFallback && (
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 text-[10px] font-medium">
                          <ScanEye className="w-3 h-3" /> 扫描视觉OCR
                        </span>
                      )}
                      <span
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold ${
                          item.status === 'pending'
                            ? 'bg-slate-100 text-slate-500'
                            : item.status === 'parsed'
                              ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                              : item.status === 'duplicate'
                                ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                : 'bg-rose-50 text-rose-700 border border-rose-200'
                        }`}
                      >
                        {item.status === 'pending'
                          ? '解析中'
                          : item.status === 'parsed'
                            ? item.action === 'merged'
                              ? '已合并'
                              : '已新增'
                            : item.status === 'duplicate'
                              ? '命中重复'
                              : '失败'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>

              {sseDoneSummary && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2 tabular-nums">
                    <span className="font-semibold text-emerald-700">新增 {sseDoneSummary.created.length}</span>
                    {sseDoneSummary.merged.length > 0 && (
                      <span className="font-semibold text-blue-700">合并 {sseDoneSummary.merged.length}</span>
                    )}
                    {sseDoneSummary.duplicates.length > 0 && (
                      <span className="font-semibold text-amber-700">待确认重复 {sseDoneSummary.duplicates.length}</span>
                    )}
                    {sseDoneSummary.errors.length > 0 && (
                      <span className="font-semibold text-rose-700">失败 {sseDoneSummary.errors.length}</span>
                    )}
                    {(sseDoneSummary.ocrFallbackFiles || []).length > 0 && (
                      <span className="text-indigo-700">
                        视觉 OCR {sseDoneSummary.ocrFallbackFiles.length} 份
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setUploadModalOpen(false)}
                    className="px-3 py-1 rounded-lg bg-slate-900 text-white font-medium hover:bg-slate-800"
                  >
                    完成并关闭
                  </button>
                </div>
              )}
            </div>
          )}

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

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-700">工作经历（含博士后，可选）</span>
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    work_experience: [
                      ...(form.work_experience || []),
                      { company: '', title: '', start_date: '', end_date: '', description: '' },
                    ],
                  })
                }
                className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                + 添加工作经历
              </button>
            </div>
            {(form.work_experience || []).map((w: WorkExperienceEntry, idx: number) => (
              <div key={idx} className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
                <div className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    value={w.company || ''}
                    onChange={(e) => {
                      const next = [...(form.work_experience || [])];
                      next[idx] = { ...w, company: e.target.value };
                      setForm({ ...form, work_experience: next });
                    }}
                    placeholder="任职单位/公司/高校"
                    className="col-span-4 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <input
                    value={w.title || ''}
                    onChange={(e) => {
                      const next = [...(form.work_experience || [])];
                      next[idx] = { ...w, title: e.target.value };
                      setForm({ ...form, work_experience: next });
                    }}
                    placeholder="职位/头衔（博士后）"
                    className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <input
                    value={w.start_date || ''}
                    onChange={(e) => {
                      const next = [...(form.work_experience || [])];
                      next[idx] = { ...w, start_date: e.target.value };
                      setForm({ ...form, work_experience: next });
                    }}
                    placeholder="开始 YYYY-MM"
                    className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <input
                    value={w.end_date || ''}
                    onChange={(e) => {
                      const next = [...(form.work_experience || [])];
                      next[idx] = { ...w, end_date: e.target.value };
                      setForm({ ...form, work_experience: next });
                    }}
                    placeholder="结束/至今"
                    className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = (form.work_experience || []).filter((_, i) => i !== idx);
                      setForm({ ...form, work_experience: next });
                    }}
                    className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                  >
                    ×
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={w.description || ''}
                  onChange={(e) => {
                    const next = [...(form.work_experience || [])];
                    next[idx] = { ...w, description: e.target.value };
                    setForm({ ...form, work_experience: next });
                  }}
                  placeholder="主要职责、技术方向与核心成果"
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] resize-y"
                />
              </div>
            ))}
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-700">项目经历（可选）</span>
              <button
                type="button"
                onClick={() =>
                  setForm({
                    ...form,
                    project_experience: [
                      ...(form.project_experience || []),
                      { name: '', role: '', start_date: '', end_date: '', description: '' },
                    ],
                  })
                }
                className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                + 添加项目经历
              </button>
            </div>
            {(form.project_experience || []).map((p: ProjectExperienceEntry, idx: number) => (
              <div key={idx} className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
                <div className="grid grid-cols-12 gap-1.5 items-center">
                  <input
                    value={p.name || ''}
                    onChange={(e) => {
                      const next = [...(form.project_experience || [])];
                      next[idx] = { ...p, name: e.target.value };
                      setForm({ ...form, project_experience: next });
                    }}
                    placeholder="项目/课题名称"
                    className="col-span-4 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <input
                    value={p.role || ''}
                    onChange={(e) => {
                      const next = [...(form.project_experience || [])];
                      next[idx] = { ...p, role: e.target.value };
                      setForm({ ...form, project_experience: next });
                    }}
                    placeholder="担任角色"
                    className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <input
                    value={p.start_date || ''}
                    onChange={(e) => {
                      const next = [...(form.project_experience || [])];
                      next[idx] = { ...p, start_date: e.target.value };
                      setForm({ ...form, project_experience: next });
                    }}
                    placeholder="开始 YYYY-MM"
                    className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <input
                    value={p.end_date || ''}
                    onChange={(e) => {
                      const next = [...(form.project_experience || [])];
                      next[idx] = { ...p, end_date: e.target.value };
                      setForm({ ...form, project_experience: next });
                    }}
                    placeholder="结束 YYYY-MM"
                    className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = (form.project_experience || []).filter((_, i) => i !== idx);
                      setForm({ ...form, project_experience: next });
                    }}
                    className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                  >
                    ×
                  </button>
                </div>
                <textarea
                  rows={2}
                  value={p.description || ''}
                  onChange={(e) => {
                    const next = [...(form.project_experience || [])];
                    next[idx] = { ...p, description: e.target.value };
                    setForm({ ...form, project_experience: next });
                  }}
                  placeholder="项目背景、职责与核心成果"
                  className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] resize-y"
                />
              </div>
            ))}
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
              disabled={creatingCandidate}
              className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {creatingCandidate && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              保存建档
            </button>
          </div>
        </form>
      </Modal>

      {/* Candidate Detail SlideOver */}
      <SlideOver
        open={Boolean(selected)}
        onClose={closeDetail}
        width="max-w-3xl"
        title={selected ? `${selected.name} · ${selected.highest_degree || '学历待补'}` : ''}
        subtitle={
          selected
            ? [selected.university || '院校待补', [selected.current_company, selected.current_title].filter(Boolean).join(' ')]
                .filter(Boolean)
                .join(' · ')
            : ''
        }
        headerRight={
          selected && !isEditing && (
            <div className="flex items-center gap-2">
              <button
                onClick={startEditing}
                className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-medium hover:bg-slate-50 flex items-center gap-1 transition-colors"
              >
                <Pencil className="w-3.5 h-3.5" />
                编辑
              </button>
              <button
                onClick={() => {
                  const id = selected.id;
                  closeDetail();
                  onOpenMatchCandidate(id);
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-xs font-medium hover:bg-blue-700 flex items-center gap-1 transition-colors"
              >
                <Sparkles className="w-3.5 h-3.5" />
                候选人匹配职位
              </button>
              <button
                onClick={() => void handleDeleteCandidate(selected)}
                title="移入回收站"
                className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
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

            {/* Work Experience Editor */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700">工作经历（含博士后）</span>
                <button
                  type="button"
                  onClick={() =>
                    setEditForm({
                      ...editForm,
                      work_experience: [
                        ...(editForm.work_experience || []),
                        { company: '', title: '', start_date: '', end_date: '', description: '' },
                      ],
                    })
                  }
                  className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  + 添加工作经历
                </button>
              </div>
              {(editForm.work_experience || []).length === 0 ? (
                <div className="text-[11px] text-slate-400">暂无工作经历，点击右上角可添加多段任职/博士后经历</div>
              ) : (
                <div className="space-y-2">
                  {(editForm.work_experience || []).map((w: WorkExperienceEntry, idx: number) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
                      <div className="grid grid-cols-12 gap-1.5 items-center">
                        <input
                          value={w.company || ''}
                          onChange={(e) => {
                            const next = [...(editForm.work_experience || [])];
                            next[idx] = { ...w, company: e.target.value };
                            setEditForm({ ...editForm, work_experience: next });
                          }}
                          placeholder="任职单位/公司/高校"
                          className="col-span-4 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <input
                          value={w.title || ''}
                          onChange={(e) => {
                            const next = [...(editForm.work_experience || [])];
                            next[idx] = { ...w, title: e.target.value };
                            setEditForm({ ...editForm, work_experience: next });
                          }}
                          placeholder="职位/头衔（博士后）"
                          className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <input
                          value={w.start_date || ''}
                          onChange={(e) => {
                            const next = [...(editForm.work_experience || [])];
                            next[idx] = { ...w, start_date: e.target.value };
                            setEditForm({ ...editForm, work_experience: next });
                          }}
                          placeholder="开始 YYYY-MM"
                          className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <input
                          value={w.end_date || ''}
                          onChange={(e) => {
                            const next = [...(editForm.work_experience || [])];
                            next[idx] = { ...w, end_date: e.target.value };
                            setEditForm({ ...editForm, work_experience: next });
                          }}
                          placeholder="结束/至今"
                          className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = (editForm.work_experience || []).filter((_, i) => i !== idx);
                            setEditForm({ ...editForm, work_experience: next });
                          }}
                          className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                        >
                          ×
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={w.description || ''}
                        onChange={(e) => {
                          const next = [...(editForm.work_experience || [])];
                          next[idx] = { ...w, description: e.target.value };
                          setEditForm({ ...editForm, work_experience: next });
                        }}
                        placeholder="主要职责、技术方向与核心成果"
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] resize-y"
                      />
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Project Experience Editor */}
            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/70 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-semibold text-slate-700">项目经历</span>
                <button
                  type="button"
                  onClick={() =>
                    setEditForm({
                      ...editForm,
                      project_experience: [
                        ...(editForm.project_experience || []),
                        { name: '', role: '', start_date: '', end_date: '', description: '' },
                      ],
                    })
                  }
                  className="px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  + 添加项目经历
                </button>
              </div>
              {(editForm.project_experience || []).length === 0 ? (
                <div className="text-[11px] text-slate-400">暂无项目经历，点击右上角可添加多段项目/课题经历</div>
              ) : (
                <div className="space-y-2">
                  {(editForm.project_experience || []).map((p: ProjectExperienceEntry, idx: number) => (
                    <div key={idx} className="rounded-lg border border-slate-200 bg-white p-2 space-y-1.5">
                      <div className="grid grid-cols-12 gap-1.5 items-center">
                        <input
                          value={p.name || ''}
                          onChange={(e) => {
                            const next = [...(editForm.project_experience || [])];
                            next[idx] = { ...p, name: e.target.value };
                            setEditForm({ ...editForm, project_experience: next });
                          }}
                          placeholder="项目/课题名称"
                          className="col-span-4 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <input
                          value={p.role || ''}
                          onChange={(e) => {
                            const next = [...(editForm.project_experience || [])];
                            next[idx] = { ...p, role: e.target.value };
                            setEditForm({ ...editForm, project_experience: next });
                          }}
                          placeholder="担任角色"
                          className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <input
                          value={p.start_date || ''}
                          onChange={(e) => {
                            const next = [...(editForm.project_experience || [])];
                            next[idx] = { ...p, start_date: e.target.value };
                            setEditForm({ ...editForm, project_experience: next });
                          }}
                          placeholder="开始 YYYY-MM"
                          className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <input
                          value={p.end_date || ''}
                          onChange={(e) => {
                            const next = [...(editForm.project_experience || [])];
                            next[idx] = { ...p, end_date: e.target.value };
                            setEditForm({ ...editForm, project_experience: next });
                          }}
                          placeholder="结束 YYYY-MM"
                          className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                        />
                        <button
                          type="button"
                          onClick={() => {
                            const next = (editForm.project_experience || []).filter((_, i) => i !== idx);
                            setEditForm({ ...editForm, project_experience: next });
                          }}
                          className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                        >
                          ×
                        </button>
                      </div>
                      <textarea
                        rows={2}
                        value={p.description || ''}
                        onChange={(e) => {
                          const next = [...(editForm.project_experience || [])];
                          next[idx] = { ...p, description: e.target.value };
                          setEditForm({ ...editForm, project_experience: next });
                        }}
                        placeholder="项目背景、职责与核心成果"
                        className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] resize-y"
                      />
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">我的技能 / 研究方向标签（用顿号、逗号分隔）</label>
              <input
                value={editSkillsText}
                onChange={(e) => setEditSkillsText(e.target.value)}
                placeholder="如：大模型、算力调度、液冷、具身机器人"
                className="w-full px-3 py-2 rounded-xl border border-slate-200"
              />
            </div>

            <div className="space-y-2 border-t border-slate-100 pt-3">
              <div className="flex items-center justify-between">
                <label className="text-[11px] font-medium text-slate-600 flex items-center gap-1">
                  <FlaskConical className="w-3.5 h-3.5 text-slate-400" />
                  科研经历（仅原文有独立板块时解析）
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setEditForm({
                      ...editForm,
                      research_experience: [
                        ...(editForm.research_experience || []),
                        { title: '', institution: '', role: '', start_date: '', end_date: '', description: '' },
                      ],
                    })
                  }
                  className="text-[11px] font-medium text-blue-600 hover:underline"
                >
                  + 添加科研经历
                </button>
              </div>
              {(editForm.research_experience || []).map((r: ResearchExperienceEntry, idx: number) => (
                <div key={idx} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50/60 space-y-2">
                  <div className="grid grid-cols-12 gap-1.5 items-center">
                    <input
                      value={r.title || ''}
                      onChange={(e) => {
                        const next = [...(editForm.research_experience || [])];
                        next[idx] = { ...r, title: e.target.value };
                        setEditForm({ ...editForm, research_experience: next });
                      }}
                      placeholder="课题/研究方向"
                      className="col-span-4 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    />
                    <input
                      value={r.institution || ''}
                      onChange={(e) => {
                        const next = [...(editForm.research_experience || [])];
                        next[idx] = { ...r, institution: e.target.value };
                        setEditForm({ ...editForm, research_experience: next });
                      }}
                      placeholder="实验室/高校"
                      className="col-span-3 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    />
                    <input
                      value={r.role || ''}
                      onChange={(e) => {
                        const next = [...(editForm.research_experience || [])];
                        next[idx] = { ...r, role: e.target.value };
                        setEditForm({ ...editForm, research_experience: next });
                      }}
                      placeholder="角色"
                      className="col-span-2 px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    />
                    <input
                      value={r.start_date || ''}
                      onChange={(e) => {
                        const next = [...(editForm.research_experience || [])];
                        next[idx] = { ...r, start_date: e.target.value };
                        setEditForm({ ...editForm, research_experience: next });
                      }}
                      placeholder="起始"
                      className="col-span-1 px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    />
                    <input
                      value={r.end_date || ''}
                      onChange={(e) => {
                        const next = [...(editForm.research_experience || [])];
                        next[idx] = { ...r, end_date: e.target.value };
                        setEditForm({ ...editForm, research_experience: next });
                      }}
                      placeholder="结束"
                      className="col-span-1 px-1.5 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px]"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const next = (editForm.research_experience || []).filter((_, i) => i !== idx);
                        setEditForm({ ...editForm, research_experience: next });
                      }}
                      className="col-span-1 text-slate-400 hover:text-rose-600 flex justify-center"
                    >
                      ×
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={r.description || ''}
                    onChange={(e) => {
                      const next = [...(editForm.research_experience || [])];
                      next[idx] = { ...r, description: e.target.value };
                      setEditForm({ ...editForm, research_experience: next });
                    }}
                    placeholder="研究内容与成果"
                    className="w-full px-2 py-1.5 rounded-lg border border-slate-200 bg-white text-[11px] resize-y"
                  />
                </div>
              ))}
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-600 mb-1">论文成果（每行一篇）</label>
              <textarea
                rows={2}
                value={editPublicationsText}
                onChange={(e) => setEditPublicationsText(e.target.value)}
                placeholder="如：2024 · Nature Communications · 一作 · 论文标题"
                className="w-full p-2.5 rounded-xl border border-slate-200 text-xs"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">资格证书（用顿号、逗号分隔）</label>
                <input
                  value={editCertificatesText}
                  onChange={(e) => setEditCertificatesText(e.target.value)}
                  placeholder="如：CPA、PMP、一级建造师"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-slate-600 mb-1">语言能力（用顿号、逗号分隔）</label>
                <input
                  value={editLanguagesText}
                  onChange={(e) => setEditLanguagesText(e.target.value)}
                  placeholder="如：英语 CET-6、俄语工作语言"
                  className="w-full px-3 py-2 rounded-xl border border-slate-200"
                />
              </div>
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
              <label className="block text-[11px] font-medium text-slate-600 mb-1">顾问备注（离职动机、家庭/落户诉求、注意事项等）</label>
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
            <div>
              {/* Detail Tabs */}
              <div className="sticky top-0 z-10 -mx-6 -mt-5 mb-5 border-b border-slate-100 bg-white/95 px-6 backdrop-blur">
                <div className="flex items-center gap-1" role="tablist" aria-label="人才详情分区">
                  {(
                    [
                      { key: 'profile', label: '档案信息', icon: UserRound },
                      { key: 'communication', label: '沟通与进展', icon: MessageSquare },
                      { key: 'delivery', label: 'AI 交付', icon: Sparkles },
                    ] as const
                  ).map((tab) => {
                    const Icon = tab.icon;
                    const active = detailTab === tab.key;
                    return (
                      <button
                        key={tab.key}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setDetailTab(tab.key)}
                        className={`relative flex items-center gap-1.5 px-3 py-3 text-xs font-medium transition-colors ${
                          active ? 'text-blue-700' : 'text-slate-500 hover:text-slate-900'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        {tab.label}
                        {active && (
                          <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-blue-600" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {detailTab === 'profile' && (
                <div className="space-y-4">
                  <DetailSection
                    icon={<UserRound className="h-3.5 w-3.5" />}
                    title="核心画像"
                    description="8 项核心字段与联系方式；点击右上角「编辑」修改后将自动重算院校属性。"
                  >
                    <div className="space-y-4">
                      <div className="grid grid-cols-2 gap-x-4 gap-y-4 rounded-xl border border-slate-100 bg-slate-50/70 p-4 text-xs sm:grid-cols-4">
                        <div>
                          <span className="block text-[11px] text-slate-500">跟进状态</span>
                          <div className="mt-1">
                            <StatusBadge status={selected.status} />
                          </div>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">最高学历</span>
                          <span className="mt-1 block font-semibold text-slate-900">
                            {selected.highest_degree || '—'}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">性别 / 年龄</span>
                          <span className="mt-1 block font-semibold tabular-nums text-slate-900">
                            {[selected.gender, selected.age ? `${selected.age}岁` : ''].filter(Boolean).join(' / ') || '—'}
                            {selected.birth_year ? (
                              <span className="ml-1 text-[11px] font-normal text-slate-400">({selected.birth_year}年生)</span>
                            ) : null}
                          </span>
                        </div>
                        <div>
                          <span className="block text-[11px] text-slate-500">工作 / 海外年限</span>
                          <span className="mt-1 block font-semibold tabular-nums text-slate-900">
                            {selected.work_years != null ? `${selected.work_years}年` : '—'}
                            {selected.overseas_years ? ` (海外${selected.overseas_years}年)` : ''}
                          </span>
                        </div>
                        <div className="col-span-2">
                          <span className="block text-[11px] text-slate-500">毕业院校 & 属性</span>
                          <div className="mt-1 font-semibold text-slate-900">{selected.university || '—'}</div>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {selected.school_tags.map((t) => (
                              <SchoolTag key={t} tag={t} />
                            ))}
                          </div>
                        </div>
                        <div className="col-span-2">
                          <span className="block text-[11px] text-slate-500">期望薪酬区间 & 所在城市</span>
                          <span className="mt-1 block font-semibold tabular-nums text-slate-900">
                            {selected.expected_salary_text || '待确认'}
                          </span>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3 w-3 text-slate-400" />
                              {selected.location || '城市待补'}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2.5 text-xs sm:grid-cols-3">
                        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            <div className="min-w-0">
                              <span className="block text-[11px] text-slate-500">手机号</span>
                              <span className="block truncate font-medium tabular-nums text-slate-800">
                                {selected.phone || '未填写'}
                              </span>
                            </div>
                          </div>
                          {selected.phone && (
                            <button
                              onClick={() => copyText(selected.phone, 'phone', '手机号')}
                              className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                              title="复制手机号"
                            >
                              {copiedKey === 'phone' ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <MessageSquare className="h-3.5 w-3.5 shrink-0 text-emerald-500" />
                            <div className="min-w-0">
                              <span className="block text-[11px] text-slate-500">微信号</span>
                              <span className="block truncate font-medium text-slate-800">
                                {selected.wechat || '未填写'}
                              </span>
                            </div>
                          </div>
                          {selected.wechat && (
                            <button
                              onClick={() => copyText(selected.wechat, 'wechat', '微信号')}
                              className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                              title="复制微信号"
                            >
                              {copiedKey === 'wechat' ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
                          <div className="flex min-w-0 items-center gap-2">
                            <Mail className="h-3.5 w-3.5 shrink-0 text-blue-500" />
                            <div className="min-w-0">
                              <span className="block text-[11px] text-slate-500">邮箱</span>
                              <span className="block truncate font-medium text-slate-800">
                                {selected.email || '未填写'}
                              </span>
                            </div>
                          </div>
                          {selected.email && (
                            <button
                              onClick={() => copyText(selected.email, 'email', '邮箱')}
                              className="shrink-0 rounded-lg p-1.5 text-slate-500 hover:bg-slate-100"
                              title="复制邮箱"
                            >
                              {copiedKey === 'email' ? (
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                              ) : (
                                <Copy className="h-3.5 w-3.5" />
                              )}
                            </button>
                          )}
                        </div>
                      </div>

                      {(selected.resume_stored_path || noteMeta.sources.length > 0) && (
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-slate-100 pt-3 text-[11px] text-slate-500">
                          {selected.resume_stored_path && (
                            <a
                              href={`/uploads/${selected.resume_stored_path}`}
                              target="_blank"
                              rel="noreferrer"
                              className="inline-flex items-center gap-1 text-blue-600 hover:underline"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              原始简历：{selected.resume_file_name}
                            </a>
                          )}
                          {noteMeta.sources.map((src, i) => (
                            <span key={i} className="inline-flex items-center gap-1.5">
                              <span className="rounded-md border border-slate-200 bg-slate-50 px-1.5 py-0.5 font-medium text-slate-600">
                                来源 · {src.channel}
                              </span>
                              {src.url && (
                                <a
                                  href={src.url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="inline-flex items-center gap-0.5 text-blue-600 hover:underline"
                                >
                                  查看原页面 <ExternalLink className="h-3 w-3" />
                                </a>
                              )}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </DetailSection>

                  <DetailSection
                    icon={<Briefcase className="h-3.5 w-3.5" />}
                    title="背景与履历"
                    description="专项适配、技能方向，以及教育 / 工作 / 项目经历。"
                  >
                    <div className="space-y-4 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="w-16 shrink-0 text-[11px] font-semibold text-slate-500">专项适配</span>
                        <div className="flex flex-1 flex-wrap gap-1.5">
                          {(selected.talent_types || []).length > 0 ? (
                            selected.talent_types.map((t) => (
                              <span
                                key={t}
                                className="rounded-md border border-indigo-200/70 bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700"
                              >
                                {t}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-400">未标注</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-start gap-2">
                        <span className="w-16 shrink-0 pt-0.5 text-[11px] font-semibold text-slate-500">我的技能</span>
                        <div className="flex flex-1 flex-wrap gap-1.5">
                          {(selected.skills || []).length > 0 ? (
                            selected.skills.map((sk) => (
                              <span
                                key={sk}
                                className="rounded-md border border-slate-200/80 bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700"
                              >
                                {sk}
                              </span>
                            ))
                          ) : (
                            <span className="text-[11px] text-slate-400">暂无技能标签</span>
                          )}
                        </div>
                      </div>

                      {(selected.languages || []).length > 0 && (
                        <div className="flex flex-wrap items-start gap-2">
                          <span className="flex w-16 shrink-0 items-center gap-1 pt-0.5 text-[11px] font-semibold text-slate-500">
                            <Languages className="h-3 w-3 text-slate-400" />
                            语言能力
                          </span>
                          <div className="flex flex-1 flex-wrap gap-1.5">
                            {(selected.languages || []).map((lang) => (
                              <span
                                key={lang}
                                className="rounded-md border border-sky-200/80 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800"
                              >
                                {lang}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {(selected.certificates || []).length > 0 && (
                        <div className="flex flex-wrap items-start gap-2">
                          <span className="flex w-16 shrink-0 items-center gap-1 pt-0.5 text-[11px] font-semibold text-slate-500">
                            <Award className="h-3 w-3 text-slate-400" />
                            资格证书
                          </span>
                          <div className="flex flex-1 flex-wrap gap-1.5">
                            {(selected.certificates || []).map((cert) => (
                              <span
                                key={cert}
                                className="rounded-md border border-emerald-200/80 bg-emerald-50 px-2 py-0.5 text-[11px] text-emerald-800"
                              >
                                {cert}
                              </span>
                            ))}
                          </div>
                        </div>
                      )}

                      {(selected.education_history || []).length > 0 && (
                        <div className="space-y-2 border-t border-slate-100 pt-3">
                          <h5 className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                            <GraduationCap className="h-3.5 w-3.5 text-slate-400" />
                            教育经历（本 / 硕 / 博）
                          </h5>
                          <div className="space-y-1.5">
                            {(selected.education_history || []).map((ed, i) => (
                              <div key={i} className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                                <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                  {ed.degree || '学历'}
                                </span>
                                <span className="font-medium text-slate-900">{ed.school}</span>
                                {ed.major && <span className="text-slate-500">· {ed.major}</span>}
                                {(ed.start_year || ed.end_year) && (
                                  <span className="tabular-nums text-slate-400">
                                    ({ed.start_year || '?'}–{ed.end_year || '?'})
                                  </span>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {(selected.work_experience || []).length > 0 && (
                        <div className="space-y-2 border-t border-slate-100 pt-3">
                          <h5 className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                            <Briefcase className="h-3.5 w-3.5 text-slate-400" />
                            工作经历
                          </h5>
                          <div className="space-y-2.5">
                            {(selected.work_experience || []).map((w, i) => (
                              <div key={i} className="text-xs text-slate-700">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-slate-900">{w.company || '—'}</span>
                                  {w.title && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                      {w.title}
                                    </span>
                                  )}
                                  {(w.start_date || w.end_date) && (
                                    <span className="tabular-nums text-slate-400">
                                      ({w.start_date || '?'} – {w.end_date || '至今'})
                                    </span>
                                  )}
                                </div>
                                {w.description && (
                                  <div className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-600">
                                    {w.description}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {(selected.project_experience || []).length > 0 && (
                        <div className="space-y-2 border-t border-slate-100 pt-3">
                          <h5 className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                            <FolderKanban className="h-3.5 w-3.5 text-slate-400" />
                            项目经历
                          </h5>
                          <div className="space-y-2.5">
                            {(selected.project_experience || []).map((p, i) => (
                              <div key={i} className="text-xs text-slate-700">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-slate-900">{p.name || '—'}</span>
                                  {p.role && (
                                    <span className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] font-medium text-slate-600">
                                      {p.role}
                                    </span>
                                  )}
                                  {(p.start_date || p.end_date) && (
                                    <span className="tabular-nums text-slate-400">
                                      ({p.start_date || '?'} – {p.end_date || '?'})
                                    </span>
                                  )}
                                </div>
                                {p.description && (
                                  <div className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-600">
                                    {p.description}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {(selected.research_experience || []).length > 0 && (
                        <div className="space-y-2 border-t border-slate-100 pt-3">
                          <h5 className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                            <FlaskConical className="h-3.5 w-3.5 text-slate-400" />
                            科研经历
                          </h5>
                          <div className="space-y-2.5">
                            {(selected.research_experience || []).map((r, i) => (
                              <div key={i} className="text-xs text-slate-700">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium text-slate-900">{r.title || '—'}</span>
                                  {r.institution && (
                                    <span className="text-[11px] text-slate-500">{r.institution}</span>
                                  )}
                                  {r.role && (
                                    <span className="rounded bg-violet-50 px-1.5 py-0.5 text-[11px] font-medium text-violet-700">
                                      {r.role}
                                    </span>
                                  )}
                                  {(r.start_date || r.end_date) && (
                                    <span className="tabular-nums text-slate-400">
                                      ({r.start_date || '?'} – {r.end_date || '?'})
                                    </span>
                                  )}
                                </div>
                                {r.description && (
                                  <div className="mt-1 whitespace-pre-wrap leading-relaxed text-slate-600">
                                    {r.description}
                                  </div>
                                )}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {(selected.publications || []).length > 0 && (
                        <div className="space-y-2 border-t border-slate-100 pt-3">
                          <h5 className="flex items-center gap-1.5 text-[11px] font-semibold text-slate-500">
                            <BookOpen className="h-3.5 w-3.5 text-slate-400" />
                            论文成果
                          </h5>
                          <ul className="list-disc space-y-1 pl-4 text-xs text-slate-700">
                            {(selected.publications || []).map((pub, i) => (
                              <li key={i} className="leading-relaxed">
                                {pub}
                              </li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  </DetailSection>

                  {(selected.summary || noteMeta.humanNotes) && (
                    <DetailSection
                      icon={<StickyNote className="h-3.5 w-3.5" />}
                      title="亮点与备注"
                      description="画像亮点为结构化摘要；顾问备注仅记录人工补充信息（插件采集来源已归入「核心画像」底部）。"
                    >
                      <div className="space-y-3 text-xs">
                        {selected.summary && (
                          <div>
                            <div className="mb-1 text-[11px] font-semibold text-slate-500">画像亮点</div>
                            <p className="whitespace-pre-wrap leading-relaxed text-slate-700">{selected.summary}</p>
                          </div>
                        )}
                        {noteMeta.humanNotes && (
                          <div className="rounded-xl border border-amber-200/70 bg-amber-50/60 p-3">
                            <div className="mb-1 flex items-center gap-1 text-[11px] font-semibold text-amber-900">
                              <StickyNote className="h-3.5 w-3.5 text-amber-600" />
                              顾问备注
                            </div>
                            <div className="whitespace-pre-wrap leading-relaxed text-slate-700">
                              {noteMeta.humanNotes}
                            </div>
                          </div>
                        )}
                      </div>
                    </DetailSection>
                  )}
                </div>
              )}

              {detailTab === 'communication' && (
                <div className="space-y-4">
                  {/* WeChat Multi-Image Screenshot / Text Quick Progress Updater (Phase 2C) */}
                  <DetailSection
                    onPaste={handleWxPaste}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      e.preventDefault();
                      const files = Array.from(e.dataTransfer?.files || []);
                      if (files.length > 0) appendWxImageFiles(files);
                    }}
                    icon={<MessageSquare className="h-3.5 w-3.5" />}
                    title="微信沟通快录"
                    description="输入沟通纪要，或直接粘贴 / 拖入最多 6 张截图，AI 自动识别推进岗位与待办。"
                    action={
                      <>
                        <input
                          ref={wxFileInputRef}
                          type="file"
                          accept="image/*"
                          multiple
                          onChange={(e) => {
                            appendWxImageFiles(Array.from(e.target.files || []));
                            if (wxFileInputRef.current) wxFileInputRef.current.value = '';
                          }}
                          className="hidden"
                        />
                        <select
                          value={wxChannel}
                          onChange={(e) => setWxChannel(e.target.value)}
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-[11px] text-slate-700"
                          aria-label="沟通渠道"
                        >
                          <option value="微信">微信</option>
                          <option value="电话">电话</option>
                          <option value="邮件">邮件</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => wxFileInputRef.current?.click()}
                          className="flex h-8 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                        >
                          <ImageIcon className="h-3.5 w-3.5" />
                          选多图 ({wxImages.length}/6)
                        </button>
                      </>
                    }
                  >
                    <div className="space-y-3">
                      <textarea
                        rows={3}
                        value={wxText}
                        onChange={(e) => setWxText(e.target.value)}
                        placeholder="输入沟通纪要，或直接在此连续按 Cmd+V 粘贴多张微信聊天截图（也可直接拖入图片）..."
                        className="w-full rounded-xl border border-slate-200 bg-slate-50/40 p-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
                      />

                      {wxImages.length > 0 && (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between text-[11px] text-slate-500">
                            <span>已加入 {wxImages.length} 张微信截图（按顺序识别时间轴）</span>
                            <button
                              type="button"
                              onClick={() => setWxImages([])}
                              className="text-rose-600 hover:underline"
                            >
                              清空全部
                            </button>
                          </div>
                          <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                            {wxImages.map((imgSrc, idx) => (
                              <div
                                key={idx}
                                className="group relative overflow-hidden rounded-xl border border-slate-200 bg-white p-1"
                              >
                                <img
                                  src={imgSrc}
                                  alt={`微信截图 ${idx + 1}`}
                                  onClick={() => setLightboxGallery({ images: wxImages, index: idx })}
                                  className="h-20 w-full cursor-zoom-in rounded-lg object-cover"
                                />
                                <span className="absolute bottom-1.5 left-1.5 rounded bg-slate-900/75 px-1.5 py-0.5 text-[9px] tabular-nums text-white">
                                  #{idx + 1}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => setWxImages((prev) => prev.filter((_, i) => i !== idx))}
                                  className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-slate-900/80 text-[10px] text-white hover:bg-rose-600"
                                  title="移除此图"
                                >
                                  ×
                                </button>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                        <span className="flex items-center gap-1 text-[11px] text-slate-400">
                          <ImageIcon className="h-3.5 w-3.5" /> 连续 Cmd+V 累加多图，落库后自动永久存盘
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            disabled={!wxText.trim() && wxImages.length === 0}
                            onClick={handleManualActivity}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                          >
                            仅记录{wxImages.length > 0 ? `图文(${wxImages.length})` : '文字'}
                          </button>
                          <button
                            disabled={wxLoading || (!wxText.trim() && wxImages.length === 0)}
                            onClick={handleWechatAIUpdate}
                            className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                          >
                            {wxLoading ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Sparkles className="h-3.5 w-3.5" />
                            )}
                            AI 识别并预览更新
                          </button>
                        </div>
                      </div>

                      {/* Parsed WeChat Confirmation Box + Recommendation Stage Sync + Follow-up Task Creation */}
                      {wxPending && (
                        <div className="mt-1 space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/40 p-3.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-semibold text-blue-900">
                              <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                              AI 解析结果确认
                            </span>
                            <span className="rounded-md bg-white px-2 py-0.5 text-[11px] font-medium text-blue-700">
                              建议状态：{wxPending.parsed.suggested_status}
                            </span>
                          </div>
                          <div className="space-y-1 rounded-lg bg-white p-2.5 leading-relaxed text-slate-700">
                            <div>{wxPending.parsed.summary}</div>
                            {wxPending.parsed.expected_salary_text && (
                              <div className="text-[11px] text-slate-500">
                                期望薪酬：{wxPending.parsed.expected_salary_text}
                              </div>
                            )}
                            {wxPending.parsed.next_action && (
                              <div className="text-[11px] text-blue-700">
                                下一步建议：{wxPending.parsed.next_action}
                              </div>
                            )}
                          </div>

                          {/* Linked Client Recommendation Stage Sync */}
                          {(selected.recommendations || []).length > 0 && (
                            <div className="space-y-2 rounded-lg border border-indigo-200/70 bg-indigo-50/50 p-2.5">
                              <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-800">
                                <input
                                  type="checkbox"
                                  checked={wxPending.syncRec}
                                  onChange={(e) => setWxPending({ ...wxPending, syncRec: e.target.checked })}
                                  className="rounded border-slate-300"
                                />
                                <Briefcase className="h-3.5 w-3.5 text-indigo-600" />
                                <span>同步更新对应客户推荐岗位阶段</span>
                                {wxPending.parsed.recommendation_match_reason && (
                                  <span className="rounded bg-indigo-100 px-1.5 py-0.5 text-[10px] text-indigo-700">
                                    AI 命中：{wxPending.parsed.recommendation_match_reason}
                                  </span>
                                )}
                              </label>
                              {wxPending.syncRec && (
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                  <select
                                    value={wxPending.recommendationId}
                                    onChange={(e) =>
                                      setWxPending({
                                        ...wxPending,
                                        recommendationId: e.target.value ? Number(e.target.value) : '',
                                      })
                                    }
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs sm:col-span-8"
                                  >
                                    <option value="">选择要同步的推荐客户...</option>
                                    {(selected.recommendations || []).map((rec) => (
                                      <option key={rec.id} value={rec.id}>
                                        {rec.group_name ? `${rec.group_name} · ` : ''}
                                        {rec.company_name}（当前：{rec.stage}）
                                      </option>
                                    ))}
                                  </select>
                                  <select
                                    value={wxPending.recommendationStage}
                                    onChange={(e) =>
                                      setWxPending({ ...wxPending, recommendationStage: e.target.value })
                                    }
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs sm:col-span-4"
                                  >
                                    {REC_STAGES.map((st) => (
                                      <option key={st} value={st}>
                                        更新为：{st}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                              )}
                            </div>
                          )}

                          {/* Linked Follow-up Task Checkbox */}
                          <div className="space-y-2 rounded-lg border border-amber-200/70 bg-amber-50/50 p-2.5">
                            <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-800">
                              <input
                                type="checkbox"
                                checked={wxPending.createTask}
                                onChange={(e) => setWxPending({ ...wxPending, createTask: e.target.checked })}
                                className="rounded border-slate-300"
                              />
                              <CalendarClock className="h-3.5 w-3.5 text-amber-600" />
                              同时创建待办提醒（可改日期）
                            </label>
                            {wxPending.createTask && (
                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                <input
                                  value={wxPending.taskTitle}
                                  onChange={(e) => setWxPending({ ...wxPending, taskTitle: e.target.value })}
                                  placeholder="待办标题..."
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs sm:col-span-7"
                                />
                                <input
                                  type="datetime-local"
                                  value={wxPending.taskDueAt}
                                  onChange={(e) => setWxPending({ ...wxPending, taskDueAt: e.target.value })}
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs sm:col-span-5"
                                />
                              </div>
                            )}
                          </div>

                          <div className="flex justify-end gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => setWxPending(null)}
                              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-600 hover:bg-slate-50"
                            >
                              取消
                            </button>
                            <button
                              type="button"
                              disabled={wxCommitting}
                              onClick={handleCommitWechatUpdate}
                              className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                            >
                              {wxCommitting && <Loader2 className="h-3 w-3 animate-spin" />}
                              确认落库{wxPending.syncRec ? '并同步阶段' : ''}
                              {wxPending.createTask ? ' + 建待办' : ''}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </DetailSection>

                  {/* Phase 2C: Phone Call Audio Transcription & 6-Dim Interview Summary Panel (Hidden via feature flag) */}
                  {ENABLE_WHISPER_FEATURES && (
                    <DetailSection
                      icon={<Mic className="h-3.5 w-3.5" />}
                      title="电话录音转写 / 6 维猎头访谈纪要"
                      description={asrStatus?.activeBackendLabel || '上传通话录音或粘贴转写稿，提炼 6 维结构化访谈纪要。'}
                      action={
                        <>
                          {asrStatus && (
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-medium ${
                                asrStatus.activeBackend === 'unavailable'
                                  ? 'border-amber-200 bg-amber-50 text-amber-800'
                                  : 'border-emerald-200 bg-emerald-50 text-emerald-700'
                              }`}
                            >
                              {asrStatus.activeBackend === 'unavailable'
                                ? 'Whisper 未安装（支持贴文本提炼）'
                                : `ASR 就绪：${asrStatus.activeBackend}`}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => setAudioPanelOpen((v) => !v)}
                            className="flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                          >
                            {audioPanelOpen ? '收起' : '展开'}
                            {audioPanelOpen ? (
                              <ChevronUp className="h-3.5 w-3.5" />
                            ) : (
                              <ChevronDown className="h-3.5 w-3.5" />
                            )}
                          </button>
                        </>
                      }
                    >
                      {audioPanelOpen ? (
                        <div className="space-y-3 text-xs">
                          {/* Audio Dropzone */}
                          <div
                            onDragOver={(e) => e.preventDefault()}
                            onDrop={(e) => {
                              e.preventDefault();
                              const f = e.dataTransfer?.files?.[0];
                              if (f) void handleAudioFileUpload(f);
                            }}
                            className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed border-slate-300 bg-slate-50/60 p-3.5"
                          >
                            <div className="min-w-0">
                              <div className="font-medium text-slate-800">
                                拖入或上传通话录音（支持 .m4a / .mp3 / .wav / .ogg / .webm，上限 100MB）
                              </div>
                              <div className="mt-0.5 text-[11px] text-slate-500">
                                自动调用本机 Whisper 或云端 ASR 转写并提炼 6 维访谈纪要
                              </div>
                            </div>
                            <div>
                              <input
                                ref={audioFileInputRef}
                                type="file"
                                accept=".m4a,.mp3,.wav,.ogg,.webm,audio/*"
                                onChange={(e) => void handleAudioFileUpload(e.target.files?.[0] || null)}
                                className="hidden"
                              />
                              <button
                                type="button"
                                disabled={audioTranscribing}
                                onClick={() => audioFileInputRef.current?.click()}
                                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                              >
                                {audioTranscribing ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Upload className="h-3.5 w-3.5" />
                                )}
                                上传录音转写
                              </button>
                            </div>
                          </div>

                          {/* Direct Transcript Input */}
                          <div className="space-y-2">
                            <textarea
                              rows={3}
                              value={audioTranscriptInput}
                              onChange={(e) => setAudioTranscriptInput(e.target.value)}
                              placeholder="或者直接粘贴电话通话文字 / 外部语音转写稿，一键提炼 6 维结构化猎头访谈纪要..."
                              className="w-full rounded-xl border border-slate-200 bg-slate-50/40 p-3 text-xs focus:border-blue-500 focus:bg-white focus:outline-none"
                            />
                            <div className="flex justify-end">
                              <button
                                type="button"
                                disabled={audioTranscribing || !audioTranscriptInput.trim()}
                                onClick={handleSummarizeTranscriptText}
                                className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                              >
                                {audioTranscribing ? (
                                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                ) : (
                                  <Sparkles className="h-3.5 w-3.5" />
                                )}
                                提炼 6 维访谈纪要
                              </button>
                            </div>
                          </div>

                          {/* 6-Dimension Editable Cards */}
                          {interviewDraft && (
                            <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="flex items-center gap-1.5 font-semibold text-slate-900">
                                  <Sparkles className="h-3.5 w-3.5 text-blue-600" />
                                  6 维猎头访谈纪要预览（可直接微调后落库）
                                </span>
                                <span className="rounded bg-white px-2 py-0.5 text-[10px] font-medium text-slate-600">
                                  {interviewDraft.mode === 'ai' ? 'AI 深度提炼' : '本地规则摘录'}
                                </span>
                              </div>

                              {interviewDraft.audio_path && (
                                <audio controls src={`/uploads/${interviewDraft.audio_path}`} className="h-9 w-full" />
                              )}

                              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                {(
                                  [
                                    ['motivation', '1. 核心动因（为什么看机会）'],
                                    ['compensation', '2. 当前薪资包与底线期望'],
                                    ['location_constraints', '3. 家庭 / 配偶 / 落户 / 城市约束'],
                                    ['competing_processes', '4. 手头其他流程 / 竞品 Offer'],
                                    ['key_achievements', '5. 学术 / 项目核心业绩数字'],
                                    ['risks_and_next_action', '6. 核心风险点与下一步动作'],
                                  ] as const
                                ).map(([key, label]) => (
                                  <div key={key} className="space-y-1">
                                    <label className="block text-[11px] font-semibold text-slate-700">{label}</label>
                                    <textarea
                                      rows={2}
                                      value={interviewDraft.summary[key]}
                                      onChange={(e) =>
                                        setInterviewDraft({
                                          ...interviewDraft,
                                          summary: { ...interviewDraft.summary, [key]: e.target.value },
                                        })
                                      }
                                      className="w-full rounded-lg border border-slate-200 bg-white p-2 text-xs focus:border-blue-500 focus:outline-none"
                                    />
                                  </div>
                                ))}
                              </div>

                              {/* Backfill + Follow-up Task Options */}
                              <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-2.5">
                                <label className="flex cursor-pointer items-center gap-2 font-medium text-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={interviewDraft.backfillProfile}
                                    onChange={(e) =>
                                      setInterviewDraft({ ...interviewDraft, backfillProfile: e.target.checked })
                                    }
                                    className="rounded border-slate-300"
                                  />
                                  自动将期望薪酬 / 意向城市 / 核心亮点 / 顾问备注回填至候选人档案
                                </label>
                                <div className="flex flex-wrap gap-1.5 pl-5 text-[10px] text-slate-500">
                                  {interviewDraft.summary.extracted_salary_text && (
                                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5">
                                      薪酬：{interviewDraft.summary.extracted_salary_text}
                                    </span>
                                  )}
                                  {interviewDraft.summary.extracted_location && (
                                    <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5">
                                      城市：{interviewDraft.summary.extracted_location}
                                    </span>
                                  )}
                                </div>

                                <label className="flex cursor-pointer items-center gap-2 pt-1 font-medium text-slate-800">
                                  <input
                                    type="checkbox"
                                    checked={interviewDraft.createTask}
                                    onChange={(e) =>
                                      setInterviewDraft({ ...interviewDraft, createTask: e.target.checked })
                                    }
                                    className="rounded border-slate-300"
                                  />
                                  <CalendarClock className="h-3.5 w-3.5 text-amber-600" />
                                  将下一步动作一键转为待办提醒
                                </label>
                                {interviewDraft.createTask && (
                                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                    <input
                                      value={interviewDraft.taskTitle}
                                      onChange={(e) =>
                                        setInterviewDraft({ ...interviewDraft, taskTitle: e.target.value })
                                      }
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs sm:col-span-7"
                                    />
                                    <input
                                      type="datetime-local"
                                      value={interviewDraft.taskDueAt}
                                      onChange={(e) =>
                                        setInterviewDraft({ ...interviewDraft, taskDueAt: e.target.value })
                                      }
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs sm:col-span-5"
                                    />
                                  </div>
                                )}
                              </div>

                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setInterviewDraft(null)}
                                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-slate-600 hover:bg-slate-50"
                                >
                                  取消
                                </button>
                                <button
                                  type="button"
                                  disabled={applyingInterview}
                                  onClick={handleApplyInterviewSummary}
                                  className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                                >
                                  {applyingInterview && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                                  保存纪要{interviewDraft.backfillProfile ? '并回填档案' : ''}
                                  {interviewDraft.createTask ? ' + 建待办' : ''}
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : (
                        <p className="text-[11px] text-slate-400">
                          支持拖入通话录音或粘贴转写稿，AI 提炼核心动因、薪酬期望、城市约束、竞品流程、核心业绩与风险动作 6 个维度。
                        </p>
                      )}
                    </DetailSection>
                  )}

                  {/* Recommendations Pipeline */}
                  <DetailSection
                    id="candidate-recommendations"
                    icon={<Briefcase className="h-3.5 w-3.5" />}
                    title="已推荐客户与进展"
                    description={
                      (selected.recommendations || []).length > 0
                        ? `共 ${(selected.recommendations || []).length} 条推荐记录，可直接推进阶段、更新反馈或发起新推荐。`
                        : '尚未推荐至任何职位，可直接选择职位创建推荐，或前往「AI 交付」生成报告。'
                    }
                  >
                    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200/80 bg-slate-50/60 p-2.5">
                      <select
                        value={quickRecDemandId}
                        onChange={(e) => setQuickRecDemandId(e.target.value ? Number(e.target.value) : '')}
                        data-testid="quick-rec-demand-select"
                        className="min-w-[200px] flex-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="">选择目标职位创建推荐...</option>
                        {demands.map((d) => (
                          <option key={d.id} value={d.id}>
                            {[d.group_name, d.company_name, d.directions].filter(Boolean).join(' · ')}
                          </option>
                        ))}
                      </select>
                      <select
                        value={quickRecStage}
                        onChange={(e) => setQuickRecStage(e.target.value)}
                        aria-label="初始推进阶段"
                        className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        {REC_STAGES.filter((s) => s !== '已淘汰').map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() => void handleQuickCreateRecommendation()}
                        disabled={quickRecSubmitting}
                        data-testid="quick-rec-submit-btn"
                        className="inline-flex items-center gap-1 rounded-lg bg-slate-900 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                      >
                        {quickRecSubmitting ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        创建推荐
                      </button>
                    </div>

                    {(selected.recommendations || []).length === 0 ? (
                      <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-400">
                        <span>暂无推荐记录</span>
                        <button
                          type="button"
                          onClick={() => setDetailTab('delivery')}
                          className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-blue-600 hover:bg-blue-50"
                        >
                          前往 AI 交付生成报告并发起推荐
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-2">
                        {(selected.recommendations || []).map((rec) => {
                          const nextStage = getNextStage(rec.stage);
                          const busy = recActionId === rec.id;
                          const isEditingRec = editingRecId === rec.id;
                          return (
                            <div
                              key={rec.id}
                              className="rounded-xl border border-slate-200/80 bg-slate-50/50 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-3 p-3">
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-slate-900">
                                    <span>
                                      {rec.group_name ? `${rec.group_name} · ` : ''}
                                      {rec.company_name}
                                    </span>
                                    {Boolean(rec.is_confidential) && (
                                      <ShieldAlert className="h-3.5 w-3.5 text-rose-500" />
                                    )}
                                    {rec.has_report && (
                                      <span className="rounded border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[10px] font-medium text-emerald-700">
                                        已存报告
                                      </span>
                                    )}
                                    <StatusBadge status={rec.stage} />
                                  </div>
                                  {(rec.directions || rec.match_reason) && (
                                    <p className="mt-1 text-[11px] text-slate-500">
                                      {[rec.directions, rec.match_reason].filter(Boolean).join(' · ')}
                                    </p>
                                  )}
                                  {rec.interview_at && (
                                    <p className="mt-0.5 inline-flex items-center gap-1 text-[11px] text-blue-700">
                                      <CalendarClock className="h-3 w-3" />
                                      面试：{rec.interview_at}
                                    </p>
                                  )}
                                  {rec.client_feedback && (
                                    <p className="mt-1 whitespace-pre-wrap text-[11px] text-slate-600">
                                      客户反馈：{rec.client_feedback}
                                    </p>
                                  )}
                                </div>
                                <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                                  {nextStage && (
                                    <button
                                      type="button"
                                      disabled={busy}
                                      onClick={() => void handleRecStageUpdate(rec, nextStage)}
                                      title={`将推进阶段更新为「${nextStage}」`}
                                      className="rounded-lg bg-blue-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                                    >
                                      {busy ? '处理中...' : `推进 → ${nextStage}`}
                                    </button>
                                  )}
                                  <button
                                    onClick={() => {
                                      setToolDemandId(rec.demand_id);
                                      setDetailTab('delivery');
                                      if (rec.is_confidential) setReportBlindMode(true);
                                      setGeneratedOutput({
                                        kind: 'report',
                                        demandId: rec.demand_id,
                                        recommendationId: rec.id,
                                        title: `推荐报告存档 · ${rec.company_name}`,
                                        content: rec.report_content || '',
                                        warning: rec.no_ai_comment
                                          ? '该客户要求评述部分禁止 AI 生成，请粘贴候选人原始自评后保存'
                                          : undefined,
                                      });
                                    }}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                  >
                                    {rec.has_report ? '查看/导出报告' : '写报告'}
                                  </button>
                                  <select
                                    value={rec.stage}
                                    disabled={busy}
                                    aria-label="推荐阶段"
                                    onChange={(e) => void handleRecStageUpdate(rec, e.target.value)}
                                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs disabled:opacity-50"
                                  >
                                    {REC_STAGES.map((s) => (
                                      <option key={s} value={s}>
                                        {s}
                                      </option>
                                    ))}
                                  </select>
                                  <button
                                    type="button"
                                    onClick={() => startEditRec(rec)}
                                    title="编辑面试时间与反馈"
                                    aria-label="编辑面试时间与反馈"
                                    className={`rounded-lg border p-1.5 transition-colors ${
                                      isEditingRec
                                        ? 'border-blue-200 bg-blue-50 text-blue-700'
                                        : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50 hover:text-slate-800'
                                    }`}
                                  >
                                    <Pencil className="h-3.5 w-3.5" />
                                  </button>
                                  <button
                                    type="button"
                                    disabled={busy}
                                    onClick={() => void handleRecWithdraw(rec)}
                                    title="撤回推荐"
                                    aria-label="撤回推荐"
                                    className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-400 hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                </div>
                              </div>
                              {isEditingRec && (
                                <div className="space-y-2.5 border-t border-slate-200/70 bg-white p-3">
                                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                        预约面试时间
                                      </label>
                                      <input
                                        type="datetime-local"
                                        value={recEditForm.interview_at}
                                        onChange={(e) =>
                                          setRecEditForm({ ...recEditForm, interview_at: e.target.value })
                                        }
                                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs tabular-nums"
                                      />
                                    </div>
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                        淘汰原因（阶段为「已淘汰」时填写）
                                      </label>
                                      <input
                                        type="text"
                                        value={recEditForm.reject_reason}
                                        onChange={(e) =>
                                          setRecEditForm({ ...recEditForm, reject_reason: e.target.value })
                                        }
                                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                                      />
                                    </div>
                                  </div>
                                  <div>
                                    <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                      客户反馈
                                    </label>
                                    <textarea
                                      rows={2}
                                      value={recEditForm.client_feedback}
                                      onChange={(e) =>
                                        setRecEditForm({ ...recEditForm, client_feedback: e.target.value })
                                      }
                                      placeholder="如：客户已反馈，下周安排一面"
                                      className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                                    />
                                  </div>
                                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                        推进备注
                                      </label>
                                      <input
                                        type="text"
                                        value={recEditForm.notes}
                                        onChange={(e) =>
                                          setRecEditForm({ ...recEditForm, notes: e.target.value })
                                        }
                                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                                      />
                                    </div>
                                    <div>
                                      <label className="mb-1 block text-[11px] font-medium text-slate-600">
                                        风险提示
                                      </label>
                                      <input
                                        type="text"
                                        value={recEditForm.risk_notes}
                                        onChange={(e) =>
                                          setRecEditForm({ ...recEditForm, risk_notes: e.target.value })
                                        }
                                        className="w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                                      />
                                    </div>
                                  </div>
                                  <div className="flex justify-end gap-2">
                                    <button
                                      type="button"
                                      onClick={() => setEditingRecId(null)}
                                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50"
                                    >
                                      取消
                                    </button>
                                    <button
                                      type="button"
                                      disabled={savingRecEdit}
                                      onClick={() => void handleSaveRecEdit(rec)}
                                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-[11px] font-medium text-white hover:bg-blue-700 disabled:opacity-50"
                                    >
                                      {savingRecEdit ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Save className="h-3.5 w-3.5" />
                                      )}
                                      保存推进记录
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </DetailSection>

                  {/* Activity Timeline: Multi-Image Grid + Audio Player + Collapsible 6D Interview Summary */}
                  <DetailSection
                    icon={<CalendarClock className="h-3.5 w-3.5" />}
                    title="跟进时间轴"
                    description={
                      (selected.activities || []).length > 0
                        ? `共 ${(selected.activities || []).length} 条跟进记录，按时间倒序展示。`
                        : '暂无跟进记录，可在上方「微信沟通快录」中粘贴截图或输入纪要。'
                    }
                  >
                    {(selected.activities || []).length === 0 ? (
                      <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 px-4 py-6 text-center text-xs text-slate-400">
                        暂无跟进记录
                      </div>
                    ) : (
                      <div className="space-y-2.5">
                        {(selected.activities || []).map((act) => {
                          const shotList =
                            act.screenshots && act.screenshots.length > 0
                              ? act.screenshots
                              : act.screenshot_path
                                ? [act.screenshot_path]
                                : [];
                          const shotUrls = shotList.map((p) => `/uploads/${p}`);
                          const summary6d = act.structured_summary_obj;
                          const isExpanded = Boolean(expandedActivityIds[act.id]);

                          return (
                            <div
                              key={act.id}
                              className="space-y-2 rounded-xl border border-slate-100 bg-slate-50/70 p-3 text-xs"
                            >
                              <div className="flex items-center justify-between text-[11px] text-slate-400">
                                <span className="flex items-center gap-1.5 font-medium text-slate-600">
                                  {act.audio_path && <Volume2 className="h-3.5 w-3.5 text-blue-600" />}
                                  {act.channel} · {act.activity_type}
                                  {act.new_status ? ` → ${act.new_status}` : ''}
                                  {shotUrls.length > 1 && (
                                    <span className="rounded bg-white px-1.5 py-0.5 text-[10px] text-blue-700">
                                      {shotUrls.length} 图
                                    </span>
                                  )}
                                </span>
                                <span className="tabular-nums">{act.created_at}</span>
                              </div>

                              {act.audio_path && (
                                <div className="pt-0.5">
                                  <audio controls src={`/uploads/${act.audio_path}`} className="h-9 w-full" />
                                </div>
                              )}

                              {summary6d ? (
                                <div className="space-y-2">
                                  <div className="grid grid-cols-1 gap-1.5 text-[11px] sm:grid-cols-2">
                                    <div className="rounded-lg border border-slate-200/70 bg-white p-2">
                                      <span className="font-semibold text-blue-700">核心动因：</span>
                                      <span className="text-slate-700">{summary6d.motivation || '—'}</span>
                                    </div>
                                    <div className="rounded-lg border border-slate-200/70 bg-white p-2">
                                      <span className="font-semibold text-blue-700">薪酬期望：</span>
                                      <span className="text-slate-700">{summary6d.compensation || '—'}</span>
                                    </div>
                                    <div className="rounded-lg border border-slate-200/70 bg-white p-2">
                                      <span className="font-semibold text-blue-700">城市/家庭：</span>
                                      <span className="text-slate-700">{summary6d.location_constraints || '—'}</span>
                                    </div>
                                    <div className="rounded-lg border border-slate-200/70 bg-white p-2">
                                      <span className="font-semibold text-blue-700">竞品流程：</span>
                                      <span className="text-slate-700">{summary6d.competing_processes || '—'}</span>
                                    </div>
                                    <div className="rounded-lg border border-slate-200/70 bg-white p-2">
                                      <span className="font-semibold text-blue-700">核心业绩：</span>
                                      <span className="text-slate-700">{summary6d.key_achievements || '—'}</span>
                                    </div>
                                    <div className="rounded-lg border border-amber-200/70 bg-amber-50/70 p-2">
                                      <span className="font-semibold text-amber-800">风险/下一步：</span>
                                      <span className="text-slate-700">{summary6d.risks_and_next_action || '—'}</span>
                                    </div>
                                  </div>
                                  {act.transcript && (
                                    <div>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedActivityIds((prev) => ({ ...prev, [act.id]: !prev[act.id] }))
                                        }
                                        className="flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                                      >
                                        {isExpanded ? (
                                          <ChevronUp className="h-3 w-3" />
                                        ) : (
                                          <ChevronDown className="h-3 w-3" />
                                        )}
                                        {isExpanded
                                          ? '收起完整转写原文'
                                          : `展开完整转写原文（${act.transcript.length} 字）`}
                                      </button>
                                      {isExpanded && (
                                        <div className="mt-1.5 max-h-48 overflow-y-auto whitespace-pre-wrap rounded-lg border border-slate-200 bg-white p-2.5 text-[11px] leading-relaxed text-slate-600">
                                          {act.transcript}
                                        </div>
                                      )}
                                    </div>
                                  )}
                                </div>
                              ) : (
                                <p className="whitespace-pre-wrap break-words [overflow-wrap:anywhere] leading-relaxed text-slate-700">
                                  {renderLinkifiedText(act.content)}
                                </p>
                              )}

                              {shotUrls.length > 0 && (
                                <div
                                  className={
                                    shotUrls.length === 1
                                      ? 'pt-0.5'
                                      : 'grid grid-cols-3 gap-2 pt-0.5 sm:grid-cols-4'
                                  }
                                >
                                  {shotUrls.map((url, idx) => (
                                    <img
                                      key={idx}
                                      src={url}
                                      alt={`沟通截图 ${idx + 1}`}
                                      onClick={() => setLightboxGallery({ images: shotUrls, index: idx })}
                                      className={
                                        shotUrls.length === 1
                                          ? 'max-h-36 cursor-zoom-in rounded-lg border border-slate-200 bg-white object-contain transition-opacity hover:opacity-90'
                                          : 'h-24 w-full cursor-zoom-in rounded-lg border border-slate-200 bg-white object-cover transition-opacity hover:opacity-90'
                                      }
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </DetailSection>
                </div>
              )}

              {detailTab === 'delivery' && (
                <div className="space-y-4">
                  {/* AI Assistant Tools & Word .docx Delivery Pipeline (Phase 2C) */}
                  <DetailSection
                    icon={<Sparkles className="h-3.5 w-3.5" />}
                    title="目标职位与交付动作"
                    description="先选择目标职位，再生成触达话术、AI 推荐报告，或一键发起推荐（自动执行重复推荐校验）。"
                  >
                    <div className="space-y-3 text-xs">
                      <div>
                        <label className="mb-1.5 block text-[11px] font-semibold text-slate-500">目标职位</label>
                        <select
                          value={toolDemandId}
                          onChange={(e) => {
                            const nextId = e.target.value ? Number(e.target.value) : '';
                            setToolDemandId(nextId);
                            setToolHintError('');
                            const dem = demands.find((d) => d.id === nextId);
                            if (dem?.is_confidential) {
                              setReportBlindMode(true);
                            }
                          }}
                          className={`w-full rounded-xl border bg-white px-3 py-2 text-xs ${
                            toolHintError ? 'border-rose-400 ring-1 ring-rose-200' : 'border-slate-200'
                          }`}
                        >
                          <option value="">请选择目标职位...</option>
                          {demands.map((d) => (
                            <option key={d.id} value={d.id}>
                              {d.group_name ? `${d.group_name}-` : ''}
                              {d.company_name} {d.is_confidential ? '[保密脱敏]' : ''}{' '}
                              {d.no_ai_comment ? '[评述禁AI]' : ''}
                            </option>
                          ))}
                        </select>
                      </div>

                      {activeToolDemand && (activeToolDemand.is_confidential === 1 || activeToolDemand.no_ai_comment === 1) && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {activeToolDemand.is_confidential === 1 && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-medium text-rose-700">
                              <ShieldAlert className="h-3 w-3" />
                              保密职位 · 已默认开启盲推脱敏
                            </span>
                          )}
                          {activeToolDemand.no_ai_comment === 1 && (
                            <span className="inline-flex items-center gap-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800">
                              <FileWarning className="h-3 w-3" />
                              评述禁 AI · 需粘贴候选人原始自评
                            </span>
                          )}
                        </div>
                      )}

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <button
                          type="button"
                          disabled={toolLoading}
                          onClick={handleGenerateOutreach}
                          className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <Send className="h-3.5 w-3.5" />
                          生成触达话术
                        </button>
                        <button
                          type="button"
                          disabled={toolLoading || isDrawerReportRunning || !toolDemandId}
                          title={!toolDemandId ? '请先选择目标职位' : undefined}
                          onClick={handleGenerateReport}
                          className="flex h-9 items-center justify-center gap-1.5 rounded-xl bg-blue-600 px-3 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                        >
                          {isDrawerReportRunning ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <FileText className="h-3.5 w-3.5" />
                          )}
                          {isDrawerReportRunning ? '后台生成中...' : 'AI 撰写推荐报告'}
                        </button>
                        <button
                          type="button"
                          disabled={toolLoading || !toolDemandId}
                          title={!toolDemandId ? '请先选择目标职位' : undefined}
                          onClick={() => handleRecommendFromDrawer(false)}
                          className="flex h-9 items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <UserPlus className="h-3.5 w-3.5" />
                          推荐至该职位
                        </button>
                      </div>

                      {toolHintError && (
                        <div className="flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-medium text-rose-700">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          {toolHintError}
                        </div>
                      )}

                      {generatedOutput && (
                        <div className="space-y-2.5 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-xs font-semibold text-slate-900">{generatedOutput.title}</span>
                              {(toolLoading || isDrawerReportRunning) && (
                                <span className="inline-flex items-center gap-1.5 rounded-md bg-white px-2 py-0.5 text-[11px] font-medium tabular-nums text-blue-700">
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                  {isDrawerReportRunning
                                    ? activeDrawerReportTask?.phase === 'connecting'
                                      ? '连接模型中（后台运行，关抽屉不中断）...'
                                      : activeDrawerReportTask?.phase === 'thinking'
                                        ? '模型思考中（后台运行，关抽屉不中断）...'
                                        : '流式输出中（后台运行，关抽屉不中断）...'
                                    : toolPhase === 'connecting'
                                      ? '连接模型中...'
                                      : toolPhase === 'thinking'
                                        ? '模型深度思考中...'
                                        : '正在流式输出...'}
                                  {!isDrawerReportRunning && <span>{toolElapsed.toFixed(1)}s</span>}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              {toolLoading || isDrawerReportRunning ? (
                                <button
                                  onClick={() => {
                                    if (isDrawerReportRunning && selected && toolDemandId) {
                                      reportTasks.cancelReportGeneration(selected.id, Number(toolDemandId));
                                    } else {
                                      streamAbortRef.current?.abort();
                                    }
                                  }}
                                  className="rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100"
                                >
                                  停止生成
                                </button>
                              ) : (
                                <>
                                  {generatedOutput.kind === 'report' && (
                                    <button
                                      disabled={savingReport || !generatedOutput.content.trim()}
                                      onClick={handleSaveReport}
                                      className="flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
                                    >
                                      {savingReport ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Save className="h-3 w-3" />
                                      )}
                                      保存归档
                                    </button>
                                  )}
                                  <button
                                    onClick={() => copyText(generatedOutput.content, 'output', '生成内容')}
                                    className="flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                                  >
                                    {copiedKey === 'output' ? (
                                      <Check className="h-3 w-3 text-emerald-600" />
                                    ) : (
                                      <Copy className="h-3 w-3" />
                                    )}
                                    {copiedKey === 'output' ? '已复制' : '一键复制'}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {generatedOutput.warning && (
                            <div className="flex items-center gap-1.5 rounded-lg border border-amber-200 bg-amber-50 px-2.5 py-1.5 text-[11px] text-amber-800">
                              <FileWarning className="h-3.5 w-3.5 shrink-0" />
                              {generatedOutput.warning}
                            </div>
                          )}

                          <textarea
                            rows={generatedOutput.kind === 'report' ? 12 : 7}
                            value={generatedOutput.content}
                            readOnly={toolLoading || isDrawerReportRunning}
                            onChange={(e) => {
                              const val = e.target.value;
                              setGeneratedOutput((prev) => (prev ? { ...prev, content: val } : prev));
                              if (generatedOutput.kind === 'report' && selected && generatedOutput.demandId) {
                                reportTasks.updateTaskContent(selected.id, generatedOutput.demandId, val);
                              }
                            }}
                            placeholder={
                              toolLoading || isDrawerReportRunning
                                ? '等待模型吐出首字...'
                                : '可直接编辑内容，或粘贴候选人原始自评后保存归档'
                            }
                            className="w-full rounded-xl border border-slate-200 bg-white p-3 text-xs leading-relaxed text-slate-800 focus:border-blue-500 focus:outline-none"
                          />
                        </div>
                      )}
                    </div>
                  </DetailSection>

                  <DetailSection
                    icon={<Download className="h-3.5 w-3.5" />}
                    title="Word 报告导出"
                    description="选择报告模板与脱敏选项后导出 Word，或直接打印 / 保存为 PDF。"
                    action={
                      selectedDemandSavedRec ? (
                        <button
                          onClick={() =>
                            setGeneratedOutput({
                              kind: 'report',
                              demandId: selectedDemandSavedRec.demand_id,
                              recommendationId: selectedDemandSavedRec.id,
                              title: `已存档推荐报告 · ${selectedDemandSavedRec.company_name}`,
                              content: selectedDemandSavedRec.report_content || '',
                              warning: selectedDemandSavedRec.no_ai_comment
                                ? '该客户要求评述部分禁止 AI 生成，请确保评述栏为候选人原始自评'
                                : undefined,
                            })
                          }
                          className="text-[11px] font-medium text-blue-600 hover:underline"
                        >
                          载入已存档报告
                        </button>
                      ) : undefined
                    }
                  >
                    <div className="space-y-3 text-xs">
                      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                        <div>
                          <label className="mb-1.5 block text-[11px] font-semibold text-slate-500">报告模板</label>
                          <select
                            value={selectedTemplateId}
                            onChange={(e) => {
                              const nextTplId = e.target.value ? Number(e.target.value) : '';
                              setSelectedTemplateId(nextTplId);
                              const tpl = reportTemplates.find((t) => t.id === nextTplId);
                              if (tpl?.template_type === 'builtin_blind') {
                                setReportBlindMode(true);
                              }
                            }}
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs"
                          >
                            {reportTemplates.map((tpl) => (
                              <option key={tpl.id} value={tpl.id}>
                                {tpl.name}
                                {tpl.template_type === 'custom_docx' ? ' [自定义]' : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="mb-1.5 block text-[11px] font-semibold text-slate-500">脱敏选项</label>
                          <label
                            className={`flex h-[34px] cursor-pointer select-none items-center gap-2 rounded-xl border px-3 text-xs font-medium ${
                              reportBlindMode
                                ? 'border-amber-300 bg-amber-50 text-amber-900'
                                : 'border-slate-200 bg-white text-slate-600'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={reportBlindMode}
                              onChange={(e) => setReportBlindMode(e.target.checked)}
                              className="rounded border-amber-400"
                            />
                            <EyeOff className="h-3.5 w-3.5 text-amber-700" />
                            盲推脱敏（隐藏真名 / 联系方式 / 现公司）
                          </label>
                        </div>
                      </div>

                      {activeToolDemand?.is_confidential === 1 && (
                        <div className="flex items-center gap-1.5 text-[11px] text-rose-700">
                          <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                          当前目标职位标记为保密职位，已自动默认开启「盲推脱敏」（自动隐藏真名、联系方式与现公司名）。
                        </div>
                      )}

                      {activeToolDemand?.no_ai_comment === 1 && (
                        <div className="space-y-1.5 rounded-xl border border-amber-300 bg-amber-50 p-2.5">
                          <div className="flex items-center gap-1.5 text-[11px] font-semibold text-amber-900">
                            <FileWarning className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                            候选人原始自评（该职位红线：禁止 AI 改写，导出 Word 将原样置入评述专区）
                          </div>
                          <textarea
                            rows={2}
                            value={candidateSelfComment}
                            onChange={(e) => setCandidateSelfComment(e.target.value)}
                            placeholder="请原样粘贴候选人本人撰写的自评内容..."
                            className="w-full rounded-lg border border-amber-300 bg-white p-2 text-xs focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                      )}

                      <div className="flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
                        <button
                          type="button"
                          disabled={exportingDocx || !toolDemandId}
                          title={!toolDemandId ? '请先在「目标职位与交付动作」中选择目标职位' : undefined}
                          onClick={handleExportReportDocx}
                          className="flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 font-medium text-white hover:bg-blue-700 disabled:opacity-40"
                        >
                          {exportingDocx ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Download className="h-3.5 w-3.5" />
                          )}
                          导出 Word (.docx)
                        </button>
                        <button
                          type="button"
                          disabled={!toolDemandId}
                          title={!toolDemandId ? '请先在「目标职位与交付动作」中选择目标职位' : undefined}
                          onClick={handlePrintReportPdf}
                          className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                        >
                          <Printer className="h-3.5 w-3.5" />
                          打印 / PDF
                        </button>
                        <span className="ml-auto text-[11px] text-slate-400">
                          未选择目标职位时，导出与打印不可用
                        </span>
                      </div>
                    </div>
                  </DetailSection>
                </div>
              )}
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
        title="重复推荐预警：检测到同需求/同公司/同集团历史记录"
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
                      const ok = await confirm({
                        title: `彻底清除「${c.name}」？`,
                        description: '将永久删除该候选人及其简历原件、微信沟通截图、电话录音与全部跟进记录，此操作不可恢复。',
                        confirmLabel: '确认彻底清除',
                        danger: true,
                      });
                      if (!ok) return;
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

      {/* Fullscreen Screenshot Lightbox Modal (supports multi-image switching) */}
      <Modal
        open={Boolean(lightboxGallery)}
        onClose={() => setLightboxGallery(null)}
        title={
          lightboxGallery && lightboxGallery.images.length > 1
            ? `沟通截图原图预览 (${lightboxGallery.index + 1} / ${lightboxGallery.images.length})`
            : '沟通截图原图预览'
        }
        maxWidth="max-w-4xl"
      >
        {lightboxGallery && lightboxGallery.images[lightboxGallery.index] && (
          <div className="flex flex-col items-center gap-3">
            <div className="relative w-full flex items-center justify-center">
              {lightboxGallery.images.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxGallery((prev) =>
                      prev
                        ? {
                            ...prev,
                            index: (prev.index - 1 + prev.images.length) % prev.images.length,
                          }
                        : prev
                    )
                  }
                  className="absolute left-2 p-2 rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                  title="上一张"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              <img
                src={lightboxGallery.images[lightboxGallery.index]}
                alt="截图大图"
                className="max-h-[70vh] rounded-xl object-contain"
              />
              {lightboxGallery.images.length > 1 && (
                <button
                  type="button"
                  onClick={() =>
                    setLightboxGallery((prev) =>
                      prev ? { ...prev, index: (prev.index + 1) % prev.images.length } : prev
                    )
                  }
                  className="absolute right-2 p-2 rounded-full bg-slate-900/75 text-white hover:bg-slate-900"
                  title="下一张"
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
            {lightboxGallery.images.length > 1 && (
              <div className="flex items-center gap-2 overflow-x-auto max-w-full py-1">
                {lightboxGallery.images.map((imgUrl, idx) => (
                  <img
                    key={idx}
                    src={imgUrl}
                    alt={`缩略图 ${idx + 1}`}
                    onClick={() => setLightboxGallery((prev) => (prev ? { ...prev, index: idx } : prev))}
                    className={`h-12 w-12 object-cover rounded-lg cursor-pointer border-2 ${
                      idx === lightboxGallery.index ? 'border-blue-600' : 'border-transparent opacity-60 hover:opacity-100'
                    }`}
                  />
                ))}
              </div>
            )}
            <a
              href={lightboxGallery.images[lightboxGallery.index]}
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
