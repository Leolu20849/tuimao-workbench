export type Channel = 'boss' | 'liepin' | 'maimai' | 'linkedin' | 'wechat' | 'other';

export type SiteId = 'boss' | 'liepin' | 'maimai' | 'linkedin' | 'scholar' | 'generic';

export type CaptureMode = 'structured' | 'text' | 'screenshot';

export type DuplicatePolicy = 'warn' | 'merge' | 'create';

export type PageReadability = 'readable' | 'visual_only' | 'obfuscated' | 'sparse';

export interface ExtensionConfig {
  apiBase: string;
  token: string;
}

export interface SiteInfo {
  siteId: SiteId;
  channel: Channel;
  label: string;
  shortLabel: string;
  source: string;
  badgeTone: 'teal' | 'orange' | 'blue' | 'sky' | 'indigo' | 'slate';
}

export interface WorkExperienceEntry {
  company: string;
  title: string;
  start_date?: string;
  end_date?: string;
  description?: string;
}

export interface EducationEntry {
  degree?: string;
  school?: string;
  major?: string;
  start_year?: number | null;
  end_year?: number | null;
}

export interface ProjectExperienceEntry {
  name: string;
  role?: string;
  start_date?: string;
  end_date?: string;
  description?: string;
}

export interface ExtractedCandidate {
  url: string;
  pageTitle?: string;
  source: string;
  channel: Channel;
  siteId: SiteId;
  siteLabel: string;
  name: string;
  phone: string;
  email: string;
  wechat: string;
  university: string;
  school_tags?: string[];
  current_company: string;
  current_title: string;
  degree: string;
  work_years: number | null;
  overseas_years: number | null;
  age: number | null;
  birth_year?: number | null;
  gender?: string;
  expected_salary: string;
  talent_types?: string[];
  skills?: string[];
  location: string;
  summary: string;
  work_experience?: WorkExperienceEntry[];
  education_history?: EducationEntry[];
  project_experience?: ProjectExperienceEntry[];
  raw_text: string;
  selectionUsed: boolean;
  fontObfuscationDetected: boolean;
  hasLargeCanvas?: boolean;
  readability: PageReadability;
  readabilityHint?: string;
  aiExtracted?: boolean;
  aiProviderName?: string;
  aiLatencyMs?: number;
  isProfileDetected?: boolean;
  profileHint?: string;
  fingerprint?: string;
  extractedAt: number;
}

export interface PingResponse {
  ok: true;
  version: string;
  appName: string;
}

export interface RadarRequest {
  url?: string;
  source?: string;
  name?: string;
  phone?: string;
  email?: string;
  wechat?: string;
  university?: string;
  current_company?: string;
  current_title?: string;
  degree?: string;
  work_years?: number | null;
  overseas_years?: number | null;
  age?: number | null;
  expected_salary?: string;
  location?: string;
  raw_text?: string;
  headerImageDataUrl?: string;
}

export interface AiExtractRequest {
  mode: 'text' | 'screenshot';
  url?: string;
  pageTitle?: string;
  source?: string;
  raw_text?: string;
  imageDataUrl?: string;
  imageDataUrls?: string[];
}

export interface AiExtractResponse {
  extracted: {
    name: string;
    degree: string;
    highest_degree: string;
    university: string;
    school_tags: string[];
    current_company: string;
    current_title: string;
    work_years: number | null;
    overseas_years: number | null;
    age: number | null;
    birth_year: number | null;
    gender: string;
    expected_salary: string;
    expected_salary_min: number | null;
    expected_salary_max: number | null;
    expected_salary_text: string;
    talent_types: string[];
    location: string;
    phone: string;
    email: string;
    wechat: string;
    skills: string[];
    summary: string;
    work_experience: WorkExperienceEntry[];
    education_history: EducationEntry[];
    project_experience: ProjectExperienceEntry[];
  };
  radar: RadarResponse;
  usedAI: boolean;
  providerName?: string;
  modelName?: string;
  latencyMs?: number;
  warning?: string;
}

export interface DedupCandidateMatch {
  id: number;
  name: string;
  status: string;
  current_company?: string;
  university?: string;
  last_activity_at?: string | null;
  last_activity_summary?: string | null;
  matchReason?: string;
}

export interface CollisionRecord {
  candidate_id: number;
  demand_id: number;
  group_name: string;
  company_name: string;
  direction: string;
  stage: string;
  updated_at: string;
}

export interface TopMatchDemand {
  demand_id: number;
  group_name: string;
  company_name: string;
  direction: string;
  priority: string;
  score: number;
  hardPass: boolean;
  hardFails: string[];
  reasons: string[];
  is_confidential: boolean;
  no_ai_comment: boolean;
  alreadyRecommendedStage: string | null;
}

export interface RadarPreview {
  name?: string;
  degree?: string;
  university?: string;
  school_tags?: string[];
  current_company?: string;
  current_title?: string;
  work_years?: number | null;
  overseas_years?: number | null;
  location?: string;
}

export interface RadarResponse {
  status: 'new' | 'existing' | 'collision';
  dedup: {
    exactMatches: DedupCandidateMatch[];
    possibleMatches: DedupCandidateMatch[];
  };
  collisions: CollisionRecord[];
  topMatches: TopMatchDemand[];
  preview?: RadarPreview;
}

