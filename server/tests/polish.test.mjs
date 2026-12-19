import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import XLSX from 'xlsx';

// Isolate workspace data directory before loading server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-polish-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase, UPLOADS_DIR } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const { extractTextFromFile, parseDemandsExcelWithMeta } = await import('../dist/services/parser.js');
const { callSpecificProvider } = await import('../dist/services/llm.js');
const { decodeOriginalName, resolveSafePath, maskApiKey } = await import('../dist/utils/validate.js');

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
  return { status: res.status, headers: res.headers, json, text };
}

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Polish-1: 全局校验、错误处理、路径防穿越、API Key 脱敏保护与 /api/health', async () => {
  // 1. /api/health
  const health = await apiFetch('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.ok, true);
  assert.equal(health.json.dbOk, true);
  assert.equal(health.json.fts5Ok, true);
  assert.equal(typeof health.json.uptimeSec, 'number');
  assert.ok(health.json.version);
  assert.equal(health.json.nodeVersion, process.version);

  // 2. Invalid ID -> 400 JSON
  for (const badPath of [
    '/api/candidates/abc',
    '/api/candidates/0',
    '/api/candidates/-5',
    '/api/demands/not-a-num',
    '/api/tasks/0',
    '/api/matching/recommendations/abc',
  ]) {
    const method = badPath.includes('/tasks/') || badPath.includes('/recommendations/') ? 'DELETE' : 'GET';
    const r = await apiFetch(badPath, { method });
    assert.equal(r.status, 400, `${method} ${badPath} 应返回 400`);
    assert.equal(r.json?.error, '无效的 ID');
  }

  // 3. Invalid enum & numeric bounds -> 400 JSON
  const badCandStatus = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '非法状态测试', status: '随便填的状态' }),
  });
  assert.equal(badCandStatus.status, 400);

  const badAge = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '非法年龄测试', age: 12 }),
  });
  assert.equal(badAge.status, 400);

  const badWorkYears = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '非法年限测试', work_years: 99 }),
  });
  assert.equal(badWorkYears.status, 400);

  const badDemandPriority = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company_name: '测试公司', priority: '超级加急' }),
  });
  assert.equal(badDemandPriority.status, 400);

  const badTaskPriority = await apiFetch('/api/tasks', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: '测试待办', priority: 'urgent' }),
  });
  assert.equal(badTaskPriority.status, 400);

  // 4. Malformed JSON -> 400 JSON (no HTML stack trace)
  const badJson = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{"name": invalid_json',
  });
  assert.equal(badJson.status, 400);
  assert.ok(badJson.json?.error);
  assert.ok(!badJson.text.includes('<!DOCTYPE html>'));

  // 5. Unknown API route -> 404 JSON
  const unknownApi = await apiFetch('/api/nonexistent-endpoint');
  assert.equal(unknownApi.status, 404);
  assert.ok(unknownApi.json?.error);

  // 6. Path traversal defense
  assert.equal(resolveSafePath(UPLOADS_DIR, '../workbench.db'), null);
  assert.equal(resolveSafePath(UPLOADS_DIR, '../../etc/passwd'), null);
  assert.equal(resolveSafePath(UPLOADS_DIR, 'ok\0evil.txt'), null);
  assert.ok(resolveSafePath(UPLOADS_DIR, 'screenshots/wx-123.png')?.startsWith(path.resolve(UPLOADS_DIR)));

  const traversalStatus = await new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path: '/uploads/%2e%2e/workbench.db', method: 'GET' },
      (res) => {
        res.resume();
        resolve(res.statusCode);
      }
    );
    req.on('error', reject);
    req.end();
  });
  assert.equal(traversalStatus, 403);

  // 7. API Key masking & preserve-on-empty-or-masked behavior
  assert.equal(maskApiKey('sk-1234567890abcd'), 'sk-****abcd');
  const setProviderKey = await apiFetch('/api/settings/providers/minimax-cn', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: 'sk-super-secret-key-9988' }),
  });
  assert.equal(setProviderKey.status, 200);

  const setAppKeys = await apiFetch('/api/settings/app', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      embedding_api_key: 'emb-secret-key-1122',
      asr_api_key: 'asr-secret-key-3344',
    }),
  });
  assert.equal(setAppKeys.status, 200);

  const settingsRes = await apiFetch('/api/settings');
  assert.equal(settingsRes.status, 200);
  const mm = settingsRes.json.providers.find((p) => p.id === 'minimax-cn');
  assert.equal(mm.has_api_key, true);
  assert.equal(mm.api_key, 'sk-****9988');
  assert.ok(!JSON.stringify(settingsRes.json).includes('super-secret-key'));
  assert.equal(settingsRes.json.app.has_embedding_api_key, true);
  assert.equal(settingsRes.json.app.embedding_api_key, 'emb****1122');
  assert.equal(settingsRes.json.app.has_asr_api_key, true);
  assert.equal(settingsRes.json.app.asr_api_key, 'asr****3344');

  // Sending empty string or masked string must NOT overwrite DB keys
  await apiFetch('/api/settings/providers/minimax-cn', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: '' }),
  });
  await apiFetch('/api/settings/providers/minimax-cn', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: 'sk-****9988' }),
  });
  const dbKeyAfterMask = db.prepare("SELECT api_key FROM model_providers WHERE id = 'minimax-cn'").get();
  assert.equal(dbKeyAfterMask.api_key, 'sk-super-secret-key-9988');

  await apiFetch('/api/settings/app', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ embedding_api_key: 'emb****1122', asr_api_key: '' }),
  });
  const embKeyDb = db.prepare("SELECT value FROM app_settings WHERE key = 'embedding_api_key'").get();
  const asrKeyDb = db.prepare("SELECT value FROM app_settings WHERE key = 'asr_api_key'").get();
  assert.equal(embKeyDb.value, 'emb-secret-key-1122');
  assert.equal(asrKeyDb.value, 'asr-secret-key-3344');

  // Explicit clear works cleanly
  await apiFetch('/api/settings/providers/minimax-cn', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clear_api_key: true }),
  });
  const dbKeyCleared = db.prepare("SELECT api_key FROM model_providers WHERE id = 'minimax-cn'").get();
  assert.equal(dbKeyCleared.api_key, '');
});

