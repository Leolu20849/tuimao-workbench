import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import mammoth from 'mammoth';
import { callLLMJson, ChatMessage } from './llm.js';
import { EducationEntry, inferSchoolTagsFromProfile } from './universities.js';

export function getCurrentYear(now: Date = new Date()): number {
  return now.getFullYear();
}

export function getCurrentYearMonth(now: Date = new Date()): string {
  return `${now.getFullYear()}年${now.getMonth() + 1}月`;
}

export function computeEffectiveAge(
  age: number | null | undefined,
  birthYear: number | null | undefined,
  now: Date = new Date()
): number | null {
  if (typeof birthYear === 'number' && Number.isFinite(birthYear) && birthYear >= 1940 && birthYear <= now.getFullYear()) {
    return now.getFullYear() - Math.trunc(birthYear);
  }
  return typeof age === 'number' && Number.isFinite(age) ? age : null;
}

export interface ParsedDemandRow {
  category: 'non_special' | 'special';
  start_time: string;
  group_name: string;
  company_name: string;
  priority: string;
  directions: string;
  requirements: string;
  location: string;
  contact_person: string;
  notes: string;
  talent_cc: number;
  talent_bsh: number;
  talent_phd: number;
  max_age: number | null;
  min_degree: string;
  min_work_years: number | null;
  min_overseas_years: number | null;
  salary_min: number | null;
  salary_max: number | null;
  school_requirement: string;
  is_confidential: number;
  confidential_note: string;
  no_ai_comment: number;
}

export function extractHardRulesFromText(requirements: string, notes: string): {
  max_age: number | null;
  min_degree: string;
  min_work_years: number | null;
  min_overseas_years: number | null;
  salary_min: number | null;
  salary_max: number | null;
  school_requirement: string;
  is_confidential: number;
  confidential_note: string;
  no_ai_comment: number;
} {
  const combined = `${requirements || ''}\n${notes || ''}`;

  // Age limit: e.g. 40岁以下 / 不超过42岁 / 年龄40以下
  let max_age: number | null = null;
  const ageMatch = combined.match(/(?:不超过|小于|以下|以内)\s*(\d{2})\s*岁|(\d{2})\s*岁(?:以下|以内)/);
  if (ageMatch) {
    max_age = parseInt(ageMatch[1] || ageMatch[2], 10);
  }

  // Degree
  let min_degree = '';
  if (/博士后|博后|BSH/i.test(combined)) min_degree = '博士';
  else if (/博士/.test(combined)) min_degree = '博士';
  else if (/硕士/.test(combined)) min_degree = '硕士';
  else if (/本科/.test(combined)) min_degree = '本科';

  // Overseas years: e.g. 3年以上海外工作经验 / 海外科研不少于2年 / 海外连续工作满3年 / 海外2年以上
  let min_overseas_years: number | null = null;
  const overseasMatch =
    combined.match(
      /(\d+(?:\.\d+)?)\s*年(?:以上|\+|及以上)?\s*(?:连续)?海外(?:工作|科研|研发|教学|博后|博士后|留学|研究|经历|经验)?/
    ) ||
    combined.match(
      /海外(?:连续)?(?:工作|科研|研发|教学|博后|博士后|留学|研究)?(?:经历|经验|年限)?\s*(?:不少于|不低于|至少|满|需|超过|>=|≥)?\s*(\d+(?:\.\d+)?)\s*年(?:以上|\+|及以上)?/
    );
  if (overseasMatch) {
    min_overseas_years = parseFloat(overseasMatch[1]);
  }

  // Work years (avoid confusing "3年以上海外工作经验" if that was the only match? Still valid as work years if wording says 工作经验)
  let min_work_years: number | null = null;
  const yearsMatch = combined.match(/(\d+)\s*年(?:以上|\+|及以上)(?:相关|全职|产业|行业)?工作经[验历]/);
  if (yearsMatch) {
    min_work_years = parseInt(yearsMatch[1], 10);
  } else {
    const genericYearsMatch = combined.match(/(?<!海外)(\d+)\s*年(?:以上|\+|及以上)(?:工作)?经[验历]/);
    if (genericYearsMatch) {
      min_work_years = parseInt(genericYearsMatch[1], 10);
    }
  }

  // Salary range (in 万/年)
  let salary_min: number | null = null;
  let salary_max: number | null = null;
  const rangeMatch = combined.match(/(\d{2,3})\s*[-~到至]\s*(\d{2,3})\s*[万wW]/);
  if (rangeMatch) {
    salary_min = parseInt(rangeMatch[1], 10);
    salary_max = parseInt(rangeMatch[2], 10);
  } else {
    const underMatch = combined.match(/(?:年薪|薪酬|上限|不超过|以下|以内)[^\d]{0,6}(\d{2,3})\s*[万wW](?:以内|以下)/);
    if (underMatch) {
      salary_max = parseInt(underMatch[1], 10);
    }
  }

  // School requirement
  const schoolHints: string[] = [];
  const qsMatch = combined.match(/qs\s*前?\s*(\d{2,3})/i);
  if (qsMatch) schoolHints.push(`QS前${qsMatch[1]}`);
  if (/\bc9\b/i.test(combined)) schoolHints.push('C9');
  if (/985/.test(combined)) schoolHints.push('985');
  if (/211/.test(combined)) schoolHints.push('211');
  if (/海外高校|海外背景|海外博士|海外名校/.test(combined)) schoolHints.push('海外背景');
  const school_requirement = schoolHints.join(' / ');

  // Confidentiality & redlines
  const confidentialMatches: string[] = [];
  if (/保密|不可公开|不要发到公开平台|不能在招聘网站/.test(combined)) {
    confidentialMatches.push('信息保密，禁止发布至公开招聘平台');
  }
  if (/脱敏/.test(combined)) {
    confidentialMatches.push('挂招聘平台务必脱敏');
  }
  if (/不要直接转发|不要向外转发/.test(combined)) {
    confidentialMatches.push('禁止直接转发JD给候选人，仅限口头沟通');
  }

  const no_ai_comment = /评述部分不可AI|不可AI/i.test(combined) ? 1 : 0;

  return {
    max_age,
    min_degree,
    min_work_years,
    min_overseas_years,
    salary_min,
    salary_max,
    school_requirement,
    is_confidential: confidentialMatches.length > 0 ? 1 : 0,
    confidential_note: confidentialMatches.join('；'),
    no_ai_comment,
  };
}

