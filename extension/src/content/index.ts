/**
 * Passive-only Content Script for 腿毛工作台 Chrome MV3 Companion.
 * Strictly anti-scraping compliant: only reads currently visible DOM/selection
 * when explicitly requested by the Side Panel or when the user navigates to
 * a different candidate profile inside an SPA.
 */
import type { ExtractPageMessage, PageProfileChangedEvent } from '../shared/types.ts';
import { extractCandidateFromPage } from './extractor.ts';
import { attachSpaMonitor, readPageSnapshot } from './spaMonitor.ts';

declare global {
  interface Window {
    __TUIMAO_CONTENT_LOADED__?: boolean;
  }
}

if (!window.__TUIMAO_CONTENT_LOADED__) {
  window.__TUIMAO_CONTENT_LOADED__ = true;

  const spaMonitor = attachSpaMonitor(document, window, (event: PageProfileChangedEvent) => {
    try {
      chrome.runtime.sendMessage(event).catch(() => {
        // Background or Side Panel not listening — ignore safely
      });
    } catch {
      // Extension context may have been invalidated after reload
    }
  });

  chrome.runtime.onMessage.addListener(
    (message: ExtractPageMessage, _sender, sendResponse) => {
      if (message?.type !== 'EXTRACT_PAGE') {
        return false;
      }

      const fingerprint = spaMonitor.syncBaseline(readPageSnapshot(document, window));
      extractCandidateFromPage(document, window, fingerprint)
        .then((candidate) => {
          sendResponse({ ok: true, data: candidate });
        })
        .catch((err) => {
          const msg = err instanceof Error ? err.message : '页面内容解析失败';
          sendResponse({ ok: false, error: msg });
        });
      return true;
    }
  );
}
