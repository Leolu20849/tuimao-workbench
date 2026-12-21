import type { EducationEntry } from '../services/universities.js';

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

const MAX_DESCRIPTION_LEN = 4000;

function pickText(obj: any, keys: string[]): string {
  for (const key of keys) {
    const val = obj?.[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return '';
}

function toDateText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number' && Number.isFinite(value)) return String(Math.trunc(value));
  const s = String(value).trim();
  if (!s) return '';
  return s.slice(0, 40);
}

function toYear(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return Math.trunc(value);
  const m = String(value ?? '').match(/(19|20)\d{2}/);
  return m ? Number(m[0]) : null;
}

export function isPostdocDegree(raw: unknown): boolean {
  return /博士后|博后|post\s*-?doc/i.test(String(raw ?? ''));
}

function normalizeEduDegree(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/博士研究生|博士/.test(s)) return '博士';
  if (/硕士研究生|硕士|研究生/.test(s)) return '硕士';
  if (/本科|学士/.test(s)) return '本科';
  if (/大专|专科/.test(s)) return '大专';
  return s;
}

export function sanitizeWorkExperience(raw: unknown): WorkExperienceEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: WorkExperienceEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as any;
    const company = pickText(obj, ['company', 'unit', 'organization', 'employer', 'institution', 'school', '单位', '公司', '机构']).slice(0, 200);
    const title = pickText(obj, ['title', 'position', 'role', 'job_title', 'jobTitle', '职位', '岗位', '头衔']).slice(0, 120);
    const start_date = toDateText(obj.start_date ?? obj.startDate ?? obj.start ?? obj.from ?? obj.start_year ?? obj.startYear ?? obj.start_time);
    const end_date = toDateText(obj.end_date ?? obj.endDate ?? obj.end ?? obj.to ?? obj.end_year ?? obj.endYear ?? obj.end_time);
    const description = pickText(obj, ['description', 'details', 'responsibilities', 'achievements', 'summary', 'content', '描述', '职责', '业绩', '成果']).slice(0, MAX_DESCRIPTION_LEN);
    if (!company && !title && !description) continue;
    out.push({ company, title, start_date, end_date, description });
  }
  return out;
}

export function sanitizeProjectExperience(raw: unknown): ProjectExperienceEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ProjectExperienceEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as any;
    const name = pickText(obj, ['name', 'project_name', 'projectName', 'title', '项目名称', '项目']).slice(0, 200);
    const role = pickText(obj, ['role', 'position', 'title', '担任角色', '角色', '职责']).slice(0, 120);
    const start_date = toDateText(obj.start_date ?? obj.startDate ?? obj.start ?? obj.from ?? obj.start_year ?? obj.startYear ?? obj.start_time);
    const end_date = toDateText(obj.end_date ?? obj.endDate ?? obj.end ?? obj.to ?? obj.end_year ?? obj.endYear ?? obj.end_time);
    const description = pickText(obj, ['description', 'details', 'achievements', 'highlights', 'summary', 'content', '描述', '成果', '内容']).slice(0, MAX_DESCRIPTION_LEN);
    if (!name && !role && !description) continue;
    out.push({ name, role, start_date, end_date, description });
  }
  return out;
}

function workKey(e: WorkExperienceEntry): string {
  return `${(e.company || '').trim().toLowerCase()}|${(e.title || '').trim().toLowerCase()}|${(e.start_date || '').trim().toLowerCase()}`;
}

function projectKey(e: ProjectExperienceEntry): string {
  return `${(e.name || '').trim().toLowerCase()}|${(e.role || '').trim().toLowerCase()}|${(e.start_date || '').trim().toLowerCase()}`;
}

function isSamePostdocEntry(a: WorkExperienceEntry, b: WorkExperienceEntry): boolean {
  if (!isPostdocDegree(a.title) || !isPostdocDegree(b.title)) return false;
  const ca = (a.company || '').trim().toLowerCase();
  const cb = (b.company || '').trim().toLowerCase();
  const sa = (a.start_date || '').trim().toLowerCase();
  const sb = (b.start_date || '').trim().toLowerCase();
  if (ca && cb && ca === cb) return true;
  if (sa && sb && sa === sb) return true;
  return !ca || !cb;
}

