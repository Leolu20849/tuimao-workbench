import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate workspace data directory before loading server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-p2a-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase, getSetting, tokenizeForFts, syncCandidateIndex, rebuildAllSearchIndexes } = await import(
  '../dist/db/database.js'
);
const { createApp } = await import('../dist/app.js');
const {
  cosineSimilarity,
  storeEntityVector,
  scanEntityVectors,
  searchCandidatesFts,
  searchDemandsFts,
  parseNLQueryLocally,
  naturalLanguageSearchCandidates,
  fuseFtsAndVectorScores,
} = await import('../dist/services/search.js');
const { runPreMatchForCandidate, runPreMatchForDemand } = await import('../dist/services/matcher.js');
const { scanAndGenerateTasks } = await import('../dist/services/taskEngine.js');
const { escapeAppleScriptString } = await import('../dist/services/notifier.js');
const { buildSuggestedTaskFromAction } = await import('../dist/services/parser.js');

initDatabase();
// Ensure deterministic local mode without external LLM calls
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
  return { status: res.status, headers: res.headers, json, text };
}

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Phase2A-1: FTS5 中文 2-gram 全文检索、布尔/短语匹配、软删除移除与恢复重索引', async () => {
  // Verify tokenizeForFts emits Chinese 2-grams and English tokens
  const toks = tokenizeForFts('液冷服务器 CUDA 算电协同');
  assert.ok(toks.includes('液冷'));
  assert.ok(toks.includes('算电'));
  assert.ok(toks.includes('协同'));
  assert.ok(toks.includes('cuda'));

  // Create two distinct candidates via API (automatically synced to candidates_fts)
  const c1 = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '林液冷',
      highest_degree: '博士',
      university: 'ETH Zurich',
      birth_year: new Date().getFullYear() - 34,
      overseas_years: 3,
      work_years: 4,
      expected_salary_min: 60,
      expected_salary_max: 80,
      location: '深圳',
      current_company: '华为数字能源',
      current_title: '液冷首席架构师',
      skills: ['液冷服务器', '算电协同', 'CUDA'],
      summary: '专注智算中心浸没式液冷与算电协同调度算法',
      raw_resume_text: '长期研究液冷服务器热管理与微电网算电协同优化，发表顶会论文 12 篇',
    }),
  });
  assert.equal(c1.status, 201);

  const c2 = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '周量子',
      highest_degree: '硕士',
      university: '北京大学',
      birth_year: new Date().getFullYear() - 42,
      overseas_years: 0,
      work_years: 10,
      location: '北京',
      current_company: '量子实验室',
      current_title: '量子通信工程师',
      skills: ['量子计算', '密码学'],
      summary: '研究超导量子比特与量子密钥分发',
    }),
  });
  assert.equal(c2.status, 201);

  // Chinese 2-gram + quoted phrase + boolean OR search
  const ftsLiquid = searchCandidatesFts('"算电协同"');
  assert.ok(ftsLiquid.has(c1.json.id), 'FTS5 短语查询应命中林液冷');
  assert.ok(!ftsLiquid.has(c2.json.id), 'FTS5 短语查询不应误中周量子');

  const ftsBool = searchCandidatesFts('液冷 OR 量子计算');
  assert.ok(ftsBool.has(c1.json.id) && ftsBool.has(c2.json.id), 'FTS5 布尔 OR 查询应同时命中两人');

  // Soft delete removes from FTS5; restore puts it back
  await apiFetch(`/api/candidates/${c2.json.id}`, { method: 'DELETE' });
  const afterSoftDel = searchCandidatesFts('量子计算');
  assert.ok(!afterSoftDel.has(c2.json.id), '软删除记录必须从 FTS5 移除');

  await apiFetch(`/api/candidates/${c2.json.id}/restore`, { method: 'POST' });
  const afterRestore = searchCandidatesFts('量子计算');
  assert.ok(afterRestore.has(c2.json.id), '恢复后应自动重新写入 FTS5');

  // Demand FTS5 sync test
  const d1 = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '南网集团',
      company_name: '南网算电研究院',
      priority: '重点关注',
      directions: '智算中心液冷服务器、算电协同调度',
      requirements: '38岁以下，QS前100博士，海外2年以上科研或工作经验',
      location: '深圳',
    }),
  });
  assert.equal(d1.status, 201);
  const ftsDem = searchDemandsFts('液冷 算电协同');
  assert.ok(ftsDem.has(d1.json.id), '需求创建后应自动索引至 demands_fts');

  // Rebuild index API
  const rebuildRes = await apiFetch('/api/settings/search/rebuild', { method: 'POST' });
  assert.equal(rebuildRes.status, 200);
  assert.equal(rebuildRes.json.ok, true);
  assert.ok(rebuildRes.json.ftsCandidates >= 2);
  assert.ok(rebuildRes.json.ftsDemands >= 1);
  assert.equal(typeof rebuildRes.json.durationMs, 'number');
});

