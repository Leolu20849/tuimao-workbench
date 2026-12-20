import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

// Isolate workspace data directory before loading server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-hardening-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase, UPLOADS_DIR } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const { callLLMStream, extractJsonFromText, getActiveProvider } = await import('../dist/services/llm.js');
const { normalizePriority, extractHardRulesFromText } = await import('../dist/services/parser.js');
const {
  isValidHttpUrl,
  parseBooleanInput,
  toFlag,
  toNullableNumber,
  toText,
} = await import('../dist/utils/validate.js');

initDatabase();
db.prepare("UPDATE model_providers SET api_key = ''").run();

const app = createApp(0);
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const BASE = `http://127.0.0.1:${port}`;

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

async function createCandidate(name, extra = {}) {
  const res = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, ...extra }),
  });
  assert.equal(res.status, 201, res.text);
  return res.json;
}

async function createDemand(extra = {}) {
  const res = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company_name: `加固测试单位-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      ...extra,
    }),
  });
  assert.equal(res.status, 201, res.text);
  return res.json;
}

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Hardening-1: 校验/解析辅助函数与空白 API Key 过滤', () => {
  assert.deepEqual(extractJsonFromText('<think>思考 {x}</think>{"a":1}'), { a: 1 });
  assert.deepEqual(extractJsonFromText('﻿{"b":2}'), { b: 2 });
  assert.deepEqual(extractJsonFromText('[提示] 结果如下：{"a": 1}'), { a: 1 });
  assert.deepEqual(extractJsonFromText('注意 [A] {"x":2} 完毕'), { x: 2 });
  assert.throws(() => extractJsonFromText('<think>{"secret":1}'), /无法解析为 JSON/);
  assert.deepEqual(
    extractJsonFromText('```json\n{invalid}\n```\n```json\n{"ok":true}\n```'),
    { ok: true }
  );

  assert.equal(normalizePriority('重点跟进'), '重点关注');
  assert.equal(normalizePriority('已停止'), '已停止');
  assert.equal(normalizePriority('随便写的优先级'), '佛系推进');
  assert.equal(normalizePriority(''), '佛系推进');

  const rules = extractHardRulesFromText('40岁以下，博士，3年以上经验，年薪40-60万，信息保密，评述部分不可AI', '');
  assert.equal(rules.max_age, 40);
  assert.equal(rules.min_degree, '博士');
  assert.equal(rules.min_work_years, 3);
  assert.equal(rules.salary_min, 40);
  assert.equal(rules.salary_max, 60);
  assert.equal(rules.is_confidential, 1);
  assert.equal(rules.no_ai_comment, 1);

  assert.equal(toText(undefined), '');
  assert.equal(toText(12), '12');
  assert.equal(toNullableNumber(''), null);
  assert.equal(toNullableNumber('  '), null);
  assert.equal(toNullableNumber('42'), 42);
  assert.equal(toNullableNumber({}), null);
  assert.equal(toFlag('false'), 0);
  assert.equal(toFlag('0'), 0);
  assert.equal(toFlag('true'), 1);
  assert.equal(toFlag(true), 1);
  assert.equal(parseBooleanInput('false'), false);
  assert.equal(parseBooleanInput('true'), true);
  assert.equal(parseBooleanInput('maybe'), null);
  assert.equal(isValidHttpUrl('https://example.com/v1'), true);
  assert.equal(isValidHttpUrl('ftp://example.com'), false);

  db.prepare('UPDATE model_providers SET api_key = ?, enabled = 1, is_default_text = 0').run('   ');
  db.prepare("UPDATE model_providers SET api_key = 'sk-valid', is_default_text = 1 WHERE id = 'deepseek'").run();
  assert.equal(getActiveProvider('text')?.id, 'deepseek');
  db.prepare("UPDATE model_providers SET api_key = ''").run();
});

test('Hardening-2: 设置与打卡接口校验及字符串布尔/数字强制转换', async () => {
  const badProviderName = await apiFetch('/api/settings/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 123, base_url: 'https://example.com/v1', model_name: 'm' }),
  });
  assert.equal(badProviderName.status, 400);

  const badProviderUrl = await apiFetch('/api/settings/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '非法地址', base_url: 'ftp://example.com', model_name: 'm' }),
  });
  assert.equal(badProviderUrl.status, 400);

  const badProviderTest = await apiFetch('/api/settings/providers/minimax-cn/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ base_url: 'ftp://example.com' }),
  });
  assert.equal(badProviderTest.status, 400);
  assert.equal(badProviderTest.json.ok, false);

  const badTimes = await apiFetch('/api/settings/app', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reminder_times: ['25:00'] }),
  });
  assert.equal(badTimes.status, 400);

  const badTarget = await apiFetch('/api/settings/app', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ daily_outreach_target: -1 }),
  });
  assert.equal(badTarget.status, 400);

  const setReminderOff = await apiFetch('/api/settings/app', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ reminder_enabled: 'false', reminder_times: ['09:30'] }),
  });
  assert.equal(setReminderOff.status, 200);
  const settingsRes = await apiFetch('/api/settings');
  assert.equal(settingsRes.json.app.reminder_enabled, false);
  assert.deepEqual(settingsRes.json.app.reminder_times, ['09:30']);

  const badDate = await apiFetch('/api/dashboard/checkin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: '2026-13-99' }),
  });
  assert.equal(badDate.status, 400);

  const first = await apiFetch('/api/dashboard/checkin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: '2026-12-01', channel: 'boss', delta: 2.9 }),
  });
  assert.equal(first.status, 200);
  assert.equal(first.json.boss_count, 2);

  const second = await apiFetch('/api/dashboard/checkin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ date: '2026-12-01', channel: 'boss', delta: -1 }),
  });
  assert.equal(second.status, 200);
  assert.equal(second.json.boss_count, 1);
});

test('Hardening-3: 需求/候选人字段强制转换、推荐阶段不回退与匹配 404', async () => {
  const demand = await createDemand({
    directions: '强制转换测试',
    requirements: '40岁以下，硕士',
    talent_cc: 'false',
    is_confidential: 'false',
    max_age: '40',
  });
  assert.equal(demand.talent_cc, 0);
  assert.equal(demand.is_confidential, 0);
  assert.equal(demand.max_age, 40);
  assert.equal(demand.min_degree, '硕士');

  const updatedDemand = await apiFetch(`/api/demands/${demand.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ priority: '佛系推进' }),
  });
  assert.equal(updatedDemand.status, 200);
  assert.equal(updatedDemand.json.priority, '佛系推进');
  assert.equal(updatedDemand.json.max_age, 40);
  assert.equal(updatedDemand.json.min_degree, '硕士');

  const invalidCandidate = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '非法状态', status: '瞎写的状态' }),
  });
  assert.equal(invalidCandidate.status, 400);

  const candidate = await createCandidate('阶段回退测试候选人');
  const badPut = await apiFetch(`/api/candidates/${candidate.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: '不合法' }),
  });
  assert.equal(badPut.status, 400);

  const coercedPut = await apiFetch(`/api/candidates/${candidate.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ work_years: '5', age: '35', expected_salary_min: '50', phone: 12345 }),
  });
  assert.equal(coercedPut.status, 200);
  assert.equal(coercedPut.json.work_years, 5);
  assert.equal(coercedPut.json.age, 35);
  assert.equal(coercedPut.json.expected_salary_min, 50);
  assert.equal(coercedPut.json.phone, '12345');

  const rec1 = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candidate.id, demand_id: demand.id, stage: '已推荐', match_score: '88' }),
  });
  assert.equal(rec1.status, 201, rec1.text);
  assert.equal(rec1.json.match_score, 88);

  const toInterview = await apiFetch(`/api/matching/recommendations/${rec1.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: '面试中' }),
  });
  assert.equal(toInterview.status, 200);

  // Re-submitting with a lower stage must not regress an already-advanced stage.
  const reRecommend = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidate_id: candidate.id,
      demand_id: demand.id,
      stage: '已推荐',
      force: true,
    }),
  });
  assert.equal(reRecommend.status, 201, reRecommend.text);
  assert.equal(reRecommend.json.stage, '面试中');

  // Historical rejection can be explicitly re-engaged.
  const reject = await apiFetch(`/api/matching/recommendations/${rec1.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: '已淘汰', reject_reason: '测试淘汰' }),
  });
  assert.equal(reject.status, 200);
  assert.equal(reject.json.candidate_status, '沟通中');

  const reEngage = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidate_id: candidate.id,
      demand_id: demand.id,
      stage: '已推荐',
      force: true,
    }),
  });
  assert.equal(reEngage.status, 201, reEngage.text);
  assert.equal(reEngage.json.stage, '已推荐');
  assert.equal(reEngage.json.candidate_status, '已推荐');

  const badScore = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candidate.id, demand_id: demand.id, match_score: 'not-a-number' }),
  });
  assert.equal(badScore.status, 400);

  const missingCandidate = await apiFetch('/api/matching/candidate/999999', { method: 'POST' });
  assert.equal(missingCandidate.status, 404);
  const missingDemand = await apiFetch('/api/matching/demand/999999', { method: 'POST' });
  assert.equal(missingDemand.status, 404);
});