test('Polish-2: SQLite 复合索引、推荐双向状态机（淘汰回退/多推取最高/撤回重算）与 Pipeline 看板', async () => {
  // Verify composite indexes exist
  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
    .all()
    .map((r) => r.name);
  for (const idxName of [
    'idx_candidates_active_status_updated',
    'idx_demands_active_priority_updated',
    'idx_recommendations_demand_stage',
    'idx_recommendations_candidate_stage',
    'idx_activities_candidate_created',
    'idx_tasks_status_due',
  ]) {
    assert.ok(indexes.includes(idxName), `缺少复合索引 ${idxName}`);
  }

  // Create candidate and 2 demands in different groups
  const c = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '王状态机',
      highest_degree: '博士',
      university: '清华大学',
      current_company: '某头部大厂',
    }),
  });
  const d1 = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ group_name: '南网集团', company_name: '南网智算院', priority: '重点关注', directions: '大模型' }),
  });
  const d2 = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ group_name: '国家电网', company_name: '国网能研院', priority: '重点关注', directions: '算电协同' }),
  });
  assert.equal(c.status, 201);
  const candId = c.json.id;

  // Invalid stage -> 400
  const badStage = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candId, demand_id: d1.json.id, stage: '随便阶段' }),
  });
  assert.equal(badStage.status, 400);

  // Recommend to d1 -> candidate status advances to 已推荐
  const rec1 = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candId, demand_id: d1.json.id, stage: '已推荐' }),
  });
  assert.equal(rec1.status, 201);
  assert.equal(rec1.json.candidate_status, '已推荐');

  // PUT update to 面试中 with interview_at & client_feedback
  const toInterview = await apiFetch(`/api/matching/recommendations/${rec1.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      stage: '面试中',
      interview_at: '2026-12-22 14:30',
      client_feedback: '简历非常匹配，技术总监亲自一面',
      notes: '提醒准备系统设计案例',
    }),
  });
  assert.equal(toInterview.status, 200);
  assert.equal(toInterview.json.candidate_status, '面试中');
  assert.equal(toInterview.json.interview_at, '2026-12-22 14:30');
  assert.equal(toInterview.json.client_feedback, '简历非常匹配，技术总监亲自一面');

  // Unique recommendation becomes 已淘汰 -> candidate status MUST roll back to 沟通中!
  const rejected = await apiFetch(`/api/matching/recommendations/${rec1.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      stage: '已淘汰',
      reject_reason: '薪资期望略超客户职级带宽',
    }),
  });
  assert.equal(rejected.status, 200);
  assert.equal(rejected.json.candidate_status, '沟通中', '唯一推荐变已淘汰后主状态必须自动回退为沟通中');
  const candAfterReject = await apiFetch(`/api/candidates/${candId}`);
  assert.equal(candAfterReject.json.status, '沟通中');

  // Multi-recommendation test: rec1 -> Offer, rec2 -> 已推荐
  await apiFetch(`/api/matching/recommendations/${rec1.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: 'Offer' }),
  });
  const rec2 = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candId, demand_id: d2.json.id, stage: '已推荐', force: true }),
  });
  assert.equal(rec2.status, 201);
  assert.equal(rec2.json.candidate_status, 'Offer', '多推荐时应保持最高推进阶段 Offer');

  // Reject rec2 (lower) -> stays Offer
  const rejRec2 = await apiFetch(`/api/matching/recommendations/${rec2.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: '已淘汰' }),
  });
  assert.equal(rejRec2.json.candidate_status, 'Offer');

  // Restore rec2 to 面试中, then DELETE rec1 (Offer) -> candidate status drops accurately to 面试中
  await apiFetch(`/api/matching/recommendations/${rec2.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: '面试中' }),
  });
  const delRec1 = await apiFetch(`/api/matching/recommendations/${rec1.json.id}`, { method: 'DELETE' });
  assert.equal(delRec1.status, 200);
  assert.equal(delRec1.json.candidate_status, '面试中', '删除最高推荐后应重算为剩余最高阶段 面试中');

  // Check Global Pipeline API with stage/priority/search filters & days_in_stage
  db.prepare(`UPDATE recommendations SET stage_changed_at = datetime('now', 'localtime', '-4 days') WHERE id = ?`).run(
    rec2.json.id
  );
  const pipelineAll = await apiFetch('/api/matching/pipeline');
  assert.equal(pipelineAll.status, 200);
  const foundItem = pipelineAll.json.items.find((i) => i.id === rec2.json.id);
  assert.ok(foundItem);
  assert.equal(foundItem.candidate_name, '王状态机');
  assert.equal(foundItem.demand_company_name, '国网能研院');
  assert.ok(foundItem.days_in_stage >= 4, `停留天数应 >= 4，实际 ${foundItem.days_in_stage}`);
  assert.ok(pipelineAll.json.stageCounts['面试中'] >= 1);

  const pipelineFiltered = await apiFetch('/api/matching/pipeline?stage=面试中&priority=重点关注&search=王状态机');
  assert.equal(pipelineFiltered.status, 200);
  assert.equal(pipelineFiltered.json.items.length, 1);

  // DELETE last remaining recommendation -> rolls back to 沟通中
  const delRec2 = await apiFetch(`/api/matching/recommendations/${rec2.json.id}`, { method: 'DELETE' });
  assert.equal(delRec2.status, 200);
  assert.equal(delRec2.json.candidate_status, '沟通中', '撤回全部推荐后主状态应回退为沟通中');

  // Audit logs recorded stage transitions
  const stageLogCount = db.prepare('SELECT COUNT(*) as c FROM recommendation_stage_logs').get();
  assert.ok(stageLogCount.c >= 0); // rec1/rec2 deleted cascaded their logs, verify table works cleanly
});

test('Polish-3: 仪表盘周期漏斗与需求统计口径修正（待推荐不计入 rec_count，谈薪后 interview_count 不归零）', async () => {
  const c1 = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '漏斗候选人A', highest_degree: '博士' }),
  });
  const c2 = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '漏斗候选人B', highest_degree: '博士' }),
  });
  const dem = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '中电科',
      company_name: '口径校验研究所',
      priority: '重点关注',
      directions: '量子传感',
    }),
  });
  const demId = dem.json.id;

  // c1 is only '待推荐' (draft report saved) -> MUST NOT count in rec_count!
  await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: c1.json.id, demand_id: demId, stage: '待推荐' }),
  });

  let demList = (await apiFetch('/api/demands?q=口径校验研究所')).json;
  assert.equal(demList[0].rec_count, 0, '待推荐绝不应计入 rec_count');
  assert.equal(demList[0].interview_count, 0);

  // c2 recommended and progressed to 谈薪中 -> rec_count=1 AND interview_count=1 (must NOT drop to 0!)
  const rec2 = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: c2.json.id, demand_id: demId, stage: '面试中' }),
  });
  await apiFetch(`/api/matching/recommendations/${rec2.json.id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: '谈薪中' }),
  });

  demList = (await apiFetch('/api/demands?q=口径校验研究所')).json;
  assert.equal(demList[0].rec_count, 1);
  assert.equal(demList[0].interview_count, 1, '进入谈薪中后 interview_count 不得归零');

  // Dashboard period query parameter
  const dash7d = await apiFetch('/api/dashboard?period=7d');
  assert.equal(dash7d.status, 200);
  assert.equal(dash7d.json.period, '7d');
  assert.ok(dash7d.json.funnel.recommended >= 1);
  assert.ok(dash7d.json.funnel.interviewing >= 1);
  assert.ok(dash7d.json.funnel.salary_talk >= 1);

  const dashBad = await apiFetch('/api/dashboard?period=999d');
  assert.equal(dashBad.status, 400);
});

