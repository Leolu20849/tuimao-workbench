/**
 * Passive-only Content Script for 腿毛工作台 Chrome MV3 Companion.
 * - On local workbench (127.0.0.1:3888 / localhost:3888, excluding mock-linkedin):
 *   runs ONLY the zero-copy token auto-pairing handshake (never shows capsule).
 * - On recruiting / scholar / mock-linkedin pages:
 *   mounts the Shadow DOM floating capsule with instant 0-token dedup/match & 1-click capture.
 */
import type {
  ExtractPageMessage,
  OneClickCaptureResponse,
  PageProfileChangedEvent,
} from '../shared/types.ts';
import { getResumeCaptureRect } from './domDistiller.ts';
import {
  beginScrollCaptureSession,
  getCanvasHeaderChecksum,
  restoreScrollCaptureSession,
  scrollSessionTo,
  tryDirectCanvasExtraction,
  tryDirectCanvasHeaderStrip,
  type ScrollCaptureSession,
} from './fullCapture.ts';
import { extractCandidateFromPage } from './extractor.ts';
import { FloatingCapsuleController } from './floatingCapsule.ts';
import { attachSpaMonitor, readPageSnapshot } from './spaMonitor.ts';

declare global {
  interface Window {
    __TUIMAO_CONTENT_LOADED__?: boolean;
  }
}

function isLocalWorkbenchApp(loc: Location): boolean {
  const host = loc.hostname.toLowerCase();
  const isLocal = host === '127.0.0.1' || host === 'localhost';
  const isPort = loc.port === '3888' || loc.port === '5173';
  const isMock = loc.pathname.toLowerCase().includes('mock-linkedin');
  return isLocal && isPort && !isMock;
}

