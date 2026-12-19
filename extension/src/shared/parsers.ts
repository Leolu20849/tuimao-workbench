/**
 * Pure text normalization & field parsing utilities shared by all site adapters.
 * Safe to run in both browser content scripts and Node unit tests.
 */

export const MAX_RAW_TEXT_LENGTH = 12000;

export function cleanText(input: string | null | undefined): string {
  if (!input) return '';
  return input
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function cleanInline(input: string | null | undefined): string {
  return cleanText(input).replace(/\s*\n\s*/g, ' ').trim();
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
  if (!text) return '';
  if (/博士后|\bpost[\s-]?doc(?:toral)?\b/i.test(text)) return '博士后';
  if (/博士|\bph\.?\s*d\.?\b|\bdoctor(?:ate|\s+of|\s+in)?\b|\bd\.phil\b/i.test(text)) return '博士';
  if (/硕士|研究生|\bmaster(?:'s|\s+of|\s+in)?\b|\bm\.s\.c?\.?\b|\bmsc\b|\bm\.?eng\.?\b|\bm\.a\.?\b|\bmba\b|\bmpa\b/i.test(text)) return '硕士';
  if (/本科|学士|统招本科|\bbachelor(?:'s|\s+of|\s+in)?\b|\bb\.s\.c?\.?\b|\bbsc\b|\bb\.?eng\.?\b|\bb\.a\.?\b/i.test(text)) return '本科';
  if (/大专|专科/i.test(text)) return '大专';
  return '';
}

export function parseAge(text: string): number | null {
  if (!text) return null;
  const m = text.match(/(?:年龄[:：\s]*)?([2-6]\d)\s*岁/);
  if (m) {
    const val = Number(m[1]);
    if (val >= 20 && val <= 68) return val;
  }
  const birth = text.match(/(?:19[5-9]\d|200[0-5])\s*[年./-]\s*(?:0?[1-9]|1[0-2])?/);
  if (birth) {
    const yearMatch = birth[0].match(/(19[5-9]\d|200[0-5])/);
    if (yearMatch) {
      const currentYear = new Date().getFullYear();
      const approxAge = currentYear - Number(yearMatch[1]);
      if (approxAge >= 20 && approxAge <= 68) return approxAge;
    }
  }
  return null;
}

export function parseWorkYears(text: string): number | null {
  if (!text) return null;
  const cnMatch = text.match(/(\d{1,2}(?:\.\d)?)\s*年(?:以上)?(?:工作)?(?:经验|工龄|从业|工作年限)/);
  if (cnMatch) {
    const val = Number(cnMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }
  // Short tag pattern like "8年 | 硕士" or "10年以上"
  const shortMatch = text.match(/(?:^|[\s|/·•])(\d{1,2})\s*年(?:以上)?(?=$|[\s|/·•])/);
  if (shortMatch) {
    const val = Number(shortMatch[1]);
    if (val >= 1 && val <= 40) return val;
  }
  const enMatch = text.match(/(\d{1,2})\+?\s*years?\s+(?:of\s+)?experience/i);
  if (enMatch) {
    const val = Number(enMatch[1]);
    if (val >= 0 && val <= 45) return val;
  }
  if (/应届生|应届毕业|在校生|202[5-9]届/.test(text)) {
    return 0;
  }
  return null;
}

export function parseOverseasYears(text: string): number | null {
  if (!text) return null;
  const m = text.match(/海外(?:工作|科研|留学|经历|背景)?[^\d\n]{0,8}(\d{1,2}(?:\.\d)?)\s*年/);
  if (m) {
    const val = Number(m[1]);
    if (val >= 0 && val <= 40) return val;
  }
  const rev = text.match(/(\d{1,2}(?:\.\d)?)\s*年(?:以上)?海外(?:工作|科研|留学|经历)/);
  if (rev) {
    const val = Number(rev[1]);
    if (val >= 0 && val <= 40) return val;
  }
  return null;
}

export function parseSalary(text: string): string {
  if (!text) return '';
  const patterns: RegExp[] = [
    /(\d{1,3}(?:\.\d)?\s*[-~至]\s*\d{1,3}(?:\.\d)?\s*[kKwW万](?:\s*[·*×]\s*\d{2}薪)?(?:\s*\/\s*[年月])?)/,
    /(年薪\s*\d{1,3}(?:\.\d)?(?:\s*[-~至]\s*\d{1,3}(?:\.\d)?)?\s*[wW万])/,
    /(期望薪资[:：\s]*\d{1,3}(?:\.\d)?(?:\s*[-~至]\s*\d{1,3}(?:\.\d)?)?\s*[kKwW万](?:\s*[·*×]\s*\d{2}薪)?)/,
    /(\$\s*\d{2,3}[kK](?:\s*-\s*\$?\d{2,3}[kK])?)/,
  ];
  for (const re of patterns) {
    const m = text.match(re);
    if (m) return cleanInline(m[1]).replace(/^期望薪资[:：\s]*/, '');
  }
  return '';
}

export function parsePhone(text: string): string {
  if (!text) return '';
  const m = text.match(/(?:\+?86[\s-]?)?(1[3-9]\d[\s-]?\d{4}[\s-]?\d{4})/);
  if (!m) return '';
  return m[1].replace(/[\s-]/g, '');
}

export function parseEmail(text: string): string {
  if (!text) return '';
  const m = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/);
  return m ? m[0].toLowerCase() : '';
}

export function parseWechat(text: string): string {
  if (!text) return '';
  const m = text.match(/(?:微信(?:号)?|WeChat|VX|vx)[:：\s]*([A-Za-z][-_A-Za-z0-9]{5,24})/);
  return m ? m[1] : '';
}

const MAJOR_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '苏州', '成都', '武汉', '西安',
  '天津', '重庆', '合肥', '长沙', '厦门', '青岛', '大连', '宁波', '无锡', '珠海',
  '济南', '郑州', '沈阳', '哈尔滨', '长春', '福州', '香港', '澳门', '台北',
  'Singapore', 'London', 'New York', 'San Francisco', 'Boston', 'Seattle',
  'Zurich', 'Munich', 'Tokyo', 'Cambridge', 'Oxford', 'Stanford', 'Bay Area',
];

export function parseLocation(text: string): string {
  if (!text) return '';
  const explicit = text.match(/(?:所在地|现居|期望城市|工作地点|城市|Location)[:：\s]*([^\n|,，/·]{2,20})/i);
  if (explicit) {
    return cleanInline(explicit[1]);
  }
  for (const city of MAJOR_CITIES) {
    if (text.includes(city)) return city;
  }
  return '';
}

export function parseUniversity(text: string): string {
  if (!text) return '';
  const cleaned = text.replace(/(?:本科|硕士|博士|研究生)?(?:毕业于|就读于|曾就读于|任职于|来自于|来自)/g, ' ');

  // Prefer explicit Chinese universities before colleges/departments
  const cnUnivMatch = cleaned.match(/([\u4e00-\u9fa5]{2,10}?大学)/);
  if (cnUnivMatch) {
    return cnUnivMatch[1];
  }
  const cnInstMatch = cleaned.match(
    /([\u4e00-\u9fa5]{2,12}?(?:科学院|研究院|学院|理工|科大|清华|北大|复旦|交大|浙大|南大|中科大|哈工大))/
  );
  if (cnInstMatch) {
    return cnInstMatch[1];
  }
  // English university / institute pattern
  const enPatterns = [
    /\b((?:University|Institute|College|School)\s+of\s+[A-Z][A-Za-z&.,'\-\s]{2,48})/,
    /\b([A-Z][A-Za-z&.'\-]+(?:\s+[A-Z][A-Za-z&.'\-]+){0,4}\s+(?:University|Institute of Technology|College|ETH|EPFL|MIT|Caltech|Stanford|Harvard|Oxford|Cambridge))/,
    /\b(ETH\s+Zurich|EPFL|MIT|Caltech)\b/,
  ];
  for (const re of enPatterns) {
    const m = cleaned.match(re);
    if (m) return cleanInline(m[1]);
  }
  return '';
}

export function stripCandidateNameNoise(raw: string): string {
  if (!raw) return '';
  return cleanInline(raw)
    .replace(/\s*[-|·•].*$/, '')
    .replace(/[（(][^）)]{0,24}[）)]/g, '')
    .replace(/(?:在线|刚刚活跃|今日活跃|本周活跃|本月活跃|近半年活跃|离职-随时到岗|在职-考虑机会|在职-暂不考虑|在职-月内到岗)/g, '')
    .trim()
    .slice(0, 40);
}
