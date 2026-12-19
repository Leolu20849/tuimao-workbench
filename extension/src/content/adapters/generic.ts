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
import { queryFirstText, type AdapterContext, type PartialCandidateFields, type SiteAdapter } from '../types.ts';

export interface GenericSnapshot {
  pageTitle: string;
  h1Text: string;
  selectionText: string;
  bodyText: string;
}

export function parseGenericSnapshot(snap: GenericSnapshot): PartialCandidateFields {
  const primaryText = snap.selectionText.trim() ? snap.selectionText : snap.bodyText;
  const candidateNameRaw = snap.h1Text || snap.pageTitle;
  const name = stripCandidateNameNoise(candidateNameRaw);

  return {
    name: name.length <= 24 ? name : '',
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
    summary: cleanInline(snap.selectionText).slice(0, 300),
    raw_text: truncateRawText(primaryText),
    selectionUsed: Boolean(snap.selectionText.trim()),
    fontObfuscationDetected: hasFontObfuscation(primaryText),
  };
}

export const genericAdapter: SiteAdapter = {
  extract(ctx: AdapterContext): PartialCandidateFields {
    const { doc, title, selectionText, bodyText } = ctx;
    const h1Text = queryFirstText(doc, ['main h1', 'article h1', 'h1']);
    return parseGenericSnapshot({
      pageTitle: title,
      h1Text,
      selectionText,
      bodyText,
    });
  },
};
