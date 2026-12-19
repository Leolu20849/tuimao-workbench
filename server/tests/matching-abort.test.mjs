import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-match-abort-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const { callSpecificProvider } = await import('../dist/services/llm.js');
const { matchCandidatesForDemand, matchDemandsForCandidate } = await import('../dist/services/matcher.js');

initDatabase();
db.prepare("UPDATE model_providers SET api_key = ''").run();

const app = createApp(0);
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const BASE = `http://127.0.0.1:${port}`;

// Seed 1 demand and 2 candidates (1 passing hard rules, 1 failing age hard rule)
const demInfo = db
  .prepare(`
    INSERT INTO demands (
      category, group_name, company_name, priority, directions, requirements, location,
      max_age, min_degree, school_requirement, is_confidential, no_ai_comment
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  .run(
    'special',
    '央企智算集团',
    '核心算力研究院',
    '重点关注',
    '大模型推理优化 / 算力调度 / 分布式系统',
    '博士，38岁以内，QS前100或985，熟悉CUDA与大模型训练推理',
    '北京',
    38,
    '博士',
    'QS前100 / 985',
    0,
    0
  );
const demandId = Number(demInfo.lastInsertRowid);

const candPassInfo = db
  .prepare(`
    INSERT INTO candidates (
      name, status, highest_degree, university, school_tags, age, work_years, overseas_years,
      current_company, current_title, location, skills, summary
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `)
  .run(
    '张明哲',
    '沟通中',
    '博士',
    '清华大学',
    JSON.stringify(['C9', '985', '211']),
    32,
    5,
    2,
    '某头部AI实验室',
    '推理架构师',
    '北京',
    JSON.stringify(['大模型', 'CUDA', '推理优化', '分布式系统']),
    '专注大模型推理优化与算力集群调度，发表多篇顶会论文。'
  );
const candPassId = Number(candPassInfo.lastInsertRowid);

db.prepare(`
  INSERT INTO candidates (
    name, status, highest_degree, university, school_tags, age, work_years, overseas_years,
    current_company, current_title, location, skills, summary
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
`).run(
  '李超龄',
  '沟通中',
  '硕士',
  '普通高校',
  JSON.stringify([]),
  48,
  20,
  0,
  '传统软件公司',
  '项目经理',
  '上海',
  JSON.stringify(['项目管理']),
  '传统信息化交付经验。'
);

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function apiFetch(urlPath, opts = {}) {
  const res = await fetch(`${BASE}${urlPath}`, {
    ...opts,
    headers: {
      'X-Workbench-Client': 'local-ui',
      ...(opts.headers || {}),
    },
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text };
}

test('Matching-1: 本地规则匹配接口正常返回 hardPassCount / scannedCount 且不会被 POST body close 误中止', async () => {
  db.prepare("UPDATE model_providers SET api_key = ''").run();

  const demRes = await apiFetch(`/api/matching/demand/${demandId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ includeRecommended: false }),
  });
  assert.equal(demRes.status, 200);
  assert.equal(demRes.json.mode, 'local_rules');
  assert.equal(demRes.json.scannedCount, 2);
  assert.equal(demRes.json.hardPassCount, 1);
  assert.equal(demRes.json.excludedCount, 0);
  assert.ok(Array.isArray(demRes.json.results) && demRes.json.results.length === 2);
  assert.equal(demRes.json.results[0].candidate_id, candPassId);
  assert.equal(demRes.json.results[0].hard_pass, true);

  const candRes = await apiFetch(`/api/matching/candidate/${candPassId}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ includeRecommended: false }),
  });
  assert.equal(candRes.status, 200);
  assert.equal(candRes.json.mode, 'local_rules');
  assert.equal(candRes.json.scannedCount, 1);
  assert.equal(candRes.json.hardPassCount, 1);
  assert.equal(candRes.json.results.length, 1);
  assert.equal(candRes.json.results[0].demand_id, demandId);
});

test('Matching-2: AI 匹配接口正常完成并透传上游响应，客户端中断时立即中止上游 LLM 请求', async () => {
  let upstreamMode = 'fast';
  let upstreamRequestCount = 0;
  let upstreamAbortedCount = 0;
  let releaseSlowRequest = null;

  const mockLlmServer = http.createServer((req, res) => {
    upstreamRequestCount++;
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      if (upstreamMode === 'fast') {
        const isDemandMode = body.includes('candidate_id');
        const payload = isDemandMode
          ? [{ candidate_id: candPassId, score: 94, reason: '清华博士，深度匹配算力调度与大模型推理', risks: [] }]
          : [{ demand_id: demandId, score: 92, reason: '央企智算研究院与推理架构背景高度契合', risks: [] }];
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify(payload) } }],
            usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
          })
        );
        return;
      }

      // Slow mode: hold connection open until client aborts or timeout
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: '[]' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
          })
        );
      }, 15_000);

      res.on('close', () => {
        if (!res.writableEnded && !settled) {
          settled = true;
          clearTimeout(timer);
          upstreamAbortedCount++;
          releaseSlowRequest?.();
        }
      });
    });
  });

  await new Promise((resolve) => mockLlmServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockLlmServer.address().port;

  const providerId = 'test_mock_llm_abort';
  db.prepare(`
    INSERT OR REPLACE INTO model_providers (
      id, name, vendor, base_url, api_key, model_name, supports_vision, enabled, is_default_text, is_default_vision, extra_headers
    ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, 1, 0, '{}')
  `).run(providerId, 'MockAbortLLM', 'openai', `http://127.0.0.1:${mockPort}/v1`, 'sk-test-key', 'mock-model');
  db.prepare("UPDATE model_providers SET is_default_text = 0 WHERE id != ?").run(providerId);

  try {
    // 1. Fast AI demand-to-candidates match succeeds
    upstreamMode = 'fast';
    const aiDem = await apiFetch(`/api/matching/demand/${demandId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeRecommended: false }),
    });
    assert.equal(aiDem.status, 200);
    assert.equal(aiDem.json.mode, 'ai');
    assert.equal(aiDem.json.providerName, 'MockAbortLLM');
    assert.equal(aiDem.json.hardPassCount, 1);
    assert.equal(aiDem.json.results.length, 1);
    assert.equal(aiDem.json.results[0].score, 94);

    // 2. Fast AI candidate-to-demands match succeeds
    const aiCand = await apiFetch(`/api/matching/candidate/${candPassId}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeRecommended: false }),
    });
    assert.equal(aiCand.status, 200);
    assert.equal(aiCand.json.mode, 'ai');
    assert.equal(aiCand.json.results[0].score, 92);

    // 3. Slow AI demand match -> client aborts after 120ms -> upstream LLM connection must be aborted immediately
    upstreamMode = 'slow';
    const upstreamClosedPromise = new Promise((resolve) => {
      releaseSlowRequest = resolve;
    });
    const ac = new AbortController();
    const abortTimer = setTimeout(() => ac.abort(), 120);
    const startTs = Date.now();
    await assert.rejects(
      () =>
        fetch(`${BASE}/api/matching/demand/${demandId}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Workbench-Client': 'local-ui',
          },
          body: JSON.stringify({ includeRecommended: false }),
          signal: ac.signal,
        }),
      (err) => err?.name === 'AbortError'
    );
    clearTimeout(abortTimer);

    await Promise.race([
      upstreamClosedPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error('上游 LLM 连接未在客户端中断后及时中止')), 3000)),
    ]);
    const abortElapsed = Date.now() - startTs;
    assert.ok(abortElapsed < 3000, `客户端取消应在 3 秒内中止上游 LLM，实际耗时 ${abortElapsed}ms`);
    assert.equal(upstreamAbortedCount, 1, '上游 LLM 应收到 1 次主动中断关闭');
    assert.equal(upstreamRequestCount, 3);

    // 4. Direct service-level pre-aborted signal rejects immediately without calling upstream LLM
    const preAc = new AbortController();
    preAc.abort();
    await assert.rejects(
      () => matchCandidatesForDemand(demandId, { signal: preAc.signal }),
      (err) => err?.name === 'AbortError'
    );
    await assert.rejects(
      () => matchDemandsForCandidate(candPassId, { signal: preAc.signal }),
      (err) => err?.name === 'AbortError'
    );
    assert.equal(upstreamRequestCount, 3, '预取消信号不应发出任何上游 LLM 请求');
  } finally {
    db.prepare('DELETE FROM model_providers WHERE id = ?').run(providerId);
    db.prepare("UPDATE model_providers SET api_key = ''").run();
    await new Promise((resolve) => mockLlmServer.close(resolve));
  }
});

test('Matching-3: callSpecificProvider 在重试退避期间收到 AbortSignal 立即终止且不再重试', async () => {
  let calls = 0;
  const mockRetryServer = http.createServer((_req, res) => {
    calls++;
    res.writeHead(503, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: { message: 'Service Unavailable' } }));
  });
  await new Promise((resolve) => mockRetryServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockRetryServer.address().port;

  try {
    const provider = {
      id: 'retry_abort_test',
      name: 'RetryAbortTest',
      vendor: 'openai',
      base_url: `http://127.0.0.1:${mockPort}/v1`,
      api_key: 'sk-test-retry',
      model_name: 'mock-retry',
      supports_vision: 0,
      enabled: 1,
      is_default_text: 0,
      is_default_vision: 0,
      extra_headers: '{}',
    };

    const ac = new AbortController();
    setTimeout(() => ac.abort(), 120);
    const startTs = Date.now();
    await assert.rejects(
      () =>
        callSpecificProvider(provider, {
          messages: [{ role: 'user', content: 'ping' }],
          retryDelaysMs: [4000, 4000],
          signal: ac.signal,
          scene: 'matching',
        }),
      (err) => err?.name === 'AbortError'
    );
    const elapsed = Date.now() - startTs;
    assert.equal(calls, 1, '取消后不应继续发起第 2 次重试');
    assert.ok(elapsed < 1500, `应在退避期间立即退出，实际耗时 ${elapsed}ms`);
  } finally {
    await new Promise((resolve) => mockRetryServer.close(resolve));
  }
});
