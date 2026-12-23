/**
 * Site-agnostic, 100% read-only Visual & Layout DOM Distiller.
 *
 * Zero hardcoded site CSS classes, zero MAIN-world hooks, zero auto-scrolling.
 * Works across LinkedIn, BOSS (chat/recommend/detail), Liepin, Maimai, university
 * faculty pages, GitHub, ResearchGate, online resumes, nested modals, same-origin
 * iframes, and open Shadow DOM.
 */
import {
  cleanInline,
  cleanText,
  dedupeConsecutiveLines,
  hasFontObfuscation,
  stripCandidateNameNoise,
  truncateRawText,
} from '../shared/parsers.ts';
import type { PageReadability } from '../shared/types.ts';

export interface DistilledPageResult {
  markdown: string;
  titleHeading: string;
  pageTitle: string;
  selectionText: string;
  selectionUsed: boolean;
  fontObfuscationDetected: boolean;
  hasLargeCanvas: boolean;
  hasLargeResumeImage: boolean;
  containerKind: 'selection' | 'dialog' | 'main' | 'iframe' | 'body' | 'pdf_text';
  readability: PageReadability;
  readabilityHint: string;
}

/**
 * Extracts clean text directly from visible PDF.js `.textLayer` nodes (including BOSS
 * `/bzl-office/pdf-viewer-b` same-origin attachment iframes) ordered by visual row coordinates,
 * filtering out rotated watermark spans. Avoids false "visual_only / Canvas" fallbacks when a
 * selectable text layer is already present!
 */
export function extractPdfTextLayers(docs: Document[]): string {
  const pageTexts: string[] = [];

  for (const doc of docs) {
    let layers: Element[] = [];
    try {
      layers = Array.from(
        doc.querySelectorAll('.bzl-office-pdf .textLayer, .pdfViewer .textLayer, .textLayer')
      );
    } catch {
      continue;
    }

    const uniqueLayers = Array.from(new Set(layers));
    for (const layer of uniqueLayers) {
      if (isElementHidden(layer)) continue;
      let spans: Element[] = [];
      try {
        spans = Array.from(layer.querySelectorAll('span, div'));
      } catch {
        continue;
      }

      const items: Array<{ text: string; top: number; left: number; height: number }> = [];
      for (const sp of spans) {
        if (sp.children && sp.children.length > 0) continue; // leaf text spans only
        const txt = cleanInline(sp.textContent || '');
        if (!txt) continue;
        const style = getStyle(sp);
        if (style) {
          if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') continue;
          const transform = String(style.transform || '');
          // Skip diagonal rotated PDF watermarks (e.g., matrix with non-zero sin component)
          const mat = transform.match(/matrix\(([^)]+)\)/i);
          if (mat) {
            const parts = mat[1].split(',').map((n) => Number.parseFloat(n.trim()));
            if (parts.length >= 4 && (Math.abs(parts[1]) > 0.15 || Math.abs(parts[2]) > 0.15)) {
              continue;
            }
          }
          if (/rotate\((?!0(?:deg)?\))/i.test(transform)) continue;
        }
        const rect = getRect(sp);
        items.push({ text: txt, top: rect.top, left: rect.left, height: rect.height || 12 });
      }

      if (items.length === 0) continue;

      const hasCoords = items.some((it) => it.top !== 0 || it.left !== 0);
      if (hasCoords) {
        items.sort((a, b) => {
          const tol = Math.max(4, Math.min(a.height, b.height) * 0.55);
          if (Math.abs(a.top - b.top) <= tol) return a.left - b.left;
          return a.top - b.top;
        });
        const lines: string[] = [];
        let curTop = items[0].top;
        let curTol = Math.max(4, items[0].height * 0.55);
        let buf: string[] = [items[0].text];
        for (let i = 1; i < items.length; i++) {
          const it = items[i];
          if (Math.abs(it.top - curTop) <= curTol) {
            buf.push(it.text);
          } else {
            lines.push(buf.join(' ').replace(/\s{2,}/g, ' ').trim());
            buf = [it.text];
            curTop = it.top;
            curTol = Math.max(4, it.height * 0.55);
          }
        }
        if (buf.length > 0) lines.push(buf.join(' ').replace(/\s{2,}/g, ' ').trim());
        const joined = dedupeConsecutiveLines(lines.join('\n'));
        if (joined.length >= 30) pageTexts.push(joined);
      } else {
        const joined = dedupeConsecutiveLines(items.map((it) => it.text).join('\n'));
        if (joined.length >= 30) pageTexts.push(joined);
      }
    }
  }

  return truncateRawText(pageTexts.join('\n\n'));
}

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'NOSCRIPT',
  'TEMPLATE',
  'SVG',
  'PATH',
  'AUDIO',
  'VIDEO',
  'NAV',
  'FOOTER',
  'ASIDE',
  'META',
  'LINK',
  'HEAD',
  'SELECT',
  'OPTION',
]);

