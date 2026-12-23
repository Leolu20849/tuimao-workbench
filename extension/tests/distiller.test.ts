import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  assessReadability,
  distillElementToMarkdown,
  distillPage,
  selectPrimaryContainer,
} from '../src/content/domDistiller.ts';
import { extractCandidateFromPage } from '../src/content/extractor.ts';
import {
  dedupeConsecutiveLines,
  hasFontObfuscation,
  parseEmail,
  parsePhone,
  parseWechat,
  stripCandidateNameNoise,
} from '../src/shared/parsers.ts';

/**
 * Lightweight mock DOM node builder for testing site-agnostic distillation without JSDOM.
 */
interface MockElement {
  nodeType: 1;
  tagName: string;
  textContent: string;
  innerText: string;
  attributes: Record<string, string>;
  children: MockElement[];
  childNodes: MockNode[];
  parentElement: MockElement | null;
  ownerDocument: MockDocument | null;
  shadowRoot?: { children: MockElement[]; childNodes: MockNode[] };
  width?: number;
  height?: number;
  naturalWidth?: number;
  naturalHeight?: number;
  rect?: { width: number; height: number; top: number; left: number };
  styleObj?: Record<string, string>;
  hasAttribute: (k: string) => boolean;
  getAttribute: (k: string) => string | null;
  getBoundingClientRect: () => { width: number; height: number; top: number; left: number };
  querySelector: (sel: string) => MockElement | null;
  querySelectorAll: (sel: string) => MockElement[];
}

type MockNode = MockElement | { nodeType: 3; nodeValue: string };

interface MockDocument {
  title: string;
  body: MockElement;
  documentElement: MockElement & { dataset: Record<string, string> };
  defaultView: {
    innerWidth: number;
    innerHeight: number;
    location: { href: string };
    getComputedStyle: (el: MockElement) => Record<string, string>;
    getSelection: () => { toString: () => string };
  };
  querySelector: (sel: string) => MockElement | null;
  querySelectorAll: (sel: string) => MockElement[];
}

function makeText(value: string): { nodeType: 3; nodeValue: string } {
  return { nodeType: 3, nodeValue: value };
}

