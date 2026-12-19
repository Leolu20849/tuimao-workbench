import type { ExtractedCandidate, SiteInfo } from '../shared/types.ts';

export type PartialCandidateFields = Partial<
  Pick<
    ExtractedCandidate,
    | 'name'
    | 'phone'
    | 'email'
    | 'wechat'
    | 'university'
    | 'current_company'
    | 'current_title'
    | 'degree'
    | 'work_years'
    | 'overseas_years'
    | 'age'
    | 'expected_salary'
    | 'location'
    | 'summary'
    | 'raw_text'
    | 'selectionUsed'
    | 'fontObfuscationDetected'
  >
>;

export interface AdapterContext {
  doc: Document;
  url: string;
  title: string;
  selectionText: string;
  bodyText: string;
  site: SiteInfo;
}

export interface SiteAdapter {
  extract(ctx: AdapterContext): PartialCandidateFields;
}

export function queryFirstText(doc: Document, selectors: string[]): string {
  for (const sel of selectors) {
    try {
      const el = doc.querySelector(sel);
      const txt = el?.textContent?.trim();
      if (txt) return txt;
    } catch {
      // Ignore invalid selector
    }
  }
  return '';
}

export function queryAllTexts(doc: Document, selectors: string[], limit = 12): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const sel of selectors) {
    try {
      const els = doc.querySelectorAll(sel);
      for (const el of els) {
        const txt = (el.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt && !seen.has(txt)) {
          seen.add(txt);
          results.push(txt);
          if (results.length >= limit) return results;
        }
      }
    } catch {
      // Ignore invalid selector
    }
  }
  return results;
}
