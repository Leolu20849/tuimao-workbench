/**
 * Full-resume capture engine (100% site-agnostic, zero MAIN-world hooks, zero background crawling).
 *
 * Strategy 1 (preferred, ZERO scroll, < 300ms):
 *   Reads visible resume <canvas> pixels directly via offscreen white-backed canvas copy
 *   and slices tall resumes into crisp overlapping JPEG bands for Apple Vision OCR.
 *   Automatically bails out if any canvas is tainted (SecurityError), blank/lazy-rendered,
 *   or shorter than its wrapping scrollable container.
 *
 * Strategy 2 (automatic fallback, ONLY on explicit user click):
 *   Steps through the active resume's internal scrollable container from top (0) to bottom
 *   with 18% overlap so bottom sections (e.g., 教育经历) are never missed, then always restores
 *   the exact original scrollTop and scrollBehavior.
 */
import {
  collectAccessibleDocs,
  findLargestVisibleCanvas,
  getRect,
  getRectInTopViewport,
  getResumeCaptureRect,
  isElementHidden,
  selectPrimaryContainer,
  type NormalizedCropRect,
} from './domDistiller.ts';

export const MAX_RESUME_SLICES = 8;
export const DEFAULT_MAX_SLICE_WIDTH = 1600;
export const DEFAULT_MAX_SLICE_HEIGHT = 1600;
export const DEFAULT_SLICE_OVERLAP = 140;

export interface SliceBand {
  sy: number;
  sh: number;
}

export interface ScrollableTarget {
  el: HTMLElement;
  doc: Document;
  win: Window;
  origScrollTop: number;
  origScrollBehavior: string;
  scrollHeight: number;
  clientHeight: number;
}

export interface ScrollCaptureSession {
  target: ScrollableTarget;
  steps: number[];
  rect: NormalizedCropRect | null;
}

export interface DirectCanvasResult {
  slices: string[];
  totalWidth: number;
  totalHeight: number;
  canvasCount: number;
}

/**
 * Computes evenly spaced vertical slice bands with overlap so text lines near boundaries
 * are never severed across adjacent OCR images.
 */
export function planCanvasSlices(
  totalHeight: number,
  maxSliceHeight = DEFAULT_MAX_SLICE_HEIGHT,
  overlap = DEFAULT_SLICE_OVERLAP,
  maxSlices = MAX_RESUME_SLICES
): SliceBand[] {
  const h = Math.max(0, Math.round(totalHeight));
  if (h <= 0) return [];
  if (h <= maxSliceHeight) return [{ sy: 0, sh: h }];

  const safeOverlap = Math.max(40, Math.min(overlap, Math.floor(maxSliceHeight * 0.3)));
  const step = Math.max(200, maxSliceHeight - safeOverlap);
  const bands: SliceBand[] = [];
  let y = 0;

  while (y < h && bands.length < maxSlices) {
    const remaining = h - y;
    if (remaining <= maxSliceHeight) {
      bands.push({ sy: y, sh: remaining });
      break;
    }
    bands.push({ sy: y, sh: maxSliceHeight });
    y += step;
  }

  // Guarantee the very bottom of the resume (where 教育经历 typically lives) is always included
  if (bands.length > 0) {
    const last = bands[bands.length - 1];
    if (last.sy + last.sh < h) {
      const bottomY = Math.max(0, h - maxSliceHeight);
      if (bands.length >= maxSlices) {
        bands[bands.length - 1] = { sy: bottomY, sh: h - bottomY };
      } else {
        bands.push({ sy: bottomY, sh: h - bottomY });
      }
    }
  }

  return bands;
}

/**
 * Computes scrollTop positions from 0 down to maxScrollTop with overlap so every line of a
 * scrollable resume container (including bottom sections like 教育经历) is captured.
 */
export function computeScrollSteps(
  scrollHeight: number,
  clientHeight: number,
  maxSteps = MAX_RESUME_SLICES,
  overlapRatio = 0.18
): number[] {
  const sh = Math.max(0, Math.round(scrollHeight));
  const ch = Math.max(0, Math.round(clientHeight));
  if (ch <= 0 || sh <= ch + 40) return [0];

  const maxTop = sh - ch;
  const step = Math.max(160, Math.round(ch * (1 - overlapRatio)));
  const steps: number[] = [];

  for (let top = 0; top < maxTop && steps.length < maxSteps - 1; top += step) {
    steps.push(top);
  }
  if (steps[steps.length - 1] !== maxTop) {
    steps.push(maxTop);
  }
  return steps;
}

