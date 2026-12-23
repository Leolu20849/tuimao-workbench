import type {
  AiExtractResponse,
  CaptureMode,
  CaptureRequest,
  CaptureResponse,
  CollisionRecord,
  DedupCandidateMatch,
  DuplicatePolicy,
  ExtractedCandidate,
  RadarRequest,
  RadarResponse,
  TopMatchDemand,
} from './types.ts';

function toRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return '';
}

/**
 * Accepts both the flattened candidate shape and the server's nested
 * `{ candidate, confidence, reasons }` dedup match shape.
 */
export function normalizeDedupMatch(raw: unknown): DedupCandidateMatch | null {
  const record = toRecord(raw);
  if (!record) return null;
  const nested = toRecord(record.candidate);
  const candidate = nested ?? record;

  const id = Number(candidate.id ?? record.id);
  if (!Number.isFinite(id) || id <= 0) return null;

  const reasonList = Array.isArray(record.reasons)
    ? record.reasons.map(asText).filter(Boolean)
    : Array.isArray(candidate.reasons)
    ? candidate.reasons.map(asText).filter(Boolean)
    : [];
  const matchReason =
    asText(record.matchReason) || asText(candidate.matchReason) || reasonList.join('；');

  const normalized: DedupCandidateMatch = {
    id: Math.floor(id),
    name: asText(candidate.name) || asText(record.name) || `候选人 #${Math.floor(id)}`,
    status: asText(candidate.status) || asText(record.status) || '人才库',
  };

  const currentCompany = asText(candidate.current_company) || asText(record.current_company);
  if (currentCompany) normalized.current_company = currentCompany;
  const university = asText(candidate.university) || asText(record.university);
  if (university) normalized.university = university;
  const lastActivityAt =
    asText(record.last_activity_at) || asText(candidate.last_activity_at) || null;
  if (lastActivityAt) normalized.last_activity_at = lastActivityAt;
  const lastActivitySummary =
    asText(record.last_activity_summary) || asText(candidate.last_activity_summary);
  if (lastActivitySummary) normalized.last_activity_summary = lastActivitySummary;
  if (matchReason) normalized.matchReason = matchReason;

  return normalized;
}

export function normalizeDedupMatches(raw: unknown): DedupCandidateMatch[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<number>();
  const results: DedupCandidateMatch[] = [];
  for (const item of raw) {
    const match = normalizeDedupMatch(item);
    if (match && !seen.has(match.id)) {
      seen.add(match.id);
      results.push(match);
    }
  }
  return results;
}

function normalizeTopMatch(raw: unknown): TopMatchDemand | null {
  const record = toRecord(raw);
  if (!record) return null;
  const demandId = Number(record.demand_id);
  if (!Number.isFinite(demandId) || demandId <= 0) return null;

  const score = Number(record.score);
  const toTextList = (value: unknown): string[] =>
    Array.isArray(value) ? value.map(asText).filter(Boolean) : [];

  return {
    demand_id: Math.floor(demandId),
    group_name: asText(record.group_name),
    company_name: asText(record.company_name),
    direction: asText(record.direction) || asText(record.directions),
    priority: asText(record.priority),
    score: Number.isFinite(score) ? score : 0,
    hardPass: Boolean(record.hardPass),
    hardFails: toTextList(record.hardFails),
    reasons: toTextList(record.reasons),
    is_confidential: Boolean(record.is_confidential),
    no_ai_comment: Boolean(record.no_ai_comment),
    alreadyRecommendedStage: asText(record.alreadyRecommendedStage) || null,
  };
}

function normalizeCollision(raw: unknown): CollisionRecord | null {
  const record = toRecord(raw);
  if (!record) return null;
  const candidateId = Number(record.candidate_id);
  const demandId = Number(record.demand_id);
  if (!Number.isFinite(candidateId) || !Number.isFinite(demandId)) return null;
  return {
    candidate_id: Math.floor(candidateId),
    demand_id: Math.floor(demandId),
    group_name: asText(record.group_name),
    company_name: asText(record.company_name),
    direction: asText(record.direction),
    stage: asText(record.stage),
    updated_at: asText(record.updated_at),
  };
}

