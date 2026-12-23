import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAiExtractToCandidate,
  buildCapturePayload,
  buildRadarPayload,
  createConflictState,
  isCandidateDirty,
  normalizeCaptureResponse,
  normalizeRadarResponse,
  resolveKnownCandidateId,
  summarizeTrafficLight,
} from '../src/shared/state.ts';
import {
  apiCapture,
  apiExtract,
  apiOutreach,
  apiPing,
  apiRadar,
  workbenchRequest,
  type FetchLike,
} from '../src/background/api.ts';
import type {
  AiExtractResponse,
  CaptureResponse,
  ExtractedCandidate,
  RadarResponse,
} from '../src/shared/types.ts';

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
  work_experience: [
    { company: '某头部研究院', title: '高级研究员', start_date: '2021-03', end_date: '至今' },
  ],
  education_history: [
    { degree: '博士', school: '清华大学', major: '计算机科学与技术', start_year: 2014, end_year: 2019 },
  ],
  project_experience: [
    { name: '具身智能平台', role: '项目负责人', start_date: '2022-01', end_date: '至今', description: '负责整体架构' },
  ],
  raw_text: '张博士，清华大学博士，海外3年工作经验...',
  selectionUsed: false,
  fontObfuscationDetected: false,
  readability: 'readable',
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
  assert.deepEqual(structuredReq.data?.work_experience, SAMPLE_CANDIDATE.work_experience);
  assert.deepEqual(structuredReq.data?.education_history, SAMPLE_CANDIDATE.education_history);
  assert.deepEqual(structuredReq.data?.project_experience, SAMPLE_CANDIDATE.project_experience);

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

test('normalizeRadarResponse adapts server nested dedup matches and directions field', () => {
  const radar = normalizeRadarResponse({
    status: 'existing',
    dedup: {
      exactMatches: [
        {
          candidate: {
            id: 12,
            name: '张博士',
            status: '沟通中',
            current_company: '某头部研究院',
            university: '清华大学',
          },
          confidence: 'high',
          reasons: ['手机号一致', '姓名一致'],
          last_activity_at: '2026-11-01 10:00:00',
          last_activity_summary: '已电话沟通',
        },
      ],
      possibleMatches: [],
    },
    collisions: [
      {
        candidate_id: 12,
        demand_id: 5,
        group_name: '航天科技集团',
        company_name: '某研究院',
        stage: '已淘汰',
        updated_at: '2026-10-01 12:00:00',
      },
    ],
    topMatches: [
      {
        demand_id: 5,
        group_name: '航天科技集团',
        company_name: '某研究院',
        directions: 'AI算法 / 多模态',
        priority: '重点关注',
        score: 88,
        hardPass: true,
        hardFails: [],
        reasons: ['博士'],
        is_confidential: true,
        no_ai_comment: false,
        alreadyRecommendedStage: null,
      },
    ],
  });

  assert.ok(radar);
  assert.equal(radar.dedup.exactMatches[0].id, 12);
  assert.equal(radar.dedup.exactMatches[0].name, '张博士');
  assert.equal(radar.dedup.exactMatches[0].status, '沟通中');
  assert.equal(radar.dedup.exactMatches[0].matchReason, '手机号一致；姓名一致');
  assert.equal(radar.dedup.exactMatches[0].last_activity_summary, '已电话沟通');
  assert.equal(radar.collisions[0].direction, '');
  assert.equal(radar.topMatches[0].direction, 'AI算法 / 多模态');
  assert.deepEqual(radar.topMatches[0].hardFails, []);
  assert.equal(summarizeTrafficLight(radar).tone, 'red');
});

test('normalizeCaptureResponse adapts nested dedup matches and keeps parsedData for conflict resolution', () => {
  const normalized = normalizeCaptureResponse({
    action: 'duplicate_warning',
    candidate: null,
    parsedData: { name: '张博士', highest_degree: '博士', raw_resume_text: '原始简历正文' },
    dedup: {
      exactMatches: [
        {
          candidate: { id: 88, name: '张博士', status: '已触达' },
          confidence: 'high',
          reasons: ['手机号一致'],
        },
      ],
      possibleMatches: [],
    },
    checkinUpdated: false,
    outreach: null,
  });

  assert.ok(normalized);
  assert.equal(normalized.dedup?.exactMatches[0].id, 88);
  assert.equal(normalized.dedup?.exactMatches[0].name, '张博士');

  const conflict = createConflictState(normalized, 'text', 7);
  assert.ok(conflict);
  assert.equal(conflict.selectedMergeId, 88);
  assert.equal(conflict.pendingParsedData?.name, '张博士');
});

