/**
 * Pure text normalization & field parsing utilities shared by all site adapters.
 * Safe to run in both browser content scripts and Node unit tests.
 */

export const MAX_RAW_TEXT_LENGTH = 12000;

export const NON_PROFILE_HINT =
  '未检测到单人简历详情，可划选正文后用「全文 AI 解析」或「截屏视觉解析」';

const ZERO_WIDTH_RE = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u00AD]/g;

export function stripZeroWidth(input: string | null | undefined): string {
  if (!input) return '';
  return input.replace(ZERO_WIDTH_RE, '').replace(/[\u00A0\u3000]/g, ' ');
}

export function cleanText(input: string | null | undefined): string {
  if (!input) return '';
  return stripZeroWidth(input)
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function cleanInline(input: string | null | undefined): string {
  return cleanText(input).replace(/\s*\n\s*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
}

export function cleanPunctuation(input: string | null | undefined): string {
  const inline = cleanInline(input);
  if (!inline) return '';
  return inline
    .replace(/([·•|｜/,:：，、;；—–-])(?:\s*\1)+/g, '$1')
    .replace(/^[·•|｜/,:：，、;；\-—–\s]+/, '')
    .replace(/[·•|｜/,:：，、;；\-—–\s]+$/, '')
    .trim();
}

const DATE_RANGE_NOISE_RE =
  /(?:\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+)?(?:19|20)\d{2}(?:[./年-]\d{1,2}月?)?\s*[-~～至—–]\s*(?:至今|现在|目前|Present|Current|Now|(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+)?(?:19|20)\d{2}(?:[./年-]\d{1,2}月?)?)/gi;

const INLINE_DURATION_NOISE_RE =
  /(?:[·•|｜(（\s]*(?:\d{1,2}\s*(?:yrs?|years?|年)\s*)?(?:\d{1,2}\s*(?:mos?|months?|个月))[)）]?|\b\d{1,2}\s*(?:yrs?|years?)\b)/gi;

const TITLE_NOISE_SUFFIX_RE =
  /(?:\s*[·•|｜/—–-]\s*(?:Full[- ]?time|Part[- ]?time|Contract|Freelance|Internship|Self[- ]?employed|全职|兼职|实习|社招|校招|外包|在职|已认证|认证|活跃|在线))+$|\s*[（(](?:急聘|热招|全职|兼职|实习|在职|已认证|认证|可内推|高薪|双休|偏技术|偏管理)[）)]\s*$/gi;

const COMPANY_NOISE_SUFFIX_RE =
  /(?:\s*[·•|｜/—–-]\s*(?:Full[- ]?time|Part[- ]?time|Contract|Internship|Self[- ]?employed|全职|兼职|实习|已认证|未认证|已上市|上市公司|未融资|不需要融资|[A-E]轮(?:及以上)?))+$|\s*[（(](?:已认证|未认证|已上市|上市公司|全职|实习|外包)[）)]\s*$/gi;

export function cleanJobTitle(input: string | null | undefined): string {
  const base = cleanPunctuation(
    cleanInline(input)
      .replace(DATE_RANGE_NOISE_RE, ' ')
      .replace(INLINE_DURATION_NOISE_RE, ' ')
  );
  let prev = '';
  let curr = base;
  while (curr !== prev) {
    prev = curr;
    curr = cleanPunctuation(curr.replace(TITLE_NOISE_SUFFIX_RE, ''));
  }
  return curr.slice(0, 60);
}

export function cleanCompanyName(input: string | null | undefined): string {
  const base = cleanPunctuation(
    cleanInline(input)
      .replace(/^(?:现就职于|目前就职于|就职于|任职于|当前公司[:：\s]*|目前公司[:：\s]*|所在公司[:：\s]*)/, '')
      .replace(DATE_RANGE_NOISE_RE, ' ')
      .replace(INLINE_DURATION_NOISE_RE, ' ')
  );
  let prev = '';
  let curr = base;
  while (curr !== prev) {
    prev = curr;
    curr = cleanPunctuation(curr.replace(COMPANY_NOISE_SUFFIX_RE, ''));
  }
  return curr.slice(0, 60);
}

export function truncateRawText(input: string, maxLen = MAX_RAW_TEXT_LENGTH): string {
  const cleaned = cleanText(input);
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim();
}

/**
 * Detects Private Use Area (PUA) characters commonly injected by BOSS/Maimai font-obfuscation anti-scraping.
 */
export function hasFontObfuscation(text: string): boolean {
  if (!text) return false;
  const matches = text.match(/[\uE000-\uF8FF]/g);
  return Boolean(matches && matches.length >= 2);
}

export function parseDegree(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  if (/博士后|\bpost[\s-]?doc(?:toral)?\b/i.test(cleaned)) return '博士后';
  if (
    /(?:工学|理学|医学|法学|哲学|经济学|管理学|统招|在读|全日制)?博士|\bph\.?\s*d\.?\b|\bd\.?\s*phil\.?\b|\bdr\.?-?ing\.?\b|\bdoctorate\b|\bdoctor\s+of\s+[a-z]+\b/i.test(
      cleaned
    )
  ) {
    return '博士';
  }
  if (
    /(?:工学|理学|医学|法学|经济学|管理学|统招|全日制|双一流|专业|学术)?硕士|研究生|\bmaster(?:'s|\s+(?:of|in|degree))\b|\bm\.?\s*s\.?\s*c?\.?\b(?=\s|$|[,.;，。/·|])|\bmsc\b|\bm\.?\s*eng\.?\b|\bm\.?\s*phil\.?\b|\bm\.?\s*tech\.?\b|\bm\.a\.?\b(?=\s|$|[,.;，。/·|])|\be?mba\b|\bmpa\b/i.test(
      cleaned
    )
  ) {
    return '硕士';
  }
  if (
    /(?:统招|全日制|重点|双一流)?本科|学士|\bbachelor(?:'s|\s+(?:of|in|degree))\b|\bb\.?\s*s\.?\s*c?\.?\b(?=\s|$|[,.;，。/·|])|\bbsc\b|\bb\.?\s*eng\.?\b|\bb\.?\s*tech\.?\b|\bb\.a\.?\b(?=\s|$|[,.;，。/·|])/i.test(
      cleaned
    )
  ) {
    return '本科';
  }
  if (/大专|专科|\bassociate\s+degree\b/i.test(cleaned)) return '大专';
  return '';
}

export function parseAge(text: string, referenceYear = new Date().getFullYear()): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const explicit = cleaned.match(/(?:年龄[:：\s]*)?([2-6]\d)\s*周?岁/);
  if (explicit) {
    const val = Number(explicit[1]);
    if (val >= 20 && val <= 68) return val;
  }

  const labelAge = cleaned.match(/年龄[:：\s]+([2-6]\d)(?!\d)/);
  if (labelAge) {
    const val = Number(labelAge[1]);
    if (val >= 20 && val <= 68) return val;
  }

  // Only treat YYYY.MM as birth date when accompanied by explicit birth / gender context
  const birthContextPatterns = [
    /(?:出生(?:年月|日期)?|生于|生日|born|dob)[^\n\d]{0,8}(19[5-9]\d|200[0-5])(?:\s*[年./-]\s*(?:0?[1-9]|1[0-2]))?/i,
    /(?:男|女)\s*[|｜/·•,，\s]+\s*(19[5-9]\d|200[0-5])\s*[年./-]\s*(?:0?[1-9]|1[0-2])(?![\s]*[-~～至])/,
    /(19[5-9]\d|200[0-5])\s*年(?:\s*(?:0?[1-9]|1[0-2])\s*月)?\s*(?:出生|生)(?!产|活|态)/,
  ];
  for (const re of birthContextPatterns) {
    const m = cleaned.match(re);
    if (m) {
      const approxAge = referenceYear - Number(m[1]);
      if (approxAge >= 20 && approxAge <= 68) return approxAge;
    }
  }
  return null;
}

const MONTH_MAP: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

interface MonthInterval {
  start: number;
  end: number;
}

function toMonthIndex(year: number, month = 1): number {
  const clampedMonth = Math.min(12, Math.max(1, month));
  return year * 12 + (clampedMonth - 1);
}

function mergeIntervals(intervals: MonthInterval[]): MonthInterval[] {
  if (intervals.length === 0) return [];
  const sorted = [...intervals].sort((a, b) => a.start - b.start);
  const merged: MonthInterval[] = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = sorted[i];
    const last = merged[merged.length - 1];
    if (cur.start <= last.end + 1) {
      last.end = Math.max(last.end, cur.end);
    } else {
      merged.push({ ...cur });
    }
  }
  return merged;
}