test('Phase2A-2: Embedding 余弦相似度、混合检索融合与优雅降级 + 自然语言搜人', async () => {
  // Unit test cosine similarity
  const vA = new Float32Array([1, 0, 0, 0]);
  const vB = new Float32Array([1, 0, 0, 0]);
  const vC = new Float32Array([0, 1, 0, 0]);
  assert.ok(Math.abs(cosineSimilarity(vA, vB) - 1) < 1e-6);
  assert.ok(Math.abs(cosineSimilarity(vA, vC)) < 1e-6);

  // Store mock vectors for existing candidates and verify scanEntityVectors + fusion
  const cands = (await apiFetch('/api/candidates')).json;
  const lin = cands.find((c) => c.name === '林液冷');
  const zhou = cands.find((c) => c.name === '周量子');
  assert.ok(lin && zhou);

  storeEntityVector('candidate', lin.id, new Float32Array([0.95, 0.05, 0, 0]), 'mock-bge-m3', 'h1');
  storeEntityVector('candidate', zhou.id, new Float32Array([0.05, 0.95, 0, 0]), 'mock-bge-m3', 'h2');

  const queryVec = new Float32Array([1, 0, 0, 0]);
  const vecScores = scanEntityVectors('candidate', queryVec);
  assert.ok((vecScores.get(lin.id) || 0) > 90);
  assert.ok((vecScores.get(zhou.id) || 0) < 20);

  const ftsMap = new Map([[lin.id, 80], [zhou.id, 40]]);
  const fused = fuseFtsAndVectorScores(ftsMap, vecScores);
  assert.ok(fused.get(lin.id).hybridScore > fused.get(zhou.id).hybridScore);
  assert.ok(fused.get(lin.id).vectorScore > 90);

  // Natural Language Search local rule extraction & SQL hard filters
  const nlQuery = '38岁以下、QS100博士、海外2年以上、做液冷或算电协同';
  const parsed = parseNLQueryLocally(nlQuery);
  assert.equal(parsed.hardFilters.maxAge, 38);
  assert.equal(parsed.hardFilters.minDegree, '博士');
  assert.equal(parsed.hardFilters.universityTag, 'QS100');
  assert.equal(parsed.hardFilters.minOverseasYears, 2);
  assert.ok(parsed.semanticQuery.includes('液冷') || parsed.semanticQuery.includes('算电协同'));

  // HTTP API POST /api/candidates/nl-search (degrades cleanly without LLM & without Embedding URL)
  const nlRes = await apiFetch('/api/candidates/nl-search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: nlQuery }),
  });
  assert.equal(nlRes.status, 200);
  assert.equal(nlRes.json.mode, 'local_rules');
  assert.equal(nlRes.json.hardFilters.maxAge, 38);
  assert.equal(nlRes.json.hardFilters.universityTag, 'QS100');
  assert.ok(nlRes.json.candidates.some((c) => c.id === lin.id), '林液冷应满足全部硬门槛并被搜出');
  assert.ok(!nlRes.json.candidates.some((c) => c.id === zhou.id), '周量子超龄且非博士/无海外经验应被过滤');

  // Verify direct vector-boosted hybrid NL search works with queryVectorOverride
  const vecNl = await naturalLanguageSearchCandidates({
    query: '液冷',
    queryVectorOverride: queryVec,
  });
  assert.equal(vecNl.usedVector, true);
  assert.equal(vecNl.candidates[0].id, lin.id);
});