const BLOCK_TAGS = new Set([
  'ADDRESS',
  'ARTICLE',
  'BLOCKQUOTE',
  'DD',
  'DETAILS',
  'DIALOG',
  'DIV',
  'DL',
  'DT',
  'FIELDSET',
  'FIGCAPTION',
  'FIGURE',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'SUMMARY',
  'TABLE',
  'TBODY',
  'TD',
  'TH',
  'THEAD',
  'TR',
  'UL',
]);

const HEADING_TAGS = new Set(['H1', 'H2', 'H3', 'H4']);

const RECOMMENDATION_SECTION_HEADING_RE =
  /^(?:people\s+also\s+viewed|people\s+you\s+may\s+know|more\s+profiles\s+for\s+you|you\s+might\s+like|similar\s+profiles|相似牛人|相似候选人|推荐牛人|可能认识的人|猜你喜欢|其他人还看了|浏览过.*的人还看过|相关推荐|热门职位推荐)$/i;

const BUTTON_NOISE_RE =
  /^(?:打招呼|立即沟通|继续沟通|约面试|发面试邀约|求简历|换电话|换微信|收藏|已收藏|转发|分享|举报|不感兴趣|换一批|展开全部|查看全部|收起|加载更多|关注|已关注|发消息|加好友|不合适|暂不考虑|Connect|Message|Follow|Following|Pending|More|Show\s+all|See\s+more|See\s+less|Open\s+to|Add\s+profile\s+section|Enhance\s+profile|Resources|Save\s+to\s+PDF)$/i;

/**
 * Safely collects top document and any accessible same-origin iframes (strictly read-only).
 */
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

function getStyle(el: Element): CSSStyleDeclaration | null {
  try {
    return el.ownerDocument?.defaultView?.getComputedStyle?.(el) || null;
  } catch {
    return null;
  }
}

export function getRect(el: Element): { width: number; height: number; top: number; left: number } {
  try {
    const r = el.getBoundingClientRect();
    return { width: r.width || 0, height: r.height || 0, top: r.top || 0, left: r.left || 0 };
  } catch {
    return { width: 0, height: 0, top: 0, left: 0 };
  }
}

/**
 * Checks whether an element is visually hidden.
 * IMPORTANT: Do NOT treat `aria-hidden="true"` as hidden — LinkedIn and many modern React apps
 * render the actual visible text inside `<span aria-hidden="true">` while hiding screen-reader
 * duplicates via CSS (`width: 1px; height: 1px; overflow: hidden` / `clip: rect(0,0,0,0)`).
 */
export function isElementHidden(el: Element): boolean {
  if (el.hasAttribute('hidden')) return true;
  const style = getStyle(el);
  if (style) {
    if (style.display === 'none' || style.visibility === 'hidden') return true;
    if (style.opacity === '0') return true;
    // Detect classic sr-only / visually-hidden screen-reader-only duplicates
    const w = Number.parseFloat(style.width || '');
    const h = Number.parseFloat(style.height || '');
    if (
      style.position === 'absolute' &&
      style.overflow === 'hidden' &&
      Number.isFinite(w) &&
      Number.isFinite(h) &&
      w <= 2 &&
      h <= 2
    ) {
      return true;
    }
  }
  return false;
}