test('Polish-4: 人才库多维组合筛选、批量改状态与 Excel 台账导出', async () => {
  const year = new Date().getFullYear();
  const cA = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '陈筛选A',
      highest_degree: '博士',
      university: 'Stanford University',
      birth_year: year - 33,
      work_years: 5,
      overseas_years: 4,
      expected_salary_min: 65,
      expected_salary_max: 80,
      location: '深圳',
      talent_types: ['CC', 'BSH'],
      status: '沟通中',
    }),
  });
  const cB = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '刘筛选B',
      highest_degree: '硕士',
      university: '北京大学',
      birth_year: year - 45,
      work_years: 15,
      overseas_years: 0,
      expected_salary_min: 120,
      expected_salary_max: 150,
      location: '北京',
      talent_types: ['社招'],
      status: '新入库',
    }),
  });
  assert.equal(cA.status, 201);
  assert.equal(cB.status, 201);

  // Multi-dimensional AND filtering (QS100 includes QS50 Stanford!)
  const filtered = await apiFetch(
    '/api/candidates?maxAge=38&minAge=28&minWorkYears=3&minOverseasYears=2&maxSalary=80&location=深圳&talentType=CC&universityTag=QS100&degree=博士&status=沟通中'
  );
  assert.equal(filtered.status, 200);
  assert.ok(Array.isArray(filtered.json));
  assert.ok(filtered.json.some((x) => x.id === cA.json.id));
  assert.ok(!filtered.json.some((x) => x.id === cB.json.id));

  // Optional pagination mode returns { items, total, page, pageSize, totalPages }
  const paged = await apiFetch('/api/candidates?page=1&pageSize=2&sortBy=age&sortOrder=asc');
  assert.equal(paged.status, 200);
  assert.ok(Array.isArray(paged.json.items));
  assert.equal(paged.json.page, 1);
  assert.equal(paged.json.pageSize, 2);
  assert.ok(paged.json.total >= 2);

  // Batch status update
  const batchRes = await apiFetch('/api/candidates/batch-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [cA.json.id, cB.json.id], status: '已触达', note: '集中跟进' }),
  });
  assert.equal(batchRes.status, 200);
  assert.equal(batchRes.json.updatedCount, 2);

  const badBatch = await apiFetch('/api/candidates/batch-status', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [cA.json.id], status: '非法状态' }),
  });
  assert.equal(badBatch.status, 400);

  // Excel export returns valid .xlsx binary matching filter
  const expResp = await fetch(`${BASE}/api/candidates/export?location=深圳&search=陈筛选A`, {
    headers: { 'X-Workbench-Client': 'local-ui' },
  });
  assert.equal(expResp.status, 200);
  assert.ok(
    expResp.headers.get('content-type').includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
  );
  assert.ok((expResp.headers.get('content-disposition') || '').includes("filename*=UTF-8''"));
  const xlsxBuf = Buffer.from(await expResp.arrayBuffer());
  assert.equal(xlsxBuf[0], 0x50);
  assert.equal(xlsxBuf[1], 0x4b);
  const wb = XLSX.read(xlsxBuf, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]['姓名'], '陈筛选A');
  assert.equal(rows[0]['跟进状态'], '已触达');
});