test('Hardening-4: 上传扩展名白名单与插件 collisions/topMatches 方向字段', async () => {
  const demand = await createDemand({ directions: '量子方向测试', priority: '重点关注' });
  const filesBefore = fs.readdirSync(UPLOADS_DIR);

  const badFd = new FormData();
  badFd.append('file', new Blob(['<script>alert(1)</script>'], { type: 'text/html' }), 'evil.html');
  const badUpload = await fetch(`${BASE}/api/demands/${demand.id}/attachments`, {
    method: 'POST',
    headers: { 'X-Workbench-Client': 'local-ui' },
    body: badFd,
  });
  assert.equal(badUpload.status, 400);
  const badUploadJson = await badUpload.json();
  assert.match(badUploadJson.error, /不支持的文件类型/);
  assert.deepEqual(fs.readdirSync(UPLOADS_DIR), filesBefore);

  const goodFd = new FormData();
  goodFd.append('file', new Blob(['岗位要求：博士'], { type: 'text/plain' }), 'jd.txt');
  const goodUpload = await fetch(`${BASE}/api/demands/${demand.id}/attachments`, {
    method: 'POST',
    headers: { 'X-Workbench-Client': 'local-ui' },
    body: goodFd,
  });
  assert.equal(goodUpload.status, 201);

  const candidate = await createCandidate('方向碰撞候选人', { university: '方向测试大学' });
  const rec = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candidate.id, demand_id: demand.id, stage: '已推荐' }),
  });
  assert.equal(rec.status, 201, rec.text);

  const tokenRes = await apiFetch('/api/settings/extension-token');
  const token = tokenRes.json.token;
  const radarRes = await fetch(`${BASE}/api/extension/radar`, {
    method: 'POST',
    headers: {
      Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
      'Content-Type': 'application/json',
      'X-Workbench-Token': token,
    },
    body: JSON.stringify({ name: '方向碰撞候选人', university: '方向测试大学' }),
  });
  assert.equal(radarRes.status, 200);
  const radarJson = await radarRes.json();
  assert.equal(radarJson.status, 'collision');
  assert.ok(radarJson.collisions.length >= 1);
  const collision = radarJson.collisions.find((c) => c.demand_id === demand.id);
  assert.ok(collision);
  assert.equal(collision.direction, '量子方向测试');
  assert.ok(collision.company_name);
  assert.ok(radarJson.topMatches.length > 0);
  for (const match of radarJson.topMatches) {
    assert.equal(typeof match.direction, 'string');
    assert.equal(typeof match.directions, 'string');
  }
});

