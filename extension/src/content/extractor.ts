/**
 * Universal, site-agnostic page snapshot extractor (0-token passive read).
 *
 * Responsibilities:
 * 1. Distill the active visible profile/modal/main content into clean Markdown (zero site CSS selectors).
 * 2. Extract only ultra-conservative clues (name/phone/email/wechat) for instant 0-token dedup radar.
 * 3. Detect Canvas / image-only / font-obfuscated resumes so the Side Panel can guide multi-screenshot vision AI.
 */
import {
  parseEmail,
  parsePhone,
  parseWechat,
  sniffLocalProfileClues,
  stripCandidateNameNoise,
} from '../shared/parsers.ts';
import { detectSiteFromUrl } from '../shared/sites.ts';
import type { ExtractedCandidate } from '../shared/types.ts';
import { distillPage } from './domDistiller.ts';
import { computePageFingerprint, readPageSnapshot } from './spaMonitor.ts';

function sniffExplicitNameFromText(text: string): string {
  const m = text.match(/(?:姓名|候选人姓名|Name)\s*[:：]\s*([^\n|｜,，]{2,24})/i);
  return m ? stripCandidateNameNoise(m[1]) : '';
}

export async function extractCandidateFromPage(
  doc: Document,
  win: Window,
  precomputedFingerprint?: string
): Promise<ExtractedCandidate> {
  const url = win.location?.href || '';
  const mockSite = doc.documentElement?.dataset?.mockSite || null;
  const site = detectSiteFromUrl(url, mockSite);

  const distilled = distillPage(doc, win);
  const fingerprint = precomputedFingerprint ?? computePageFingerprint(readPageSnapshot(doc, win));

  const name =
    distilled.titleHeading ||
    sniffExplicitNameFromText(distilled.markdown) ||
    '';

  const phone = parsePhone(distilled.markdown);
  const email = parseEmail(distilled.markdown);
  const wechat = parseWechat(distilled.markdown);
  const clues = sniffLocalProfileClues(distilled.markdown);

  return {
    url,
    pageTitle: distilled.pageTitle,
    source: site.source,
    channel: site.channel,
    siteId: site.siteId,
    siteLabel: site.label,
    name,
    phone,
    email,
    wechat,
    university: clues.university,
    school_tags: [],
    current_company: clues.current_company,
    current_title: clues.current_title,
    degree: clues.degree,
    work_years: clues.work_years,
    overseas_years: clues.overseas_years,
    age: clues.age,
    birth_year: null,
    gender: clues.gender,
    expected_salary: clues.expected_salary,
    talent_types: [],
    skills: [],
    location: clues.location,
    summary: '',
    work_experience: [],
    education_history: [],
    project_experience: [],
    raw_text: distilled.markdown,
    selectionUsed: distilled.selectionUsed,
    fontObfuscationDetected: distilled.fontObfuscationDetected,
    hasLargeCanvas: distilled.hasLargeCanvas || distilled.hasLargeResumeImage,
    readability: distilled.readability,
    readabilityHint: distilled.readabilityHint,
    aiExtracted: false,
    isProfileDetected: distilled.readability === 'readable' || Boolean(name),
    profileHint: distilled.readabilityHint,
    fingerprint,
    extractedAt: Date.now(),
  };
}