function measureVisualMedia(root: Element, maxDepth = 3): {
  hasLargeCanvas: boolean;
  hasLargeResumeImage: boolean;
  hasPdfEmbed: boolean;
  hasLargeCrossOriginIframe: boolean;
} {
  let hasLargeCanvas = false;
  let hasLargeResumeImage = false;
  let hasPdfEmbed = false;
  let hasLargeCrossOriginIframe = false;
  const visited = new Set<Node>();

  const inspect = (node: Element, depth: number) => {
    if (!node || visited.has(node)) return;
    visited.add(node);
    if (node !== root && isElementHidden(node)) return;

    const tag = node.tagName;
    if (tag === 'CANVAS') {
      const c = node as HTMLCanvasElement;
      const rect = getRect(c);
      const w = Math.max(c.width || 0, rect.width);
      const h = Math.max(c.height || 0, rect.height);
      if (w >= 300 && h >= 120) hasLargeCanvas = true;
    } else if (tag === 'IMG') {
      const img = node as HTMLImageElement;
      const rect = getRect(img);
      const w = Math.max(img.naturalWidth || 0, rect.width);
      const h = Math.max(img.naturalHeight || 0, rect.height);
      if (w >= 450 && h >= 550) hasLargeResumeImage = true;
    } else if (tag === 'EMBED' || tag === 'OBJECT') {
      const typeAttr = (node.getAttribute('type') || '').toLowerCase();
      if (typeAttr.includes('pdf')) hasPdfEmbed = true;
    } else if (tag === 'IFRAME') {
      const rect = getRect(node);
      let accessibleBody: HTMLElement | null = null;
      try {
        const fd = (node as HTMLIFrameElement).contentDocument;
        accessibleBody = fd?.body || null;
      } catch {
        // Cross-origin iframe
        accessibleBody = null;
      }
      if (accessibleBody) {
        if (depth < maxDepth) inspect(accessibleBody, depth + 1);
      } else if (rect.width >= 320 && rect.height >= 260) {
        hasLargeCrossOriginIframe = true;
      }
    }

    if (hasLargeCanvas && hasLargeResumeImage && hasPdfEmbed && hasLargeCrossOriginIframe) return;

    if ((node as HTMLElement).shadowRoot) {
      for (const child of Array.from((node as HTMLElement).shadowRoot!.children)) {
        inspect(child, depth);
      }
    }
    for (const child of Array.from(node.children)) {
      if (hasLargeCanvas && hasLargeResumeImage && hasPdfEmbed && hasLargeCrossOriginIframe) return;
      inspect(child, depth);
    }
  };

  try {
    inspect(root, 0);
  } catch {
    // ignore
  }
  return { hasLargeCanvas, hasLargeResumeImage, hasPdfEmbed, hasLargeCrossOriginIframe };
}

function countReadableTextLen(el: Element): number {
  const htmlEl = el as HTMLElement;
  const raw =
    typeof htmlEl.innerText === 'string' && htmlEl.innerText.trim()
      ? htmlEl.innerText
      : el.textContent || '';
  return cleanText(raw).length;
}

/**
 * Collects candidate modal / fixed-drawer elements up to depth 5 (so Vue/React portals
 * mounted inside `#app` or `#wrap` are discovered just like direct `body` children).
 */
function collectModalCandidates(doc: Document): Element[] {
  const candidates = new Set<Element>();
  try {
    for (const el of doc.querySelectorAll('[role="dialog"], [aria-modal="true"], dialog[open]')) {
      candidates.add(el);
    }
  } catch {
    // ignore
  }

  const win = doc.defaultView;
  const vw = win?.innerWidth || 0;
  const vh = win?.innerHeight || 0;

  if (doc.body && vw > 0 && vh > 0) {
    const queue: Array<{ el: Element; depth: number }> = Array.from(doc.body.children).map((el) => ({
      el,
      depth: 1,
    }));
    let inspected = 0;
    while (queue.length > 0 && inspected < 450) {
      const { el, depth } = queue.shift()!;
      inspected++;
      if (SKIP_TAGS.has(el.tagName)) continue;
      const style = getStyle(el);
      if (style) {
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const z = Number.parseInt(style.zIndex || '0', 10) || 0;
        if (style.position === 'fixed' && z >= 10) {
          const rect = getRect(el);
          if (rect.width >= 340 && rect.height >= 280) {
            candidates.add(el);
            if (depth < 8) {
              for (const ch of Array.from(el.children)) {
                queue.push({ el: ch, depth: depth + 1 });
              }
            }
            continue;
          }
        }
      }
      if (depth < 8) {
        for (const ch of Array.from(el.children)) {
          queue.push({ el: ch, depth: depth + 1 });
        }
      }
    }
  }

  return Array.from(candidates);
}

/**
 * Selects the most relevant primary container across the top document and same-origin iframes
 * purely via ARIA semantics, layout geometry, and visual hierarchy (zero hardcoded site classes).
 */
