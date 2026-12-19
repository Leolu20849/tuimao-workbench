import {
  cleanInline,
  hasFontObfuscation,
  parseAge,
  parseDegree,
  parseEmail,
  parseLocation,
  parseOverseasYears,
  parsePhone,
  parseSalary,
  parseUniversity,
  parseWechat,
  parseWorkYears,
  stripCandidateNameNoise,
  truncateRawText,
} from '../../shared/parsers.ts';
import { queryAllTexts, queryFirstText, type AdapterContext, type PartialCandidateFields, type SiteAdapter } from '../types.ts';

export interface BossSnapshot {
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
  const cleaned = cleanInline(item)
    .replace(/\d{4}[./-]\d{1,2}\s*[-~至]\s*(?:至今|\d{4}[./-]\d{1,2})/g, '')
    .trim();
  const parts = cleaned.split(/[·•|｜/—–\s]{2,}|\s*[·•|｜]\s*/).filter(Boolean);
  if (parts.length >= 2) {
    return { company: parts[0].slice(0, 60), title: parts[1].slice(0, 60) };
  }
  const companyMatch = cleaned.match(/([^\s,，]{2,28}(?:公司|集团|科技|研究院|实验室|银行|证券|华为|腾讯|字节|阿里|百度|美团|网易|京东|小米|商汤|旷视|微软|谷歌))/);
  if (companyMatch) {
    const company = companyMatch[1];
    const title = cleanInline(cleaned.replace(company, '')).slice(0, 60);
    return { company, title };
  }
  return { company: cleaned.slice(0, 60), title: '' };
}

export function parseBossSnapshot(snap: BossSnapshot): PartialCandidateFields {
  const combinedBase = snap.baseTags.join(' | ');
  const combinedExpect = snap.expectTexts.join(' | ');
  const combinedEdu = snap.eduItems.join('\n');
  const combinedWork = snap.workItems.join('\n');
  const allText = [snap.selectionText, combinedBase, combinedExpect, combinedWork, combinedEdu, snap.summaryText, snap.bodyText]
    .filter(Boolean)
    .join('\n');

  let name = stripCandidateNameNoise(snap.nameText);
  if (!name) {
    const m = snap.bodyText.match(/([\u4e00-\u9fa5]{1,3}(?:先生|女士|同学|博士)|[\u4e00-\u9fa5]{2,4})\s*(?:刚刚活跃|今日活跃|本周活跃|在线|离职|在职)/);
    if (m) name = m[1];
  }

  const age = parseAge(combinedBase) ?? parseAge(allText);
  const degree = parseDegree(combinedBase) || parseDegree(combinedEdu) || parseDegree(allText);
  const work_years = parseWorkYears(combinedBase) ?? parseWorkYears(allText);
  const overseas_years = parseOverseasYears(allText);
  const expected_salary = parseSalary(combinedExpect) || parseSalary(allText);
  const location = parseLocation(combinedExpect) || parseLocation(combinedBase) || parseLocation(allText);
  const university = parseUniversity(combinedEdu) || parseUniversity(allText);

  let current_company = '';
  let current_title = '';
  if (snap.workItems.length > 0) {
    const parsed = splitCompanyTitle(snap.workItems[0]);
    current_company = parsed.company;
    current_title = parsed.title;
  } else {
    const workLine = snap.bodyText.match(/(?:最近工作|当前公司|工作经历)[:：\s]*([^\n]{3,80})/);
    if (workLine) {
      const parsed = splitCompanyTitle(workLine[1]);
      current_company = parsed.company;
      current_title = parsed.title;
    }
  }

  const rawSource = snap.selectionText.trim() ? snap.selectionText : snap.bodyText;

  return {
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
    raw_text: truncateRawText(rawSource),
    selectionUsed: Boolean(snap.selectionText.trim()),
    fontObfuscationDetected: hasFontObfuscation(snap.bodyText),
  };
}

export const bossAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, selectionText, bodyText } = ctx;
    const snap: BossSnapshot = {
      nameText: queryFirstText(doc, [
        '.resume-detail-wrap .geek-name',
        '.resume-box .geek-name',
        '.geek-name',
        '.resume-name',
        '.name-box .name',
        '[class*="geek-name"]',
        '[class*="resume-header"] h2',
      ]),
      baseTags: queryAllTexts(doc, [
        '.resume-detail-wrap .info-labels span',
        '.geek-base-info span',
        '.base-info-labels span',
        '.info-labels span',
        '[class*="base-info"] span',
      ]),
      expectTexts: queryAllTexts(doc, [
        '.geek-expect-box',
        '.expect-item',
        '[class*="expect-position"]',
        '.resume-expect',
        '.salary',
      ]),
      workItems: queryAllTexts(doc, [
        '.work-exp-item',
        '.resume-work-exp .history-item',
        '.history-item .item-title',
        '[class*="work-exp"] [class*="item"]',
      ], 6),
      eduItems: queryAllTexts(doc, [
        '.edu-exp-item',
        '.resume-edu-exp .history-item',
        '[class*="edu-exp"] [class*="item"]',
        '[class*="education"] [class*="item"]',
      ], 6),
      summaryText: queryFirstText(doc, [
        '.geek-desc',
        '.advantage-text',
        '.self-eval',
        '[class*="advantage"]',
      ]),
      selectionText,
      bodyText,
    };

    return parseBossSnapshot(snap);
  },
};
