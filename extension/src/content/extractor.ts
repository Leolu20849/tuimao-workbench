import { cleanText, truncateRawText } from '../shared/parsers.ts';
import { detectSiteFromUrl } from '../shared/sites.ts';
import type { ExtractedCandidate } from '../shared/types.ts';
import { bossAdapter } from './adapters/boss.ts';
import { genericAdapter } from './adapters/generic.ts';
import { liepinAdapter } from './adapters/liepin.ts';
import { linkedinAdapter } from './adapters/linkedin.ts';
import { maimaiAdapter } from './adapters/maimai.ts';
import { scholarAdapter } from './adapters/scholar.ts';
import { captureBossCanvasLines, collectAccessibleDocs, type CanvasLine } from './canvasResume.ts';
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

function collectAccessibleFrameDocs(doc: Document): Document[] {
  return collectAccessibleDocs(doc, 4);
}

function resolveEffectiveDocument(doc: Document, siteId: string): Document {
  if (siteId !== 'boss') return doc;
  const docs = collectAccessibleFrameDocs(doc);
  if (docs.length <= 1) return doc;
  // Prefer an iframe document that actually renders a resume modal / candidate detail container
  const resumeMarkers = [
    '.resume-layout-wrap',
    '.resume-detail-wrap',
    '.lib-standard-resume',
    '.geek-resume-dialog',
    '.resume-box',
    '.geek-name',
    '.work-exp-item',
    '[class*="work-exp"]',
    '[class*="resume-detail"]',
    '[class*="resume-layout"]',
  ];
  for (let i = 1; i < docs.length; i++) {
    const candidateDoc = docs[i];
    for (const sel of resumeMarkers) {
      try {
        if (candidateDoc.querySelector(sel)) {
          return candidateDoc;
        }
      } catch {}
    }
  }
  // Fallback: if top document has minimal text and an iframe has rich text, use the richest iframe
  const topLen = (doc.body?.innerText || '').trim().length;
  let bestDoc = doc;
  let bestLen = topLen;
  for (let i = 1; i < docs.length; i++) {
    const len = (docs[i].body?.innerText || '').trim().length;
    if (len > bestLen + 120) {
      bestDoc = docs[i];
      bestLen = len;
    }
  }
  return bestDoc;
}

function readVisibleBodyText(doc: Document, effectiveDoc?: Document): string {
  // Passive read only: never mutate DOM, never scroll, never paginate
  const target = effectiveDoc || doc;
  const raw = target.body?.innerText || target.documentElement?.innerText || '';
  return truncateRawText(cleanText(raw));
}

function readSelectionText(win: Window): string {
  try {
    return cleanText(win.getSelection()?.toString() || '');
  } catch {
    return '';
  }
}

export async function extractCandidateFromPage(
  doc: Document,
  win: Window,
  precomputedFingerprint?: string
): Promise<ExtractedCandidate> {
  const url = win.location?.href || '';
  const title = doc.title || '';
  const mockSite = doc.documentElement?.dataset?.mockSite || null;
  const site = detectSiteFromUrl(url, mockSite);
  const effectiveDoc = resolveEffectiveDocument(doc, site.siteId);
  const selectionText = readSelectionText(effectiveDoc.defaultView || win) || readSelectionText(win);
  const bodyText = readVisibleBodyText(doc, effectiveDoc);
  const fingerprint = precomputedFingerprint ?? computePageFingerprint(readPageSnapshot(effectiveDoc, win));

  let canvasLines: CanvasLine[] | undefined;
  if (site.siteId === 'boss') {
    try {
      canvasLines = await captureBossCanvasLines(doc);
    } catch {
      canvasLines = undefined;
    }
  }

  const ctx: AdapterContext = {
    doc: effectiveDoc,
    url,
    title,
    selectionText,
    bodyText,
    site,
    canvasLines,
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
    education_history: partial.education_history ?? [],
    project_experience: partial.project_experience ?? [],
    raw_text: partial.raw_text ?? (selectionText || bodyText),
    selectionUsed,
    fontObfuscationDetected: Boolean(partial.fontObfuscationDetected),
    isProfileDetected: detection.isProfileDetected,
    profileHint: detection.profileHint,
    fingerprint,
    extractedAt: Date.now(),
  };
}
