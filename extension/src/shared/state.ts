import type {
  CaptureMode,
  CaptureRequest,
  CaptureResponse,
  DedupCandidateMatch,
  DuplicatePolicy,
  ExtractedCandidate,
  RadarRequest,
  RadarResponse,
} from './types.ts';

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
}

export function buildCapturePayload(opts: BuildCaptureOptions): CaptureRequest {
  const { candidate, mode } = opts;

  const structuredData: Record<string, unknown> = {
    name: candidate.name.trim(),
    degree: candidate.degree.trim(),
    highest_degree: candidate.degree.trim(),
    university: candidate.university.trim(),
    current_company: candidate.current_company.trim(),
    current_title: candidate.current_title.trim(),
    work_years: candidate.work_years,
    overseas_years: candidate.overseas_years,
    age: candidate.age,
    expected_salary: candidate.expected_salary.trim(),
    expected_salary_text: candidate.expected_salary.trim(),
    location: candidate.location.trim(),
    phone: candidate.phone.trim(),
    email: candidate.email.trim(),
    wechat: candidate.wechat.trim(),
    summary: candidate.summary.trim(),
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

  if (mode === 'structured') {
    payload.data = structuredData;
    if (candidate.raw_text.trim()) {
      payload.raw_text = candidate.raw_text.trim();
    }
  } else if (mode === 'text') {
    payload.raw_text = candidate.raw_text.trim();
    payload.data = structuredData;
  } else if (mode === 'screenshot') {
    payload.imageDataUrl = opts.imageDataUrl;
    payload.data = structuredData;
  }

  return payload;
}

export interface ConflictState {
  pendingMode: CaptureMode;
  pendingDemandId?: number;
  pendingImageDataUrl?: string;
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
  const exactMatches = response.dedup?.exactMatches ?? [];
  const possibleMatches = response.dedup?.possibleMatches ?? [];
  const defaultTarget = exactMatches[0]?.id ?? possibleMatches[0]?.id ?? null;

  return {
    pendingMode: mode,
    pendingDemandId: demandId,
    pendingImageDataUrl: imageDataUrl,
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
