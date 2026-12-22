import {
  cleanCompanyName,
  cleanInline,
  cleanJobTitle,
  cleanText,
  estimateYearsFromDateRanges,
  extractFirstExperienceFromText,
  findLabeledValue,
  findWorkDateRange,
  hasFontObfuscation,
  parseAge,
  parseCompanyTitleBlock,
  parseDegree,
  parseEmail,
  parseLocation,
  parseOverseasYears,
  parsePhone,
  parseSalary,
  parseUniversity,
  parseWechat,
  parseWorkExperienceFromText,
  parseWorkExperienceItems,
  parseWorkYears,
  stripCandidateNameNoise,
  truncateRawText,
} from '../../shared/parsers.ts';
import type { CanvasLine } from '../canvasResume.ts';
import type { EducationEntry, ProjectExperienceEntry } from '../../shared/types.ts';
import {
  evaluateProfileDetection,
  queryAllTexts,
  queryFirstText,
  type AdapterContext,
  type PartialCandidateFields,
  type SiteAdapter,
} from '../types.ts';

export interface BossSnapshot {
  url?: string;
  pageTitle?: string;
  nameText: string;
  baseTags: string[];
  expectTexts: string[];
  workItems: string[];
  eduItems: string[];
  summaryText: string;
  selectionText: string;
  bodyText: string;
}

function splitCompanyTitle(item: string): { company: string; title: string } {
  return parseCompanyTitleBlock(item, 'company-first');
}

function deriveNameFromPageTitle(pageTitle: string | undefined): string {
  const cleaned = cleanInline(pageTitle || '');
  if (!cleaned) return '';
  const candidate = cleaned
    .replace(/^【([^】]{1,40})】.*$/, '$1')
    .replace(
      /\s*[_\-—–|｜]\s*(?:BOSS直聘|BOSS|直聘|牛人简历|在线简历|个人简历|简历|人才|牛人|推荐牛人).*$/i,
      ''
    )
    .replace(/(?:的)?(?:在线)?(?:个人)?简历\s*$/, '')
    .trim();
  return stripCandidateNameNoise(candidate);
}

function extractBossNameFromBody(body: string): string {
  const lines = cleanText(body)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean)
    .slice(0, 60);

  const labeled = findLabeledValue(body, ['姓名', '候选人姓名', '候选人', '牛人姓名', '求职者姓名']);
  if (labeled) {
    const candidate = stripCandidateNameNoise(labeled);
    if (candidate) return candidate;
  }

  const statusRe =
    /([\u4e00-\u9fa5]{1,4}(?:先生|女士|同学|博士)?)\s*(?:刚刚活跃|今日活跃|本周活跃|本月活跃|近半年活跃|在线|离职[-—–]?[^\s]*|在职[-—–]?[^\s]*)/;
  for (const line of lines) {
    const match = line.match(statusRe);
    if (!match) continue;
    const candidate = stripCandidateNameNoise(match[1]);
    if (candidate) return candidate;
  }

  const headerRe =
    /^([\u4e00-\u9fa5]{2,4}(?:先生|女士|同学|博士)?)(?:\s*[（(][^）)]{0,24}[）)])?(?:\s*[|｜·•,，/]\s*|\s+)?(?=\d{1,2}\s*岁|\d{1,2}\s*年(?:以上)?(?:工作)?经验|硕士|博士|本科|大专)/;
  for (const line of lines) {
    const match = line.match(headerRe);
    if (!match) continue;
    const candidate = stripCandidateNameNoise(match[1]);
    if (candidate) return candidate;
  }
  return '';
}