function extractDateIntervalsFromText(text: string, referenceDate = new Date()): MonthInterval[] {
  const cleaned = cleanText(text);
  if (!cleaned) return [];
  const nowYear = referenceDate.getFullYear();
  const nowMonth = referenceDate.getMonth() + 1;
  const nowIdx = toMonthIndex(nowYear, nowMonth);
  const intervals: MonthInterval[] = [];

  // 1. Numeric YYYY.MM - YYYY.MM / 至今 / Present
  const numMonthRe =
    /(19[7-9]\d|20[0-2]\d)\s*[./年-]\s*(0?[1-9]|1[0-2])月?\s*[-~～至—–]+\s*(?:(至今|现在|目前|Present|Current|Now)|(19[7-9]\d|20[0-2]\d)\s*[./年-]\s*(0?[1-9]|1[0-2])月?)/gi;
  for (const m of cleaned.matchAll(numMonthRe)) {
    const startIdx = toMonthIndex(Number(m[1]), Number(m[2]));
    const endIdx = m[3] ? nowIdx : toMonthIndex(Number(m[4]), Number(m[5]));
    if (endIdx > startIdx && endIdx - startIdx <= 45 * 12) {
      intervals.push({ start: startIdx, end: endIdx });
    }
  }

  // 2. English Month YYYY - Month YYYY / Present (e.g., Jul 2020 - Present, Sep 2018 - Jun 2022)
  const enMonthRe =
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(19[7-9]\d|20[0-2]\d)\s*[-~～至—–]+\s*(?:(Present|Current|Now|至今)|(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(19[7-9]\d|20[0-2]\d))/gi;
  for (const m of cleaned.matchAll(enMonthRe)) {
    const sMon = MONTH_MAP[m[1].toLowerCase()] ?? 1;
    const startIdx = toMonthIndex(Number(m[2]), sMon);
    let endIdx = nowIdx;
    if (!m[3] && m[4] && m[5]) {
      const eMon = MONTH_MAP[m[4].toLowerCase()] ?? 12;
      endIdx = toMonthIndex(Number(m[5]), eMon);
    }
    if (endIdx > startIdx && endIdx - startIdx <= 45 * 12) {
      intervals.push({ start: startIdx, end: endIdx });
    }
  }

  // 3. Year-only ranges YYYY - YYYY / Present / 至今 (only when not already matched with month)
  const yearOnlyRe =
    /(?<![./\d-])(19[7-9]\d|20[0-2]\d)年?\s*[-~～至—–]+\s*(?:(至今|现在|目前|Present|Current|Now)|(19[7-9]\d|20[0-2]\d)年?(?![./\d-]))/gi;
  for (const m of cleaned.matchAll(yearOnlyRe)) {
    const startYear = Number(m[1]);
    const startIdx = toMonthIndex(startYear, 1);
    const endIdx = m[2] ? nowIdx : toMonthIndex(Number(m[3]), 1);
    if (endIdx > startIdx && endIdx - startIdx <= 45 * 12) {
      // Skip if an existing month-precise interval already covers nearly the same years
      const alreadyCovered = intervals.some(
        (iv) => Math.abs(iv.start - startIdx) < 12 && Math.abs(iv.end - endIdx) < 12
      );
      if (!alreadyCovered) {
        intervals.push({ start: startIdx, end: endIdx });
      }
    }
  }

  return intervals;
}

export function estimateYearsFromDateRanges(
  entries: string[],
  referenceDate = new Date()
): number | null {
  const intervals: MonthInterval[] = [];
  for (const entry of entries) {
    intervals.push(...extractDateIntervalsFromText(entry, referenceDate));
  }
  if (intervals.length === 0) return null;

  const merged = mergeIntervals(intervals);
  const totalMonths = merged.reduce((sum, iv) => sum + Math.max(0, iv.end - iv.start), 0);
  if (totalMonths <= 0) return null;

  const years = Math.min(45, Math.round((totalMonths / 12) * 10) / 10);
  return years > 0 ? years : null;
}

export function parseWorkYears(text: string): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const cnMatch = cleaned.match(/(\d{1,2}(?:\.\d)?)\s*年(?:以上)?(?:工作)?(?:经验|工龄|从业|工作年限|研发经验)/);
  if (cnMatch) {
    const val = Number(cnMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }

  const labelMatch = cleaned.match(/(?:工作年限|工作经验|从业年限|工龄)[:：\s]*(\d{1,2}(?:\.\d)?)\s*年?/);
  if (labelMatch) {
    const val = Number(labelMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }

  // Short tag pattern like "8年 | 硕士" or "10年以上"
  const shortMatch = cleaned.match(/(?:^|[\s|/·•])(\d{1,2})\s*年(?:以上)?(?=$|[\s|/·•])/);
  if (shortMatch) {
    const val = Number(shortMatch[1]);
    if (val >= 1 && val <= 40) return val;
  }

  const enMatch = cleaned.match(
    /(?:over\s+)?(\d{1,2}(?:\.\d)?)\+?\s*(?:yrs?|years?)\s+(?:of\s+)?(?:work\s+|industry\s+|professional\s+|R&D\s+|research\s+)?experience/i
  );
  if (enMatch) {
    const val = Number(enMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }

  if (/应届生|应届毕业|在校生|202[5-9]届/.test(cleaned)) {
    return 0;
  }
  return null;
}

const OVERSEAS_UNIVERSITY_RE =
  /\b(?:Stanford|MIT|Massachusetts Institute of Technology|Harvard|CMU|Carnegie Mellon|UC Berkeley|Berkeley|Caltech|Princeton|Yale|Columbia University|Cornell|UCLA|UCSD|University of Washington|University of Michigan|Georgia Tech|UIUC|UT Austin|NYU|UPenn|University of Pennsylvania|Oxford|Cambridge|Imperial College|UCL|University College London|ETH\s+Zurich|EPFL|NUS|National University of Singapore|NTU|Nanyang Technological|University of Toronto|Waterloo|McGill|University of Tokyo|Kyoto University|KAIST|TU Munich|Technical University of Munich|RWTH Aachen|Max Planck|Delft|TU Delft|KTH|University of Melbourne|UNSW|University of Sydney)\b|斯坦福大学|麻省理工|哈佛大学|卡内基梅隆|加州大学|加州理工|普林斯顿|耶鲁大学|哥伦比亚大学|康奈尔大学|牛津大学|剑桥大学|帝国理工|伦敦大学学院|苏黎世联邦理工|洛桑联邦理工|新加坡国立大学|南洋理工大学|多伦多大学|滑铁卢大学|东京大学|京都大学|慕尼黑工业大学|墨尔本大学|悉尼大学/i;

const OVERSEAS_BIGTECH_RE =
  /\b(?:Google DeepMind|DeepMind|OpenAI|Anthropic|Waymo|SpaceX|Stripe|Databricks|Snowflake|Palantir|ASML|Jane Street|Two Sigma|Citadel|CERN|Bell Labs|Meta AI|FAIR|xAI|Scale AI|NVIDIA|Google|Apple|Amazon|Microsoft Research|Meta)\b/i;

const OVERSEAS_LOCATION_RE =
  /\b(?:United States|USA|California|Silicon Valley|Bay Area|San Francisco|San Jose|Mountain View|Palo Alto|Menlo Park|Santa Clara|Cupertino|Seattle|Redmond|New York|Boston|Austin|London|United Kingdom|UK|Cambridge,\s*UK|Zurich|Switzerland|Lausanne|Munich|Berlin|Germany|Singapore|Tokyo|Japan|Toronto|Vancouver|Canada|Sydney|Melbourne|Australia|Paris|France|Amsterdam|Netherlands|Stockholm|Sweden)\b|美国|英国|德国|瑞士|新加坡|日本|加拿大|澳大利亚|法国|荷兰|瑞典|硅谷|湾区|旧金山|圣何塞|纽约|波士顿|西雅图|伦敦|苏黎世|慕尼黑|东京/i;

const MAINLAND_CHINA_CITY_RE =
  /北京|上海|深圳|广州|杭州|苏州|成都|南京|武汉|西安|天津|重庆|合肥|长沙|厦门|青岛|大连|宁波|无锡|珠海|中关村|张江|中国大陆|\b(?:Beijing|Shanghai|Shenzhen|Guangzhou|Hangzhou|Suzhou|Chengdu|Nanjing|Wuhan|Xi'?an|China)\b/i;

function isOverseasEntry(line: string): boolean {
  if (!line || line.length < 4) return false;
  const hasOverseasUni = OVERSEAS_UNIVERSITY_RE.test(line);
  const hasOverseasLoc = OVERSEAS_LOCATION_RE.test(line);
  const hasOverseasTech = OVERSEAS_BIGTECH_RE.test(line);
  const hasDomesticCity = MAINLAND_CHINA_CITY_RE.test(line);

  if (hasOverseasUni || hasOverseasLoc) {
    // Allow if overseas university or explicit overseas location appears (even if note says "拟回国 · 北京")
    return true;
  }
  if (hasOverseasTech && !hasDomesticCity) {
    // Exclude domestic branches like "微软亚洲研究院 北京" or "Microsoft China"
    if (/亚洲研究院|中国|亚太研发|北京|上海|深圳/.test(line)) return false;
    return true;
  }
  return false;
}

export function estimateOverseasYearsFromRanges(
  text: string,
  referenceDate = new Date()
): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const lines = cleaned
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);

  const intervals: MonthInterval[] = [];
  let fallbackDurationMonths = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineHasDate = extractDateIntervalsFromText(line, referenceDate).length > 0;
    const nextLine = lines[i + 1] || '';
    const nextLooksLikeStandaloneDateLine =
      !lineHasDate &&
      nextLine.length <= 48 &&
      !MAINLAND_CHINA_CITY_RE.test(nextLine) &&
      extractDateIntervalsFromText(nextLine, referenceDate).length > 0 &&
      !/[\u4e00-\u9fa5]{3,}(?:公司|研究院|大学|学院|实验室)/.test(nextLine);
    const windowLine = nextLooksLikeStandaloneDateLine ? `${line} ${nextLine}` : line;

    if (!isOverseasEntry(windowLine)) continue;

    const lineIntervals = extractDateIntervalsFromText(windowLine, referenceDate);
    if (lineIntervals.length > 0) {
      intervals.push(...lineIntervals);
    } else {
      // Fallback: explicit duration tag on an overseas line, e.g. "Google DeepMind · 4 yrs 6 mos"
      const durMatch = windowLine.match(
        /(?:(\d{1,2})\s*(?:yrs?|years?|年))?\s*(?:(\d{1,2})\s*(?:mos?|months?|个月))?/i
      );
      if (durMatch && (durMatch[1] || durMatch[2])) {
        const yrs = durMatch[1] ? Number(durMatch[1]) : 0;
        const mos = durMatch[2] ? Number(durMatch[2]) : 0;
        if (yrs > 0 || mos > 0) {
          fallbackDurationMonths += yrs * 12 + mos;
        }
      }
    }
  }

  if (intervals.length > 0) {
    const merged = mergeIntervals(intervals);
    const totalMonths = merged.reduce((sum, iv) => sum + Math.max(0, iv.end - iv.start), 0);
    if (totalMonths > 0) {
      return Math.min(40, Math.round((totalMonths / 12) * 10) / 10);
    }
  }

  if (fallbackDurationMonths > 0) {
    return Math.min(40, Math.round((fallbackDurationMonths / 12) * 10) / 10);
  }

  return null;
}

export function parseOverseasYears(text: string, referenceDate = new Date()): number | null {
  const cleaned = cleanText(text);
  if (!cleaned) return null;

  const m = cleaned.match(/海外(?:工作|科研|留学|学习|从业|经历|背景)?[^\d\n]{0,8}(\d{1,2}(?:\.\d)?)\s*年/);
  if (m) {
    const val = Number(m[1]);
    if (val >= 0 && val <= 40) return val;
  }

  const rev = cleaned.match(/(\d{1,2}(?:\.\d)?)\s*年(?:以上)?海外(?:工作|科研|留学|学习|经历|背景)/);
  if (rev) {
    const val = Number(rev[1]);
    if (val >= 0 && val <= 40) return val;
  }

  const en = cleaned.match(
    /(\d{1,2}(?:\.\d)?)\+?\s*(?:yrs?|years?)\s+(?:of\s+)?(?:overseas|international|abroad|US|UK|Europe|Singapore)\s+(?:work\s+|research\s+)?experience/i
  );
  if (en) {
    const val = Number(en[1]);
    if (val >= 0 && val <= 40) return val;
  }

  return estimateOverseasYearsFromRanges(cleaned, referenceDate);
}

export function parseSalary(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const patterns: RegExp[] = [
    /(\d{1,3}(?:\.\d)?\s*[-~～至]\s*\d{1,3}(?:\.\d)?\s*[kKwW万](?:\s*[·*×]\s*\d{2}薪)?(?:\s*\/\s*[年月])?)/,
    /(年薪\s*\d{1,3}(?:\.\d)?(?:\s*[-~～至]\s*\d{1,3}(?:\.\d)?)?\s*[wW万]\+?)/,
    /(?:期望薪资|目前年薪|薪资要求)[:：\s]*(\d{1,3}(?:\.\d)?(?:\s*[-~～至]\s*\d{1,3}(?:\.\d)?)?\s*[kKwW万]\+?(?:\s*[·*×]\s*\d{2}薪)?(?:\s*\/\s*[年月])?)/,
    /(月薪\s*\d{1,3}(?:\.\d)?(?:\s*[-~～至]\s*\d{1,3}(?:\.\d)?)?\s*[kK万])/,
    /((?:\$|USD\s*)\d{2,3}[kK](?:\s*[-~]\s*(?:\$|USD\s*)?\d{2,3}[kK])?)/i,
  ];
  for (const re of patterns) {
    const m = cleaned.match(re);
    if (m) return cleanInline(m[1]).replace(/^(?:期望薪资|目前年薪|薪资要求)[:：\s]*/, '');
  }
  return '';
}

export function parsePhone(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const m = cleaned.match(/(?<!\d)(?:\+?86[\s-]?)?(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})(?!\d)/);
  if (!m) return '';
  return m[1].replace(/[\s-]/g, '');
}

