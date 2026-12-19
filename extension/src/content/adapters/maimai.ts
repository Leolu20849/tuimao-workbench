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

export interface MaimaiSnapshot {
  url?: string;
  nameText: string;
  headlineText: string;
  eduItems: string[];
  introText: string;
  selectionText: string;
  bodyText: string;
}

function splitMaimaiHeadline(headline: string): { company: string; title: string } {
  const cleaned = cleanInline(headline).replace(/^(?:现就职于|目前就职于|就职于)\s*/, '');
  if (!cleaned) return { company: '', title: '' };
  // Patterns: "字节跳动 · 算法专家", "华为技术有限公司 | 高级工程师", "腾讯 架构师"
  const bySep = cleaned.split(/\s*[·•|｜/—–-]\s*/).filter(Boolean);
  if (bySep.length >= 2) {
    return {
      company: cleanCompanyName(bySep[0]),
      title: cleanJobTitle(bySep.slice(1).join(' · ')),
    };
  }
  const bySpace = cleaned.split(/\s+/).filter(Boolean);
  if (bySpace.length >= 2) {
    return {
      company: cleanCompanyName(bySpace[0]),
      title: cleanJobTitle(bySpace.slice(1).join(' ')),
    };
  }
  return { company: cleanCompanyName(cleaned), title: '' };
}

export function parseMaimaiSnapshot(snap: MaimaiSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const eduText = snap.eduItems.map((t) => cleanInline(t)).filter(Boolean).join('\n');
  const allText = [
    cleanedSelection,
    cleanInline(snap.headlineText),
    eduText,
    cleanText(snap.introText),
    cleanedBody,
  ]
    .filter(Boolean)
    .join('\n');

  const name = stripCandidateNameNoise(snap.nameText);
  let { company, title } = splitMaimaiHeadline(snap.headlineText);
  if (!company && !title) {
    const fallbackLine = cleanedBody.match(/(?:现就职于|就职于|当前公司)[:：\s]*([^\n]{3,60})/);
    if (fallbackLine) {
      const parsed = splitMaimaiHeadline(fallbackLine[1]);
      company = parsed.company;
      title = parsed.title;
    }
  }

  const selectionUsed = Boolean(cleanedSelection);
  const rawSource = selectionUsed ? cleanedSelection : cleanedBody;

  const baseFields: PartialCandidateFields = {
    name,
    current_company: company,
    current_title: title,
    degree: parseDegree(eduText) || parseDegree(allText),
    university: parseUniversity(eduText) || parseUniversity(allText),
    age: parseAge(allText),
    work_years:
      parseWorkYears(allText) ?? estimateYearsFromDateRanges([snap.introText, cleanedBody]),
    overseas_years: parseOverseasYears(allText),
    expected_salary: parseSalary(allText),
    location: parseLocation(allText),
    phone: parsePhone(allText),
    email: parseEmail(allText),
    wechat: parseWechat(allText),
    summary: cleanInline(snap.introText).slice(0, 500),
    raw_text: truncateRawText(rawSource),
    selectionUsed,
    fontObfuscationDetected: hasFontObfuscation(snap.bodyText),
  };

  const detection = evaluateProfileDetection(baseFields, {
    siteId: 'maimai',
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

export const maimaiAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, url, selectionText, bodyText } = ctx;
    const snap: MaimaiSnapshot = {
      url,
      nameText: queryFirstText(doc, [
        '.contact-name',
        '.profile-name',
        '.user-name',
        '[class*="nameText"]',
        '[class*="user-name"]',
        'h1',
      ]),
      headlineText: queryFirstText(doc, [
        '.company-info',
        '.position-info',
        '.career-info',
        '[class*="company-position"]',
        '[class*="headline"]',
        '[class*="position"]',
      ]),
      eduItems: queryAllTexts(
        doc,
        [
          '.education-item',
          '[class*="education"] [class*="item"]',
          '[class*="edu-item"]',
          '[class*="school"]',
        ],
        6
      ),
      introText: queryFirstText(doc, [
        '.intro-text',
        '.profile-desc',
        '[class*="intro"]',
        '[class*="desc"]',
      ]),
      selectionText,
      bodyText,
    };

    return parseMaimaiSnapshot(snap);
  },
};