export function parseBossSnapshot(snap: BossSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const combinedBase = snap.baseTags.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const combinedExpect = snap.expectTexts.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const combinedEdu = snap.eduItems.map((t) => cleanText(t)).filter(Boolean).join('\n');
  const workItems = snap.workItems.map((t) => cleanText(t)).filter(Boolean);
  const combinedWork = workItems.join('\n');
  const fromItems = parseWorkExperienceItems(workItems, { order: 'company-first' });
  const fromBody = parseWorkExperienceFromText(cleanedBody, { order: 'company-first' });
  let work_experience = mergeWorkExperienceDescriptions(fromItems, fromBody);
  const allText = [
    cleanedSelection,
    combinedBase,
    combinedExpect,
    combinedWork,
    combinedEdu,
    cleanText(snap.summaryText),
    cleanedBody,
  ]
    .filter(Boolean)
    .join('\n');

  let name = stripCandidateNameNoise(snap.nameText);
  if (!name) name = deriveNameFromPageTitle(snap.pageTitle);
  if (!name) name = extractBossNameFromBody(cleanedBody);

  const age = parseAge(combinedBase) ?? parseAge(allText);
  const degree = parseDegree(combinedBase) || parseDegree(combinedEdu) || parseDegree(allText);
  const work_years =
    parseWorkYears(combinedBase) ??
    parseWorkYears(allText) ??
    estimateYearsFromDateRanges(workItems);
  const overseas_years =
    parseOverseasYears([combinedWork, combinedEdu, snap.summaryText].filter(Boolean).join('\n')) ??
    parseOverseasYears(allText);
  const expected_salary = parseSalary(combinedExpect) || parseSalary(allText);
  const location = parseLocation(combinedExpect) || parseLocation(combinedBase) || parseLocation(allText);
  const university = parseUniversity(combinedEdu) || parseUniversity(allText);

  let current_company = '';
  let current_title = '';
  if (workItems.length > 0) {
    const parsed = splitCompanyTitle(workItems[0]);
    current_company = parsed.company;
    current_title = parsed.title;
  }
  if (!current_company || !current_title) {
    const workLabel = findLabeledValue(cleanedBody, ['最近工作', '当前工作', '目前工作', '现任工作']);
    if (workLabel && (!current_company || !current_title)) {
      const parsed = splitCompanyTitle(workLabel);
      if (!current_company && parsed.company) current_company = parsed.company;
      if (!current_title && parsed.title) current_title = parsed.title;
    }
  }
  if (!current_company) {
    const companyLabel = findLabeledValue(cleanedBody, [
      '当前公司',
      '目前公司',
      '所在公司',
      '现公司',
      '现任公司',
      '最近公司',
      '工作单位',
      '公司名称',
    ]);
    if (companyLabel) current_company = cleanCompanyName(companyLabel);
  }
  if (!current_title) {
    const titleLabel = findLabeledValue(cleanedBody, [
      '当前职位',
      '目前职位',
      '现任职位',
      '职位名称',
      '当前职务',
      '现任职务',
      '最近职位',
    ]);
    if (titleLabel) current_title = cleanJobTitle(titleLabel);
  }
  if (!current_company || !current_title) {
    const fromSection = extractFirstExperienceFromText(cleanedBody, 'company-first');
    if (!current_company && fromSection.company) current_company = fromSection.company;
    if (!current_title && fromSection.title) current_title = fromSection.title;
  }
  if (work_experience.length > 0) {
    if (!current_company && work_experience[0].company) current_company = work_experience[0].company;
    if (!current_title && work_experience[0].title) current_title = work_experience[0].title;
  } else if (current_company || current_title) {
    work_experience = [
      { company: current_company, title: current_title, start_date: '', end_date: '', description: '' },
    ];
  }

  const selectionUsed = Boolean(cleanedSelection);
  const rawSource = selectionUsed ? cleanedSelection : cleanedBody;

  const baseFields: PartialCandidateFields = {
    name,
    age,
    degree,
    work_years,
    overseas_years,
    university,
    current_company,
    current_title,
    expected_salary,
    location,
    phone: parsePhone(allText),
    email: parseEmail(allText),
    wechat: parseWechat(allText),
    summary: cleanInline(snap.summaryText).slice(0, 500),
    work_experience,
    raw_text: truncateRawText(rawSource),
    selectionUsed,
    fontObfuscationDetected: hasFontObfuscation(snap.bodyText),
  };

  const detection = evaluateProfileDetection(baseFields, {
    siteId: 'boss',
    url: snap.url,
    selectionUsed,
    bodyLength: cleanedBody.length,
  });

  return {
    ...baseFields,
    name: detection.sanitizedName,
    isProfileDetected: detection.isProfileDetected,
    profileHint: detection.profileHint,
  };
}

function mergeWorkExperienceDescriptions(
  primary: ReturnType<typeof parseWorkExperienceItems>,
  fallback: ReturnType<typeof parseWorkExperienceItems>
): ReturnType<typeof parseWorkExperienceItems> {
  if (primary.length === 0) return fallback;
  if (fallback.length === 0) return primary;

  const primaryDescCount = primary.filter((item) => (item.description || '').trim().length > 0).length;
  const fallbackDescCount = fallback.filter((item) => (item.description || '').trim().length > 0).length;

  // If DOM items completely missed descriptions while section body text captured them, enrich or prefer fallback
  if (primaryDescCount === 0 && fallbackDescCount > 0) {
    if (fallback.length >= primary.length) {
      return fallback;
    }
    return primary.map((item, idx) => {
      const matched =
        fallback.find(
          (fb) =>
            (item.company && fb.company && (fb.company.includes(item.company) || item.company.includes(fb.company))) ||
            (item.start_date && fb.start_date === item.start_date)
        ) || fallback[idx];
      return matched && matched.description ? { ...item, description: matched.description } : item;
    });
  }

  return primary.map((item) => {
    if ((item.description || '').trim()) return item;
    const matched = fallback.find(
      (fb) =>
        (fb.description || '').trim() &&
        ((item.company && fb.company && (fb.company.includes(item.company) || item.company.includes(fb.company))) ||
          (item.start_date && fb.start_date === item.start_date))
    );
    return matched ? { ...item, description: matched.description } : item;
  });
}