function normalizePriority(raw: string): string {
  const s = (raw || '').trim();
  if (s.includes('重点')) return '重点关注';
  if (s.includes('停止')) return '已停止';
  if (s.includes('无反馈')) return '基本无反馈';
  if (s.includes('佛系')) return '佛系推进';
  return s || '佛系推进';
}

function isCheckedCell(val: unknown): number {
  if (val === true || val === 1 || val === '1') return 1;
  const s = String(val ?? '').trim();
  return ['☑', '✓', '√', '是', 'true', 'TRUE', 'x', 'X'].includes(s) ? 1 : 0;
}

export function parseDemandsExcel(filePath: string): ParsedDemandRow[] {
  const workbook = XLSX.readFile(filePath, { cellDates: false });
  const results: ParsedDemandRow[] = [];

  for (const sheetName of workbook.SheetNames) {
    if (sheetName.startsWith('WpsReserved')) continue;
    const sheet = workbook.Sheets[sheetName];
    if (!sheet || !sheet['!ref']) continue;

    // Expand merged cells so every cell in a merge inherits top-left value
    const merges = sheet['!merges'] || [];
    for (const m of merges) {
      const topLeftAddr = XLSX.utils.encode_cell(m.s);
      const topLeftCell = sheet[topLeftAddr];
      if (!topLeftCell) continue;
      for (let r = m.s.r; r <= m.e.r; r++) {
        for (let c = m.s.c; c <= m.e.c; c++) {
          if (r === m.s.r && c === m.s.c) continue;
          const addr = XLSX.utils.encode_cell({ r, c });
          if (!sheet[addr]) {
            sheet[addr] = { ...topLeftCell };
          }
        }
      }
    }

    const rows = XLSX.utils.sheet_to_json<any[]>(sheet, { header: 1, defval: '' });
    if (rows.length < 2) continue;

    const isSpecial =
      sheetName.includes('专项') && !sheetName.includes('非专项')
        ? true
        : String(rows[1]?.join('') || '').includes('BSH') || String(rows[0]?.join('') || '').includes('需求人才类型');

    if (isSpecial) {
      // Special sheet: row 0 & 1 are headers, data starts at row 2
      for (let i = 2; i < rows.length; i++) {
        const r = rows[i];
        const company = String(r[2] ?? '').trim();
        if (!company) continue;
        const groupName = String(r[0] ?? '').trim();
        const startTime = String(r[1] ?? '').trim();
        const cc = isCheckedCell(r[3]);
        const bsh = isCheckedCell(r[4]);
        const phd = isCheckedCell(r[5]);
        const priority = normalizePriority(String(r[6] ?? ''));
        const directions = String(r[7] ?? '').trim();
        const location = String(r[8] ?? '').trim();
        const contact = String(r[9] ?? '').trim();
        const requirements = String(r[10] ?? '').trim();
        const noteParts = [String(r[11] ?? '').trim(), String(r[12] ?? '').trim()]
          .filter((v) => v && !v.startsWith('#NAME'));
        const notes = noteParts.join('\n');

        const rules = extractHardRulesFromText(requirements, notes);
        results.push({
          category: 'special',
          start_time: startTime,
          group_name: groupName === '/' ? '' : groupName,
          company_name: company,
          priority,
          directions,
          requirements,
          location,
          contact_person: contact,
          notes,
          talent_cc: cc,
          talent_bsh: bsh,
          talent_phd: phd,
          ...rules,
        });
      }
    } else {
      // Non-special sheet: row 0 is header, data starts at row 1
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const company = String(r[3] ?? '').trim();
        if (!company) continue;
        const startTime = String(r[0] ?? '').trim();
        const groupName = String(r[1] ?? '').trim();
        const priority = normalizePriority(String(r[2] ?? ''));
        const directions = String(r[4] ?? '').trim();
        const docRef = String(r[5] ?? '').trim();
        const requirements = String(r[6] ?? '').trim();
        const location = String(r[7] ?? '').trim();
        const contact = String(r[8] ?? '').trim();
        const rawNote = String(r[9] ?? '').trim();
        const noteParts = [
          rawNote && !rawNote.startsWith('#NAME') ? rawNote : '',
          docRef ? `原台账附件参考：${docRef}` : '',
        ].filter(Boolean);
        const notes = noteParts.join('\n');

        const rules = extractHardRulesFromText(requirements, notes);
        results.push({
          category: 'non_special',
          start_time: startTime,
          group_name: groupName === '/' ? '' : groupName,
          company_name: company,
          priority,
          directions,
          requirements,
          location,
          contact_person: contact,
          notes,
          talent_cc: 0,
          talent_bsh: 0,
          talent_phd: 0,
          ...rules,
        });
      }
    }
  }

  return results;
}

