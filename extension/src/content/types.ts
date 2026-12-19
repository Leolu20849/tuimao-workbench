import { NON_PROFILE_HINT } from '../shared/parsers.ts';
import { isNonProfileListingUrl } from '../shared/sites.ts';
import type { ExtractedCandidate, SiteId, SiteInfo } from '../shared/types.ts';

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
    | 'isProfileDetected'
    | 'profileHint'
  >
>;

export function evaluateProfileDetection(
  fields: PartialCandidateFields,
  opts: {
    siteId: SiteId;
    url?: string;
    selectionUsed: boolean;
    bodyLength: number;
  }
): { isProfileDetected: boolean; profileHint?: string; sanitizedName: string } {
  const currentName = (fields.name || '').trim();
  if (opts.selectionUsed) {
    return { isProfileDetected: true, sanitizedName: currentName };
  }

  let signalCount = 0;
  if (fields.current_company?.trim()) signalCount++;
  if (fields.current_title?.trim()) signalCount++;
  if (fields.university?.trim()) signalCount++;
  if (fields.degree?.trim()) signalCount++;
  if (fields.work_years !== null && fields.work_years !== undefined) signalCount++;
  if (fields.overseas_years !== null && fields.overseas_years !== undefined) signalCount++;
  if (fields.age !== null && fields.age !== undefined) signalCount++;
  if (fields.phone?.trim()) signalCount++;
  if (fields.email?.trim()) signalCount++;
  if (fields.wechat?.trim()) signalCount++;
  if (fields.expected_salary?.trim()) signalCount++;

  const isListingUrl = isNonProfileListingUrl(opts.url, opts.siteId);

  if (isListingUrl) {
    // Allow open detail drawers on listing URLs when name + at least 2 resume fields are present
    if (currentName && signalCount >= 2) {
      return { isProfileDetected: true, sanitizedName: currentName };
    }
    return {
      isProfileDetected: false,
      profileHint: NON_PROFILE_HINT,
      sanitizedName: '',
    };
  }

  if (opts.bodyLength < 20 && !currentName && signalCount === 0) {
    return {
      isProfileDetected: false,
      profileHint: NON_PROFILE_HINT,
      sanitizedName: '',
    };
  }

  if (!currentName && signalCount < 2) {
    return {
      isProfileDetected: false,
      profileHint: NON_PROFILE_HINT,
      sanitizedName: '',
    };
  }

  if (opts.siteId === 'generic' && signalCount === 0) {
    return {
      isProfileDetected: false,
      profileHint: NON_PROFILE_HINT,
      sanitizedName: '',
    };
  }

  return { isProfileDetected: true, sanitizedName: currentName };
}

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
