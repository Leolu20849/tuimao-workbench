import {
  cleanCompanyName,
  cleanInline,
  cleanJobTitle,
  cleanText,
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
  parseWorkYears,
  stripCandidateNameNoise,
  truncateRawText,
} from '../../shared/parsers.ts';
import {
  evaluateProfileDetection,
  queryFirstText,
  type AdapterContext,
  type PartialCandidateFields,
  type SiteAdapter,
} from '../types.ts';

export interface GenericSnapshot {
  url?: string;
  pageTitle: string;
  h1Text: string;
  selectionText: string;
  bodyText: string;
}

export function parseGenericSnapshot(snap: GenericSnapshot): PartialCandidateFields {
  const cleanedSelection = cleanText(snap.selectionText);
  const cleanedBody = cleanText(snap.bodyText);
  const selectionUsed = Boolean(cleanedSelection);
  const primaryText = selectionUsed ? cleanedSelection : cleanedBody;

  let name = stripCandidateNameNoise(snap.h1Text) || stripCandidateNameNoise(snap.pageTitle);
  if (!name) {
    const labeled = primaryText.match(/(?:姓名|候选人|Name)[:：\s]*([^\n,，|｜]{2,20})/i);
    if (labeled) name = stripCandidateNameNoise(labeled[1]);
  }
  if (name.length > 24) {
    name = '';
  }

  let current_company = '';
  let current_title = '';
  const compMatch = primaryText.match(/(?:现公司|目前公司|工作单位|所属机构|任职于)[:：\s]*([^\n,，|｜]{2,40})/);
  if (compMatch) current_company = cleanCompanyName(compMatch[1]);
  const titleMatch = primaryText.match(/(?:当前职位|职位|职务|头衔|现任)[:：\s]*([^\n,，|｜]{2,40})/);
  if (titleMatch) current_title = cleanJobTitle(titleMatch[1]);

  const bodyWork = parseWorkExperienceFromText(primaryText, { order: 'company-first' });
  if (bodyWork.length > 0) {
    if (!current_company && bodyWork[0].company) current_company = bodyWork[0].company;
    if (!current_title && bodyWork[0].title) current_title = bodyWork[0].title;
  }

  const baseFields: PartialCandidateFields = {
    name,
    current_company,
    current_title,
    degree: parseDegree(primaryText),
    university: parseUniversity(primaryText),
    age: parseAge(primaryText),
    work_years: parseWorkYears(primaryText),
    overseas_years: parseOverseasYears(primaryText),
    expected_salary: parseSalary(primaryText),
    location: parseLocation(primaryText),
    phone: parsePhone(primaryText),
    email: parseEmail(primaryText),
    wechat: parseWechat(primaryText),
    summary: cleanInline(cleanedSelection).slice(0, 300),
    work_experience:
      bodyWork.length > 0
        ? bodyWork
        : current_company || current_title
          ? [
              {
                company: current_company,
                title: current_title,
                start_date: '',
                end_date: '',
                description: '',
              },
            ]
          : [],
    raw_text: truncateRawText(primaryText),
    selectionUsed,
    fontObfuscationDetected: hasFontObfuscation(primaryText),
  };

  const detection = evaluateProfileDetection(baseFields, {
    siteId: 'generic',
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

export const genericAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, url, title, selectionText, bodyText } = ctx;
    const h1Text = queryFirstText(doc, ['main h1', 'article h1', 'h1']);
    return parseGenericSnapshot({
      url,
      pageTitle: title,
      h1Text,
      selectionText,
      bodyText,
    });
  },
};