/**
 * Collects all visible large <canvas> nodes inside the active primary container (plus any
 * accessible same-origin iframe), sorted top-to-bottom in viewport coordinates.
 */
export function findVisibleLargeCanvases(doc: Document, win: Window): HTMLCanvasElement[] {
  const docs = collectAccessibleDocs(doc, 4);
  const { element } = selectPrimaryContainer(docs);
  const roots: Element[] = [element];

  // Include same-origin iframe bodies if primary container didn't already contain the canvas
  if (!findLargestVisibleCanvas(element) && docs.length > 1) {
    for (let i = 1; i < docs.length; i++) {
      if (docs[i].body) roots.push(docs[i].body);
    }
  }

  const found: Array<{ el: HTMLCanvasElement; top: number; left: number; area: number }> = [];
  const seen = new Set<Element>();

  const visit = (node: Element, depth: number) => {
    if (depth > 20 || seen.has(node)) return;
    seen.add(node);
    if (isElementHidden(node)) return;

    if (node.tagName === 'CANVAS') {
      const c = node as HTMLCanvasElement;
      const r = getRect(c);
      const cssW = Math.max(r.width, 0);
      const cssH = Math.max(r.height, 0);
      const pxW = c.width || 0;
      const pxH = c.height || 0;
      if (cssW >= 300 && cssH >= 120 && pxW >= 200 && pxH >= 80) {
        const vr = getRectInTopViewport(c, win);
        found.push({ el: c, top: vr.top, left: vr.left, area: cssW * cssH });
      }
      return;
    }

    if (node.tagName === 'IFRAME') {
      try {
        const fd = (node as HTMLIFrameElement).contentDocument;
        if (fd?.body) visit(fd.body, depth + 1);
      } catch {
        // cross-origin iframe
      }
      return;
    }

    const shadow = (node as HTMLElement).shadowRoot;
    if (shadow) {
      for (const ch of Array.from(shadow.children)) visit(ch, depth + 1);
    }
    for (const ch of Array.from(node.children)) visit(ch, depth + 1);
  };

  for (const r of roots) {
    try {
      visit(r, 0);
    } catch {
      // ignore traversal error
    }
  }

  if (found.length === 0) return [];

  // Keep only canvases aligned roughly with the primary resume column (ignore tiny side charts/avatars)
  found.sort((a, b) => b.area - a.area);
  const maxLeft = found[0].left;
  const maxWidthRef = Math.max(300, getRect(found[0].el).width);
  const aligned = found.filter((item) => {
    const w = getRect(item.el).width;
    return w >= maxWidthRef * 0.72 && Math.abs(item.left - maxLeft) <= maxWidthRef * 0.35;
  });

  aligned.sort((a, b) => a.top - b.top);
  return aligned.map((item) => item.el);
}

function isScrollableElement(el: HTMLElement, win: Window): boolean {
  try {
    const sh = el.scrollHeight || 0;
    const ch = el.clientHeight || 0;
    if (ch < 180 || sh <= ch + 60) return false;
    const style = win.getComputedStyle(el);
    const oy = (style?.overflowY || '').toLowerCase();
    return oy === 'auto' || oy === 'scroll' || oy === 'overlay';
  } catch {
    return false;
  }
}

/**
 * Finds the true scrollable container for the active resume (walking upward from the largest
 * visible canvas or modal content, crossing same-origin iframe boundaries if necessary).
 */