function findActiveBossResumeRoot(doc: Document): ParentNode {
  const modalSelectors = [
    '.resume-detail-wrap',
    '.geek-resume-dialog',
    '.resume-dialog',
    '.resume-box',
    '[class*="resume-detail"]',
    '[class*="geek-detail"]',
    '[class*="resume-dialog"]',
    '[class*="resume-modal"]',
    '.boss-popup__content',
    '.dialog-container',
  ];

  let bestEl: HTMLElement | null = null;
  let bestScore = -1;

  for (const sel of modalSelectors) {
    try {
      const nodes = Array.from(doc.querySelectorAll(sel));
      for (const node of nodes) {
        const el = node as HTMLElement;
        const text = cleanText(el.innerText || el.textContent || '');
        if (text.length < 40) continue;
        // Skip hidden elements when layout metrics are available
        if (typeof el.offsetHeight === 'number' && typeof el.offsetWidth === 'number') {
          const style = doc.defaultView?.getComputedStyle?.(el);
          if (style && (style.display === 'none' || style.visibility === 'hidden')) continue;
        }
        let score = 0;
        if (/工作经历|工作经验|工作履历/.test(text)) score += 40;
        if (/教育经历|教育背景/.test(text)) score += 20;
        if (/工作内容|主要职责|项目经历|个人优势|期望职位/.test(text)) score += 30;
        if (/(?:19|20)\d{2}[./年-]\d{1,2}/.test(text)) score += 20;
        score += Math.min(20, Math.floor(text.length / 150));
        if (score > bestScore) {
          bestScore = score;
          bestEl = el;
        }
      }
    } catch {
      // ignore selector error
    }
  }

  return bestEl && bestScore >= 40 ? bestEl : doc;
}

function queryBossSectionItems(root: ParentNode, headingRe: RegExp, limit = 8): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  try {
    const headings = root.querySelectorAll(
      'h1, h2, h3, h4, .title, [class*="section-title"], [class*="resume-title"], [class*="block-title"], [class*="item-title"]'
    );
    for (const h of Array.from(headings)) {
      const hText = cleanInline((h as HTMLElement).innerText || h.textContent || '');
      if (!hText || hText.length > 32 || !headingRe.test(hText)) continue;
      const container =
        h.closest(
          'section, .resume-section, .resume-item, [class*="section"], [class*="work-exp"], [class*="work-history"], [class*="history-wrap"]'
        ) || h.parentElement;
      if (!container) continue;
      const itemNodes = container.querySelectorAll(
        '.history-item, .timeline-item, .work-exp-item, .exp-item, [class*="history-item"], [class*="timeline-item"], [class*="exp-item"], li'
      );
      const topItems = Array.from(itemNodes).filter(
        (el) => !Array.from(itemNodes).some((other) => other !== el && other.contains(el))
      );
      for (const node of topItems) {
        const txt = cleanText((node as HTMLElement).innerText || node.textContent || '');
        if (!txt || txt.length < 6 || seen.has(txt)) continue;
        seen.add(txt);
        results.push(txt);
        if (results.length >= limit) return results;
      }
      if (results.length > 0) return results;
    }
  } catch {
    // ignore DOM query errors
  }
  return results;
}


interface CanvasSection {
  key: string;
  lines: CanvasLine[];
}

const CANVAS_SECTION_PATTERNS: Array<{ key: string; re: RegExp }> = [
  { key: 'work', re: /^(?:工作经历|工作经验|职业经历|工作履历)/ },
  { key: 'project', re: /^(?:项目经验|项目经历)/ },
  { key: 'edu', re: /^(?:教育经历|教育背景)/ },
  { key: 'intern', re: /^(?:实习经历)/ },
  { key: 'summary', re: /^(?:自我评价|个人优势|个人评价)/ },
  { key: 'expect', re: /^(?:求职期望|期望职位|求职意向)/ },
  { key: 'other', re: /^(?:资格证书|语言能力|专业技能|技能特长|获奖经历|荣誉奖项|社团经历|校园经历|培训经历|其他信息|证书|技能)/ },
];

function matchCanvasSectionHeading(text: string): { key: string; re: RegExp } | null {
  for (const item of CANVAS_SECTION_PATTERNS) {
    if (item.re.test(text)) return item;
  }
  return null;
}

