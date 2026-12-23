/**
 * Minimal, deterministic text normalization and high-confidence contact/name hygiene helpers.
 * Complex semantic extraction (education, work history, projects, skills) is delegated to
 * the workbench AI extraction endpoint so the extension stays site-agnostic and layout-resilient.
 */

export const MAX_RAW_TEXT_LENGTH = 16000;

export const NON_PROFILE_HINT =
  '可直接点击「AI 提取页面信息」，或划选正文 / 多屏截屏后视觉提取';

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

export function truncateRawText(input: string, maxLen = MAX_RAW_TEXT_LENGTH): string {
  const cleaned = cleanText(input);
  if (cleaned.length <= maxLen) return cleaned;
  return cleaned.slice(0, maxLen).trim();
}

/**
 * Detects Private Use Area (PUA) characters commonly used by font-obfuscation anti-scraping.
 */
export function hasFontObfuscation(text: string): boolean {
  if (!text) return false;
  const matches = text.match(/[\uE000-\uF8FF]/g);
  return Boolean(matches && matches.length >= 2);
}

/**
 * Deduplicates consecutive repeated lines (e.g., LinkedIn visually-hidden duplicate spans).
 */
export function dedupeConsecutiveLines(text: string): string {
  const lines = cleanText(text).split('\n');
  const out: string[] = [];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) {
      if (out.length > 0 && out[out.length - 1] !== '') out.push('');
      continue;
    }
    if (out.length > 0 && out[out.length - 1] === line) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

export function parsePhone(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const cn = cleaned.match(/(?<!\d)(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})(?!\d)/);
  if (cn) return cn[1].replace(/[\s-]/g, '');
  return '';
}

export function parseEmail(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const m = cleaned.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return m ? m[0].trim() : '';
}

export function parseWechat(text: string): string {
  const cleaned = cleanText(text);
  if (!cleaned) return '';
  const m = cleaned.match(/(?:微信(?:号)?|WeChat|wx)[:：\s]*([A-Za-z][A-Za-z0-9_-]{4,24})/i);
  return m ? m[1].trim() : '';
}

const SITE_BRAND_OR_NAV_NAME_RE =
  /^(?:BOSS直聘|猎聘|猎聘网|脉脉|领英|LinkedIn|Google\s*Scholar|谷歌学术|GitHub|知乎|首页|推荐牛人|搜索牛人|沟通|消息|职位|简历|人才库|工作台|个人中心|登录|注册|Sign\s+in|Log\s+in|Feed|Home|Search|Jobs|Messaging|Notifications|My\s+Network|People\s+also\s+viewed|Recruiter|Talent\s+Solutions)$/i;

/**
 * Conservative person-name sanitizer for 0-token radar sniffing.
 * Returns empty string rather than polluting the form with site/navigation headings.
 */
export function stripCandidateNameNoise(raw: string | null | undefined): string {
  let s = cleanInline(raw);
  if (!s) return '';

  // Remove unread counters like "(3) Alice Smith | LinkedIn"
  s = s.replace(/^\(\d+\)\s*/, '');
  // Strip common site suffixes in <title>
  s = s.replace(
    /\s*[|｜\-–—•·_]\s*(?:LinkedIn|领英|BOSS直聘|BOSS|直聘|猎聘网?|猎聘通|脉脉|Google\s*Scholar|谷歌学术|GitHub|牛人简历|在线简历|个人简历|简历详情|Profile|Professional\s+Profile).*$/i,
    ''
  );
  // Strip degree / status badges appended to name
  s = s.replace(
    /\s*(?:,\s*(?:Ph\.?D\.?|PhD|MBA|M\.?D\.?|PMP)|[（(][^）)]{0,24}[）)]|刚刚活跃|今日活跃|本周活跃|本月活跃|在线|已认证|实名认证|1st|2nd|3rd\+?|·\s*\d+(?:st|nd|rd)).*$/i,
    ''
  );
  s = s.replace(/(?:的)?(?:在线)?(?:个人)?简历\s*$/, '').trim();

  if (!s || s.length < 2 || s.length > 42) return '';
  if (SITE_BRAND_OR_NAV_NAME_RE.test(s)) return '';
  if (/[0-9]{4,}|https?:\/\/|@/.test(s)) return '';
  if (/[。！？；;:]/.test(s)) return '';

  // If mixed Chinese + spaces with more than 2 tokens, keep only the leading plausible name or reject
  if (/[\u4e00-\u9fff]/.test(s)) {
    const cnMatch = s.match(/^([\u4e00-\u9fff]{2,4}(?:先生|女士|博士|同学)?)(?:\s|$)/);
    if (cnMatch && s.length <= 10) return cnMatch[1];
    if (s.length > 12) return '';
  }

  return s;
}

const LOCAL_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '成都', '武汉', '西安', '天津',
  '重庆', '苏州', '宁波', '无锡', '佛山', '东莞', '珠海', '雄安', '合肥', '青岛',
  '大连', '厦门', '长沙', '济南', '福州', '郑州', '沈阳', '哈尔滨', '昆明',
  '新加坡', '香港', '美国', '英国', '德国', '瑞士', '日本',
];