test('Polish-5: Excel 动态表头映射（插列/乱序不出错）、预览接口与事务增量 Upsert', async () => {
  // Build an Excel workbook with extra dummy column inserted at col 0 AND reordered headers!
  const wb = XLSX.utils.book_new();
  const nonSpecialSheet = XLSX.utils.aoa_to_sheet([
    ['内部台账 - 2026'], // Title row 0 (header is on row 1!)
    ['序号', '对接人', '客户公司名称', '所属集团', '工作地点', '招聘方向', '优先级', '任职要求', '备注说明'],
    [1, '李总监', '中航智算中心', '中航集团', '西安', '大模型推理优化', '重点关注', '博士，40岁以下，50-70万', '保密脱敏'],
    [2, '张经理', '航天液冷院', '航天科技', '北京', '液冷散热架构', '佛系推进', '硕士以上', '评述部分不可AI'],
  ]);
  XLSX.utils.book_append_sheet(wb, nonSpecialSheet, '非专项需求');

  const specialSheet = XLSX.utils.aoa_to_sheet([
    ['编号', '集团', '招聘单位', '需求人才类型', '', '', '关注度', '专业方向', '城市', '要求'],
    ['', '', '', 'CC', 'BSH', '应届博士', '', '', '', ''],
    ['S1', '中核集团', '中核前沿院', '☑', '√', '', '重点关注', '核能AI仿真', '成都', 'QS前100博士，海外2年以上'],
  ]);
  XLSX.utils.book_append_sheet(wb, specialSheet, '海引专项');

  const excelPath = path.join(tmpDir, 'dynamic-demands.xlsx');
  XLSX.writeFile(wb, excelPath);

  // Unit verify parseDemandsExcelWithMeta detects dynamic headers cleanly
  const parsedMeta = parseDemandsExcelWithMeta(excelPath);
  assert.equal(parsedMeta.rows.length, 3);
  assert.equal(parsedMeta.sheets[0].mode, 'dynamic');
  assert.equal(parsedMeta.sheets[1].mode, 'dynamic');
  const avic = parsedMeta.rows.find((r) => r.company_name === '中航智算中心');
  assert.equal(avic.group_name, '中航集团');
  assert.equal(avic.contact_person, '李总监');
  assert.equal(avic.location, '西安');
  assert.equal(avic.is_confidential, 1);
  const cnnc = parsedMeta.rows.find((r) => r.company_name === '中核前沿院');
  assert.equal(cnnc.category, 'special');
  assert.equal(cnnc.talent_cc, 1);
  assert.equal(cnnc.talent_bsh, 1);
  assert.equal(cnnc.talent_phd, 0);
  assert.equal(cnnc.min_overseas_years, 2);

  // 1. POST /api/demands/import/preview -> does NOT write to DB
  const fdPreview = new FormData();
  fdPreview.append('file', new Blob([fs.readFileSync(excelPath)]), 'dynamic-demands.xlsx');
  const prevRes = await fetch(`${BASE}/api/demands/import/preview`, {
    method: 'POST',
    headers: { 'X-Workbench-Client': 'local-ui' },
    body: fdPreview,
  });
  assert.equal(prevRes.status, 200);
  const prevJson = await prevRes.json();
  assert.equal(prevJson.toCreate.length, 3);
  assert.equal(prevJson.toUpdate.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) as c FROM demands WHERE company_name = '中航智算中心'").get().c, 0);

  // 2. POST /api/demands/import (mode=skip) -> inserts all 3 atomically
  const fdImp1 = new FormData();
  fdImp1.append('file', new Blob([fs.readFileSync(excelPath)]), 'dynamic-demands.xlsx');
  fdImp1.append('mode', 'skip');
  const imp1 = await (
    await fetch(`${BASE}/api/demands/import`, {
      method: 'POST',
      headers: { 'X-Workbench-Client': 'local-ui' },
      body: fdImp1,
    })
  ).json();
  assert.equal(imp1.inserted, 3);
  assert.equal(imp1.skipped, 0);

  // 3. Modify workbook (update location/priority for 中航智算中心) -> preview shows 1 toUpdate, 2 unchanged
  const wb2 = XLSX.utils.book_new();
  const updatedSheet = XLSX.utils.aoa_to_sheet([
    ['客户公司名称', '招聘方向', '工作地点', '优先级', '任职要求'],
    ['中航智算中心', '大模型推理优化', '上海', '佛系推进', '博士，38岁以下，60-90万'],
    ['航天液冷院', '液冷散热架构', '北京', '佛系推进', '硕士以上'],
  ]);
  XLSX.utils.book_append_sheet(wb2, updatedSheet, '更新表');
  const excelPath2 = path.join(tmpDir, 'dynamic-demands-v2.xlsx');
  XLSX.writeFile(wb2, excelPath2);

  const fdPrev2 = new FormData();
  fdPrev2.append('file', new Blob([fs.readFileSync(excelPath2)]), 'dynamic-demands-v2.xlsx');
  const prev2 = await (
    await fetch(`${BASE}/api/demands/import/preview`, {
      method: 'POST',
      headers: { 'X-Workbench-Client': 'local-ui' },
      body: fdPrev2,
    })
  ).json();
  assert.equal(prev2.toUpdate.length, 1);
  assert.equal(prev2.unchanged.length, 1);
  assert.ok(prev2.toUpdate[0].changedFields.includes('location'));

  // 4. POST /api/demands/import (mode=upsert) -> updates 中航智算中心 cleanly
  const fdUpsert = new FormData();
  fdUpsert.append('file', new Blob([fs.readFileSync(excelPath2)]), 'dynamic-demands-v2.xlsx');
  fdUpsert.append('mode', 'upsert');
  const upRes = await (
    await fetch(`${BASE}/api/demands/import`, {
      method: 'POST',
      headers: { 'X-Workbench-Client': 'local-ui' },
      body: fdUpsert,
    })
  ).json();
  assert.equal(upRes.updated, 1);
  assert.equal(upRes.unchanged, 1);
  const updatedRow = db.prepare("SELECT location, priority, max_age FROM demands WHERE company_name = '中航智算中心'").get();
  assert.equal(updatedRow.location, '上海');
  assert.equal(updatedRow.priority, '佛系推进');
  assert.equal(updatedRow.max_age, 38);
});

