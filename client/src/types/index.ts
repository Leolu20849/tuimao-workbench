export interface EducationEntry {
  degree?: string;
  school?: string;
  major?: string;
  start_year?: number | null;
  end_year?: number | null;
}

export interface WorkExperienceEntry {
  company: string;
  title: string;
  start_date?: string;
  end_date?: string;
  description?: string;
}

export interface ProjectExperienceEntry {
  name: string;
  role?: string;
  start_date?: string;
  end_date?: string;
  description?: string;
}

export interface ResearchExperienceEntry {
  title: string;
  institution?: string;
  role?: string;
  start_date?: string;
  end_date?: string;
  description?: string;
}

export interface Demand {
  id: number;
  category: 'non_special' | 'special';
  start_time: string;
  demand_year?: string;
  group_name: string;
  direct_unit?: string;
  company_name: string;
  job_title?: string;
  job_level?: string;
  business_field?: string;
  priority: '重点关注' | '佛系推进' | '基本无反馈' | '已停止' | string;
  directions: string;
  job_responsibilities?: string;
  requirements: string;
  salary_text?: string;
  hard_requirements_text?: string;
  location: string;
  province?: string;
  city?: string;
  headcount?: number | null;
  contact_person: string;
  notes: string;
  talent_cc: number;
  talent_bsh: number;
  talent_phd: number;
  talent_type?: string;
  max_age: number | null;
  min_age?: number | null;
  min_degree: string;
  min_work_years: number | null;
  min_overseas_years?: number | null;
  salary_min: number | null;
  salary_max: number | null;
  school_requirement: string;
  is_confidential: number;
  confidential_note: string;
  no_ai_comment: number;
  doc_summary: string;
  deleted_at?: string | null;
  attachment_count?: number;
  rec_count?: number;
  interview_count?: number;
  onboard_count?: number;
  attachments?: DemandAttachment[];
  recommendations?: any[];
  created_at: string;
  updated_at: string;
  search_score?: number;
  fts_score?: number;
  vector_score?: number | null;
}

export interface DemandAttachment {
  id: number;
  demand_id: number;
  file_name: string;
  stored_path: string;
  file_size: number;
  mime_type: string;
  extracted_text: string;
  ai_summary: string;
  created_at: string;
}

export interface Candidate {
  id: number;
  name: string;
  status: string;
  highest_degree: string;
  university: string;
  school_tags: string[];
  work_years: number | null;
  overseas_years: number | null;
  gender: string;
  age: number | null;
  birth_year?: number | null;
  education_history?: EducationEntry[];
  work_experience?: WorkExperienceEntry[];
  project_experience?: ProjectExperienceEntry[];
  research_experience?: ResearchExperienceEntry[];
  publications?: string[];
  certificates?: string[];
  languages?: string[];
  expected_salary_min: number | null;
  expected_salary_max: number | null;
  expected_salary_text: string;
  talent_types: string[];
  current_company: string;
  current_title: string;
  location: string;
  phone: string;
  email: string;
  wechat: string;
  skills: string[];
  summary: string;
  raw_resume_text: string;
  resume_file_name: string;
  resume_stored_path: string;
  notes: string;
  enrich_status?: '' | 'queued' | 'running' | 'done' | 'failed';
  enrich_error?: string;
  deleted_at?: string | null;
  rec_count?: number;
  activity_count?: number;
  activities?: CandidateActivity[];
  recommendations?: CandidateRecommendation[];
  created_at: string;
  updated_at: string;
  search_score?: number;
  fts_score?: number;
  vector_score?: number | null;
}

export interface CandidateActivity {
  id: number;
  candidate_id: number;
  candidate_name?: string;
  channel: string;
  activity_type: string;
  content: string;
  old_status: string;
  new_status: string;
  screenshot_path: string;
  screenshots_json?: string;
  screenshots?: string[];
  audio_path?: string;
  transcript?: string;
  structured_summary?: string;
  structured_summary_obj?: InterviewSummary6D | null;
  created_at: string;
}

