import fs from 'node:fs';
import path from 'node:path';
import PizZip from 'pizzip';
import Docxtemplater from 'docxtemplater';
import {
  AlignmentType,
  BorderStyle,
  Document,
  Footer,
  Header,
  HeadingLevel,
  Packer,
  PageNumber,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import { ROOT_DIR, UPLOADS_DIR } from '../db/database.js';
import { computeEffectiveAge } from './parser.js';
import {
  parseExperienceArray,
  sanitizeProjectExperience,
  sanitizeResearchExperience,
  sanitizeStringList,
  sanitizeWorkExperience,
} from '../utils/experience.js';

export type ReportTemplateType = 'builtin_ciic' | 'builtin_soe' | 'builtin_blind' | 'builtin_exec' | 'custom_docx';

export interface ReportTemplateRecord {
  id: number;
  name: string;
  template_type: ReportTemplateType;
  description: string;
  file_path: string;
  is_default: number;
  created_at: string;
  updated_at: string;
}

export interface ReportPlaceholderDoc {
  key: string;
  label: string;
  example: string;
}

export const REPORT_TEMPLATE_PLACEHOLDERS: ReportPlaceholderDoc[] = [
  { key: '{candidate_name}', label: '候选人姓名（盲推时自动脱敏）', example: '林志远 / 林博士' },
  { key: '{gender}', label: '性别', example: '男' },
  { key: '{age}', label: '年龄', example: '34岁' },
  { key: '{degree}', label: '最高学历', example: '博士' },
  { key: '{university}', label: '毕业院校', example: '清华大学 / ETH Zurich' },
  { key: '{school_tags}', label: '院校属性标签', example: 'QS50 / C9 / 985 / 海外高校' },
  { key: '{education_history}', label: '本硕博教育经历明细', example: '博士 · ETH Zurich · 电力电子 (2018-2022)' },
  { key: '{work_experience}', label: '工作经历明细', example: '某能源集团 · 高级工程师 (2020-07 - 2023-06) · 负责...' },
  { key: '{project_experience}', label: '项目经历明细', example: '液冷智算中心项目 · 技术负责人 (2021-01 - 2022-12) · 成果...' },
  { key: '{work_years}', label: '工作年限', example: '5年' },
  { key: '{overseas_years}', label: '海外经历年限', example: '3.5年' },
  { key: '{current_company}', label: '现任职单位（盲推时泛化）', example: '某头部能源电力企业（脱敏）' },
  { key: '{current_title}', label: '现职位/头衔', example: '首席架构师' },
  { key: '{location}', label: '所在/意向城市', example: '北京 / 深圳' },
  { key: '{expected_salary}', label: '期望薪酬', example: '60-80万/年' },
  { key: '{phone}', label: '手机号（盲推时清零）', example: '（盲推已脱敏，确认意向后提供）' },
  { key: '{email}', label: '邮箱（盲推时清零）', example: '（盲推已脱敏，确认意向后提供）' },
  { key: '{wechat}', label: '微信号（盲推时清零）', example: '（盲推已脱敏，确认意向后提供）' },
  { key: '{talent_types}', label: '适配专项类型', example: 'CC / BSH' },
  { key: '{skills}', label: '核心技术/方向标签', example: '液冷服务器、算电协同、大模型' },
  { key: '{summary}', label: '核心亮点摘要', example: '长期深耕智算中心液冷与算电协同调度...' },
  { key: '{target_group}', label: '推荐目标集团', example: '南网集团' },
  { key: '{target_company}', label: '推荐目标公司', example: '南网科研院' },
  { key: '{target_direction}', label: '推荐岗位方向', example: '算电协同 / 液冷架构' },
  { key: '{target_location}', label: '岗位地点', example: '广州 / 深圳' },
  { key: '{report_content}', label: '推荐报告正文', example: '完整匹配分析与履历提炼' },
  { key: '{candidate_self_comment}', label: '候选人原始自评（禁AI改写原样填入）', example: '候选人本人填写的自评内容' },
  { key: '{generated_date}', label: '报告生成日期', example: '2026-12-19' },
  { key: '{blind_mode_label}', label: '盲推/实名标识', example: '盲推脱敏版 / 实名推荐版' },
];

const BLIND_CONTACT_PLACEHOLDER = '（盲推已脱敏，确认意向后提供）';

const COMPOUND_SURNAMES = [
  '欧阳', '司马', '上官', '诸葛', '东方', '端木', '皇甫', '尉迟', '慕容', '公孙',
  '夏侯', '长孙', '宇文', '令狐', '司徒', '司空', '南宫', '闻人', '申屠', '百里',
  '呼延', '轩辕', '独孤', '公冶', '宗政', '濮阳', '淳于', '单于', '太叔', '仲孙',
];

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function parseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String).filter(Boolean);
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function parseEducationHistory(raw: unknown): Array<{
  degree?: string;
  school?: string;
  major?: string;
  start_year?: number | null;
  end_year?: number | null;
}> {
  if (Array.isArray(raw)) return raw;
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function maskCandidateName(name: string, gender: string, highestDegree: string): string {
  const clean = String(name || '').trim();
  if (!clean) return '某候选人';

  const isPhd = /博士/.test(String(highestDegree || ''));
  const g = String(gender || '').trim();
  const honorific = isPhd ? '博士' : g === '女' ? '女士' : g === '男' ? '先生' : '先生/女士';

  // Chinese name handling (compound surname vs single-char surname)
  if (/^[\u4e00-\u9fff]/.test(clean)) {
    const compound = COMPOUND_SURNAMES.find((cs) => clean.startsWith(cs) && clean.length > cs.length);
    const surname = compound || clean.slice(0, 1);
    return `${surname}${honorific}`;
  }

  // English / Latin name handling
  const parts = clean.split(/\s+/).filter(Boolean);
  const lastInitial = parts[parts.length - 1]?.[0]?.toUpperCase() || clean[0].toUpperCase();
  if (isPhd) return `Dr. ${lastInitial}.`;
  if (g === '女') return `Ms. ${lastInitial}.`;
  if (g === '男') return `Mr. ${lastInitial}.`;
  return `Candidate ${lastInitial}.`;
}

function generalizeCompanyName(company: string, skills: string[], summary: string): string {
  const comp = String(company || '').trim();
  if (!comp) return '某行业领先企业（脱敏）';
  const bag = `${comp} ${skills.join(' ')} ${summary}`;

  if (/(研究院|实验室|大学|学院|科学院|研究所|University|Institute|Lab)/i.test(comp)) {
    return '某知名科研院所/头部高校（脱敏）';
  }
  if (/(电网|电力|能源|核电|核能|光伏|风电|储能|石化|石油|华能|华电|国电|大唐|中广核|三峡)/.test(bag)) {
    return '某头部能源电力央国企/行业领先企业（脱敏）';
  }
  if (/(半导体|芯片|集成电路|光刻|晶圆|微电子)/.test(bag)) {
    return '某头部半导体/芯片领先企业（脱敏）';
  }
  if (/(华为|腾讯|阿里|字节|百度|美团|京东|商汤|旷视|云|科技|AI|大模型|算力|互联网|智能|数据|软件|通信)/i.test(bag)) {
    return '某头部科技/行业领先企业（脱敏）';
  }
  if (/(集团|央企|国企|重工|航天|航空|船舶|兵器|中车|中建|中交)/.test(bag)) {
    return '某大型央国企核心产业单位（脱敏）';
  }
  return '某头部科技/行业领先企业（脱敏）';
}

function scrubSensitiveText(
  text: string,
  secrets: {
    realName: string;
    maskedName: string;
    phone: string;
    email: string;
    wechat: string;
    realCompany: string;
    maskedCompany: string;
    additionalCompanies?: Array<{ real: string; masked: string }>;
  }
): string {
  let out = String(text || '');
  if (!out) return out;

  // Replace exact company names (current + historical work experience companies, longest first)
  const companyMap = new Map<string, string>();
  const registerCompany = (raw: string, masked: string) => {
    const clean = String(raw || '').trim();
    if (clean.length < 2) return;
    if (!companyMap.has(clean)) companyMap.set(clean, masked);
    const stripped = clean
      .replace(/(股份有限公司|有限责任公司|有限公司|集团有限公司|集团|科技|技术)+$/g, '')
      .trim();
    if (stripped.length >= 3 && !companyMap.has(stripped)) {
      companyMap.set(stripped, masked);
    }
  };
  registerCompany(secrets.realCompany, secrets.maskedCompany);
  for (const extra of secrets.additionalCompanies || []) {
    registerCompany(extra.real, extra.masked);
  }
  const sortedComps = Array.from(companyMap.entries()).sort((a, b) => b[0].length - a[0].length);
  for (const [comp, masked] of sortedComps) {
    out = out.replace(new RegExp(escapeRegExp(comp), 'gi'), masked);
  }

  // Replace exact real name (if length >= 2)
  const rawName = secrets.realName.trim();
  if (rawName.length >= 2) {
    out = out.replace(new RegExp(escapeRegExp(rawName), 'g'), secrets.maskedName);
  }

  // Replace exact phone (both raw and digits-only with optional separators)
  const rawPhone = secrets.phone.trim();
  if (rawPhone.length >= 7) {
    out = out.replace(new RegExp(escapeRegExp(rawPhone), 'g'), '（盲推已脱敏）');
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length >= 7) {
      const flexPattern = digits.split('').join('[\\s-]?');
      out = out.replace(new RegExp(flexPattern, 'g'), '（盲推已脱敏）');
    }
  }

  // Replace exact email & wechat
  const rawEmail = secrets.email.trim();
  if (rawEmail.length >= 5) {
    out = out.replace(new RegExp(escapeRegExp(rawEmail), 'gi'), '（盲推已脱敏）');
  }
  const rawWechat = secrets.wechat.trim();
  if (rawWechat.length >= 4) {
    out = out.replace(new RegExp(escapeRegExp(rawWechat), 'gi'), '（盲推已脱敏）');
  }

  // Generic safety sweep for any remaining Chinese mobile numbers & email addresses in body text
  out = out.replace(/(?<!\d)(?:\+?86[\s-]?)?1[3-9]\d[\s-]?\d{4}[\s-]?\d{4}(?!\d)/g, '（盲推已脱敏）');
  out = out.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '（盲推已脱敏）');

  return out;
}

