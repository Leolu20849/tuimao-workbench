import { db, syncCandidateIndex } from '../db/database.js';
import { computeEffectiveAge } from './parser.js';
import { EducationEntry, inferSchoolTagsFromProfile } from './universities.js';
import {
  mergeProjectExperience,
  mergeResearchExperience,
  mergeStringList,
  mergeWorkExperience,
  normalizeExperienceData,
  sanitizeResearchExperience,
  sanitizeStringList,
  type ProjectExperienceEntry,
  type ResearchExperienceEntry,
  type WorkExperienceEntry,
} from '../utils/experience.js';

export interface DedupCandidateInput {
  name?: string;
  phone?: string;
  email?: string;
  wechat?: string;
  university?: string;
  current_company?: string;
  age?: number | null;
  degree?: string;
  work_years?: number | null;
  exclude_id?: number;
}

export interface DuplicateMatch {
  candidate: any;
  confidence: 'high' | 'suspected';
  reasons: string[];
}

export interface DedupCheckResult {
  hasDuplicates: boolean;
  highConfidenceCount: number;
  suspectedCount: number;
  matches: DuplicateMatch[];
}

function parseJsonArray<T = any>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function hydrateCandidateRow(row: any): any {
  if (!row) return null;
  const birthYear =
    typeof row.birth_year === 'number' && Number.isFinite(row.birth_year) ? row.birth_year : null;
  const effectiveAge = computeEffectiveAge(row.age, birthYear);
  return {
    ...row,
    birth_year: birthYear,
    age: effectiveAge,
    school_tags: parseJsonArray<string>(row.school_tags),
    talent_types: parseJsonArray<string>(row.talent_types),
    skills: parseJsonArray<string>(row.skills),
    education_history: parseJsonArray<EducationEntry>(row.education_history),
    work_experience: parseJsonArray<WorkExperienceEntry>(row.work_experience),
    project_experience: parseJsonArray<ProjectExperienceEntry>(row.project_experience),
    research_experience: parseJsonArray<ResearchExperienceEntry>(row.research_experience),
    publications: parseJsonArray<string>(row.publications),
    certificates: parseJsonArray<string>(row.certificates),
    languages: parseJsonArray<string>(row.languages),
  };
}

export function normalizePhone(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  return s.replace(/[\s\-()（）]/g, '').replace(/^\+?86/, '').toLowerCase();
}

export function normalizeEmail(raw: unknown): string {
  return String(raw || '').trim().toLowerCase();
}

export function normalizeWechat(raw: unknown): string {
  return String(raw || '').replace(/\s+/g, '').toLowerCase();
}

function normalizeName(raw: unknown): string {
  const s = String(raw || '').trim();
  const stripped = s
    .replace(/[（(][^）)]{0,24}[）)]/g, '')
    .replace(/\s+/g, '')
    .toLowerCase();
  return stripped || s.replace(/\s+/g, '').toLowerCase();
}

function splitOrgTokens(raw: unknown): string[] {
  return String(raw || '')
    .split(/[\/,，、;；|\n]+/)
    .map((s) => s.replace(/\s+/g, '').toLowerCase())
    .filter((s) => s.length >= 2);
}

function hasTextOverlap(a: unknown, b: unknown): boolean {
  const tokensA = splitOrgTokens(a);
  const tokensB = splitOrgTokens(b);
  if (tokensA.length === 0 || tokensB.length === 0) return false;
  for (const ta of tokensA) {
    for (const tb of tokensB) {
      if (ta === tb) return true;
      if (ta.length >= 2 && tb.length >= 2 && (ta.includes(tb) || tb.includes(ta))) {
        return true;
      }
    }
  }
  return false;
}

const GENERIC_HONORIFIC_NAME_RE = /^[\u4e00-\u9fff]{1,2}(?:先生|女士|小姐|同学|老师|总|博士|硕士|经理|候选人)$/;

