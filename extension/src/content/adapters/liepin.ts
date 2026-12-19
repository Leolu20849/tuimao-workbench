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

export interface LiepinSnapshot {
  url?: string;
  nameText: string;
  basicTags: string[];
  salaryText: string;
  workItems: string[];
  eduItems: string[];
  summaryText: string;
  selectionText: string;
  bodyText: string;
}

function parseLiepinWork(text: string): { company: string; title: string } {
  const cleaned = cleanInline(text)
    .replace(/\d{4}[./-]\d{1,2}\s*[-~～至]\s*(?:至今|\d{4}[./-]\d{1,2})/g, '')
    .trim();
  const segments = cleaned.split(/\s*[|｜·•/]\s*|\s{2,}/).filter(Boolean);
  if (segments.length >= 2) {
    return {
      company: cleanCompanyName(segments[0]),
      title: cleanJobTitle(segments[1]),
    };
  }
  return { company: cleanCompanyName(cleaned), title: '' };
}

export function parseLiepinSnapshot(snap: LiepinSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const basic = snap.basicTags.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const eduText = snap.eduItems.map((t) => cleanInline(t)).filter(Boolean).join('\n');
  const workText = snap.workItems.map((t) => cleanInline(t)).filter(Boolean).join('\n');
  const allText = [
    cleanedSelection,
    basic,
    cleanInline(snap.salaryText),
    workText,
    eduText,
    cleanText(snap.summaryText),
    cleanedBody,
  ]
    .filter(Boolean)
    .join('\n');

  let name = stripCandidateNameNoise(snap.nameText);
  if (!name) {
    const m = cleanedBody.match(/(?:姓名|候选人)[:：\s]*([^\s\n|]{2,16})/);
    if (m) name = stripCandidateNameNoise(m[1]);
  }

  let current_company = '';
  let current_title = '';
  if (snap.workItems.length > 0) {
    const parsed = parseLiepinWork(snap.workItems[0]);
    current_company = parsed.company;
    current_title = parsed.title;
  } else {
    const compMatch = cleanedBody.match(/(?:目前公司|当前公司|所在公司)[:：\s]*([^\n|]{2,40})/);
    const titleMatch = cleanedBody.match(/(?:目前职位|当前职位|职位名称)[:：\s]*([^\n|]{2,40})/);
    if (compMatch) current_company = cleanCompanyName(compMatch[1]);
    if (titleMatch) current_title = cleanJobTitle(titleMatch[1]);
  }

  const selectionUsed = Boolean(cleanedSelection);
  const rawSource = selectionUsed ? cleanedSelection : cleanedBody;

  const baseFields: PartialCandidateFields = {
    name,
    age: parseAge(basic) ?? parseAge(allText),
    degree: parseDegree(basic) || parseDegree(eduText) || parseDegree(allText),
    work_years:
      parseWorkYears(basic) ??
      parseWorkYears(allText) ??
      estimateYearsFromDateRanges(snap.workItems),
    overseas_years:
      parseOverseasYears([workText, eduText, snap.summaryText].filter(Boolean).join('\n')) ??
      parseOverseasYears(allText),
    university: parseUniversity(eduText) || parseUniversity(allText),
    current_company,
    current_title,
    expected_salary: parseSalary(snap.salaryText) || parseSalary(allText),
    location: parseLocation(basic) || parseLocation(allText),
    phone: parsePhone(allText),
    email: parseEmail(allText),
    wechat: parseWechat(allText),
    summary: cleanInline(snap.summaryText).slice(0, 500),
    raw_text: truncateRawText(rawSource),
    selectionUsed,
    fontObfuscationDetected: hasFontObfuscation(snap.bodyText),
  };

  const detection = evaluateProfileDetection(baseFields, {
    siteId: 'liepin',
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

export const liepinAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, url, selectionText, bodyText } = ctx;
    const snap: LiepinSnapshot = {
      url,
      nameText: queryFirstText(doc, [
        '.resume-name',
        '.candidate-name',
        '.basic-info .name',
        '[class*="resume-header"] [class*="name"]',
        '[class*="candidate-name"]',
        'h1',
      ]),
      basicTags: queryAllTexts(doc, [
        '.basic-info-list span',
        '.basic-info li',
        '.candidate-tags span',
        '[class*="basic-info"] span',
      ]),
      salaryText: queryFirstText(doc, [
        '.expect-salary',
        '.annual-salary',
        '[class*="salary"]',
      ]),
      workItems: queryAllTexts(
        doc,
        [
          '.work-experience-item',
          '.resume-work-item',
          '[class*="work-exp"] [class*="item"]',
        ],
        6
      ),
      eduItems: queryAllTexts(
        doc,
        [
          '.edu-experience-item',
          '.resume-edu-item',
          '[class*="edu-exp"] [class*="item"]',
        ],
        6
      ),
      summaryText: queryFirstText(doc, [
        '.self-evaluation',
        '[class*="self-eval"]',
        '[class*="advantage"]',
      ]),
      selectionText,
      bodyText,
    };

    return parseLiepinSnapshot(snap);
  },
};
