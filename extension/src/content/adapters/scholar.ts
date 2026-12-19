import {
  cleanInline,
  parseAge,
  parseDegree,
  parseEmail,
  parseLocation,
  parseOverseasYears,
  parsePhone,
  parseUniversity,
  parseWorkYears,
  stripCandidateNameNoise,
  truncateRawText,
} from '../../shared/parsers.ts';
import { queryAllTexts, queryFirstText, type AdapterContext, type PartialCandidateFields, type SiteAdapter } from '../types.ts';

export interface ScholarSnapshot {
  url: string;
  pageTitle: string;
  nameText: string;
  affiliationText: string;
  interestTags: string[];
  paperTitles: string[];
  metaDescription: string;
  selectionText: string;
  bodyText: string;
}

function extractAcademicTitle(text: string): string {
  const cnMatch = text.match(
    /(讲席教授|特聘教授|长聘教授|博士生导师|研究员|副研究员|教授|副教授|助理教授|博士后|院长|副院长|首席科学家)/
  );
  if (cnMatch) return cnMatch[1];

  const enMatch = text.match(
    /\b(Chair Professor|Distinguished Professor|Full Professor|Associate Professor|Assistant Professor|Professor|Principal Investigator|Research Scientist|Postdoctoral Fellow|Postdoc|Ph\.?D\.?\s+Candidate)\b/i
  );
  if (enMatch) return enMatch[1];
  return '';
}

function splitAffiliation(raw: string): { title: string; institution: string } {
  const cleaned = cleanInline(raw);
  if (!cleaned) return { title: '', institution: '' };

  // "Professor of Computer Science, Stanford University" or "清华大学 计算机系 教授"
  const commaParts = cleaned.split(/[,，|｜]/).map((s) => s.trim()).filter(Boolean);
  if (commaParts.length >= 2) {
    const title = extractAcademicTitle(cleaned) || commaParts[0].slice(0, 60);
    const inst =
      commaParts.find((p) => /大学|学院|研究院|科学院|University|Institute|Lab|College|School|ETH|MIT/i.test(p)) ||
      commaParts[commaParts.length - 1];
    return { title: title.slice(0, 60), institution: inst.slice(0, 80) };
  }

  return {
    title: extractAcademicTitle(cleaned),
    institution: parseUniversity(cleaned) || cleaned.slice(0, 80),
  };
}

export function parseScholarSnapshot(snap: ScholarSnapshot): PartialCandidateFields {
  const allText = [
    snap.selectionText,
    snap.nameText,
    snap.affiliationText,
    snap.interestTags.join(', '),
    snap.metaDescription,
    snap.bodyText,
  ]
    .filter(Boolean)
    .join('\n');

  let name = stripCandidateNameNoise(snap.nameText);
  if (!name && snap.pageTitle) {
    name = stripCandidateNameNoise(
      snap.pageTitle.replace(/\s*[-–|｜].*(Google Scholar|清华大学|北京大学|University|Faculty|Home|个人主页|师资).*$/i, '')
    );
  }

  const { title: affTitle, institution } = splitAffiliation(snap.affiliationText);
  const current_title = affTitle || extractAcademicTitle(allText);
  const university = parseUniversity(snap.affiliationText) || parseUniversity(allText) || institution;
  const current_company = institution || university;

  let degree = parseDegree(allText);
  if (!degree && /(教授|研究员|博导|Professor|Principal Investigator|Faculty)/i.test(`${current_title} ${snap.affiliationText}`)) {
    degree = '博士';
  }

  const researchSummaryParts: string[] = [];
  if (snap.interestTags.length > 0) {
    researchSummaryParts.push(`研究方向：${snap.interestTags.slice(0, 8).join(' / ')}`);
  } else {
    const dirMatch = snap.bodyText.match(/(?:研究方向|研究领域|Research Interests?)[:：\s]*([^\n]{4,180})/i);
    if (dirMatch) {
      researchSummaryParts.push(`研究方向：${cleanInline(dirMatch[1])}`);
    }
  }
  if (snap.paperTitles.length > 0) {
    researchSummaryParts.push(`代表论文：${snap.paperTitles.slice(0, 2).join('；')}`);
  }

  const rawSource = snap.selectionText.trim() ? snap.selectionText : snap.bodyText;

  return {
    name,
    current_company,
    current_title,
    university,
    degree,
    age: parseAge(allText),
    work_years: parseWorkYears(allText),
    overseas_years: parseOverseasYears(allText),
    location: parseLocation(allText),
    email: parseEmail(allText),
    phone: parsePhone(allText),
    summary: cleanInline(researchSummaryParts.join(' | ') || snap.metaDescription).slice(0, 500),
    raw_text: truncateRawText(rawSource),
    selectionUsed: Boolean(snap.selectionText.trim()),
    fontObfuscationDetected: false,
  };
}

export const scholarAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, url, title, selectionText, bodyText } = ctx;
    const isGoogleScholar = /scholar\.google\./i.test(url);

    const nameText = isGoogleScholar
      ? queryFirstText(doc, ['#gsc_prf_in'])
      : queryFirstText(doc, [
          '.faculty-name',
          '.teacher-name',
          '.profile-name',
          '.scholar-name',
          'main h1',
          'article h1',
          'h1',
        ]);

    const affiliationText = isGoogleScholar
      ? queryFirstText(doc, ['.gsc_prf_il'])
      : queryFirstText(doc, [
          '.faculty-title',
          '.teacher-title',
          '.affiliation',
          '.department',
          'main h2',
        ]);

    const interestTags = isGoogleScholar
      ? queryAllTexts(doc, ['#gsc_prf_int a'], 10)
      : queryAllTexts(doc, ['.research-interests li', '.interests li', '[class*="research"] li'], 8);

    const paperTitles = isGoogleScholar ? queryAllTexts(doc, ['.gsc_a_at'], 5) : [];
    const metaDesc = doc.querySelector('meta[name="description"]')?.getAttribute('content') || '';

    return parseScholarSnapshot({
      url,
      pageTitle: title,
      nameText,
      affiliationText,
      interestTags,
      paperTitles,
      metaDescription: metaDesc,
      selectionText,
      bodyText,
    });
  },
};