export function findDuplicateCandidates(input: DedupCandidateInput): DedupCheckResult {
  const inName = normalizeName(input.name);
  const inPhone = normalizePhone(input.phone);
  const inEmail = normalizeEmail(input.email);
  const inWechat = normalizeWechat(input.wechat);
  const inAge = typeof input.age === 'number' && Number.isFinite(input.age) ? Math.trunc(input.age) : null;
  const inDegree = String(input.degree || '').trim().toLowerCase();
  const inWorkYears =
    typeof input.work_years === 'number' && Number.isFinite(input.work_years)
      ? Math.round(input.work_years)
      : null;
  const excludeId = input.exclude_id ? Number(input.exclude_id) : null;

  if (!inName && !inPhone && !inEmail && !inWechat) {
    return { hasDuplicates: false, highConfidenceCount: 0, suspectedCount: 0, matches: [] };
  }

  const rows = (
    excludeId
      ? db.prepare('SELECT * FROM candidates WHERE deleted_at IS NULL AND id != ? ORDER BY updated_at DESC').all(excludeId)
      : db.prepare('SELECT * FROM candidates WHERE deleted_at IS NULL ORDER BY updated_at DESC').all()
  ) as any[];

  const matches: DuplicateMatch[] = [];

  for (const row of rows) {
    const highReasons: string[] = [];
    const suspectedReasons: string[] = [];

    if (inPhone && normalizePhone(row.phone) === inPhone) {
      highReasons.push(`手机号精确匹配 (${row.phone})`);
    }
    if (inEmail && normalizeEmail(row.email) === inEmail) {
      highReasons.push(`邮箱精确匹配 (${row.email})`);
    }
    if (inWechat && normalizeWechat(row.wechat) === inWechat) {
      highReasons.push(`微信号精确匹配 (${row.wechat})`);
    }

    if (inName && normalizeName(row.name) === inName) {
      const uniOverlap = hasTextOverlap(input.university, row.university);
      const compOverlap = hasTextOverlap(input.current_company, row.current_company);
      if (uniOverlap) {
        suspectedReasons.push(`姓名相同且毕业院校重合 (${row.university})`);
      }
      if (compOverlap) {
        suspectedReasons.push(`姓名相同且现任职单位重合 (${row.current_company})`);
      }
      // Fallback for header-only Canvas OCR where university/company may not be in the top strip yet
      if (
        !uniOverlap &&
        !compOverlap &&
        !GENERIC_HONORIFIC_NAME_RE.test(inName) &&
        inName.length >= 2 &&
        inAge !== null &&
        inDegree &&
        inWorkYears !== null
      ) {
        const rowAge = computeEffectiveAge(row.age, row.birth_year);
        const rowDegree = String(row.highest_degree || '').trim().toLowerCase();
        const rowWorkYears =
          typeof row.work_years === 'number' && Number.isFinite(row.work_years)
            ? Math.round(row.work_years)
            : null;
        if (
          rowAge !== null &&
          Math.abs(rowAge - inAge) <= 1 &&
          rowDegree &&
          rowDegree === inDegree &&
          rowWorkYears !== null &&
          Math.abs(rowWorkYears - inWorkYears) <= 1
        ) {
          suspectedReasons.push(`姓名、年龄(${rowAge})、学历(${row.highest_degree})及年限(${row.work_years}年)一致`);
        }
      }
    }

    if (highReasons.length > 0) {
      matches.push({
        candidate: hydrateCandidateRow(row),
        confidence: 'high',
        reasons: [...highReasons, ...suspectedReasons],
      });
    } else if (suspectedReasons.length > 0) {
      matches.push({
        candidate: hydrateCandidateRow(row),
        confidence: 'suspected',
        reasons: suspectedReasons,
      });
    }
  }

  matches.sort((a, b) => {
    if (a.confidence !== b.confidence) return a.confidence === 'high' ? -1 : 1;
    return b.reasons.length - a.reasons.length;
  });

  return {
    hasDuplicates: matches.length > 0,
    highConfidenceCount: matches.filter((m) => m.confidence === 'high').length,
    suspectedCount: matches.filter((m) => m.confidence === 'suspected').length,
    matches,
  };
}

function mergeStringArray(existing: string[], incoming: string[] | undefined): string[] {
  const set = new Set<string>(existing.filter(Boolean));
  for (const item of incoming || []) {
    const clean = String(item || '').trim();
    if (clean) set.add(clean);
  }
  return Array.from(set);
}