export interface LocalProfileClues {
  degree: string;
  university: string;
  current_company: string;
  current_title: string;
  work_years: number | null;
  overseas_years: number | null;
  age: number | null;
  gender: string;
  expected_salary: string;
  location: string;
}

/**
 * Lightweight 0-token local clue extraction from distilled page text so the in-page
 * capsule and radar can immediately show accurate Top 3 demand matches before any AI call.
 */
export function sniffLocalProfileClues(rawText: string): LocalProfileClues {
  const text = cleanText(rawText);
  if (!text) {
    return {
      degree: '',
      university: '',
      current_company: '',
      current_title: '',
      work_years: null,
      overseas_years: null,
      age: null,
      gender: '',
      expected_salary: '',
      location: '',
    };
  }

  let degree = '';
  if (/博士后|博后|Postdoc/i.test(text)) degree = '博士后';
  else if (/博士|Ph\.?D/i.test(text)) degree = '博士';
  else if (/硕士|Master|M\.S\.|研究生/i.test(text)) degree = '硕士';
  else if (/本科|Bachelor|B\.S\./i.test(text)) degree = '本科';

  let gender = '';
  if (/(?:性别[：:\s]*)?男(?:\b|[\s|·/，,]|$)/.test(text)) gender = '男';
  else if (/(?:性别[：:\s]*)?女(?:\b|[\s|·/，,]|$)/.test(text)) gender = '女';

  let age: number | null = null;
  const ageMatch = text.match(/(\d{2})\s*岁/);
  if (ageMatch) {
    const a = Number.parseInt(ageMatch[1], 10);
    if (a >= 18 && a <= 70) age = a;
  }

  let work_years: number | null = null;
  const wyMatch =
    text.match(/(\d+(?:\.\d+)?)\s*年(?:以上|\+)?(?:全职|相关)?工作经[验历]/) ||
    text.match(/[|｜]\s*(\d+(?:\.\d+)?)\s*年(?:\s*[|｜]|$)/);
  if (wyMatch) work_years = Number.parseFloat(wyMatch[1]);

  let overseas_years: number | null = null;
  const ovMatch =
    text.match(/海外(?:工作|科研|留学|博后|研究|经历|经验)?\s*(\d+(?:\.\d+)?)\s*年/) ||
    text.match(/(\d+(?:\.\d+)?)\s*年(?:以上|\+)?海外/);
  if (ovMatch) overseas_years = Number.parseFloat(ovMatch[1]);

  let expected_salary = '';
  const salMatch = text.match(/(\d{2,3})\s*[-~至到]\s*(\d{2,3})\s*[万wW]/);
  const salKMatch = text.match(/(\d{1,3})\s*[-~至到]\s*(\d{1,3})\s*[kK]\b/);
  if (salMatch) expected_salary = `${salMatch[1]}-${salMatch[2]}万/年`;
  else if (salKMatch) expected_salary = `${salKMatch[1]}-${salKMatch[2]}K`;

  const unis = new Set<string>();
  const cnUnis = text.match(/[\u4e00-\u9fff]{2,14}(?:大学|学院|理工|研究院)/g) || [];
  for (const u of cnUnis) {
    if (u.length <= 16 && !/有限公司|集团|科技|技术/.test(u)) unis.add(u);
  }
  const enUnis =
    text.match(
      /\b(?:ETH Zurich|MIT|Stanford University|Harvard University|Oxford|Cambridge|Imperial College|NUS|NTU|CMU|UC Berkeley|Caltech|EPFL|University of [A-Z][a-z]+|[A-Z][a-z]{3,}(?:\s+[A-Z][a-z]+)?\s+University)\b/g
    ) || [];
  for (const u of enUnis) {
    if (u === 'State University') continue;
    unis.add(u);
  }
  const university = Array.from(unis).slice(0, 3).join(' / ');

  let current_company = '';
  let current_title = '';
  const bossExpLine = text.match(
    /(?:工作经历\s+)?([\u4e00-\u9fffA-Za-z0-9()（）]{2,28}(?:有限公司|股份有限公司|集团|研究院|实验室|大学|医院|科技公司|外贸公司|贸易公司|中心))\s*[|｜]\s*([^\n\d]{2,28}?)(?:\s+20\d{2}|\s*$|\n)/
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

  let location = '';
  const focusLine = text.match(/(?:最近关注|期望城市|期望地点|求职意向)[：:\s]*([^\n]+)/);
  if (focusLine) {
    const cities = LOCAL_CITIES.filter((c) => focusLine[1].includes(c));
    if (cities.length > 0) location = cities.slice(0, 2).join(' / ');
  }
  if (!location) {
    const nonOrgText = text
      .split('\n')
      .filter((l) => !/(?:有限公司|股份有限公司|集团)/.test(l))
      .join('\n');
    location = LOCAL_CITIES.find((c) => nonOrgText.includes(c)) || '';
  }

  return {
    degree,
    university,
    current_company,
    current_title,
    work_years,
    overseas_years,
    age,
    gender,
    expected_salary,
    location,
  };
}
