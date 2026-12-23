import { cleanInline } from '../shared/parsers.ts';
import type { PageProfileChangedEvent, SpaChangeReason } from '../shared/types.ts';
import { collectAccessibleDocs, selectPrimaryContainer } from './domDistiller.ts';

export const SPA_DEBOUNCE_MS = 600;
export const SPA_MAX_WAIT_MS = 1800;

export interface PageFingerprintInput {
  url: string;
  title: string;
  headingText: string;
  subHeadingText?: string;
  mockProfile?: string;
}

export function computePageFingerprint(input: PageFingerprintInput): string {
  const url = (input.url || '').trim();
  const title = cleanInline(input.title).slice(0, 120);
  const heading = cleanInline(input.headingText).slice(0, 80);
  const sub = cleanInline(input.subHeadingText || '').slice(0, 100);
  const mockProfile = cleanInline(input.mockProfile || '').slice(0, 40);
  return [url, title, heading, sub, mockProfile].join('||');
}

function readHeadingFromContainer(container: Element): { heading: string; subHeading: string } {
  let heading = '';
  let subHeading = '';
  try {
    const h1 = container.querySelector('h1, h2');
    if (h1) {
      heading = cleanInline((h1 as HTMLElement).innerText || h1.textContent || '').slice(0, 80);
    }
    const rawSnippet = cleanInline(
      ((container as HTMLElement).innerText || container.textContent || '').slice(0, 220)
    );
    if (!heading) {
      heading = rawSnippet.slice(0, 80);
    } else {
      subHeading = rawSnippet.replace(heading, '').trim().slice(0, 100);
    }
  } catch {
    // ignore
  }
  return { heading, subHeading };
}

export function readPageSnapshot(doc: Document, win: Window): PageFingerprintInput {
  const docs = collectAccessibleDocs(doc, 3);
  const { element } = selectPrimaryContainer(docs);
  const { heading, subHeading } = readHeadingFromContainer(element);
  return {
    url: win.location?.href || '',
    title: doc.title || '',
    headingText: heading,
    subHeadingText: subHeading,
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
  onProfileChanged: (event: PageProfileChangedEvent) => void,
  getCanvasSample?: () => string
): SpaMonitorController {
  const monitor = createSpaMonitor({
    getSnapshot: () => {
      const snap = readPageSnapshot(doc, win);
      const canvasSig = getCanvasSample?.() || '';
      return canvasSig ? { ...snap, mockProfile: canvasSig } : snap;
    },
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
  const observedBodies = new WeakSet<Node>();

  const observeBody = (targetBody: HTMLElement | null | undefined) => {
    if (!targetBody || observedBodies.has(targetBody) || typeof MutationObserver === 'undefined') return;
    observedBodies.add(targetBody);
    const obs = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'childList' && (m.addedNodes.length > 0 || m.removedNodes.length > 0)) {
          monitor.schedule('dom_mutation');
          return;
        }
      }
    });
    obs.observe(targetBody, {
      childList: true,
      subtree: true,
    });
    observers.push(obs);
  };

  if (typeof MutationObserver !== 'undefined') {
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

    observeBody(doc.body);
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