test('Hardening-5: 流式响应处理无尾换行的尾块 SSE 且非法 extra_headers 被忽略', async () => {
  let sawInvalidHeader = false;
  const mockLlm = http.createServer((req, res) => {
    if (req.headers['0'] !== undefined) sawInvalidHeader = true;
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
      res.write('data: {"choices":[{"delta":{"content":"尾部"}}]}\n');
      res.write('data: {"choices":[{"delta":{"content":"数据"}}]}');
      res.end();
    });
  });
  await new Promise((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const mockPort = mockLlm.address().port;

  db.prepare(
    `UPDATE model_providers
     SET base_url = ?, model_name = ?, api_key = ?, vendor = 'custom', enabled = 1, extra_headers = ?
     WHERE id = 'deepseek'`
  ).run(`http://127.0.0.1:${mockPort}/v1`, 'mock-stream-model', 'sk-mock-stream', '["not-an-object"]');

  try {
    let streamed = '';
    const result = await callLLMStream({
      messages: [{ role: 'user', content: 'hello' }],
      providerId: 'deepseek',
      maxTokens: 64,
      onChunk: (chunk) => {
        streamed += chunk;
      },
    });
    assert.equal(result.content, '尾部数据');
    assert.equal(streamed, '尾部数据');
    assert.equal(sawInvalidHeader, false);
  } finally {
    await new Promise((resolve) => mockLlm.close(resolve));
    db.prepare("UPDATE model_providers SET api_key = '' WHERE id = 'deepseek'").run();
  }
});