function stripCanvasExpandNoise(text: string): string {
  return cleanInline(text).replace(/\s*(?:查看全部|展开全部|收起)\s*$/g, '').trim();
}

function extractCanvasName(line: CanvasLine | undefined): string {
  if (!line) return '';
  const cleaned = cleanInline(line.text)
    .replace(/\s*(?:刚刚活跃|今日活跃|本周活跃|本月活跃|近半年活跃|半年前活跃|在线|随时到岗|月内到岗|离职[-—–]?.*|在职[-—–]?.*|应届生|在校生)\s*$/g, '')
    .trim();
  return stripCandidateNameNoise(cleaned);
}

function cleanCanvasCompanyHeader(line: string): string {
  return cleanCompanyName(
    cleanInline(line).replace(/\s*(?:在职|离职|应届|在校|已离职)[-—–]?\S*\s*$/g, '').trim()
  );
}

function splitCanvasWorkHeader(meta: string): { company: string; title: string } {
  let cleaned = cleanInline(meta);
  if (!cleaned) return { company: '', title: '' };
  // Trailing employment-type tag (e.g. "实习", "全职")
  cleaned = cleaned.replace(/\s+(?:实习|全职|兼职|在职|离职|合同工|劳务派遣|应届生|在校生)$/g, '').trim();

  const companyRe =
    /^([\u4e00-\u9fa5A-Za-z0-9（）()·&.,\-]{2,60}?(?:有限责任公司|股份有限公司|有限公司|集团公司|集团|公司|设计院|研究院|研究所|科学院|学院|大学|中学|小学|学校|医院|银行|事务所|工作室|中心|工厂|厂|局|委员会|协会|基金会|控股|科技|网络|电气|电力|社|台|馆|店|部))(?=\s|$)/;
  const match = cleaned.match(companyRe);
  if (match) {
    const company = cleanCompanyName(match[1]);
    const title = cleanJobTitle(cleaned.slice(match[1].length).replace(/^[\s·•|｜\-–—]+/, '').trim());
    return { company, title };
  }

  const tokens = cleaned.split(/\s+/).filter(Boolean);
  if (tokens.length >= 2) {
    return {
      company: cleanCompanyName(tokens[0]),
      title: cleanJobTitle(tokens.slice(1).join(' ').trim()),
    };
  }
  return { company: cleanCompanyName(cleaned), title: '' };
}

function buildCanvasWorkDescription(rawLines: string[]): string {
  const cleaned = rawLines.map((line) => stripCanvasExpandNoise(line)).filter(Boolean);
  const descLabelRe = /^(?:工作描述|项目描述|项目内容|项目职责|项目介绍|职责描述)[:：]?$/;
  const descLabelPrefixRe = /^(?:工作描述|项目描述|项目内容|项目职责|项目介绍|职责描述)[:：]\s*/;
  if (cleaned.length > 0) {
    if (descLabelRe.test(cleaned[0])) {
      cleaned.shift();
    } else if (descLabelPrefixRe.test(cleaned[0])) {
      cleaned[0] = cleaned[0].replace(descLabelPrefixRe, '').trim();
      if (!cleaned[0]) cleaned.shift();
    }
  }

  const paragraphs: string[] = [];
  const startsNewRe =
    /^(?:\d+[、.．)）]|\（\d+\）|\(\d+\)|[•·●▪■\-*]|[a-zA-Z][.、)]|[一二三四五六七八九十]+[、.．])/;
  for (const line of cleaned) {
    if (paragraphs.length === 0) {
      paragraphs.push(line);
      continue;
    }
    const prev = paragraphs[paragraphs.length - 1];
    const prevEndsTerminal = /[。！？；：!?;:]\s*$/.test(prev);
    const startsNew = startsNewRe.test(line);
    if (!prevEndsTerminal && !startsNew) {
      const prevEndsLetter = /[A-Za-z]$/.test(prev);
      const curStartsLetter = /^[A-Za-z]/.test(line);
      paragraphs[paragraphs.length - 1] = prev + (prevEndsLetter && curStartsLetter ? ' ' : '') + line;
    } else {
      paragraphs.push(line);
    }
  }
  return paragraphs.join('\n').slice(0, 1000);
}

function joinCanvasSummary(lines: CanvasLine[]): string {
  const parts = lines.map((line) => stripCanvasExpandNoise(line.text)).filter(Boolean);
  if (parts.length === 0) return '';
  let joined = '';
  for (const part of parts) {
    if (!joined) {
      joined = part;
      continue;
    }
    const prevEndsLetter = /[A-Za-z0-9]$/.test(joined);
    const curStartsLetter = /^[A-Za-z0-9]/.test(part);
    joined += (prevEndsLetter && curStartsLetter ? ' ' : '') + part;
  }
  return cleanInline(joined).slice(0, 500);
}