export function selectPrimaryContainer(docs: Document[]): {
  element: Element;
  kind: 'dialog' | 'main' | 'iframe' | 'body';
} {
  // 1. Highest priority: active visible dialog / modal overlay (e.g. drawer resume card on any site)
  let bestDialog: { el: Element; score: number } | null = null;
  for (let dIdx = 0; dIdx < docs.length; dIdx++) {
    const doc = docs[dIdx];
    const win = doc.defaultView;
    const vw = win?.innerWidth || 1280;
    const vh = win?.innerHeight || 800;

    const dialogCandidates = collectModalCandidates(doc);
    for (const el of dialogCandidates) {
      if (isElementHidden(el)) continue;
      const textLen = countReadableTextLen(el);
      const media = measureVisualMedia(el);
      const hasVisualMedia =
        media.hasLargeCanvas ||
        media.hasLargeResumeImage ||
        media.hasPdfEmbed ||
        media.hasLargeCrossOriginIframe;

      // Ignore tiny fixed notification/toast overlays (< 120 chars and no visual resume media)
      if (textLen < 120 && !hasVisualMedia) {
        continue;
      }

      const rect = getRect(el);
      const hasLayout = rect.width > 0 && rect.height > 0;
      if (hasLayout && (rect.width < 320 || rect.height < 240)) continue;

      const style = getStyle(el);
      const zBoost = Math.min(10, (Number.parseInt(style?.zIndex || '0', 10) || 0) * 0.01);
      const areaScore = hasLayout ? Math.min(35, ((rect.width * rect.height) / (vw * vh)) * 50) : 20;
      const contentScore =
        Math.min(120, textLen / 15) +
        (media.hasLargeCanvas ? 120 : 0) +
        (media.hasLargeCrossOriginIframe ? 110 : 0) +
        (media.hasLargeResumeImage || media.hasPdfEmbed ? 100 : 0);
      const semanticBoost =
        el.getAttribute('role') === 'dialog' || el.getAttribute('aria-modal') === 'true' || el.tagName === 'DIALOG'
          ? 20
          : 0;
      const score = zBoost + areaScore + contentScore + semanticBoost + dIdx * 15;

      if (!bestDialog || score > bestDialog.score) {
        bestDialog = { el, score };
      }
    }
  }
  if (bestDialog) {
    return { element: bestDialog.el, kind: 'dialog' };
  }

  // 2. Same-origin iframe that holds a large canvas / PDF / resume image or rich content
  if (docs.length > 1) {
    const topBody = docs[0].body || docs[0].documentElement;
    const topLen = topBody ? countReadableTextLen(topBody) : 0;
    let bestFrame: { el: Element; score: number } | null = null;
    for (let i = 1; i < docs.length; i++) {
      const fBody = docs[i].body || docs[i].documentElement;
      if (!fBody) continue;
      const fMain = docs[i].querySelector('main, [role="main"], article') || fBody;
      const len = countReadableTextLen(fMain);
      const media = measureVisualMedia(fMain);
      const hasVisualResume = media.hasLargeCanvas || media.hasLargeResumeImage || media.hasPdfEmbed;
      const score = len + (media.hasLargeCanvas ? 4000 : 0) + (media.hasLargeResumeImage || media.hasPdfEmbed ? 3000 : 0);
      if ((hasVisualResume || len > Math.max(150, topLen * 0.5)) && (!bestFrame || score > bestFrame.score)) {
        bestFrame = { el: fMain, score };
      }
    }
    if (bestFrame) {
      return { element: bestFrame.el, kind: 'iframe' };
    }
  }

  // 3. Semantic <main>, [role="main"], or <article> in top document
  const topDoc = docs[0];
  const semanticCandidates = Array.from(topDoc.querySelectorAll('main, [role="main"], article'));
  let bestSemantic: { el: Element; score: number } | null = null;
  for (const el of semanticCandidates) {
    if (isElementHidden(el)) continue;
    const len = countReadableTextLen(el);
    const media = measureVisualMedia(el);
    if (len < 40 && !media.hasLargeCanvas && !media.hasLargeResumeImage && !media.hasPdfEmbed) continue;
    const score =
      len +
      (el.tagName === 'MAIN' || el.getAttribute('role') === 'main' ? 200 : 0) +
      (media.hasLargeCanvas ? 1500 : 0);
    if (!bestSemantic || score > bestSemantic.score) {
      bestSemantic = { el, score };
    }
  }
  if (bestSemantic) {
    return { element: bestSemantic.el, kind: 'main' };
  }

  return {
    element: topDoc.body || topDoc.documentElement,
    kind: 'body',
  };
}