function mergeEducationHistory(existing: EducationEntry[], incoming: EducationEntry[] | undefined): EducationEntry[] {
  const result = [...existing];
  const keyOf = (e: EducationEntry) =>
    `${(e.degree || '').trim().toLowerCase()}|${(e.school || '').trim().toLowerCase()}`;
  const seen = new Set(result.map(keyOf));
  for (const item of incoming || []) {
    if (!item || (!item.school && !item.degree)) continue;
    const k = keyOf(item);
    if (!seen.has(k)) {
      seen.add(k);
      result.push(item);
    }
  }
  return result;
}

function pickMergedText(existingVal: string, incomingVal: unknown, preferIncoming = true): string {
  const inc = String(incomingVal ?? '').trim();
  const ext = String(existingVal ?? '').trim();
  if (!inc) return ext; // Never wipe existing non-empty value with blank
  if (!ext) return inc;
  return preferIncoming ? inc : ext;
}

function pickMergedNumber(existingVal: number | null, incomingVal: unknown, preferIncoming = true): number | null {
  const hasInc = typeof incomingVal === 'number' && Number.isFinite(incomingVal);
  const hasExt = typeof existingVal === 'number' && Number.isFinite(existingVal);
  if (!hasInc) return hasExt ? existingVal : null;
  if (!hasExt) return incomingVal as number;
  return preferIncoming ? (incomingVal as number) : existingVal;
}