const NON_EMAIL_TLDS = new Set(['png', 'jpg', 'jpeg', 'gif', 'svg', 'webp', 'ico', 'css', 'js', 'map', 'woff', 'woff2']);

export function parseEmail(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  for (const m of cleaned.matchAll(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g)) {
    const candidate = m[0].replace(/[.,;:!?)]+$/, '').toLowerCase();
    const tld = candidate.split('.').pop() || '';
    if (!NON_EMAIL_TLDS.has(tld)) {
      return candidate;
    }
  }
  return '';
}

export function parseWechat(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const m = cleaned.match(/(?:微信(?:号)?|WeChat|VX|vx)[:：\s]*([A-Za-z][-_A-Za-z0-9]{5,24})/);
  return m ? m[1] : '';
}

const MAJOR_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '苏州', '成都', '武汉', '西安',
  '天津', '重庆', '合肥', '长沙', '厦门', '青岛', '大连', '宁波', '无锡', '珠海',
  '济南', '郑州', '沈阳', '哈尔滨', '长春', '福州', '香港', '澳门', '台北',
  'Singapore', 'London', 'New York', 'San Francisco', 'San Jose', 'Boston', 'Seattle',
  'Zurich', 'Munich', 'Tokyo', 'Cambridge', 'Oxford', 'Stanford', 'Bay Area',
];