if (!window.__TUIMAO_CONTENT_LOADED__) {
  window.__TUIMAO_CONTENT_LOADED__ = true;

  if (isLocalWorkbenchApp(window.location)) {
    // 1. Silent auto-pair when the user opens the local workbench and extension has no token yet
    try {
      chrome.runtime.sendMessage({ type: 'GET_CONFIG' }, (cfgRes) => {
        if (chrome.runtime.lastError) return;
        const hasToken = Boolean(cfgRes?.ok && cfgRes?.data?.token);
        if (hasToken) return;
        fetch('/api/settings/extension-token', {
          headers: { 'X-Workbench-Client': 'local-ui' },
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((data) => {
            if (data?.token && typeof data.token === 'string') {
              chrome.runtime.sendMessage({
                type: 'PAIR_FROM_WORKBENCH',
                apiBase: data.apiBase || window.location.origin,
                token: data.token,
                force: false,
              });
            }
          })
          .catch(() => {
            // ignore silently
          });
      });
    } catch {
      // ignore
    }

    // 2. Explicit 1-click re-pair message from SettingsPage ("一键连接当前浏览器插件")
    window.addEventListener('message', (event) => {
      if (event.source !== window) return;
      if (event.origin !== window.location.origin) return;
      const d = event.data as { type?: string; apiBase?: string; token?: string } | null;
      if (!d || d.type !== 'TUIMAO_PAIR_EXTENSION' || !d.token) return;
      try {
        chrome.runtime.sendMessage(
          {
            type: 'PAIR_FROM_WORKBENCH',
            apiBase: d.apiBase || window.location.origin,
            token: d.token,
            force: true,
          },
          (resp) => {
            window.postMessage(
              {
                type: 'TUIMAO_PAIR_EXTENSION_ACK',
                ok: Boolean(resp?.ok),
                error: resp?.ok ? '' : resp?.error || '配对失败',
              },
              window.location.origin
            );
          }
        );
      } catch {
        // ignore
      }
    });
  } else {
    const capsule = new FloatingCapsuleController(document, window);
    let activeScrollSession: ScrollCaptureSession | null = null;

    const spaMonitor = attachSpaMonitor(
      document,
      window,
      (event: PageProfileChangedEvent) => {
        try {
          chrome.runtime.sendMessage(event).catch(() => {
            // Background or Side Panel not listening — ignore safely
          });
        } catch {
          // Extension context may have been invalidated after reload
        }
        // Automatically update floating capsule on SPA candidate switches (0-token radar)
        void capsule.scanAndShow({ fingerprint: event.fingerprint });
      },
      () => getCanvasHeaderChecksum(document, window)
    );

    // Initial lightweight check after page settles
    setTimeout(() => {
      void capsule.scanAndShow();
    }, 900);

    chrome.runtime.onMessage.addListener(
      (
        message:
          | ExtractPageMessage
          | { type: 'CAPTURE_COMPLETED'; result: OneClickCaptureResponse }
          | { type: 'GET_CANVAS_HEADER_STRIP' }
          | { type: 'PREPARE_SCREENSHOT_CAPTURE'; allowFullCapture?: boolean }
          | { type: 'SCROLL_CAPTURE_STEP'; targetTop: number }
          | { type: 'RESTORE_AFTER_SCREENSHOT' },
        _sender,
        sendResponse
      ) => {
        if (message?.type === 'GET_CANVAS_HEADER_STRIP') {
          const headerImageDataUrl = tryDirectCanvasHeaderStrip(document, window);
          sendResponse({ ok: true, headerImageDataUrl });
          return false;
        }

        if (message?.type === 'PREPARE_SCREENSHOT_CAPTURE') {
          capsule.setTemporarilyHidden(true);
          const allowFull = message.allowFullCapture !== false;
          const rect = getResumeCaptureRect(document, window);

          // Strategy 1 (preferred, ZERO scroll): try reading full <canvas> pixels directly
          if (allowFull) {
            const direct = tryDirectCanvasExtraction(document, window);
            if (direct && direct.slices.length > 0) {
              capsule.setTemporarilyHidden(false);
              sendResponse({
                ok: true,
                mode: 'canvas_direct',
                slices: direct.slices,
                rect,
              });
              return false;
            }
          }

          // Strategy 2 (fallback on explicit user click): prepare scrollable step session
          restoreScrollCaptureSession(activeScrollSession);
          activeScrollSession = allowFull ? beginScrollCaptureSession(document, window) : null;
          if (activeScrollSession) {
            // Scroll cleanly to top (step 0) so we capture from header down to bottom 教育经历
            const { rect: stepRect } = scrollSessionTo(activeScrollSession, activeScrollSession.steps[0]);
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                setTimeout(() => {
                  sendResponse({
                    ok: true,
                    mode: 'scroll_capture',
                    rect: stepRect || rect,
                    steps: activeScrollSession?.steps || [0],
                  });
                }, 140);
              });
            });
            return true;
          }

          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              sendResponse({ ok: true, mode: 'single_viewport', rect });
            });
          });
          return true;
        }

        if (message?.type === 'SCROLL_CAPTURE_STEP') {
          if (!activeScrollSession) {
            sendResponse({ ok: false, error: '滚动会话不存在' });
            return false;
          }
          const { actualTop, rect } = scrollSessionTo(activeScrollSession, message.targetTop);
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              setTimeout(() => {
                sendResponse({ ok: true, actualTop, rect });
              }, 160);
            });
          });
          return true;
        }

        if (message?.type === 'RESTORE_AFTER_SCREENSHOT') {
          if (activeScrollSession) {
            restoreScrollCaptureSession(activeScrollSession);
            activeScrollSession = null;
          }
          capsule.setTemporarilyHidden(false);
          sendResponse({ ok: true });
          return false;
        }

        if (message?.type === 'CAPTURE_COMPLETED' && message.result) {
          capsule.applyExternalCaptureResult(message.result);
          return false;
        }

        if (message?.type !== 'EXTRACT_PAGE') {
          return false;
        }

        const fingerprint = spaMonitor.syncBaseline({
          ...readPageSnapshot(document, window),
          mockProfile: getCanvasHeaderChecksum(document, window) || document.documentElement?.dataset?.mockProfile || '',
        });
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
}
