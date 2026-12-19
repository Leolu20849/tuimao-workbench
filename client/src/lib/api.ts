import type {
  BackupStatus,
  Candidate,
  ConflictItem,
  DashboardData,
  DedupCheckResult,
  Demand,
  ExtensionTokenInfo,
  FollowUpTask,
  MatchAlert,
  MatchResultItem,
  ModelProvider,
  NLHardFilters,
  NLSearchResponse,
  PendingDuplicateResume,
  RebuildSearchIndexResult,
  SuggestedFollowUpTask,
} from '../types';

export class ApiError extends Error {
  status: number;
  data: any;

  constructor(message: string, status: number, data: any) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers || {});
  headers.set('X-Workbench-Client', 'local-ui');
  const res = await fetch(url, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data.error || `请求失败 (${res.status})`, res.status, data);
  }
  return data as T;
}

export const api = {
  // Dashboard
  getDashboard: () => request<DashboardData>('/api/dashboard'),
  updateCheckin: (payload: {
    channel?: 'boss' | 'liepin' | 'linkedin' | 'maimai' | 'wechat';
    delta?: number;
    boss_count?: number;
    liepin_count?: number;
    linkedin_count?: number;
    maimai_count?: number;
    wechat_count?: number;
    note?: string;
  }) =>
    request<DashboardData['today']>('/api/dashboard/checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Demands
  getDemands: (params?: { category?: string; priority?: string; q?: string; only_gap?: boolean }) => {
    const sp = new URLSearchParams();
    if (params?.category) sp.set('category', params.category);
    if (params?.priority) sp.set('priority', params.priority);
    if (params?.q) sp.set('q', params.q);
    if (params?.only_gap) sp.set('only_gap', 'true');
    const qs = sp.toString();
    return request<Demand[]>(`/api/demands${qs ? `?${qs}` : ''}`);
  },
  getDemandsTrash: () => request<Demand[]>('/api/demands/trash'),
  getDemandDetail: (id: number) => request<Demand>(`/api/demands/${id}`),
  createDemand: (payload: Partial<Demand>) =>
    request<Demand>('/api/demands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateDemand: (id: number, payload: Partial<Demand> & { rules_locked?: boolean }) =>
    request<Demand>(`/api/demands/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteDemand: (id: number) => request<{ ok: boolean; softDeleted?: boolean }>(`/api/demands/${id}`, { method: 'DELETE' }),
  restoreDemand: (id: number) => request<{ ok: boolean; demand: Demand }>(`/api/demands/${id}/restore`, { method: 'POST' }),
  permanentDeleteDemand: (id: number) =>
    request<{ ok: boolean; permanent?: boolean }>(`/api/demands/${id}/permanent`, { method: 'DELETE' }),
  importDemandsExcel: (file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<{ totalParsed: number; inserted: number; skipped: number }>('/api/demands/import-excel', {
      method: 'POST',
      body: fd,
    });
  },
  parseDemandAI: (payload: { text?: string; imageDataUrl?: string; file?: File }) => {
    if (payload.file) {
      const fd = new FormData();
      fd.append('file', payload.file);
      if (payload.text) fd.append('text', payload.text);
      return request<Partial<Demand>>('/api/demands/parse-ai', { method: 'POST', body: fd });
    }
    return request<Partial<Demand>>('/api/demands/parse-ai', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  },
  uploadDemandAttachment: (demandId: number, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request<any>(`/api/demands/${demandId}/attachments`, { method: 'POST', body: fd });
  },
  deleteDemandAttachment: (demandId: number, attId: number) =>
    request<{ ok: boolean; doc_summary?: string }>(`/api/demands/${demandId}/attachments/${attId}`, { method: 'DELETE' }),

  // Candidates
  getCandidates: (params?: { status?: string; degree?: string; school_tag?: string; q?: string }) => {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.degree) sp.set('degree', params.degree);
    if (params?.school_tag) sp.set('school_tag', params.school_tag);
    if (params?.q) sp.set('q', params.q);
    const qs = sp.toString();
    return request<Candidate[]>(`/api/candidates${qs ? `?${qs}` : ''}`);
  },
  getCandidatesTrash: () => request<Candidate[]>('/api/candidates/trash'),
  getCandidateDetail: (id: number) => request<Candidate>(`/api/candidates/${id}`),
  nlSearchCandidates: (payload: { query: string; hardFilters?: NLHardFilters; semanticQuery?: string }) =>
    request<NLSearchResponse>('/api/candidates/nl-search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  dedupCheckCandidate: (payload: {
    name?: string;
    phone?: string;
    email?: string;
    wechat?: string;
    university?: string;
    current_company?: string;
    exclude_id?: number;
  }) =>
    request<DedupCheckResult>('/api/candidates/dedup-check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  createCandidate: (
    payload: Partial<Candidate> & { onDuplicate?: 'warn' | 'merge' | 'skip' | 'create'; mergeTargetId?: number }
  ) =>
    request<any>('/api/candidates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  resolveDuplicateCandidate: (payload: {
    action: 'merge' | 'skip' | 'create';
    targetId?: number;
    candidateData: Partial<Candidate>;
    sourceLabel?: string;
  }) =>
    request<{ ok: boolean; merged?: boolean; skipped?: boolean; created?: boolean; candidate?: Candidate }>(
      '/api/candidates/resolve-duplicate',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  updateCandidate: (id: number, payload: Partial<Candidate>) =>
    request<Candidate>(`/api/candidates/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteCandidate: (id: number) =>
    request<{ ok: boolean; softDeleted?: boolean }>(`/api/candidates/${id}`, { method: 'DELETE' }),
  restoreCandidate: (id: number) =>
    request<{ ok: boolean; candidate: Candidate }>(`/api/candidates/${id}/restore`, { method: 'POST' }),
  permanentDeleteCandidate: (id: number) =>
    request<{ ok: boolean; permanent?: boolean }>(`/api/candidates/${id}/permanent`, { method: 'DELETE' }),
  parseResumes: (payload: {
    files?: File[];
    text?: string;
    onDuplicate?: 'warn' | 'merge' | 'skip' | 'create';
  }) => {
    if (payload.files && payload.files.length > 0) {
      const fd = new FormData();
      payload.files.forEach((f) => fd.append('files', f));
      if (payload.onDuplicate) fd.append('onDuplicate', payload.onDuplicate);
      return request<{
        created: Candidate[];
        merged: Candidate[];
        skipped: Array<{ file: string; reason: string }>;
        duplicates: PendingDuplicateResume[];
        errors: Array<{ file: string; error: string }>;
        usedAI: boolean;
      }>('/api/candidates/parse-resume', { method: 'POST', body: fd });
    }
    return request<{
      created: Candidate[];
      merged: Candidate[];
      skipped: Array<{ file: string; reason: string }>;
      duplicates: PendingDuplicateResume[];
      errors: any[];
      usedAI: boolean;
    }>('/api/candidates/parse-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: payload.text, onDuplicate: payload.onDuplicate || 'warn' }),
    });
  },
  parseWechatUpdate: (
    candidateId: number,
    payload: {
      text?: string;
      imageDataUrl?: string;
      channel?: string;
      autoApply?: boolean;
      createTask?: boolean;
      taskTitle?: string;
      taskDueAt?: string;
    }
  ) =>
    request<{
      parsed: any;
      suggested_task?: SuggestedFollowUpTask | null;
      created_task?: FollowUpTask | null;
      screenshot_path?: string;
      candidate: Candidate;
    }>(`/api/candidates/${candidateId}/wechat-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  commitWechatUpdate: (
    candidateId: number,
    payload: {
      channel?: string;
      summary: string;
      suggested_status?: string;
      expected_salary_min?: number | null;
      expected_salary_max?: number | null;
      expected_salary_text?: string;
      next_action?: string;
      imageDataUrl?: string;
      createTask?: boolean;
      task?: SuggestedFollowUpTask | null;
    }
  ) =>
    request<{ ok: boolean; screenshot_path?: string; created_task?: FollowUpTask | null; candidate: Candidate }>(
      `/api/candidates/${candidateId}/wechat-commit`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      }
    ),
  addActivity: (
    candidateId: number,
    payload: { channel: string; content: string; new_status?: string; imageDataUrl?: string }
  ) =>
    request<any>(`/api/candidates/${candidateId}/activities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  generateOutreach: (candidateId: number, demandId?: number) =>
    request<{ content: string; confidentialMasked: boolean }>(`/api/candidates/${candidateId}/outreach`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ demandId }),
    }),
  generateReport: (candidateId: number, demandId: number) =>
    request<{ content: string; noAiCommentWarning: boolean }>(`/api/candidates/${candidateId}/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ demandId }),
    }),

  // Matching & Anti-collision & Report Archive
  matchByCandidate: (candidateId: number, signal?: AbortSignal, includeRecommended = false) =>
    request<{
      mode: 'ai' | 'local_rules';
      providerName?: string;
      latencyMs?: number;
      scannedCount?: number;
      excludedCount?: number;
      results: MatchResultItem[];
    }>(`/api/matching/candidate/${candidateId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeRecommended }),
      signal,
    }),
  matchByDemand: (demandId: number, signal?: AbortSignal, includeRecommended = false) =>
    request<{
      mode: 'ai' | 'local_rules';
      providerName?: string;
      latencyMs?: number;
      scannedCount?: number;
      excludedCount?: number;
      results: MatchResultItem[];
    }>(`/api/matching/demand/${demandId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeRecommended }),
      signal,
    }),
  checkConflict: (candidateId: number, demandId: number) =>
    request<{ hasConflict: boolean; conflicts: ConflictItem[] }>(
      `/api/matching/conflict-check?candidateId=${candidateId}&demandId=${demandId}`
    ),
  createRecommendation: (payload: {
    candidate_id: number;
    demand_id: number;
    stage?: string;
    match_score?: number;
    match_reason?: string;
    risk_notes?: string;
    report_content?: string;
    force?: boolean;
  }) =>
    request<any>('/api/matching/recommend', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateRecommendationStage: (recId: number, stage: string) =>
    request<any>(`/api/matching/recommendations/${recId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stage }),
    }),
  saveRecommendationReport: (recId: number, report_content: string) =>
    request<any>(`/api/matching/recommendations/${recId}/report`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ report_content }),
    }),
  upsertRecommendationReport: (payload: { candidate_id: number; demand_id: number; report_content: string }) =>
    request<any>('/api/matching/report', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  // Pre-match Alerts
  getMatchAlerts: (unreadOnly = false) =>
    request<{ unreadCount: number; alerts: MatchAlert[] }>(
      `/api/matching/alerts${unreadOnly ? '?unreadOnly=true' : ''}`
    ),
  markAlertRead: (id: number) => request<{ ok: boolean }>(`/api/matching/alerts/${id}/read`, { method: 'POST' }),
  markAllAlertsRead: () => request<{ ok: boolean; updated: number }>('/api/matching/alerts/read-all', { method: 'POST' }),

  // Daily Action Engine / Follow-up Tasks
  getTasks: (params?: { status?: string; scope?: string; refresh?: boolean }) => {
    const sp = new URLSearchParams();
    if (params?.status) sp.set('status', params.status);
    if (params?.scope) sp.set('scope', params.scope);
    if (params?.refresh) sp.set('refresh', 'true');
    const qs = sp.toString();
    return request<FollowUpTask[]>(`/api/tasks${qs ? `?${qs}` : ''}`);
  },
  createTask: (payload: Partial<FollowUpTask>) =>
    request<FollowUpTask>('/api/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateTask: (id: number, payload: Partial<FollowUpTask>) =>
    request<FollowUpTask>(`/api/tasks/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  completeTask: (id: number, payload?: { logActivity?: boolean; activityNote?: string; channel?: string }) =>
    request<{ ok: boolean; task: FollowUpTask; activity?: any }>(`/api/tasks/${id}/complete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    }),
  snoozeTask: (id: number, payload?: { days?: number; due_at?: string }) =>
    request<{ ok: boolean; task: FollowUpTask }>(`/api/tasks/${id}/snooze`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || { days: 1 }),
    }),
  deleteTask: (id: number) => request<{ ok: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' }),

  // Settings & Backup & Embedding & Extension Token
  getSettings: () =>
    request<{
      providers: ModelProvider[];
      app: {
        daily_outreach_target: number;
        reminder_enabled: boolean;
        reminder_times: string[];
        stale_demand_days: number;
        client_nudge_days: number;
        backup_dir: string;
        backup_keep_days: number;
        embedding_base_url: string;
        embedding_model: string;
        has_embedding_api_key: boolean;
        embedding_api_key_masked: string;
        embedding_vector_count: number;
      };
      backup: BackupStatus;
    }>('/api/settings'),
  addProvider: (payload: {
    name: string;
    vendor?: string;
    base_url: string;
    api_key?: string;
    model_name: string;
    supports_vision?: boolean;
  }) =>
    request<{ id: string }>('/api/settings/providers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateProvider: (id: string, payload: Partial<ModelProvider>) =>
    request<{ ok: boolean }>(`/api/settings/providers/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteProvider: (id: string) =>
    request<{ ok: boolean }>(`/api/settings/providers/${id}`, { method: 'DELETE' }),
  testProvider: (id: string, overrides?: { base_url?: string; model_name?: string; api_key?: string }) =>
    request<{ ok: boolean; reply?: string; latencyMs?: number; modelName?: string; error?: string }>(
      `/api/settings/providers/${id}/test`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(overrides || {}),
      }
    ),
  updateAppSettings: (payload: {
    daily_outreach_target?: number;
    reminder_enabled?: boolean;
    reminder_times?: string[];
    stale_demand_days?: number;
    client_nudge_days?: number;
    backup_dir?: string;
    backup_keep_days?: number;
    embedding_base_url?: string;
    embedding_api_key?: string | null;
    embedding_model?: string;
  }) =>
    request<{ ok: boolean; backup?: BackupStatus }>('/api/settings/app', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  testEmbedding: (overrides?: {
    embedding_base_url?: string;
    embedding_api_key?: string;
    embedding_model?: string;
  }) =>
    request<{ ok: boolean; dims?: number; latencyMs?: number; model?: string; error?: string }>(
      '/api/settings/embedding/test',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(overrides || {}),
      }
    ),
  rebuildSearchIndex: () =>
    request<RebuildSearchIndexResult>('/api/settings/search/rebuild', { method: 'POST' }),
  getExtensionToken: () => request<ExtensionTokenInfo>('/api/settings/extension-token'),
  regenerateExtensionToken: () =>
    request<ExtensionTokenInfo>('/api/settings/extension-token/regenerate', { method: 'POST' }),
  triggerBackup: (backup_dir?: string) =>
    request<{ ok: boolean; created: boolean; backup: any; status: BackupStatus }>('/api/settings/backup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(backup_dir !== undefined ? { backup_dir } : {}),
    }),
  testNotification: () =>
    request<{ ok: boolean }>('/api/settings/test-notification', { method: 'POST' }),
};
