import { cleanInline } from '../shared/parsers.ts';
import type { PageProfileChangedEvent, SpaChangeReason } from '../shared/types.ts';
import { queryFirstText } from './types.ts';

export const SPA_DEBOUNCE_MS = 600;
export const SPA_MAX_WAIT_MS = 1800;

export interface PageFingerprintInput {
  url: string;
  title: string;
  headingText: string;
  subHeadingText?: string;
  mockProfile?: string;
}

const PROFILE_HEADING_SELECTORS = [
  '#candidate-name',
  'main h1.text-heading-xlarge',
  '.pv-text-details__left-panel h1',
  '[data-view-name="profile-top-card"] h1',
  'section[data-view-name*="profile"] h1',
  '.top-card-layout__title',
  '[class*="top-card"] h1',
  '[class*="profile-name"]',
  '[data-anonymize="person-name"]',
  '.resume-detail-wrap .geek-name',
  '.resume-box .geek-name',
  '.geek-name',
  '.resume-name',
  '.candidate-name',
  '.name-box .name',
  '.resume-header .name',
  '[class*="resume-name"]',
  '[class*="candidate-name"]',
  '.contact-name',
  '.profile-name',
  '#gsc_prf_in',
  'main h1',
  'article h1',
  'h1',
];

const PROFILE_SUBHEADING_SELECTORS = [
  '#candidate-headline',
  '.pv-text-details__left-panel .text-body-medium',
  '[data-view-name="profile-top-card"] .text-body-medium',
  '.top-card-layout__headline',
  '[class*="top-card"] .text-body-medium',
  '[data-anonymize="headline"]',
  '.resume-detail-wrap .info-labels',
  '.geek-expect-box',
  '.basic-info-list',
  '.company-info',
  '.position-info',
  '.gsc_prf_il',
];

export function computePageFingerprint(input: PageFingerprintInput): string {
  const url = (input.url || '').trim();
  const title = cleanInline(input.title).slice(0, 120);
  const heading = cleanInline(input.headingText).slice(0, 80);
  const sub = cleanInline(input.subHeadingText || '').slice(0, 100);
  const mockProfile = cleanInline(input.mockProfile || '').slice(0, 40);
  return [url, title, heading, sub, mockProfile].join('||');
}

export function readPageSnapshot(doc: Document, win: Window): PageFingerprintInput {
  return {
    url: win.location?.href || '',
    title: doc.title || '',
    headingText: queryFirstText(doc, PROFILE_HEADING_SELECTORS),
    subHeadingText: queryFirstText(doc, PROFILE_SUBHEADING_SELECTORS),
    mockProfile: doc.documentElement?.dataset?.mockProfile || '',
  };
}

export interface SpaMonitorOptions {
  getSnapshot: () => PageFingerprintInput;
  onChange: (event: PageProfileChangedEvent) => void;
  debounceMs?: number;
  maxWaitMs?: number;
  now?: () => number;
}

export interface SpaMonitorController {
  schedule: (reason: SpaChangeReason) => void;
  flush: () => boolean;
  syncBaseline: (snapshot?: PageFingerprintInput) => string;
  getLastFingerprint: () => string;
  dispose: () => void;
}