export function normalizeRadarResponse(raw: unknown): RadarResponse | null {
  const record = toRecord(raw);
  if (!record) return null;

  const dedup = toRecord(record.dedup) ?? {};
  const exactMatches = normalizeDedupMatches(dedup.exactMatches);
  const possibleMatches = normalizeDedupMatches(dedup.possibleMatches);
  const collisions = Array.isArray(record.collisions)
    ? record.collisions.map(normalizeCollision).filter((c): c is CollisionRecord => c !== null)
    : [];
  const topMatches = Array.isArray(record.topMatches)
    ? record.topMatches.map(normalizeTopMatch).filter((m): m is TopMatchDemand => m !== null)
    : [];

  const rawStatus = asText(record.status);
  const status: RadarResponse['status'] =
    rawStatus === 'new' || rawStatus === 'existing' || rawStatus === 'collision'
      ? rawStatus
      : collisions.length > 0
      ? 'collision'
      : exactMatches.length + possibleMatches.length > 0
      ? 'existing'
      : 'new';

  return {
    status,
    dedup: { exactMatches, possibleMatches },
    collisions,
    topMatches,
  };
}

export function normalizeCaptureResponse(raw: unknown): CaptureResponse | null {
  const record = toRecord(raw);
  if (!record) return null;
  const action = record.action;
  if (action !== 'created' && action !== 'merged' && action !== 'duplicate_warning') {
    return null;
  }

  const candidateRecord = toRecord(record.candidate);
  let candidate: CaptureResponse['candidate'] = null;
  if (candidateRecord) {
    const candidateId = Number(candidateRecord.id);
    if (Number.isFinite(candidateId) && candidateId > 0) {
      candidate = {
        ...candidateRecord,
        id: Math.floor(candidateId),
        name: asText(candidateRecord.name) || `候选人 #${Math.floor(candidateId)}`,
      };
    }
  }

  const dedupRecord = toRecord(record.dedup);
  const outreachRecord = toRecord(record.outreach);
  const outreach =
    outreachRecord && typeof outreachRecord.script === 'string'
      ? {
          demand_id: Number(outreachRecord.demand_id) || 0,
          script: outreachRecord.script,
        }
      : null;

  return {
    action,
    candidate,
    parsedData: toRecord(record.parsedData) ?? undefined,
    dedup: dedupRecord
      ? {
          exactMatches: normalizeDedupMatches(dedupRecord.exactMatches),
          possibleMatches: normalizeDedupMatches(dedupRecord.possibleMatches),
        }
      : undefined,
    checkinUpdated: Boolean(record.checkinUpdated),
    outreach,
  };
}

/**
 * Overlays current form fields (non-empty only, matching server merge rules)
 * on top of previously parsed data so duplicate confirmation does not re-run AI parsing.
 */
export function mergeStructuredData(
  base: Record<string, unknown> | undefined,
  current: Record<string, unknown>
): Record<string, unknown> {
  const merged: Record<string, unknown> = { ...(base ?? {}) };
  for (const [key, value] of Object.entries(current)) {
    if (value === undefined || value === null) continue;
    if (typeof value === 'string' && value.trim() === '') continue;
    if (Array.isArray(value) && value.length === 0) continue;
    merged[key] = value;
  }
  return merged;
}

export type TrafficLightTone = 'green' | 'yellow' | 'red';

export interface TrafficLightSummary {
  tone: TrafficLightTone;
  title: string;
  subtitle: string;
  primaryMatch: DedupCandidateMatch | null;
  totalMatches: number;
  collisionCount: number;
}

export function summarizeTrafficLight(radar: RadarResponse): TrafficLightSummary {
  const exact = radar.dedup?.exactMatches ?? [];
  const possible = radar.dedup?.possibleMatches ?? [];
  const collisions = radar.collisions ?? [];
  const primaryMatch = exact[0] ?? possible[0] ?? null;
  const totalMatches = exact.length + possible.length;

  if (radar.status === 'collision' || collisions.length > 0) {
    return {
      tone: 'red',
      title: '红灯 · 重复推荐预警',
      subtitle: `180天内存在 ${collisions.length} 条同集团/同公司历史推荐或淘汰记录，请先核对后再推荐`,
      primaryMatch,
      totalMatches,
      collisionCount: collisions.length,
    };
  }

  if (radar.status === 'existing' || totalMatches > 0) {
    return {
      tone: 'yellow',
      title: '黄灯 · 人才库已有记录',
      subtitle:
        exact.length > 0
          ? `精准命中 ${exact.length} 位人才库候选人，建议直接合并更新保留历史跟进`
          : `疑似命中 ${possible.length} 位人才库候选人，请确认是否同一人`,
      primaryMatch,
      totalMatches,
      collisionCount: 0,
    };
  }

  return {
    tone: 'green',
    title: '绿灯 · 未入库候选人',
    subtitle: '人才库内未见重复记录，可直接建档',
    primaryMatch: null,
    totalMatches: 0,
    collisionCount: 0,
  };
}