function parseCanvasWorkSection(section: CanvasSection | undefined): Array<{
  company: string;
  title: string;
  start_date: string;
  end_date: string;
  description: string;
  headerText: string;
}> {
  if (!section) return [];
  interface RawWork {
    headerLines: string[];
    descLines: string[];
    hasDate: boolean;
  }
  const raws: RawWork[] = [];
  let current: RawWork | null = null;

  for (const line of section.lines) {
    const text = cleanInline(line.text);
    if (!text) continue;
    if (line.fontSize <= 12) continue;
    const range = findWorkDateRange(text);

    if (line.bold && range) {
      if (current) raws.push(current);
      current = { headerLines: [text], descLines: [], hasDate: true };
      continue;
    }
    if (line.bold && current && current.descLines.length === 0) {
      current.headerLines.push(text);
      if (range) current.hasDate = true;
      continue;
    }
    if (line.bold && !current) {
      current = { headerLines: [text], descLines: [], hasDate: Boolean(range) };
      continue;
    }
    if (!current) continue;
    if (!current.hasDate && current.descLines.length === 0 && range) {
      current.headerLines.push(text);
      current.hasDate = true;
      continue;
    }
    current.descLines.push(text);
  }
  if (current) raws.push(current);

  const entries: Array<{
    company: string;
    title: string;
    start_date: string;
    end_date: string;
    description: string;
    headerText: string;
  }> = [];
  for (const raw of raws) {
    const headerText = raw.headerLines.join(' ').trim();
    const range = findWorkDateRange(headerText);
    const meta = range ? headerText.replace(range.matchText, ' ').trim() : headerText;
    const { company, title } = splitCanvasWorkHeader(meta);
    if (!company && !title) continue;
    entries.push({
      company: company.slice(0, 200),
      title: title.slice(0, 120),
      start_date: range?.start_date || '',
      end_date: range?.end_date || '',
      description: buildCanvasWorkDescription(raw.descLines),
      headerText,
    });
  }
  return entries;
}

const CANVAS_PROJECT_ROLE_RE =
  /(?:经理|主管|总监|负责人|专员|工程师|设计师|研究员|助理|顾问|架构师|分析师|运营|采购|销售|开发|测试|运维|产品|主任|组长|合伙人|创始人|总经理|副总|总裁|董事|会计|人事|行政|法务|翻译|讲师|教师|教练)/;

function splitCanvasProjectHeader(meta: string): { name: string; role: string } {
  const cleaned = cleanInline(meta)
    .replace(/^[\s·•|｜\-–—:：]+|[\s·•|｜\-–—]+$/g, '')
    .trim();
  if (!cleaned) return { name: '', role: '' };
  const segments = cleaned.split(/\s+/).filter(Boolean);
  if (segments.length >= 2) {
    const last = segments[segments.length - 1];
    if (CANVAS_PROJECT_ROLE_RE.test(last)) {
      return {
        name: cleanInline(segments.slice(0, -1).join(' ')),
        role: cleanJobTitle(last),
      };
    }
    return {
      name: cleanInline(segments[0]),
      role: cleanJobTitle(segments.slice(1).join(' ')),
    };
  }
  return { name: cleaned, role: '' };
}

function parseCanvasProjectSection(section: CanvasSection | undefined): Array<{
  name: string;
  role: string;
  start_date: string;
  end_date: string;
  description: string;
}> {
  if (!section) return [];
  interface RawProject {
    headerLines: string[];
    descLines: string[];
    hasDate: boolean;
  }
  const raws: RawProject[] = [];
  let current: RawProject | null = null;
  const descLabelRe = /^(?:项目描述|项目内容|项目职责|项目介绍|项目业绩|工作内容|主要职责|职责描述)(?:[:：]|$)/;

  for (const line of section.lines) {
    const text = stripCanvasExpandNoise(line.text);
    if (!text) continue;
    if (line.fontSize <= 12) continue;
    const range = findWorkDateRange(text);
    if (line.bold) {
      if (current && descLabelRe.test(text)) {
        current.descLines.push(text);
        continue;
      }
      if (current) raws.push(current);
      current = { headerLines: [text], descLines: [], hasDate: Boolean(range) };
      continue;
    }
    if (!current) {
      if (range) current = { headerLines: [text], descLines: [], hasDate: true };
      continue;
    }
    if (!current.hasDate && current.descLines.length === 0 && range) {
      current.headerLines.push(text);
      current.hasDate = true;
      continue;
    }
    current.descLines.push(text);
  }
  if (current) raws.push(current);

  const entries: Array<{
    name: string;
    role: string;
    start_date: string;
    end_date: string;
    description: string;
  }> = [];
  for (const raw of raws) {
    const headerText = raw.headerLines.join(' ').trim();
    const range = findWorkDateRange(headerText);
    const meta = range ? headerText.replace(range.matchText, ' ').trim() : headerText;
    const { name, role } = splitCanvasProjectHeader(meta);
    if (!name && !role) continue;
    entries.push({
      name: name.slice(0, 200),
      role: role.slice(0, 120),
      start_date: range?.start_date || '',
      end_date: range?.end_date || '',
      description: buildCanvasWorkDescription(raw.descLines),
    });
  }
  return entries;
}

