import type { Candidate, DashboardData, Demand, MatchResultItem, ModelProvider } from '../types';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  // Dashboard
  getDashboard: () => request<DashboardData>('/api/dashboard'),
  updateCheckin: (payload: {
    channel?: 'boss' | 'liepin' | 'linkedin';
    delta?: number;
    boss_count?: number;
    liepin_count?: number;
    linkedin_count?: number;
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
  getDemandDetail: (id: number) => request<Demand>(`/api/demands/${id}`),
  createDemand: (payload: Partial<Demand>) =>
    request<Demand>('/api/demands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateDemand: (id: number, payload: Partial<Demand>) =>
    request<Demand>(`/api/demands/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteDemand: (id: number) => request<{ ok: boolean }>(`/api/demands/${id}`, { method: 'DELETE' }),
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
    request<{ ok: boolean }>(`/api/demands/${demandId}/attachments/${attId}`, { method: 'DELETE' }),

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
  getCandidateDetail: (id: number) => request<Candidate>(`/api/candidates/${id}`),
  createCandidate: (payload: Partial<Candidate>) =>
    request<Candidate>('/api/candidates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  updateCandidate: (id: number, payload: Partial<Candidate>) =>
    request<Candidate>(`/api/candidates/${id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  deleteCandidate: (id: number) => request<{ ok: boolean }>(`/api/candidates/${id}`, { method: 'DELETE' }),
  parseResumes: (payload: { files?: File[]; text?: string }) => {
    if (payload.files && payload.files.length > 0) {
      const fd = new FormData();
      payload.files.forEach((f) => fd.append('files', f));
      return request<{ created: Candidate[]; errors: Array<{ file: string; error: string }>; usedAI: boolean }>(
        '/api/candidates/parse-resume',
        { method: 'POST', body: fd }
      );
    }
    return request<{ created: Candidate[]; errors: any[]; usedAI: boolean }>('/api/candidates/parse-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: payload.text }),
    });
  },
  parseWechatUpdate: (
    candidateId: number,
    payload: { text?: string; imageDataUrl?: string; channel?: string; autoApply?: boolean }
  ) =>
    request<{ parsed: any; candidate: Candidate }>(`/api/candidates/${candidateId}/wechat-update`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  addActivity: (candidateId: number, payload: { channel: string; content: string; new_status?: string }) =>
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

  // Matching
  matchByCandidate: (candidateId: number, signal?: AbortSignal) =>
    request<{
      mode: 'ai' | 'local_rules';
      providerName?: string;
      latencyMs?: number;
      scannedCount?: number;
      results: MatchResultItem[];
    }>(`/api/matching/candidate/${candidateId}`, { method: 'POST', signal }),
  matchByDemand: (demandId: number, signal?: AbortSignal) =>
    request<{
      mode: 'ai' | 'local_rules';
      providerName?: string;
      latencyMs?: number;
      scannedCount?: number;
      results: MatchResultItem[];
    }>(`/api/matching/demand/${demandId}`, { method: 'POST', signal }),
  createRecommendation: (payload: {
    candidate_id: number;
    demand_id: number;
    stage?: string;
    match_score?: number;
    match_reason?: string;
    risk_notes?: string;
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

  // Settings
  getSettings: () =>
    request<{
      providers: ModelProvider[];
      app: {
        daily_outreach_target: number;
        reminder_enabled: boolean;
        reminder_times: string[];
        stale_demand_days: number;
      };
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
  }) =>
    request<{ ok: boolean }>('/api/settings/app', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  testNotification: () =>
    request<{ ok: boolean }>('/api/settings/test-notification', { method: 'POST' }),
};