function makeEl(
  tag: string,
  opts: {
    attrs?: Record<string, string>;
    children?: Array<MockNode | string>;
    rect?: { width: number; height: number; top?: number; left?: number };
    style?: Record<string, string>;
    width?: number;
    height?: number;
    shadowChildren?: Array<MockNode | string>;
  } = {}
): MockElement {
  const tagName = tag.toUpperCase();
  const attributes = opts.attrs || {};
  const rawChildren = (opts.children || []).map((c) => (typeof c === 'string' ? makeText(c) : c));
  const childElements = rawChildren.filter((c): c is MockElement => c.nodeType === 1);

  const el: MockElement = {
    nodeType: 1,
    tagName,
    attributes,
    children: childElements,
    childNodes: rawChildren,
    parentElement: null,
    ownerDocument: null,
    width: opts.width,
    height: opts.height,
    rect: opts.rect
      ? { width: opts.rect.width, height: opts.rect.height, top: opts.rect.top ?? 0, left: opts.rect.left ?? 0 }
      : { width: 0, height: 0, top: 0, left: 0 },
    styleObj: opts.style || {},
    get textContent() {
      const parts: string[] = [];
      for (const n of el.childNodes) {
        if (n.nodeType === 3) parts.push(n.nodeValue);
        else parts.push(n.textContent);
      }
      return parts.join('');
    },
    get innerText() {
      return el.textContent;
    },
    hasAttribute: (k: string) => Object.prototype.hasOwnProperty.call(attributes, k),
    getAttribute: (k: string) => (Object.prototype.hasOwnProperty.call(attributes, k) ? attributes[k] : null),
    getBoundingClientRect: () => el.rect!,
    querySelector: (sel: string) => el.querySelectorAll(sel)[0] || null,
    querySelectorAll: (sel: string) => {
      const selectors = sel.split(',').map((s) => s.trim());
      const out: MockElement[] = [];
      const matchesOne = (node: MockElement, s: string): boolean => {
        if (s.startsWith(':scope > ')) {
          const rest = s.slice(9).trim();
          return el.children.includes(node) && matchesOne(node, rest);
        }
        if (s === '[role="dialog"]') return node.attributes.role === 'dialog';
        if (s === '[aria-modal="true"]') return node.attributes['aria-modal'] === 'true';
        if (s === 'dialog[open]') return node.tagName === 'DIALOG' && 'open' in node.attributes;
        if (s === '[role="main"]') return node.attributes.role === 'main';
        if (s === '.textLayer') return (node.attributes.class || '').split(/\s+/).includes('textLayer');
        if (s === '.bzl-office-pdf .textLayer' || s === '.pdfViewer .textLayer') {
          const cls = (node.attributes.class || '').split(/\s+/);
          if (!cls.includes('textLayer')) return false;
          const wantedParent = s.split(' ')[0].slice(1);
          let p = node.parentElement;
          while (p) {
            if ((p.attributes.class || '').split(/\s+/).includes(wantedParent)) return true;
            p = p.parentElement;
          }
          return false;
        }
        if (/^[a-z0-9]+$/i.test(s)) return node.tagName === s.toUpperCase();
        return false;
      };
      const visit = (cur: MockElement) => {
        for (const ch of cur.children) {
          if (selectors.some((s) => matchesOne(ch, s))) out.push(ch);
          visit(ch);
        }
      };
      visit(el);
      return out;
    },
  };

  for (const ch of childElements) {
    ch.parentElement = el;
  }

  if (opts.shadowChildren) {
    const sNodes = opts.shadowChildren.map((c) => (typeof c === 'string' ? makeText(c) : c));
    const sEls = sNodes.filter((c): c is MockElement => c.nodeType === 1);
    el.shadowRoot = { children: sEls, childNodes: sNodes };
  }

  return el;
}

function makeDoc(opts: {
  url: string;
  title: string;
  bodyChildren: MockElement[];
  selection?: string;
  dataset?: Record<string, string>;
}): MockDocument {
  const body = makeEl('body', { children: opts.bodyChildren });
  const docEl = Object.assign(makeEl('html', { children: [body] }), {
    dataset: opts.dataset || {},
  });
  const doc: MockDocument = {
    title: opts.title,
    body,
    documentElement: docEl,
    defaultView: {
      innerWidth: 1440,
      innerHeight: 900,
      location: { href: opts.url },
      getComputedStyle: (el: MockElement) => el.styleObj || {},
      getSelection: () => ({ toString: () => opts.selection || '' }),
    },
    querySelector: (sel: string) => body.querySelector(sel),
    querySelectorAll: (sel: string) => body.querySelectorAll(sel),
  };

  const attachDoc = (node: MockElement) => {
    node.ownerDocument = doc;
    for (const ch of node.children) attachDoc(ch);
    if (node.shadowRoot) {
      for (const ch of node.shadowRoot.children) attachDoc(ch);
    }
  };
  attachDoc(docEl);
  return doc;
}

test('manifest strictly removes all MAIN-world hooks and canvas-hook.js injections', () => {
  const manifest = JSON.parse(
    readFileSync(new URL('../public/manifest.json', import.meta.url), 'utf8')
  ) as { content_scripts?: Array<{ js?: string[]; world?: string; run_at?: string }> };

  const scripts = manifest.content_scripts || [];
  assert.ok(scripts.length >= 1);
  for (const cs of scripts) {
    assert.notEqual(cs.world, 'MAIN', 'Extension must never inject MAIN-world hooks');
    assert.notEqual(cs.run_at, 'document_start', 'Extension must not run document_start hooks');
    assert.ok(!(cs.js || []).includes('canvas-hook.js'), 'canvas-hook.js must be removed');
  }
});

