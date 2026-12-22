import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite data directory before importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-pipeline-unlinked-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');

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

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Pipeline-1: GET /api/matching/pipeline 返回 unlinkedCandidates 并在绑定推荐后自动移出', async () => {
  // 1. Create candidates with various statuses
  const cInterview = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '林未绑',
      status: '面试中',
      highest_degree: '博士',
      university: '清华大学',
      current_company: '某AI实验室',
      current_title: '资深研究员',
    }),
  });
  assert.equal(cInterview.status, 201);

  const cTalking = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '陈沟通',
      status: '沟通中',
      highest_degree: '硕士',
      university: '北京大学',
    }),
  });
  assert.equal(cTalking.status, 201);

  const cDeleted = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '张已删',
      status: 'Offer',
      highest_degree: '博士',
      university: '浙江大学',
    }),
  });
  assert.equal(cDeleted.status, 201);
  await apiFetch(`/api/candidates/${cDeleted.json.id}`, { method: 'DELETE' });

  const cOnboarded = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '已入职无推荐',
      status: '已入职',
      highest_degree: '硕士',
      university: '上海交通大学',
    }),
  });
  assert.equal(cOnboarded.status, 201);

  // 2. Create a demand
  const demandRes = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '中电科集团',
      company_name: '中电科智算中心',
      priority: '重点关注',
      directions: '具身智能 / 大模型',
    }),
  });
  assert.equal(demandRes.status, 201);

  // 3. Pipeline should preserve { items, total, stageCounts } and include only 林未绑 in unlinkedCandidates
  const pipe1 = await apiFetch('/api/matching/pipeline');
  assert.equal(pipe1.status, 200);
  assert.ok(Array.isArray(pipe1.json.items));
  assert.equal(typeof pipe1.json.total, 'number');
  assert.equal(typeof pipe1.json.stageCounts, 'object');
  assert.ok(Array.isArray(pipe1.json.unlinkedCandidates));

  const unlinkedIds1 = pipe1.json.unlinkedCandidates.map((c) => c.id);
  assert.ok(unlinkedIds1.includes(cInterview.json.id), '面试中未绑职位的候选人应出现在 unlinkedCandidates');
  assert.ok(!unlinkedIds1.includes(cTalking.json.id), '沟通中候选人不应出现在 unlinkedCandidates');
  assert.ok(!unlinkedIds1.includes(cDeleted.json.id), '软删除候选人不应出现在 unlinkedCandidates');
  assert.ok(!unlinkedIds1.includes(cOnboarded.json.id), '已入职候选人不应出现在未关联在途提醒中');

  const unlinkedObj = pipe1.json.unlinkedCandidates.find((c) => c.id === cInterview.json.id);
  assert.equal(unlinkedObj.name, '林未绑');
  assert.equal(unlinkedObj.status, '面试中');
  assert.ok(Array.isArray(unlinkedObj.school_tags));
  assert.ok(unlinkedObj.school_tags.includes('985'));

  // 4. Bind 林未绑 to the demand at stage '面试中'
  const bindRes = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidate_id: cInterview.json.id,
      demand_id: demandRes.json.id,
      stage: '面试中',
    }),
  });
  assert.equal(bindRes.status, 201);

  // 5. After binding, 林未绑 must be automatically removed from unlinkedCandidates and appear in items
  const pipe2 = await apiFetch('/api/matching/pipeline');
  assert.equal(pipe2.status, 200);
  const unlinkedIds2 = pipe2.json.unlinkedCandidates.map((c) => c.id);
  assert.ok(!unlinkedIds2.includes(cInterview.json.id), '绑定推荐后应自动移出 unlinkedCandidates');
  assert.ok(
    pipe2.json.items.some((i) => i.candidate_id === cInterview.json.id && i.demand_id === demandRes.json.id && i.stage === '面试中'),
    '绑定推荐后应出现在 pipeline items 中'
  );
  assert.equal(pipe2.json.stageCounts['面试中'], 1);
});

test('Pipeline-2: 仅有已淘汰推荐或关联已删职位但在途状态的候选人仍会被 unlinkedCandidates 捕获', async () => {
  const cRej = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '周再出发',
      status: '已推荐',
      highest_degree: '博士',
      university: '复旦大学',
    }),
  });
  const dOld = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '某央企',
      company_name: '某旧院',
      priority: '佛系推进',
      directions: '量子计算',
    }),
  });
  const dNew = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '某新集团',
      company_name: '某新研究院',
      priority: '重点关注',
      directions: '人工智能',
    }),
  });

  // Create rejected recommendation, then user manually changes candidate status in talent pool to '谈薪中'
  await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidate_id: cRej.json.id,
      demand_id: dOld.json.id,
      stage: '已淘汰',
    }),
  });
  await apiFetch(`/api/candidates/${cRej.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: '谈薪中' }),
  });

  const pipeBefore = await apiFetch('/api/matching/pipeline');
  assert.ok(
    pipeBefore.json.unlinkedCandidates.some((c) => c.id === cRej.json.id && c.status === '谈薪中'),
    '仅有已淘汰推荐但在人才库改为谈薪中的候选人应被 unlinkedCandidates 捕获'
  );

  // Bind to new demand -> removed from unlinkedCandidates
  await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidate_id: cRej.json.id,
      demand_id: dNew.json.id,
      stage: '谈薪中',
    }),
  });

  const pipeAfter = await apiFetch('/api/matching/pipeline');
  assert.ok(
    !pipeAfter.json.unlinkedCandidates.some((c) => c.id === cRej.json.id),
    '重新绑定新职位后应从 unlinkedCandidates 自动移出'
  );
});
