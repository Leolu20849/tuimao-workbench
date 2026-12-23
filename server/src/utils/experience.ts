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

export interface ResearchExperienceEntry {
  title: string;
  institution?: string;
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

export function sanitizeResearchExperience(raw: unknown): ResearchExperienceEntry[] {
  if (!Array.isArray(raw)) return [];
  const out: ResearchExperienceEntry[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as any;
    const title = pickText(obj, ['title', 'name', 'topic', '课题', '方向', '研究方向', '名称']).slice(0, 200);
    const institution = pickText(obj, ['institution', 'lab', 'school', 'university', 'unit', '机构', '实验室', '单位', '高校']).slice(0, 160);
    const role = pickText(obj, ['role', 'position', '担任角色', '角色', '职务']).slice(0, 120);
    const start_date = toDateText(obj.start_date ?? obj.startDate ?? obj.start ?? obj.from ?? obj.start_year ?? obj.startYear ?? obj.start_time);
    const end_date = toDateText(obj.end_date ?? obj.endDate ?? obj.end ?? obj.to ?? obj.end_year ?? obj.endYear ?? obj.end_time);
    const description = pickText(obj, ['description', 'details', 'achievements', 'summary', 'content', '描述', '成果', '内容']).slice(0, MAX_DESCRIPTION_LEN);
    if (!title && !institution && !description) continue;
    out.push({ title, institution, role, start_date, end_date, description });
  }
  return out;
}

export function sanitizeStringList(raw: unknown, maxItems = 40, maxItemLen = 300): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    let text = '';
    if (typeof item === 'string' || typeof item === 'number') {
      text = String(item).trim();
    } else if (item && typeof item === 'object') {
      const o = item as any;
      text = [
        o.year || o.date,
        o.venue || o.journal || o.conference,
        o.role || o.author_role,
        o.title || o.name || o.language || o.certificate,
        o.level || o.proficiency || o.score,
      ]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
        .join(' · ');
    }
    if (!text) continue;
    const clipped = text.slice(0, maxItemLen);
    const key = clipped.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clipped);
    if (out.length >= maxItems) break;
  }
  return out;
}

