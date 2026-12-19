import {
  cleanCompanyName,
  cleanInline,
  cleanJobTitle,
  cleanPunctuation,
  cleanText,
  estimateYearsFromDateRanges,
  parseAge,
  parseDegree,
  parseEmail,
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

export interface LinkedinSnapshot {
  url?: string;
  nameText: string;
  headlineText: string;
  locationText: string;
  experienceItems: string[];
  educationItems: string[];
  aboutText: string;
  selectionText: string;
  bodyText: string;
}

function parseLinkedinHeadline(headline: string): { title: string; company: string } {
  const cleaned = cleanInline(headline);
  if (!cleaned) return { title: '', company: '' };

  // "Staff Research Scientist at Google DeepMind" or "Algorithm Lead @ ByteDance"
  const atMatch = cleaned.match(/^(.+?)\s+(?:at|@|于)\s+([^|·•,，]+)$/i);
  if (atMatch) {
    return {
      title: cleanJobTitle(atMatch[1]),
      company: cleanCompanyName(atMatch[2]),
    };
  }

  // "Senior Architect | NVIDIA | Ex-Meta"
  const pipeParts = cleaned.split(/\s*[|｜·•]\s*/).filter(Boolean);
  if (pipeParts.length >= 2) {
    const first = pipeParts[0];
    const second = pipeParts[1];
    const nestedAt = first.match(/^(.+?)\s+(?:at|@|于)\s+(.+)$/i);
    if (nestedAt) {
      return {
        title: cleanJobTitle(nestedAt[1]),
        company: cleanCompanyName(nestedAt[2]),
      };
    }
    return {
      title: cleanJobTitle(first),
      company: cleanCompanyName(second),
    };
  }

  // "Principal Engineer, NVIDIA"
  const commaParts = cleaned.split(/\s*[,，]\s*/).filter(Boolean);
  if (commaParts.length === 2 && commaParts[1].length <= 40) {
    return {
      title: cleanJobTitle(commaParts[0]),
      company: cleanCompanyName(commaParts[1]),
    };
  }

  return { title: cleanJobTitle(cleaned), company: '' };
}

function estimateYearsFromExperience(items: string[]): number | null {
  if (!items.length) return null;

  // Prefer merged date intervals when explicit YYYY ranges exist (prevents double-counting sub-roles)
  const fromRanges = estimateYearsFromDateRanges(items);
  if (fromRanges !== null) {
    return fromRanges;
  }

  const text = items.join('\n');
  let totalMonths = 0;
  const durationRegex = /(?:(\d{1,2})\s*(?:yrs?|years?|年))?\s*(?:(\d{1,2})\s*(?:mos?|months?|个月))?/gi;
  let matchedAny = false;
  for (const m of text.matchAll(durationRegex)) {
    const yrs = m[1] ? Number(m[1]) : 0;
    const mos = m[2] ? Number(m[2]) : 0;
    if (yrs > 0 || mos > 0) {
      matchedAny = true;
      totalMonths += yrs * 12 + mos;
    }
  }
  if (matchedAny && totalMonths > 0) {
    return Math.min(45, Math.round((totalMonths / 12) * 10) / 10);
  }

  // Fallback: earliest start year to present
  const years = Array.from(text.matchAll(/\b(19[89]\d|20[0-2]\d)\b/g)).map((m) => Number(m[1]));
  if (years.length > 0) {
    const earliest = Math.min(...years);
    const span = new Date().getFullYear() - earliest;
    if (span >= 0 && span <= 45) return span;
  }
  return null;
}

const OVERSEAS_LOCATION_HINTS =
  /\b(United States|USA|California|New York|Boston|Seattle|San Francisco|San Jose|Bay Area|London|United Kingdom|UK|Germany|Switzerland|Zurich|Singapore|Canada|Toronto|Australia|Sydney|Japan|Tokyo|France|Paris|Netherlands|Sweden)\b/i;

export function parseLinkedinSnapshot(snap: LinkedinSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const expText = snap.experienceItems.map((s) => cleanText(s)).filter(Boolean).join('\n');
  const eduText = snap.educationItems.map((s) => cleanText(s)).filter(Boolean).join('\n');
  const allText = [
    cleanedSelection,
    cleanInline(snap.nameText),
    cleanInline(snap.headlineText),
    cleanInline(snap.locationText),
    expText,
    eduText,
    cleanText(snap.aboutText),
    cleanedBody,
  ]
    .filter(Boolean)
    .join('\n');

  const name = stripCandidateNameNoise(snap.nameText);
  const { title, company } = parseLinkedinHeadline(snap.headlineText);

  let current_title = title;
  let current_company = company;
  if (!current_company && snap.experienceItems.length > 0) {
    const lines = snap.experienceItems[0]
      .split(/\n|·/)
      .map((s) => cleanInline(s))
      .filter(Boolean);
    if (lines.length >= 2) {
      if (!current_title) current_title = cleanJobTitle(lines[0]);
      current_company = cleanCompanyName(lines[1]);
    }
  }

  const eduSchools: string[] = [];
  for (const item of snap.educationItems) {
    const parsedSchool = parseUniversity(item);
    if (parsedSchool && !eduSchools.includes(parsedSchool)) {
      eduSchools.push(parsedSchool);
      if (eduSchools.length >= 2) break;
    }
  }
  let university =
    eduSchools.length > 0 ? eduSchools.join(' / ') : parseUniversity(eduText) || parseUniversity(allText);
  if (!university && snap.educationItems.length > 0) {
    const firstEduLine = snap.educationItems[0].split(/\n|·/)[0];
    if (firstEduLine && firstEduLine.trim().length >= 3) {
      university = cleanPunctuation(firstEduLine).slice(0, 80);
    }
  }

  const work_years = parseWorkYears(allText) ?? estimateYearsFromExperience(snap.experienceItems);
  let overseas_years = parseOverseasYears(allText);
  if (
    overseas_years === null &&
    work_years !== null &&
    work_years > 0 &&
    OVERSEAS_LOCATION_HINTS.test(`${snap.locationText} ${expText}`)
  ) {
    overseas_years = work_years;
  }

  const selectionUsed = Boolean(cleanedSelection);
  const rawSource = selectionUsed ? cleanedSelection : cleanedBody;

  const baseFields: PartialCandidateFields = {
    name,
    current_company,
    current_title,
    location: cleanPunctuation(snap.locationText).slice(0, 60),
    degree: parseDegree(eduText) || parseDegree(snap.headlineText) || parseDegree(allText),
    university,
    work_years,
    overseas_years,
    age: parseAge(allText),
    expected_salary: parseSalary(allText),
    phone: parsePhone(allText),
    email: parseEmail(allText),
    wechat: parseWechat(allText),
    summary: cleanInline(snap.aboutText || snap.headlineText).slice(0, 500),
    raw_text: truncateRawText(rawSource),
    selectionUsed,
    fontObfuscationDetected: false,
  };

  const detection = evaluateProfileDetection(baseFields, {
    siteId: 'linkedin',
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

export const linkedinAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, url, selectionText, bodyText } = ctx;
    const snap: LinkedinSnapshot = {
      url,
      nameText: queryFirstText(doc, [
        'main h1.text-heading-xlarge',
        '.pv-text-details__left-panel h1',
        '[data-anonymize="person-name"]',
        'main h1',
      ]),
      headlineText: queryFirstText(doc, [
        '.pv-text-details__left-panel .text-body-medium',
        'main .text-body-medium.break-words',
        '[data-anonymize="headline"]',
      ]),
      locationText: queryFirstText(doc, [
        '.pv-text-details__left-panel .text-body-small.inline',
        'main span.text-body-small.inline.t-black--light',
        '[data-anonymize="location"]',
      ]),
      experienceItems: queryAllTexts(
        doc,
        [
          '#experience ~ .pvs-list__outer-container > ul > li',
          'section[id*="experience"] li',
          'section.experience-section li',
        ],
        6
      ),
      educationItems: queryAllTexts(
        doc,
        [
          '#education ~ .pvs-list__outer-container > ul > li',
          'section[id*="education"] li',
          'section.education-section li',
        ],
        6
      ),
      aboutText: queryFirstText(doc, [
        '#about ~ div .inline-show-more-text',
        'section[id*="about"] .pv-shared-text-with-see-more',
        'section[id*="about"] p',
      ]),
      selectionText,
      bodyText,
    };

    return parseLinkedinSnapshot(snap);
  },
};
