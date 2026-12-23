import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import XLSX from 'xlsx';
import mammoth from 'mammoth';
import { callLLMJson, ChatMessage, ChatMessagePart, getActiveProvider, getResumeParseProvider } from './llm.js';
import { EducationEntry, inferSchoolTagsFromProfile } from './universities.js';
import {
  hasExplicitCertificatesSection,
  hasExplicitLanguagesMention,
  hasExplicitProjectExperienceSection,
  hasExplicitPublicationsSection,
  hasExplicitResearchExperienceSection,
  normalizeExperienceData,
  sanitizeResearchExperience,
  sanitizeStringList,
  type ProjectExperienceEntry,
  type ResearchExperienceEntry,
  type WorkExperienceEntry,
} from '../utils/experience.js';

const execFileAsync = promisify(execFile);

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

export function normalizeDegree(raw: unknown): string {
  const s = String(raw ?? '').trim();
  if (!s) return '';
  if (/博士后|博后/.test(s)) return '博士后';
  if (/博士/.test(s)) return '博士';
  if (/硕士|研究生/.test(s)) return '硕士';
  if (/本科|学士/.test(s)) return '本科';
  return s;
}

export function parseAgeRequirement(raw: unknown): { min_age: number | null; max_age: number | null } {
  const s = String(raw ?? '').trim();
  if (!s) return { min_age: null, max_age: null };
  const range = s.match(/(\d{2})\s*周?岁?\s*[-~—至到]\s*(\d{2})\s*周?岁/);
  if (range) {
    const a = parseInt(range[1], 10);
    const b = parseInt(range[2], 10);
    if (a >= 16 && a <= 80 && b >= 16 && b <= 80) {
      return { min_age: Math.min(a, b), max_age: Math.max(a, b) };
    }
  }
  const upper =
    s.match(/(\d{2})\s*周?岁(?:以下|以内|及以下)/) || s.match(/(?:不超过|小于|不满)\s*(\d{2})\s*周?岁/);
  if (upper) {
    const n = parseInt(upper[1], 10);
    if (n >= 16 && n <= 80) return { min_age: null, max_age: n };
  }
  return { min_age: null, max_age: null };
}

export function splitLocationToProvinceCity(raw: unknown): { province: string; city: string } {
  const s = String(raw ?? '').trim();
  if (!s) return { province: '', city: '' };
  const m = s.match(/^(.{2,10}?(?:省|自治区|特别行政区))([\s·,，]*)(.+)$/);
  if (m) {
    const city = m[3].trim();
    if (city) return { province: m[1].trim(), city };
  }
  return { province: '', city: s };
}

export function joinLocationLabel(province: unknown, city: unknown): string {
  const p = String(province ?? '').trim();
  const c = String(city ?? '').trim();
  if (p && c) {
    if (p === c || c.startsWith(p)) return c;
    if (p.startsWith(c)) return p;
    return `${p}${c}`;
  }
  return p || c;
}

export const SPECIAL_DEMAND_HEADERS = [
  '所属集团',
  '招聘公司',
  '专项类型',
  '所属年份',
  '岗位名称',
  '工作地点',
  '招聘人数',
  '职责描述',
  '能力要求',
  '岗位薪酬',
  '需求方向/岗位关键词',
  '硬性要求（学历、年龄、院校、年限）',
  '备注与保密/注意事项',
  '对接人',
] as const;

export const NON_SPECIAL_DEMAND_HEADERS = [
  '所属集团',
  '招聘公司',
  '岗位名称',
  '所属年份',
  '工作地点',
  '招聘人数',
  '职责描述',
  '能力要求',
  '岗位薪酬',
  '硬性要求（学历、年龄、院校、年限）',
  '备注与保密/注意事项',
  '对接人',
] as const;

export function normalizeTalentType(raw: unknown): string {
  const s = String(raw ?? '').replace(/\s+/g, '').trim();
  if (!s) return '';
  if (/^bsh$|博士后|博后/i.test(s)) return 'BSH';
  if (/^cc青年$/i.test(s) || (/cc/i.test(s) && /青年/.test(s))) return 'CC青年';
  if (/^cc创新$/i.test(s) || (/cc/i.test(s) && /创新/.test(s))) return 'CC创新';
  if (/应届博士|应届博/i.test(s)) return '应届博士';
  if (/卓越工程师|卓越/.test(s)) return '卓越工程师';
  if (/^cc$/i.test(s)) return 'CC';
  return s;
}

export function talentTypeToFlags(talentType: string): {
  talent_cc: number;
  talent_bsh: number;
  talent_phd: number;
} {
  const s = String(talentType || '').trim();
  return {
    talent_cc: /cc/i.test(s) ? 1 : 0,
    talent_bsh: /bsh|博士后|博后/i.test(s) ? 1 : 0,
    talent_phd: /应届博士/.test(s) ? 1 : 0,
  };
}

export function extractDemandYear(demand: { demand_year?: string; start_time?: string }): string {
  const explicit = String(demand.demand_year || '').trim();
  if (explicit) return explicit;
  const start = String(demand.start_time || '').trim();
  const m = start.match(/(20\d{2})/);
  return m ? m[1] : '';
}

export function formatDemandSalaryText(demand: {
  salary_text?: string;
  salary_min?: number | null;
  salary_max?: number | null;
}): string {
  const explicit = String(demand.salary_text || '').trim();
  if (explicit) return explicit;
  if (demand.salary_min != null && demand.salary_max != null) {
    return `${demand.salary_min}-${demand.salary_max}万/年`;
  }
  if (demand.salary_min != null) return `${demand.salary_min}万/年以上`;
  if (demand.salary_max != null) return `${demand.salary_max}万/年以内`;
  return '';
}

export function formatDemandHardRequirements(demand: {
  hard_requirements_text?: string;
  min_degree?: string;
  min_age?: number | null;
  max_age?: number | null;
  school_requirement?: string;
  min_work_years?: number | null;
  min_overseas_years?: number | null;
}): string {
  const explicit = String(demand.hard_requirements_text || '').trim();
  if (explicit) return explicit;
  const parts: string[] = [];
  if (demand.min_degree) parts.push(`学历：${demand.min_degree}及以上`);
  if (demand.min_age != null && demand.max_age != null) {
    parts.push(`年龄：${demand.min_age}-${demand.max_age}岁`);
  } else if (demand.max_age != null) {
    parts.push(`年龄：${demand.max_age}岁以下`);
  } else if (demand.min_age != null) {
    parts.push(`年龄：${demand.min_age}岁以上`);
  }
  if (demand.school_requirement) parts.push(`院校：${demand.school_requirement}`);
  if (demand.min_work_years != null) parts.push(`工作年限：${demand.min_work_years}年以上`);
  if (demand.min_overseas_years != null) parts.push(`海外经历：${demand.min_overseas_years}年以上`);
  return parts.join('；');
}

export interface ParsedDemandRow {
  category: 'non_special' | 'special';
  start_time: string;
  demand_year: string;
  group_name: string;
  company_name: string;
  priority: string;
  directions: string;
  job_responsibilities: string;
  requirements: string;
  salary_text: string;
  hard_requirements_text: string;
  location: string;
  contact_person: string;
  notes: string;
  talent_cc: number;
  talent_bsh: number;
  talent_phd: number;
  talent_type: string;
  max_age: number | null;
  min_age: number | null;
  min_degree: string;
  min_work_years: number | null;
  min_overseas_years: number | null;
  salary_min: number | null;
  salary_max: number | null;
  school_requirement: string;
  is_confidential: number;
  confidential_note: string;
  no_ai_comment: number;
  direct_unit: string;
  job_title: string;
  job_level: string;
  business_field: string;
  province: string;
  city: string;
  headcount: number | null;
}