export interface AnonymizedReportResult {
  candidate: Record<string, any>;
  reportContent: string;
  candidateSelfComment: string;
  maskedName: string;
  maskedCompany: string;
}

/**
 * Pure, reusable blind-push anonymization engine.
 * - Masks candidate real name into smart honorific (e.g. 林博士 / 林女士 / 林先生)
 * - Clears phone, email, and WeChat
 * - Generalizes current_company while preserving industry signal
 * - Scrubs real name, contacts, and company name across reportContent, summary, and self-comment
 */
export function anonymizeCandidateForBlindReport(
  candidate: Record<string, any>,
  reportContent = '',
  candidateSelfComment = ''
): AnonymizedReportResult {
  const realName = String(candidate.name || '').trim();
  const realCompany = String(candidate.current_company || '').trim();
  const realPhone = String(candidate.phone || '').trim();
  const realEmail = String(candidate.email || '').trim();
  const realWechat = String(candidate.wechat || '').trim();
  const skills = parseJsonArray(candidate.skills);
  const summary = String(candidate.summary || '');

  const maskedName = maskCandidateName(realName, String(candidate.gender || ''), String(candidate.highest_degree || ''));
  const maskedCompany = generalizeCompanyName(realCompany, skills, summary);

  const rawWork = sanitizeWorkExperience(parseExperienceArray(candidate.work_experience));
  const additionalCompanies: Array<{ real: string; masked: string }> = [];
  for (const w of rawWork) {
    const comp = String(w.company || '').trim();
    if (!comp || comp === realCompany) continue;
    additionalCompanies.push({
      real: comp,
      masked: generalizeCompanyName(comp, skills, `${w.title || ''} ${w.description || ''} ${summary}`),
    });
  }

  const secrets = {
    realName,
    maskedName,
    phone: realPhone,
    email: realEmail,
    wechat: realWechat,
    realCompany,
    maskedCompany,
    additionalCompanies,
  };

  const scrub = (val: unknown) => scrubSensitiveText(String(val || ''), secrets);
  const maskedWork = rawWork.map((w) => ({
    ...w,
    company: w.company ? scrub(w.company) : '',
    title: scrub(w.title),
    start_date: scrub(w.start_date),
    end_date: scrub(w.end_date),
    description: scrub(w.description),
  }));
  const maskedProject = sanitizeProjectExperience(parseExperienceArray(candidate.project_experience)).map((p) => ({
    ...p,
    name: scrub(p.name),
    role: scrub(p.role),
    start_date: scrub(p.start_date),
    end_date: scrub(p.end_date),
    description: scrub(p.description),
  }));

  const maskedCandidate = {
    ...candidate,
    name: maskedName,
    phone: BLIND_CONTACT_PLACEHOLDER,
    email: BLIND_CONTACT_PLACEHOLDER,
    wechat: BLIND_CONTACT_PLACEHOLDER,
    current_company: maskedCompany,
    summary: scrubSensitiveText(summary, secrets),
    notes: scrubSensitiveText(String(candidate.notes || ''), secrets),
    work_experience: maskedWork,
    project_experience: maskedProject,
  };

  return {
    candidate: maskedCandidate,
    reportContent: scrubSensitiveText(reportContent, secrets),
    candidateSelfComment: scrubSensitiveText(candidateSelfComment, secrets),
    maskedName,
    maskedCompany,
  };
}

