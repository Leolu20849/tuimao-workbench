export interface CanvasToken {
  t: string;
  x: number;
  y: number;
  f: string;
  cw: number;
  ch: number;
}

export interface CanvasCaptureState {
  url?: string;
  tokens: CanvasToken[];
  updatedAt?: number;
}

export interface CanvasLine {
  text: string;
  x: number;
  y: number;
  bold: boolean;
  fontSize: number;
}

const CAPTURE_NODE_ID = '__tuimao_canvas_capture__';

export function parseFontSize(font: string | undefined): number {
  const m = (font || '').match(/(\d+(?:\.\d+)?)px/i);
  return m ? Number(m[1]) : 14;
}

export function isBoldFont(font: string | undefined): boolean {
  const f = (font || '').trim().toLowerCase();
  if (/^(?:bold|bolder)\b/.test(f)) return true;
  const weight = f.match(/^([1-9]00)\b/);
  return Boolean(weight && Number(weight[1]) >= 600);
}

function isCjkChar(ch: string): boolean {
  return /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/.test(ch);
}

function estimateTokenAdvance(token: CanvasToken): number {
  const fs = parseFontSize(token.f);
  let width = 0;
  for (const ch of token.t) {
    if (isCjkChar(ch)) width += fs;
    else if (ch === ' ') width += fs * 0.3;
    else if (/[.,:;'!|\-\/()\[\]]/.test(ch)) width += fs * 0.32;
    else width += fs * 0.56;
  }
  return width || fs;
}

function tokenKey(token: CanvasToken): string {
  return (
    token.t +
    '|' +
    Math.round(token.x * 2) +
    '|' +
    Math.round(token.y * 2) +
    '|' +
    (token.f || '') +
    '|' +
    token.cw +
    'x' +
    token.ch
  );
}

export function dedupeCanvasTokens(tokens: CanvasToken[]): CanvasToken[] {
  const seen = new Set<string>();
  const out: CanvasToken[] = [];
  for (const token of tokens) {
    if (!token || typeof token.t !== 'string' || !token.t) continue;
    if (!Number.isFinite(token.x) || !Number.isFinite(token.y)) continue;
    const key = tokenKey(token);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(token);
  }
  return out;
}

function isUsableResumeToken(token: CanvasToken): boolean {
  return (
    !!token &&
    typeof token.t === 'string' &&
    token.t.length > 0 &&
    Number.isFinite(token.x) &&
    Number.isFinite(token.y) &&
    token.cw >= 300 &&
    token.ch >= 120
  );
}

/**
 * BOSS renders the resume on a large canvas and, as the user scrolls, may swap in
 * canvases of slightly different sizes (e.g. 1410x1830 then 1402x1830 plus a small
 * bottom slice). Keep tokens from every real resume canvas group so scrolled
 * sections (projects/education) are not dropped, while ignoring tiny helper canvases.
 */
export function selectResumeCanvasTokens(tokens: CanvasToken[]): CanvasToken[] {
  const usable = tokens.filter(isUsableResumeToken);
  if (usable.length === 0) return [];

  const groups = new Map<string, CanvasToken[]>();
  for (const token of usable) {
    const key = token.cw + 'x' + token.ch;
    const group = groups.get(key);
    if (group) group.push(token);
    else groups.set(key, [token]);
  }

  const keep = new Set<CanvasToken>();
  for (const group of groups.values()) {
    if (group.length < 5) continue;
    for (const token of group) keep.add(token);
  }
  if (keep.size === 0) return [];
  // Preserve original draw order so later renders can override earlier ones.
  return dedupeCanvasTokens(usable.filter((token) => keep.has(token)));
}

interface OrderedCanvasLine extends CanvasLine {
  order: number;
}

function buildCanvasGroupLines(
  tokens: CanvasToken[],
  indexByToken: Map<CanvasToken, number>
): OrderedCanvasLine[] {
  const sorted = [...tokens].sort((a, b) => a.y - b.y || a.x - b.x);
  const groups: Array<{ y: number; tokens: CanvasToken[] }> = [];
  for (const token of sorted) {
    let target: { y: number; tokens: CanvasToken[] } | null = null;
    let bestDiff = 4;
    for (const group of groups) {
      const diff = Math.abs(group.y - token.y);
      if (diff <= bestDiff) {
        bestDiff = diff;
        target = group;
      }
    }
    if (!target) {
      target = { y: token.y, tokens: [] };
      groups.push(target);
    }
    target.tokens.push(token);
  }

  const lines: OrderedCanvasLine[] = [];
  for (const group of groups) {
    const items = [...group.tokens].sort((a, b) => a.x - b.x);
    let text = '';
    let prev: CanvasToken | null = null;
    let boldChars = 0;
    let totalChars = 0;
    let maxFontSize = 0;
    let order = 0;

    for (const item of items) {
      const fs = parseFontSize(item.f);
      maxFontSize = Math.max(maxFontSize, fs);
      totalChars += item.t.length;
      if (isBoldFont(item.f)) boldChars += item.t.length;
      order = Math.max(order, indexByToken.get(item) ?? 0);

      if (prev) {
        const prevEnd = prev.x + estimateTokenAdvance(prev);
        const gap = item.x - prevEnd;
        const prevIsSpace = /\s$/.test(text) || /\s$/.test(prev.t);
        const curIsSpace = /^\s/.test(item.t);
        if (!prevIsSpace && !curIsSpace && gap > Math.min(parseFontSize(prev.f), fs) * 0.45) {
          text += ' ';
        }
      }
      text += item.t;
      prev = item;
    }

    text = text.replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const first = items[0];
    lines.push({
      text,
      x: first.x,
      y: group.y,
      bold: isBoldFont(first.f) || (totalChars > 0 && boldChars / totalChars >= 0.6),
      fontSize: maxFontSize,
      order,
    });
  }
  return lines;
}

export function reconstructCanvasLines(tokens: CanvasToken[]): CanvasLine[] {
  const usable = tokens.filter(isUsableResumeToken);
  if (usable.length === 0) return [];

  const indexByToken = new Map<CanvasToken, number>();
  usable.forEach((token, idx) => indexByToken.set(token, idx));

  const groups = new Map<string, CanvasToken[]>();
  for (const token of usable) {
    const key = token.cw + 'x' + token.ch;
    const group = groups.get(key);
    if (group) group.push(token);
    else groups.set(key, [token]);
  }

  const allLines: OrderedCanvasLine[] = [];
  for (const groupTokens of groups.values()) {
    if (groupTokens.length < 5) continue;
    allLines.push(...buildCanvasGroupLines(dedupeCanvasTokens(groupTokens), indexByToken));
  }
  if (allLines.length === 0) return [];

  // Merge lines across canvas groups by vertical position: later-rendered lines
  // replace earlier ones at the same y, while regions unique to earlier groups stay.
  const MERGE_Y_TOLERANCE = 6;
  const merged: OrderedCanvasLine[] = [];
  const byOrder = [...allLines].sort((a, b) => a.order - b.order);
  for (const line of byOrder) {
    let target: OrderedCanvasLine | null = null;
    let bestDiff = MERGE_Y_TOLERANCE + 1;
    for (const existing of merged) {
      const diff = Math.abs(existing.y - line.y);
      if (diff < bestDiff) {
        bestDiff = diff;
        target = existing;
      }
    }
    if (!target) {
      merged.push({ ...line });
    } else if (target.order <= line.order) {
      target.text = line.text;
      target.x = line.x;
      target.y = line.y;
      target.bold = line.bold;
      target.fontSize = line.fontSize;
      target.order = line.order;
    }
  }

  return merged
    .sort((a, b) => a.y - b.y || a.x - b.x)
    .map(({ text, x, y, bold, fontSize }) => ({ text, x, y, bold, fontSize }));
}

export function collectAccessibleDocs(root: Document, maxDepth = 4): Document[] {
  const docs: Document[] = [];
  const seen = new Set<Document>();
  const visit = (doc: Document, depth: number) => {
    if (!doc || seen.has(doc)) return;
    seen.add(doc);
    docs.push(doc);
    if (depth >= maxDepth) return;
    let frames: Element[] = [];
    try {
      frames = Array.from(doc.querySelectorAll('iframe'));
    } catch {
      return;
    }
    for (const frame of frames) {
      try {
        const fd = (frame as HTMLIFrameElement).contentDocument;
        if (fd && fd.body) visit(fd, depth + 1);
      } catch {
        // Cross-origin iframe — skip safely
      }
    }
  };
  visit(root, 0);
  return docs;
}

function parseCaptureNode(doc: Document): CanvasCaptureState | null {
  try {
    const node = doc.getElementById(CAPTURE_NODE_ID);
    if (!node) return null;
    const raw = node.textContent || '';
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CanvasCaptureState;
    if (!parsed || !Array.isArray(parsed.tokens)) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function readCanvasCapture(docs: Document[]): CanvasCaptureState | null {
  let best: CanvasCaptureState | null = null;
  let bestCount = -1;
  for (const doc of docs) {
    const state = parseCaptureNode(doc);
    if (!state || state.tokens.length === 0) continue;
    const mainCount = selectResumeCanvasTokens(state.tokens).length;
    if (mainCount === 0) continue;
    if (
      !best ||
      mainCount > bestCount ||
      (mainCount === bestCount && (state.updatedAt || 0) > (best.updatedAt || 0))
    ) {
      best = state;
      bestCount = mainCount;
    }
  }
  return best;
}

function hasResumeSurface(docs: Document[]): boolean {
  for (const doc of docs) {
    try {
      if (
        doc.querySelector(
          '.resume-detail-wrap, .resume-layout-wrap, .lib-standard-resume, .wasm-resume-layout, .resume-right-side, .geek-resume-dialog, iframe[src*="c-resume"]'
        )
      ) {
        return true;
      }
    } catch {
      // ignore
    }
  }
  return false;
}

export function findBossResumeScroller(docs: Document[]): HTMLElement | null {
  const selectors = [
    '.resume-detail-wrap',
    '[class*="resume-detail"]',
    '.resume-layout-wrap',
    '[class*="resume-layout"]',
    '[class*="resume-modal"]',
  ];
  let best: HTMLElement | null = null;
  let bestScore = 0;
  for (const sel of selectors) {
    for (const doc of docs) {
      let nodes: Element[] = [];
      try {
        nodes = Array.from(doc.querySelectorAll(sel));
      } catch {
        continue;
      }
      for (const node of nodes) {
        const el = node as HTMLElement;
        const clientH = el.clientHeight || 0;
        const scrollH = el.scrollHeight || 0;
        if (clientH < 180 || scrollH <= clientH + 40) continue;
        try {
          const style = doc.defaultView?.getComputedStyle?.(el);
          if (style && (style.display === 'none' || style.visibility === 'hidden')) continue;
        } catch {
          // ignore
        }
        const score = scrollH - clientH;
        if (score > bestScore) {
          bestScore = score;
          best = el;
        }
      }
    }
    if (best) return best;
  }
  return null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface CanvasCaptureOptions {
  initialWaitMs?: number;
  stepWaitMs?: number;
  maxSteps?: number;
  pollMs?: number;
}

/**
 * Reads BOSS wasm-rendered resume canvas tokens. The canvas is virtualized by the
 * `.resume-detail-wrap` scroll container, so we sweep scroll positions to collect
 * every rendered slice, then rebuild text lines from per-glyph fillText tokens.
 */
export async function captureBossCanvasLines(
  topDoc: Document,
  options: CanvasCaptureOptions = {}
): Promise<CanvasLine[]> {
  const initialWaitMs = options.initialWaitMs ?? 1600;
  const stepWaitMs = options.stepWaitMs ?? 500;
  const maxSteps = options.maxSteps ?? 14;
  const pollMs = options.pollMs ?? 90;

  const readMain = () => {
    const docs = collectAccessibleDocs(topDoc);
    const state = readCanvasCapture(docs);
    if (!state) {
      return { docs, tokens: [] as CanvasToken[], updatedAt: 0, hasSurface: hasResumeSurface(docs) };
    }
    const tokens = selectResumeCanvasTokens(state.tokens);
    return {
      docs,
      tokens,
      updatedAt: state.updatedAt || 0,
      hasSurface: true,
    };
  };

  let current = readMain();
  if (current.tokens.length === 0 && !current.hasSurface) {
    return [];
  }

  const startedAt = Date.now();
  while (current.tokens.length === 0 && Date.now() - startedAt < initialWaitMs) {
    await sleep(pollMs);
    current = readMain();
    if (current.tokens.length === 0 && !current.hasSurface) {
      return [];
    }
  }
  if (current.tokens.length === 0) return [];

  const merged = new Map<string, CanvasToken>();
  const mergeTokens = (tokens: CanvasToken[]) => {
    for (const token of tokens) {
      const key = tokenKey(token);
      if (!merged.has(key)) merged.set(key, token);
    }
  };
  mergeTokens(current.tokens);

  const scroller = findBossResumeScroller(current.docs);
  if (scroller) {
    const originalTop = scroller.scrollTop;
    const originalInlineBehavior = scroller.style.scrollBehavior;
    const clientH = Math.max(200, scroller.clientHeight || 800);
    const maxScroll = Math.max(0, scroller.scrollHeight - clientH);
    try {
      // BOSS sets CSS scroll-behavior: smooth which makes scrollTop assignments animate
      // and prevents synchronous virtualized canvas re-rendering between sweep steps.
      scroller.style.scrollBehavior = 'auto';
    } catch {
      // ignore
    }
    if (maxScroll > 40) {
      const step = Math.max(240, Math.floor(clientH * 0.8));
      const positions: number[] = [];
      for (let pos = 0; pos < maxScroll && positions.length < maxSteps; pos += step) {
        positions.push(pos);
      }
      positions.push(maxScroll);

      for (const pos of positions) {
        if (Math.abs(scroller.scrollTop - pos) <= 4) continue;
        const beforeUpdated = current.updatedAt;
        const beforeCount = current.tokens.length;
        scroller.scrollTop = pos;
        try {
          scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
        } catch {
          // ignore
        }
        const waitStart = Date.now();
        let changed = false;
        while (Date.now() - waitStart < stepWaitMs) {
          await sleep(pollMs);
          current = readMain();
          if (current.tokens.length !== beforeCount || current.updatedAt > beforeUpdated) {
            changed = true;
            break;
          }
        }
        if (changed) await sleep(80);
        current = readMain();
        mergeTokens(current.tokens);
      }

      await sleep(80);
      current = readMain();
      mergeTokens(current.tokens);
      try {
        scroller.scrollTop = originalTop;
        scroller.dispatchEvent(new Event('scroll', { bubbles: true }));
      } catch {
        // ignore
      }
    }
    try {
      scroller.style.scrollBehavior = originalInlineBehavior;
    } catch {
      // ignore
    }
  }

  return reconstructCanvasLines(Array.from(merged.values()));
}
