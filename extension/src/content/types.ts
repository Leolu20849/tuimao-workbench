import { cleanText, dedupeRepeatedText, NON_PROFILE_HINT } from '../shared/parsers.ts';
import { isNonProfileListingUrl } from '../shared/sites.ts';
import type { ExtractedCandidate, SiteId, SiteInfo } from '../shared/types.ts';
import type { CanvasLine } from './canvasResume.ts';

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
    | 'work_experience'
    | 'education_history'
    | 'project_experience'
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
  canvasLines?: CanvasLine[];
}

export interface SiteAdapter {
  extract(ctx: AdapterContext): PartialCandidateFields;
}

export function readElementText(el: Element): string {
  const htmlEl = el as HTMLElement;
  const inner = typeof htmlEl.innerText === 'string' ? htmlEl.innerText : '';
  const raw = inner.trim() ? inner : el.textContent || '';
  return cleanText(raw);
}

export function queryFirstText(doc: Document, selectors: string[]): string {
  for (const sel of selectors) {
    try {
      const el = doc.querySelector(sel);
      const txt = el ? dedupeRepeatedText(readElementText(el)) : '';
      if (txt) return txt;
    } catch {
      // Ignore invalid selector
    }
  }
  return '';
}

export function queryAllTexts(doc: Document, selectors: string[], limit = 12): string[] {
  const elements: Element[] = [];
  const seenEls = new Set<Element>();
  for (const sel of selectors) {
    try {
      for (const el of doc.querySelectorAll(sel)) {
        if (!seenEls.has(el)) {
          seenEls.add(el);
          elements.push(el);
        }
      }
    } catch {
      // Ignore invalid selector
    }
  }
  // Keep outermost matched containers so item text is not duplicated by nested nodes
  const topElements = elements.filter(
    (el) => !elements.some((other) => other !== el && other.contains(el))
  );
  const results: string[] = [];
  const seen = new Set<string>();
  for (const el of topElements) {
    const txt = dedupeRepeatedText(readElementText(el));
    const key = txt.replace(/\s+/g, ' ').trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      results.push(txt);
      if (results.length >= limit) break;
    }
  }
  return results;
}

function collectSectionItems(root: Element): Element[] {
  const all = Array.from(
    root.querySelectorAll('li, [data-view-name="profile-component-entity"]')
  ).filter((el) => {
    const parentLi = el.parentElement?.closest('li');
    if (parentLi && root.contains(parentLi)) return false;
    return true;
  });
  const lis = all.filter((el) => el.tagName.toLowerCase() === 'li');
  const entities = all.filter((el) => el.tagName.toLowerCase() !== 'li');
  return lis.length > 0 ? lis : entities;
}

export function querySectionItemTexts(
  doc: Document,
  anchors: string[],
  fallbackItemSelectors: string[],
  limit = 6
): string[] {
  const seen = new Set<string>();
  const results: string[] = [];
  const push = (el: Element) => {
    const txt = dedupeRepeatedText(readElementText(el));
    const key = txt.replace(/\s+/g, ' ').trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      results.push(txt);
    }
  };

  for (const anchorSel of anchors) {
    if (results.length >= limit) break;
    try {
      let el: Element | null = doc.querySelector(anchorSel);
      let climb = 0;
      while (el && climb <= 4 && results.length < limit) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'body' || tag === 'html' || tag === 'main') break;
        const items = collectSectionItems(el);
        if (items.length > 0 && items.length <= 20) {
          for (const item of items) {
            push(item);
            if (results.length >= limit) break;
          }
          break;
        }
        el = el.parentElement;
        climb++;
      }
    } catch {
      // Ignore invalid selector
    }
  }

  // Only run fallback selectors when no section-scoped anchor matched anything
  if (results.length === 0) {
    const elements: Element[] = [];
    const seenEls = new Set<Element>();
    for (const sel of fallbackItemSelectors) {
      try {
        for (const el of doc.querySelectorAll(sel)) {
          if (!seenEls.has(el)) {
            seenEls.add(el);
            elements.push(el);
          }
        }
      } catch {
        // Ignore invalid selector
      }
    }
    const topElements = elements.filter(
      (el) => !elements.some((other) => other !== el && other.contains(el))
    );
    for (const el of topElements) {
      push(el);
      if (results.length >= limit) break;
    }
  }
  return results.slice(0, limit);
}

export function queryAncestorText(
  doc: Document,
  anchors: string[],
  innerSelectors: string[],
  fallbackSelectors: string[] = []
): string {
  for (const anchorSel of anchors) {
    try {
      let el: Element | null = doc.querySelector(anchorSel);
      let climb = 0;
      while (el && climb <= 4) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'body' || tag === 'html' || tag === 'main') break;
        for (const innerSel of innerSelectors) {
          try {
            const hit = el.querySelector(innerSel);
            if (hit) {
              const txt = dedupeRepeatedText(readElementText(hit));
              if (txt) return txt;
            }
          } catch {
            // Ignore invalid selector
          }
        }
        el = el.parentElement;
        climb++;
      }
    } catch {
      // Ignore invalid selector
    }
  }
  for (const sel of fallbackSelectors) {
    try {
      const el = doc.querySelector(sel);
      if (el) {
        const txt = dedupeRepeatedText(readElementText(el));
        if (txt) return txt;
      }
    } catch {
      // Ignore invalid selector
    }
  }
  return '';
}
