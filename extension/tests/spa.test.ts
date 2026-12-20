import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computePageFingerprint,
  createSpaMonitor,
  type PageFingerprintInput,
} from '../src/content/spaMonitor.ts';
import type { PageProfileChangedEvent } from '../src/shared/types.ts';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('computePageFingerprint strips zero-width chars and whitespace jitter', () => {
  const cleanFp = computePageFingerprint({
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=new',
    title: '沈明轩 (Mingxuan Shen) | LinkedIn',
    headingText: '沈明轩 (Mingxuan Shen)',
    subHeadingText: 'Staff AI Infra @ NVIDIA',
    mockProfile: 'new',
  });

  const noisyFp = computePageFingerprint({
    url: '  http://127.0.0.1:3888/mock-linkedin.html?profile=new ',
    title: '\uFEFF沈明轩\u200B (Mingxuan   Shen) | LinkedIn\n',
    headingText: '沈明轩\u200B (Mingxuan Shen) ',
    subHeadingText: 'Staff AI Infra  @  NVIDIA',
    mockProfile: 'new',
  });

  assert.equal(cleanFp, noisyFp);

  const differentFp = computePageFingerprint({
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=existing',
    title: '林知夏 | LinkedIn',
    headingText: '林知夏',
    subHeadingText: 'Principal Scientist @ Meta',
    mockProfile: 'existing',
  });

  assert.notEqual(cleanFp, differentFp);
});

test('createSpaMonitor deduplicates unchanged page mutations and emits nothing', async () => {
  const snapshot: PageFingerprintInput = {
    url: 'https://www.zhipin.com/web/boss/recommend',
    title: 'BOSS直聘',
    headingText: '陈先生',
    subHeadingText: '35岁 | 博士 | 华为',
  };

  const events: PageProfileChangedEvent[] = [];
  const monitor = createSpaMonitor({
    getSnapshot: () => snapshot,
    onChange: (ev) => events.push(ev),
    debounceMs: 30,
    maxWaitMs: 120,
  });

  monitor.schedule('dom_mutation');
  monitor.schedule('dom_mutation');
  await sleep(60);

  assert.equal(events.length, 0);
  monitor.dispose();
});

test('createSpaMonitor debounces rapid SPA profile switches into one PAGE_PROFILE_CHANGED event', async () => {
  let current: PageFingerprintInput = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=new',
    title: '沈明轩 | LinkedIn',
    headingText: '沈明轩',
    subHeadingText: 'NVIDIA',
    mockProfile: 'new',
  };

  const events: PageProfileChangedEvent[] = [];
  const monitor = createSpaMonitor({
    getSnapshot: () => current,
    onChange: (ev) => events.push(ev),
    debounceMs: 40,
    maxWaitMs: 200,
  });

  // Rapid intermediate transitions (simulate SPA click -> DOM hydration -> URL pushState)
  current = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=existing',
    title: 'Loading...',
    headingText: '',
    subHeadingText: '',
    mockProfile: 'existing',
  };
  monitor.schedule('mock_switch');

  await sleep(15);

  current = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=existing',
    title: '林知夏 | LinkedIn',
    headingText: '林知夏',
    subHeadingText: 'Principal Scientist @ Meta',
    mockProfile: 'existing',
  };
  monitor.schedule('dom_mutation');

  await sleep(70);

  assert.equal(events.length, 1);
  assert.equal(events[0].type, 'PAGE_PROFILE_CHANGED');
  assert.equal(events[0].reason, 'mock_switch');
  assert.equal(events[0].title, '林知夏 | LinkedIn');
  assert.ok(events[0].fingerprint.includes('林知夏'));

  // Scheduling again with same profile must NOT emit again
  monitor.schedule('popstate');
  await sleep(70);
  assert.equal(events.length, 1);

  monitor.dispose();
});

test('createSpaMonitor resets change reason after evaluation and syncBaseline', async () => {
  let current: PageFingerprintInput = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=new',
    title: '沈明轩 | LinkedIn',
    headingText: '沈明轩',
    mockProfile: 'new',
  };
  const events: PageProfileChangedEvent[] = [];
  const monitor = createSpaMonitor({
    getSnapshot: () => current,
    onChange: (ev) => events.push(ev),
    debounceMs: 25,
    maxWaitMs: 120,
  });

  current = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=existing',
    title: '林知夏 | LinkedIn',
    headingText: '林知夏',
    mockProfile: 'existing',
  };
  monitor.schedule('mock_switch');
  await sleep(50);
  assert.equal(events.length, 1);
  assert.equal(events[0].reason, 'mock_switch');

  current = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=exec',
    title: '周明远 | LinkedIn',
    headingText: '周明远',
    mockProfile: 'exec',
  };
  monitor.schedule('dom_mutation');
  await sleep(50);
  assert.equal(events.length, 2);
  assert.equal(events[1].reason, 'dom_mutation');

  current = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=exec',
    title: '周明远 | LinkedIn',
    headingText: '周明远',
    mockProfile: 'exec',
  };
  monitor.schedule('popstate');
  monitor.syncBaseline(current);
  current = {
    url: 'http://127.0.0.1:3888/mock-linkedin.html?profile=next',
    title: '陈思远 | LinkedIn',
    headingText: '陈思远',
    mockProfile: 'next',
  };
  monitor.schedule('dom_mutation');
  await sleep(50);
  assert.equal(events.length, 3);
  assert.equal(events[2].reason, 'dom_mutation');
  monitor.dispose();
});

test('createSpaMonitor.syncBaseline prevents redundant broadcast after manual extract', async () => {
  let current: PageFingerprintInput = {
    url: 'https://www.linkedin.com/in/candidate-a/',
    title: 'Alice | LinkedIn',
    headingText: 'Alice',
  };

  const events: PageProfileChangedEvent[] = [];
  const monitor = createSpaMonitor({
    getSnapshot: () => current,
    onChange: (ev) => events.push(ev),
    debounceMs: 30,
  });

  current = {
    url: 'https://www.linkedin.com/in/candidate-b/',
    title: 'Bob | LinkedIn',
    headingText: 'Bob',
  };
  monitor.schedule('popstate');
  // Manual EXTRACT_PAGE happens before debounce fires
  monitor.syncBaseline(current);

  await sleep(60);
  assert.equal(events.length, 0);
  assert.equal(monitor.getLastFingerprint(), computePageFingerprint(current));

  monitor.dispose();
});