function sanitizeFileSegment(raw: string, maxLen: number): string {
  const clean = String(raw || '')
    .replace(/[/\\:*?"<>|\r\n\t]+/g, ' ')
    .replace(/\s+/g, '')
    .trim();
  if (!clean) return '';
  return clean.length > maxLen ? clean.slice(0, maxLen) : clean;
}

export function buildReportFileName(params: {
  candidate: Record<string, any>;
  demand: Record<string, any>;
  blindMode: boolean;
  maskedName?: string;
  templateType?: ReportTemplateType;
  refCode?: string;
}): string {
  const { candidate, demand, blindMode, maskedName, templateType, refCode } = params;
  const directionRaw =
    String(demand.job_title || demand.directions || '').split(/[、，,;/；\n]/)[0] || '核心岗位';
  const directionPart = sanitizeFileSegment(directionRaw, 16) || '核心岗位';
  const namePart = sanitizeFileSegment(blindMode ? maskedName || candidate.name : candidate.name, 14) || '候选人';

  if (templateType === 'builtin_ciic') {
    const refPart = sanitizeFileSegment(refCode || buildCiicRefCode(candidate, demand), 18);
    const blindSuffix = blindMode ? '_盲推' : '';
    return `${namePart}${refPart}_${directionPart}_中智CIIC推荐报告${blindSuffix}.docx`;
  }

  const companyPart = demand.is_confidential
    ? '某重点央国企客户'
    : sanitizeFileSegment(demand.company_name || demand.group_name || '目标客户', 18) || '目标客户';
  const eduStr = [candidate.highest_degree, String(candidate.university || '').split(/[/、，,]/)[0]]
    .filter(Boolean)
    .join('');
  const eduPart = sanitizeFileSegment(eduStr, 18) || '高层次人才';

  return `【推荐报告】${companyPart}-${directionPart}-${namePart}-${eduPart}.docx`;
}

export function validateCustomDocxTemplate(filePath: string): void {
  const buf = fs.readFileSync(filePath);
  let zip: PizZip;
  try {
    zip = new PizZip(buf);
  } catch {
    throw new Error('上传文件不是有效的 .docx 压缩包格式');
  }
  if (!zip.file('word/document.xml')) {
    throw new Error('上传的 .docx 文件缺少 word/document.xml，请确认是标准 Word (.docx) 文档');
  }
}

function formatEducationLines(candidate: Record<string, any>): string[] {
  const history = parseEducationHistory(candidate.education_history);
  if (history.length > 0) {
    return history.map((ed) => {
      const years = ed.start_year || ed.end_year ? `（${ed.start_year || '?'} - ${ed.end_year || '?'}）` : '';
      return [ed.degree || '学历', ed.school || '', ed.major ? `· ${ed.major}` : '', years]
        .filter(Boolean)
        .join(' ');
    });
  }
  const tags = parseJsonArray(candidate.school_tags);
  const fallback = [candidate.highest_degree, candidate.university, tags.length ? `[${tags.join(' / ')}]` : '']
    .filter(Boolean)
    .join(' · ');
  return fallback ? [fallback] : ['待补充'];
}

function formatWorkExperienceLines(candidate: Record<string, any>): string[] {
  const list = sanitizeWorkExperience(parseExperienceArray(candidate.work_experience));
  return list.map((w) => {
    const dates = [w.start_date, w.end_date].filter(Boolean).join(' - ');
    const head = [w.company, w.title, dates ? `（${dates}）` : ''].filter(Boolean).join(' · ');
    return w.description ? `${head}：${w.description}` : head;
  });
}

function formatProjectExperienceLines(candidate: Record<string, any>): string[] {
  const list = sanitizeProjectExperience(parseExperienceArray(candidate.project_experience));
  return list.map((p) => {
    const dates = [p.start_date, p.end_date].filter(Boolean).join(' - ');
    const head = [p.name, p.role, dates ? `（${dates}）` : ''].filter(Boolean).join(' · ');
    return p.description ? `${head}：${p.description}` : head;
  });
}

function buildTemplateVariables(params: {
  candidate: Record<string, any>;
  demand: Record<string, any>;
  blindMode: boolean;
  reportContent: string;
  candidateSelfComment: string;
}): Record<string, string> {
  const { candidate, demand, blindMode, reportContent, candidateSelfComment } = params;
  const effectiveAge = computeEffectiveAge(candidate.age, candidate.birth_year);
  const schoolTags = parseJsonArray(candidate.school_tags);
  const skills = parseJsonArray(candidate.skills);
  const talentTypes = parseJsonArray(candidate.talent_types);
  const eduLines = formatEducationLines(candidate);
  const workLines = formatWorkExperienceLines(candidate);
  const projectLines = formatProjectExperienceLines(candidate);
  const today = new Date().toISOString().slice(0, 10);

  const salaryText =
    candidate.expected_salary_text ||
    (candidate.expected_salary_min || candidate.expected_salary_max
      ? `${candidate.expected_salary_min ?? '?'}~${candidate.expected_salary_max ?? '?'}万/年`
      : '面议');

  const targetCompany = demand.is_confidential
    ? '某头部央国企/重点科研机构（客户保密脱敏）'
    : String(demand.company_name || '');
  const targetGroup = demand.is_confidential ? '（保密脱敏）' : String(demand.group_name || '');

  const noAiComment = Boolean(demand.no_ai_comment);
  const effectiveSelfComment = candidateSelfComment.trim()
    ? candidateSelfComment.trim()
    : noAiComment
      ? '【请填入候选人原始自评，本客户明确禁止 AI 生成或改写评述】'
      : '';

  return {
    candidate_name: String(candidate.name || ''),
    gender: String(candidate.gender || '未填'),
    age: effectiveAge != null ? `${effectiveAge}岁` : '未填',
    degree: String(candidate.highest_degree || '未填'),
    university: String(candidate.university || '未填'),
    school_tags: schoolTags.join(' / ') || '无',
    education_history: eduLines.join('\n'),
    work_experience: workLines.join('\n') || '待补充',
    project_experience: projectLines.join('\n') || '待补充',
    work_years: candidate.work_years != null ? `${candidate.work_years}年` : '未填',
    overseas_years: candidate.overseas_years != null ? `${candidate.overseas_years}年` : '0年',
    current_company: String(candidate.current_company || '未填'),
    current_title: String(candidate.current_title || '未填'),
    location: String(candidate.location || '未填'),
    expected_salary: salaryText,
    phone: String(candidate.phone || '未填'),
    email: String(candidate.email || '未填'),
    wechat: String(candidate.wechat || '未填'),
    talent_types: talentTypes.join(' / ') || '社招',
    skills: skills.join('、') || '—',
    summary: String(candidate.summary || ''),
    target_group: targetGroup,
    target_company: targetCompany,
    target_direction: [demand.job_title, demand.directions].filter(Boolean).join(' · '),
    target_location:
      String(demand.location || '') || [demand.province, demand.city].filter(Boolean).join('') || '不限',
    report_content: reportContent.trim(),
    candidate_self_comment: effectiveSelfComment,
    generated_date: today,
    blind_mode_label: blindMode ? '盲推脱敏版' : '实名推荐版',
  };
}

function parseInlineBoldRuns(text: string, baseColor = '1F2937', baseSize = 20): TextRun[] {
  const runs: TextRun[] = [];
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      runs.push(
        new TextRun({
          text: part.slice(2, -2),
          bold: true,
          color: '0F172A',
          size: baseSize,
          font: 'PingFang SC',
        })
      );
    } else {
      runs.push(
        new TextRun({
          text: part,
          color: baseColor,
          size: baseSize,
          font: 'PingFang SC',
        })
      );
    }
  }
  return runs.length > 0
    ? runs
    : [new TextRun({ text, color: baseColor, size: baseSize, font: 'PingFang SC' })];
}

function markdownToDocxParagraphs(content: string, accentHex: string): Paragraph[] {
  const lines = String(content || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const paragraphs: Paragraph[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    if (/^#{1,2}\s+/.test(line)) {
      const headingText = line.replace(/^#{1,2}\s+/, '').replace(/\*\*/g, '').trim();
      paragraphs.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 200, after: 80 },
          border: {
            bottom: { color: accentHex, size: 6, style: BorderStyle.SINGLE, space: 3 },
          },
          children: [
            new TextRun({
              text: headingText,
              bold: true,
              size: 24,
              color: accentHex,
              font: 'PingFang SC',
            }),
          ],
        })
      );
    } else if (/^#{3,4}\s+/.test(line)) {
      const subText = line.replace(/^#{3,4}\s+/, '').replace(/\*\*/g, '').trim();
      paragraphs.push(
        new Paragraph({
          spacing: { before: 140, after: 60 },
          children: [
            new TextRun({
              text: subText,
              bold: true,
              size: 21,
              color: '1E293B',
              font: 'PingFang SC',
            }),
          ],
        })
      );
    } else if (/^[-*•]\s+/.test(line)) {
      const bulletText = line.replace(/^[-*•]\s+/, '').trim();
      paragraphs.push(
        new Paragraph({
          spacing: { before: 40, after: 50, line: 320 },
          indent: { left: 320, hanging: 180 },
          children: [
            new TextRun({ text: '▪  ', bold: true, color: accentHex, size: 19, font: 'PingFang SC' }),
            ...parseInlineBoldRuns(bulletText, '334155', 20),
          ],
        })
      );
    } else if (/^\d+\.\s+/.test(line)) {
      paragraphs.push(
        new Paragraph({
          spacing: { before: 50, after: 60, line: 320 },
          indent: { left: 200 },
          children: parseInlineBoldRuns(line, '1E293B', 20),
        })
      );
    } else if (/^---+$/.test(line)) {
      continue;
    } else {
      paragraphs.push(
        new Paragraph({
          spacing: { before: 40, after: 80, line: 340 },
          children: parseInlineBoldRuns(line, '334155', 20),
        })
      );
    }
  }

  return paragraphs;
}