export async function extractTextFromFile(filePath: string, mimeType = ''): Promise<{
  text: string;
  isImage: boolean;
  imageDataUrl?: string;
}> {
  const ext = path.extname(filePath).toLowerCase();
  const isImage =
    mimeType.startsWith('image/') || ['.png', '.jpg', '.jpeg', '.webp', '.gif'].includes(ext);

  if (isImage) {
    const buf = fs.readFileSync(filePath);
    const mime =
      mimeType && mimeType.startsWith('image/')
        ? mimeType
        : ext === '.png'
          ? 'image/png'
          : ext === '.webp'
            ? 'image/webp'
            : 'image/jpeg';
    return {
      text: '',
      isImage: true,
      imageDataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    };
  }

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    // Dynamically import pdf-parse to avoid pdf-parse test file bug on module init
    const pdfParseModule = await import('pdf-parse/lib/pdf-parse.js');
    const pdfParse = pdfParseModule.default || pdfParseModule;
    const dataBuffer = fs.readFileSync(filePath);
    const pdfData = await pdfParse(dataBuffer);
    return { text: (pdfData.text || '').trim(), isImage: false };
  }

  if (ext === '.docx') {
    const res = await mammoth.extractRawText({ path: filePath });
    return { text: (res.value || '').trim(), isImage: false };
  }

  if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
    const wb = XLSX.readFile(filePath);
    const chunks: string[] = [];
    for (const name of wb.SheetNames) {
      if (name.startsWith('WpsReserved')) continue;
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
      if (csv.trim()) chunks.push(`【Sheet: ${name}】\n${csv}`);
    }
    return { text: chunks.join('\n\n').trim(), isImage: false };
  }

  // Plain text / markdown / doc fallback
  const text = fs.readFileSync(filePath, 'utf-8');
  return { text: text.trim(), isImage: false };
}

