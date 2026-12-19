import type { PipelineItem } from '../../types';

export interface ActiveStageMeta {
  stage: string;
  label: string;
  dot: string;
  pillActive: string;
  headerBg: string;
  dropRing: string;
  nextStage: string | null;
}

export const ACTIVE_COLUMNS: readonly ActiveStageMeta[] = [
  {
    stage: '待推荐',
    label: '待推荐',
    dot: 'bg-slate-400',
    pillActive: 'bg-slate-900 text-white border-slate-900',
    headerBg: 'bg-slate-100/95 border-slate-200/80',
    dropRing: 'ring-2 ring-blue-500 bg-blue-50/70 border-blue-400',
    nextStage: '已推荐',
  },
  {
    stage: '已推荐',
    label: '已推荐',
    dot: 'bg-violet-500',
    pillActive: 'bg-violet-600 text-white border-violet-600',
    headerBg: 'bg-violet-50/90 border-violet-200/70',
    dropRing: 'ring-2 ring-blue-500 bg-blue-50/70 border-blue-400',
    nextStage: '面试中',
  },
  {
    stage: '面试中',
    label: '面试中',
    dot: 'bg-amber-500',
    pillActive: 'bg-amber-600 text-white border-amber-600',
    headerBg: 'bg-amber-50/90 border-amber-200/70',
    dropRing: 'ring-2 ring-blue-500 bg-blue-50/70 border-blue-400',
    nextStage: '谈薪中',
  },
  {
    stage: '谈薪中',
    label: '谈薪中',
    dot: 'bg-orange-500',
    pillActive: 'bg-orange-600 text-white border-orange-600',
    headerBg: 'bg-orange-50/90 border-orange-200/70',
    dropRing: 'ring-2 ring-blue-500 bg-blue-50/70 border-blue-400',
    nextStage: 'Offer',
  },
  {
    stage: 'Offer',
    label: 'Offer',
    dot: 'bg-teal-500',
    pillActive: 'bg-teal-600 text-white border-teal-600',
    headerBg: 'bg-teal-50/90 border-teal-200/70',
    dropRing: 'ring-2 ring-blue-500 bg-blue-50/70 border-blue-400',
    nextStage: '已入职',
  },
  {
    stage: '已入职',
    label: '已入职',
    dot: 'bg-emerald-500',
    pillActive: 'bg-emerald-600 text-white border-emerald-600',
    headerBg: 'bg-emerald-50/90 border-emerald-200/70',
    dropRing: 'ring-2 ring-blue-500 bg-blue-50/70 border-blue-400',
    nextStage: null,
  },
] as const;

export const STAGE_META_MAP: Record<string, ActiveStageMeta> = Object.fromEntries(
  ACTIVE_COLUMNS.map((c) => [c.stage, c])
);

export type PipelineViewMode = 'board' | 'list';
export type PipelineDensity = 'compact' | 'standard';
export type PipelineSortKey = 'stagnant_first' | 'priority_first' | 'latest_updated' | 'interview_soon';

export interface PipelinePrefs {
  viewMode: PipelineViewMode;
  density: PipelineDensity;
  groupByDemand: boolean;
  collapseEmpty: boolean;
  sortBy: PipelineSortKey;
}

const PREFS_STORAGE_KEY = 'tuimao:pipeline:prefs:v1';

export const DEFAULT_PIPELINE_PREFS: PipelinePrefs = {
  viewMode: 'board',
  density: 'compact',
  groupByDemand: false,
  collapseEmpty: true,
  sortBy: 'stagnant_first',
};

export function loadPipelinePrefs(): PipelinePrefs {
  try {
    const raw = window.localStorage.getItem(PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PIPELINE_PREFS };
    const parsed = JSON.parse(raw);
    return {
      viewMode: parsed.viewMode === 'list' ? 'list' : 'board',
      density: parsed.density === 'standard' ? 'standard' : 'compact',
      groupByDemand: Boolean(parsed.groupByDemand),
      collapseEmpty: typeof parsed.collapseEmpty === 'boolean' ? parsed.collapseEmpty : true,
      sortBy:
        parsed.sortBy === 'priority_first' ||
        parsed.sortBy === 'latest_updated' ||
        parsed.sortBy === 'interview_soon'
          ? parsed.sortBy
          : 'stagnant_first',
    };
  } catch {
    return { ...DEFAULT_PIPELINE_PREFS };
  }
}