test('Phase2A-3: 入库自动后台预匹配写入 match_alerts + 已读接口', async () => {
  // Run synchronous pre-match for our high-match candidate 林液冷 against 南网算电研究院
  const cands = (await apiFetch('/api/candidates')).json;
  const lin = cands.find((c) => c.name === '林液冷');
  const inserted = runPreMatchForCandidate(lin.id, 80);
  assert.ok(inserted >= 1, '林液冷与南网算电研究院高度契合，应生成 >=80 分预匹配预警');

  const alertsRes = await apiFetch('/api/matching/alerts?unreadOnly=true');
  assert.equal(alertsRes.status, 200);
  assert.ok(alertsRes.json.unreadCount >= 1);
  const hit = alertsRes.json.alerts.find((a) => a.candidate_id === lin.id);
  assert.ok(hit && hit.score >= 80);

  // Mark single alert as read
  const readOne = await apiFetch(`/api/matching/alerts/${hit.id}/read`, { method: 'POST' });
  assert.equal(readOne.status, 200);

  // Also test demand-triggered pre-match + read-all
  const dNew = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '中广核集团',
      company_name: '中广核智算液冷中心',
      priority: '重点关注',
      directions: '浸没式液冷服务器、CUDA算电协同优化',
      requirements: '38岁以下，QS前100博士，海外2年以上',
      location: '深圳',
    }),
  });
  assert.equal(dNew.status, 201);
  const demAlerts = runPreMatchForDemand(dNew.json.id, 80);
  assert.ok(demAlerts >= 1);

  const readAll = await apiFetch('/api/matching/alerts/read-all', { method: 'POST' });
  assert.equal(readAll.status, 200);
  const afterAll = await apiFetch('/api/matching/alerts?unreadOnly=true');
  assert.equal(afterAll.json.unreadCount, 0);
});

