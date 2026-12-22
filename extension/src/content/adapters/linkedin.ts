import {
  cleanCompanyName,
  cleanInline,
  cleanJobTitle,
  cleanPunctuation,
  cleanText,
  dedupeRepeatedText,
  estimateYearsFromDateRanges,
  extractFirstExperienceFromText,
  extractSectionLines,
  looksLikeCompanyName,
  looksLikeJobTitle,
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
import {
  evaluateProfileDetection,
  queryAllTexts,
  queryAncestorText,
  queryFirstText,
  querySectionItemTexts,
  type AdapterContext,
  type PartialCandidateFields,
  type SiteAdapter,
} from '../types.ts';

export interface LinkedinSnapshot {
  url?: string;
  pageTitle?: string;
  nameText: string;
  headlineText: string;
  locationText: string;
  currentCompanyText?: string;
  latestEducationText?: string;
  experienceItems: string[];
  educationItems: string[];
  aboutText: string;
  selectionText: string;
  bodyText: string;
}

function isNoiseHeadlineSegment(segment: string): boolean {
  return /^(?:open\s+to\s+work|open\s+to|seeking|looking\s+for|hiring|we'?re\s+hiring|ex[-–\s].*|former[-–\s].*|前.*|已离职)$/i.test(
    cleanInline(segment)
  );
}

function parseLinkedinHeadline(headline: string): { title: string; company: string } {
  const cleaned = cleanInline(headline)
    .replace(/\s*[|｜•·\-–—]\s*(?:LinkedIn|领英)\s*$/i, '')
    .trim();
  if (!cleaned) return { title: '', company: '' };

  const parseAtPhrase = (phrase: string): { title: string; company: string } | null => {
    const atMatch = phrase.match(/^(.+?)\s+(?:at|@|于)\s+(.+)$/i);
    if (!atMatch) return null;
    const titlePart = cleanJobTitle(atMatch[1]);
    if (!titlePart) return null;
    const companyPart = cleanCompanyName(
      atMatch[2].replace(
        /\s*[,，]\s*(?:Greater|San\s|New\s|Bay\s|London|Remote|Full[- ]?time|Part[- ]?time|Contract).*$/i,
        ''
      )
    );
    return { title: titlePart, company: companyPart };
  };

  const pipeParts = cleaned
    .split(/\s*[|｜·•]\s*/)
    .map((part) => part.trim())
    .filter(Boolean);
  if (pipeParts.length >= 2) {
    for (const segment of pipeParts) {
      if (isNoiseHeadlineSegment(segment)) continue;
      const parsed = parseAtPhrase(segment);
      if (parsed) return parsed;
    }
    const meaningful = pipeParts.filter((segment) => !isNoiseHeadlineSegment(segment));
    const companySegment =
      meaningful.find((segment) => looksLikeCompanyName(segment) && !looksLikeJobTitle(segment)) ||
      meaningful.find((segment) => looksLikeCompanyName(segment));
    const titleSegment =
      meaningful.find((segment) => segment !== companySegment && looksLikeJobTitle(segment)) ||
      meaningful.find((segment) => segment !== companySegment);
    if (companySegment && titleSegment) {
      return {
        title: cleanJobTitle(titleSegment),
        company: cleanCompanyName(companySegment),
      };
    }
    return {
      title: cleanJobTitle(meaningful[0] || pipeParts[0]),
      company: cleanCompanyName(meaningful[1] || pipeParts[1] || ''),
    };
  }

  const atParsed = parseAtPhrase(cleaned);
  if (atParsed) return atParsed;

  const commaParts = cleaned.split(/\s*[,，]\s*/).filter(Boolean);
  if (commaParts.length >= 2 && commaParts[1].length <= 40) {
    if (looksLikeCompanyName(commaParts[1]) || !looksLikeJobTitle(commaParts[1])) {
      return {
        title: cleanJobTitle(commaParts[0]),
        company: cleanCompanyName(commaParts[1]),
      };
    }
  }

  const dashMatch = cleaned.match(/^(.+?)\s+[—–]\s+(.+)$/);
  if (dashMatch && (looksLikeJobTitle(dashMatch[1]) || !looksLikeJobTitle(dashMatch[2]))) {
    return {
      title: cleanJobTitle(dashMatch[1]),
      company: cleanCompanyName(dashMatch[2]),
    };
  }

  const block = parseCompanyTitleBlock(cleaned, 'title-first');
  if (block.company || block.title) {
    return { title: block.title, company: block.company };
  }
  return { title: cleanJobTitle(cleaned), company: '' };
}

function deriveNameFromPageTitle(pageTitle: string | undefined): string {
  const cleaned = cleanInline(pageTitle || '');
  if (!cleaned) return '';
  if (/(?:LinkedIn\s+Talent\s+Solutions|LinkedIn\s+Recruiter|领英企业招聘帐号|领英人才解决方案)/i.test(cleaned)) {
    return '';
  }
  const stripped = cleaned
    .replace(/^\(\d+\)\s*/, '')
    .replace(/\s*[|｜\-–—•·]\s*(?:LinkedIn|领英)\s*$/i, '')
    .replace(/\s*[|｜]\s*(?:LinkedIn|领英|Professional\s+Profile|Profile).*$/i, '')
    .trim();
  return stripCandidateNameNoise(stripped);
}

function extractNameFromBody(body: string): string {
  const lines = cleanText(body)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean)
    .slice(0, 40);
  const skipRe =
    /^(?:skip to|linkedin|search|home|my network|jobs|messaging|notifications|me|for business|try premium|see all|show all|experience|education|about|activity|interests|skills|recommendations|connections|followers|contact info|open to|add profile section|more|message|connect|pending|follow|people also viewed|you might like|promoted|\d+\s+(?:connections?|followers?|posts?))/i;
  for (const line of lines) {
    if (skipRe.test(line)) continue;
    const base = line
      .replace(/\s*[|｜].*$/, '')
      .replace(/,\s*(?:PhD|Ph\.?D\.?|MBA|MD|PMP|CPA).*$/i, '')
      .trim();
    const isEnglishName =
      /^[A-Z][A-Za-z'’.-]*(?:\s+(?:(?:van|von|de|da|di|del|della|la|le|du|al|bin|ibn)\s+)*[A-Z][A-Za-z'’.-]*){1,3}$/.test(
        base
      );
    const isChineseName = /^[\u4e00-\u9fa5]{2,4}(?:先生|女士|同学|博士)?$/.test(base);
    if (!isEnglishName && !isChineseName) continue;
    if (
      /\b(?:University|College|Institute|School|Engineer|Manager|Scientist|Director|Google|LinkedIn|Profile|Contact|Info|Connections|Followers|Experience|Education|Skills|About|Network|Business|Premium|Location|States|Area|Bay)\b/i.test(
        base
      )
    ) {
      continue;
    }
    const candidate = stripCandidateNameNoise(base);
    if (candidate) return candidate;
  }
  return '';
}

