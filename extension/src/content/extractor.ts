import { cleanText, truncateRawText } from '../shared/parsers.ts';
import { detectSiteFromUrl } from '../shared/sites.ts';
import type { ExtractedCandidate } from '../shared/types.ts';
import { bossAdapter } from './adapters/boss.ts';
import { genericAdapter } from './adapters/generic.ts';
import { liepinAdapter } from './adapters/liepin.ts';
import { linkedinAdapter } from './adapters/linkedin.ts';
import { maimaiAdapter } from './adapters/maimai.ts';
import { scholarAdapter } from './adapters/scholar.ts';
import { computePageFingerprint, readPageSnapshot } from './spaMonitor.ts';
import { evaluateProfileDetection, type AdapterContext, type SiteAdapter } from './types.ts';

const ADAPTER_MAP: Record<string, SiteAdapter> = {
  boss: bossAdapter,
  liepin: liepinAdapter,
  maimai: maimaiAdapter,
  linkedin: linkedinAdapter,
  scholar: scholarAdapter,
  generic: genericAdapter,
};

function readVisibleBodyText(doc: Document): string {
  // Passive read only: never mutate DOM, never scroll, never paginate
  const raw = doc.body?.innerText || doc.documentElement?.innerText || '';
  return truncateRawText(cleanText(raw));
}

function readSelectionText(win: Window): string {
  try {
    return cleanText(win.getSelection()?.toString() || '');
  } catch {
    return '';
  }
}

export function extractCandidateFromPage(
  doc: Document,
  win: Window,
  precomputedFingerprint?: string
): ExtractedCandidate {
  const url = win.location?.href || '';
  const title = doc.title || '';
  const mockSite = doc.documentElement?.dataset?.mockSite || null;
  const site = detectSiteFromUrl(url, mockSite);
  const selectionText = readSelectionText(win);
  const bodyText = readVisibleBodyText(doc);
  const fingerprint = precomputedFingerprint ?? computePageFingerprint(readPageSnapshot(doc, win));

  const ctx: AdapterContext = {
    doc,
    url,
    title,
    selectionText,
    bodyText,
    site,
  };

  const adapter = ADAPTER_MAP[site.siteId] || genericAdapter;
  const partial = adapter.extract(ctx);

  const selectionUsed = Boolean(partial.selectionUsed);
  const detection =
    partial.isProfileDetected !== undefined
      ? {
          isProfileDetected: partial.isProfileDetected,
          profileHint: partial.profileHint,
          sanitizedName: partial.name ?? '',
        }
      : evaluateProfileDetection(partial, {
          siteId: site.siteId,
          url,
          selectionUsed,
          bodyLength: bodyText.length,
        });

  return {
    url,
    source: site.source,
    channel: site.channel,
    siteId: site.siteId,
    siteLabel: site.label,
    name: detection.sanitizedName,
    phone: partial.phone ?? '',
    email: partial.email ?? '',
    wechat: partial.wechat ?? '',
    university: partial.university ?? '',
    current_company: partial.current_company ?? '',
    current_title: partial.current_title ?? '',
    degree: partial.degree ?? '',
    work_years: partial.work_years ?? null,
    overseas_years: partial.overseas_years ?? null,
    age: partial.age ?? null,
    expected_salary: partial.expected_salary ?? '',
    location: partial.location ?? '',
    summary: partial.summary ?? '',
    work_experience: partial.work_experience ?? [],
    raw_text: partial.raw_text ?? (selectionText || bodyText),
    selectionUsed,
    fontObfuscationDetected: Boolean(partial.fontObfuscationDetected),
    isProfileDetected: detection.isProfileDetected,
    profileHint: detection.profileHint,
    fingerprint,
    extractedAt: Date.now(),
  };
}