function makeKvRow(
  label1: string,
  val1: string,
  label2: string,
  val2: string,
  labelBg: string
): TableRow {
  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  };
  const cellMargins = { top: 90, bottom: 90, left: 130, right: 130 };

  return new TableRow({
    children: [
      new TableCell({
        width: { size: 18, type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: labelBg, color: 'auto' },
        borders: cellBorder,
        margins: cellMargins,
        children: [
          new Paragraph({
            children: [new TextRun({ text: label1, bold: true, size: 19, color: '334155', font: 'PingFang SC' })],
          }),
        ],
      }),
      new TableCell({
        width: { size: 32, type: WidthType.PERCENTAGE },
        borders: cellBorder,
        margins: cellMargins,
        children: [
          new Paragraph({
            children: [new TextRun({ text: val1 || '—', size: 19, color: '0F172A', font: 'PingFang SC' })],
          }),
        ],
      }),
      new TableCell({
        width: { size: 18, type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: labelBg, color: 'auto' },
        borders: cellBorder,
        margins: cellMargins,
        children: [
          new Paragraph({
            children: [new TextRun({ text: label2, bold: true, size: 19, color: '334155', font: 'PingFang SC' })],
          }),
        ],
      }),
      new TableCell({
        width: { size: 32, type: WidthType.PERCENTAGE },
        borders: cellBorder,
        margins: cellMargins,
        children: [
          new Paragraph({
            children: [new TextRun({ text: val2 || '—', size: 19, color: '0F172A', font: 'PingFang SC' })],
          }),
        ],
      }),
    ],
  });
}

function makeFullSpanRow(label: string, value: string, labelBg: string): TableRow {
  const cellBorder = {
    top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
    right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
  };
  const cellMargins = { top: 90, bottom: 90, left: 130, right: 130 };
  const valueLines = String(value || '—').split('\n');

  return new TableRow({
    children: [
      new TableCell({
        width: { size: 18, type: WidthType.PERCENTAGE },
        shading: { type: ShadingType.CLEAR, fill: labelBg, color: 'auto' },
        borders: cellBorder,
        margins: cellMargins,
        children: [
          new Paragraph({
            children: [new TextRun({ text: label, bold: true, size: 19, color: '334155', font: 'PingFang SC' })],
          }),
        ],
      }),
      new TableCell({
        columnSpan: 3,
        width: { size: 82, type: WidthType.PERCENTAGE },
        borders: cellBorder,
        margins: cellMargins,
        children: valueLines.map(
          (ln) =>
            new Paragraph({
              spacing: { before: 20, after: 30 },
              children: [new TextRun({ text: ln, size: 19, color: '0F172A', font: 'PingFang SC' })],
            })
        ),
      }),
    ],
  });
}

function makeSectionHeader(title: string, accentHex: string): Paragraph {
  return new Paragraph({
    spacing: { before: 240, after: 100 },
    border: {
      left: { style: BorderStyle.SINGLE, size: 24, color: accentHex, space: 8 },
      bottom: { style: BorderStyle.SINGLE, size: 6, color: 'E2E8F0', space: 4 },
    },
    children: [
      new TextRun({
        text: ` ${title}`,
        bold: true,
        size: 23,
        color: accentHex,
        font: 'PingFang SC',
      }),
    ],
  });
}

async function renderBuiltinDocx(params: {
  templateType: 'builtin_soe' | 'builtin_blind' | 'builtin_exec';
  vars: Record<string, string>;
  demand: Record<string, any>;
  blindMode: boolean;
  recommendation?: Record<string, any> | null;
}): Promise<Buffer> {
  const { templateType, vars, demand, blindMode, recommendation } = params;

  const theme =
    templateType === 'builtin_soe'
      ? {
          accent: '0F294A',
          labelBg: 'EFF6FF',
          bannerTitle: '高层次人才 / 专项引进候选人推荐表',
          subtitle: '央国企高层次及海外引才专项标准交付版',
        }
      : templateType === 'builtin_blind'
        ? {
            accent: '334155',
            labelBg: 'F1F5F9',
            bannerTitle: '核心候选人精简盲推报告',
            subtitle: '已启用隐私脱敏保护 · 意向确认后提供完整实名信息',
          }
        : {
            accent: '1E3A5F',
            labelBg: 'F8FAFC',
            bannerTitle: '候选人专业推荐报告',
            subtitle: 'Executive Search Candidate Recommendation Report',
          };

  const docChildren: Array<Paragraph | Table> = [];

  // 1. Title Banner Table
  docChildren.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        new TableRow({
          children: [
            new TableCell({
              shading: { type: ShadingType.CLEAR, fill: theme.accent, color: 'auto' },
              margins: { top: 180, bottom: 180, left: 240, right: 240 },
              borders: {
                top: { style: BorderStyle.NONE, size: 0, color: theme.accent },
                bottom: { style: BorderStyle.NONE, size: 0, color: theme.accent },
                left: { style: BorderStyle.NONE, size: 0, color: theme.accent },
                right: { style: BorderStyle.NONE, size: 0, color: theme.accent },
              },
              children: [
                new Paragraph({
                  children: [
                    new TextRun({
                      text: theme.bannerTitle,
                      bold: true,
                      size: 32,
                      color: 'FFFFFF',
                      font: 'PingFang SC',
                    }),
                  ],
                }),
                new Paragraph({
                  spacing: { before: 60 },
                  children: [
                    new TextRun({
                      text: `${theme.subtitle}  |  ${vars.blind_mode_label}  |  日期：${vars.generated_date}`,
                      size: 18,
                      color: 'CBD5E1',
                      font: 'PingFang SC',
                    }),
                  ],
                }),
              ],
            }),
          ],
        }),
      ],
    })
  );

  // Blind Mode Notice Callout
  if (blindMode) {
    docChildren.push(
      new Paragraph({
        spacing: { before: 140, after: 80 },
        shading: { type: ShadingType.CLEAR, fill: 'FEF3C7', color: 'auto' },
        border: {
          left: { style: BorderStyle.SINGLE, size: 18, color: 'D97706', space: 8 },
          top: { style: BorderStyle.SINGLE, size: 4, color: 'FDE68A' },
          bottom: { style: BorderStyle.SINGLE, size: 4, color: 'FDE68A' },
          right: { style: BorderStyle.SINGLE, size: 4, color: 'FDE68A' },
        },
        children: [
          new TextRun({
            text: '  [盲推脱敏声明] 本报告已隐去候选人真实姓名、联系方式及现任职机构全称；如需约面或核验原件，请告知顾问确认意向后提供实名完整简历。',
            bold: true,
            size: 18,
            color: '92400E',
            font: 'PingFang SC',
          }),
        ],
      })
    );
  }

  // 2. Target Position Box
  docChildren.push(makeSectionHeader('一、推荐目标岗位信息', theme.accent));
  const targetOrgDisplay = [vars.target_group, vars.target_company].filter(Boolean).join(' · ');
  docChildren.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: [
        makeKvRow('目标用人单位', targetOrgDisplay || '—', '岗位工作地点', vars.target_location, theme.labelBg),
        makeFullSpanRow('推荐专业方向', vars.target_direction || '—', theme.labelBg),
      ],
    })
  );

  // 3. Candidate Core Profile Table
  docChildren.push(makeSectionHeader('二、候选人核心档案一览', theme.accent));
  const profileRows: TableRow[] = [
    makeKvRow('候选人姓名/称呼', vars.candidate_name, '性别 / 年龄', `${vars.gender} / ${vars.age}`, theme.labelBg),
    makeKvRow('最高学历', vars.degree, '院校属性标签', vars.school_tags, theme.labelBg),
    makeKvRow('毕业院校', vars.university, '工作 / 海外年限', `${vars.work_years}（海外 ${vars.overseas_years}）`, theme.labelBg),
    makeKvRow('现任职单位', vars.current_company, '现任职位/头衔', vars.current_title, theme.labelBg),
    makeKvRow('所在/意向城市', vars.location, '期望薪酬区间', vars.expected_salary, theme.labelBg),
  ];

  if (templateType === 'builtin_soe') {
    profileRows.push(makeKvRow('适配引才专项', vars.talent_types, '核心研究方向', vars.skills, theme.labelBg));
    profileRows.push(makeFullSpanRow('本硕博教育经历', vars.education_history, theme.labelBg));
    if (vars.work_experience && vars.work_experience !== '待补充') {
      profileRows.push(makeFullSpanRow('工作经历', vars.work_experience, theme.labelBg));
    }
    if (vars.project_experience && vars.project_experience !== '待补充') {
      profileRows.push(makeFullSpanRow('项目经历', vars.project_experience, theme.labelBg));
    }
  } else {
    profileRows.push(makeFullSpanRow('核心技术/领域', vars.skills, theme.labelBg));
    if (vars.work_experience && vars.work_experience !== '待补充') {
      profileRows.push(makeFullSpanRow('工作经历', vars.work_experience, theme.labelBg));
    }
    if (vars.project_experience && vars.project_experience !== '待补充') {
      profileRows.push(makeFullSpanRow('项目经历', vars.project_experience, theme.labelBg));
    }
  }

  if (!blindMode) {
    profileRows.push(
      makeKvRow('联系电话 / 微信', `${vars.phone} / ${vars.wechat}`, '电子邮箱', vars.email, theme.labelBg)
    );
  } else {
    profileRows.push(makeFullSpanRow('联系方式', BLIND_CONTACT_PLACEHOLDER, theme.labelBg));
  }

  docChildren.push(
    new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: profileRows,
    })
  );

  // 4. Core Highlights / Match Analysis Body
  docChildren.push(
    makeSectionHeader(
      templateType === 'builtin_blind'
        ? '三、核心履历亮点与量化业绩'
        : templateType === 'builtin_soe'
          ? '三、代表性成果与人岗契合度分析'
          : '三、人岗匹配分析与核心经历提炼',
      theme.accent
    )
  );

  const bodyText =
    vars.report_content ||
    [
      vars.summary ? `### 候选人核心画像\n${vars.summary}` : '',
      recommendation?.match_reason ? `### 人岗契合亮点\n${recommendation.match_reason}` : '',
      recommendation?.risk_notes ? `### 需重点关注事项\n${recommendation.risk_notes}` : '',
    ]
      .filter(Boolean)
      .join('\n\n') ||
    '（暂未填写详细分析正文，可在工作台推荐报告面板补充后重新导出）';

  docChildren.push(...markdownToDocxParagraphs(bodyText, theme.accent));

  // 5. Dedicated Verbatim Candidate Self-Comment Block (mandatory highlight for no_ai_comment)
  const noAiComment = Boolean(demand.no_ai_comment);
  if (noAiComment || vars.candidate_self_comment) {
    docChildren.push(
      makeSectionHeader(
        noAiComment ? '四、候选人原始自评（客户红线：严格保留原话，禁止 AI 改写）' : '四、候选人自评与补充说明',
        noAiComment ? 'B45309' : theme.accent
      )
    );

    const selfLines = (vars.candidate_self_comment || '【请填入候选人原始自评，本客户明确禁止 AI 生成或改写评述】')
      .replace(/\r\n/g, '\n')
      .split('\n');

    docChildren.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                shading: {
                  type: ShadingType.CLEAR,
                  fill: noAiComment ? 'FFFBEB' : 'F8FAFC',
                  color: 'auto',
                },
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: noAiComment ? 'FCD34D' : 'CBD5E1' },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: noAiComment ? 'FCD34D' : 'CBD5E1' },
                  right: { style: BorderStyle.SINGLE, size: 4, color: noAiComment ? 'FCD34D' : 'CBD5E1' },
                  left: { style: BorderStyle.SINGLE, size: 24, color: noAiComment ? 'D97706' : theme.accent },
                },
                margins: { top: 140, bottom: 140, left: 180, right: 180 },
                children: selfLines.map(
                  (ln) =>
                    new Paragraph({
                      spacing: { before: 30, after: 50, line: 340 },
                      children: [
                        new TextRun({
                          text: ln,
                          size: 20,
                          color: '1E293B',
                          font: 'PingFang SC',
                        }),
                      ],
                    })
                ),
              }),
            ],
          }),
        ],
      })
    );
  }

  const doc = new Document({
    creator: '腿毛工作台',
    title: `${theme.bannerTitle} - ${vars.candidate_name}`,
    description: `推荐目标：${targetOrgDisplay}`,
    sections: [
      {
        properties: {
          page: {
            margin: {
              top: 1000,
              bottom: 1000,
              left: 1100,
              right: 1100,
            },
          },
        },
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [
                  new TextRun({
                    text: `${theme.bannerTitle} · ${vars.blind_mode_label}${blindMode ? '（机密脱敏）' : ''}`,
                    size: 16,
                    color: '94A3B8',
                    font: 'PingFang SC',
                  }),
                ],
              }),
            ],
          }),
        },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [
                  new TextRun({
                    text: `仅供本次招聘评估使用，请勿对外转发  |  生成日期 ${vars.generated_date}  |  第 `,
                    size: 16,
                    color: '94A3B8',
                    font: 'PingFang SC',
                  }),
                  new TextRun({
                    children: [PageNumber.CURRENT],
                    size: 16,
                    color: '64748B',
                  }),
                  new TextRun({
                    text: ' 页 / 共 ',
                    size: 16,
                    color: '94A3B8',
                    font: 'PingFang SC',
                  }),
                  new TextRun({
                    children: [PageNumber.TOTAL_PAGES],
                    size: 16,
                    color: '64748B',
                  }),
                  new TextRun({
                    text: ' 页',
                    size: 16,
                    color: '94A3B8',
                    font: 'PingFang SC',
                  }),
                ],
              }),
            ],
          }),
        },
        children: docChildren,
      },
    ],
  });

  return Buffer.from(await Packer.toBuffer(doc));
}

