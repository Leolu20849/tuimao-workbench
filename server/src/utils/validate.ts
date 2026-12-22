import path from 'node:path';
import type { RequestHandler, Response } from 'express';

export const VALID_RECOMMENDATION_STAGES = [
  '待推荐',
  '已推荐',
  '面试中',
  '谈薪中',
  'Offer',
  '已入职',
  '已淘汰',
] as const;

export const VALID_CANDIDATE_STATUSES = [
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

export const VALID_DEMAND_PRIORITIES = [
  '重点关注',
  '佛系推进',
  '基本无反馈',
  '已停止',
] as const;

export const VALID_DEMAND_CATEGORIES = ['non_special', 'special'] as const;

export const VALID_DEMAND_TALENT_TYPES = [
  'BSH',
  'CC青年',
  'CC创新',
  '应届博士',
  '卓越工程师',
  'CC',
] as const;

export const VALID_TASK_TYPES = [
  'follow_up',
  'client_nudge',
  'interview_prep',
  'stale_demand',
  'guarantee_check',
  'custom',
] as const;

export const VALID_TASK_PRIORITIES = ['high', 'normal', 'low'] as const;

export const VALID_TASK_STATUSES = ['pending', 'done', 'snoozed', 'dismissed'] as const;

export const VALID_DASHBOARD_PERIODS = ['all', '7d', '30d', '90d'] as const;

export const RECOMMENDATION_STAGE_SET = new Set<string>(VALID_RECOMMENDATION_STAGES);
export const CANDIDATE_STATUS_SET = new Set<string>(VALID_CANDIDATE_STATUSES);
export const DEMAND_PRIORITY_SET = new Set<string>(VALID_DEMAND_PRIORITIES);
export const DEMAND_CATEGORY_SET = new Set<string>(VALID_DEMAND_CATEGORIES);
export const DEMAND_TALENT_TYPE_SET = new Set<string>(VALID_DEMAND_TALENT_TYPES);
export const TASK_TYPE_SET = new Set<string>(VALID_TASK_TYPES);
export const TASK_PRIORITY_SET = new Set<string>(VALID_TASK_PRIORITIES);
export const TASK_STATUS_SET = new Set<string>(VALID_TASK_STATUSES);
export const DASHBOARD_PERIOD_SET = new Set<string>(VALID_DASHBOARD_PERIODS);

export class ValidationError extends Error {
  statusCode: number;

  constructor(message: string, statusCode = 400) {
    super(message);
    this.name = 'ValidationError';
    this.statusCode = statusCode;
  }
}

const POSITIVE_INT_RE = /^[1-9]\d*$/;

export function parsePositiveIntId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    if (Number.isInteger(raw) && raw > 0 && raw <= Number.MAX_SAFE_INTEGER) {
      return raw;
    }
    return null;
  }
  const s = String(raw ?? '').trim();
  if (!POSITIVE_INT_RE.test(s)) return null;
  const n = Number(s);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  return n;
}

export function parseIdOr400(res: Response, raw: unknown, errorMessage = '无效的 ID'): number | null {
  const id = parsePositiveIntId(raw);
  if (id === null) {
    res.status(400).json({ error: errorMessage });
    return null;
  }
  return id;
}

export function requirePositiveIdParam(...paramNames: string[]): RequestHandler {
  const names = paramNames.length > 0 ? paramNames : ['id'];
  return (req, res, next) => {
    for (const name of names) {
      const val = req.params[name];
      if (parsePositiveIntId(val) === null) {
        return res.status(400).json({ error: '无效的 ID' });
      }
    }
    next();
  };
}

export function validateEnumValue(
  raw: unknown,
  allowed: Set<string>,
  label: string
): { valid: true; value: string } | { valid: false; error: string } {
  const value = String(raw ?? '').trim();
  if (!allowed.has(value)) {
    return {
      valid: false,
      error: `无效的${label}：${value || '(空)'}，仅支持：${Array.from(allowed).join(' / ')}`,
    };
  }
  return { valid: true, value };
}

export function validateOptionalNumberRange(
  raw: unknown,
  opts: { min?: number; max?: number; label: string; integer?: boolean }
): { valid: true; value: number | null | undefined } | { valid: false; error: string } {
  if (raw === undefined) return { valid: true, value: undefined };
  if (raw === null || raw === '') return { valid: true, value: null };
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    return { valid: false, error: `${opts.label}必须为有效数字` };
  }
  const normalized = opts.integer ? Math.trunc(n) : n;
  if (opts.integer && normalized !== n) {
    return { valid: false, error: `${opts.label}必须为整数` };
  }
  if (opts.min !== undefined && normalized < opts.min) {
    return { valid: false, error: `${opts.label}不能小于 ${opts.min}` };
  }
  if (opts.max !== undefined && normalized > opts.max) {
    return { valid: false, error: `${opts.label}不能超过 ${opts.max}` };
  }
  return { valid: true, value: normalized };
}