const CANVAS_EDU_DESC_START_RE =
  /^(?:在校经历|在校经验|主修课程|主修课|在校荣誉|在校职务|校园经历|在校实践|社团经历|社会实践|获奖情况|所获荣誉|奖学金|GPA|研究方向|毕业论文|毕业设计)/;

function parseCanvasEducationSection(section: CanvasSection | undefined): EducationEntry[] {
  if (!section) return [];
  interface RawEdu {
    headerLines: string[];
  }
  const raws: RawEdu[] = [];
  let current: RawEdu | null = null;
  let inDescription = false;

  for (const line of section.lines) {
    const text = stripCanvasExpandNoise(line.text);
    if (!text) continue;
    if (line.fontSize <= 12) continue;
    if (CANVAS_EDU_DESC_START_RE.test(text) || /[:：]\s*$/.test(text)) {
      inDescription = true;
      continue;
    }
    const range = findWorkDateRange(text);
    const looksLikeSchool = /大学|学院|学校|University|Institute|College/i.test(text);
    if (line.bold) {
      if (current) raws.push(current);
      current = { headerLines: [text] };
      inDescription = false;
      continue;
    }
    if (!current) {
      if (range || looksLikeSchool) {
        current = { headerLines: [text] };
        inDescription = false;
      }
      continue;
    }
    if (range && looksLikeSchool) {
      raws.push(current);
      current = { headerLines: [text] };
      inDescription = false;
      continue;
    }
    if (
      !inDescription &&
      current.headerLines.length < 2 &&
      text.length <= 40 &&
      !/[。！？；]/.test(text)
    ) {
      current.headerLines.push(text);
      continue;
    }
    inDescription = true;
  }
  if (current) raws.push(current);

  const entries: EducationEntry[] = [];
  for (const raw of raws) {
    const headerText = raw.headerLines.join(' ').trim();
    if (!headerText) continue;
    const range = findWorkDateRange(headerText);
    const startYear = range && /^\d{4}/.test(range.start_date) ? Number(range.start_date.slice(0, 4)) : null;
    const endYear =
      range && range.end_date !== '至今' && /^\d{4}/.test(range.end_date)
        ? Number(range.end_date.slice(0, 4))
        : null;
    const meta = (range ? headerText.replace(range.matchText, ' ') : headerText)
      .replace(/\s+/g, ' ')
      .trim();
    const degree = parseDegree(headerText);
    let school = parseUniversity(meta);
    if (!school) {
      const segments = meta.split(/\s+/).filter(Boolean);
      school =
        segments.find((seg) => /大学|学院|学校|University|Institute|College/i.test(seg)) || '';
      if (!school && segments.length > 0 && /^[\u4e00-\u9fa5A-Za-z]/.test(segments[0])) {
        school = segments[0];
      }
    }
    let major = meta;
    if (school) major = major.replace(school, ' ');
    major = major
      .replace(
        /(?:硕士研究生|博士研究生|本科|硕士|博士|大专|专科|学士|研究生|统招|全日制|非全日制|在读)/g,
        ' '
      )
      .replace(/\s+/g, ' ')
      .replace(/^[\s·•|｜\-–—,，/]+|[\s·•|｜\-–—,，/]+$/g, '')
      .trim()
      .slice(0, 160);
    if (!school && !degree && !major) continue;
    entries.push({
      degree,
      school: school.slice(0, 200),
      major,
      start_year: startYear,
      end_year: endYear,
    });
  }
  return entries;
}