export function buildRadarPayload(candidate: ExtractedCandidate): RadarRequest {
  const payload: RadarRequest = {
    url: candidate.url || undefined,
    source: candidate.source || undefined,
    name: candidate.name.trim() || undefined,
    phone: candidate.phone.trim() || undefined,
    email: candidate.email.trim() || undefined,
    wechat: candidate.wechat.trim() || undefined,
    university: candidate.university.trim() || undefined,
    current_company: candidate.current_company.trim() || undefined,
    current_title: candidate.current_title.trim() || undefined,
    degree: candidate.degree.trim() || undefined,
    work_years: candidate.work_years,
    overseas_years: candidate.overseas_years,
    age: candidate.age,
    expected_salary: candidate.expected_salary.trim() || undefined,
    location: candidate.location.trim() || undefined,
    raw_text: candidate.raw_text.trim() || undefined,
  };
  return payload;
}

export interface BuildCaptureOptions {
  mode: CaptureMode;
  candidate: ExtractedCandidate;
  autoCheckin: boolean;
  onDuplicate?: DuplicatePolicy;
  mergeTargetId?: number;
  generateOutreachForDemandId?: number;
  imageDataUrl?: string;
  imageDataUrls?: string[];
  parsedDataOverride?: Record<string, unknown>;
}

export function applyAiExtractToCandidate(
  base: ExtractedCandidate,
  resp: AiExtractResponse
): ExtractedCandidate {
  const ex = resp.extracted;
  return {
    ...base,
    name: ex.name || base.name || '',
    degree: ex.degree || ex.highest_degree || base.degree || '',
    university: ex.university || base.university || '',
    school_tags: Array.isArray(ex.school_tags) ? ex.school_tags : base.school_tags || [],
    current_company: ex.current_company || base.current_company || '',
    current_title: ex.current_title || base.current_title || '',
    work_years: ex.work_years !== undefined ? ex.work_years : base.work_years,
    overseas_years: ex.overseas_years !== undefined ? ex.overseas_years : base.overseas_years,
    age: ex.age !== undefined ? ex.age : base.age,
    birth_year: ex.birth_year !== undefined ? ex.birth_year : base.birth_year ?? null,
    gender: ex.gender || base.gender || '',
    expected_salary: ex.expected_salary || ex.expected_salary_text || base.expected_salary || '',
    talent_types: Array.isArray(ex.talent_types) ? ex.talent_types : base.talent_types || [],
    location: ex.location || base.location || '',
    phone: ex.phone || base.phone || '',
    email: ex.email || base.email || '',
    wechat: ex.wechat || base.wechat || '',
    skills: Array.isArray(ex.skills) ? ex.skills : base.skills || [],
    summary: ex.summary || base.summary || '',
    work_experience: Array.isArray(ex.work_experience) ? ex.work_experience : base.work_experience || [],
    education_history: Array.isArray(ex.education_history) ? ex.education_history : base.education_history || [],
    project_experience: Array.isArray(ex.project_experience) ? ex.project_experience : base.project_experience || [],
    aiExtracted: true,
    aiProviderName: resp.providerName || '',
    aiLatencyMs: resp.latencyMs,
    isProfileDetected: true,
  };
}