function isRecommendationNoiseBlock(el: Element): boolean {
  const tag = el.tagName;
  if (tag !== 'SECTION' && tag !== 'DIV' && tag !== 'ASIDE') return false;

  const firstHeading = el.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > div > h2, :scope > div > h3');
  if (firstHeading) {
    const hText = cleanInline(firstHeading.textContent || '');
    if (RECOMMENDATION_SECTION_HEADING_RE.test(hText)) {
      return true;
    }
  }

  const textLen = (el.textContent || '').trim().length;
  if (textLen >= 180 && textLen <= 3500) {
    const links = el.querySelectorAll('a');
    if (links.length >= 6) {
      let linkChars = 0;
      for (const a of Array.from(links)) {
        linkChars += (a.textContent || '').trim().length;
      }
      if (linkChars / textLen > 0.78) {
        const rect = getRect(el);
        if (rect.width > 0 && rect.width < 360) {
          return true;
        }
      }
    }
  }
  return false;
}

function isTopSiteHeaderBar(el: Element, root: Element): boolean {
  if (el.tagName !== 'HEADER') return false;
  // Only skip <header> when it is a top-level global site navbar containing <nav>, NOT a profile header card
  if (el.parentElement === root.ownerDocument?.body && el.querySelector('nav')) {
    return true;
  }
  return false;
}

/**
 * Converts a DOM subtree (including open Shadow DOM and nested same-origin iframes)
 * into clean, hierarchy-preserving structured Markdown text.
 */