function renderCustomDocx(templateRelPath: string, vars: Record<string, string>): Buffer {
  const normalized = path.normalize(templateRelPath).replace(/^(\.\.[/\\])+/, '');
  const fullPath = path.resolve(UPLOADS_DIR, normalized);
  if (!fullPath.startsWith(path.resolve(UPLOADS_DIR)) || !fs.existsSync(fullPath)) {
    throw new Error('自定义 Word 模板文件不存在，请重新上传');
  }
  const content = fs.readFileSync(fullPath);
  const zip = new PizZip(content);
  const doc = new Docxtemplater(zip, {
    paragraphLoop: true,
    linebreaks: true,
    nullGetter: () => '',
  });
  doc.render(vars);
  return doc.getZip().generate({
    type: 'nodebuffer',
    compression: 'DEFLATE',
  }) as Buffer;
}

function escapeXml(raw: unknown): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildCiicRefCode(candidate: Record<string, any>, demand: Record<string, any>): string {
  const cId = String(candidate.id || '0').padStart(4, '0');
  const dId = String(demand.id || '0').padStart(2, '0');
  return `CIIC${dId}EM${cId}`;
}

function formatCiicCandidateDisplayName(candidate: Record<string, any>, blindMode: boolean): string {
  const raw = String(candidate.name || '').trim() || '候选人';
  if (blindMode) return raw;
  if (/(先生|女士|博士|Dr\.|Mr\.|Ms\.)/.test(raw)) return raw;
  const g = String(candidate.gender || '').trim();
  if (g === '男') return `${raw}先生`;
  if (g === '女') return `${raw}女士`;
  return raw;
}