export function parseBossCanvasLines(
  lines: CanvasLine[],
  opts: { url?: string } = {}
): PartialCandidateFields | null {
  if (!lines || lines.length === 0) return null;
  const sorted = [...lines].filter((line) => line && line.text).sort((a, b) => a.y - b.y || a.x - b.x);
  if (sorted.length === 0) return null;

  const preLines: CanvasLine[] = [];
  const recentLines: CanvasLine[] = [];
  const sections: CanvasSection[] = [];
  let currentSection: CanvasSection | null = null;
  let inRecent = false;

  for (const line of sorted) {
    const text = stripCanvasExpandNoise(line.text);
    if (!text) continue;
    if (/^最近关注/.test(text)) {
      recentLines.push({ ...line, text });
      preLines.push({ ...line, text });
      inRecent = true;
      continue;
    }
    const heading = matchCanvasSectionHeading(text);
    if (heading) {
      inRecent = false;
      const remainder = text.replace(heading.re, '').replace(/^[\s:：·|｜\-–—]+/, '').trim();
      currentSection = { key: heading.key, lines: [] };
      sections.push(currentSection);
      if (remainder) {
        currentSection.lines.push({ ...line, text: remainder, bold: true });
      }
      continue;
    }
    if (currentSection) {
      currentSection.lines.push({ ...line, text });
    } else {
      preLines.push({ ...line, text });
      if (inRecent) recentLines.push({ ...line, text });
    }
  }

  const allText = sorted.map((line) => stripCanvasExpandNoise(line.text)).filter(Boolean).join('\n');
  const headerLines = preLines.filter((line) => !/^最近关注/.test(line.text));
  const recentText = recentLines.map((line) => line.text).join(' ');
  const expectSection = sections.find((section) => section.key === 'expect');
  const expectText = expectSection ? expectSection.lines.map((line) => line.text).join(' ') : '';

  const nameLine = sorted.find((line) => line.bold && line.fontSize >= 18) || headerLines[0];
  const name = extractCanvasName(nameLine);
  if (!name) return null;

  const tagsLine = headerLines.find((line) => /\d{1,2}\s*岁/.test(line.text));
  const headerText = headerLines.map((line) => line.text).join('\n');

  const age = parseAge(tagsLine?.text || headerText);
  let degree = parseDegree(tagsLine?.text || headerText) || parseDegree(allText);
  const universityLine = headerLines.find((line) => {
    const text = line.text;
    if (text.length > 40) return false;
    if (/[。！？；]/.test(text)) return false;
    if (/(?:大学|学院|学校)(?:前|期间|时|里)|在读|就读/.test(text)) return false;
    return /大学|学院|学校|University|Institute|College/i.test(text);
  });
  let university = universityLine ? parseUniversity(universityLine.text) : '';
  const companyHeaderLine = headerLines.find(
    (line) =>
      line !== tagsLine &&
      line !== nameLine &&
      line !== universityLine &&
      !/\d{1,2}\s*岁/.test(line.text) &&
      /(?:在职|离职|应届|在校|已离职)/.test(line.text)
  );
  const headerCompany = companyHeaderLine ? cleanCanvasCompanyHeader(companyHeaderLine.text) : '';

  const boundaryY = Math.max(universityLine?.y ?? -1, companyHeaderLine?.y ?? -1, nameLine?.y ?? -1);
  let summaryLines = headerLines.filter(
    (line) =>
      !line.bold &&
      line.fontSize >= 13 &&
      line.y > boundaryY &&
      line !== tagsLine &&
      line !== universityLine &&
      line !== companyHeaderLine
  );
  if (summaryLines.length === 0) {
    summaryLines = headerLines.filter(
      (line) =>
        !line.bold &&
        line.fontSize >= 13 &&
        line !== tagsLine &&
        line !== universityLine &&
        line !== companyHeaderLine &&
        !/\d{1,2}\s*岁/.test(line.text)
    );
  }
  const summary = joinCanvasSummary(summaryLines);

  const workSection = sections.find((section) => section.key === 'work');
  const parsedWork = parseCanvasWorkSection(workSection);
  const work_experience = parsedWork.map(({ company, title, start_date, end_date, description }) => ({
    company,
    title,
    start_date,
    end_date,
    description,
  }));
  const projectSection = sections.find((section) => section.key === 'project');
  const project_experience: ProjectExperienceEntry[] = parseCanvasProjectSection(projectSection);
  const eduSection = sections.find((section) => section.key === 'edu');
  const education_history: EducationEntry[] = parseCanvasEducationSection(eduSection);
  if (!degree) degree = education_history[0]?.degree || '';
  if (!university) university = education_history[0]?.school || '';

  const current_company = work_experience[0]?.company || headerCompany;
  const current_title = work_experience[0]?.title || '';
  const work_years =
    parseWorkYears(tagsLine?.text || headerText) ??
    parseWorkYears(allText) ??
    estimateYearsFromDateRanges(parsedWork.map((entry) => entry.headerText));
  const overseas_years = parseOverseasYears(allText);
  const expected_salary = parseSalary(recentText) || parseSalary(expectText) || parseSalary(headerText);
  const location = parseLocation(recentText) || parseLocation(expectText) || parseLocation(headerText);

  const baseFields: PartialCandidateFields = {
    name,
    age,
    degree,
    work_years,
    overseas_years,
    university,
    current_company,
    current_title,
    expected_salary,
    location,
    phone: parsePhone(allText),
    email: parseEmail(allText),
    wechat: parseWechat(allText),
    summary,
    work_experience,
    education_history,
    project_experience,
    raw_text: truncateRawText(allText),
    selectionUsed: false,
    fontObfuscationDetected: false,
  };

  const detection = evaluateProfileDetection(baseFields, {
    siteId: 'boss',
    url: opts.url,
    selectionUsed: false,
    bodyLength: allText.length,
  });

  return {
    ...baseFields,
    name: detection.sanitizedName || name,
    isProfileDetected: detection.isProfileDetected,
    profileHint: detection.profileHint,
  };
}

