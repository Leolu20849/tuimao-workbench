import {
  cleanCompanyName,
  cleanInline,
  cleanJobTitle,
  cleanText,
  estimateYearsFromDateRanges,
  extractFirstExperienceFromText,
  findLabeledValue,
  hasFontObfuscation,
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
  queryFirstText,
  type AdapterContext,
  type PartialCandidateFields,
  type SiteAdapter,
} from '../types.ts';

export interface BossSnapshot {
  url?: string;
  pageTitle?: string;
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
  return parseCompanyTitleBlock(item, 'company-first');
}

function deriveNameFromPageTitle(pageTitle: string | undefined): string {
  const cleaned = cleanInline(pageTitle || '');
  if (!cleaned) return '';
  const candidate = cleaned
    .replace(/^【([^】]{1,40})】.*$/, '$1')
    .replace(
      /\s*[_\-—–|｜]\s*(?:BOSS直聘|BOSS|直聘|牛人简历|在线简历|个人简历|简历|人才|牛人|推荐牛人).*$/i,
      ''
    )
    .replace(/(?:的)?(?:在线)?(?:个人)?简历\s*$/, '')
    .trim();
  return stripCandidateNameNoise(candidate);
}

function extractBossNameFromBody(body: string): string {
  const lines = cleanText(body)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean)
    .slice(0, 60);

  const labeled = findLabeledValue(body, ['姓名', '候选人姓名', '候选人', '牛人姓名', '求职者姓名']);
  if (labeled) {
    const candidate = stripCandidateNameNoise(labeled);
    if (candidate) return candidate;
  }

  const statusRe =
    /([\u4e00-\u9fa5]{1,4}(?:先生|女士|同学|博士)?)\s*(?:刚刚活跃|今日活跃|本周活跃|本月活跃|近半年活跃|在线|离职[-—–]?[^\s]*|在职[-—–]?[^\s]*)/;
  for (const line of lines) {
    const match = line.match(statusRe);
    if (!match) continue;
    const candidate = stripCandidateNameNoise(match[1]);
    if (candidate) return candidate;
  }

  const headerRe =
    /^([\u4e00-\u9fa5]{2,4}(?:先生|女士|同学|博士)?)(?:\s*[（(][^）)]{0,24}[）)])?(?:\s*[|｜·•,，/]\s*|\s+)?(?=\d{1,2}\s*岁|\d{1,2}\s*年(?:以上)?(?:工作)?经验|硕士|博士|本科|大专)/;
  for (const line of lines) {
    const match = line.match(headerRe);
    if (!match) continue;
    const candidate = stripCandidateNameNoise(match[1]);
    if (candidate) return candidate;
  }
  return '';
}