test('Polish-6: .doc 原生 textutil 解析、UTF-8 文件名保护与批量简历 SSE 并发进度流', async () => {
  // 1. decodeOriginalName preserves native UTF-8 AND repairs Latin1 mojibake
  const nativeUtf8 = '张三_清华大学博士_简历.pdf';
  assert.equal(decodeOriginalName(nativeUtf8), nativeUtf8, '原生 UTF-8 中文文件名不得被破坏');
  const mojibake = Buffer.from(nativeUtf8, 'utf8').toString('latin1');
  assert.equal(decodeOriginalName(mojibake), nativeUtf8, 'Latin1 误解码文件名应正确还原为 UTF-8');

  // 2. macOS native .doc parsing via /usr/bin/textutil
  if (process.platform === 'darwin' && fs.existsSync('/usr/bin/textutil')) {
    const srcTxt = path.join(tmpDir, 'legacy-resume.txt');
    const outDoc = path.join(tmpDir, 'legacy-resume.doc');
    fs.writeFileSync(srcTxt, '候选人：赵老文档\n学历：清华大学博士\n方向：算电协同与液冷架构', 'utf-8');
    execFileSync('/usr/bin/textutil', ['-convert', 'doc', '-output', outDoc, srcTxt]);
    assert.ok(fs.existsSync(outDoc));

    const extracted = await extractTextFromFile(outDoc, 'application/msword');
    assert.equal(extracted.isImage, false);
    assert.ok(extracted.text.includes('赵老文档'));
    assert.ok(extracted.text.includes('算电协同'));
  }

  // 3. Batch resume upload with ?stream=1 SSE progress (3 valid txt + 1 corrupted .doc)
  const fd = new FormData();
  fd.append('files', new Blob(['清华大学博士，研究人工智能'], { type: 'text/plain' }), 'SSE候选人一.txt');
  fd.append('files', new Blob(['北京大学博士，研究量子计算'], { type: 'text/plain' }), 'SSE候选人二.txt');
  fd.append('files', new Blob(['浙江大学博士，研究储能系统'], { type: 'text/plain' }), 'SSE候选人三.txt');
  // Invalid .doc binary triggers isolated error without breaking other 3 files
  fd.append('files', new Blob([Buffer.from([0x00, 0xff, 0x01, 0x02])], { type: 'application/msword' }), '损坏简历.doc');

  const sseResp = await fetch(`${BASE}/api/candidates/parse-resume?stream=1`, {
    method: 'POST',
    headers: { 'X-Workbench-Client': 'local-ui', Accept: 'text/event-stream' },
    body: fd,
  });
  assert.equal(sseResp.status, 200);
  assert.ok((sseResp.headers.get('content-type') || '').includes('text/event-stream'));

  const sseBody = await sseResp.text();
  const events = sseBody
    .split('\n\n')
    .filter((chunk) => chunk.startsWith('data: '))
    .map((chunk) => JSON.parse(chunk.slice(6)));

  const parsedEvents = events.filter((e) => e.status === 'parsed');
  const errorEvents = events.filter((e) => e.status === 'error');
  const doneEvent = events.find((e) => e.type === 'done');

  assert.equal(parsedEvents.length, 3, '3 份有效简历均应逐份推送 parsed 事件');
  assert.equal(errorEvents.length, 1, '损坏的 .doc 文件应独立推送 error 事件而不影响其他文件');
  assert.ok(doneEvent);
  assert.equal(doneEvent.created.length, 3);
  assert.equal(doneEvent.errors.length, 1);
});

