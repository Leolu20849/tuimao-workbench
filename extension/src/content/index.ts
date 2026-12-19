/**
 * Passive-only Content Script for 腿毛工作台 Chrome MV3 Companion.
 * Strictly anti-scraping compliant: only reads currently visible DOM/selection
 * when explicitly requested by the Side Panel via Background Service Worker.
 */
import type { ExtractPageMessage } from '../shared/types.ts';
import { extractCandidateFromPage } from './extractor.ts';

declare global {
  interface Window {
    __TUIMAO_CONTENT_LOADED__?: boolean;
  }
}

if (!window.__TUIMAO_CONTENT_LOADED__) {
  window.__TUIMAO_CONTENT_LOADED__ = true;

  chrome.runtime.onMessage.addListener(
    (message: ExtractPageMessage, _sender, sendResponse) => {
      if (message?.type !== 'EXTRACT_PAGE') {
        return false;
      }

      try {
        const candidate = extractCandidateFromPage(document, window);
        sendResponse({ ok: true, data: candidate });
      } catch (err) {
        const msg = err instanceof Error ? err.message : '页面内容解析失败';
        sendResponse({ ok: false, error: msg });
      }
      return false;
    }
  );
}
