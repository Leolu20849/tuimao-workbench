/**
 * MAIN-world document_start hook for BOSS直聘 wasm canvas resume.
 *
 * BOSS renders candidate resume details into <canvas> via WebAssembly (c-resume iframe),
 * so the resume body never exists as text DOM. The drawn text still reaches
 * CanvasRenderingContext2D.fillText/strokeText, so we record tokens with coordinates/fonts
 * and expose them on a hidden JSON script node in the frame document for the content script.
 */
(() => {
  const w = window as typeof window & {
    __TUIMAO_CANVAS_HOOKED__?: boolean;
    __tuimaoGetCanvasCapture?: () => unknown;
  };
  if (w.__TUIMAO_CANVAS_HOOKED__) return;
  w.__TUIMAO_CANVAS_HOOKED__ = true;

  const MAX_TOKENS = 20000;
  const FLUSH_NODE_ID = '__tuimao_canvas_capture__';
  const RESUME_API_RE =
    /\/wapi\/(?:zpjob\/view\/geek\/info|zpitem\/web\/boss\/search\/geek\/info|zpboss\/h5\/resume\/share\/h5\/detail)/;

  type CanvasToken = { t: string; x: number; y: number; f: string; a: string; cw: number; ch: number };
  const tokenMap = new Map<string, CanvasToken>();
  const state = {
    url: location.href,
    tokens: [] as CanvasToken[],
    api: null as { url: string; len: number; text: string } | null,
    canvas: { w: 0, h: 0 },
    updatedAt: 0,
  };

  let flushTimer: number | null = null;

  function flush() {
    flushTimer = null;
    try {
      const root = document.documentElement;
      if (!root) return;
      let node = document.getElementById(FLUSH_NODE_ID);
      if (!node) {
        node = document.createElement('script');
        node.id = FLUSH_NODE_ID;
        node.setAttribute('type', 'application/json');
        (node as HTMLElement).style.display = 'none';
        root.appendChild(node);
      }
      state.updatedAt = Date.now();
      node.textContent = JSON.stringify(state);
    } catch {
      // best effort only — never break the page renderer
    }
  }

  function scheduleFlush() {
    if (flushTimer !== null) return;
    flushTimer = window.setTimeout(flush, 100);
  }

  function recordText(text: unknown, x: number, y: number, ctx: CanvasRenderingContext2D) {
    try {
      const value = String(text ?? '');
      if (!value) return;
      const canvas = ctx.canvas;
      if (canvas) {
        state.canvas = { w: (canvas as HTMLCanvasElement).width || 0, h: (canvas as HTMLCanvasElement).height || 0 };
      }
      const rx = Math.round(x * 10) / 10;
      const ry = Math.round(y * 10) / 10;
      const font = ctx.font || '';
      const key = value + '|' + Math.round(rx * 2) + '|' + Math.round(ry * 2) + '|' + font + '|' + state.canvas.w + 'x' + state.canvas.h;
      if (tokenMap.has(key)) return;
      if (tokenMap.size >= MAX_TOKENS) return;
      const token: CanvasToken = {
        t: value,
        x: rx,
        y: ry,
        f: font,
        a: ctx.textAlign || 'start',
        cw: state.canvas.w,
        ch: state.canvas.h,
      };
      tokenMap.set(key, token);
      state.tokens.push(token);
      scheduleFlush();
    } catch {
      // ignore
    }
  }

  const proto = CanvasRenderingContext2D.prototype;

  const origFillText = proto.fillText;
  proto.fillText = function (
    this: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth?: number
  ) {
    recordText(text, x, y, this);
    if (maxWidth === undefined) return origFillText.call(this, text, x, y);
    return origFillText.call(this, text, x, y, maxWidth);
  } as typeof proto.fillText;

  const origStrokeText = proto.strokeText;
  proto.strokeText = function (
    this: CanvasRenderingContext2D,
    text: string,
    x: number,
    y: number,
    maxWidth?: number
  ) {
    recordText(text, x, y, this);
    if (maxWidth === undefined) return origStrokeText.call(this, text, x, y);
    return origStrokeText.call(this, text, x, y, maxWidth);
  } as typeof proto.strokeText;

  try {
    const origOpen = XMLHttpRequest.prototype.open;
    const origSend = XMLHttpRequest.prototype.send;
    XMLHttpRequest.prototype.open = function (
      this: XMLHttpRequest,
      method: string,
      url: string | URL,
      ...rest: unknown[]
    ) {
      try {
        (this as XMLHttpRequest & { __tuimaoUrl?: string }).__tuimaoUrl = String(url);
      } catch {
        // ignore
      }
      return (origOpen as (...args: unknown[]) => unknown).call(this, method, url, ...rest);
    } as typeof XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: unknown[]) {
      try {
        const url = (this as XMLHttpRequest & { __tuimaoUrl?: string }).__tuimaoUrl || '';
        if (RESUME_API_RE.test(url)) {
          this.addEventListener('load', () => {
            try {
              const text = typeof this.responseText === 'string' ? this.responseText : '';
              state.api = { url: url.slice(0, 300), len: text.length, text: text.slice(0, 200000) };
              scheduleFlush();
            } catch {
              // ignore
            }
          });
        }
      } catch {
        // ignore
      }
      return (origSend as (...args: unknown[]) => unknown).apply(this, args);
    } as typeof XMLHttpRequest.prototype.send;
  } catch {
    // ignore
  }

  try {
    const origFetch = window.fetch;
    window.fetch = function (this: Window, input: RequestInfo | URL, init?: RequestInit) {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url || '';
      const promise = origFetch.call(this, input as RequestInfo, init);
      if (RESUME_API_RE.test(url)) {
        promise
          .then((resp) => {
            resp
              .clone()
              .text()
              .then((text) => {
                state.api = { url: url.slice(0, 300), len: text.length, text: text.slice(0, 200000) };
                scheduleFlush();
              })
              .catch(() => {});
          })
          .catch(() => {});
      }
      return promise;
    } as typeof window.fetch;
  } catch {
    // ignore
  }

  w.__tuimaoGetCanvasCapture = () => state;
  scheduleFlush();
})();