function extractHeadlineFromBody(body: string, name: string): string {
  const lines = cleanText(body)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean)
    .slice(0, 50);
  const skipRe =
    /^(?:skip to|linkedin|search|home|my network|jobs|messaging|notifications|me|for business|try premium|see all|show all|experience|education|about|activity|interests|skills|recommendations|connections|followers|contact info|open to|add profile section|more|message|connect|pending|follow|people also viewed)/i;
  for (const line of lines) {
    if (skipRe.test(line)) continue;
    if (name && stripCandidateNameNoise(line) === name) continue;
    if (line.length < 8 || line.length > 160) continue;
    const hasAt = /\b(?:at|@)\s+[A-Z]/.test(line);
    const hasSeparator = /[|·•]/.test(line);
    if (hasAt && looksLikeJobTitle(line)) return line;
    if (hasSeparator && looksLikeJobTitle(line) && looksLikeCompanyName(line)) return line;
  }
  return '';
}

function estimateYearsFromExperience(items: string[]): number | null {
  if (!items.length) return null;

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
  const isRecruiterProfile = /linkedin\.com\/talent\//i.test(snap.url || '');
  const normalizeItem = (item: string): string => {
    const deduped = dedupeRepeatedText(item);
    return isRecruiterProfile ? deduped.replace(/\s*\n+\s*/g, ' ').trim() : deduped;
  };
  const experienceItems = snap.experienceItems.map(normalizeItem).filter(Boolean);
  const educationItems = snap.educationItems.map(normalizeItem).filter(Boolean);
  let work_experience = parseWorkExperienceItems(experienceItems, { order: 'title-first' });
  if (work_experience.length === 0 && !isRecruiterProfile) {
    work_experience = parseWorkExperienceFromText(cleanedBody, { order: 'title-first' });
  }
  const expText = experienceItems.join('\n');
  const eduText = educationItems.join('\n');

  let name =
    stripCandidateNameNoise(snap.nameText) ||
    deriveNameFromPageTitle(snap.pageTitle) ||
    extractNameFromBody(cleanedBody);

  let headlineSource = cleanInline(snap.headlineText);
  if (!headlineSource) {
    headlineSource = cleanInline(extractHeadlineFromBody(cleanedBody, name));
  }

  let aboutRaw = cleanText(snap.aboutText);
  if (!aboutRaw) {
    const aboutLines = extractSectionLines(
      cleanedBody,
      /^(?:About|个人简介|自我评价)$/i,
      /^(?:Experience|Education|Activity|Skills|Interests|Licenses|Certifications|Projects|Recommendations|Publications|Honors|Awards|Languages|Volunteer|Causes|Contact|工作经历|教育经历|项目经历|技能|荣誉)/i,
      6
    );
    aboutRaw = aboutLines.join(' ');
  }

  const allText = [
    cleanedSelection,
    cleanInline(snap.nameText),
    headlineSource,
    cleanInline(snap.locationText),
    cleanInline(snap.currentCompanyText),
    cleanInline(snap.latestEducationText),
    expText,
    eduText,
    cleanText(aboutRaw),
    cleanedBody,
  ]
    .filter(Boolean)
    .join('\n');

  const { title, company } = parseLinkedinHeadline(headlineSource);
  let current_title = title;
  let current_company = cleanCompanyName(snap.currentCompanyText || '') || company;

  if (experienceItems.length > 0) {
    const parsedFirst = parseCompanyTitleBlock(experienceItems[0], 'title-first');
    if (!current_company && parsedFirst.company) current_company = parsedFirst.company;
    if (!current_title && parsedFirst.title) current_title = parsedFirst.title;
  }
  if (!current_company || !current_title) {
    const fromSection = extractFirstExperienceFromText(cleanedBody, 'title-first');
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

  const eduSchools: string[] = [];
  for (const item of educationItems) {
    const parsedSchool = parseUniversity(item);
    if (parsedSchool && !eduSchools.includes(parsedSchool)) {
      eduSchools.push(parsedSchool);
      if (eduSchools.length >= 2) break;
    }
  }
  let university =
    eduSchools.length > 0
      ? eduSchools.join(' / ')
      : parseUniversity(eduText) ||
        parseUniversity(cleanPunctuation(snap.latestEducationText || '')) ||
        parseUniversity(allText);
  if (!university && educationItems.length > 0) {
    const firstEduLine = educationItems[0].split(/\n|·/)[0];
    if (firstEduLine && firstEduLine.trim().length >= 3) {
      university = cleanPunctuation(firstEduLine).slice(0, 80);
    }
  }
  if (!university) {
    const eduLines = extractSectionLines(
      cleanedBody,
      /^(?:Education|教育经历|教育背景)$/i,
      /^(?:Licenses|Certifications|Projects|Experience|Skills|About|Languages|Honors|Awards|Volunteer|Interests|Recommendations|Publications|工作经历|项目经历|技能|荣誉)/i,
      6
    );
    if (eduLines.length > 0) {
      university = parseUniversity(eduLines.join('\n'));
    }
  }

  const selectionUsed = Boolean(cleanedSelection);
  const rawSource = selectionUsed ? cleanedSelection : cleanedBody;
  const analysisText = isRecruiterProfile
    ? [
        cleanedSelection,
        cleanInline(snap.nameText),
        headlineSource,
        cleanInline(snap.locationText),
        cleanInline(snap.currentCompanyText),
        cleanInline(snap.latestEducationText),
        expText,
        eduText,
        cleanText(aboutRaw),
      ]
        .filter(Boolean)
        .join('\n')
    : allText;

  const work_years = parseWorkYears(analysisText) ?? estimateYearsFromExperience(experienceItems);
  let overseas_years = parseOverseasYears(analysisText);
  if (
    overseas_years === null &&
    work_years !== null &&
    work_years > 0 &&
    OVERSEAS_LOCATION_HINTS.test(`${snap.locationText} ${expText}`)
  ) {
    overseas_years = work_years;
  }

  const location =
    cleanPunctuation(snap.locationText).slice(0, 60) ||
    parseLocation(cleanedBody.split('\n').slice(0, 30).join('\n'));

  const baseFields: PartialCandidateFields = {
    name,
    current_company,
    current_title,
    location,
    degree: parseDegree(eduText) || parseDegree(headlineSource) || parseDegree(analysisText),
    university,
    work_years,
    overseas_years,
    age: parseAge(analysisText),
    expected_salary: parseSalary(analysisText),
    phone: parsePhone(analysisText),
    email: parseEmail(analysisText),
    wechat: parseWechat(analysisText),
    summary: cleanInline(aboutRaw || headlineSource).slice(0, 500),
    work_experience,
    raw_text: truncateRawText(isRecruiterProfile ? analysisText : rawSource),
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
    const { doc, url, title, selectionText, bodyText } = ctx;
    const recruiterExperienceItems = queryAllTexts(
      doc,
      [
        '[data-test-profile-background-card] [data-test-group-position-list-container]',
        '[data-test-profile-background-card] [data-test-position-list-container]',
      ],
      6
    );
    const recruiterEducationItems = queryAllTexts(
      doc,
      ['[data-test-education-card] [data-test-education-item]'],
      6
    );
    const experienceItems =
      recruiterExperienceItems.length > 0
        ? recruiterExperienceItems
        : querySectionItemTexts(
            doc,
            [
              '#experience',
              'section[id="experience"]',
              'section[id*="experience"]',
              '[data-view-name="profile-experience"]',
              'section.experience-section',
            ],
            [
              '#experience ~ .pvs-list__outer-container > ul > li',
              '#experience ~ div li.pvs-list__paged-list-item',
              'section[id*="experience"] li',
              'section.experience-section li',
              '[data-view-name="profile-experience"] li',
              '[data-view-name="profile-experience"] [data-view-name="profile-component-entity"]',
            ],
            6
          );
    const educationItems =
      recruiterEducationItems.length > 0
        ? recruiterEducationItems
        : querySectionItemTexts(
            doc,
            [
              '#education',
              'section[id="education"]',
              'section[id*="education"]',
              '[data-view-name="profile-education"]',
              'section.education-section',
            ],
            [
              '#education ~ .pvs-list__outer-container > ul > li',
              '#education ~ div li.pvs-list__paged-list-item',
              'section[id*="education"] li',
              'section.education-section li',
              '[data-view-name="profile-education"] li',
              '[data-view-name="profile-education"] [data-view-name="profile-component-entity"]',
            ],
            6
          );
    const snap: LinkedinSnapshot = {
      url,
      pageTitle: title,
      nameText: queryFirstText(doc, [
        '[data-test-profile-topcard-wrapper] [data-test-row-lockup-full-name]',
        '[data-test-topcard-condensed] [data-test-row-lockup-full-name]',
        'main h1.text-heading-xlarge',
        '.pv-text-details__left-panel h1',
        '[data-view-name="profile-top-card"] h1',
        'section[data-view-name*="profile"] h1',
        '.top-card-layout__title',
        '.profile-info h1',
        '[class*="top-card"] h1',
        '[class*="profile-name"]',
        '[data-anonymize="person-name"]',
        'main h1',
        'h1',
      ]),
      headlineText: queryFirstText(doc, [
        '[data-test-profile-topcard-wrapper] [data-test-row-lockup-headline]',
        '[data-test-topcard-condensed] [data-test-row-lockup-headline]',
        '.pv-text-details__left-panel .text-body-medium',
        'main .text-body-medium.break-words',
        '.pv-text-details__left-panel .text-body-medium.break-words',
        '[data-view-name="profile-top-card"] .text-body-medium',
        'main .text-body-medium',
        '.top-card-layout__headline',
        '[class*="top-card"] .text-body-medium',
        '[class*="headline"]',
        '[data-anonymize="headline"]',
      ]),
      locationText: queryFirstText(doc, [
        '[data-test-profile-topcard-wrapper] [data-test-row-lockup-location]',
        '[data-test-topcard-condensed] [data-test-row-lockup-location]',
        '.pv-text-details__left-panel .text-body-small.inline',
        'main span.text-body-small.inline.t-black--light',
        '[data-view-name="profile-top-card"] .text-body-small.inline',
        '.top-card-layout__first-subline',
        '.pv-text-details__left-panel .text-body-small',
        'main .text-body-small.inline',
        '[data-anonymize="location"]',
      ]),
      currentCompanyText: queryFirstText(doc, [
        '[data-test-profile-topcard-wrapper] [data-test-topcard-condensed-lockup-current-employer]',
        '[data-test-topcard-condensed] [data-test-topcard-condensed-lockup-current-employer]',
      ]),
      latestEducationText: queryFirstText(doc, [
        '[data-test-profile-topcard-wrapper] [data-test-latest-education]',
        '[data-test-topcard-condensed] [data-test-latest-education]',
      ]),
      experienceItems,
      educationItems,
      aboutText: queryAncestorText(
        doc,
        [
          '#about',
          'section[id="about"]',
          'section[id*="about"]',
          '[data-view-name="profile-about"]',
          'section.about-section',
        ],
        [
          '.inline-show-more-text',
          '.pv-shared-text-with-see-more',
          '.display-flex.full-width',
          'p',
        ],
        [
          '#about ~ div .inline-show-more-text',
          'section[id*="about"] .pv-shared-text-with-see-more',
          'section[id*="about"] p',
        ]
      ),
      selectionText,
      bodyText,
    };

    return parseLinkedinSnapshot(snap);
  },
};