export function findScrollableResumeContainer(doc: Document, win: Window): ScrollableTarget | null {
  const docs = collectAccessibleDocs(doc, 4);
  const { element, kind } = selectPrimaryContainer(docs);
  const startNode: Element = findLargestVisibleCanvas(element) || element;

  const inspectChain = (node: Element | null): ScrollableTarget | null => {
    let cur: Element | null = node;
    let guard = 0;
    while (cur && guard++ < 40) {
      const ownerDoc = cur.ownerDocument || doc;
      const ownerWin = ownerDoc.defaultView || win;
      const htmlEl = cur as HTMLElement;
      if (htmlEl !== ownerDoc.documentElement && isScrollableElement(htmlEl, ownerWin)) {
        return {
          el: htmlEl,
          doc: ownerDoc,
          win: ownerWin,
          origScrollTop: htmlEl.scrollTop || 0,
          origScrollBehavior: htmlEl.style?.scrollBehavior || '',
          scrollHeight: htmlEl.scrollHeight || 0,
          clientHeight: htmlEl.clientHeight || 0,
        };
      }
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else {
        // Cross same-origin iframe boundary if possible
        try {
          const frameEl: Element | null = ownerWin !== win ? ownerWin.frameElement : null;
          if (!frameEl) break;
          // Also check if the iframe's own scrollingElement scrolls
          const frameScroller = (ownerDoc.scrollingElement || ownerDoc.documentElement) as HTMLElement | null;
          if (frameScroller && (frameScroller.scrollHeight || 0) > (ownerWin.innerHeight || frameScroller.clientHeight || 0) + 60) {
            return {
              el: frameScroller,
              doc: ownerDoc,
              win: ownerWin,
              origScrollTop: frameScroller.scrollTop || 0,
              origScrollBehavior: frameScroller.style?.scrollBehavior || '',
              scrollHeight: frameScroller.scrollHeight || 0,
              clientHeight: ownerWin.innerHeight || frameScroller.clientHeight || 0,
            };
          }
          cur = frameEl;
        } catch {
          break;
        }
      }
    }
    return null;
  };

  const inner = inspectChain(startNode);
  if (inner) return inner;

  // Fallback: top document scrolling element (only if not stuck behind a fixed modal)
  if (kind !== 'dialog') {
    const se = (doc.scrollingElement || doc.documentElement) as HTMLElement | null;
    if (se && (se.scrollHeight || 0) > (win.innerHeight || se.clientHeight || 0) + 80) {
      return {
        el: se,
        doc,
        win,
        origScrollTop: se.scrollTop || 0,
        origScrollBehavior: se.style?.scrollBehavior || '',
        scrollHeight: se.scrollHeight || 0,
        clientHeight: win.innerHeight || se.clientHeight || 0,
      };
    }
  }

  // Fallback: largest scrollable descendant inside dialog/modal (handles sibling scroll wrapper)
  if (kind === 'dialog' || kind === 'iframe') {
    let best: ScrollableTarget | null = null;
    let bestScore = 0;
    const ownerDoc = element.ownerDocument || doc;
    const ownerWin = ownerDoc.defaultView || win;
    const walk = (node: Element, depth: number) => {
      if (depth > 14 || isElementHidden(node)) return;
      const htmlEl = node as HTMLElement;
      if (isScrollableElement(htmlEl, ownerWin)) {
        const r = getRect(htmlEl);
        if (r.width >= 300 && r.height >= 200) {
          const score = r.width * (htmlEl.scrollHeight - htmlEl.clientHeight);
          if (score > bestScore) {
            bestScore = score;
            best = {
              el: htmlEl,
              doc: ownerDoc,
              win: ownerWin,
              origScrollTop: htmlEl.scrollTop || 0,
              origScrollBehavior: htmlEl.style?.scrollBehavior || '',
              scrollHeight: htmlEl.scrollHeight || 0,
              clientHeight: htmlEl.clientHeight || 0,
            };
          }
        }
      }
      for (const ch of Array.from(node.children)) walk(ch, depth + 1);
    };
    walk(element, 0);
    if (best) return best;
  }

  return null;
}

/**
 * Checks whether a canvas appears mostly blank/solid single color (e.g., an off-screen lazy tile
 * that hasn't been painted yet). Throws SecurityError if tainted.
 */
function isCanvasMostlyBlank(canvas: HTMLCanvasElement, doc: Document): boolean {
  const probeW = 48;
  const probeH = 48;
  const probe = doc.createElement('canvas');
  probe.width = probeW;
  probe.height = probeH;
  const pctx = probe.getContext('2d');
  if (!pctx) return false;
  pctx.fillStyle = '#FFFFFF';
  pctx.fillRect(0, 0, probeW, probeH);
  pctx.drawImage(canvas, 0, 0, probeW, probeH);
  const data = pctx.getImageData(0, 0, probeW, probeH).data;
  let nonWhite = 0;
  const totalPixels = probeW * probeH;
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r < 238 || g < 238 || b < 238) {
      nonWhite++;
    }
  }
  return nonWhite < totalPixels * 0.004;
}

/**
 * Strategy 1: Zero-scroll direct <canvas> pixel extraction with smart vertical slicing.
 * Returns null if no suitable canvas exists, canvas is tainted (SecurityError), any tile is
 * lazy/blank, or total canvas height doesn't cover its wrapping scrollable container.
 */