export const bossAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    if (ctx.canvasLines && ctx.canvasLines.length > 0) {
      const fromCanvas = parseBossCanvasLines(ctx.canvasLines, { url: ctx.url });
      if (fromCanvas && (fromCanvas.name || (fromCanvas.work_experience && fromCanvas.work_experience.length > 0))) {
        return fromCanvas;
      }
    }

    const { doc, url, title, selectionText, bodyText } = ctx;
    const scopeRoot = findActiveBossResumeRoot(doc);
    const scopeDoc = scopeRoot as Document;
    const scopedBodyText =
      scopeRoot !== doc
        ? cleanText((scopeRoot as HTMLElement).innerText || (scopeRoot as HTMLElement).textContent || '') || bodyText
        : bodyText;

    const snap: BossSnapshot = {
      url,
      pageTitle: title,
      nameText: queryFirstText(scopeDoc, [
        '.resume-detail-wrap .geek-name',
        '.resume-box .geek-name',
        '.geek-name',
        '.resume-name',
        '.candidate-name',
        '.name-box .name',
        '.resume-header .name',
        '.resume-title .name',
        '[class*="geek-name"]',
        '[class*="resume-name"]',
        '[class*="candidate-name"]',
        '[class*="resume-header"] h2',
        '[class*="resume-header"] h1',
        '.resume-detail-wrap h1',
        '.resume-box h1',
        '[class*="name-box"] [class*="name"]',
      ]),
      baseTags: queryAllTexts(
        scopeDoc,
        [
          '.resume-detail-wrap .info-labels span',
          '.geek-base-info span',
          '.base-info-labels span',
          '.info-labels span',
          '.base-info span',
          '[class*="base-info"] span',
          '[class*="geek-info"] span',
        ],
        16
      ),
      expectTexts: queryAllTexts(
        scopeDoc,
        [
          '.geek-expect-box',
          '.expect-item',
          '[class*="expect-position"]',
          '.resume-expect',
          '[class*="expect"]',
          '.salary',
        ],
        8
      ),
      workItems: (() => {
        const direct = queryAllTexts(
          scopeDoc,
          [
            '.resume-detail-wrap .work-exp-item',
            '.geek-resume-dialog .work-exp-item',
            '.work-exp-item',
            '.resume-work-exp .history-item',
            '.work-exp .history-item',
            '.work-exp-box .history-item',
            '.work-exp-box .timeline-item',
            '[class*="work-exp"] .history-item',
            '[class*="work-exp"] .timeline-item',
            '[class*="work-experience"] .history-item',
            '[class*="work-experience"] .timeline-item',
            '.resume-work-list .item',
          ],
          10
        );
        if (direct.length > 0) return direct;
        return queryBossSectionItems(
          scopeRoot,
          /^(?:最近)?(?:工作经历|工作经验|职业经历|工作履历)(?:\s*[（(][^）)]{1,20}[）)]|\s*\d+\s*年(?:\s*\d+\s*个?月)?|\s*共\s*\d+\s*段)?$/,
          10
        );
      })(),
      eduItems: queryAllTexts(
        scopeDoc,
        [
          '.edu-exp-item',
          '.resume-edu-exp .history-item',
          '[class*="edu-exp"] .history-item',
          '[class*="edu-exp"] [class*="item"]',
          '[class*="education"] [class*="item"]',
          '[class*="edu-history"] [class*="item"]',
        ],
        6
      ),
      summaryText: queryFirstText(scopeDoc, [
        '.geek-desc',
        '.advantage-text',
        '.self-eval',
        '[class*="advantage"]',
        '[class*="self-eval"]',
      ]),
      selectionText,
      bodyText: scopedBodyText,
    };

    return parseBossSnapshot(snap);
  },
};