export function savePipelinePrefs(prefs: PipelinePrefs): void {
  try {
    window.localStorage.setItem(PREFS_STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors
  }
}

export interface StagnantInfo {
  level: 'critical' | 'warn' | null;
  overdueDays: number;
  threshold: number | null;
}

export function getStagnantInfo(item: PipelineItem): StagnantInfo {
  if (item.stage === '已入职' || item.stage === '已淘汰' || item.stage === '待推荐') {
    return { level: null, overdueDays: 0, threshold: null };
  }
  const days = Math.max(0, Number(item.days_in_stage || 0));
  if (item.stage === '已推荐') {
    if (days >= 5) return { level: 'critical', overdueDays: days - 3, threshold: 3 };
    if (days >= 3) return { level: 'warn', overdueDays: days - 2, threshold: 3 };
    return { level: null, overdueDays: 0, threshold: 3 };
  }
  if (item.stage === '面试中' || item.stage === '谈薪中' || item.stage === 'Offer') {
    if (days >= 7) return { level: 'critical', overdueDays: days - 4, threshold: 4 };
    if (days >= 4) return { level: 'warn', overdueDays: days - 3, threshold: 4 };
    return { level: null, overdueDays: 0, threshold: 4 };
  }
  return { level: null, overdueDays: 0, threshold: null };
}

export function isStagnantCard(item: PipelineItem): 'critical' | 'warn' | null {
  return getStagnantInfo(item).level;
}

const PRIORITY_RANK: Record<string, number> = {
  重点关注: 0,
  佛系推进: 1,
  基本无反馈: 2,
  已停止: 3,
};

function priorityRank(p?: string): number {
  return p && p in PRIORITY_RANK ? PRIORITY_RANK[p] : 9;
}

export function parseInterviewTimestamp(raw?: string | null): number | null {
  if (!raw || !raw.trim()) return null;
  const s = raw.trim();
  const m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2}))?/);
  if (!m) return null;
  const dt = new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    m[4] ? Number(m[4]) : 9,
    m[5] ? Number(m[5]) : 0
  );
  const ts = dt.getTime();
  return Number.isFinite(ts) ? ts : null;
}

export function sortPipelineItems(items: PipelineItem[], sortBy: PipelineSortKey): PipelineItem[] {
  const copy = [...items];
  copy.sort((a, b) => {
    const stagA = getStagnantInfo(a);
    const stagB = getStagnantInfo(b);
    const sevA = stagA.level === 'critical' ? 2 : stagA.level === 'warn' ? 1 : 0;
    const sevB = stagB.level === 'critical' ? 2 : stagB.level === 'warn' ? 1 : 0;
    const pA = priorityRank(a.demand_priority);
    const pB = priorityRank(b.demand_priority);

    if (sortBy === 'stagnant_first') {
      if (sevB !== sevA) return sevB - sevA;
      if (stagB.overdueDays !== stagA.overdueDays) return stagB.overdueDays - stagA.overdueDays;
      if (pA !== pB) return pA - pB;
      if (b.days_in_stage !== a.days_in_stage) return b.days_in_stage - a.days_in_stage;
      return (b.updated_at || '').localeCompare(a.updated_at || '') || b.id - a.id;
    }

    if (sortBy === 'priority_first') {
      if (pA !== pB) return pA - pB;
      if (sevB !== sevA) return sevB - sevA;
      if (b.days_in_stage !== a.days_in_stage) return b.days_in_stage - a.days_in_stage;
      return (b.updated_at || '').localeCompare(a.updated_at || '') || b.id - a.id;
    }

    if (sortBy === 'latest_updated') {
      const timeA = a.updated_at || a.stage_changed_at || a.created_at || '';
      const timeB = b.updated_at || b.stage_changed_at || b.created_at || '';
      const cmp = timeB.localeCompare(timeA);
      return cmp !== 0 ? cmp : b.id - a.id;
    }

    if (sortBy === 'interview_soon') {
      const tsA = parseInterviewTimestamp(a.interview_at);
      const tsB = parseInterviewTimestamp(b.interview_at);
      if (tsA !== null && tsB !== null) {
        if (tsA !== tsB) return tsA - tsB;
      } else if (tsA !== null) {
        return -1;
      } else if (tsB !== null) {
        return 1;
      }
      if (sevB !== sevA) return sevB - sevA;
      if (pA !== pB) return pA - pB;
      return b.days_in_stage - a.days_in_stage || b.id - a.id;
    }

    return 0;
  });
  return copy;
}