function ciicRunXml(text: string, opts?: { bold?: boolean; underline?: boolean; size?: number; shaded?: boolean; color?: string }): string {
  const sz = opts?.size ?? 24;
  const boldXml = opts?.bold ? '<w:b/><w:bCs/>' : '';
  const uXml = opts?.underline ? '<w:u w:val="single"/>' : '';
  const shdXml = opts?.shaded ? '<w:shd w:val="pct10" w:color="auto" w:fill="FFFFFF"/>' : '';
  const colorXml = opts?.color ? `<w:color w:val="${opts.color}"/>` : '';
  return `<w:r><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="宋体" w:hAnsi="宋体" w:eastAsia="宋体" w:cs="宋体"/>${boldXml}${uXml}${colorXml}<w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>${shdXml}</w:rPr><w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
}

function ciicInlineMarkdownRuns(text: string, opts?: { size?: number; color?: string }): string {
  const parts = String(text || '').split(/(\*\*[^*]+\*\*)/g);
  const chunks: string[] = [];
  for (const part of parts) {
    if (!part) continue;
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      chunks.push(ciicRunXml(part.slice(2, -2), { bold: true, size: opts?.size, color: opts?.color }));
    } else {
      chunks.push(ciicRunXml(part, { size: opts?.size, color: opts?.color }));
    }
  }
  return chunks.join('') || ciicRunXml('', { size: opts?.size, color: opts?.color });
}

function ciicEmptyParagraphXml(): string {
  return '<w:p><w:pPr><w:spacing w:line="240" w:lineRule="auto"/></w:pPr></w:p>';
}

function ciicSectionHeadingXml(title: string): string {
  return `<w:p><w:pPr><w:keepNext/><w:spacing w:before="180" w:after="80" w:line="360" w:lineRule="auto"/><w:ind w:right="210"/><w:jc w:val="left"/><w:rPr><w:rFonts w:hint="eastAsia" w:ascii="宋体" w:hAnsi="宋体" w:eastAsia="宋体" w:cs="宋体"/><w:b/><w:sz w:val="24"/><w:szCs w:val="24"/><w:shd w:val="pct10" w:color="auto" w:fill="FFFFFF"/></w:rPr></w:pPr>${ciicRunXml(title, { bold: true, shaded: true })}</w:p>`;
}

function ciicBodyParagraphXml(text: string, opts?: { indentFirstLine?: boolean; bold?: boolean; spaceAfter?: number; color?: string }): string {
  const indXml = opts?.indentFirstLine
    ? '<w:ind w:right="210" w:firstLine="480" w:firstLineChars="200"/>'
    : '<w:ind w:right="210"/>';
  const after = opts?.spaceAfter ?? 60;
  const runs = opts?.bold
    ? ciicRunXml(text, { bold: true, color: opts?.color })
    : ciicInlineMarkdownRuns(text, { color: opts?.color });
  return `<w:p><w:pPr><w:spacing w:after="${after}" w:line="360" w:lineRule="auto"/>${indXml}<w:jc w:val="both"/></w:pPr>${runs}</w:p>`;
}

function ciicNumberedParagraphXml(num: number, text: string): string {
  const clean = text.replace(/^\d+[.、．]\s*/, '').trim();
  // Detect leading "label：body" pattern and bold the label like the CIIC original
  const kvMatch = clean.match(/^(?:\*\*)?([^：:*]{2,12})(?:\*\*)?([：:])([\s\S]*)$/);
  const runs = kvMatch
    ? `${ciicRunXml(`${num}. `, { bold: false })}${ciicRunXml(`${kvMatch[1]}${kvMatch[2]}`, { bold: true })}${ciicInlineMarkdownRuns(kvMatch[3])}`
    : `${ciicRunXml(`${num}. `, { bold: false })}${ciicInlineMarkdownRuns(clean)}`;
  return `<w:p><w:pPr><w:spacing w:after="60" w:line="360" w:lineRule="auto"/><w:ind w:left="425" w:right="210" w:hanging="425"/><w:jc w:val="both"/></w:pPr>${runs}</w:p>`;
}

function ciicUnderlinedEntryHeaderXml(parts: string[]): string {
  const text = parts.filter(Boolean).join('    ');
  return `<w:p><w:pPr><w:keepNext/><w:spacing w:before="120" w:after="60" w:line="360" w:lineRule="auto"/><w:ind w:right="210"/><w:jc w:val="left"/></w:pPr>${ciicRunXml(text, { bold: true, underline: true })}</w:p>`;
}

function ciicTopMetaTableXml(params: {
  candidateLabel: string;
  direction: string;
  birthText: string;
  originText: string;
}): string {
  const cell = (label: string, val: string, width: number) =>
    `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr><w:p><w:pPr><w:spacing w:after="80" w:line="360" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr>${ciicRunXml(label, { bold: true })}${ciicRunXml(val || '—', { bold: false })}</w:p></w:tc>`;

  return `<w:tbl><w:tblPr><w:tblW w:w="8312" w:type="dxa"/><w:tblInd w:w="0" w:type="dxa"/><w:tblBorders><w:top w:val="none" w:color="auto" w:sz="0" w:space="0"/><w:left w:val="none" w:color="auto" w:sz="0" w:space="0"/><w:bottom w:val="none" w:color="auto" w:sz="0" w:space="0"/><w:right w:val="none" w:color="auto" w:sz="0" w:space="0"/><w:insideH w:val="none" w:color="auto" w:sz="0" w:space="0"/><w:insideV w:val="none" w:color="auto" w:sz="0" w:space="0"/></w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="60" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="4070"/><w:gridCol w:w="4242"/></w:tblGrid><w:tr>${cell('候 选 人：', params.candidateLabel, 4070)}${cell('推荐方向：', params.direction, 4242)}</w:tr><w:tr>${cell('出生年月：', params.birthText, 4070)}${cell('来源国家/地区：', params.originText, 4242)}</w:tr></w:tbl>`;
}

interface ParsedCiicSections {
  meta: {
    direction?: string;
    birthText?: string;
    originText?: string;
    refCode?: string;
  };
  sections: Map<string, string[]>;
  orderedSectionNames: string[];
  isStructuredCiic: boolean;
}

function parseCiicReportMarkdown(reportContent: string): ParsedCiicSections {
  const lines = String(reportContent || '')
    .replace(/\r\n/g, '\n')
    .split('\n');
  const meta: ParsedCiicSections['meta'] = {};
  const sections = new Map<string, string[]>();
  const orderedSectionNames: string[] = [];
  let currentSection: string | null = null;

  const knownHeadings = new Set([
    '候选人简评',
    '个人信息',
    '教育背景',
    '工作履历',
    '工作经历',
    '项目经历',
    '论文',
    '代表性论文',
    '学术服务',
    '荣誉与奖励',
    '荣誉奖励',
  ]);

  for (const raw of lines) {
    const line = raw.trim();
    if (!line || /^---+$/.test(line)) continue;
    if (/^#\s*中智推荐候选人报告/.test(line)) continue;

    // Extract top meta lines before first section
    if (!currentSection) {
      const dirM = line.match(/^(?:\*\*)?推荐方向(?:\*\*)?[：:]\s*(.+)$/);
      if (dirM) {
        meta.direction = dirM[1].trim();
        continue;
      }
      const birthM = line.match(/^(?:\*\*)?出生年月(?:\*\*)?[：:]\s*(.+)$/);
      if (birthM) {
        meta.birthText = birthM[1].trim();
        continue;
      }
      const originM = line.match(/^(?:\*\*)?来源国家\/地区(?:\*\*)?[：:]\s*(.+)$/);
      if (originM) {
        meta.originText = originM[1].trim();
        continue;
      }
      const refM = line.match(/^(?:\*\*)?Ref(?:\*\*)?[：:]\s*(.+)$/i);
      if (refM) {
        meta.refCode = refM[1].trim();
        continue;
      }
    }

    const h2 = line.match(/^#{1,2}\s+(.+)$/);
    if (h2) {
      const heading = h2[1].replace(/\*\*/g, '').replace(/^[一二三四五六七八九十\d]+[、.．\s]+/, '').trim();
      currentSection = heading;
      if (!sections.has(heading)) {
        sections.set(heading, []);
        orderedSectionNames.push(heading);
      }
      continue;
    }

    if (knownHeadings.has(line.replace(/\*\*/g, '').trim())) {
      const heading = line.replace(/\*\*/g, '').trim();
      currentSection = heading;
      if (!sections.has(heading)) {
        sections.set(heading, []);
        orderedSectionNames.push(heading);
      }
      continue;
    }

    if (currentSection) {
      sections.get(currentSection)!.push(line);
    }
  }

  const isStructuredCiic =
    sections.has('候选人简评') ||
    sections.has('个人信息') ||
    sections.has('教育背景') ||
    sections.has('工作履历') ||
    sections.has('项目经历');

  return { meta, sections, orderedSectionNames, isStructuredCiic };
}

function renderSectionLinesToCiicXml(sectionName: string, lines: string[]): string[] {
  const xmlParts: string[] = [];
  let itemNum = 1;

  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;

    // Entry header like "### 2023.05 - 2023.09 | 香港中文大学 | 研究助理"
    if (/^#{3,4}\s+/.test(line)) {
      const clean = line.replace(/^#{3,4}\s+/, '').replace(/\*\*/g, '').trim();
      const parts = clean.split(/\s*\|\s*/).filter(Boolean);
      xmlParts.push(ciicUnderlinedEntryHeaderXml(parts.length > 0 ? parts : [clean]));
      itemNum = 1;
      continue;
    }

    // Sub-labels like "工作内容：" / "项目描述：" / "项目内容："
    const subLabelMatch = line.match(/^(?:\*\*)?(工作内容|项目描述|项目内容)(?:\*\*)?([：:])\s*(.*)$/);
    if (subLabelMatch) {
      xmlParts.push(ciicBodyParagraphXml(`${subLabelMatch[1]}${subLabelMatch[2]}`, { bold: true, spaceAfter: 40 }));
      if (subLabelMatch[3].trim()) {
        xmlParts.push(ciicBodyParagraphXml(subLabelMatch[3].trim(), { indentFirstLine: true }));
      }
      itemNum = 1;
      continue;
    }

    // Education lines: "2023 - 至今 | 伦敦大学学院 (QS:9) / 计算机科学 / 博士"
    if (sectionName === '教育背景') {
      const clean = line.replace(/^[-*•\d.、\s]+/, '').replace(/`/g, '').trim();
      const eduSplit = clean.split(/\s*\|\s*/);
      if (eduSplit.length >= 2) {
        xmlParts.push(ciicBodyParagraphXml(`${eduSplit[0]}    ${eduSplit.slice(1).join(' / ')}`));
      } else {
        xmlParts.push(ciicBodyParagraphXml(clean));
      }
      continue;
    }

    // Personal info KV lines
    if (sectionName === '个人信息') {
      const clean = line.replace(/^[-*•]\s*/, '').replace(/\*\*/g, '').trim();
      xmlParts.push(ciicBodyParagraphXml(clean));
      continue;
    }

    // Numbered / bulleted items
    if (/^(?:\d+[.、．]|[-*•])\s+/.test(line)) {
      const clean = line.replace(/^(?:\d+[.、．]|[-*•])\s+/, '').trim();
      xmlParts.push(ciicNumberedParagraphXml(itemNum++, clean));
      continue;
    }

    // Regular paragraph
    xmlParts.push(ciicBodyParagraphXml(line, { indentFirstLine: sectionName === '项目经历' }));
  }

  return xmlParts;
}