export interface ParsedCandidateResult {
  name: string;
  highest_degree: string;
  university: string;
  school_tags: string[];
  work_years: number | null;
  overseas_years: number | null;
  gender: string;
  age: number | null;
  birth_year: number | null;
  education_history: EducationEntry[];
  expected_salary_min: number | null;
  expected_salary_max: number | null;
  expected_salary_text: string;
  talent_types: string[];
  current_company: string;
  current_title: string;
  location: string;
  phone: string;
  email: string;
  wechat: string;
  skills: string[];
  summary: string;
}

function sanitizeEducationHistory(raw: unknown): EducationEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item: any) => {
      if (!item || typeof item !== 'object') return null;
      const school = String(item.school || item.university || '').trim();
      const degree = String(item.degree || '').trim();
      const major = String(item.major || '').trim();
      const startYear =
        typeof item.start_year === 'number' && Number.isFinite(item.start_year)
          ? Math.trunc(item.start_year)
          : null;
      const endYear =
        typeof item.end_year === 'number' && Number.isFinite(item.end_year)
          ? Math.trunc(item.end_year)
          : null;
      if (!school && !degree) return null;
      return { degree, school, major, start_year: startYear, end_year: endYear };
    })
    .filter(Boolean) as EducationEntry[];
}

export async function parseCandidateWithAI(input: {
  text?: string;
  imageDataUrl?: string;
  fileName?: string;
}): Promise<ParsedCandidateResult> {
  const currentYear = getCurrentYear();
  const systemPrompt = `你是资深央国企高层次人才引进猎头助理。请从候选人简历中精准提取结构化字段，严格返回合法 JSON 对象（不要输出任何额外解释）。
JSON Schema：
{
  "name": "姓名（未知填文件名前缀或待补充）",
  "highest_degree": "博士后 | 博士 | 硕士 | 本科 | 其他",
  "university": "最高学历或核心毕业院校（如有多段可写如：清华大学 / 斯坦福大学）",
  "school_tags": ["从以下标签中选取符合项：QS50, QS100, QS200, C9, 985, 211, 海外高校, 双一流"],
  "education_history": [
    {"degree": "本科 | 硕士 | 博士 | 博士后", "school": "毕业院校", "major": "专业", "start_year": 2016, "end_year": 2020}
  ],
  "work_years": 数字或null（总全职工作年限，应届博士填0）,
  "overseas_years": 数字或null（海外留学/博士后/工作年限总计，无则填0）,
  "gender": "男 | 女 | 未知",
  "birth_year": 4位出生年份整数或null（如1992，未知填null）,
  "age": 数字或null（若简历给出出生年份，请按当前年份${currentYear}年推算，未知填null）,
  "expected_salary_min": 数字或null（单位：万/年，例如40）,
  "expected_salary_max": 数字或null（单位：万/年，例如60）,
  "expected_salary_text": "如：45-60万/年 或 面议",
  "talent_types": ["判断可能适配的专项类型，可多选：CC, BSH, 应届博士, 社招"],
  "current_company": "当前或最近任职单位/院校",
  "current_title": "当前职位或头衔",
  "location": "当前所在城市/国家",
  "phone": "手机号",
  "email": "邮箱",
  "wechat": "微信号",
  "skills": ["5-10个核心技术/研究方向关键词"],
  "summary": "100字以内的高密度人才画像亮点总结（突出学历背景、核心成果、论文/产业经验）"
}`;

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];

  if (input.imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: `请解析这份候选人简历图片（文件名：${input.fileName || '简历图片'}），严格输出 JSON：` },
        { type: 'image_url', image_url: { url: input.imageDataUrl } },
      ],
    });
  } else {
    const truncated = (input.text || '').slice(0, 18000);
    messages.push({
      role: 'user',
      content: `请解析以下候选人简历文本（文件名：${input.fileName || '文本简历'}），严格输出 JSON：\n\n${truncated}`,
    });
  }

  const { data } = await callLLMJson<Partial<ParsedCandidateResult>>({
    messages,
    mode: input.imageDataUrl ? 'vision' : 'text',
    temperature: 0.1,
  });

  const university = String(data.university || '').trim();
  const educationHistory = sanitizeEducationHistory(data.education_history);
  const aiTags = Array.isArray(data.school_tags) ? data.school_tags.map(String) : [];
  const mergedSchoolTags = inferSchoolTagsFromProfile(university, educationHistory, aiTags);
  const birthYear =
    typeof data.birth_year === 'number' && Number.isFinite(data.birth_year) && data.birth_year >= 1940 && data.birth_year <= currentYear
      ? Math.trunc(data.birth_year)
      : null;
  const rawAge = typeof data.age === 'number' && Number.isFinite(data.age) ? Math.trunc(data.age) : null;
  const effectiveAge = computeEffectiveAge(rawAge, birthYear);

  return {
    name: String(data.name || input.fileName?.replace(/\.[^.]+$/, '') || '未命名候选人').trim(),
    highest_degree: String(data.highest_degree || '').trim(),
    university,
    school_tags: mergedSchoolTags,
    work_years: typeof data.work_years === 'number' ? data.work_years : null,
    overseas_years: typeof data.overseas_years === 'number' ? data.overseas_years : null,
    gender: String(data.gender || '').trim(),
    age: effectiveAge,
    birth_year: birthYear,
    education_history: educationHistory,
    expected_salary_min: typeof data.expected_salary_min === 'number' ? data.expected_salary_min : null,
    expected_salary_max: typeof data.expected_salary_max === 'number' ? data.expected_salary_max : null,
    expected_salary_text: String(data.expected_salary_text || '').trim(),
    talent_types: Array.isArray(data.talent_types) ? data.talent_types.map(String) : [],
    current_company: String(data.current_company || '').trim(),
    current_title: String(data.current_title || '').trim(),
    location: String(data.location || '').trim(),
    phone: String(data.phone || '').trim(),
    email: String(data.email || '').trim(),
    wechat: String(data.wechat || '').trim(),
    skills: Array.isArray(data.skills) ? data.skills.map(String) : [],
    summary: String(data.summary || '').trim(),
  };
}

