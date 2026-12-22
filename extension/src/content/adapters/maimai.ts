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
  parseWorkExperienceFromText,
  parseWorkExperienceItems,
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
  pageTitle?: string;
  nameText: string;
  headlineText: string;
  workItems?: string[];
  eduItems: string[];
  introText: string;
  selectionText: string;
  bodyText: string;
}

function deriveNameFromPageTitle(pageTitle: string | undefined): string {
  const cleaned = cleanInline(pageTitle || '');
  if (!cleaned) return '';
  const candidate = cleaned
    .replace(/^【([^】]{1,40})】.*$/, '$1')
    .replace(/\s*[_\-—–|｜]\s*(?:脉脉|人脉|职业档案|个人主页|个人简介|MAIMAI).*$/i, '')
    .trim();
  return stripCandidateNameNoise(candidate);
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
  const workItems = (snap.workItems || []).map((t) => cleanText(t)).filter(Boolean);
  const workText = workItems.join('\n');
  const allText = [
    cleanedSelection,
    cleanInline(snap.headlineText),
    workText,
    eduText,
    cleanText(snap.introText),
    cleanedBody,
  ]
    .filter(Boolean)
    .join('\n');

  let name = stripCandidateNameNoise(snap.nameText);
  if (!name) name = deriveNameFromPageTitle(snap.pageTitle);
  let { company, title } = splitMaimaiHeadline(snap.headlineText);
  if (!company && !title) {
    const fallbackLine = cleanedBody.match(
      /(?:现就职于|就职于|当前公司|目前公司|所在公司)[:：\s]*([^\n]{3,60})/
    );
    if (fallbackLine) {
      const parsed = splitMaimaiHeadline(fallbackLine[1]);
      company = parsed.company;
      title = parsed.title;
    }
  }

  let work_experience = parseWorkExperienceItems(workItems, { order: 'company-first' });
  if (work_experience.length === 0) {
    work_experience = parseWorkExperienceFromText(cleanedBody, { order: 'company-first' });
  }
  if (work_experience.length > 0) {
    if (!company && work_experience[0].company) company = work_experience[0].company;
    if (!title && work_experience[0].title) title = work_experience[0].title;
  } else if (company || title) {
    work_experience = [
      { company, title, start_date: '', end_date: '', description: '' },
    ];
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
      parseWorkYears(allText) ??
      estimateYearsFromDateRanges([snap.introText, workText, cleanedBody]),
    overseas_years: parseOverseasYears(allText),
    expected_salary: parseSalary(allText),
    location: parseLocation(allText),
    phone: parsePhone(allText),
    email: parseEmail(allText),
    wechat: parseWechat(allText),
    summary: cleanInline(snap.introText).slice(0, 500),
    work_experience,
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
    const { doc, url, title, selectionText, bodyText } = ctx;
    const snap: MaimaiSnapshot = {
      url,
      pageTitle: title,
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
      workItems: queryAllTexts(
        doc,
        [
          '.work-experience-item',
          '.work-exp-item',
          '.work-item',
          '.career-item',
          '[class*="work-experience"] [class*="item"]',
          '[class*="work-experience"] li',
          '[class*="work-exp"] [class*="item"]',
          '[class*="career"] [class*="item"]',
          '[class*="experience"] [class*="item"]',
        ],
        8
      ),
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