export function mergeWorkExperience(
  existing: WorkExperienceEntry[],
  incoming: WorkExperienceEntry[]
): WorkExperienceEntry[] {
  const result = [...existing];
  const seenKeys = new Set(result.map(workKey));
  for (const item of incoming) {
    const key = workKey(item);
    if (seenKeys.has(key)) continue;
    if (result.some((e) => isSamePostdocEntry(e, item))) continue;
    seenKeys.add(key);
    result.push(item);
  }
  return result;
}

export function mergeProjectExperience(
  existing: ProjectExperienceEntry[],
  incoming: ProjectExperienceEntry[]
): ProjectExperienceEntry[] {
  const result = [...existing];
  const seenKeys = new Set(result.map(projectKey));
  for (const item of incoming) {
    const key = projectKey(item);
    if (seenKeys.has(key)) continue;
    seenKeys.add(key);
    result.push(item);
  }
  return result;
}

export function sanitizeEducationHistory(raw: unknown): {
  education: EducationEntry[];
  postdocWork: WorkExperienceEntry[];
} {
  const education: EducationEntry[] = [];
  const postdocWork: WorkExperienceEntry[] = [];
  if (!Array.isArray(raw)) return { education, postdocWork };

  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as any;
    const school = pickText(obj, ['school', 'university', '院校', '学校']).slice(0, 200);
    const rawDegree = pickText(obj, ['degree', '学历', '学位']);
    const major = pickText(obj, ['major', '专业']).slice(0, 160);
    const startYear = toYear(obj.start_year ?? obj.startYear ?? obj.start_date ?? obj.startDate);
    const endYear = toYear(obj.end_year ?? obj.endYear ?? obj.end_date ?? obj.endDate);
    const description = pickText(obj, ['description', 'details', '描述']).slice(0, MAX_DESCRIPTION_LEN);

    if (isPostdocDegree(rawDegree)) {
      if (!school && !rawDegree) continue;
      const postdescParts = [
        major ? `研究方向：${major}` : '',
        description || '',
      ].filter(Boolean);
      postdocWork.push({
        company: school,
        title: rawDegree || '博士后',
        start_date: startYear != null ? String(startYear) : '',
        end_date: endYear != null ? String(endYear) : '',
        description: postdescParts.join('；'),
      });
      continue;
    }

    if (!school && !rawDegree) continue;
    education.push({
      degree: normalizeEduDegree(rawDegree),
      school,
      major,
      start_year: startYear,
      end_year: endYear,
    });
  }

  return { education, postdocWork };
}

export function normalizeExperienceData(input: {
  educationHistory?: unknown;
  workExperience?: unknown;
  projectExperience?: unknown;
}): {
  education_history: EducationEntry[];
  work_experience: WorkExperienceEntry[];
  project_experience: ProjectExperienceEntry[];
} {
  const { education, postdocWork } = sanitizeEducationHistory(input.educationHistory);
  const work = sanitizeWorkExperience(input.workExperience);
  const workWithPostdoc = mergeWorkExperience(work, postdocWork);
  const projects = sanitizeProjectExperience(input.projectExperience);
  return {
    education_history: education,
    work_experience: workWithPostdoc,
    project_experience: projects,
  };
}

export function parseExperienceArray<T = any>(raw: unknown): T[] {
  if (Array.isArray(raw)) return raw as T[];
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

export function formatWorkExperienceText(raw: unknown): string {
  const list = sanitizeWorkExperience(parseExperienceArray(raw));
  return list
    .map((e) => {
      const dates = [e.start_date, e.end_date].filter(Boolean).join(' - ');
      return [e.company, e.title, dates ? `(${dates})` : '', e.description].filter(Boolean).join(' · ');
    })
    .join('\n');
}

export function formatProjectExperienceText(raw: unknown): string {
  const list = sanitizeProjectExperience(parseExperienceArray(raw));
  return list
    .map((e) => {
      const dates = [e.start_date, e.end_date].filter(Boolean).join(' - ');
      return [e.name, e.role, dates ? `(${dates})` : '', e.description].filter(Boolean).join(' · ');
    })
    .join('\n');
}