export function buildCapturePayload(opts: BuildCaptureOptions): CaptureRequest {
  const { candidate, mode } = opts;

  const structuredData: Record<string, unknown> = {
    name: candidate.name.trim(),
    degree: candidate.degree.trim(),
    highest_degree: candidate.degree.trim(),
    university: candidate.university.trim(),
    school_tags: candidate.school_tags || [],
    current_company: candidate.current_company.trim(),
    current_title: candidate.current_title.trim(),
    work_years: candidate.work_years,
    overseas_years: candidate.overseas_years,
    age: candidate.age,
    birth_year: candidate.birth_year ?? null,
    gender: (candidate.gender || '').trim(),
    expected_salary: candidate.expected_salary.trim(),
    expected_salary_text: candidate.expected_salary.trim(),
    talent_types: candidate.talent_types || [],
    skills: candidate.skills || [],
    location: candidate.location.trim(),
    phone: candidate.phone.trim(),
    email: candidate.email.trim(),
    wechat: candidate.wechat.trim(),
    summary: candidate.summary.trim(),
    work_experience: (candidate.work_experience || []).filter(
      (item) => item && (item.company || item.title || item.description)
    ),
    education_history: (candidate.education_history || []).filter(
      (item) => item && (item.school || item.degree || item.major)
    ),
    project_experience: (candidate.project_experience || []).filter(
      (item) => item && (item.name || item.role || item.description)
    ),
    source_url: candidate.url,
  };

  const payload: CaptureRequest = {
    mode,
    url: candidate.url || undefined,
    source: candidate.source || undefined,
    channel: candidate.channel,
    onDuplicate: opts.onDuplicate ?? 'warn',
    autoCheckin: opts.autoCheckin,
  };

  if (opts.mergeTargetId !== undefined) {
    payload.mergeTargetId = opts.mergeTargetId;
  }

  if (opts.generateOutreachForDemandId !== undefined) {
    payload.generateOutreachForDemandId = opts.generateOutreachForDemandId;
  }

  const allScreenshots = (opts.imageDataUrls && opts.imageDataUrls.length > 0
    ? opts.imageDataUrls
    : opts.imageDataUrl
      ? [opts.imageDataUrl]
      : []
  ).slice(0, 4);

  if (mode === 'structured') {
    payload.data = opts.parsedDataOverride
      ? mergeStructuredData(opts.parsedDataOverride, structuredData)
      : structuredData;
    if (!opts.parsedDataOverride && candidate.raw_text.trim()) {
      payload.raw_text = candidate.raw_text.trim();
    }
    if (allScreenshots.length > 0) {
      payload.imageDataUrls = allScreenshots;
      payload.imageDataUrl = allScreenshots[0];
    }
  } else if (mode === 'text') {
    payload.raw_text = candidate.raw_text.trim();
    payload.data = structuredData;
  } else if (mode === 'screenshot') {
    payload.imageDataUrl = allScreenshots[0];
    payload.imageDataUrls = allScreenshots;
    payload.data = structuredData;
  }

  return payload;
}

export interface ConflictState {
  pendingMode: CaptureMode;
  pendingDemandId?: number;
  pendingImageDataUrl?: string;
  pendingParsedData?: Record<string, unknown>;
  exactMatches: DedupCandidateMatch[];
  possibleMatches: DedupCandidateMatch[];
  selectedMergeId: number | null;
}

export function createConflictState(
  response: CaptureResponse,
  mode: CaptureMode,
  demandId?: number,
  imageDataUrl?: string
): ConflictState | null {
  if (response.action !== 'duplicate_warning') return null;
  const exactMatches = normalizeDedupMatches(response.dedup?.exactMatches);
  const possibleMatches = normalizeDedupMatches(response.dedup?.possibleMatches);
  const defaultTarget = exactMatches[0]?.id ?? possibleMatches[0]?.id ?? null;

  return {
    pendingMode: mode,
    pendingDemandId: demandId,
    pendingImageDataUrl: imageDataUrl,
    pendingParsedData: response.parsedData,
    exactMatches,
    possibleMatches,
    selectedMergeId: defaultTarget,
  };
}

export function resolveKnownCandidateId(
  capturedCandidateId: number | null,
  radar: RadarResponse | null
): number | null {
  if (capturedCandidateId !== null) return capturedCandidateId;
  if (radar?.dedup?.exactMatches && radar.dedup.exactMatches.length > 0) {
    return radar.dedup.exactMatches[0].id;
  }
  return null;
}

export function parseOptionalNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

const EDITABLE_CANDIDATE_KEYS = [
  'name',
  'degree',
  'university',
  'location',
  'current_company',
  'current_title',
  'work_years',
  'overseas_years',
  'age',
  'expected_salary',
  'phone',
  'wechat',
  'email',
] as const;

export function isCandidateDirty(
  original: ExtractedCandidate | null,
  current: ExtractedCandidate | null
): boolean {
  if (!original || !current) return false;
  for (const key of EDITABLE_CANDIDATE_KEYS) {
    if (original[key] !== current[key]) {
      return true;
    }
  }
  return false;
}