test('buildCapturePayload merges preparsed AI data without re-sending text for reparse', () => {
  const req = buildCapturePayload({
    mode: 'structured',
    candidate: { ...SAMPLE_CANDIDATE, current_title: '', email: '' },
    autoCheckin: true,
    onDuplicate: 'merge',
    mergeTargetId: 88,
    parsedDataOverride: {
      name: 'AI 解析姓名',
      current_title: 'AI 首席科学家',
      highest_degree: '博士',
      expected_salary_min: 80,
      raw_resume_text: '原始简历正文',
    },
  });

  assert.equal(req.mode, 'structured');
  assert.equal(req.data?.name, '张博士'); // non-empty current form value overrides parsed data
  assert.equal(req.data?.current_title, 'AI 首席科学家'); // empty current field keeps parsed value
  assert.equal(req.data?.expected_salary_min, 80);
  assert.equal(req.data?.raw_resume_text, '原始简历正文');
  assert.equal(req.raw_text, undefined);
});

test('background API client rejects non-JSON or empty 200 responses and maps aborts to TIMEOUT', async () => {
  const htmlFetch: FetchLike = async () =>
    new Response('<html>bad gateway</html>', { status: 200, headers: { 'Content-Type': 'text/html' } });
  const badHtml = await apiRadar({ apiBase: 'http://127.0.0.1:3888', token: 't' }, { name: 'A' }, htmlFetch);
  assert.equal(badHtml.ok, false);
  if (!badHtml.ok) {
    assert.equal(badHtml.code, 'HTTP_ERROR');
    assert.ok(badHtml.error.includes('JSON'));
  }

  const emptyFetch: FetchLike = async () => new Response('', { status: 200 });
  const emptyRes = await apiPing({ apiBase: 'http://127.0.0.1:3888', token: 't' }, emptyFetch);
  assert.equal(emptyRes.ok, false);

  const abortableFetch: FetchLike = (_input, init) =>
    new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => {
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      });
    });
  const timedOut = await workbenchRequest({
    method: 'GET',
    path: '/api/extension/ping',
    timeoutMs: 20,
    config: { apiBase: 'http://127.0.0.1:3888', token: 't' },
    fetchImpl: abortableFetch,
  });
  assert.equal(timedOut.ok, false);
  if (!timedOut.ok) {
    assert.equal(timedOut.code, 'TIMEOUT');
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

test('apiExtract and applyAiExtractToCandidate populate full preview fields from backend AI response', async () => {
  const mockResp: AiExtractResponse = {
    extracted: {
      name: '沈明轩',
      degree: '博士',
      highest_degree: '博士',
      university: 'Stanford University / 清华大学',
      school_tags: ['QS50', 'C9', '985', '海外高校'],
      current_company: 'NVIDIA',
      current_title: 'Staff AI Infra Architect',
      work_years: 6,
      overseas_years: 5,
      age: 33,
      birth_year: 1993,
      gender: '男',
      expected_salary: '120-150万/年',
      expected_salary_min: 120,
      expected_salary_max: 150,
      expected_salary_text: '120-150万/年',
      talent_types: ['CC', 'BSH'],
      location: 'Santa Clara, CA',
      phone: '',
      email: 'mshen@stanford.edu',
      wechat: '',
      skills: ['CUDA', '分布式训练', '算力调度'],
      summary: '斯坦福博士，NVIDIA 核心算力架构师。',
      work_experience: [
        { company: 'NVIDIA', title: 'Staff AI Infra Architect', start_date: '2021-06', end_date: '至今', description: '主导万卡训练调度系统' },
      ],
      education_history: [
        { degree: '博士', school: 'Stanford University', major: 'CS', start_year: 2016, end_year: 2021 },
      ],
      project_experience: [
        { name: 'Megatron-Scale', role: 'Tech Lead', start_date: '2022-01', end_date: '2025-12', description: '千亿模型并行优化' },
      ],
    },
    radar: {
      status: 'new',
      dedup: { exactMatches: [], possibleMatches: [] },
      collisions: [],
      topMatches: [],
    },
    usedAI: true,
    providerName: 'MiniMax（国内站）',
    latencyMs: 2450,
  };

  let sentBody = '';
  const fetchMock: FetchLike = async (input, init) => {
    assert.ok(input.endsWith('/api/extension/extract'));
    sentBody = String(init?.body || '');
    return new Response(JSON.stringify(mockResp), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  const apiRes = await apiExtract(
    { apiBase: 'http://127.0.0.1:3888', token: 'tok' },
    { mode: 'screenshot', imageDataUrls: ['data:image/png;base64,AAA', 'data:image/png;base64,BBB'] },
    fetchMock
  );
  assert.equal(apiRes.ok, true);
  assert.ok(sentBody.includes('imageDataUrls'));

  if (apiRes.ok) {
    const merged = applyAiExtractToCandidate(
      { ...SAMPLE_CANDIDATE, name: '', university: '', work_experience: [] },
      apiRes.data
    );
    assert.equal(merged.name, '沈明轩');
    assert.equal(merged.aiExtracted, true);
    assert.deepEqual(merged.school_tags, ['QS50', 'C9', '985', '海外高校']);
    assert.equal(merged.work_experience?.length, 1);
    assert.equal(merged.education_history?.length, 1);
    assert.equal(merged.project_experience?.length, 1);
  }
});