export async function parseDemandWithAI(input: {
  text?: string;
  imageDataUrl?: string;
}): Promise<Partial<ParsedDemandRow>> {
  const defaultYearMonth = getCurrentYearMonth();
  const systemPrompt = `你是央国企高层次人才引进猎头助理。请从客户发来的微信需求文字/截图/JD文档中提取结构化需求字段，严格返回合法 JSON：
{
  "category": "special（涉及CC/BSH/博士后/应届博士/海引专项）或 non_special（普通社招/高管/非专项）",
  "start_time": "如 ${defaultYearMonth}",
  "group_name": "所属集团（如 南网集团、中广核集团等，未知留空）",
  "company_name": "具体招聘公司/研究院名称",
  "priority": "重点关注 | 佛系推进 | 基本无反馈 | 已停止（默认重点关注）",
  "directions": "招聘岗位与技术方向关键词汇总",
  "requirements": "学历、年龄、院校、工作年限、海外年限、薪酬等具体要求",
  "location": "工作地点城市",
  "contact_person": "对接人姓名（无则留空）",
  "notes": "补充备注、目标挖猎公司、保密/脱敏要求、补贴说明等",
  "talent_cc": 0或1,
  "talent_bsh": 0或1,
  "talent_phd": 0或1
}`;

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  if (input.imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: '请识别这张客户需求截图，提取结构化 JSON：' },
        { type: 'image_url', image_url: { url: input.imageDataUrl } },
      ],
    });
  } else {
    messages.push({
      role: 'user',
      content: `请解析以下客户需求文本，提取结构化 JSON：\n\n${(input.text || '').slice(0, 15000)}`,
    });
  }

  const { data } = await callLLMJson<any>({
    messages,
    mode: input.imageDataUrl ? 'vision' : 'text',
    temperature: 0.1,
  });

  const requirements = String(data.requirements || '').trim();
  const notes = String(data.notes || '').trim();
  const rules = extractHardRulesFromText(requirements, notes);

  return {
    category: data.category === 'special' ? 'special' : 'non_special',
    start_time: String(data.start_time || defaultYearMonth).trim(),
    group_name: String(data.group_name || '').trim(),
    company_name: String(data.company_name || '未命名客户').trim(),
    priority: normalizePriority(String(data.priority || '重点关注')),
    directions: String(data.directions || '').trim(),
    requirements,
    location: String(data.location || '').trim(),
    contact_person: String(data.contact_person || '').trim(),
    notes,
    talent_cc: data.talent_cc ? 1 : 0,
    talent_bsh: data.talent_bsh ? 1 : 0,
    talent_phd: data.talent_phd ? 1 : 0,
    ...rules,
  };
}

