import {
  cleanCompanyName,
  cleanInline,
  cleanJobTitle,
  cleanText,
  estimateYearsFromDateRanges,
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
    .replace(/\d{4}[./-]\d{1,2}\s*[-~～至]\s*(?:至今|\d{4}[./-]\d{1,2})/g, '')
    .trim();
  const parts = cleaned.split(/[·•|｜/—–\s]{2,}|\s*[·•|｜]\s*/).filter(Boolean);
  if (parts.length >= 2) {
    return {
      company: cleanCompanyName(parts[0]),
      title: cleanJobTitle(parts[1]),
    };
  }
  const companyMatch = cleaned.match(
    /([^\s,，]{2,28}(?:公司|集团|科技|研究院|实验室|银行|证券|华为|腾讯|字节|阿里|百度|美团|网易|京东|小米|商汤|旷视|微软|谷歌))/
  );
  if (companyMatch) {
    const company = cleanCompanyName(companyMatch[1]);
    const title = cleanJobTitle(cleaned.replace(companyMatch[1], ''));
    return { company, title };
  }
  return { company: cleanCompanyName(cleaned), title: '' };
}

export function parseBossSnapshot(snap: BossSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const combinedBase = snap.baseTags.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const combinedExpect = snap.expectTexts.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const combinedEdu = snap.eduItems.map((t) => cleanInline(t)).filter(Boolean).join('\n');
  const combinedWork = snap.workItems.map((t) => cleanInline(t)).filter(Boolean).join('\n');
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
  if (!name) {
    const m = cleanedBody.match(
      /([\u4e00-\u9fa5]{1,3}(?:先生|女士|同学|博士)|[\u4e00-\u9fa5]{2,4})\s*(?:刚刚活跃|今日活跃|本周活跃|在线|离职|在职)/
    );
    if (m) name = stripCandidateNameNoise(m[1]);
  }

  const age = parseAge(combinedBase) ?? parseAge(allText);
  const degree = parseDegree(combinedBase) || parseDegree(combinedEdu) || parseDegree(allText);
  const work_years =
    parseWorkYears(combinedBase) ??
    parseWorkYears(allText) ??
    estimateYearsFromDateRanges(snap.workItems);
  const overseas_years =
    parseOverseasYears([combinedWork, combinedEdu, snap.summaryText].filter(Boolean).join('\n')) ??
    parseOverseasYears(allText);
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
    const workLine = cleanedBody.match(/(?:最近工作|当前公司|工作经历)[:：\s]*([^\n]{3,80})/);
    if (workLine) {
      const parsed = splitCompanyTitle(workLine[1]);
      current_company = parsed.company;
      current_title = parsed.title;
    }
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

export const bossAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, url, selectionText, bodyText } = ctx;
    const snap: BossSnapshot = {
      url,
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
      workItems: queryAllTexts(
        doc,
        [
          '.work-exp-item',
          '.resume-work-exp .history-item',
          '.history-item .item-title',
          '[class*="work-exp"] [class*="item"]',
        ],
        6
      ),
      eduItems: queryAllTexts(
        doc,
        [
          '.edu-exp-item',
          '.resume-edu-exp .history-item',
          '[class*="edu-exp"] [class*="item"]',
          '[class*="education"] [class*="item"]',
        ],
        6
      ),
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