export function parseBossSnapshot(snap: BossSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const combinedBase = snap.baseTags.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const combinedExpect = snap.expectTexts.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const combinedEdu = snap.eduItems.map((t) => cleanText(t)).filter(Boolean).join('\n');
  const workItems = snap.workItems.map((t) => cleanText(t)).filter(Boolean);
  const combinedWork = workItems.join('\n');
  let work_experience = parseWorkExperienceItems(workItems, { order: 'company-first' });
  if (work_experience.length === 0) {
    work_experience = parseWorkExperienceFromText(cleanedBody, { order: 'company-first' });
  }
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
  if (!name) name = deriveNameFromPageTitle(snap.pageTitle);
  if (!name) name = extractBossNameFromBody(cleanedBody);

  const age = parseAge(combinedBase) ?? parseAge(allText);
  const degree = parseDegree(combinedBase) || parseDegree(combinedEdu) || parseDegree(allText);
  const work_years =
    parseWorkYears(combinedBase) ??
    parseWorkYears(allText) ??
    estimateYearsFromDateRanges(workItems);
  const overseas_years =
    parseOverseasYears([combinedWork, combinedEdu, snap.summaryText].filter(Boolean).join('\n')) ??
    parseOverseasYears(allText);
  const expected_salary = parseSalary(combinedExpect) || parseSalary(allText);
  const location = parseLocation(combinedExpect) || parseLocation(combinedBase) || parseLocation(allText);
  const university = parseUniversity(combinedEdu) || parseUniversity(allText);

  let current_company = '';
  let current_title = '';
  if (workItems.length > 0) {
    const parsed = splitCompanyTitle(workItems[0]);
    current_company = parsed.company;
    current_title = parsed.title;
  }
  if (!current_company || !current_title) {
    const workLabel = findLabeledValue(cleanedBody, ['最近工作', '当前工作', '目前工作', '现任工作']);
    if (workLabel && (!current_company || !current_title)) {
      const parsed = splitCompanyTitle(workLabel);
      if (!current_company && parsed.company) current_company = parsed.company;
      if (!current_title && parsed.title) current_title = parsed.title;
    }
  }
  if (!current_company) {
    const companyLabel = findLabeledValue(cleanedBody, [
      '当前公司',
      '目前公司',
      '所在公司',
      '现公司',
      '现任公司',
      '最近公司',
      '工作单位',
      '公司名称',
    ]);
    if (companyLabel) current_company = cleanCompanyName(companyLabel);
  }
  if (!current_title) {
    const titleLabel = findLabeledValue(cleanedBody, [
      '当前职位',
      '目前职位',
      '现任职位',
      '职位名称',
      '当前职务',
      '现任职务',
      '最近职位',
    ]);
    if (titleLabel) current_title = cleanJobTitle(titleLabel);
  }
  if (!current_company || !current_title) {
    const fromSection = extractFirstExperienceFromText(cleanedBody, 'company-first');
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
    work_experience,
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
    const { doc, url, title, selectionText, bodyText } = ctx;
    const snap: BossSnapshot = {
      url,
      pageTitle: title,
      nameText: queryFirstText(doc, [
        '.resume-detail-wrap .geek-name',
        '.resume-box .geek-name',
        '.geek-name',
        '.resume-name',
        '.candidate-name',
        '.name-box .name',
        '.resume-header .name',
        '.resume-title .name',
        '[class*="geek-name"]',
        '[class*="resume-name"]',
        '[class*="candidate-name"]',
        '[class*="resume-header"] h2',
        '[class*="resume-header"] h1',
        '.resume-detail-wrap h1',
        '.resume-box h1',
        '[class*="name-box"] [class*="name"]',
      ]),
      baseTags: queryAllTexts(
        doc,
        [
          '.resume-detail-wrap .info-labels span',
          '.geek-base-info span',
          '.base-info-labels span',
          '.info-labels span',
          '.base-info span',
          '[class*="base-info"] span',
          '[class*="geek-info"] span',
        ],
        16
      ),
      expectTexts: queryAllTexts(
        doc,
        [
          '.geek-expect-box',
          '.expect-item',
          '[class*="expect-position"]',
          '.resume-expect',
          '[class*="expect"]',
          '.salary',
        ],
        8
      ),
      workItems: queryAllTexts(
        doc,
        [
          '.work-exp-item',
          '.resume-work-exp .history-item',
          '.work-exp .history-item',
          '[class*="work-exp"] .history-item',
          '.resume-work-list .item',
          '[class*="work-experience"] [class*="item"]',
          '[class*="work-exp"] [class*="item"]',
          '[class*="work-list"] [class*="item"]',
          '[class*="work-history"] [class*="item"]',
          '[class*="career"] [class*="item"]',
        ],
        6
      ),
      eduItems: queryAllTexts(
        doc,
        [
          '.edu-exp-item',
          '.resume-edu-exp .history-item',
          '[class*="edu-exp"] .history-item',
          '[class*="edu-exp"] [class*="item"]',
          '[class*="education"] [class*="item"]',
          '[class*="edu-history"] [class*="item"]',
        ],
        6
      ),
      summaryText: queryFirstText(doc, [
        '.geek-desc',
        '.advantage-text',
        '.self-eval',
        '[class*="advantage"]',
        '[class*="self-eval"]',
      ]),
      selectionText,
      bodyText,
    };

    return parseBossSnapshot(snap);
  },
};