test('domDistiller prioritizes active dialog modal over background listing page without hardcoded classes', () => {
  const bgList = makeEl('main', {
    children: [
      makeEl('h1', { children: ['推荐牛人列表'] }),
      makeEl('div', { children: ['王先生 5年 本科\n李女士 8年 硕士\n赵先生 3年 本科'] }),
    ],
  });
  const modal = makeEl('div', {
    attrs: { role: 'dialog', 'aria-modal': 'true' },
    rect: { width: 780, height: 680 },
    style: { position: 'fixed', zIndex: '100' },
    children: [
      makeEl('h1', { children: ['沈明轩'] }),
      makeEl('p', { children: ['清华大学本科 · 斯坦福大学博士 · NVIDIA Staff AI Infra Architect'] }),
      makeEl('h2', { children: ['工作经历'] }),
      makeEl('ul', {
        children: [
          makeEl('li', { children: ['NVIDIA · Staff Architect · 2021-至今 · 负责万卡集群算力调度'] }),
          makeEl('li', { children: ['Google DeepMind · Research Intern · 2019-2020'] }),
        ],
      }),
    ],
  });

  const doc = makeDoc({
    url: 'https://any-recruiting-site.example.com/list',
    title: '候选人列表',
    bodyChildren: [
      makeEl('nav', { children: ['首页 职位 消息 个人中心'] }),
      bgList,
      modal,
      makeEl('footer', { children: ['Copyright 2026'] }),
    ],
  });

  const selected = selectPrimaryContainer([doc as unknown as Document]);
  assert.equal(selected.kind, 'dialog');
  assert.equal(selected.element, modal);

  const result = distillPage(doc as unknown as Document, doc.defaultView as unknown as Window);
  assert.equal(result.containerKind, 'dialog');
  assert.equal(result.titleHeading, '沈明轩');
  assert.equal(result.readability, 'readable');
  assert.ok(result.markdown.includes('# 沈明轩'));
  assert.ok(result.markdown.includes('- NVIDIA'));
  assert.ok(!result.markdown.includes('推荐牛人列表'));
  assert.ok(!result.markdown.includes('Copyright 2026'));
});