export function extractHardRulesFromText(requirements: string, notes: string): {
  max_age: number | null;
  min_age: number | null;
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

  // Age range first: e.g. 30岁至45岁 / 35-45岁
  let min_age: number | null = null;
  let max_age: number | null = null;
  const ageRangeMatch = combined.match(/(\d{2})\s*岁?\s*[-~—至到]\s*(\d{2})\s*岁/);
  if (ageRangeMatch) {
    const a = parseInt(ageRangeMatch[1], 10);
    const b = parseInt(ageRangeMatch[2], 10);
    if (a >= 16 && a <= 80 && b >= 16 && b <= 80) {
      min_age = Math.min(a, b);
      max_age = Math.max(a, b);
    }
  }
  if (max_age === null) {
    // Age limit: e.g. 40岁以下 / 不超过42岁 / 年龄40以下
    const ageMatch = combined.match(/(?:不超过|小于|以下|以内)\s*(\d{2})\s*岁|(\d{2})\s*岁(?:以下|以内)/);
    if (ageMatch) {
      max_age = parseInt(ageMatch[1] || ageMatch[2], 10);
    }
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
    min_age,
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

export function normalizePriority(raw: string): string {
  const s = (raw || '').trim();
  if (s.includes('重点')) return '重点关注';
  if (s.includes('停止')) return '已停止';
  if (s.includes('无反馈')) return '基本无反馈';
  if (s.includes('佛系')) return '佛系推进';
  return '佛系推进';
}

function numberOrNull(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value.trim());
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function isCheckedCell(val: unknown): number {
  if (val === true || val === 1 || val === '1') return 1;
  const s = String(val ?? '').trim();
  return ['☑', '✓', '√', '是', 'true', 'TRUE', 'x', 'X'].includes(s) ? 1 : 0;
}

export interface ExcelSheetParseMeta {
  sheetName: string;
  mode: 'dynamic' | 'fixed_fallback';
  category: 'non_special' | 'special';
  headerRowIndex: number | null;
  mappedColumns: Record<string, number>;
  parsedCount: number;
}

export interface ParsedDemandsExcelResult {
  rows: ParsedDemandRow[];
  warnings: string[];
  sheets: ExcelSheetParseMeta[];
}

type DemandHeaderField =
  | 'group_name'
  | 'direct_unit'
  | 'company_name'
  | 'job_title'
  | 'job_level'
  | 'business_field'
  | 'start_time'
  | 'demand_year'
  | 'priority'
  | 'directions'
  | 'job_responsibilities'
  | 'requirements'
  | 'salary_text'
  | 'hard_requirements_text'
  | 'location'
  | 'province'
  | 'city'
  | 'headcount'
  | 'min_degree'
  | 'age_range'
  | 'contact_person'
  | 'notes'
  | 'doc_ref'
  | 'talent_type'
  | 'talent_cc'
  | 'talent_bsh'
  | 'talent_phd';

const SUB_HEADER_FIELDS = new Set<DemandHeaderField>([
  'talent_cc',
  'talent_bsh',
  'talent_phd',
  'min_degree',
  'age_range',
  'requirements',
  'province',
  'city',
]);

function classifyHeaderCell(rawCell: unknown): DemandHeaderField | null {
  const s = String(rawCell ?? '').replace(/\s+/g, '').trim();
  if (!s || s.length > 32) return null;
  if (/^序号$|^编号$|^no\.?$/i.test(s)) return null;

  if (/^cc$/i.test(s) || /^cc[人才专项]*$/i.test(s)) return 'talent_cc';
  if (/^bsh$/i.test(s) || /博士后|博后/.test(s)) return 'talent_bsh';
  if (/^应届博士$|^博士$|^phd$/i.test(s)) return 'talent_phd';
  if (/^专项类型$|^需求人才类型$|^人才类型$|^引才类型$/.test(s)) return 'talent_type';

  if (/^所属年份$|^年份$|^年度$|^需求年份$/.test(s)) return 'demand_year';
  if (/^直属单位$|^直属企业$|^直属机构$/.test(s)) return 'direct_unit';
  if (/^岗位名称$|^职位名称$|^岗位$/.test(s)) return 'job_title';
  if (/^职位层级$|^岗位层级$|^职级$/.test(s)) return 'job_level';
  if (/^业务领域$|^业务板块$|^研究领域$|^所属领域$|^领域$/.test(s)) return 'business_field';
  if (/^需求人数$|^招聘人数$|^需求数量$|^人数$/.test(s)) return 'headcount';
  if (/^(?:工作地点)?[（(]?省份[)）]?$|^省$/.test(s)) return 'province';
  if (/^(?:工作地点)?[（(]?城市[)）]?$|^市$/.test(s)) return 'city';
  if (/^学历$|^最低学历$|^学历要求$|^学历条件$/.test(s)) return 'min_degree';
  if (/^年龄$|^年龄要求$|^年龄范围$|^年龄条件$/.test(s)) return 'age_range';
  if (/^职责描述$|^岗位职责$|^工作职责$|^主要职责$/.test(s)) return 'job_responsibilities';
  if (/^能力要求$|^任职资格$|^岗位能力要求$/.test(s)) return 'requirements';
  if (/^岗位薪酬$|^薪酬$|^薪资$|^薪资范围$|^薪酬范围$|^年薪$/.test(s)) return 'salary_text';
  if (/^硬性要求|^硬性条件/.test(s)) return 'hard_requirements_text';
  if (/^岗位基本条件$|^基本条件$|^岗位条件$/.test(s)) return null;

  if (/对接人|联系人|负责人|客户对接|^hr$/i.test(s)) return 'contact_person';
  if (/所属集团|客户集团|集团名称|^集团$/.test(s)) return 'group_name';
  if (/招聘公司|公司|客户名称|用人单位|招聘单位|需求单位|单位名称|企业名称|^研究院$|^客户$/.test(s)) {
    return 'company_name';
  }
  if (/启动时间|立项时间|提出时间|创建时间|^时间$|^日期$/.test(s)) return 'start_time';
  if (/优先级|关注度|推进状态|紧迫度|跟进级别|^状态$/.test(s)) return 'priority';
  if (/^其他岗位要求$|^岗位任职要求$|^任职要求$|^岗位要求$/.test(s)) return 'requirements';
  if (/需求方向|岗位关键词|^关键词$|方向|专业方向|技术方向/.test(s)) return 'directions';
  if (/要求|门槛|任职|条件|画像|资质|^jd$/i.test(s)) return 'requirements';
  if (/地点|城市|地区|工作地|^base$/i.test(s)) return 'location';
  if (/附件|原台账|文档参考/.test(s)) return 'doc_ref';
  if (/备注|说明|注意|红线|保密|公司简介|企业简介|单位简介/.test(s)) return 'notes';

  return null;
}

function detectDynamicHeaders(rows: any[][]): {
  headerRowIndex: number;
  dataStartRow: number;
  colMap: Partial<Record<DemandHeaderField, number>>;
  extraNoteCols: number[];
  extraDirectionCols: number[];
} | null {
  const maxScan = Math.min(5, rows.length);
  let best: {
    headerRowIndex: number;
    dataStartRow: number;
    colMap: Partial<Record<DemandHeaderField, number>>;
    extraNoteCols: number[];
    extraDirectionCols: number[];
    score: number;
  } | null = null;

  for (let r = 0; r < maxScan; r++) {
    const row = rows[r] || [];
    const colMap: Partial<Record<DemandHeaderField, number>> = {};
    const extraNoteCols: number[] = [];
    const extraDirectionCols: number[] = [];

    for (let c = 0; c < row.length; c++) {
      const field = classifyHeaderCell(row[c]);
      if (!field) continue;
      if (field === 'notes') {
        if (colMap.notes === undefined) colMap.notes = c;
        else extraNoteCols.push(c);
      } else if (field === 'directions') {
        if (colMap.directions === undefined) colMap.directions = c;
        else extraDirectionCols.push(c);
      } else if (colMap[field] === undefined) {
        colMap[field] = c;
      }
    }

    let dataStartRow = r + 1;
    // Check if next row is a sub-header row (e.g., CC/BSH/应届博士, or 学历/年龄/其他岗位要求 under merged 岗位基本条件)
    if (r + 1 < rows.length) {
      const nextRow = rows[r + 1] || [];
      const subMap: Partial<Record<DemandHeaderField, number>> = {};
      let subMatches = 0;
      for (let c = 0; c < nextRow.length; c++) {
        const subField = classifyHeaderCell(nextRow[c]);
        if (subField && SUB_HEADER_FIELDS.has(subField)) {
          subMap[subField] = c;
          subMatches++;
        }
      }
      if (subMatches >= 2) {
        Object.assign(colMap, subMap);
        dataStartRow = r + 2;
      }
    }

    const mappedCount = Object.keys(colMap).length;
    const hasCoreIdentity =
      colMap.company_name !== undefined ||
      (colMap.job_title !== undefined && (colMap.requirements !== undefined || colMap.directions !== undefined));
    if (hasCoreIdentity && mappedCount >= 3) {
      if (!best || mappedCount > best.score) {
        best = { headerRowIndex: r, dataStartRow, colMap, extraNoteCols, extraDirectionCols, score: mappedCount };
      }
    }
  }

  if (!best) return null;
  return {
    headerRowIndex: best.headerRowIndex,
    dataStartRow: best.dataStartRow,
    colMap: best.colMap,
    extraNoteCols: best.extraNoteCols,
    extraDirectionCols: best.extraDirectionCols,
  };
}

export function parseDemandsExcelWithMeta(filePath: string): ParsedDemandsExcelResult {
  const workbook = XLSX.readFile(filePath, { cellDates: false });
  const results: ParsedDemandRow[] = [];
  const warnings: string[] = [];
  const sheets: ExcelSheetParseMeta[] = [];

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
    if (rows.length < 2) {
      warnings.push(`工作表「${sheetName}」有效行数不足，已跳过`);
      continue;
    }

    const dynamic = detectDynamicHeaders(rows);
    const isSpecialByNameOrCells =
      sheetName.includes('专项') && !sheetName.includes('非专项')
        ? true
        : String(rows[1]?.join('') || '').includes('BSH') || String(rows[0]?.join('') || '').includes('需求人才类型');

    if (dynamic) {
      const { colMap, dataStartRow, headerRowIndex, extraNoteCols, extraDirectionCols } = dynamic;
      const isSpecial =
        isSpecialByNameOrCells ||
        colMap.talent_type !== undefined ||
        colMap.talent_cc !== undefined ||
        colMap.talent_bsh !== undefined ||
        colMap.talent_phd !== undefined;
      const category: 'special' | 'non_special' = isSpecial ? 'special' : 'non_special';
      const sheetYearMatch = sheetName.match(/(20\d{2})\s*年?/);
      const sheetFallbackYear = sheetYearMatch ? sheetYearMatch[1] : '';
      let sheetParsed = 0;
      let missingCompanyCount = 0;

      const cellStr = (r: any[], col?: number): string =>
        col !== undefined ? String(r[col] ?? '').trim() : '';
      let lastDirectUnit = '';

      for (let i = dataStartRow; i < rows.length; i++) {
        const r = rows[i] || [];
        const rawCompany = cellStr(r, colMap.company_name);
        const jobTitle = cellStr(r, colMap.job_title);
        const primaryDir = cellStr(r, colMap.directions);
        const extraDirs = extraDirectionCols.map((c) => cellStr(r, c)).filter(Boolean);
        const jobResponsibilities = cellStr(r, colMap.job_responsibilities);
        const requirements = cellStr(r, colMap.requirements);

        // Skip truly empty rows
        if (!rawCompany && !jobTitle && !primaryDir && extraDirs.length === 0 && !requirements) {
          continue;
        }
        // Skip accidental repeated header row inside sheet
        if (
          rawCompany &&
          classifyHeaderCell(rawCompany) === 'company_name' &&
          (classifyHeaderCell(primaryDir) === 'directions' ||
            classifyHeaderCell(jobTitle) === 'job_title')
        ) {
          continue;
        }

        const company = rawCompany || '待补充公司';
        if (!rawCompany) missingCompanyCount++;

        const groupName = cellStr(r, colMap.group_name);
        let directUnit = cellStr(r, colMap.direct_unit);
        if (directUnit) {
          lastDirectUnit = directUnit;
        } else if (lastDirectUnit && company.startsWith(lastDirectUnit)) {
          directUnit = lastDirectUnit;
        }
        const jobLevel = cellStr(r, colMap.job_level);
        const businessField = cellStr(r, colMap.business_field);
        const startTime = cellStr(r, colMap.start_time);
        const demandYearRaw = cellStr(r, colMap.demand_year);
        const demandYear = demandYearRaw || extractDemandYear({ start_time: startTime }) || sheetFallbackYear;
        const priority =
          colMap.priority !== undefined ? normalizePriority(cellStr(r, colMap.priority)) : '重点关注';
        const directions = Array.from(new Set([primaryDir, ...extraDirs].filter(Boolean))).join('；');
        const salaryText = cellStr(r, colMap.salary_text);
        const hardRequirementsText = cellStr(r, colMap.hard_requirements_text);
        const locationCol = cellStr(r, colMap.location);
        let province = cellStr(r, colMap.province);
        let city = cellStr(r, colMap.city);
        if (!province && !city && locationCol) {
          const split = splitLocationToProvinceCity(locationCol);
          province = split.province;
          city = split.city;
        }
        const location = locationCol || joinLocationLabel(province, city);
        const contact = cellStr(r, colMap.contact_person);
        const docRef = cellStr(r, colMap.doc_ref);
        const primaryNote = cellStr(r, colMap.notes);
        const extraNotes = extraNoteCols.map((c) => cellStr(r, c));
        const headcount = numberOrNull(cellStr(r, colMap.headcount));
        const explicitDegree = normalizeDegree(cellStr(r, colMap.min_degree));
        const ageReq = parseAgeRequirement(cellStr(r, colMap.age_range));
        const talentType = category === 'special' ? normalizeTalentType(cellStr(r, colMap.talent_type)) : '';
        const typeFlags = talentTypeToFlags(talentType);

        const noteParts = [
          primaryNote && !primaryNote.startsWith('#NAME') ? primaryNote : '',
          ...extraNotes.filter((v) => v && !v.startsWith('#NAME')),
          docRef ? `原台账附件参考：${docRef}` : '',
        ].filter(Boolean);
        const notes = noteParts.join('\n');

        const rulesSource = [hardRequirementsText, requirements, salaryText].filter(Boolean).join('\n');
        const rules = extractHardRulesFromText(rulesSource, notes);
        results.push({
          category,
          start_time: startTime || (demandYear ? `${demandYear}年` : ''),
          demand_year: demandYear,
          group_name: groupName === '/' ? '' : groupName,
          company_name: company,
          priority,
          directions,
          job_responsibilities: jobResponsibilities,
          requirements,
          salary_text: salaryText,
          hard_requirements_text: hardRequirementsText,
          location,
          contact_person: contact,
          notes,
          talent_cc:
            colMap.talent_cc !== undefined
              ? isCheckedCell(r[colMap.talent_cc])
              : typeFlags.talent_cc,
          talent_bsh:
            colMap.talent_bsh !== undefined
              ? isCheckedCell(r[colMap.talent_bsh])
              : typeFlags.talent_bsh,
          talent_phd:
            colMap.talent_phd !== undefined
              ? isCheckedCell(r[colMap.talent_phd])
              : typeFlags.talent_phd,
          talent_type: talentType,
          ...rules,
          min_degree: explicitDegree || rules.min_degree,
          min_age: ageReq.min_age ?? rules.min_age,
          max_age: ageReq.max_age ?? rules.max_age,
          direct_unit: directUnit,
          job_title: jobTitle,
          job_level: jobLevel,
          business_field: businessField,
          province,
          city,
          headcount,
        });
        sheetParsed++;
      }

      if (missingCompanyCount > 0) {
        warnings.push(
          `工作表「${sheetName}」中有 ${missingCompanyCount} 行未填写「公司名称」，已暂填为「待补充公司」，导入后可在职位详情中补全`
        );
      }

      const mappedColumns: Record<string, number> = {};
      for (const [k, v] of Object.entries(colMap)) {
        if (v !== undefined) mappedColumns[k] = v;
      }
      sheets.push({
        sheetName,
        mode: 'dynamic',
        category,
        headerRowIndex,
        mappedColumns,
        parsedCount: sheetParsed,
      });
      continue;
    }

    // Legacy fixed-column fallback when header keywords are not recognized
    warnings.push(`工作表「${sheetName}」未识别到标准表头列名，已回退使用默认固定列顺序解析`);
    let sheetParsed = 0;

    if (isSpecialByNameOrCells) {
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
          demand_year: extractDemandYear({ start_time: startTime }),
          group_name: groupName === '/' ? '' : groupName,
          company_name: company,
          priority,
          directions,
          job_responsibilities: '',
          requirements,
          salary_text: '',
          hard_requirements_text: '',
          location,
          contact_person: contact,
          notes,
          talent_cc: cc,
          talent_bsh: bsh,
          talent_phd: phd,
          talent_type: bsh ? 'BSH' : cc ? 'CC' : phd ? '应届博士' : '',
          ...rules,
          direct_unit: '',
          job_title: '',
          job_level: '',
          business_field: '',
          province: '',
          city: '',
          headcount: null,
        });
        sheetParsed++;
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
          demand_year: extractDemandYear({ start_time: startTime }),
          group_name: groupName === '/' ? '' : groupName,
          company_name: company,
          priority,
          directions,
          job_responsibilities: '',
          requirements,
          salary_text: '',
          hard_requirements_text: '',
          location,
          contact_person: contact,
          notes,
          talent_cc: 0,
          talent_bsh: 0,
          talent_phd: 0,
          talent_type: '',
          ...rules,
          direct_unit: '',
          job_title: '',
          job_level: '',
          business_field: '',
          province: '',
          city: '',
          headcount: null,
        });
        sheetParsed++;
      }
    }

    sheets.push({
      sheetName,
      mode: 'fixed_fallback',
      category: isSpecialByNameOrCells ? 'special' : 'non_special',
      headerRowIndex: null,
      mappedColumns: {},
      parsedCount: sheetParsed,
    });
  }

  return { rows: results, warnings, sheets };
}

