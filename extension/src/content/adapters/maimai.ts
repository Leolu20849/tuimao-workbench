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

export interface MaimaiSnapshot {
  nameText: string;
  headlineText: string;
  eduItems: string[];
  introText: string;
  selectionText: string;
  bodyText: string;
}

function splitMaimaiHeadline(headline: string): { company: string; title: string } {
  const cleaned = cleanInline(headline);
  if (!cleaned) return { company: '', title: '' };
  // Patterns: "字节跳动 · 算法专家", "华为技术有限公司 | 高级工程师", "腾讯 架构师"
  const bySep = cleaned.split(/\s*[·•|｜/—–-]\s*/).filter(Boolean);
  if (bySep.length >= 2) {
    return { company: bySep[0].slice(0, 60), title: bySep.slice(1).join(' ').slice(0, 60) };
  }
  const bySpace = cleaned.split(/\s+/).filter(Boolean);
  if (bySpace.length >= 2) {
    return { company: bySpace[0].slice(0, 60), title: bySpace.slice(1).join(' ').slice(0, 60) };
  }
  return { company: cleaned.slice(0, 60), title: '' };
}

export function parseMaimaiSnapshot(snap: MaimaiSnapshot): PartialCandidateFields {
  const eduText = snap.eduItems.join('\n');
  const allText = [snap.selectionText, snap.headlineText, eduText, snap.introText, snap.bodyText]
    .filter(Boolean)
    .join('\n');

  const name = stripCandidateNameNoise(snap.nameText);
  const { company, title } = splitMaimaiHeadline(snap.headlineText);
  const rawSource = snap.selectionText.trim() ? snap.selectionText : snap.bodyText;

  return {
    name,
    current_company: company,
    current_title: title,
    degree: parseDegree(eduText) || parseDegree(allText),
    university: parseUniversity(eduText) || parseUniversity(allText),
    age: parseAge(allText),
    work_years: parseWorkYears(allText),
    overseas_years: parseOverseasYears(allText),
    expected_salary: parseSalary(allText),
    location: parseLocation(allText),
    phone: parsePhone(allText),
    email: parseEmail(allText),
    wechat: parseWechat(allText),
    summary: cleanInline(snap.introText).slice(0, 500),
    raw_text: truncateRawText(rawSource),
    selectionUsed: Boolean(snap.selectionText.trim()),
    fontObfuscationDetected: hasFontObfuscation(snap.bodyText),
  };
}

export const maimaiAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, selectionText, bodyText } = ctx;
    const snap: MaimaiSnapshot = {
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
      eduItems: queryAllTexts(doc, [
        '.education-item',
        '[class*="education"] [class*="item"]',
        '[class*="edu-item"]',
        '[class*="school"]',
      ], 6),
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