test('domDistiller keeps visible aria-hidden spans (LinkedIn pattern), strips sr-only & display:none, and traverses Shadow DOM', () => {
  const shadowHost = makeEl('div', {
    shadowChildren: [
      makeEl('h2', { children: ['Research Experience'] }),
      makeEl('p', { children: ['Distributed LLM inference & CUDA kernel optimization.'] }),
    ],
  });

  const main = makeEl('main', {
    children: [
      makeEl('h1', { children: ['Dr. Alice Zhang'] }),
      makeEl('span', { attrs: { 'aria-hidden': 'true' }, children: ['ETH Zurich PhD in Robotics · alice.zhang@eth.ch'] }),
      makeEl('span', {
        style: { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden' },
        children: ['SR_ONLY_DUPLICATE_NOISE'],
      }),
      makeEl('div', { style: { display: 'none' }, children: ['DISPLAY NONE NOISE'] }),
      makeEl('button', { children: ['Connect'] }),
      makeEl('button', { children: ['ETH Zurich'] }),
      shadowHost,
      makeEl('section', {
        children: [
          makeEl('h2', { children: ['People also viewed'] }),
          makeEl('p', { children: ['Bob OtherCandidate · Random CTO at OtherCorp'] }),
        ],
      }),
    ],
  });

  makeDoc({
    url: 'https://people.ethz.ch/~azhang',
    title: 'Dr. Alice Zhang - ETH Zurich',
    bodyChildren: [
      makeEl('header', { children: [makeEl('nav', { children: ['Global Site Nav'] })] }),
      main,
    ],
  });

  const { markdown, firstHeading } = distillElementToMarkdown(main as unknown as Element);
  assert.equal(firstHeading, 'Dr. Alice Zhang');
  assert.ok(markdown.includes('# Dr. Alice Zhang'));
  assert.ok(markdown.includes('ETH Zurich PhD in Robotics'));
  assert.ok(markdown.includes('ETH Zurich'));
  assert.ok(markdown.includes('## Research Experience'));
  assert.ok(markdown.includes('CUDA kernel optimization'));
  assert.ok(!markdown.includes('SR_ONLY_DUPLICATE_NOISE'));
  assert.ok(!markdown.includes('DISPLAY NONE NOISE'));
  assert.ok(!markdown.includes('Bob OtherCandidate'));
});

test('domDistiller discovers fixed resume canvas modal nested inside Vue #wrap on BOSS chat page', async () => {
  const nestedModal = makeEl('div', {
    rect: { width: 820, height: 740 },
    style: { position: 'fixed', zIndex: '1002' },
    children: [
      makeEl('div', { children: ['张先生 刚刚活跃 · 沟通中'] }),
      makeEl('canvas', { width: 1400, height: 1800, rect: { width: 760, height: 680 } }),
    ],
  });
  const vueWrap = makeEl('div', {
    children: [
      makeEl('div', { children: ['沟通列表 左侧对话记录...'.repeat(20)] }),
      nestedModal,
    ],
  });
  const doc = makeDoc({
    url: 'https://www.zhipin.com/web/chat/index',
    title: 'BOSS直聘',
    bodyChildren: [vueWrap],
  });

  const extracted = await extractCandidateFromPage(
    doc as unknown as Document,
    doc.defaultView as unknown as Window
  );
  assert.equal(extracted.hasLargeCanvas, true);
  assert.equal(extracted.readability, 'visual_only');
  assert.ok(extracted.readabilityHint?.includes('OCR'));
});

test('domDistiller detects Canvas-only resumes and PUA font obfuscation cleanly without hooks', async () => {
  const canvasModal = makeEl('div', {
    attrs: { role: 'dialog' },
    rect: { width: 820, height: 700 },
    children: [
      makeEl('canvas', { width: 900, height: 1400, rect: { width: 780, height: 650 } }),
      makeEl('button', { children: ['打招呼'] }),
    ],
  });
  const docCanvas = makeDoc({
    url: 'https://www.zhipin.com/web/boss/recommend',
    title: 'BOSS直聘',
    bodyChildren: [canvasModal],
  });

  const extractedCanvas = await extractCandidateFromPage(
    docCanvas as unknown as Document,
    docCanvas.defaultView as unknown as Window
  );
  assert.equal(extractedCanvas.hasLargeCanvas, true);
  assert.equal(extractedCanvas.readability, 'visual_only');
  assert.equal(extractedCanvas.aiExtracted, false);
  assert.ok(extractedCanvas.readabilityHint?.includes('OCR'));

  const obfAssessment = assessReadability({
    markdownLength: 400,
    selectionUsed: false,
    fontObfuscationDetected: true,
    hasLargeCanvas: false,
    hasLargeResumeImage: false,
  });
  assert.equal(obfAssessment.readability, 'obfuscated');
  assert.equal(hasFontObfuscation('\uE001\uE002 岁'), true);
});

test('extractCandidateFromPage prioritizes user selection and sniffs only conservative clues at 0-token cost', async () => {
  const doc = makeDoc({
    url: 'https://github.com/lin-zhiyuan',
    title: '林致远 | GitHub',
    selection: '姓名：林致远\n电话：138-0013-8000\n邮箱：lin@tsinghua.edu.cn\n微信号：lin_ai_2026\n清华大学博士，现就职于某云厂商负责万卡算力调度。',
    bodyChildren: [makeEl('main', { children: [makeEl('h1', { children: ['无关导航'] })] })],
  });

  const res = await extractCandidateFromPage(
    doc as unknown as Document,
    doc.defaultView as unknown as Window
  );
  assert.equal(res.selectionUsed, true);
  assert.equal(res.readability, 'readable');
  assert.equal(res.name, '林致远');
  assert.equal(res.phone, '13800138000');
  assert.equal(res.email, 'lin@tsinghua.edu.cn');
  assert.equal(res.wechat, 'lin_ai_2026');
  // Complex experience arrays stay empty until user triggers semi-auto AI extraction
  assert.deepEqual(res.work_experience, []);
  assert.equal(res.aiExtracted, false);
});

test('minimal parsers helpers sanitize names, contacts, and duplicate lines reliably', () => {
  assert.equal(stripCandidateNameNoise('(2) 沈明轩 (Mingxuan Shen) | LinkedIn'), '沈明轩');
  assert.equal(stripCandidateNameNoise('BOSS直聘'), '');
  assert.equal(stripCandidateNameNoise('People also viewed'), '');
  assert.equal(parsePhone('联系电话 139 1234 5678'), '13912345678');
  assert.equal(parseEmail('Email: test.user@mit.edu'), 'test.user@mit.edu');
  assert.equal(parseWechat('微信：headhunter_01'), 'headhunter_01');
  assert.equal(dedupeConsecutiveLines('Line A\nLine A\nLine B\n\n\nLine B'), 'Line A\nLine B\n\nLine B');
});

test('domDistiller extracts selectable BOSS PDF.js .textLayer and ignores rotated watermarks and canvas', async () => {
  const pdfViewer = makeEl('div', {
    attrs: { class: 'bzl-office-pdf' },
    children: [
      makeEl('canvas', { width: 1200, height: 1600, rect: { width: 800, height: 1100 } }),
      makeEl('div', {
        attrs: { class: 'textLayer' },
        children: [
          makeEl('span', { rect: { width: 80, height: 18, top: 40, left: 40 }, children: ['王泽宇'] }),
          makeEl('span', { rect: { width: 300, height: 14, top: 70, left: 40 }, children: ['清华大学 博士 计算机科学与技术'] }),
          makeEl('span', { rect: { width: 320, height: 14, top: 100, left: 40 }, children: ['现任职：华为诺亚方舟实验室 6年工作经验'] }),
          makeEl('span', { rect: { width: 340, height: 14, top: 130, left: 40 }, children: ['海外科研4年 · 期望薪资 90-120万 · 电话 13800138888'] }),
          makeEl('span', { rect: { width: 360, height: 14, top: 160, left: 40 }, children: ['工作经历：负责大模型推理加速与分布式算力调度系统研发，发表顶会论文 8 篇。'] }),
          makeEl('span', {
            rect: { width: 200, height: 20, top: 200, left: 100 },
            style: { transform: 'matrix(0.7, -0.7, 0.7, 0.7, 0, 0)' },
            children: ['BOSS直聘水印勿传'],
          }),
        ],
      }),
    ],
  });

  const doc = makeDoc({
    url: 'https://www.zhipin.com/web/chat/index',
    title: 'BOSS直聘',
    bodyChildren: [pdfViewer],
  });

  const result = distillPage(doc as unknown as Document, doc.defaultView as unknown as Window);
  assert.equal(result.containerKind, 'pdf_text');
  assert.equal(result.readability, 'readable');
  assert.equal(result.hasLargeCanvas, false);
  assert.ok(result.markdown.includes('王泽宇'));
  assert.ok(result.markdown.includes('华为诺亚方舟实验室'));
  assert.ok(!result.markdown.includes('BOSS直聘水印勿传'));

  const extracted = await extractCandidateFromPage(
    doc as unknown as Document,
    doc.defaultView as unknown as Window
  );
  assert.equal(extracted.name, '王泽宇');
  assert.equal(extracted.degree, '博士');
  assert.ok(extracted.university.includes('清华大学'));
  assert.equal(extracted.work_years, 6);
  assert.equal(extracted.overseas_years, 4);
  assert.equal(extracted.expected_salary, '90-120万/年');
  assert.equal(extracted.phone, '13800138888');
});
