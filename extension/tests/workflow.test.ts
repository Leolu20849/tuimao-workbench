import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCapturePayload,
  buildRadarPayload,
  createConflictState,
  isCandidateDirty,
  resolveKnownCandidateId,
  summarizeTrafficLight,
} from '../src/shared/state.ts';
import { apiCapture, apiOutreach, apiPing, apiRadar, type FetchLike } from '../src/background/api.ts';
import type { CaptureResponse, ExtractedCandidate, RadarResponse } from '../src/shared/types.ts';

const SAMPLE_CANDIDATE: ExtractedCandidate = {
  url: 'https://www.zhipin.com/web/boss/recommend',
  source: 'BOSS直聘',
  channel: 'boss',
  siteId: 'boss',
  siteLabel: 'BOSS直聘',
  name: '张博士',
  phone: '13900001111',
  email: 'zhang@example.com',
  wechat: 'zhang_phd',
  university: '清华大学',
  current_company: '某头部研究院',
  current_title: '高级研究员',
  degree: '博士',
  work_years: 7,
  overseas_years: 3,
  age: 34,
  expected_salary: '80-100万',
  location: '北京',
  summary: '大模型与具身智能方向',
  raw_text: '张博士，清华大学博士，海外3年工作经验...',
  selectionUsed: false,
  fontObfuscationDetected: false,
  extractedAt: 1700000000000,
};

test('summarizeTrafficLight classifies green, yellow, and red collision states accurately', () => {
  const greenRadar: RadarResponse = {
    status: 'new',
    dedup: { exactMatches: [], possibleMatches: [] },
    collisions: [],
    topMatches: [],
  };
  assert.equal(summarizeTrafficLight(greenRadar).tone, 'green');

  const yellowRadar: RadarResponse = {
    status: 'existing',
    dedup: {
      exactMatches: [
        { id: 12, name: '张博士', status: '沟通中', current_company: '某头部研究院', matchReason: '手机号一致' },
      ],
      possibleMatches: [],
    },
    collisions: [],
    topMatches: [],
  };
  const yellow = summarizeTrafficLight(yellowRadar);
  assert.equal(yellow.tone, 'yellow');
  assert.equal(yellow.primaryMatch?.id, 12);

  const redRadar: RadarResponse = {
    status: 'collision',
    dedup: { exactMatches: yellowRadar.dedup.exactMatches, possibleMatches: [] },
    collisions: [
      {
        candidate_id: 12,
        demand_id: 5,
        group_name: '航天科技集团',
        company_name: '某研究院',
        direction: 'AI算法',
        stage: '已淘汰',
        updated_at: '2026-10-01 12:00:00',
      },
    ],
    topMatches: [],
  };
  const red = summarizeTrafficLight(redRadar);
  assert.equal(red.tone, 'red');
  assert.equal(red.collisionCount, 1);
});

test('buildRadarPayload and buildCapturePayload build protocol-compliant payloads', () => {
  const radarReq = buildRadarPayload(SAMPLE_CANDIDATE);
  assert.equal(radarReq.name, '张博士');
  assert.equal(radarReq.degree, '博士');
  assert.equal(radarReq.overseas_years, 3);

  const structuredReq = buildCapturePayload({
    mode: 'structured',
    candidate: SAMPLE_CANDIDATE,
    autoCheckin: true,
    onDuplicate: 'warn',
    generateOutreachForDemandId: 9,
  });
  assert.equal(structuredReq.mode, 'structured');
  assert.equal(structuredReq.channel, 'boss');
  assert.equal(structuredReq.autoCheckin, true);
  assert.equal(structuredReq.generateOutreachForDemandId, 9);
  assert.equal(structuredReq.data?.degree, '博士');
  assert.equal(structuredReq.data?.highest_degree, '博士');

  const shotReq = buildCapturePayload({
    mode: 'screenshot',
    candidate: SAMPLE_CANDIDATE,
    autoCheckin: false,
    onDuplicate: 'merge',
    mergeTargetId: 42,
    imageDataUrl: 'data:image/png;base64,AAAA',
  });
  assert.equal(shotReq.mode, 'screenshot');
  assert.equal(shotReq.imageDataUrl, 'data:image/png;base64,AAAA');
  assert.equal(shotReq.mergeTargetId, 42);
  assert.equal(shotReq.onDuplicate, 'merge');
});