export function tryDirectCanvasExtraction(doc: Document, win: Window): DirectCanvasResult | null {
  const canvases = findVisibleLargeCanvases(doc, win);
  if (canvases.length === 0) return null;

  const totalCssH = canvases.reduce((sum, c) => sum + getRect(c).height, 0);
  const scrollTarget = findScrollableResumeContainer(doc, win);

  // If a wrapping container scrolls significantly taller than the rendered canvas(es),
  // the site is likely doing virtual/lazy rendering — let Strategy 2 scroll & capture everything!
  if (scrollTarget && totalCssH < scrollTarget.scrollHeight * 0.8) {
    return null;
  }

  // Test every canvas for tainting or blank lazy tiles before building slices
  const metrics: Array<{ canvas: HTMLCanvasElement; w: number; h: number; scaledW: number; scaledH: number; yOffset: number }> = [];
  let maxScaledW = 0;
  let combinedH = 0;

  try {
    for (const c of canvases) {
      if (isCanvasMostlyBlank(c, doc)) {
        return null;
      }
      const w = c.width || 0;
      const h = c.height || 0;
      const scale = w > DEFAULT_MAX_SLICE_WIDTH ? DEFAULT_MAX_SLICE_WIDTH / w : 1;
      const scaledW = Math.max(1, Math.round(w * scale));
      const scaledH = Math.max(1, Math.round(h * scale));
      metrics.push({ canvas: c, w, h, scaledW, scaledH, yOffset: combinedH });
      if (scaledW > maxScaledW) maxScaledW = scaledW;
      combinedH += scaledH;
    }
  } catch {
    // Tainted canvas (SecurityError) — cleanly fall back to Strategy 2
    return null;
  }

  if (maxScaledW < 240 || combinedH < 200) return null;

  const bands = planCanvasSlices(combinedH, DEFAULT_MAX_SLICE_HEIGHT, DEFAULT_SLICE_OVERLAP, MAX_RESUME_SLICES);
  const slices: string[] = [];

  try {
    for (const band of bands) {
      const sliceCanvas = doc.createElement('canvas');
      sliceCanvas.width = maxScaledW;
      sliceCanvas.height = band.sh;
      const ctx = sliceCanvas.getContext('2d');
      if (!ctx) return null;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);

      const bandTop = band.sy;
      const bandBottom = band.sy + band.sh;

      for (const m of metrics) {
        const mTop = m.yOffset;
        const mBottom = m.yOffset + m.scaledH;
        const overlapTop = Math.max(bandTop, mTop);
        const overlapBottom = Math.min(bandBottom, mBottom);
        if (overlapBottom <= overlapTop) continue;

        const srcY = ((overlapTop - mTop) / m.scaledH) * m.h;
        const srcH = ((overlapBottom - overlapTop) / m.scaledH) * m.h;
        const dstY = overlapTop - bandTop;
        const dstH = overlapBottom - overlapTop;
        const dstX = Math.round((maxScaledW - m.scaledW) / 2);

        ctx.drawImage(m.canvas, 0, srcY, m.w, srcH, dstX, dstY, m.scaledW, dstH);
      }

      const dataUrl = sliceCanvas.toDataURL('image/jpeg', 0.90);
      if (dataUrl && dataUrl.startsWith('data:image/')) {
        slices.push(dataUrl);
      }
    }
  } catch {
    return null;
  }

  if (slices.length === 0) return null;

  // Extra completeness safeguard: if total extracted pixels are barely 1 screen while a scrollable
  // container has more content, still let Strategy 2 step through it.
  if (
    slices.length === 1 &&
    scrollTarget &&
    scrollTarget.scrollHeight > scrollTarget.clientHeight + 120
  ) {
    return null;
  }

  return {
    slices,
    totalWidth: maxScaledW,
    totalHeight: combinedH,
    canvasCount: canvases.length,
  };
}

/**
 * Reads a tiny top-header strip from the first visible large <canvas> resume (0 scroll, <15ms,
 * read-only). Used for instant local Apple Vision OCR duplicate detection on Canvas resumes
 * (e.g., BOSS 直聘) where the DOM carries zero candidate identity clues.
 * Returns null silently if canvas is tainted (SecurityError) or blank.
 */