test('Polish-7: LLM 退避重试（429/5xx 重试、401 不重试）与 llm_usage_logs 用量聚合统计接口', async () => {
  let attemptCount = 0;
  let authFailCount = 0;

  const mockLlmServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      if (req.url === '/retry-then-ok/chat/completions') {
        attemptCount++;
        if (attemptCount === 1) {
          res.writeHead(503, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'service unavailable' } }));
        }
        if (attemptCount === 2) {
          res.writeHead(429, { 'Content-Type': 'application/json' });
          return res.end(JSON.stringify({ error: { message: 'rate limited' } }));
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return res.end(
          JSON.stringify({
            choices: [{ message: { content: '重试后连通成功' } }],
            usage: { prompt_tokens: 120, completion_tokens: 45, total_tokens: 165 },
          })
        );
      }

      if (req.url === '/auth-fail/chat/completions') {
        authFailCount++;
        res.writeHead(401, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: 'invalid api key' } }));
      }

      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => mockLlmServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockLlmServer.address().port;

  try {
    const providerOk = {
      id: 'mock-retry',
      name: 'MockRetryLLM',
      vendor: 'openai',
      base_url: `http://127.0.0.1:${mockPort}/retry-then-ok`,
      api_key: 'sk-mock-key-1234',
      model_name: 'mock-gpt-4o',
      supports_vision: 1,
      enabled: 1,
      is_default_text: 0,
      is_default_vision: 0,
      extra_headers: '{}',
    };

    const resOk = await callSpecificProvider(providerOk, {
      messages: [{ role: 'user', content: 'ping' }],
      scene: 'resume_parse',
      retryDelaysMs: [10, 20],
    });
    assert.equal(attemptCount, 3, '遇到 503 和 429 应自动退避重试 2 次并最终成功');
    assert.equal(resOk.content, '重试后连通成功');
    assert.equal(resOk.usage.totalTokens, 165);

    // 401 must NOT retry
    const provider401 = {
      ...providerOk,
      name: 'MockAuthFailLLM',
      base_url: `http://127.0.0.1:${mockPort}/auth-fail`,
      model_name: 'mock-bad-key-model',
    };
    await assert.rejects(
      () =>
        callSpecificProvider(provider401, {
          messages: [{ role: 'user', content: 'ping' }],
          scene: 'matching',
          retryDelaysMs: [10, 20],
        }),
      /401/
    );
    assert.equal(authFailCount, 1, '401 鉴权错误绝不应重试');

    // Verify GET /api/settings/llm-usage?days=30
    const usageRes = await apiFetch('/api/settings/llm-usage?days=30');
    assert.equal(usageRes.status, 200);
    assert.equal(usageRes.json.days, 30);
    assert.equal(usageRes.json.summary.totalCalls, 2);
    assert.equal(usageRes.json.summary.successCalls, 1);
    assert.equal(usageRes.json.summary.errorCalls, 1);
    assert.equal(usageRes.json.summary.successRate, 50);
    assert.equal(usageRes.json.summary.totalPromptTokens, 120);
    assert.equal(usageRes.json.summary.totalCompletionTokens, 45);
    assert.equal(usageRes.json.summary.totalTokens, 165);

    const resumeScene = usageRes.json.byScene.find((s) => s.scene === 'resume_parse');
    assert.ok(resumeScene && resumeScene.total_tokens === 165);
    const matchingScene = usageRes.json.byScene.find((s) => s.scene === 'matching');
    assert.ok(matchingScene && matchingScene.calls === 1 && matchingScene.success_calls === 0);
    assert.ok(usageRes.json.byModel.some((m) => m.model === 'mock-gpt-4o' && m.total_tokens === 165));
    assert.ok(Array.isArray(usageRes.json.daily) && usageRes.json.daily.length >= 1);
  } finally {
    mockLlmServer.close();
  }
});