test('createConflictState and resolveKnownCandidateId manage duplicate conflict flow', () => {
  const dupResponse: CaptureResponse = {
    action: 'duplicate_warning',
    candidate: null,
    dedup: {
      exactMatches: [{ id: 88, name: '张博士', status: '已触达' }],
      possibleMatches: [{ id: 99, name: '张某', status: '新入库' }],
    },
    checkinUpdated: false,
    outreach: null,
  };

  const conflict = createConflictState(dupResponse, 'text', 7);
  assert.ok(conflict);
  assert.equal(conflict.selectedMergeId, 88);
  assert.equal(conflict.pendingDemandId, 7);
  assert.equal(conflict.pendingMode, 'text');

  const createdResponse: CaptureResponse = {
    action: 'created',
    candidate: { id: 101, name: '张博士' },
    checkinUpdated: true,
    outreach: null,
  };
  assert.equal(createConflictState(createdResponse, 'structured'), null);
  assert.equal(resolveKnownCandidateId(101, null), 101);
  assert.equal(
    resolveKnownCandidateId(null, {
      status: 'existing',
      dedup: { exactMatches: [{ id: 88, name: '张博士', status: '沟通中' }], possibleMatches: [] },
      collisions: [],
      topMatches: [],
    }),
    88
  );
});

test('background API client injects X-Workbench-Token and handles 200 / 401 / network errors', async () => {
  let capturedUrl = '';
  let capturedToken = '';
  let capturedMethod = '';

  const okFetch: FetchLike = async (input, init) => {
    capturedUrl = input;
    capturedMethod = init?.method || '';
    const hdrs = (init?.headers || {}) as Record<string, string>;
    capturedToken = hdrs['X-Workbench-Token'] || '';
    return new Response(JSON.stringify({ ok: true, version: '2.0.0', appName: '腿毛工作台' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const ping = await apiPing({ apiBase: 'http://127.0.0.1:3888/', token: 'secret-token' }, okFetch);
  assert.equal(ping.ok, true);
  assert.equal(capturedUrl, 'http://127.0.0.1:3888/api/extension/ping');
  assert.equal(capturedMethod, 'GET');
  assert.equal(capturedToken, 'secret-token');

  const unauthFetch: FetchLike = async () =>
    new Response(JSON.stringify({ error: 'Token 校验失败' }), { status: 401 });
  const radarUnauth = await apiRadar({ apiBase: 'http://127.0.0.1:3888', token: 'bad' }, { name: 'A' }, unauthFetch);
  assert.equal(radarUnauth.ok, false);
  if (!radarUnauth.ok) {
    assert.equal(radarUnauth.code, 'UNAUTHORIZED');
    assert.equal(radarUnauth.status, 401);
  }

  const netFailFetch: FetchLike = async () => {
    throw new TypeError('fetch failed');
  };
  const capNetFail = await apiCapture(
    { apiBase: 'http://127.0.0.1:3888', token: 't' },
    { mode: 'structured' },
    netFailFetch
  );
  assert.equal(capNetFail.ok, false);
  if (!capNetFail.ok) {
    assert.equal(capNetFail.code, 'NETWORK');
    assert.ok(capNetFail.error.includes('127.0.0.1:3888'));
  }

  const outreachFetch: FetchLike = async () =>
    new Response(
      JSON.stringify({ script: '您好，这边有一个保密重点研发岗位...', is_confidential: true, no_ai_comment: false }),
      { status: 200 }
    );
  const outreachRes = await apiOutreach(
    { apiBase: 'http://127.0.0.1:3888', token: 't' },
    { candidateId: 12, demandId: 3 },
    outreachFetch
  );
  assert.equal(outreachRes.ok, true);
  if (outreachRes.ok) {
    assert.equal(outreachRes.data.is_confidential, true);
    assert.ok(outreachRes.data.script.includes('保密'));
  }
});

test('isCandidateDirty tracks manual candidate edits and resets cleanly', () => {
  const original: ExtractedCandidate = { ...SAMPLE_CANDIDATE };
  const unchanged: ExtractedCandidate = { ...SAMPLE_CANDIDATE, extractedAt: original.extractedAt + 500 };
  assert.equal(isCandidateDirty(original, unchanged), false);

  const edited: ExtractedCandidate = { ...original, current_title: '首席科学家', work_years: 9 };
  assert.equal(isCandidateDirty(original, edited), true);

  const reset: ExtractedCandidate = { ...original };
  assert.equal(isCandidateDirty(original, reset), false);
});