export function tryDirectCanvasHeaderStrip(doc: Document, win: Window): string | null {
  const canvases = findVisibleLargeCanvases(doc, win);
  if (canvases.length === 0) return null;
  const c = canvases[0];
  const srcW = c.width || 0;
  const srcH = c.height || 0;
  if (srcW < 240 || srcH < 120) return null;

  try {
    if (isCanvasMostlyBlank(c, doc)) return null;
    // Capture top ~42% of the first canvas (usually contains name, age/degree/years, AND 1st company)
    const cssH = Math.max(1, getRect(c).height);
    const desiredRatio = cssH > 0 ? Math.min(0.45, Math.max(0.28, 520 / cssH)) : 0.4;
    const cropSrcH = Math.min(srcH, Math.max(160, Math.round(srcH * desiredRatio)));
    const scale = srcW > 1100 ? 1100 / srcW : 1;
    const dstW = Math.max(1, Math.round(srcW * scale));
    const dstH = Math.max(1, Math.min(780, Math.round(cropSrcH * scale)));

    const tmp = doc.createElement('canvas');
    tmp.width = dstW;
    tmp.height = dstH;
    const ctx = tmp.getContext('2d');
    if (!ctx) return null;
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, dstW, dstH);
    ctx.drawImage(c, 0, 0, srcW, cropSrcH, 0, 0, dstW, dstH);
    const dataUrl = tmp.toDataURL('image/jpeg', 0.85);
    return dataUrl && dataUrl.startsWith('data:image/') ? dataUrl : null;
  } catch {
    return null;
  }
}

/**
 * Computes a tiny fast checksum over a 12x12 downsampled top band of the active large <canvas>.
 * Lets spaMonitor detect candidate switches on BOSS chat even when DOM text stays identical.
 */
export function getCanvasHeaderChecksum(doc: Document, win: Window): string {
  const canvases = findVisibleLargeCanvases(doc, win);
  if (canvases.length === 0) return '';
  const c = canvases[0];
  if ((c.width || 0) < 240 || (c.height || 0) < 120) return '';
  try {
    const tmp = doc.createElement('canvas');
    tmp.width = 12;
    tmp.height = 12;
    const ctx = tmp.getContext('2d');
    if (!ctx) return '';
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 12, 12);
    const cropH = Math.min(c.height, Math.round(c.height * 0.35));
    ctx.drawImage(c, 0, 0, c.width, cropH, 0, 0, 12, 12);
    const d = ctx.getImageData(0, 0, 12, 12).data;
    let h = 2166136261;
    for (let i = 0; i < d.length; i += 4) {
      h = Math.imul(h ^ (d[i] >> 3), 16777619);
      h = Math.imul(h ^ (d[i + 1] >> 3), 16777619);
      h = Math.imul(h ^ (d[i + 2] >> 3), 16777619);
    }
    return (h >>> 0).toString(36);
  } catch {
    return '';
  }
}

function setElementScrollTopInstant(target: ScrollableTarget, top: number): void {
  try {
    target.el.style.scrollBehavior = 'auto';
  } catch {
    // ignore read-only style
  }
  try {
    target.el.scrollTo({ top, behavior: 'instant' as ScrollBehavior });
  } catch {
    target.el.scrollTop = top;
  }
}

export function beginScrollCaptureSession(doc: Document, win: Window): ScrollCaptureSession | null {
  const target = findScrollableResumeContainer(doc, win);
  if (!target) return null;
  const steps = computeScrollSteps(target.scrollHeight, target.clientHeight, MAX_RESUME_SLICES, 0.18);
  if (steps.length <= 1) return null;
  const rect = getResumeCaptureRect(doc, win);
  return { target, steps, rect };
}

export function scrollSessionTo(session: ScrollCaptureSession, targetTop: number): {
  actualTop: number;
  rect: NormalizedCropRect | null;
} {
  setElementScrollTopInstant(session.target, targetTop);
  const doc = session.target.doc.defaultView?.top?.document || document;
  const win = doc.defaultView || window;
  const rect = session.rect || getResumeCaptureRect(doc, win);
  return {
    actualTop: session.target.el.scrollTop || 0,
    rect,
  };
}

export function restoreScrollCaptureSession(session: ScrollCaptureSession | null): void {
  if (!session) return;
  setElementScrollTopInstant(session.target, session.target.origScrollTop);
  try {
    session.target.el.style.scrollBehavior = session.target.origScrollBehavior;
  } catch {
    // ignore
  }
}