export interface ReportTemplate {
  id: number;
  name: string;
  template_type: 'builtin_ciic' | 'builtin_soe' | 'builtin_blind' | 'builtin_exec' | 'custom_docx';
  description: string;
  file_path: string;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface ReportPlaceholderDoc {
  key: string;
  label: string;
  example: string;
}

export interface AsrStatus {
  detected: {
    mlx_whisper: { installed: boolean; path: string };
    whisper_cpp: { installed: boolean; path: string };
    whisper: { installed: boolean; path: string };
    ffmpeg: { installed: boolean; path: string };
  };
  cloudConfigured: boolean;
  activeBackend: 'local_mlx' | 'local_whisper_cpp' | 'local_whisper' | 'cloud_asr' | 'unavailable';
  activeBackendLabel: string;
  config: {
    asr_provider: string;
    asr_local_bin: string;
    asr_local_model: string;
    asr_base_url: string;
    asr_model: string;
    has_asr_api_key: boolean;
    asr_api_key_masked: string;
  };
  installGuides: Array<{
    title: string;
    recommended?: boolean;
    command: string;
    note: string;
  }>;
}

export interface InterviewSummary6D {
  motivation: string;
  compensation: string;
  location_constraints: string;
  competing_processes: string;
  key_achievements: string;
  risks_and_next_action: string;
  extracted_salary_min: number | null;
  extracted_salary_max: number | null;
  extracted_salary_text: string;
  extracted_location: string;
  extracted_highlights: string;
  suggested_status: string;
  suggested_task: SuggestedFollowUpTask | null;
}

export interface CandidateRecommendation {
  id: number;
  candidate_id: number;
  demand_id: number;
  stage: string;
  match_score: number | null;
  match_reason: string;
  risk_notes: string;
  notes?: string;
  interview_at?: string;
  client_feedback?: string;
  reject_reason?: string;
  report_content?: string;
  has_report?: boolean;
  company_name?: string;
  group_name?: string;
  directions?: string;
  priority?: string;
  location?: string;
  is_confidential?: number;
  confidential_note?: string;
  no_ai_comment?: number;
  updated_at: string;
}

export interface DuplicateMatch {
  candidate: Candidate;
  confidence: 'high' | 'suspected';
  reasons: string[];
}

export interface DedupCheckResult {
  hasDuplicates: boolean;
  highConfidenceCount: number;
  suspectedCount: number;
  matches: DuplicateMatch[];
}

export interface PendingDuplicateResume {
  file: string;
  parsed: Partial<Candidate>;
  matches: DuplicateMatch[];
}

export interface ConflictItem {
  type: 'exact_demand' | 'same_company' | 'same_group';
  recommendation_id: number;
  demand_id: number;
  company_name: string;
  group_name: string;
  stage: string;
  updated_at: string;
  is_rejected: boolean;
  message: string;
}

export interface HardCheckItem {
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface MatchResultItem {
  demand_id: number;
  candidate_id: number;
  company_name: string;
  group_name: string;
  category: string;
  priority: string;
  location: string;
  directions: string;
  candidate_name: string;
  candidate_university: string;
  candidate_degree: string;
  candidate_school_tags: string[];
  score: number;
  hard_checks: HardCheckItem[];
  hard_pass: boolean;
  reason: string;
  risks: string[];
  confidential_alert: string;
  no_ai_comment: boolean;
  existing_recommendation_stage?: string | null;
}

export interface ModelProvider {
  id: string;
  name: string;
  vendor: string;
  base_url: string;
  api_key: string;
  has_api_key: boolean;
  api_key_masked: string;
  model_name: string;
  supports_vision: number;
  enabled: number;
  is_default_text: number;
  is_default_vision: number;
}

export interface BackupFileInfo {
  file_name: string;
  file_path: string;
  size_bytes: number;
  created_at: string;
}

export interface BackupStatus {
  backup_dir: string;
  default_backup_dir: string;
  keep_days: number;
  latest_backup: BackupFileInfo | null;
  backups: BackupFileInfo[];
}

export type DashboardPeriod = 'all' | '7d' | '30d' | '90d';

export interface DashboardData {
  period?: DashboardPeriod;
  today: {
    checkin_date: string;
    boss_count: number;
    liepin_count: number;
    linkedin_count: number;
    maimai_count: number;
    wechat_count: number;
    target_count: number;
    total: number;
    note: string;
  };
  funnel: {
    outreach_total: number;
    candidates_total: number;
    active_demands: number;
    recommended: number;
    interviewing: number;
    salary_talk: number;
    onboarded: number;
  };
  gapDemands: Demand[];
  checkinHistory: Array<{
    checkin_date: string;
    boss_count: number;
    liepin_count: number;
    linkedin_count: number;
    maimai_count: number;
    wechat_count: number;
    target_count: number;
    total: number;
  }>;
  recentActivities: CandidateActivity[];
  hasConfiguredModel: boolean;
  unreadAlertsCount: number;
  tasksSummary?: {
    overdue: number;
    today: number;
    upcoming: number;
    total: number;
  };
}

export interface MatchAlert {
  id: number;
  candidate_id: number;
  demand_id: number;
  score: number;
  reasons: string[];
  trigger_source: 'candidate_created' | 'demand_created' | string;
  is_read: boolean;
  created_at: string;
  candidate_name: string;
  candidate_degree: string;
  candidate_university: string;
  candidate_school_tags: string[];
  candidate_company: string;
  candidate_title: string;
  demand_company_name: string;
  demand_group_name: string;
  demand_directions: string;
  demand_priority: string;
  demand_location: string;
  demand_is_confidential: boolean;
  existing_stage?: string | null;
}

export type TaskType =
  | 'follow_up'
  | 'client_nudge'
  | 'interview_prep'
  | 'stale_demand'
  | 'guarantee_check'
  | 'custom';

export interface FollowUpTask {
  id: number;
  title: string;
  task_type: TaskType;
  candidate_id: number | null;
  demand_id: number | null;
  recommendation_id: number | null;
  due_at: string;
  priority: 'high' | 'normal' | 'low';
  status: 'pending' | 'done' | 'snoozed' | 'dismissed';
  note: string;
  source_key: string | null;
  notified_at: string | null;
  created_at: string;
  updated_at: string;
  bucket?: 'overdue' | 'today' | 'upcoming';
  candidate_name?: string | null;
  candidate_company?: string | null;
  candidate_title?: string | null;
  candidate_status?: string | null;
  demand_company_name?: string | null;
  demand_group_name?: string | null;
  demand_directions?: string | null;
  demand_priority?: string | null;
}

export interface SuggestedFollowUpTask {
  title: string;
  task_type: TaskType;
  due_at: string;
  priority: 'high' | 'normal' | 'low';
  note: string;
}

export interface NLHardFilters {
  maxAge?: number | null;
  minDegree?: string | null;
  universityTag?: string | null;
  minOverseasYears?: number | null;
  minWorkYears?: number | null;
  maxSalary?: number | null;
  location?: string | null;
  talentType?: string | null;
}

export interface NLSearchResponse {
  query: string;
  mode: 'ai' | 'local_rules';
  hardFilters: NLHardFilters;
  semanticQuery: string;
  usedVector: boolean;
  total: number;
  candidates: Candidate[];
}

export interface ExtensionTokenInfo {
  token: string;
  apiBase: string;
}

export interface DownloadWatcherStatus {
  enabled: boolean;
  running: boolean;
  dir: string;
  resumeOnly: boolean;
  ingestedCount: number;
  lastIngestedAt: string | null;
  error: string | null;
}

export interface RebuildSearchIndexResult {
  ok: boolean;
  ftsCandidates: number;
  ftsDemands: number;
  embeddedCandidates: number;
  embeddedDemands: number;
  embeddingEnabled: boolean;
  embeddingError?: string;
  durationMs: number;
}

export interface HealthStatus {
  ok: boolean;
  status: string;
  time: string;
  uptimeSec: number;
  dbOk: boolean;
  fts5Ok: boolean;
  version: string;
  nodeVersion: string;
}

export interface LlmUsageSummary {
  totalCalls: number;
  successCalls: number;
  errorCalls: number;
  successRate: number;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  avgDurationMs: number;
}

export interface LlmUsageByModel {
  provider_name: string;
  model: string;
  calls: number;
  success_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  avg_duration_ms: number;
}

export interface LlmUsageByScene {
  scene: string;
  calls: number;
  success_calls: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  avg_duration_ms: number;
}

export interface LlmUsageDaily {
  date: string;
  calls: number;
  success_calls: number;
  total_tokens: number;
}

export interface LlmUsageResponse {
  days: number;
  summary: LlmUsageSummary;
  byModel: LlmUsageByModel[];
  byScene: LlmUsageByScene[];
  daily: LlmUsageDaily[];
}

export interface PipelineItem {
  id: number;
  candidate_id: number;
  demand_id: number;
  stage: string;
  match_score: number | null;
  match_reason: string;
  risk_notes: string;
  report_content: string;
  has_report: boolean;
  notes: string;
  interview_at: string;
  client_feedback: string;
  reject_reason: string;
  stage_changed_at: string | null;
  days_in_stage: number;
  created_at: string;
  updated_at: string;
  candidate_name: string;
  candidate_university: string;
  candidate_degree: string;
  candidate_school_tags: string[];
  candidate_company: string;
  candidate_title: string;
  candidate_status: string;
  demand_group_name: string;
  demand_company_name: string;
  demand_directions: string;
  demand_priority: string;
  demand_location: string;
  demand_is_confidential: boolean;
  demand_confidential_note: string;
  demand_no_ai_comment: boolean;
}

export interface UnlinkedPipelineCandidate {
  id: number;
  name: string;
  status: string;
  highest_degree: string;
  university: string;
  school_tags: string[];
  current_company: string;
  current_title: string;
  updated_at: string;
}

export interface PipelineResponse {
  items: PipelineItem[];
  total: number;
  stageCounts: Record<string, number>;
  unlinkedCandidates?: UnlinkedPipelineCandidate[];
}

export interface CandidateFilterParams {
  status?: string;
  degree?: string;
  minDegree?: string;
  school_tag?: string;
  universityTag?: string;
  q?: string;
  search?: string;
  minAge?: number | string;
  maxAge?: number | string;
  minWorkYears?: number | string;
  minOverseasYears?: number | string;
  maxSalary?: number | string;
  location?: string;
  talentType?: string;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface ResumeParseSseProgress {
  index: number;
  total: number;
  filename: string;
  status: 'parsed' | 'duplicate' | 'error';
  ocrFallback?: boolean;
  action?: 'created' | 'merged' | 'skipped';
  candidate?: Candidate;
  dedup?: PendingDuplicateResume | { reason?: string; matches?: DuplicateMatch[] };
  error?: string;
}

export interface ResumeParseSseDone {
  type: 'done';
  created: Candidate[];
  merged: Candidate[];
  skipped: Array<{ file: string; reason: string }>;
  duplicates: PendingDuplicateResume[];
  errors: Array<{ file: string; error: string }>;
  usedAI: boolean;
  ocrFallbackFiles: string[];
}

export interface ExcelSheetParseMeta {
  sheetName: string;
  mode: 'dynamic' | 'fixed_fallback';
  category: 'non_special' | 'special';
  headerRowIndex: number | null;
  mappedColumns: Record<string, number>;
  parsedCount: number;
}

export interface DemandImportPreview {
  totalParsed: number;
  toCreate: Array<Partial<Demand>>;
  toUpdate: Array<{
    existingId: number;
    company_name: string;
    directions: string;
    changedFields: string[];
    existing: Record<string, any>;
    incoming: Partial<Demand>;
  }>;
  unchanged: Array<{
    existingId: number;
    company_name: string;
    directions: string;
  }>;
  warnings: string[];
  sheets: ExcelSheetParseMeta[];
}

export interface DemandImportResult {
  totalParsed: number;
  inserted: number;
  updated: number;
  skipped: number;
  unchanged: number;
  mode: 'skip' | 'upsert';
  warnings: string[];
  sheets: ExcelSheetParseMeta[];
}

export type PageKey = 'dashboard' | 'pipeline' | 'demands' | 'candidates' | 'matching' | 'settings';

export const CANDIDATE_STATUSES = [
  '新入库',
  '已触达',
  '沟通中',
  '已推荐',
  '面试中',
  '谈薪中',
  'Offer',
  '已入职',
  '暂不考虑',
] as const;

export const REC_STAGES = [
  '待推荐',
  '已推荐',
  '面试中',
  '谈薪中',
  'Offer',
  '已入职',
  '已淘汰',
] as const;

export const PRIORITIES = ['重点关注', '佛系推进', '基本无反馈', '已停止'] as const;
export const DEGREES = ['博士后', '博士', '硕士', '本科', '其他'] as const;
export const SCHOOL_TAG_OPTIONS = ['QS50', 'QS100', 'QS200', 'C9', '985', '211', '海外高校', '双一流'] as const;
export const TALENT_TYPE_OPTIONS = ['CC', 'BSH', '应届博士', '卓越工程师', '社招'] as const;