export function mergeCandidateRecord(
  existingId: number,
  incoming: Record<string, any>,
  options?: { sourceLabel?: string; overwriteFields?: boolean }
): any {
  const existing = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(existingId) as any;
  if (!existing) throw new Error('待合并的原候选人不存在');

  const overwrite = Boolean(options?.overwriteFields);
  const existingSkills = parseJsonArray<string>(existing.skills);
  const existingTypes = parseJsonArray<string>(existing.talent_types);
  const existingTags = parseJsonArray<string>(existing.school_tags);
  const existingExp = normalizeExperienceData({
    educationHistory: parseJsonArray(existing.education_history),
    workExperience: parseJsonArray(existing.work_experience),
    projectExperience: parseJsonArray(existing.project_experience),
  });
  const incomingExp = normalizeExperienceData({
    educationHistory: incoming.education_history,
    workExperience: incoming.work_experience,
    projectExperience: incoming.project_experience,
  });

  const mergedUniversity = pickMergedText(existing.university, incoming.university, overwrite || !existing.university);
  const mergedEdu = mergeEducationHistory(existingExp.education_history, incomingExp.education_history);
  const mergedWork = mergeWorkExperience(existingExp.work_experience, incomingExp.work_experience);
  const mergedProject = mergeProjectExperience(existingExp.project_experience, incomingExp.project_experience);
  const mergedResearch = mergeResearchExperience(
    sanitizeResearchExperience(parseJsonArray(existing.research_experience)),
    sanitizeResearchExperience(incoming.research_experience)
  );
  const mergedPublications = mergeStringList(
    parseJsonArray<string>(existing.publications),
    sanitizeStringList(incoming.publications, 40, 320)
  );
  const mergedCertificates = mergeStringList(
    parseJsonArray<string>(existing.certificates),
    sanitizeStringList(incoming.certificates, 30, 160)
  );
  const mergedLanguages = mergeStringList(
    parseJsonArray<string>(existing.languages),
    sanitizeStringList(incoming.languages, 20, 120)
  );
  const mergedTags = inferSchoolTagsFromProfile(
    mergedUniversity,
    mergedEdu,
    mergeStringArray(existingTags, Array.isArray(incoming.school_tags) ? incoming.school_tags : [])
  );
  const mergedSkills = mergeStringArray(existingSkills, Array.isArray(incoming.skills) ? incoming.skills : []);
  const mergedTypes = mergeStringArray(existingTypes, Array.isArray(incoming.talent_types) ? incoming.talent_types : []);

  const mergedBirthYear = pickMergedNumber(existing.birth_year, incoming.birth_year, overwrite || existing.birth_year == null);
  const rawMergedAge = pickMergedNumber(existing.age, incoming.age, true);
  const mergedAge = computeEffectiveAge(rawMergedAge, mergedBirthYear);

  // Combine notes if both exist and differ
  const existingNote = String(existing.notes || '').trim();
  const incomingNote = String(incoming.notes || '').trim();
  const mergedNotes =
    !incomingNote
      ? existingNote
      : !existingNote || overwrite
        ? incomingNote
        : existingNote.includes(incomingNote)
          ? existingNote
          : `${existingNote}\n${incomingNote}`;

  // Fresh job/salary/resume fields prefer incoming non-empty values; never wipe existing with empty
  const mergedHighestDegree = pickMergedText(existing.highest_degree, incoming.highest_degree, overwrite || !existing.highest_degree);
  const mergedWorkYears = pickMergedNumber(existing.work_years, incoming.work_years, true);
  const mergedOverseasYears = pickMergedNumber(existing.overseas_years, incoming.overseas_years, true);
  const mergedGender = pickMergedText(existing.gender, incoming.gender, overwrite || !existing.gender);
  const mergedSalaryMin = pickMergedNumber(existing.expected_salary_min, incoming.expected_salary_min, true);
  const mergedSalaryMax = pickMergedNumber(existing.expected_salary_max, incoming.expected_salary_max, true);
  const mergedSalaryText = pickMergedText(existing.expected_salary_text, incoming.expected_salary_text, true);
  const mergedCompany = pickMergedText(existing.current_company, incoming.current_company, true);
  const mergedTitle = pickMergedText(existing.current_title, incoming.current_title, true);
  const mergedLocation = pickMergedText(existing.location, incoming.location, true);
  const mergedPhone = pickMergedText(existing.phone, incoming.phone, overwrite || !existing.phone);
  const mergedEmail = pickMergedText(existing.email, incoming.email, overwrite || !existing.email);
  const mergedWechat = pickMergedText(existing.wechat, incoming.wechat, overwrite || !existing.wechat);
  const mergedSummary = pickMergedText(existing.summary, incoming.summary, true);
  const mergedRawResume = pickMergedText(existing.raw_resume_text, incoming.raw_resume_text, true);
  const mergedFileName = pickMergedText(existing.resume_file_name, incoming.resume_file_name, true);
  const mergedStoredPath = pickMergedText(existing.resume_stored_path, incoming.resume_stored_path, true);

  db.prepare(`
    UPDATE candidates SET
      highest_degree = ?, university = ?, school_tags = ?,
      work_years = ?, overseas_years = ?, gender = ?, age = ?, birth_year = ?,
      education_history = ?, work_experience = ?, project_experience = ?,
      research_experience = ?, publications = ?, certificates = ?, languages = ?,
      expected_salary_min = ?, expected_salary_max = ?, expected_salary_text = ?,
      talent_types = ?, current_company = ?, current_title = ?, location = ?,
      phone = ?, email = ?, wechat = ?, skills = ?, summary = ?,
      raw_resume_text = ?, resume_file_name = ?, resume_stored_path = ?, notes = ?,
      updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(
    mergedHighestDegree,
    mergedUniversity,
    JSON.stringify(mergedTags),
    mergedWorkYears,
    mergedOverseasYears,
    mergedGender,
    mergedAge,
    mergedBirthYear,
    JSON.stringify(mergedEdu),
    JSON.stringify(mergedWork),
    JSON.stringify(mergedProject),
    JSON.stringify(mergedResearch),
    JSON.stringify(mergedPublications),
    JSON.stringify(mergedCertificates),
    JSON.stringify(mergedLanguages),
    mergedSalaryMin,
    mergedSalaryMax,
    mergedSalaryText,
    JSON.stringify(mergedTypes),
    mergedCompany,
    mergedTitle,
    mergedLocation,
    mergedPhone,
    mergedEmail,
    mergedWechat,
    JSON.stringify(mergedSkills),
    mergedSummary,
    mergedRawResume,
    mergedFileName,
    mergedStoredPath,
    mergedNotes,
    existingId
  );

  const label = options?.sourceLabel || '新简历/档案';
  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
    VALUES (?, '系统', '跟进记录', ?, ?, ?)
  `).run(
    existingId,
    `合并更新简历（来源：${label}），已保留原候选人档案、历史跟进与推荐记录`,
    existing.status,
    existing.status
  );

  syncCandidateIndex(existingId);

  const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(existingId);
  return hydrateCandidateRow(updated);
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

export function checkRecommendationConflict(
  candidateId: number,
  demandId: number,
  lookbackDays = 180
): { hasConflict: boolean; conflicts: ConflictItem[] } {
  const demand = db.prepare('SELECT * FROM demands WHERE id = ?').get(demandId) as any;
  if (!demand) return { hasConflict: false, conflicts: [] };

  // Fetch all recommendations for this candidate across all demands (including historical/soft-deleted demands for collision safety)
  const history = db
    .prepare(`
      SELECT
        r.id as recommendation_id,
        r.demand_id,
        r.stage,
        r.updated_at,
        r.created_at,
        d.company_name,
        d.group_name,
        CAST((julianday('now', 'localtime') - julianday(COALESCE(r.updated_at, r.created_at))) AS INTEGER) as days_ago
      FROM recommendations r
      JOIN demands d ON d.id = r.demand_id
      WHERE r.candidate_id = ?
      ORDER BY r.updated_at DESC
    `)
    .all(candidateId) as any[];

  const targetCompany = String(demand.company_name || '').trim().toLowerCase();
  const targetGroup = String(demand.group_name || '').trim().toLowerCase();
  const conflicts: ConflictItem[] = [];

  for (const row of history) {
    const isRejected = row.stage === '已淘汰';
    const daysAgo = typeof row.days_ago === 'number' && Number.isFinite(row.days_ago) ? row.days_ago : 0;

    if (row.demand_id === demandId) {
      conflicts.push({
        type: 'exact_demand',
        recommendation_id: row.recommendation_id,
        demand_id: row.demand_id,
        company_name: row.company_name,
        group_name: row.group_name || '',
        stage: row.stage,
        updated_at: row.updated_at,
        is_rejected: isRejected,
        message: `该候选人已关联当前需求「${row.company_name}」，当前阶段：${row.stage}（更新于 ${row.updated_at}）`,
      });
      continue;
    }

    if (daysAgo > lookbackDays && !isRejected) continue;

    const rowCompany = String(row.company_name || '').trim().toLowerCase();
    const rowGroup = String(row.group_name || '').trim().toLowerCase();

    if (targetCompany && rowCompany === targetCompany) {
      conflicts.push({
        type: 'same_company',
        recommendation_id: row.recommendation_id,
        demand_id: row.demand_id,
        company_name: row.company_name,
        group_name: row.group_name || '',
        stage: row.stage,
        updated_at: row.updated_at,
        is_rejected: isRejected,
        message: isRejected
          ? `候选人曾在同公司「${row.company_name}」被淘汰（${row.updated_at}），再次推荐存在重复推荐冲突或淘汰风险`
          : `候选人近 ${lookbackDays} 天内已推荐至同公司「${row.company_name}」（阶段：${row.stage}，${row.updated_at}）`,
      });
      continue;
    }

    if (targetGroup && rowGroup && rowGroup === targetGroup) {
      conflicts.push({
        type: 'same_group',
        recommendation_id: row.recommendation_id,
        demand_id: row.demand_id,
        company_name: row.company_name,
        group_name: row.group_name || '',
        stage: row.stage,
        updated_at: row.updated_at,
        is_rejected: isRejected,
        message: isRejected
          ? `候选人曾在同集团「${row.group_name}」旗下「${row.company_name}」被淘汰（${row.updated_at}），请确认集团内是否共享淘汰库`
          : `候选人近 ${lookbackDays} 天内曾推荐至同集团「${row.group_name}」旗下「${row.company_name}」（阶段：${row.stage}，${row.updated_at}）`,
      });
    }
  }

  return { hasConflict: conflicts.length > 0, conflicts };
}