const TOP_TAG_PRIORITY = ['QS50', 'C9', 'QS100', '985', 'QS200', '211', '海外高校', '双一流'];

export function getPrimarySchoolTag(tags?: string[]): string | null {
  if (!tags || tags.length === 0) return null;
  for (const preferred of TOP_TAG_PRIORITY) {
    if (tags.includes(preferred)) return preferred;
  }
  return tags[0] || null;
}

export function formatCoreTag(degree?: string, schoolTags?: string[]): string | null {
  const deg = (degree || '').trim();
  const topTag = getPrimarySchoolTag(schoolTags);
  const shortDeg = deg === '博士后' ? '博后' : deg && deg !== '其他' ? deg : '';
  if (shortDeg && topTag) return `${shortDeg}·${topTag}`;
  if (shortDeg) return shortDeg;
  if (topTag) return topTag;
  return null;
}

export function formatInterviewShort(raw?: string | null): string {
  if (!raw || !raw.trim()) return '';
  const s = raw.trim();
  const m = s.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}:\d{2}))?/);
  if (m) {
    const mm = m[2].padStart(2, '0');
    const dd = m[3].padStart(2, '0');
    return m[4] ? `${mm}/${dd} ${m[4]}` : `${mm}/${dd}`;
  }
  return s.length > 14 ? `${s.slice(0, 14)}…` : s;
}

export function toDatetimeLocalValue(raw?: string | null): { value: string; legacyNote: string } {
  if (!raw || !raw.trim()) return { value: '', legacyNote: '' };
  const s = raw.trim();
  const m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2}))?(.*)$/);
  if (!m) return { value: '', legacyNote: s };
  const yyyy = m[1];
  const mm = m[2].padStart(2, '0');
  const dd = m[3].padStart(2, '0');
  const hh = (m[4] || '10').padStart(2, '0');
  const min = (m[5] || '00').padStart(2, '0');
  const trailing = (m[6] || '').replace(/^:\d{2}/, '').trim();
  return {
    value: `${yyyy}-${mm}-${dd}T${hh}:${min}`,
    legacyNote: trailing,
  };
}

export function fromDatetimeLocalValue(val: string, legacyNote = ''): string {
  const clean = val.trim();
  if (!clean) return legacyNote.trim();
  const formatted = clean.replace('T', ' ');
  return legacyNote.trim() ? `${formatted} ${legacyNote.trim()}` : formatted;
}

export function computeInFlightCount(counts: Record<string, number>): number {
  return (
    (counts['待推荐'] || 0) +
    (counts['已推荐'] || 0) +
    (counts['面试中'] || 0) +
    (counts['谈薪中'] || 0) +
    (counts['Offer'] || 0)
  );
}

export function getNextStage(stage: string): string | null {
  return STAGE_META_MAP[stage]?.nextStage ?? null;
}

export function formatDemandLabel(item: Pick<PipelineItem, 'demand_group_name' | 'demand_company_name' | 'demand_directions'>): string {
  const company = item.demand_company_name || '';
  const dir = item.demand_directions ? ` · ${item.demand_directions}` : '';
  return `${company}${dir}`;
}