export interface OneClickCaptureRequest {
  request_key: string;
  url?: string;
  pageTitle?: string;
  source?: string;
  channel?: Channel;
  raw_text?: string;
  fontObfuscationDetected?: boolean;
  hasLargeCanvas?: boolean;
  preferVision?: boolean;
  imageDataUrl?: string;
  imageDataUrls?: string[];
  data?: Record<string, unknown>;
  mergeTargetId?: number;
  appendToCandidateId?: number;
  autoCheckin?: boolean;
}

export interface OneClickCaptureResponse {
  action: 'created' | 'merged' | 'appended';
  deduplicated?: boolean;
  candidate: {
    id: number;
    name: string;
    enrich_status?: string;
    [key: string]: unknown;
  } | null;
  jobId: number;
  enrichStatus: 'queued' | 'running' | 'done' | 'failed';
  screenshotCount?: number;
  captureMethod?: 'canvas_direct' | 'scroll_capture' | 'single_viewport';
  checkinUpdated: boolean;
  radar: RadarResponse;
}

export interface CaptureJobStatus {
  id: number;
  candidate_id: number;
  candidate_name: string;
  highest_degree: string;
  university: string;
  current_company: string;
  action: 'created' | 'merged';
  status: 'queued' | 'running' | 'done' | 'failed';
  enrich_status: string;
  enrich_error: string;
  provider_name: string;
  model_name: string;
  error_message: string;
  duration_ms: number;
  screenshot_count: number;
}

export interface CaptureRequest {
  mode: CaptureMode;
  url?: string;
  source?: string;
  channel?: Channel;
  data?: Record<string, unknown>;
  raw_text?: string;
  imageDataUrl?: string;
  imageDataUrls?: string[];
  onDuplicate?: DuplicatePolicy;
  mergeTargetId?: number;
  autoCheckin?: boolean;
  generateOutreachForDemandId?: number;
}

export interface CaptureResponse {
  action: 'created' | 'merged' | 'duplicate_warning';
  candidate: {
    id: number;
    name: string;
    [key: string]: unknown;
  } | null;
  parsedData?: Record<string, unknown>;
  dedup?: {
    exactMatches: DedupCandidateMatch[];
    possibleMatches: DedupCandidateMatch[];
  };
  checkinUpdated: boolean;
  outreach: {
    demand_id: number;
    script: string;
  } | null;
}

export interface OutreachRequest {
  candidateId: number;
  demandId: number;
}

export interface OutreachResponse {
  script: string;
  is_confidential: boolean;
  no_ai_comment: boolean;
}

// Background <-> SidePanel / Content Script message protocol
export type BackgroundMessage =
  | { type: 'GET_CONFIG' }
  | { type: 'SAVE_CONFIG'; config: ExtensionConfig }
  | { type: 'PAIR_FROM_WORKBENCH'; apiBase: string; token: string; force?: boolean }
  | { type: 'API_PING'; configOverride?: ExtensionConfig }
  | { type: 'API_RADAR'; payload: RadarRequest }
  | { type: 'API_EXTRACT'; payload: AiExtractRequest }
  | { type: 'API_CAPTURE'; payload: CaptureRequest }
  | { type: 'API_ONE_CLICK_CAPTURE'; payload: OneClickCaptureRequest }
  | { type: 'API_GET_CAPTURE_JOB'; jobId: number }
  | { type: 'API_OUTREACH'; payload: OutreachRequest }
  | { type: 'CAPSULE_ONE_CLICK_CAPTURE'; candidate?: ExtractedCandidate; appendToCandidateId?: number; mergeTargetId?: number; autoCheckin?: boolean }
  | { type: 'OPEN_SIDE_PANEL' }
  | { type: 'OPEN_URL'; url: string }
  | { type: 'EXTRACT_ACTIVE_TAB' }
  | { type: 'CAPTURE_SCREENSHOT' };

export type BackgroundErrorCode =
  | 'UNAUTHORIZED'
  | 'NETWORK'
  | 'RESTRICTED_PAGE'
  | 'TIMEOUT'
  | 'HTTP_ERROR'
  | 'UNKNOWN';

export type BackgroundResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: BackgroundErrorCode; status?: number };

export interface ActiveTabChangedEvent {
  type: 'ACTIVE_TAB_CHANGED';
  tabId: number;
  url: string;
  title: string;
}

export type SpaChangeReason = 'popstate' | 'hashchange' | 'dom_mutation' | 'mock_switch';

export interface PageProfileChangedEvent {
  type: 'PAGE_PROFILE_CHANGED';
  url: string;
  title: string;
  fingerprint: string;
  reason: SpaChangeReason;
  tabId?: number;
}

export interface CaptureCompletedEvent {
  type: 'CAPTURE_COMPLETED';
  url: string;
  result: OneClickCaptureResponse;
}

export type SidePanelBroadcastEvent =
  | ActiveTabChangedEvent
  | PageProfileChangedEvent
  | CaptureCompletedEvent;

export interface ExtractPageMessage {
  type: 'EXTRACT_PAGE';
}