export function parseDemandsExcel(filePath: string): ParsedDemandRow[] {
  return parseDemandsExcelWithMeta(filePath).rows;
}

export async function renderPdfFirstPageToPngDataUrl(filePath: string): Promise<string | null> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-pdf-ocr-'));
  try {
    const readGeneratedPng = (): string | null => {
      const files = fs.readdirSync(tmpDir).filter((f) => f.toLowerCase().endsWith('.png'));
      for (const f of files) {
        const full = path.join(tmpDir, f);
        try {
          const stat = fs.statSync(full);
          if (stat.isFile() && stat.size > 0) {
            const buf = fs.readFileSync(full);
            return `data:image/png;base64,${buf.toString('base64')}`;
          }
        } catch {}
      }
      return null;
    };

    // Strategy 1: macOS native QuickLook thumbnail renderer (zero third-party dependency)
    if (process.platform === 'darwin') {
      try {
        await execFileAsync('qlmanage', ['-t', '-s', '1600', '-o', tmpDir, filePath], {
          timeout: 15_000,
          maxBuffer: 5 * 1024 * 1024,
        });
        const png = readGeneratedPng();
        if (png) return png;
      } catch {
        // try next renderer
      }
    }

    // Strategy 2: poppler pdftoppm if installed
    try {
      const outPrefix = path.join(tmpDir, 'page');
      await execFileAsync('pdftoppm', ['-png', '-f', '1', '-l', '1', '-r', '150', filePath, outPrefix], {
        timeout: 15_000,
        maxBuffer: 5 * 1024 * 1024,
      });
      const png = readGeneratedPng();
      if (png) return png;
    } catch {
      // try next renderer
    }

    // Strategy 3: macOS sips PDF -> PNG fallback
    if (process.platform === 'darwin') {
      try {
        const outPng = path.join(tmpDir, 'sips-page.png');
        await execFileAsync('sips', ['-s', 'format', 'png', filePath, '--out', outPng], {
          timeout: 15_000,
          maxBuffer: 5 * 1024 * 1024,
        });
        const png = readGeneratedPng();
        if (png) return png;
      } catch {
        // ignore
      }
    }

    return null;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function renderPdfPagesToPngDataUrls(filePath: string, maxPages = 4): Promise<string[]> {
  const limit = Math.max(1, Math.min(8, Math.trunc(maxPages) || 4));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-pdf-ocr-pages-'));
  try {
    try {
      const outPrefix = path.join(tmpDir, 'page');
      await execFileAsync(
        'pdftoppm',
        ['-png', '-f', '1', '-l', String(limit), '-r', '150', filePath, outPrefix],
        { timeout: 30_000, maxBuffer: 20 * 1024 * 1024 }
      );
      const files = fs
        .readdirSync(tmpDir)
        .filter((f) => f.toLowerCase().endsWith('.png'))
        .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
      const urls: string[] = [];
      for (const f of files) {
        try {
          const full = path.join(tmpDir, f);
          const stat = fs.statSync(full);
          if (stat.isFile() && stat.size > 0) {
            urls.push(`data:image/png;base64,${fs.readFileSync(full).toString('base64')}`);
          }
        } catch {}
      }
      if (urls.length > 0) return urls;
    } catch {
      // fall back to single-page renderers
    }
    const single = await renderPdfFirstPageToPngDataUrl(filePath);
    return single ? [single] : [];
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export async function extractTextFromFile(filePath: string, mimeType = ''): Promise<{
  text: string;
  isImage: boolean;
  imageDataUrl?: string;
  imageDataUrls?: string[];
  ocrFallback?: boolean;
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
      ocrFallback: false,
    };
  }

  if (ext === '.pdf' || mimeType === 'application/pdf') {
    // Dynamically import pdf-parse to avoid pdf-parse test file bug on module init
    const pdfParseModule = await import('pdf-parse/lib/pdf-parse.js');
    const pdfParse = pdfParseModule.default || pdfParseModule;
    const dataBuffer = fs.readFileSync(filePath);
    const pdfData = await pdfParse(dataBuffer);
    const extractedText = (pdfData.text || '').trim();
    const nonWhitespaceLen = extractedText.replace(/\s+/g, '').length;

    // Scanned/image-only PDF fallback: render pages to PNG for multimodal vision model
    if (nonWhitespaceLen < 80) {
      const pngDataUrls = await renderPdfPagesToPngDataUrls(filePath, 4);
      if (pngDataUrls.length > 0) {
        return {
          text: extractedText,
          isImage: true,
          imageDataUrl: pngDataUrls[0],
          imageDataUrls: pngDataUrls,
          ocrFallback: true,
        };
      }
    }

    return { text: extractedText, isImage: false, ocrFallback: false };
  }

  if (ext === '.doc' || mimeType === 'application/msword') {
    if (process.platform !== 'darwin') {
      throw new Error('当前系统不支持直接解析旧版 .doc 二进制 Word 文件，请先另存为 .docx 或 PDF 后重新上传');
    }
    // Validate magic bytes: real .doc is OLE2 (D0 CF 11 E0), RTF ({\rtf), DOCX/ZIP (PK), or HTML/XML (<)
    const head = fs.readFileSync(filePath).subarray(0, 16);
    const isOle2 =
      head.length >= 4 && head[0] === 0xd0 && head[1] === 0xcf && head[2] === 0x11 && head[3] === 0xe0;
    const headAscii = head.toString('utf-8').trimStart();
    const isRtfOrHtmlOrZip =
      headAscii.startsWith('{\\rtf') ||
      headAscii.startsWith('<') ||
      (head.length >= 2 && head[0] === 0x50 && head[1] === 0x4b);
    if (!isOle2 && !isRtfOrHtmlOrZip) {
      throw new Error('旧版 .doc 文件格式无效或已损坏，请确认文件完整或在 Word/WPS 中另存为 .docx 后重试');
    }
    try {
      const { stdout } = await execFileAsync('/usr/bin/textutil', ['-convert', 'txt', '-stdout', filePath], {
        timeout: 30_000,
        maxBuffer: 20 * 1024 * 1024,
      });
      return { text: String(stdout || '').trim(), isImage: false, ocrFallback: false };
    } catch (err: any) {
      throw new Error(
        `旧版 .doc 文件转换失败，请检查文件是否损坏或在 Word/WPS 中另存为 .docx 后重试（${err?.message || 'textutil 执行失败'}）`
      );
    }
  }

  if (ext === '.docx') {
    const res = await mammoth.extractRawText({ path: filePath });
    return { text: (res.value || '').trim(), isImage: false, ocrFallback: false };
  }

  if (ext === '.xlsx' || ext === '.xls' || ext === '.csv') {
    const wb = XLSX.readFile(filePath);
    const chunks: string[] = [];
    for (const name of wb.SheetNames) {
      if (name.startsWith('WpsReserved')) continue;
      const csv = XLSX.utils.sheet_to_csv(wb.Sheets[name]);
      if (csv.trim()) chunks.push(`【Sheet: ${name}】\n${csv}`);
    }
    return { text: chunks.join('\n\n').trim(), isImage: false, ocrFallback: false };
  }

  // Plain text / markdown fallback
  const text = fs.readFileSync(filePath, 'utf-8');
  return { text: text.trim(), isImage: false, ocrFallback: false };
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
  work_experience: WorkExperienceEntry[];
  project_experience: ProjectExperienceEntry[];
  research_experience: ResearchExperienceEntry[];
  publications: string[];
  certificates: string[];
  languages: string[];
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

export async function parseCandidateWithAI(input: {
  text?: string;
  imageDataUrl?: string;
  imageDataUrls?: string[];
  fileName?: string;
  sourceUrl?: string;
  pageTitle?: string;
  isWebPage?: boolean;
  providerId?: string;
}): Promise<ParsedCandidateResult> {
  const currentYear = getCurrentYear();
  const imageUrls = (() => {
    const list = [
      ...(Array.isArray(input.imageDataUrls) ? input.imageDataUrls : []),
      input.imageDataUrl || '',
    ].filter((u) => typeof u === 'string' && u.trim());
    return Array.from(new Set(list)).slice(0, 4);
  })();
  const webNoiseRule = input.isWebPage
    ? `\n9. 该输入来自浏览器网页（可能是招聘平台、领英、高校学者主页、GitHub、在线文档或网页多屏截图）。请务必自动忽略导航栏、侧边栏推荐（如“相似牛人/其他人也在看/People also viewed/推荐人选”）、页脚、按钮提示与广告，只提取页面主体目标候选人的信息；若某字段页面中未出现请留空或 null，严禁编造。\n10. 为加快提取速度，请直接输出紧凑合法 JSON（不要输出思考过程或长段分析），单段经历 description 精炼到 120 字以内，只留核心职责、技术栈与量化结果。`
    : '';
  const systemPrompt = `你是资深央国企高层次人才引进猎头助理。请从候选人简历中完整、精准地提取结构化字段，严格返回合法 JSON 对象（不要输出任何额外解释）。
重要要求：
1. 仅忠实提取简历原文中明确存在的教育经历、工作经历和项目经历，不得遗漏或合并多段经历；按时间顺序逐段列出，严禁编造或跨板块拆改。
2. 博士后（含 Postdoc/博后）属于工作经历，严禁写入 education_history，必须写入 work_experience（title 填“博士后”，company 填设站单位/高校，description 填写研究方向与成果）。
3. work_experience 必须覆盖所有任职单位与岗位（含全职、实习、博士后、科研助理等），不要把不同公司合并成一段。
4. project_experience 严格限制：只有当简历原文中明确设有独立的项目/课题板块（如“项目经历”“项目经验”“科研项目”“代表性项目”“Project Experience”等）时，才提取其中列出的项目条目；若简历只有“工作经历”而未单独写出项目经历板块，必须返回空数组 []，严禁把工作经历中的职责要点、业务模块、“项目背景：”或项目制工作内容强行拆解/改写为 project_experience！
5. research_experience / publications / certificates / languages 同样遵循“原文有才提，没有必须返回 []”铁律：
   - research_experience：仅当简历明确有独立“科研经历/研究经历/学术经历/实验室经历”板块时提取；
   - publications：仅当简历明确列出论文/发表/代表作/学术成果/期刊会议条目时提取（每条字符串尽量保留年份、期刊/会议、作者位次与标题）；
   - certificates：仅当简历明确列出“资格证书/职业资格/执业证书/荣誉证书”时提取（如 CPA、PMP、一级建造师、证券从业等）；
   - languages：仅当简历明确写出“语言能力/外语水平/英语四六级/雅思/托福/JLPT/俄语日常工作语言”等语种与熟练度时提取；
   - skills：完整保留简历“我的技能 / 专业技能 / 技能特长 / 技术栈”中列出的技能标签（可补充原文高频核心技术关键词，控制在 5-15 个）。
6. 时间字段统一使用 "YYYY-MM" 或 "YYYY" 字符串，未知留空字符串。
7. description 尽量保留原简历的关键成果、技术栈、量化指标，不要只写一句话概括；若简历原文较长可精炼但不得丢失关键信息。
8. 若简历文本被分段或跨页，请综合全文提取，不要只看开头。
9. 每段经历的 description 精炼保留关键成果、技术栈与量化指标（单段控制在 260 字以内），确保 JSON 严格闭合完整，避免因输出过长被截断。${webNoiseRule}
JSON Schema：
{
  "name": "姓名（未知填文件名前缀或待补充）",
  "highest_degree": "博士后 | 博士 | 硕士 | 本科 | 其他（若最高学历为博士后，此处填博士后，但该段经历写入 work_experience）",
  "university": "最高学历或核心毕业院校（如有多段可写如：清华大学 / 斯坦福大学）",
  "school_tags": ["从以下标签中选取符合项：QS50, QS100, QS200, C9, 985, 211, 海外高校, 双一流"],
  "education_history": [
    {"degree": "本科 | 硕士 | 博士", "school": "毕业院校", "major": "专业", "start_year": 2016, "end_year": 2020}
  ],
  "work_experience": [
    {"company": "任职单位/公司/高校", "title": "职位/岗位/头衔", "start_date": "2020-07", "end_date": "2023-06（至今填“至今”）", "description": "主要职责、技术方向与核心成果（含量化数据）"}
  ],
  "project_experience": [
    {"name": "仅当简历明确有独立“项目经历/项目经验/科研项目”板块时才填写，否则外层数组必须为 []", "role": "担任角色", "start_date": "2021-01", "end_date": "2022-12", "description": "项目背景、职责、核心成果（含量化数据）"}
  ],
  "research_experience": [
    {"title": "仅当简历明确有独立“科研经历/研究经历/学术经历”板块时填写，否则 []", "institution": "实验室/高校/机构", "role": "担任角色", "start_date": "2020-09", "end_date": "2023-06", "description": "研究内容与成果"}
  ],
  "publications": ["仅当原文明确列出论文/发表/代表作时提取（如：2024 · Nature Communications · 一作 · 论文标题），否则 []"],
  "certificates": ["仅当原文明确列出资格/执业/专业证书时提取（如：PMP、注册会计师、CET-6证书以外的职业资格），否则 []"],
  "languages": ["仅当原文明确写出语言能力/考试/熟练度时提取（如：英语 · 新托福iBT 91分/工作语言），否则 []"],
  "work_years": 数字或null（总全职工作年限，应届博士填0）,
  "overseas_years": 数字或null（海外留学/博士后/工作年限总计，无则填0）,
  "gender": "男 | 女 | 未知",
  "birth_year": 4位出生年份整数或null（如1992，未知填null）,
  "age": 数字或null（若简历给出出生年份，请按当前年份${currentYear}年推算，未知填null）,
  "expected_salary_min": 数字或null（单位：万/年，例如40）,
  "expected_salary_max": 数字或null（单位：万/年，例如60）,
  "expected_salary_text": "如：45-60万/年 或 面议",
  "talent_types": ["判断可能适配的专项类型，可多选：CC, BSH, 应届博士, 卓越工程师, 社招"],
  "current_company": "当前或最近任职单位/院校",
  "current_title": "当前职位或头衔",
  "location": "当前所在城市/国家",
  "phone": "手机号",
  "email": "邮箱",
  "wechat": "微信号",
  "skills": ["完整提取“我的技能/专业技能/技能特长”标签及原文核心技术关键词（5-15个）"],
  "summary": "100字以内的高密度人才画像亮点总结（突出学历背景、核心成果、论文/产业经验）"
}`;

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  const contextMeta = [
    input.pageTitle ? `页面标题：${input.pageTitle}` : '',
    input.sourceUrl ? `页面链接：${input.sourceUrl}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  if (imageUrls.length > 0) {
    const auxText = (input.text || '').trim().slice(0, 3000);
    messages.push({
      role: 'user',
      content: [
        {
          type: 'text',
          text: `请解析以下候选人简历截图（来源：${input.fileName || '简历图片'}，共 ${imageUrls.length} 屏/页）。请综合全部画面忠实提取候选人基本信息与全部教育、工作经历；仅当画面中明确存在独立的项目经历/科研项目板块时才提取 project_experience，否则必须返回 []，严格输出 JSON。${contextMeta ? `\n${contextMeta}` : ''}${auxText ? `\n\n附带页面辅助文本（仅供参考，若含字体混淆请以截图画面为准）：\n${auxText}` : ''}`,
        },
        ...imageUrls.map((url) => ({ type: 'image_url' as const, image_url: { url } })),
      ],
    });
  } else {
    const truncated = (input.text || '').slice(0, 30000);
    messages.push({
      role: 'user',
      content: `请解析以下候选人简历文本（来源：${input.fileName || '文本简历'}），严格区分工作经历与项目经历；若原文没有独立的项目经历/科研项目板块，project_experience 必须返回 []，严格输出 JSON：${contextMeta ? `\n${contextMeta}` : ''}\n\n${truncated}`,
    });
  }

  const isVision = imageUrls.length > 0;
  const resolvedProviderId = input.providerId || (!isVision ? getResumeParseProvider()?.id : undefined);
  const { data } = await callLLMJson<Partial<ParsedCandidateResult>>({
    messages,
    mode: isVision ? 'vision' : 'text',
    providerId: resolvedProviderId,
    temperature: 0.1,
    maxTokens: 16384,
    timeoutMs: 240_000,
    scene: 'resume_parse',
  });

  const university = String(data.university || '').trim();
  const normalized = normalizeExperienceData({
    educationHistory: data.education_history,
    workExperience: data.work_experience,
    projectExperience: data.project_experience,
  });
  // Hard deterministic guard: when parsing text/OCR resumes that do NOT explicitly contain a
  // dedicated project experience section, strip any LLM-fabricated project_experience entries
  // copied out of work_experience bullets.
  const rawSourceText = String(input.text || '').trim();
  const safeProjectExperience =
    rawSourceText.length >= 50 && !hasExplicitProjectExperienceSection(rawSourceText)
      ? []
      : normalized.project_experience;
  const rawResearch = sanitizeResearchExperience(data.research_experience);
  const safeResearchExperience =
    rawSourceText.length >= 50 && !hasExplicitResearchExperienceSection(rawSourceText)
      ? []
      : rawResearch;
  const rawPublications = sanitizeStringList(data.publications, 40, 320);
  const safePublications =
    rawSourceText.length >= 50 && !hasExplicitPublicationsSection(rawSourceText)
      ? []
      : rawPublications;
  const rawCertificates = sanitizeStringList(data.certificates, 30, 160);
  const safeCertificates =
    rawSourceText.length >= 50 && !hasExplicitCertificatesSection(rawSourceText)
      ? []
      : rawCertificates;
  const rawLanguages = sanitizeStringList(data.languages, 20, 120);
  const safeLanguages =
    rawSourceText.length >= 50 && !hasExplicitLanguagesMention(rawSourceText)
      ? []
      : rawLanguages;
  const educationHistory = normalized.education_history;
  const aiTags = Array.isArray(data.school_tags) ? data.school_tags.map(String) : [];
  const mergedSchoolTags = inferSchoolTagsFromProfile(university, educationHistory, aiTags);
  const rawBirthYear = numberOrNull(data.birth_year);
  const birthYear =
    rawBirthYear !== null && rawBirthYear >= 1940 && rawBirthYear <= currentYear
      ? Math.trunc(rawBirthYear)
      : null;
  const rawAgeNum = numberOrNull(data.age);
  const rawAge = rawAgeNum !== null ? Math.trunc(rawAgeNum) : null;
  const effectiveAge = computeEffectiveAge(rawAge, birthYear);

  return {
    name: String(data.name || input.fileName?.replace(/\.[^.]+$/, '') || '未命名候选人').trim(),
    highest_degree: String(data.highest_degree || '').trim(),
    university,
    school_tags: mergedSchoolTags,
    work_years: numberOrNull(data.work_years),
    overseas_years: numberOrNull(data.overseas_years),
    gender: String(data.gender || '').trim(),
    age: effectiveAge,
    birth_year: birthYear,
    education_history: educationHistory,
    work_experience: normalized.work_experience,
    project_experience: safeProjectExperience,
    research_experience: safeResearchExperience,
    publications: safePublications,
    certificates: safeCertificates,
    languages: safeLanguages,
    expected_salary_min: numberOrNull(data.expected_salary_min),
    expected_salary_max: numberOrNull(data.expected_salary_max),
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
  const systemPrompt = `你是央国企高层次人才引进猎头助理。请从客户发来的微信需求文字/截图/JD文档中提取结构化需求字段（若内容是《高层次及“四新”领域人才引进需求调查汇总表》类的标准岗位表，也要按下列字段映射：直属单位、单位名称、岗位名称、职位层级、业务领域、专业方向、工作地点省份/城市、岗位基本条件-学历/年龄/其他岗位要求、需求人数、备注），严格返回合法 JSON：
{
  "category": "special（涉及CC/BSH/博士后/应届博士/海引专项）或 non_special（普通社招/高管/非专项）",
  "start_time": "如 ${defaultYearMonth}",
  "group_name": "所属集团（如 南网集团、中广核集团等，未知留空）",
  "direct_unit": "直属单位（如 中石化安全工程研究院有限公司，未知留空）",
  "company_name": "具体招聘公司/研究院/单位名称",
  "job_title": "岗位名称（如 专家、高级工程师，未知留空）",
  "job_level": "职位层级（如 中层技术、高层管理，未知留空）",
  "business_field": "业务领域（如 安全环保工程、新材料，未知留空）",
  "priority": "重点关注 | 佛系推进 | 基本无反馈 | 已停止（默认重点关注）",
  "directions": "专业方向 / 招聘岗位与技术方向关键词汇总",
  "requirements": "其他岗位要求（学历、年龄、院校、工作年限、海外年限、薪酬等具体要求原文）",
  "location": "工作地点（如 山东省青岛市 / 北京）",
  "province": "工作地点省份（如 山东省，未知留空）",
  "city": "工作地点城市（如 青岛市，未知留空）",
  "headcount": 数字或null（需求人数，未知填null）,
  "min_degree": "最低学历：博士后 | 博士 | 硕士 | 本科 | 其他（未知留空）",
  "min_age": 数字或null（年龄下限，如 30岁至45岁 中的30）,
  "max_age": 数字或null（年龄上限，如 30岁至45岁 中的45）,
  "contact_person": "对接人姓名（无则留空）",
  "notes": "补充备注、目标寻访公司、保密/脱敏要求、补贴说明等",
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
    scene: 'demand_parse',
  });

  const requirements = String(data.requirements || '').trim();
  const jobResponsibilities = String(data.job_responsibilities || '').trim();
  const salaryText = String(data.salary_text || '').trim();
  const hardRequirementsText = String(data.hard_requirements_text || '').trim();
  const notes = String(data.notes || '').trim();
  const rules = extractHardRulesFromText([hardRequirementsText, requirements, salaryText].filter(Boolean).join('\n'), notes);
  const province = String(data.province || '').trim();
  const city = String(data.city || '').trim();
  const explicitDegree = normalizeDegree(data.min_degree);
  const explicitMinAge = numberOrNull(data.min_age);
  const explicitMaxAge = numberOrNull(data.max_age);
  const category: 'special' | 'non_special' = data.category === 'special' ? 'special' : 'non_special';
  const talentType = category === 'special' ? normalizeTalentType(data.talent_type) : '';
  const typeFlags = talentTypeToFlags(talentType);
  const startTime = String(data.start_time || defaultYearMonth).trim();
  const demandYear = String(data.demand_year || '').trim() || extractDemandYear({ start_time: startTime }) || String(getCurrentYear());

  return {
    category,
    start_time: startTime,
    demand_year: demandYear,
    group_name: String(data.group_name || '').trim(),
    direct_unit: String(data.direct_unit || '').trim(),
    company_name: String(data.company_name || '未命名客户').trim(),
    job_title: String(data.job_title || '').trim(),
    job_level: String(data.job_level || '').trim(),
    business_field: String(data.business_field || '').trim(),
    priority: normalizePriority(String(data.priority || '重点关注')),
    directions: String(data.directions || '').trim(),
    job_responsibilities: jobResponsibilities,
    requirements,
    salary_text: salaryText,
    hard_requirements_text: hardRequirementsText,
    location: String(data.location || '').trim() || joinLocationLabel(province, city),
    province,
    city,
    headcount: numberOrNull(data.headcount),
    contact_person: String(data.contact_person || '').trim(),
    notes,
    talent_cc: Number(data.talent_cc) ? 1 : typeFlags.talent_cc,
    talent_bsh: Number(data.talent_bsh) ? 1 : typeFlags.talent_bsh,
    talent_phd: Number(data.talent_phd) ? 1 : typeFlags.talent_phd,
    talent_type: talentType,
    ...rules,
    min_degree: explicitDegree || rules.min_degree,
    min_age: explicitMinAge ?? rules.min_age,
    max_age: explicitMaxAge ?? rules.max_age,
  };
}

export function buildDemandImportTemplateXlsx(): Buffer {
  const year = String(getCurrentYear());
  const specialSample = [
    '南方电网集团',
    '南网科研院',
    'CC青年',
    year,
    '首席科学家/算电协同专家',
    '广州市',
    2,
    '1. 负责新型电力系统算电协同与液冷架构顶层设计；\n2. 牵头国家级及省部级重点科研专项申报与落地。',
    '1. 精通电力系统仿真、智算中心液冷散热或大规模优化调度算法；\n2. 在国际顶刊发表高水平论文或主导过大型工程项目。',
    '80-120万/年 + 安家费/科研启动经费',
    '算电协同、液冷架构、新型电力系统、电力电子',
    '博士学历；40岁以下；QS前100或985院校；3年以上海外科研/工作经历',
    '可选专项类型：BSH、CC青年、CC创新、应届博士、卓越工程师；如需保密请注明“保密/脱敏”',
    '张经理',
  ];
  const nonSpecialSample = [
    '中石化集团',
    '中石化安全工程研究院',
    '高级嵌入式研发专家',
    year,
    '山东省青岛市',
    1,
    '1. 负责工业智能感知装备嵌入式软硬件架构设计与核心代码开发；\n2. 指导团队完成产品从原型验证到工程化交付。',
    '1. 熟练掌握至少一种嵌入式软硬件开发技术；\n2. 主导过工业传感器或安全监测产品量产落地者优先。',
    '50-80万/年',
    '硕士及以上学历；30-45岁；985/211优先；5年以上相关研发经验',
    '如需保密或禁止AI生成评述请在此注明',
    '李经理',
  ];

  const wsSpecial = XLSX.utils.aoa_to_sheet([
    [...SPECIAL_DEMAND_HEADERS],
    specialSample,
  ]);
  wsSpecial['!cols'] = [
    { wch: 18 }, { wch: 24 }, { wch: 14 }, { wch: 10 }, { wch: 24 }, { wch: 14 }, { wch: 10 },
    { wch: 36 }, { wch: 36 }, { wch: 22 }, { wch: 28 }, { wch: 34 }, { wch: 30 }, { wch: 12 },
  ];

  const wsNonSpecial = XLSX.utils.aoa_to_sheet([
    [...NON_SPECIAL_DEMAND_HEADERS],
    nonSpecialSample,
  ]);
  wsNonSpecial['!cols'] = [
    { wch: 18 }, { wch: 24 }, { wch: 24 }, { wch: 10 }, { wch: 14 }, { wch: 10 },
    { wch: 36 }, { wch: 36 }, { wch: 20 }, { wch: 34 }, { wch: 30 }, { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsSpecial, '专项');
  XLSX.utils.book_append_sheet(wb, wsNonSpecial, '非专项');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildDemandsExportXlsx(demands: Array<Record<string, any>>): Buffer {
  const specialRows = demands
    .filter((d) => d.category === 'special')
    .map((d) => {
      const talentType =
        String(d.talent_type || '').trim() ||
        [d.talent_bsh ? 'BSH' : '', d.talent_cc ? 'CC' : '', d.talent_phd ? '应届博士' : '']
          .filter(Boolean)
          .join('/');
      const location = String(d.location || '').trim() || joinLocationLabel(d.province, d.city);
      return [
        String(d.group_name || ''),
        String(d.company_name || ''),
        talentType,
        extractDemandYear(d),
        String(d.job_title || ''),
        location,
        d.headcount ?? '',
        String(d.job_responsibilities || ''),
        String(d.requirements || ''),
        formatDemandSalaryText(d),
        String(d.directions || ''),
        formatDemandHardRequirements(d),
        String(d.notes || ''),
        String(d.contact_person || ''),
      ];
    });

  const nonSpecialRows = demands
    .filter((d) => d.category !== 'special')
    .map((d) => {
      const location = String(d.location || '').trim() || joinLocationLabel(d.province, d.city);
      return [
        String(d.group_name || ''),
        String(d.company_name || ''),
        String(d.job_title || d.directions || ''),
        extractDemandYear(d),
        location,
        d.headcount ?? '',
        String(d.job_responsibilities || ''),
        String(d.requirements || ''),
        formatDemandSalaryText(d),
        formatDemandHardRequirements(d),
        String(d.notes || ''),
        String(d.contact_person || ''),
      ];
    });

  const wsSpecial = XLSX.utils.aoa_to_sheet([[...SPECIAL_DEMAND_HEADERS], ...specialRows]);
  wsSpecial['!cols'] = [
    { wch: 18 }, { wch: 24 }, { wch: 14 }, { wch: 10 }, { wch: 24 }, { wch: 14 }, { wch: 10 },
    { wch: 36 }, { wch: 36 }, { wch: 22 }, { wch: 28 }, { wch: 34 }, { wch: 30 }, { wch: 12 },
  ];

  const wsNonSpecial = XLSX.utils.aoa_to_sheet([[...NON_SPECIAL_DEMAND_HEADERS], ...nonSpecialRows]);
  wsNonSpecial['!cols'] = [
    { wch: 18 }, { wch: 24 }, { wch: 24 }, { wch: 10 }, { wch: 14 }, { wch: 10 },
    { wch: 36 }, { wch: 36 }, { wch: 20 }, { wch: 34 }, { wch: 30 }, { wch: 12 },
  ];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, wsSpecial, '专项');
  XLSX.utils.book_append_sheet(wb, wsNonSpecial, '非专项');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export interface SuggestedFollowUpTask {
  title: string;
  task_type: 'follow_up' | 'client_nudge' | 'interview_prep' | 'stale_demand' | 'guarantee_check' | 'custom';
  due_at: string;
  priority: 'high' | 'normal' | 'low';
  note: string;
}

function formatLocalDateTime(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function buildSuggestedTaskFromAction(
  nextAction: string,
  candidateName: string,
  now: Date = new Date()
): SuggestedFollowUpTask | null {
  const action = String(nextAction || '').trim();
  if (!action) return null;

  const target = new Date(now.getTime());
  const daysLaterMatch = action.match(/(\d+)\s*天后/);
  if (/今天|今日|今晚|当天/.test(action)) {
    target.setHours(18, 0, 0, 0);
    if (target.getTime() < now.getTime()) {
      target.setTime(now.getTime() + 60 * 60 * 1000);
    }
  } else if (/明天|明日/.test(action)) {
    target.setDate(target.getDate() + 1);
    target.setHours(10, 0, 0, 0);
  } else if (/后天/.test(action)) {
    target.setDate(target.getDate() + 2);
    target.setHours(10, 0, 0, 0);
  } else if (daysLaterMatch) {
    target.setDate(target.getDate() + Math.max(1, parseInt(daysLaterMatch[1], 10)));
    target.setHours(10, 0, 0, 0);
  } else if (/下周/.test(action)) {
    target.setDate(target.getDate() + 7);
    target.setHours(10, 0, 0, 0);
  } else {
    target.setDate(target.getDate() + 1);
    target.setHours(10, 0, 0, 0);
  }

  let task_type: SuggestedFollowUpTask['task_type'] = 'follow_up';
  let priority: SuggestedFollowUpTask['priority'] = 'normal';
  if (/催|客户反馈|反馈|推动客户/.test(action)) {
    task_type = 'client_nudge';
    priority = 'high';
  } else if (/面试|约面|初面|复面|终面/.test(action)) {
    task_type = 'interview_prep';
    priority = 'high';
  } else if (/保证期|入职|报到/.test(action)) {
    task_type = 'guarantee_check';
    priority = 'high';
  }

  const cleanTitle = action.length > 42 ? `${action.slice(0, 42)}…` : action;
  return {
    title: candidateName ? `${candidateName}：${cleanTitle}` : cleanTitle,
    task_type,
    due_at: formatLocalDateTime(target),
    priority,
    note: action,
  };
}

const LOCAL_PARSE_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '成都', '武汉', '西安', '天津',
  '重庆', '苏州', '宁波', '无锡', '佛山', '东莞', '珠海', '雄安', '合肥', '青岛',
  '大连', '厦门', '长沙', '济南', '福州', '郑州', '沈阳', '哈尔滨', '昆明',
  '新加坡', '香港', '美国', '英国', '德国', '瑞士', '日本',
];

const LOCAL_PARSE_SKILLS = [
  '人工智能', '大模型', 'LLM', '算力调度', '算电协同', '液冷', '具身智能', '多模态',
  '电力电子', '电力系统', '储能', '新能源', '光伏', '风电', '氢能', '核能', '核电',
  '量子计算', '网络安全', '分布式系统', '云计算', '大数据', '数据中心', '智算中心',
  '嵌入式', '芯片', '半导体', '集成电路', '机器人', '自动驾驶', '计算机视觉',
  '自然语言处理', '机器学习', '深度学习', '强化学习', '推荐算法', 'CUDA', 'PyTorch',
  'Python', 'C++', 'Rust', 'FPGA', '微电网', '变流器', '高性能计算',
];

const LOCAL_NON_PERSON_NAMES = new Set([
  '经历概览', '工作经历', '教育经历', '项目经历', '个人优势', '最近关注', '附件简历',
  '求职意向', '专业技能', '荣誉奖励', '自我评价', '基本资料', '基本信息', '联系方式',
  '俄语翻译', '英文翻译', '法语翻译', '翻译助理', '商贸助理', '外贸业务', '业务助理', '部门助理', '行政助理',
  '产品经理', '项目经理', '运营经理', '客户经理', '销售经理', '技术总监', '研发总监', '理财顾问',
  '职位管理', '推荐牛人', '搜索牛人', '继续沟通', '立即沟通', '直聘', '收藏', '转发', '举报',
  '业绩', '内容', '描述', '职责', '核心业绩', '工作内容', '项目背景', '项目描述',
  '期望职位', '今日活跃', '刚刚活跃', '本周活跃', '在线',
]);

const CN_NUM_MAP: Record<string, number> = {
  一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10,
};

function parseLooseWorkYears(text: string): number | null {
  const numMatch =
    text.match(/(\d+(?:\.\d+)?)\s*年(?:以上|\+)?(?:全职|相关)?工作经[验历]/) ||
    text.match(/[|｜]\s*(\d+(?:\.\d+)?)\s*年(?:\s*[|｜]|$)/);
  if (numMatch) return parseFloat(numMatch[1]);
  const cnMatch = text.match(/近\s*([一二两三四五六七八九十])\s*年\+?(?:全职|相关)?(?:工作)?经[验历]/);
  if (cnMatch && CN_NUM_MAP[cnMatch[1]]) return CN_NUM_MAP[cnMatch[1]];
  return null;
}

export function parseCandidateLocally(rawText: string, fallbackName = '未命名候选人'): ParsedCandidateResult {
  const text = String(rawText || '').trim();
  const currentYear = getCurrentYear();

  const phoneMatch = text.match(/(?<!\d)(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})(?!\d)/);
  const emailMatch = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  const wechatMatch = text.match(/(?:微信|WeChat|wx)[号：:\s]*([A-Za-z][A-Za-z0-9_-]{4,29})/i);

  // Name priority:
  // 1. Explicit "姓名：" label
  // 2. BOSS header line immediately preceding "28岁｜硕士｜3年"
  // 3. First clean 2-4 char Chinese line that is NOT a section heading or job title
  let extractedName = '';
  const explicitName = text.match(/(?:姓名|Name)[：:\s]*([\u4e00-\u9fff]{2,4})/i);
  if (explicitName && !LOCAL_NON_PERSON_NAMES.has(explicitName[1])) {
    extractedName = explicitName[1];
  }
  if (!extractedName) {
    const bossHeaderName = text.match(/(?:^|\n)[^\n\u4e00-\u9fff]*?([\u4e00-\u9fff]{2,4})(?:\s*[•·。★☆|｜]|\s+(?:在线|今日活跃|刚刚活跃|本周活跃))[^\n]*\n\s*\d{2}\s*岁\s*[|｜]/);
    if (bossHeaderName && !LOCAL_NON_PERSON_NAMES.has(bossHeaderName[1])) {
      extractedName = bossHeaderName[1];
    }
  }
  if (!extractedName) {
    const bossFirstLineName = text.match(/^([\u4e00-\u9fff]{2,4})(?:\s*[•·。]\s*在线|\s+今日活跃|\s+刚刚活跃|\s+本周活跃)/);
    if (bossFirstLineName && !LOCAL_NON_PERSON_NAMES.has(bossFirstLineName[1])) {
      extractedName = bossFirstLineName[1];
    }
  }
  if (!extractedName) {
    for (const line of text.split('\n')) {
      const cleanLine = line.replace(/^#+\s*/, '').replace(/[★☆]/g, '').trim();
      const m = cleanLine.match(/^([\u4e00-\u9fff]{2,4})(?:[\s|｜·/，,]|$)/);
      if (m && !LOCAL_NON_PERSON_NAMES.has(m[1])) {
        extractedName = m[1];
        break;
      }
    }
  }

  let highest_degree = '';
  if (/博士后|博后|Postdoc/i.test(text)) highest_degree = '博士后';
  else if (/博士|Ph\.?D/i.test(text)) highest_degree = '博士';
  else if (/硕士|Master|M\.S\.|研究生/i.test(text)) highest_degree = '硕士';
  else if (/本科|Bachelor|B\.S\./i.test(text)) highest_degree = '本科';

  let gender = '';
  if (/(?:性别[：:\s]*)?男(?:\b|[\s|·/，,]|$)/.test(text)) gender = '男';
  else if (/(?:性别[：:\s]*)?女(?:\b|[\s|·/，,]|$)/.test(text)) gender = '女';

  let birth_year: number | null = null;
  const birthMatch = text.match(/(19[5-9]\d|200\d)\s*(?:年出生|年生|年\d{1,2}月)/);
  if (birthMatch) {
    birth_year = parseInt(birthMatch[1], 10);
  }
  let age: number | null = null;
  const ageMatch = text.match(/(\d{2})\s*岁/);
  if (ageMatch) {
    const a = parseInt(ageMatch[1], 10);
    if (a >= 18 && a <= 70) age = a;
  }
  const effectiveAge = computeEffectiveAge(age, birth_year);

  const work_years = parseLooseWorkYears(text);

  let overseas_years: number | null = null;
  const ovMatch =
    text.match(/海外(?:工作|科研|留学|博后|研究|经历|经验)?\s*(\d+(?:\.\d+)?)\s*年/) ||
    text.match(/(\d+(?:\.\d+)?)\s*年(?:以上|\+)?海外/);
  if (ovMatch) overseas_years = parseFloat(ovMatch[1]);

  let expected_salary_min: number | null = null;
  let expected_salary_max: number | null = null;
  let expected_salary_text = '';
  const salWanMatch = text.match(/(\d{2,3})\s*[-~至到]\s*(\d{2,3})\s*[万wW]/);
  const salKMatch = text.match(/(\d{1,3})\s*[-~至到]\s*(\d{1,3})\s*[kK]\b/);
  if (salWanMatch) {
    expected_salary_min = parseInt(salWanMatch[1], 10);
    expected_salary_max = parseInt(salWanMatch[2], 10);
    expected_salary_text = `${expected_salary_min}-${expected_salary_max}万/年`;
  } else if (salKMatch) {
    const kMin = parseInt(salKMatch[1], 10);
    const kMax = parseInt(salKMatch[2], 10);
    if (kMin >= 3 && kMax <= 300 && kMax >= kMin) {
      expected_salary_min = Math.round((kMin * 12) / 10);
      expected_salary_max = Math.round((kMax * 12) / 10);
      expected_salary_text = `${kMin}-${kMax}K`;
    }
  }

  // Extract universities (avoid generic "State University" fragment when paired with full Chinese name)
  const uniCandidates = new Set<string>();
  const cnUniMatches = text.match(/[\u4e00-\u9fff]{2,14}(?:大学|学院|理工|研究院)/g) || [];
  for (const u of cnUniMatches) {
    if (u.length <= 16 && !/有限公司|集团|科技|技术/.test(u)) {
      uniCandidates.add(u);
    }
  }
  const enUniMatches =
    text.match(/\b(?:ETH Zurich|MIT|Stanford University|Harvard University|Oxford|Cambridge|Imperial College|NUS|NTU|CMU|UC Berkeley|Caltech|EPFL|University of [A-Z][a-z]+|[A-Z][a-z]{3,}(?:\s+[A-Z][a-z]+)?\s+University)\b/g) || [];
  for (const u of enUniMatches) {
    if (u === 'State University') continue;
    uniCandidates.add(u);
  }
  const university = Array.from(uniCandidates).slice(0, 3).join(' / ');
  const school_tags = inferSchoolTagsFromProfile(university, [], []);

  // Company & title: handle BOSS "工作经历 公司名 | 职位 2025.02 - 至今" first; never match bare "公司" suffix!
  let current_company = '';
  let current_title = '';
  const bossExpLine =
    text.match(
      /(?:工作经历\s+)([^\n|｜]{2,28})\s*[|｜]\s*([^\n\d]{2,28}?)(?:\s+20\d{2}|\s*$|\n)/
    ) ||
    text.match(
      /([\u4e00-\u9fffA-Za-z0-9()（）\-·]{2,28}(?:有限公司|股份有限公司|分公司|子公司|总公司|股份公司|集团|研究院|实验室|大学|医院|科技公司|外贸公司|贸易公司|中心))\s*[|｜]\s*([^\n\d]{2,28}?)(?:\s+20\d{2}|\s*$|\n)/
    );
  if (bossExpLine) {
    current_company = bossExpLine[1].trim();
    current_title = bossExpLine[2].trim();
  }
  if (!current_company) {
    const compMatch = text.match(/(?:^|\n)\s*(?:现任职|当前公司|就职于|当前单位)[：:\s]*([^\n，,。；;]{2,30})/);
    if (compMatch) current_company = compMatch[1].trim();
  }
  if (!current_title) {
    const titleMatch = text.match(/(?:^|\n)\s*(?:职位|职级|头衔|当前岗位|岗位)[：:\s]*([^\n，,。；;]{2,24})/);
    if (titleMatch) current_title = titleMatch[1].trim();
  }

  // Location: prefer explicit BOSS "最近关注 / 期望城市 / 求职意向" line before falling back to full text
  let location = '';
  const focusLineMatch = text.match(/(?:最近关注|期望城市|期望地点|求职意向)[：:\s]*([^\n]+)/);
  if (focusLineMatch) {
    const focusCities = LOCAL_PARSE_CITIES.filter((c) => focusLineMatch[1].includes(c));
    if (focusCities.length > 0) location = focusCities.slice(0, 2).join(' / ');
  }
  if (!location) {
    // Exclude matches embedded inside "XX公司" lines so past employer cities don't hijack candidate location
    const nonOrgText = text
      .split('\n')
      .filter((l) => !/(?:有限公司|股份有限公司|集团)/.test(l))
      .join('\n');
    location = LOCAL_PARSE_CITIES.find((c) => nonOrgText.includes(c)) || '';
  }

  const skills = LOCAL_PARSE_SKILLS.filter((s) => text.toLowerCase().includes(s.toLowerCase())).slice(0, 8);
  const talent_types: string[] = [];
  if (/\bCC\b|海外引才/i.test(text)) talent_types.push('CC');
  if (/\bBSH\b|博士后/i.test(text)) talent_types.push('BSH');
  if (/应届博士/.test(text)) talent_types.push('应届博士');
  if (talent_types.length === 0 && work_years != null && work_years >= 2) talent_types.push('社招');

  return {
    name: (extractedName || fallbackName || '未命名候选人').trim(),
    highest_degree,
    university,
    school_tags,
    work_years,
    overseas_years,
    gender,
    age: effectiveAge,
    birth_year: birth_year && birth_year <= currentYear ? birth_year : null,
    education_history: [],
    work_experience: [],
    project_experience: [],
    research_experience: [],
    publications: [],
    certificates: [],
    languages: [],
    expected_salary_min,
    expected_salary_max,
    expected_salary_text,
    talent_types,
    current_company,
    current_title,
    location,
    phone: phoneMatch ? phoneMatch[1].replace(/[\s-]/g, '') : '',
    email: emailMatch ? emailMatch[0] : '',
    wechat: wechatMatch ? wechatMatch[1] : '',
    skills,
    summary: text.replace(/\s+/g, ' ').slice(0, 140),
  };
}

export interface CandidateRecommendationContext {
  id: number;
  demand_id: number;
  group_name: string;
  company_name: string;
  directions: string;
  stage: string;
}

export interface ParsedWechatUpdateResult {
  summary: string;
  suggested_status: string;
  expected_salary_min: number | null;
  expected_salary_max: number | null;
  expected_salary_text: string;
  next_action: string;
  suggested_task: SuggestedFollowUpTask | null;
  matched_recommendation_id: number | null;
  suggested_recommendation_stage: string;
  recommendation_match_reason: string;
}

const VALID_REC_STAGES = new Set(['待推荐', '已推荐', '面试中', '谈薪中', 'Offer', '已入职', '已淘汰']);

export function parseWechatUpdateLocally(input: {
  candidateName: string;
  currentStatus: string;
  text?: string;
  imageCount?: number;
  recommendations?: CandidateRecommendationContext[];
}): ParsedWechatUpdateResult {
  const text = String(input.text || '').trim();
  const recs = input.recommendations || [];

  let suggested_status = input.currentStatus || '沟通中';
  let suggested_recommendation_stage = '';

  if (/(已入职|报到完成|入职成功)/.test(text)) {
    suggested_status = '已入职';
    suggested_recommendation_stage = '已入职';
  } else if (/(发Offer|拿到Offer|已发offer|口头offer|Offer沟通)/i.test(text)) {
    suggested_status = 'Offer';
    suggested_recommendation_stage = 'Offer';
  } else if (/(谈薪|定薪|审批薪资|薪资沟通)/.test(text)) {
    suggested_status = '谈薪中';
    suggested_recommendation_stage = '谈薪中';
  } else if (/(面试|约面|初面|复面|终面|一面|二面|三面|技术面)/.test(text)) {
    suggested_status = '面试中';
    suggested_recommendation_stage = '面试中';
  } else if (/(淘汰|挂了|不合适|未通过|放弃该岗位|婉拒)/.test(text)) {
    suggested_recommendation_stage = '已淘汰';
  } else if (/(暂不考虑|目前不看|不看机会)/.test(text)) {
    suggested_status = '暂不考虑';
  } else if (/(已推|推荐给|简历已发客户)/.test(text)) {
    suggested_status = '已推荐';
    suggested_recommendation_stage = '已推荐';
  } else if (text.length > 0 && ['新入库', '已触达'].includes(suggested_status)) {
    suggested_status = '沟通中';
  }

  let expected_salary_min: number | null = null;
  let expected_salary_max: number | null = null;
  let expected_salary_text = '';
  const salMatch = text.match(/(\d{2,3})\s*[-~至到]\s*(\d{2,3})\s*[万wW]/);
  if (salMatch) {
    expected_salary_min = parseInt(salMatch[1], 10);
    expected_salary_max = parseInt(salMatch[2], 10);
    expected_salary_text = `${expected_salary_min}-${expected_salary_max}万/年`;
  }

  // Match mentioned recommendation by company_name / group_name / direction keywords
  let matched_recommendation_id: number | null = null;
  let recommendation_match_reason = '';
  if (text && recs.length > 0) {
    for (const r of recs) {
      const comp = String(r.company_name || '').trim();
      const grp = String(r.group_name || '').trim();
      if (comp && text.includes(comp)) {
        matched_recommendation_id = r.id;
        recommendation_match_reason = `聊天记录提及客户「${comp}」`;
        break;
      }
      if (grp && grp.length >= 2 && text.includes(grp)) {
        matched_recommendation_id = r.id;
        recommendation_match_reason = `聊天记录提及集团「${grp}」`;
        break;
      }
      // Short stem match (e.g. 南网科研院 -> 南网)
      const shortComp = comp.replace(/(研究院|科研院|有限公司|集团|中心|实验室)$/g, '').trim();
      if (shortComp.length >= 2 && text.includes(shortComp)) {
        matched_recommendation_id = r.id;
        recommendation_match_reason = `聊天记录提及「${shortComp}」对应客户「${comp}」`;
        break;
      }
    }
  }

  const nextActionMatch = text.match(/(?:下一步|明天|后天|下周|周[一二三四五六日天]|需要|待办|跟进|约面|催)[^。！？\n]{2,45}/);
  const next_action = nextActionMatch ? nextActionMatch[0].trim() : '';
  const summary = text
    ? text.slice(0, 180)
    : `已存档 ${input.imageCount || 1} 张微信沟通截图（配置多模态视觉模型 API Key 后可自动识别聊天文字与推进阶段）`;

  return {
    summary,
    suggested_status,
    expected_salary_min,
    expected_salary_max,
    expected_salary_text,
    next_action,
    suggested_task: buildSuggestedTaskFromAction(next_action, input.candidateName),
    matched_recommendation_id,
    suggested_recommendation_stage: matched_recommendation_id ? suggested_recommendation_stage : '',
    recommendation_match_reason,
  };
}

export async function parseWechatUpdateWithAI(input: {
  candidateName: string;
  currentStatus: string;
  text?: string;
  imageDataUrl?: string;
  imageDataUrls?: string[];
  recommendations?: CandidateRecommendationContext[];
}): Promise<ParsedWechatUpdateResult> {
  const images = Array.isArray(input.imageDataUrls) && input.imageDataUrls.length > 0
    ? input.imageDataUrls.filter(Boolean).slice(0, 6)
    : input.imageDataUrl
      ? [input.imageDataUrl]
      : [];
  const recs = input.recommendations || [];

  const provider = getActiveProvider(images.length > 0 ? 'vision' : 'text');
  if (!provider) {
    return parseWechatUpdateLocally({
      candidateName: input.candidateName,
      currentStatus: input.currentStatus,
      text: input.text,
      imageCount: images.length,
      recommendations: recs,
    });
  }

  const todayStr = formatLocalDateTime(new Date()).slice(0, 10);
  const recContextBlock =
    recs.length > 0
      ? `\n该候选人当前关联的客户推荐岗位列表（请结合聊天内容判断是否正在推进其中某个客户岗位）：\n${recs
          .map(
            (r) =>
              `- recommendation_id=${r.id} | 客户：${r.group_name ? r.group_name + '-' : ''}${r.company_name} | 方向：${r.directions.slice(0, 50)} | 当前阶段：${r.stage}`
          )
          .join('\n')}\n`
      : '';

  const systemPrompt = `你是猎头跟进助手。当前日期：${todayStr}。请按时间顺序综合阅读候选人「${input.candidateName}」（当前状态：${input.currentStatus}）的最新微信沟通记录或多张连续聊天截图，提取最新进展与关联客户推进阶段，严格返回 JSON：
{
  "summary": "简明扼要的跟进纪要（按时间轴梳理核心意向、顾虑、面试/谈薪结论）",
  "suggested_status": "从以下状态中选最准确的一个：新入库 | 已触达 | 沟通中 | 已推荐 | 面试中 | 谈薪中 | Offer | 已入职 | 暂不考虑",
  "expected_salary_min": 数字或null（单位万/年，如聊到了薪资则填，否则null）,
  "expected_salary_max": 数字或null,
  "expected_salary_text": "如聊到薪资则写，否则空字符串",
  "next_action": "建议下一步动作（如：明天跟进确认面试时间 / 催客户初面反馈）",
  "matched_recommendation_id": 数字或null（如果聊天明确涉及下方关联推荐列表中的某个客户岗位，填入其 recommendation_id，否则 null）,
  "suggested_recommendation_stage": "若命中关联客户岗位且阶段需更新，从以下选其一：待推荐 | 已推荐 | 面试中 | 谈薪中 | Offer | 已入职 | 已淘汰；否则空字符串",
  "recommendation_match_reason": "命中该客户岗位的简短依据，未命中填空字符串",
  "suggested_task": {
    "title": "待办标题（简短可执行）",
    "task_type": "follow_up | client_nudge | interview_prep | guarantee_check | custom",
    "due_at": "YYYY-MM-DD HH:mm（根据聊天内容推算合理截止时间，默认明天 10:00）",
    "priority": "high | normal | low",
    "note": "待办备注"
  }
}${recContextBlock}`;

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  if (images.length > 0) {
    const parts: ChatMessagePart[] = [
      {
        type: 'text',
        text: `请按顺序综合识别这 ${images.length} 张微信沟通截图${input.text ? `及补充文字（${input.text.slice(0, 2000)}）` : ''}，提取完整时间轴纪要、状态与关联客户推进阶段 JSON：`,
      },
      ...images.map((url): ChatMessagePart => ({ type: 'image_url', image_url: { url } })),
    ];
    messages.push({ role: 'user', content: parts });
  } else {
    messages.push({
      role: 'user',
      content: `请解析以下沟通记录并提取跟进状态 JSON：\n\n${(input.text || '').slice(0, 8000)}`,
    });
  }

  const { data } = await callLLMJson<any>({
    messages,
    mode: images.length > 0 ? 'vision' : 'text',
    temperature: 0.1,
    scene: 'wechat',
  });

  const nextAction = String(data.next_action || '').trim();
  const fallbackTask = buildSuggestedTaskFromAction(nextAction, input.candidateName);
  let suggestedTask: SuggestedFollowUpTask | null = fallbackTask;

  if (data.suggested_task && typeof data.suggested_task === 'object' && data.suggested_task.title) {
    const rawType = String(data.suggested_task.task_type || 'follow_up');
    const validTypes = new Set(['follow_up', 'client_nudge', 'interview_prep', 'stale_demand', 'guarantee_check', 'custom']);
    const rawPrio = String(data.suggested_task.priority || 'normal');
    suggestedTask = {
      title: String(data.suggested_task.title).trim(),
      task_type: (validTypes.has(rawType) ? rawType : 'follow_up') as SuggestedFollowUpTask['task_type'],
      due_at: String(data.suggested_task.due_at || fallbackTask?.due_at || formatLocalDateTime(new Date(Date.now() + 86400_000))).trim(),
      priority: (['high', 'normal', 'low'].includes(rawPrio) ? rawPrio : 'normal') as SuggestedFollowUpTask['priority'],
      note: String(data.suggested_task.note || nextAction || '').trim(),
    };
  }

  const validRecIds = new Set(recs.map((r) => r.id));
  const rawMatchedId = Number(data.matched_recommendation_id);
  const matchedRecId = Number.isFinite(rawMatchedId) && validRecIds.has(rawMatchedId) ? rawMatchedId : null;
  const rawRecStage = String(data.suggested_recommendation_stage || '').trim();
  const suggestedRecStage = matchedRecId && VALID_REC_STAGES.has(rawRecStage) ? rawRecStage : '';

  return {
    summary: String(data.summary || '已记录沟通进展').trim(),
    suggested_status: String(data.suggested_status || input.currentStatus).trim(),
    expected_salary_min: numberOrNull(data.expected_salary_min),
    expected_salary_max: numberOrNull(data.expected_salary_max),
    expected_salary_text: String(data.expected_salary_text || '').trim(),
    next_action: nextAction,
    suggested_task: suggestedTask,
    matched_recommendation_id: matchedRecId,
    suggested_recommendation_stage: suggestedRecStage,
    recommendation_match_reason: matchedRecId ? String(data.recommendation_match_reason || '').trim() : '',
  };
}