export function validateCandidateNumericFields(body: Record<string, any>): string | null {
  const checks = [
    validateOptionalNumberRange(body.age, { min: 18, max: 80, label: '年龄', integer: true }),
    validateOptionalNumberRange(body.work_years, { min: 0, max: 60, label: '工作年限' }),
    validateOptionalNumberRange(body.overseas_years, { min: 0, max: 60, label: '海外年限' }),
    validateOptionalNumberRange(body.expected_salary_min, { min: 0, label: '期望最低薪酬' }),
    validateOptionalNumberRange(body.expected_salary_max, { min: 0, label: '期望最高薪酬' }),
  ];
  for (const c of checks) {
    if (!c.valid) return c.error;
  }
  return null;
}

export function validateDemandNumericFields(body: Record<string, any>): string | null {
  const checks = [
    validateOptionalNumberRange(body.max_age, { min: 18, max: 80, label: '年龄上限', integer: true }),
    validateOptionalNumberRange(body.min_age, { min: 18, max: 80, label: '年龄下限', integer: true }),
    validateOptionalNumberRange(body.headcount, { min: 1, max: 100000, label: '需求人数', integer: true }),
    validateOptionalNumberRange(body.min_work_years, { min: 0, max: 60, label: '最低工作年限' }),
    validateOptionalNumberRange(body.min_overseas_years, { min: 0, max: 60, label: '最低海外年限' }),
    validateOptionalNumberRange(body.salary_min, { min: 0, label: '薪酬下限' }),
    validateOptionalNumberRange(body.salary_max, { min: 0, label: '薪酬上限' }),
  ];
  for (const c of checks) {
    if (!c.valid) return c.error;
  }
  const minAge = toNullableNumber(body.min_age);
  const maxAge = toNullableNumber(body.max_age);
  if (minAge !== null && maxAge !== null && minAge > maxAge) {
    return '年龄下限不能大于年龄上限';
  }
  return null;
}

export function toText(value: unknown): string {
  if (value === undefined || value === null) return '';
  return typeof value === 'string' ? value : String(value);
}

export function toNullableNumber(value: unknown): number | null {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' && value.trim() === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') return null;
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

export function toFlag(value: unknown): number {
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    return s === '' || s === '0' || s === 'false' || s === 'off' || s === '否' ? 0 : 1;
  }
  return value ? 1 : 0;
}

export function parseBooleanInput(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  if (typeof value === 'string') {
    const s = value.trim().toLowerCase();
    if (['true', '1', 'yes', 'on'].includes(s)) return true;
    if (['false', '0', 'no', 'off', ''].includes(s)) return false;
  }
  return null;
}

export function isValidHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Safely resolves a relative path inside baseDir and defends against directory traversal,
 * null bytes, and sibling-directory prefix collisions (e.g. /uploads vs /uploads-evil).
 */
export function resolveSafePath(baseDir: string, relativePath: string): string | null {
  const rel = String(relativePath || '').trim();
  if (!rel || rel.includes('\0')) return null;

  const baseResolved = path.resolve(baseDir);
  const cleaned = rel.replace(/^[/\\]+/, '');
  const targetResolved = path.resolve(baseResolved, cleaned);

  if (targetResolved === baseResolved) return null;
  if (!targetResolved.startsWith(baseResolved + path.sep)) return null;
  return targetResolved;
}

/**
 * Masks an API key for safe display to frontend clients (e.g. "sk-****abcd").
 */
export function maskApiKey(key: string): string {
  const trimmed = String(key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '****';
  return `${trimmed.slice(0, 3)}****${trimmed.slice(-4)}`;
}

/**
 * Returns true if the string looks like an already-masked API key that must not overwrite the stored secret.
 */
export function isMaskedApiKey(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const s = value.trim();
  return s.includes('****') || s.includes('••••');
}

/**
 * Safely decodes Multer/Busboy filenames ONLY when they exhibit Latin1-decoded UTF-8 Mojibake.
 * Preserves native UTF-8 filenames (such as Chinese filenames from modern clients) without corruption.
 */
export function decodeOriginalName(raw: string): string {
  const input = String(raw || '');
  if (!input) return input;

  // Already contains CJK / full-width characters -> genuine UTF-8, never re-decode!
  if (/[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef]/.test(input)) {
    return input;
  }

  // Only attempt Latin1->UTF8 recovery if string contains bytes in 0x80..0xFF and no >0xFF code points
  if (/[\u0080-\u00ff]/.test(input) && !/[\u0100-\uffff]/.test(input)) {
    try {
      const decoded = Buffer.from(input, 'latin1').toString('utf8');
      if (
        !decoded.includes('\ufffd') &&
        Buffer.from(decoded, 'utf8').toString('latin1') === input &&
        /[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef\u0100-\u024f]/.test(decoded)
      ) {
        return decoded;
      }
    } catch {
      return input;
    }
  }

  return input;
}