export function createSpaMonitor(options: SpaMonitorOptions): SpaMonitorController {
  const debounceMs = options.debounceMs ?? SPA_DEBOUNCE_MS;
  const maxWaitMs = options.maxWaitMs ?? SPA_MAX_WAIT_MS;
  const now = options.now ?? (() => Date.now());

  let lastFingerprint = computePageFingerprint(options.getSnapshot());
  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstScheduledAt: number | null = null;
  let pendingReason: SpaChangeReason = 'dom_mutation';
  let disposed = false;

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    firstScheduledAt = null;
  };

  const evaluate = (): boolean => {
    if (disposed) return false;
    clearTimer();
    const reason = pendingReason;
    pendingReason = 'dom_mutation';
    const snap = options.getSnapshot();
    const nextFingerprint = computePageFingerprint(snap);
    if (nextFingerprint === lastFingerprint) {
      return false;
    }
    lastFingerprint = nextFingerprint;
    options.onChange({
      type: 'PAGE_PROFILE_CHANGED',
      url: snap.url,
      title: snap.title,
      fingerprint: nextFingerprint,
      reason,
    });
    return true;
  };

  const schedule = (reason: SpaChangeReason) => {
    if (disposed) return;

    // Preserve higher-priority explicit navigation/mock switch reasons over generic DOM mutations
    if (
      pendingReason === 'dom_mutation' ||
      reason === 'mock_switch' ||
      reason === 'popstate' ||
      reason === 'hashchange'
    ) {
      pendingReason = reason;
    }

    const currentTime = now();
    if (firstScheduledAt === null) {
      firstScheduledAt = currentTime;
    }

    const elapsed = currentTime - firstScheduledAt;
    if (elapsed >= maxWaitMs) {
      evaluate();
      return;
    }

    if (timer !== null) {
      clearTimeout(timer);
    }

    const remainingWait = Math.min(debounceMs, Math.max(50, maxWaitMs - elapsed));
    timer = setTimeout(() => {
      evaluate();
    }, remainingWait);
  };

  const syncBaseline = (snapshot?: PageFingerprintInput): string => {
    clearTimer();
    pendingReason = 'dom_mutation';
    const snap = snapshot ?? options.getSnapshot();
    lastFingerprint = computePageFingerprint(snap);
    return lastFingerprint;
  };

  const dispose = () => {
    disposed = true;
    clearTimer();
  };

  return {
    schedule,
    flush: evaluate,
    syncBaseline,
    getLastFingerprint: () => lastFingerprint,
    dispose,
  };
}

export function attachSpaMonitor(
  doc: Document,
  win: Window,
  onProfileChanged: (event: PageProfileChangedEvent) => void
): SpaMonitorController {
  const monitor = createSpaMonitor({
    getSnapshot: () => readPageSnapshot(doc, win),
    onChange: onProfileChanged,
    debounceMs: SPA_DEBOUNCE_MS,
    maxWaitMs: SPA_MAX_WAIT_MS,
  });

  const onPopState = () => monitor.schedule('popstate');
  const onHashChange = () => monitor.schedule('hashchange');
  const onDocumentClick = (e: Event) => {
    const target = e.target as Element | null;
    if (target?.closest?.('[data-profile-btn]')) {
      monitor.schedule('mock_switch');
    }
  };

  win.addEventListener('popstate', onPopState, { passive: true });
  win.addEventListener('hashchange', onHashChange, { passive: true });
  doc.addEventListener('click', onDocumentClick, { passive: true, capture: true });

  const observers: MutationObserver[] = [];

  if (typeof MutationObserver !== 'undefined') {
    // 1. Watch <title> text updates (lightweight SPA route indicator)
    const titleEl = doc.querySelector('title') || doc.head;
    if (titleEl) {
      const titleObserver = new MutationObserver(() => {
        monitor.schedule('dom_mutation');
      });
      titleObserver.observe(titleEl, {
        childList: true,
        characterData: true,
        subtree: true,
      });
      observers.push(titleObserver);
    }

    // 2. Watch mock-linkedin profile dataset switch on <html>
    if (doc.documentElement) {
      const attrObserver = new MutationObserver(() => {
        monitor.schedule('mock_switch');
      });
      attrObserver.observe(doc.documentElement, {
        attributes: true,
        attributeFilter: ['data-mock-profile'],
      });
      observers.push(attrObserver);
    }

    // 3. Lightweight body childList observer for SPA drawer / modal / h1 swaps
    if (doc.body) {
      const bodyObserver = new MutationObserver((mutations) => {
        for (const m of mutations) {
          if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
            monitor.schedule('dom_mutation');
            return;
          }
        }
      });
      bodyObserver.observe(doc.body, {
        childList: true,
        subtree: true,
      });
      observers.push(bodyObserver);
    }
  }

  const originalDispose = monitor.dispose;
  return {
    ...monitor,
    dispose: () => {
      originalDispose();
      win.removeEventListener('popstate', onPopState);
      win.removeEventListener('hashchange', onHashChange);
      doc.removeEventListener('click', onDocumentClick, true);
      for (const obs of observers) {
        obs.disconnect();
      }
      observers.length = 0;
    },
  };
}