export function distillElementToMarkdown(root: Element): {
  markdown: string;
  firstHeading: string;
} {
  const lines: string[] = [];
  let inlineBuf = '';
  let firstHeading = '';
  let visitedNodes = 0;
  const MAX_NODES = 15000;

  const flushInline = (prefix = '') => {
    const cleaned = cleanInline(inlineBuf);
    inlineBuf = '';
    if (!cleaned) return;
    if (BUTTON_NOISE_RE.test(cleaned)) return;
    lines.push(prefix ? `${prefix}${cleaned}` : cleaned);
  };

  const walk = (node: Node, frameDepth: number) => {
    if (visitedNodes++ > MAX_NODES) return;

    if (node.nodeType === 3) {
      const txt = node.nodeValue || '';
      if (txt.trim()) {
        inlineBuf += inlineBuf && !/\s$/.test(inlineBuf) && !/^\s/.test(txt) ? ` ${txt}` : txt;
      }
      return;
    }

    if (node.nodeType !== 1) return;
    const el = node as Element;
    const tag = el.tagName;

    if (SKIP_TAGS.has(tag)) return;
    if (el !== root && isElementHidden(el)) return;
    if (el !== root && isTopSiteHeaderBar(el, root)) return;
    if (el !== root && isRecommendationNoiseBlock(el)) return;

    // Penetrate nested same-origin <iframe> instead of skipping it
    if (tag === 'IFRAME') {
      if (frameDepth < 3) {
        flushInline();
        try {
          const fd = (el as HTMLIFrameElement).contentDocument;
          if (fd?.body) walk(fd.body, frameDepth + 1);
        } catch {
          // Cross-origin iframe
        }
      }
      return;
    }

    // Only skip buttons whose text is explicitly UI action chrome (never drop company/school buttons)
    if (tag === 'BUTTON' || el.getAttribute('role') === 'button') {
      const btnText = cleanInline(el.textContent || '');
      if (!btnText || BUTTON_NOISE_RE.test(btnText)) {
        return;
      }
    }

    if (tag === 'BR') {
      flushInline();
      return;
    }

    const isBlock = BLOCK_TAGS.has(tag);
    const isHeading = HEADING_TAGS.has(tag);
    const isListItem = tag === 'LI';

    if (isBlock) {
      flushInline();
    }

    const beforeLineCount = lines.length;
    const shadow = (el as HTMLElement).shadowRoot;
    const childNodes = shadow ? Array.from(shadow.childNodes) : Array.from(el.childNodes);

    if (isHeading) {
      const headingText = cleanInline(el.textContent || '');
      if (headingText && !BUTTON_NOISE_RE.test(headingText)) {
        if (!firstHeading && tag === 'H1') {
          firstHeading = headingText;
        }
        const hashes = tag === 'H1' ? '# ' : tag === 'H2' ? '## ' : '### ';
        lines.push(`${hashes}${headingText}`);
      }
      return;
    }

    for (const child of childNodes) {
      walk(child, frameDepth);
    }

    if (isListItem) {
      flushInline();
      if (
        lines.length > beforeLineCount &&
        !lines[beforeLineCount].startsWith('- ') &&
        !lines[beforeLineCount].startsWith('#')
      ) {
        lines[beforeLineCount] = `- ${lines[beforeLineCount]}`;
      }
      return;
    }

    if (isBlock) {
      flushInline();
      if (!firstHeading && lines.length === beforeLineCount + 1) {
        const candidateLine = lines[beforeLineCount];
        if (candidateLine.length >= 2 && candidateLine.length <= 42) {
          const style = getStyle(el);
          const fontSize = Number.parseFloat(style?.fontSize || '0') || 0;
          if (fontSize >= 20) {
            firstHeading = candidateLine.replace(/^#+\s*/, '');
          }
        }
      }
    }
  };

  walk(root, 0);
  flushInline();

  let markdown = truncateRawText(dedupeConsecutiveLines(lines.join('\n')));

  // Safety fallback: if custom tree walk produced empty text while innerText clearly has content, use innerText
  if (markdown.length < 20) {
    const htmlEl = root as HTMLElement;
    const fallback = cleanText(htmlEl.innerText || '');
    if (fallback.length > markdown.length) {
      markdown = truncateRawText(dedupeConsecutiveLines(fallback));
    }
  }

  return { markdown, firstHeading };
}

function readSelectionAcrossDocs(docs: Document[], topWin: Window): string {
  for (const doc of docs) {
    try {
      const sel = doc.defaultView?.getSelection?.()?.toString() || '';
      const cleaned = cleanText(sel);
      if (cleaned.length >= 4) return cleaned;
    } catch {
      // ignore
    }
  }
  try {
    return cleanText(topWin.getSelection?.()?.toString() || '');
  } catch {
    return '';
  }
}

export function assessReadability(params: {
  markdownLength: number;
  selectionUsed: boolean;
  fontObfuscationDetected: boolean;
  hasLargeCanvas: boolean;
  hasLargeResumeImage: boolean;
  hasPdfEmbed?: boolean;
  hasLargeCrossOriginIframe?: boolean;
}): { readability: PageReadability; readabilityHint: string } {
  if (params.selectionUsed) {
    return {
      readability: 'readable',
      readabilityHint: `已捕获划选正文（${params.markdownLength} 字），点击「AI 提取」精准解析`,
    };
  }
  if (params.fontObfuscationDetected) {
    return {
      readability: 'obfuscated',
      readabilityHint: '检测到页面存在字体反爬混淆，已自动切换至「多屏截屏视觉」模式',
    };
  }
  if (params.hasPdfEmbed && params.markdownLength < 200) {
    return {
      readability: 'visual_only',
      readabilityHint: '检测到内嵌 PDF 简历，点击「一键入库」将自动截屏并走本机 OCR 补全（也可直接下载原 PDF 自动入库）',
    };
  }
  if (params.hasLargeCrossOriginIframe && params.markdownLength < 400) {
    return {
      readability: 'visual_only',
      readabilityHint: '检测到隔离框架渲染的简历，点击「一键入库」将自动截屏并走本机 OCR 补全',
    };
  }
  if ((params.hasLargeCanvas || params.hasLargeResumeImage) && params.markdownLength < 400) {
    return {
      readability: 'visual_only',
      readabilityHint: '检测到画布/图片渲染型简历（如 BOSS Canvas 简历），点击「一键入库」将自动截屏并走本机 OCR 补全',
    };
  }
  if (params.markdownLength < 80) {
    return {
      readability: 'sparse',
      readabilityHint: `当前仅读到 ${params.markdownLength} 字明文，点击「一键入库」将自动截屏并走本机 OCR 补全`,
    };
  }
  return {
    readability: 'readable',
    readabilityHint: `已提纯页面主区正文（${params.markdownLength} 字），点击「一键入库」即刻建档并后台补全`,
  };
}

export interface NormalizedCropRect {
  x: number; // 0..1 relative to viewport width
  y: number; // 0..1 relative to viewport height
  w: number; // 0..1
  h: number; // 0..1
}

export function getRectInTopViewport(el: Element, topWin: Window): { left: number; top: number; width: number; height: number } {
  const base = getRect(el);
  let left = base.left;
  let top = base.top;
  let curDoc: Document | null = el.ownerDocument;
  let guard = 0;
  while (curDoc && curDoc.defaultView && curDoc.defaultView !== topWin && guard++ < 5) {
    try {
      const frameEl: Element | null = curDoc.defaultView.frameElement;
      if (!frameEl) break;
      const fr = getRect(frameEl);
      left += fr.left;
      top += fr.top;
      curDoc = frameEl.ownerDocument;
    } catch {
      break;
    }
  }
  return { left, top, width: base.width, height: base.height };
}

function clampRectToViewport(
  r: { left: number; top: number; width: number; height: number },
  vw: number,
  vh: number,
  pad = 8
): NormalizedCropRect | null {
  if (vw <= 0 || vh <= 0 || r.width < 180 || r.height < 180) return null;
  const x1 = Math.max(0, r.left - pad);
  const y1 = Math.max(0, r.top - pad);
  const x2 = Math.min(vw, r.left + r.width + pad);
  const y2 = Math.min(vh, r.top + r.height + pad);
  const w = x2 - x1;
  const h = y2 - y1;
  if (w < 200 || h < 200) return null;
  return {
    x: x1 / vw,
    y: y1 / vh,
    w: w / vw,
    h: h / vh,
  };
}

export function findLargestVisibleCanvas(root: Element): Element | null {
  let best: { el: Element; area: number } | null = null;
  const visit = (node: Element, depth: number) => {
    if (depth > 18) return;
    if (isElementHidden(node)) return;
    if (node.tagName === 'CANVAS') {
      const r = getRect(node);
      if (r.width >= 300 && r.height >= 200) {
        const area = r.width * r.height;
        if (!best || area > best.area) best = { el: node, area };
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
  try {
    visit(root, 0);
  } catch {
    // ignore
  }
  return best ? (best as { el: Element; area: number }).el : null;
}

const ACTION_SIDEBAR_RE = /(?:收藏|转发|举报|继续沟通|立即沟通|打招呼|约面试)/;

/**
 * Computes a normalized (0..1) crop box for the active resume sheet / Canvas so
 * screenshot OCR reads ONLY the candidate resume (stripping left site nav, recruiter
 * header, dimmed right-hand chat/action panels, and floating overlays).
 * 100% site-agnostic — zero hardcoded CSS class names.
 */
export function getResumeCaptureRect(doc: Document, win: Window): NormalizedCropRect | null {
  const vw = win.innerWidth || 0;
  const vh = win.innerHeight || 0;
  if (vw <= 0 || vh <= 0) return null;

  const docs = collectAccessibleDocs(doc, 4);
  const { element, kind } = selectPrimaryContainer(docs);

  // 1. Best case: visible large <canvas> resume (e.g., BOSS Canvas resume)
  const canvas = findLargestVisibleCanvas(element);
  if (canvas) {
    const r = getRectInTopViewport(canvas, win);
    if (r.width >= 320 && r.height >= 240 && r.width <= vw * 0.92) {
      return clampRectToViewport(r, vw, vh, 10);
    }
  }

  // 2. Active dialog / modal: trim off narrow right-hand action/chat sidebar if present
  if (kind === 'dialog' || kind === 'iframe') {
    const modalRect = getRectInTopViewport(element, win);
    if (modalRect.width >= 340 && modalRect.height >= 260) {
      // Inspect direct & near-direct children for a tall left-side main resume column
      const probeQueue: Element[] = Array.from(element.children);
      let checked = 0;
      let bestCol: { rect: { left: number; top: number; width: number; height: number }; score: number } | null = null;
      while (probeQueue.length > 0 && checked < 24) {
        const ch = probeQueue.shift()!;
        checked++;
        if (isElementHidden(ch) || SKIP_TAGS.has(ch.tagName)) continue;
        const cr = getRectInTopViewport(ch, win);
        if (cr.width >= 340 && cr.height >= modalRect.height * 0.55) {
          // If this child holds a narrower main content column (e.g., 55%-82% of modal width), prefer it
          if (cr.width <= modalRect.width * 0.84) {
            const txt = (ch.textContent || '').trim();
            const isActionOnly = txt.length < 220 && ACTION_SIDEBAR_RE.test(txt);
            if (!isActionOnly) {
              const leftBias = cr.left < modalRect.left + modalRect.width * 0.45 ? 100 : 0;
              const score = cr.width * cr.height * 0.001 + leftBias;
              if (!bestCol || score > bestCol.score) {
                bestCol = { rect: cr, score };
              }
            }
          } else if (cr.width > modalRect.width * 0.84 && ch.children.length > 0) {
            for (const sub of Array.from(ch.children)) probeQueue.push(sub);
          }
        }
      }
      const chosen = bestCol ? bestCol.rect : modalRect;
      return clampRectToViewport(chosen, vw, vh, 6);
    }
  }

  return null;
}

/**
 * Full site-agnostic distillation pipeline.
 */
export function distillPage(doc: Document, win: Window): DistilledPageResult {
  const docs = collectAccessibleDocs(doc, 4);
  const selectionText = readSelectionAcrossDocs(docs, win);
  const pageTitle = cleanInline(doc.title || '');

  if (selectionText) {
    const obfuscated = hasFontObfuscation(selectionText);
    const { readability, readabilityHint } = assessReadability({
      markdownLength: selectionText.length,
      selectionUsed: true,
      fontObfuscationDetected: obfuscated,
      hasLargeCanvas: false,
      hasLargeResumeImage: false,
    });
    return {
      markdown: truncateRawText(selectionText),
      titleHeading: '',
      pageTitle,
      selectionText,
      selectionUsed: true,
      fontObfuscationDetected: obfuscated,
      hasLargeCanvas: false,
      hasLargeResumeImage: false,
      containerKind: 'selection',
      readability,
      readabilityHint,
    };
  }

  // Priority 1.5: Selectable PDF.js `.textLayer` (e.g., BOSS attachment `/bzl-office/pdf-viewer-b`)
  // Avoids falsely flagging an inline PDF attachment as a Canvas-only image just because PDF.js draws on <canvas>.
  const pdfLayerText = extractPdfTextLayers(docs);
  if (pdfLayerText.length >= 80) {
    const obfuscated = hasFontObfuscation(pdfLayerText);
    const firstLine = pdfLayerText.split('\n').map((l) => l.trim()).find((l) => l.length >= 2 && l.length <= 24) || '';
    const titleHeading = stripCandidateNameNoise(firstLine) || stripCandidateNameNoise(pageTitle) || '';
    return {
      markdown: pdfLayerText,
      titleHeading,
      pageTitle,
      selectionText: '',
      selectionUsed: false,
      fontObfuscationDetected: obfuscated,
      hasLargeCanvas: false,
      hasLargeResumeImage: false,
      containerKind: 'pdf_text',
      readability: obfuscated ? 'obfuscated' : 'readable',
      readabilityHint: obfuscated
        ? 'PDF 文字层存在字体混淆，点击「一键入库」将自动走本机 OCR 补全'
        : `已直读 PDF 附件文字层（${pdfLayerText.length} 字 · 免截图），点击「一键入库」即刻建档`,
    };
  }

  const { element, kind } = selectPrimaryContainer(docs);
  const media = measureVisualMedia(element);
  // Also check if ANY visible same-origin iframe contains a large canvas resume (e.g., BOSS chat resume panel)
  let anyFrameHasCanvas = media.hasLargeCanvas;
  if (!anyFrameHasCanvas && docs.length > 1) {
    for (let i = 1; i < docs.length; i++) {
      const fBody = docs[i].body || docs[i].documentElement;
      if (!fBody) continue;
      const fMedia = measureVisualMedia(fBody);
      if (fMedia.hasLargeCanvas) {
        anyFrameHasCanvas = true;
        break;
      }
    }
  }

  const { markdown, firstHeading } = distillElementToMarkdown(element);
  const obfuscated = hasFontObfuscation(markdown);

  const titleHeading =
    stripCandidateNameNoise(firstHeading) ||
    stripCandidateNameNoise(pageTitle) ||
    '';

  // If BOSS chat/list page has an open canvas resume inside a modal or iframe, prioritize visual_only
  // even if surrounding chat/dialog chrome has a few hundred characters of labels
  const effectiveVisualCanvas =
    media.hasLargeCanvas || (anyFrameHasCanvas && (kind === 'dialog' || kind === 'iframe' || kind === 'body'));

  const { readability, readabilityHint } = assessReadability({
    markdownLength:
      (effectiveVisualCanvas || media.hasLargeCrossOriginIframe) && markdown.length < 800
        ? 0
        : markdown.length,
    selectionUsed: false,
    fontObfuscationDetected: obfuscated,
    hasLargeCanvas: effectiveVisualCanvas,
    hasLargeResumeImage: media.hasLargeResumeImage,
    hasPdfEmbed: media.hasPdfEmbed,
    hasLargeCrossOriginIframe: media.hasLargeCrossOriginIframe,
  });

  return {
    markdown,
    titleHeading,
    pageTitle,
    selectionText: '',
    selectionUsed: false,
    fontObfuscationDetected: obfuscated,
    hasLargeCanvas: effectiveVisualCanvas || media.hasLargeCrossOriginIframe,
    hasLargeResumeImage: media.hasLargeResumeImage || media.hasPdfEmbed,
    containerKind: kind,
    readability,
    readabilityHint,
  };
}