test('Phase2A-4: 每日动作引擎 (follow_up_tasks CRUD / 完成记跟进 / 延后 / 催反馈 / 停滞需求 / 5渠道打卡 / AppleScript转义)', async () => {
  // AppleScript escaping safety test
  const escaped = escapeAppleScriptString('测试"引号"\n换行\\反斜杠');
  assert.ok(!escaped.includes('\n'));
  assert.ok(escaped.includes('\\"引号\\"'));
  assert.ok(escaped.includes('\\\\反斜杠'));

  // Suggested task synthesis from WeChat next_action
  const st = buildSuggestedTaskFromAction('明天催客户反馈初面结果', '林液冷');
  assert.ok(st && st.task_type === 'client_nudge' && st.priority === 'high');

  const cands = (await apiFetch('/api/candidates')).json;
  const lin = cands.find((c) => c.name === '林液冷');

  // 1. Create task
  const tCreate = await apiFetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: '电话确认林液冷面试时间',
      task_type: 'interview_prep',
      candidate_id: lin.id,
      due_at: '2026-12-19 18:00',
      priority: 'high',
      note: '提前沟通客户技术面关注点',
    }),
  });
  assert.equal(tCreate.status, 201);
  const taskId = tCreate.json.id;
  assert.equal(tCreate.json.candidate_name, '林液冷');

  // 2. Snooze task (+3 days)
  const snoozeRes = await apiFetch(`/api/tasks/${taskId}/snooze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ days: 3 }),
  });
  assert.equal(snoozeRes.status, 200);
  assert.equal(snoozeRes.json.task.status, 'snoozed');
  assert.notEqual(snoozeRes.json.task.due_at, '2026-12-19 18:00');

  // 3. Complete task with auto activity logging
  const compRes = await apiFetch(`/api/tasks/${taskId}/complete`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ logActivity: true, activityNote: '已完成面试前辅导，候选人状态良好' }),
  });
  assert.equal(compRes.status, 200);
  assert.equal(compRes.json.task.status, 'done');
  assert.ok(compRes.json.activity && compRes.json.activity.content.includes('面试前辅导'));

  // 4. Auto-rule: recommendation stuck in '已推荐' for > 3 days -> client_nudge
  const dems = (await apiFetch('/api/demands')).json;
  const recRes = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: lin.id, demand_id: dems[0].id, stage: '已推荐', force: true }),
  });
  assert.equal(recRes.status, 201);
  // Backdate recommendation updated_at by 5 days
  db.prepare(`UPDATE recommendations SET updated_at = datetime('now', 'localtime', '-5 days') WHERE id = ?`).run(
    recRes.json.id
  );

  // 5. Auto-rule: priority '重点关注' demand stale for > 5 days -> stale_demand
  const staleDem = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '国家电网',
      company_name: '国网停滞测试院',
      priority: '重点关注',
      directions: '特高压电力电子',
    }),
  });
  assert.equal(staleDem.status, 201);
  db.prepare(
    `UPDATE demands SET created_at = datetime('now', 'localtime', '-7 days'), updated_at = datetime('now', 'localtime', '-7 days') WHERE id = ?`
  ).run(staleDem.json.id);

  // Run auto scan twice to verify source_key deduplication
  const scan1 = scanAndGenerateTasks({ notify: false });
  assert.ok(scan1.clientNudgeCreated >= 1, '已推荐超 3 天应自动生成催客户反馈任务');
  assert.ok(scan1.staleDemandCreated >= 1, '重点需求超 5 天无进展应自动生成停滞告警任务');

  const scan2 = scanAndGenerateTasks({ notify: false });
  assert.equal(scan2.clientNudgeCreated, 0, 'source_key 应防止重复生成同一催反馈任务');
  assert.equal(scan2.staleDemandCreated, 0, 'source_key 应防止重复生成同一停滞告警任务');

  // 6. Extended 5-channel daily check-in (including 脉脉 & 微信)
  const chkMaimai = await apiFetch('/api/dashboard/checkin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: 'maimai', delta: 4 }),
  });
  assert.equal(chkMaimai.status, 200);
  assert.equal(chkMaimai.json.maimai_count, 4);

  const chkWechat = await apiFetch('/api/dashboard/checkin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: 'wechat', delta: 3 }),
  });
  assert.equal(chkWechat.status, 200);
  assert.equal(chkWechat.json.wechat_count, 3);
  assert.equal(chkWechat.json.total, 7);

  // 7. Task scope filtering (overdue vs upcoming), PUT, DELETE, and wechat-commit linked task
  const pastTask = await apiFetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '已逾期测试任务', due_at: '2025-01-01 09:00', priority: 'normal' }),
  });
  assert.equal(pastTask.status, 201);
  const overdueList = (await apiFetch('/api/tasks?scope=overdue')).json;
  assert.ok(overdueList.some((t) => t.id === pastTask.json.id));

  const updTask = await apiFetch(`/api/tasks/${pastTask.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '已更新逾期任务', priority: 'high' }),
  });
  assert.equal(updTask.status, 200);
  assert.equal(updTask.json.title, '已更新逾期任务');

  const delTask = await apiFetch(`/api/tasks/${pastTask.json.id}`, { method: 'DELETE' });
  assert.equal(delTask.status, 200);

  const wxCommit = await apiFetch(`/api/candidates/${lin.id}/wechat-commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      channel: '微信',
      summary: '候选人愿意下周三参加初面',
      suggested_status: '面试中',
      next_action: '下周二提醒面试准备',
      createTask: true,
      task: {
        title: '林液冷：提醒面试准备',
        task_type: 'interview_prep',
        due_at: '2026-12-25 10:00',
        priority: 'high',
        note: '准备技术面资料',
      },
    }),
  });
  assert.equal(wxCommit.status, 200);
  assert.equal(wxCommit.json.candidate.status, '面试中');
  assert.ok(wxCommit.json.created_task && wxCommit.json.created_task.task_type === 'interview_prep');
});

test('Phase2A-5: Chrome 插件 Token 配对、CORS 安全隔离与 /api/extension/* 全契约验证', async () => {
  // 1. Fetch & verify auto-initialized 64-char hex extension token
  const tokenRes = await apiFetch('/api/settings/extension-token');
  assert.equal(tokenRes.status, 200);
  assert.match(tokenRes.json.token, /^[0-9a-f]{64}$/);
  assert.ok(tokenRes.json.apiBase.startsWith('http://127.0.0.1:'));
  const token = tokenRes.json.token;

  // 2. /api/extension/ping without token -> 401
  const noTok = await fetch(`${BASE}/api/extension/ping`);
  assert.equal(noTok.status, 401);

  // 3. Evil web origin -> STILL 403 even with valid token!
  const evilRes = await fetch(`${BASE}/api/extension/ping`, {
    headers: {
      Origin: 'https://evil.example.com',
      'X-Workbench-Token': token,
    },
  });
  assert.equal(evilRes.status, 403);

  // 4. chrome-extension:// hitting non-extension endpoint -> STILL 403!
  const extWrongPath = await fetch(`${BASE}/api/candidates`, {
    headers: {
      Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
      'X-Workbench-Token': token,
    },
  });
  assert.equal(extWrongPath.status, 403);

  // 5. OPTIONS preflight from chrome-extension:// on /api/extension/radar -> 204 with CORS headers
  const preflight = await fetch(`${BASE}/api/extension/radar`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
      'Access-Control-Request-Method': 'POST',
      'Access-Control-Request-Headers': 'content-type, x-workbench-token',
    },
  });
  assert.equal(preflight.status, 204);
  assert.equal(
    preflight.headers.get('access-control-allow-origin'),
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop'
  );
  assert.ok(
    (preflight.headers.get('access-control-allow-headers') || '').includes('X-Workbench-Token')
  );

  // 6. Valid token + chrome-extension:// Origin -> 200 ping
  const extHeaders = {
    Origin: 'chrome-extension://abcdefghijklmnopabcdefghijklmnop',
    'Content-Type': 'application/json',
    'X-Workbench-Token': token,
  };
  const pingOk = await fetch(`${BASE}/api/extension/ping`, { headers: extHeaders });
  assert.equal(pingOk.status, 200);
  const pingJson = await pingOk.json();
  assert.deepEqual(pingJson, { ok: true, version: '2.0', appName: '腿毛工作台' });

  // 7. /api/extension/radar: green (new), yellow (existing), red (collision) + <100ms Top 3 matches
  const t0 = Date.now();
  const radarNew = await fetch(`${BASE}/api/extension/radar`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      name: '全新候选人',
      university: 'Stanford University',
      degree: '博士',
      age: 33,
      overseas_years: 3,
      current_title: '液冷系统专家',
      raw_text: '长期从事浸没式液冷服务器与算电协同研究',
    }),
  });
  const radarMs = Date.now() - t0;
  assert.equal(radarNew.status, 200);
  const radarNewJson = await radarNew.json();
  assert.equal(radarNewJson.status, 'new');
  assert.ok(radarNewJson.topMatches.length > 0 && radarNewJson.topMatches.length <= 3);
  assert.ok(radarMs < 500, `Radar 应毫秒级返回，实际耗时 ${radarMs}ms`);
  assert.equal(typeof radarNewJson.topMatches[0].hardPass, 'boolean');
  assert.equal(typeof radarNewJson.topMatches[0].is_confidential, 'boolean');

  // Red light (collision): 林液冷 was already recommended earlier!
  const radarRed = await fetch(`${BASE}/api/extension/radar`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      name: '林液冷',
      university: 'ETH Zurich',
      current_company: '华为数字能源',
    }),
  });
  assert.equal(radarRed.status, 200);
  const radarRedJson = await radarRed.json();
  assert.equal(radarRedJson.status, 'collision');
  assert.ok(radarRedJson.collisions.length >= 1);
  assert.ok(radarRedJson.dedup.possibleMatches.length >= 1);
  assert.ok(radarRedJson.dedup.possibleMatches[0].last_activity_at, '应附带最近跟进时间');

  // Yellow light (existing, no recommendations): 周量子
  const radarYellow = await fetch(`${BASE}/api/extension/radar`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      name: '周量子',
      university: '北京大学',
      current_company: '量子实验室',
    }),
  });
  assert.equal(radarYellow.status, 200);
  const radarYellowJson = await radarYellow.json();
  assert.equal(radarYellowJson.status, 'existing');
  assert.equal(radarYellowJson.collisions.length, 0);

  // 8. /api/extension/capture: create -> duplicate_warning -> merge + auto checkin +1
  const beforeDash = (await apiFetch('/api/dashboard')).json;
  const beforeBoss = beforeDash.today.boss_count;

  const capCreate = await fetch(`${BASE}/api/extension/capture`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      mode: 'structured',
      url: 'https://www.zhipin.com/geek/12345',
      source: 'BOSS直聘',
      channel: 'boss',
      data: {
        name: '陈插件',
        phone: '13911112222',
        highest_degree: '博士',
        university: '清华大学',
        current_company: '字节跳动',
        current_title: '大模型架构师',
        skills: ['大模型', '推理优化'],
      },
      autoCheckin: true,
    }),
  });
  assert.equal(capCreate.status, 201);
  const capCreateJson = await capCreate.json();
  assert.equal(capCreateJson.action, 'created');
  assert.equal(capCreateJson.checkinUpdated, true);
  assert.ok(capCreateJson.candidate.school_tags.includes('C9'));
  assert.ok(capCreateJson.candidate.notes.includes('https://www.zhipin.com/geek/12345'));

  const afterCreateDash = (await apiFetch('/api/dashboard')).json;
  assert.equal(afterCreateDash.today.boss_count, beforeBoss + 1, '插件采集入库应自动给 BOSS 打卡 +1');

  // Duplicate warning when capturing same phone with default onDuplicate='warn'
  const capWarn = await fetch(`${BASE}/api/extension/capture`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      mode: 'text',
      channel: 'liepin',
      raw_text: '姓名：陈插件 手机：13911112222 博士 清华大学 擅长液冷和分布式系统',
    }),
  });
  assert.equal(capWarn.status, 200);
  const capWarnJson = await capWarn.json();
  assert.equal(capWarnJson.action, 'duplicate_warning');
  assert.equal(capWarnJson.candidate, null);
  assert.equal(capWarnJson.checkinUpdated, false);
  assert.ok(capWarnJson.dedup.exactMatches.length >= 1);

  // Merge into existing candidate + autoCheckin on liepin
  const beforeLiepin = (await apiFetch('/api/dashboard')).json.today.liepin_count;
  const dems = (await apiFetch('/api/demands')).json;
  const capMerge = await fetch(`${BASE}/api/extension/capture`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      mode: 'structured',
      channel: 'liepin',
      source: '猎聘',
      onDuplicate: 'merge',
      mergeTargetId: capCreateJson.candidate.id,
      data: {
        name: '陈插件',
        phone: '13911112222',
        skills: ['液冷'],
        location: '北京',
      },
      generateOutreachForDemandId: dems[0].id,
    }),
  });
  // Merge into existing candidate should NOT double-count daily checkin
  assert.equal(capMerge.status, 200);
  const capMergeJson = await capMerge.json();
  assert.equal(capMergeJson.action, 'merged');
  assert.equal(capMergeJson.checkinUpdated, false);
  assert.ok(capMergeJson.candidate.skills.includes('大模型'));
  assert.ok(capMergeJson.candidate.skills.includes('液冷'));
  assert.ok(capMergeJson.outreach && capMergeJson.outreach.script.length > 20);
  assert.equal((await apiFetch('/api/dashboard')).json.today.liepin_count, beforeLiepin);

  // 8b. /api/extension/capture screenshot mode persists screenshot cleanly
  const tinyPngBase64 =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const capShot = await fetch(`${BASE}/api/extension/capture`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      mode: 'screenshot',
      channel: 'maimai',
      source: '脉脉',
      imageDataUrl: `data:image/png;base64,${tinyPngBase64}`,
      data: { name: '赵截图', university: '上海交通大学' },
      autoCheckin: true,
    }),
  });
  assert.equal(capShot.status, 201);
  const capShotJson = await capShot.json();
  assert.equal(capShotJson.action, 'created');
  assert.ok(capShotJson.candidate.resume_stored_path.startsWith('screenshots/'));
  assert.ok(capShotJson.candidate.school_tags.includes('C9'));

  // 9. /api/extension/outreach with confidential demand masking
  const confDem = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '涉密央企集团',
      company_name: '绝对机密实验室',
      directions: '算力调度',
      requirements: '博士',
      notes: '高度保密，不可公开，评述部分不可AI',
    }),
  });
  const outRes = await fetch(`${BASE}/api/extension/outreach`, {
    method: 'POST',
    headers: extHeaders,
    body: JSON.stringify({
      candidateId: capCreateJson.candidate.id,
      demandId: confDem.json.id,
    }),
  });
  assert.equal(outRes.status, 200);
  const outJson = await outRes.json();
  assert.equal(outJson.is_confidential, true);
  assert.equal(outJson.no_ai_comment, true);
  assert.ok(!outJson.script.includes('绝对机密实验室'), '保密需求破冰话术绝不能泄露真实公司名');

  // 10. Regenerate token invalidates old token and enables new token
  const regen = await apiFetch('/api/settings/extension-token/regenerate', { method: 'POST' });
  assert.equal(regen.status, 200);
  assert.notEqual(regen.json.token, token);
  const oldTokPing = await fetch(`${BASE}/api/extension/ping`, { headers: extHeaders });
  assert.equal(oldTokPing.status, 401);
  const newTokPing = await fetch(`${BASE}/api/extension/ping`, {
    headers: { ...extHeaders, 'X-Workbench-Token': regen.json.token },
  });
  assert.equal(newTokPing.status, 200);
});