export function parseLocation(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const explicit = cleaned.match(/(?:所在地|现居|期望城市|工作地点|城市|Location)[:：\s]*([^\n|,，/·]{2,24})/i);
  if (explicit) {
    return cleanPunctuation(explicit[1]);
  }
  for (const city of MAJOR_CITIES) {
    if (cleaned.includes(city)) return city;
  }
  return '';
}

export function parseUniversity(text: string): string {
  const base = cleanText(text);
  if (!base) return '';
  const cleaned = base
    .replace(/(?:本科|硕士|博士|研究生)?(?:毕业于|就读于|曾就读于|任职于|来自于|来自)/g, ' ')
    .replace(/(?:学院路|大学路|大学城|高校园|科技园)/g, ' ');

  // Prefer explicit Chinese universities before colleges/departments
  const cnUnivMatch = cleaned.match(/([\u4e00-\u9fa5]{2,10}?大学)/);
  if (cnUnivMatch) {
    return cnUnivMatch[1];
  }
  const cnInstMatch = cleaned.match(
    /([\u4e00-\u9fa5]{2,12}?(?:科学院|研究院|学院|理工|科大|清华|北大|复旦|交大|浙大|南大|中科大|哈工大))/
  );
  if (cnInstMatch && !/^(?:有限公司|科技学院|商学院)$/.test(cnInstMatch[1])) {
    return cnInstMatch[1];
  }
  // English university / institute pattern
  const enPatterns = [
    /\b((?:University|Institute|College|School)\s+of\s+[A-Z][A-Za-z&.,'\-\s]{2,48})/,
    /\b([A-Z][A-Za-z&.'\-]+(?:\s+[A-Z][A-Za-z&.'\-]+){0,4}\s+(?:University|Institute of Technology|College|ETH|EPFL|MIT|Caltech|Stanford|Harvard|Oxford|Cambridge))/,
    /\b(ETH\s+Zurich|EPFL|MIT|Caltech|Stanford|Harvard|Oxford|Cambridge)\b/,
  ];
  for (const re of enPatterns) {
    const m = cleaned.match(re);
    if (m) return cleanPunctuation(m[1]);
  }
  return '';
}

const NON_PERSON_EXACT_SET = new Set([
  'boss直聘',
  '直聘',
  '推荐牛人',
  '搜索牛人',
  '牛人列表',
  '沟通',
  '职位管理',
  '全部职位',
  '热招职位',
  '猎聘',
  '猎聘通',
  '人才搜索',
  '简历搜索',
  '简历管理',
  '脉脉',
  '人脉',
  '职言',
  '动态',
  '首页',
  '主页',
  '工作台',
  '腿毛工作台',
  '登录',
  '注册',
  '消息',
  '通知',
  '个人中心',
  '个人简介',
  '个人主页',
  '个人简历',
  '简历详情',
  '设置',
  '关于我们',
  '帮助中心',
  '师资队伍',
  '教师名录',
  '师资力量',
  '人才招聘',
  '新闻公告',
  '新闻动态',
  '搜索结果',
  '无标题',
  '新标签页',
  'linkedin',
  'feed',
  'home',
  'search',
  'people',
  'jobs',
  'messaging',
  'notifications',
  'my network',
  'google scholar',
  'sign in',
  'log in',
  'faculty directory',
  'people directory',
  'faculty',
  'about us',
  'dashboard',
  'resume',
  'cv',
  'curriculum vitae',
  'profile',
  'bio',
  'biography',
  'untitled',
  'new tab',
  '404',
  'not found',
]);

const NON_PERSON_PATTERN =
  /(?:首页\s+职位|推荐牛人|搜索牛人|搜索结果|职位列表|简历列表|师资队伍|教师名录|版权所有|登录\s*[/|]\s*注册|Copyright|All Rights Reserved|https?:\/\/|\.com\b|\.cn\b|菜单|导航)/i;

export function isNonPersonName(name: string): boolean {
  const trimmed = cleanPunctuation(name);
  if (!trimmed) return true;
  const lower = trimmed.toLowerCase();
  if (NON_PERSON_EXACT_SET.has(lower)) return true;
  if (NON_PERSON_PATTERN.test(trimmed)) return true;
  if (/^\d+$/.test(trimmed)) return true;
  if (trimmed.length > 28) return true;

  // Pure CJK string longer than 8 chars is almost never a personal name
  if (/^[\u4e00-\u9fa5]+$/.test(trimmed) && trimmed.length > 8) return true;

  // Multiple space-separated Chinese tokens look like a nav bar ("首页 职位 公司 校园")
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  if (tokens.length >= 4 && tokens.every((t) => /[\u4e00-\u9fa5]/.test(t))) return true;
  if (tokens.length > 5) return true;

  return false;
}

export function stripCandidateNameNoise(raw: string): string {
  if (!raw) return '';
  const cleaned = cleanInline(raw)
    .replace(/[（(][^）)]{0,32}[）)]/g, '')
    .replace(/\s*[-|·•—–].*$/, '')
    .replace(
      /(?:在线|刚刚活跃|今日活跃|本周活跃|本月活跃|近半年活跃|离职-随时到岗|在职-考虑机会|在职-暂不考虑|在职-月内到岗|已认证|实名认证|VIP)/g,
      ''
    )
    .trim()
    .slice(0, 40);
  const normalized = cleanPunctuation(cleaned);
  return isNonPersonName(normalized) ? '' : normalized;
}