function renderCiicDocx(params: {
  candidate: Record<string, any>;
  demand: Record<string, any>;
  vars: Record<string, string>;
  blindMode: boolean;
  refCode: string;
}): Buffer {
  const { candidate, demand, vars, blindMode, refCode } = params;
  const masterPath = path.join(ROOT_DIR, 'server', 'assets', 'ciic-template.docx');
  if (!fs.existsSync(masterPath)) {
    throw new Error('中智 CIIC 标准报告母版文件缺失 (server/assets/ciic-template.docx)');
  }

  const zip = new PizZip(fs.readFileSync(masterPath));
  const docFile = zip.file('word/document.xml');
  if (!docFile) {
    throw new Error('中智 CIIC 母版 word/document.xml 损坏');
  }

  const originalXml = docFile.asText();
  const bodyStartIdx = originalXml.indexOf('<w:body>');
  const sectStartIdx = originalXml.lastIndexOf('<w:sectPr');
  if (bodyStartIdx < 0 || sectStartIdx < 0) {
    throw new Error('中智 CIIC 母版结构解析失败');
  }

  const parsed = parseCiicReportMarkdown(vars.report_content || '');
  const effectiveAge = computeEffectiveAge(candidate.age, candidate.birth_year);
  const direction =
    parsed.meta.direction ||
    String(demand.job_title || '').trim() ||
    String(demand.directions || '').split(/[、，,;/；\n]/)[0]?.trim() ||
    '核心岗位';
  const birthText =
    parsed.meta.birthText ||
    (candidate.birth_year ? `${candidate.birth_year}年` : effectiveAge != null ? `约${new Date().getFullYear() - effectiveAge}年` : '待补充');
  const originText =
    parsed.meta.originText ||
    (candidate.overseas_years && Number(candidate.overseas_years) > 0
      ? `海外（${candidate.location || '待补充'}）`
      : candidate.location || '中国');
  const effectiveRef = parsed.meta.refCode || refCode;
  const candidateLabel = formatCiicCandidateDisplayName(candidate, blindMode);

  const bodyParts: string[] = [];

  // 1. Main Title
  bodyParts.push(
    `<w:p><w:pPr><w:spacing w:before="120" w:after="160" w:line="360" w:lineRule="auto"/><w:ind w:right="210"/><w:jc w:val="center"/></w:pPr>${ciicRunXml('中智推荐候选人报告', { bold: true, size: 28 })}</w:p>`
  );

  // Blind mode notice if enabled
  if (blindMode) {
    bodyParts.push(
      ciicBodyParagraphXml(
        '【盲推脱敏版】本报告已隐去候选人真实姓名、联系方式及现任职机构全称；确认面试意向后提供完整实名资料。',
        { bold: true, color: '92400E', spaceAfter: 100 }
      )
    );
  }

  // 2. Top 2-column Metadata Table + Ref line
  bodyParts.push(
    ciicTopMetaTableXml({
      candidateLabel,
      direction,
      birthText,
      originText,
    })
  );
  bodyParts.push(ciicBodyParagraphXml(`Ref：${effectiveRef}`, { spaceAfter: 120 }));

  const noAiComment = Boolean(demand.no_ai_comment);

  if (parsed.isStructuredCiic) {
    // Render sections parsed from CIIC-structured Markdown
    for (const secName of parsed.orderedSectionNames) {
      const secLines = parsed.sections.get(secName) || [];
      if (secLines.length === 0) continue;
      bodyParts.push(ciicSectionHeadingXml(secName));
      if (secName === '候选人简评' && noAiComment) {
        const selfText =
          vars.candidate_self_comment || '【请填入候选人原始自评，本客户明确禁止 AI 生成或改写评述】';
        for (const ln of selfText.split('\n').filter((s) => s.trim())) {
          bodyParts.push(ciicBodyParagraphXml(ln.trim()));
        }
      } else {
        bodyParts.push(...renderSectionLinesToCiicXml(secName, secLines));
      }
      bodyParts.push(ciicEmptyParagraphXml());
    }

    // If no_ai_comment has custom self-comment and no 候选人简评 section existed, append it
    if (noAiComment && !parsed.sections.has('候选人简评')) {
      bodyParts.push(ciicSectionHeadingXml('候选人原始自评'));
      bodyParts.push(
        ciicBodyParagraphXml(
          vars.candidate_self_comment || '【请填入候选人原始自评，本客户明确禁止 AI 生成或改写评述】'
        )
      );
    }
  } else {
    // Auto-assemble full CIIC standard report from structured candidate profile + optional freeform report_content
    bodyParts.push(ciicSectionHeadingXml('候选人简评'));
    if (noAiComment) {
      bodyParts.push(
        ciicBodyParagraphXml(
          vars.candidate_self_comment || '【请填入候选人原始自评，本客户明确禁止 AI 生成或改写评述】'
        )
      );
    } else {
      const schoolTags = parseJsonArray(candidate.school_tags);
      const skills = parseJsonArray(candidate.skills);
      const briefItems: string[] = [];
      briefItems.push(
        `教育背景：${[candidate.university, schoolTags.length ? `(${schoolTags.join('/')})` : '', candidate.highest_degree].filter(Boolean).join(' ') || '详见教育背景'}。`
      );
      if (candidate.current_company || candidate.current_title || candidate.summary) {
        briefItems.push(
          `工作背景：${[candidate.current_company, candidate.current_title].filter(Boolean).join(' · ')}${candidate.summary ? `；${candidate.summary}` : ''}`
        );
      }
      if (skills.length > 0) {
        briefItems.push(`技术擅长：${skills.join('、')}。`);
      }
      if (vars.report_content) {
        const extraLines = vars.report_content
          .replace(/\r\n/g, '\n')
          .split('\n')
          .map((l) => l.replace(/^#+\s*/, '').trim())
          .filter(Boolean);
        briefItems.push(...extraLines.slice(0, 6));
      }
      briefItems.forEach((item, idx) => {
        bodyParts.push(ciicNumberedParagraphXml(idx + 1, item));
      });
    }
    bodyParts.push(ciicEmptyParagraphXml());

    // 个人信息
    bodyParts.push(ciicSectionHeadingXml('个人信息'));
    const personalLines = [
      '籍    贯：待补充',
      '婚育状况：待补充',
      '政治面貌：待补充',
      `期望地点：${vars.location || '待确认'}`,
      '目前薪酬：待确认',
      `期望薪酬：${vars.expected_salary || '薪酬可谈'}`,
      '看新机会原因：寻求更契合的长期发展平台与核心研发机会。',
    ];
    for (const pl of personalLines) {
      bodyParts.push(ciicBodyParagraphXml(pl));
    }
    bodyParts.push(ciicEmptyParagraphXml());

    // 教育背景
    bodyParts.push(ciicSectionHeadingXml('教育背景'));
    const eduHistory = parseEducationHistory(candidate.education_history);
    if (eduHistory.length > 0) {
      for (const ed of eduHistory) {
        const period =
          ed.start_year || ed.end_year ? `${ed.start_year || ''} - ${ed.end_year || '至今'}` : '教育经历';
        const detail = [ed.school, ed.major, ed.degree].filter(Boolean).join(' / ');
        bodyParts.push(ciicBodyParagraphXml(`${period}    ${detail}`));
      }
    } else {
      for (const ln of formatEducationLines(candidate)) {
        bodyParts.push(ciicBodyParagraphXml(ln));
      }
    }
    bodyParts.push(ciicEmptyParagraphXml());

    // 工作履历
    const workList = sanitizeWorkExperience(parseExperienceArray(candidate.work_experience));
    if (workList.length > 0) {
      bodyParts.push(ciicSectionHeadingXml('工作履历'));
      for (const w of workList) {
        const period = [w.start_date, w.end_date].filter(Boolean).join(' - ') || '工作经历';
        bodyParts.push(ciicUnderlinedEntryHeaderXml([period, w.company, w.title]));
        if (w.description) {
          bodyParts.push(ciicBodyParagraphXml('工作内容：', { bold: true, spaceAfter: 40 }));
          const descLines = w.description
            .split(/\n+/)
            .map((s) => s.trim())
            .filter(Boolean);
          descLines.forEach((dl, idx) => {
            bodyParts.push(ciicNumberedParagraphXml(idx + 1, dl));
          });
        }
      }
      bodyParts.push(ciicEmptyParagraphXml());
    }

    // 项目经历
    const projectList = sanitizeProjectExperience(parseExperienceArray(candidate.project_experience));
    if (projectList.length > 0) {
      bodyParts.push(ciicSectionHeadingXml('项目经历'));
      for (const p of projectList) {
        const period = [p.start_date, p.end_date].filter(Boolean).join(' - ') || '项目经历';
        bodyParts.push(ciicUnderlinedEntryHeaderXml([period, p.name, p.role || '']));
        if (p.description) {
          bodyParts.push(ciicBodyParagraphXml('项目内容：', { bold: true, spaceAfter: 40 }));
          const descLines = p.description
            .split(/\n+/)
            .map((s) => s.trim())
            .filter(Boolean);
          descLines.forEach((dl, idx) => {
            bodyParts.push(ciicNumberedParagraphXml(idx + 1, dl));
          });
        }
      }
      bodyParts.push(ciicEmptyParagraphXml());
    }

    // 科研经历
    const researchList = sanitizeResearchExperience(parseExperienceArray(candidate.research_experience));
    if (researchList.length > 0) {
      bodyParts.push(ciicSectionHeadingXml('科研经历'));
      for (const r of researchList) {
        const period = [r.start_date, r.end_date].filter(Boolean).join(' - ') || '科研经历';
        bodyParts.push(ciicUnderlinedEntryHeaderXml([period, r.institution || '', r.title, r.role || '']));
        if (r.description) {
          r.description
            .split(/\n+/)
            .map((s) => s.trim())
            .filter(Boolean)
            .forEach((dl, idx) => bodyParts.push(ciicNumberedParagraphXml(idx + 1, dl)));
        }
      }
      bodyParts.push(ciicEmptyParagraphXml());
    }

    // 论文成果
    const pubList = sanitizeStringList(parseExperienceArray(candidate.publications), 40, 320);
    if (pubList.length > 0) {
      bodyParts.push(ciicSectionHeadingXml('论文成果'));
      pubList.forEach((pub, idx) => bodyParts.push(ciicNumberedParagraphXml(idx + 1, pub)));
      bodyParts.push(ciicEmptyParagraphXml());
    }

    // 资格证书与语言能力
    const certList = sanitizeStringList(parseExperienceArray(candidate.certificates), 30, 160);
    const langList = sanitizeStringList(parseExperienceArray(candidate.languages), 20, 120);
    if (certList.length > 0 || langList.length > 0) {
      bodyParts.push(ciicSectionHeadingXml('资格证书与语言能力'));
      if (certList.length > 0) {
        bodyParts.push(ciicBodyParagraphXml(`资格证书：${certList.join('、')}`, { spaceAfter: 60 }));
      }
      if (langList.length > 0) {
        bodyParts.push(ciicBodyParagraphXml(`语言能力：${langList.join('、')}`, { spaceAfter: 60 }));
      }
      bodyParts.push(ciicEmptyParagraphXml());
    }
  }

  const nextDocumentXml =
    originalXml.slice(0, bodyStartIdx + '<w:body>'.length) +
    bodyParts.join('') +
    originalXml.slice(sectStartIdx);

  zip.file('word/document.xml', nextDocumentXml);
  return zip.generate({
    type: 'nodebuffer',
    compression: 'DEFLATE',
  }) as Buffer;
}

export async function generateReportDocxBuffer(params: {
  candidate: Record<string, any>;
  demand: Record<string, any>;
  template: ReportTemplateRecord;
  blindMode?: boolean;
  reportContent?: string;
  candidateSelfComment?: string;
  recommendation?: Record<string, any> | null;
}): Promise<{
  buffer: Buffer;
  fileName: string;
  blindMode: boolean;
}> {
  const { candidate, demand, template, recommendation } = params;
  const effectiveBlindMode =
    params.blindMode !== undefined
      ? Boolean(params.blindMode)
      : Boolean(demand.is_confidential) || template.template_type === 'builtin_blind';

  const rawReportContent =
    params.reportContent !== undefined
      ? String(params.reportContent)
      : String(recommendation?.report_content || '');
  const rawSelfComment = String(params.candidateSelfComment || '');

  let effectiveCandidate = candidate;
  let effectiveReportContent = rawReportContent;
  let effectiveSelfComment = rawSelfComment;
  let maskedName: string | undefined;

  if (effectiveBlindMode) {
    const anon = anonymizeCandidateForBlindReport(candidate, rawReportContent, rawSelfComment);
    effectiveCandidate = anon.candidate;
    effectiveReportContent = anon.reportContent;
    effectiveSelfComment = anon.candidateSelfComment;
    maskedName = anon.maskedName;
  }

  const vars = buildTemplateVariables({
    candidate: effectiveCandidate,
    demand,
    blindMode: effectiveBlindMode,
    reportContent: effectiveReportContent,
    candidateSelfComment: effectiveSelfComment,
  });

  const ciicRefCode = buildCiicRefCode(candidate, demand);

  const buffer =
    template.template_type === 'custom_docx'
      ? renderCustomDocx(template.file_path, vars)
      : template.template_type === 'builtin_ciic'
        ? renderCiicDocx({
            candidate: effectiveCandidate,
            demand,
            vars,
            blindMode: effectiveBlindMode,
            refCode: ciicRefCode,
          })
        : await renderBuiltinDocx({
            templateType: template.template_type,
            vars,
            demand,
            blindMode: effectiveBlindMode,
            recommendation,
          });

  const fileName = buildReportFileName({
    candidate: effectiveCandidate,
    demand,
    blindMode: effectiveBlindMode,
    maskedName,
    templateType: template.template_type,
    refCode: ciicRefCode,
  });

  return {
    buffer,
    fileName,
    blindMode: effectiveBlindMode,
  };
}
