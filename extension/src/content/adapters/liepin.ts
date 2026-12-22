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

export interface LiepinSnapshot {
  url?: string;
  pageTitle?: string;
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
  return parseCompanyTitleBlock(text, 'company-first');
}

function deriveNameFromPageTitle(pageTitle: string | undefined): string {
  const cleaned = cleanInline(pageTitle || '');
  if (!cleaned) return '';
  const candidate = cleaned
    .replace(/^【([^】]{1,40})】.*$/, '$1')
    .replace(/\s*[_\-—–|｜]\s*(?:猎聘|猎聘网|猎聘通|个人简历|在线简历|简历详情|人才简历|简历).*$/i, '')
    .replace(/(?:的)?(?:个人)?(?:在线)?简历\s*$/, '')
    .trim();
  return stripCandidateNameNoise(candidate);
}

function extractLiepinNameFromBody(body: string): string {
  const lines = cleanText(body)
    .split('\n')
    .map((line) => cleanInline(line))
    .filter(Boolean)
    .slice(0, 60);

  const labeled = findLabeledValue(body, [
    '姓名',
    '候选人姓名',
    '候选人',
    '求职者姓名',
    '求职者',
    '中文姓名',
  ]);
  if (labeled) {
    const candidate = stripCandidateNameNoise(labeled);
    if (candidate) return candidate;
  }

  const headerRe =
    /^([\u4e00-\u9fa5]{2,4}(?:先生|女士|同学|博士)?)(?:\s*[（(][^）)]{0,24}[）)])?(?:\s*[|｜·•,，/]\s*|\s+)?(?=\d{1,2}\s*岁|\d{1,2}\s*年(?:以上)?(?:工作)?经验|硕士|博士|本科|大专|已认证|实名认证|活跃|在线|刚刚活跃|今日活跃|本周活跃|上海|北京|深圳|广州|杭州|成都|南京|武汉|苏州|西安|厦门|长沙|重庆|天津|合肥|青岛|郑州|大连|宁波|无锡|珠海|香港)/;
  for (const line of lines) {
    const match = line.match(headerRe);
    if (!match) continue;
    const candidate = stripCandidateNameNoise(match[1]);
    if (candidate) return candidate;
  }
  return '';
}

export function parseLiepinSnapshot(snap: LiepinSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const basic = snap.basicTags.map((t) => cleanInline(t)).filter(Boolean).join(' | ');
  const eduText = snap.eduItems.map((t) => cleanText(t)).filter(Boolean).join('\n');
  const workItems = snap.workItems.map((t) => cleanText(t)).filter(Boolean);
  const workText = workItems.join('\n');
  let work_experience = parseWorkExperienceItems(workItems, { order: 'company-first' });
  if (work_experience.length === 0) {
    work_experience = parseWorkExperienceFromText(cleanedBody, { order: 'company-first' });
  }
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
  if (!name) name = deriveNameFromPageTitle(snap.pageTitle);
  if (!name) name = extractLiepinNameFromBody(cleanedBody);

  let current_company = '';
  let current_title = '';
  if (workItems.length > 0) {
    const parsed = parseLiepinWork(workItems[0]);
    current_company = parsed.company;
    current_title = parsed.title;
  }
  if (!current_company) {
    const companyLabel = findLabeledValue(cleanedBody, [
      '目前公司',
      '当前公司',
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
      '目前职位',
      '当前职位',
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
    age: parseAge(basic) ?? parseAge(allText),
    degree: parseDegree(basic) || parseDegree(eduText) || parseDegree(allText),
    work_years:
      parseWorkYears(basic) ??
      parseWorkYears(allText) ??
      estimateYearsFromDateRanges(workItems),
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
    work_experience,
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
    const { doc, url, title, selectionText, bodyText } = ctx;
    const snap: LiepinSnapshot = {
      url,
      pageTitle: title,
      nameText: queryFirstText(doc, [
        '.resume-name',
        '.candidate-name',
        '.basic-info .name',
        '.name-box .name',
        '.basic-info-name',
        '.resume-header-name',
        '.resume-header .name',
        '.resume-detail .name',
        '[class*="resume-header"] [class*="name"]',
        '[class*="candidate-name"]',
        '[class*="resume-name"]',
        '[class*="basic-info"] [class*="name"]',
        '[class*="name-box"] [class*="name"]',
        '[class*="resume-header"] h1',
        '[class*="resume-detail"] h1',
        '[class*="basic-info"] h1',
      ]),
      basicTags: queryAllTexts(
        doc,
        [
          '.basic-info-list span',
          '.basic-info-item span',
          '.basic-info li',
          '.candidate-tags span',
          '.resume-basic-info span',
          '.resume-base-info span',
          '[class*="basic-info"] span',
          '[class*="base-info"] span',
          '[class*="resume-info"] span',
        ],
        16
      ),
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
          '.work-exp-item',
          '.work-item',
          '[class*="work-experience"] [class*="item"]',
          '[class*="work-exp"] [class*="item"]',
          '[class*="work-list"] [class*="item"]',
          '[class*="work-history"] [class*="item"]',
          '[class*="resume"] [class*="work"] li',
        ],
        6
      ),
      eduItems: queryAllTexts(
        doc,
        [
          '.edu-experience-item',
          '.resume-edu-item',
          '.edu-exp-item',
          '[class*="edu-experience"] [class*="item"]',
          '[class*="edu-exp"] [class*="item"]',
          '[class*="education"] [class*="item"]',
        ],
        6
      ),
      summaryText: queryFirstText(doc, [
        '.self-evaluation',
        '[class*="self-eval"]',
        '[class*="evaluation"]',
        '[class*="advantage"]',
        '[class*="summary"]',
      ]),
      selectionText,
      bodyText,
    };

    return parseLiepinSnapshot(snap);
  },
};