export async function parseWechatUpdateWithAI(input: {
  candidateName: string;
  currentStatus: string;
  text?: string;
  imageDataUrl?: string;
}): Promise<{
  summary: string;
  suggested_status: string;
  expected_salary_min: number | null;
  expected_salary_max: number | null;
  expected_salary_text: string;
  next_action: string;
}> {
  const systemPrompt = `你是猎头跟进助手。请阅读候选人「${input.candidateName}」（当前状态：${input.currentStatus}）的最新微信沟通记录或截图，提取最新进展，严格返回 JSON：
{
  "summary": "简明扼要的跟进纪要（时间点、核心意向、顾虑、反馈结论）",
  "suggested_status": "从以下状态中选最准确的一个：新入库 | 已触达 | 沟通中 | 已推荐 | 面试中 | 谈薪中 | Offer | 已入职 | 暂不考虑",
  "expected_salary_min": 数字或null（单位万/年，如聊到了薪资则填，否则null）,
  "expected_salary_max": 数字或null,
  "expected_salary_text": "如聊到薪资则写，否则空字符串",
  "next_action": "建议下一步动作（如：等待客户初面反馈 / 补充推荐报告）"
}`;

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  if (input.imageDataUrl) {
    messages.push({
      role: 'user',
      content: [
        { type: 'text', text: '请识别这张微信沟通截图并提取跟进状态 JSON：' },
        { type: 'image_url', image_url: { url: input.imageDataUrl } },
      ],
    });
  } else {
    messages.push({
      role: 'user',
      content: `请解析以下沟通记录并提取跟进状态 JSON：\n\n${(input.text || '').slice(0, 8000)}`,
    });
  }

  const { data } = await callLLMJson<any>({
    messages,
    mode: input.imageDataUrl ? 'vision' : 'text',
    temperature: 0.1,
  });

  return {
    summary: String(data.summary || '已记录沟通进展').trim(),
    suggested_status: String(data.suggested_status || input.currentStatus).trim(),
    expected_salary_min: typeof data.expected_salary_min === 'number' ? data.expected_salary_min : null,
    expected_salary_max: typeof data.expected_salary_max === 'number' ? data.expected_salary_max : null,
    expected_salary_text: String(data.expected_salary_text || '').trim(),
    next_action: String(data.next_action || '').trim(),
  };
}
