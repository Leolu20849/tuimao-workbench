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

export interface LiepinSnapshot {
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
    .replace(/\d{4}[./-]\d{1,2}\s*[-~至]\s*(?:至今|\d{4}[./-]\d{1,2})/g, '')
    .trim();
  const segments = cleaned.split(/\s*[|｜·•/]\s*|\s{2,}/).filter(Boolean);
  if (segments.length >= 2) {
    return { company: segments[0].slice(0, 60), title: segments[1].slice(0, 60) };
  }
  return { company: cleaned.slice(0, 60), title: '' };
}

export function parseLiepinSnapshot(snap: LiepinSnapshot): PartialCandidateFields {
  const basic = snap.basicTags.join(' | ');
  const eduText = snap.eduItems.join('\n');
  const workText = snap.workItems.join('\n');
  const allText = [snap.selectionText, basic, snap.salaryText, workText, eduText, snap.summaryText, snap.bodyText]
    .filter(Boolean)
    .join('\n');

  let name = stripCandidateNameNoise(snap.nameText);
  if (!name) {
    const m = snap.bodyText.match(/(?:姓名|候选人)[:：\s]*([^\s\n|]{2,16})/);
    if (m) name = stripCandidateNameNoise(m[1]);
  }

  let current_company = '';
  let current_title = '';
  if (snap.workItems.length > 0) {
    const parsed = parseLiepinWork(snap.workItems[0]);
    current_company = parsed.company;
    current_title = parsed.title;
  } else {
    const compMatch = snap.bodyText.match(/(?:目前公司|当前公司|所在公司)[:：\s]*([^\n|]{2,40})/);
    const titleMatch = snap.bodyText.match(/(?:目前职位|当前职位|职位名称)[:：\s]*([^\n|]{2,40})/);
    if (compMatch) current_company = cleanInline(compMatch[1]);
    if (titleMatch) current_title = cleanInline(titleMatch[1]);
  }

  const rawSource = snap.selectionText.trim() ? snap.selectionText : snap.bodyText;

  return {
    name,
    age: parseAge(basic) ?? parseAge(allText),
    degree: parseDegree(basic) || parseDegree(eduText) || parseDegree(allText),
    work_years: parseWorkYears(basic) ?? parseWorkYears(allText),
    overseas_years: parseOverseasYears(allText),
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
    selectionUsed: Boolean(snap.selectionText.trim()),
    fontObfuscationDetected: hasFontObfuscation(snap.bodyText),
  };
}

export const liepinAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, selectionText, bodyText } = ctx;
    const snap: LiepinSnapshot = {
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
      workItems: queryAllTexts(doc, [
        '.work-experience-item',
        '.resume-work-item',
        '[class*="work-exp"] [class*="item"]',
      ], 6),
      eduItems: queryAllTexts(doc, [
        '.edu-experience-item',
        '.resume-edu-item',
        '[class*="edu-exp"] [class*="item"]',
      ], 6),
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