export function mergeStringList(existing: string[], incoming: string[], maxItems = 50): string[] {
  return sanitizeStringList([...(existing || []), ...(incoming || [])], maxItems);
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

function researchKey(e: ResearchExperienceEntry): string {
  return `${(e.title || '').trim().toLowerCase()}|${(e.institution || '').trim().toLowerCase()}|${(e.start_date || '').trim().toLowerCase()}`;
}

export function mergeResearchExperience(
  existing: ResearchExperienceEntry[],
  incoming: ResearchExperienceEntry[]
): ResearchExperienceEntry[] {
  const result = [...existing];
  const seenKeys = new Set(result.map(researchKey));
  for (const item of incoming) {
    const key = researchKey(item);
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

export function formatResearchExperienceText(raw: unknown): string {
  const list = sanitizeResearchExperience(parseExperienceArray(raw));
  return list
    .map((e) => {
      const dates = [e.start_date, e.end_date].filter(Boolean).join(' - ');
      return [e.title, e.institution, e.role, dates ? `(${dates})` : '', e.description].filter(Boolean).join(' · ');
    })
    .join('\n');
}

const PROJECT_SECTION_HEADING_RE =
  /^(?:[\s#•·*\-—–◆◇■□●○▸▹►▶▎▍▌【\[\(（\d.、]+)?(?:(?:主要|核心|重点|代表性?|典型|科研|参与|负责|研究|工程)?(?:项目经历|项目经验|项目业绩|课题经历|课题经验|科研项目|科研课题|代表性?项目|重点项目|承担课题|项目与课题|项目列表)|(?:Selected|Key|Research|Major)?\s*Projects?|Project\s+Experience)(?:\s*[（(][^）)\n]{0,16}[）)])?(?=$|[\s:：|｜】\]）)])/i;

const EMPTY_PROJECT_SECTION_VALUE_RE =
  /^(?:无|暂无|未填写|没有|none|n\/a|-|—)\s*$/i;

const RESEARCH_SECTION_HEADING_RE =
  /^(?:[\s#•·*\-—–◆◇■□●○▸▹►▶▎▍▌【\[\(（\d.、]+)?(?:科研经历|研究经历|学术经历|科研经验|实验室经历|科研背景|科研工作|课题研究|Research\s+Experience|Academic\s+Experience)(?:\s*[（(][^）)\n]{0,16}[）)])?(?=$|[\s:：|｜】\]）)])/i;

const PUBLICATIONS_SECTION_HEADING_RE =
  /^(?:[\s#•·*\-—–◆◇■□●○▸▹►▶▎▍▌【\[\(（\d.、]+)?(?:论文成果|论文发表|发表论文|学术论文|代表性?论文|学术成果|科研成果|论文与专利|论著与专利|代表作|出版物|著作|Selected\s+Publications?|Publications?|Papers?|Journal\s+Articles?)(?:\s*[（(][^）)\n]{0,16}[）)])?(?=$|[\s:：|｜】\]）)])/i;

const CERTIFICATES_SECTION_HEADING_RE =
  /^(?:[\s#•·*\-—–◆◇■□●○▸▹►▶▎▍▌【\[\(（\d.、]+)?(?:资格证书|职业资格|专业证书|资质证书|执业资格|技能证书|所获证书|获奖证书|荣誉证书|证书与资格|证书与资质|持有证书|Certifications?|Certificates?|Licenses?)(?:\s*[（(][^）)\n]{0,16}[）)])?(?=$|[\s:：|｜】\]）)])/i;

const LANGUAGES_SECTION_HEADING_RE =
  /^(?:[\s#•·*\-—–◆◇■□●○▸▹►▶▎▍▌【\[\(（\d.、]+)?(?:语言能力|外语能力|语言水平|语言技能|外语水平|掌握语言|Languages?)(?:\s*[（(][^）)\n]{0,16}[）)])?(?=$|[\s:：|｜】\]）)])/i;

const LANGUAGE_INLINE_CLUE_RE =
  /\b(?:CET-?[46]|TEM-?[48]|IELTS|TOEFL(?:\s*iBT)?|JLPT|N[1-5]|TOPIK|BEC|HSK|GRE|GMAT)\b|英语[四六专八级\s]*(?:四级|六级|专四|专八|流利|精通|熟练|良好|母语|读写|工作语言)|(?:英语|俄语|日语|法语|德语|韩语|西班牙语|阿拉伯语|葡萄牙语|粤语)(?:为?(?:日常)?工作语言|母语|精通|流利|熟练|专业[四八]级|读写|听说|沟通|水平)/i;

function hasSectionHeading(rawText: string, headingRe: RegExp): boolean {
  const text = String(rawText || '');
  if (!text.trim()) return false;
  const lines = text.split(/\r?\n/);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const match = line.match(headingRe);
    if (!match) continue;

    const afterHeading = line.slice(match[0].length).replace(/^[\s:：|｜】\]）)]+/, '').trim();
    if (afterHeading && EMPTY_PROJECT_SECTION_VALUE_RE.test(afterHeading)) {
      continue;
    }

    if (!afterHeading) {
      let nextLine = '';
      for (let j = i + 1; j < lines.length; j++) {
        const cand = lines[j].trim();
        if (cand) {
          nextLine = cand;
          break;
        }
      }
      if (!nextLine || EMPTY_PROJECT_SECTION_VALUE_RE.test(nextLine)) {
        continue;
      }
    }

    return true;
  }

  return false;
}

/**
 * Checks whether the raw resume / OCR text explicitly contains a dedicated
 * project experience section heading (e.g., "项目经历", "项目经验", "科研项目", "Project Experience").
 * Intentionally ignores inline work-experience prose such as "项目背景：", "项目经理/主管", "项目管理".
 */
export function hasExplicitProjectExperienceSection(rawText: string): boolean {
  return hasSectionHeading(rawText, PROJECT_SECTION_HEADING_RE);
}

export function hasExplicitResearchExperienceSection(rawText: string): boolean {
  return hasSectionHeading(rawText, RESEARCH_SECTION_HEADING_RE);
}

export function hasExplicitPublicationsSection(rawText: string): boolean {
  const text = String(rawText || '');
  if (hasSectionHeading(text, PUBLICATIONS_SECTION_HEADING_RE)) return true;
  // Also allow explicit thesis/paper publication markers inside education/academic text (e.g., SCI/EI paper count)
  return /(?:发表\s*(?:SCI|EI|SSCI|CSSCI|CCF|核心)?\s*(?:论文|期刊|文章)|一作论文|通讯作者论文|\b(?:DOI|arXiv|IEEE|Nature|Science|NeurIPS|ICML|CVPR)\b)/i.test(
    text
  );
}

export function hasExplicitCertificatesSection(rawText: string): boolean {
  return hasSectionHeading(rawText, CERTIFICATES_SECTION_HEADING_RE);
}

export function hasExplicitLanguagesMention(rawText: string): boolean {
  const text = String(rawText || '');
  if (hasSectionHeading(text, LANGUAGES_SECTION_HEADING_RE)) return true;
  return LANGUAGE_INLINE_CLUE_RE.test(text);
}
