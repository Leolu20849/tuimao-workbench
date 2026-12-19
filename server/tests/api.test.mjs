import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// Isolate workspace data directory before loading server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-api-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase, UPLOADS_DIR } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const { createDatabaseBackup, listBackups } = await import('../dist/services/backup.js');

initDatabase();
// Clear LLM keys so parse-resume / matching use deterministic local path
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

test('P0-1: 候选人多因子查重、合并更新保留历史跟进与推荐 + 防撞单预警', async () => {
  // 1. Create initial candidate
  const c1 = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '张伟',
      phone: '138-0013-8000',
      email: 'ZhangWei@Example.com',
      wechat: 'wx_zhangwei',
      university: '清华大学 / ETH Zurich',
      current_company: '某云厂商',
      current_title: '高级研究员',
      birth_year: 1992,
      skills: ['大模型'],
      notes: '初始沟通意愿强',
    }),
  });
  assert.equal(c1.status, 201);
  const candId = c1.json.id;
  assert.ok(c1.json.school_tags.includes('海外高校'));
  assert.ok(c1.json.school_tags.includes('C9'));

  // Add a historical activity
  const actRes = await apiFetch(`/api/candidates/${candId}/activities`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: '微信', content: '首次深聊，期望60W+' }),
  });
  assert.equal(actRes.status, 201);

  // Create two demands in the SAME group
  const d1 = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '华能集团',
      company_name: '华能人工智能院',
      directions: '大模型',
      requirements: '博士，40岁以下',
    }),
  });
  const d2 = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '华能集团',
      company_name: '华能算力中心',
      directions: '算力调度',
      requirements: '博士',
    }),
  });
  assert.equal(d1.status, 201);
  assert.equal(d2.status, 201);

  // Recommend candidate to d1 and then mark as 已淘汰
  const rec1 = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candId, demand_id: d1.json.id, stage: '已推荐' }),
  });
  assert.equal(rec1.status, 201);
  await apiFetch(`/api/matching/recommendations/${rec1.json.id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ stage: '已淘汰' }),
  });

  // 2. Dedup check API: high-confidence by normalized phone/email/wechat
  const dedupPhone = await apiFetch('/api/candidates/dedup-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '别名', phone: '+86 138 0013 8000' }),
  });
  assert.equal(dedupPhone.status, 200);
  assert.equal(dedupPhone.json.hasDuplicates, true);
  assert.equal(dedupPhone.json.matches[0].confidence, 'high');
  assert.equal(dedupPhone.json.matches[0].candidate.id, candId);

  // Dedup check API: suspected by name + university overlap
  const dedupSuspected = await apiFetch('/api/candidates/dedup-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '张伟', university: '清华大学' }),
  });
  assert.equal(dedupSuspected.json.hasDuplicates, true);
  assert.equal(dedupSuspected.json.matches[0].confidence, 'suspected');

  // 3. POST /api/candidates default 'warn' returns 409 duplicateWarning
  const dupWarn = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '张伟',
      email: 'zhangwei@example.com',
      current_company: '新大厂AI Lab',
      expected_salary_text: '70-85万',
      skills: ['算力调度'],
    }),
  });
  assert.equal(dupWarn.status, 409);
  assert.equal(dupWarn.json.duplicateWarning, true);

  // 4. POST /api/candidates with onDuplicate='merge' preserves ID, activities, recommendations, non-empty fields
  const merged = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '张伟',
      email: 'zhangwei@example.com',
      current_company: '新大厂AI Lab',
      expected_salary_text: '70-85万',
      phone: '', // Empty incoming should NOT wipe existing phone!
      skills: ['算力调度'],
      onDuplicate: 'merge',
    }),
  });
  assert.equal(merged.status, 200);
  assert.equal(merged.json.merged, true);
  assert.equal(merged.json.candidate.id, candId);
  assert.equal(merged.json.candidate.phone, '138-0013-8000', '合并更新绝不能清空已有非空手机号');
  assert.equal(merged.json.candidate.current_company, '新大厂AI Lab');
  assert.ok(merged.json.candidate.skills.includes('大模型'));
  assert.ok(merged.json.candidate.skills.includes('算力调度'));

  const detail = await apiFetch(`/api/candidates/${candId}`);
  assert.ok(detail.json.activities.some((a) => a.content.includes('首次深聊')), '原历史跟进必须保留');
  assert.ok(detail.json.activities.some((a) => a.content.includes('合并更新简历')), '应自动写入合并更新跟进记录');
  assert.equal(detail.json.recommendations.length, 1, '原推荐记录必须保留');

  // 5. Conflict check for same group (d2 in 华能集团 where candidate was 已淘汰 in d1)
  const conflictCheck = await apiFetch(`/api/matching/conflict-check?candidateId=${candId}&demandId=${d2.json.id}`);
  assert.equal(conflictCheck.status, 200);
  assert.equal(conflictCheck.json.hasConflict, true);
  assert.equal(conflictCheck.json.conflicts[0].type, 'same_group');
  assert.equal(conflictCheck.json.conflicts[0].is_rejected, true);

  // POST /api/matching/recommend without force -> 409 conflictWarning
  const blockedRec = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candId, demand_id: d2.json.id }),
  });
  assert.equal(blockedRec.status, 409);
  assert.equal(blockedRec.json.conflictWarning, true);

  // POST /api/matching/recommend with force: true -> succeeds (201)
  const forcedRec = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candId, demand_id: d2.json.id, force: true }),
  });
  assert.equal(forcedRec.status, 201);

  // 6. Save and read recommendation report (P0-4)
  const saveRep = await apiFetch(`/api/matching/recommendations/${forcedRec.json.id}/report`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ report_content: '# 推荐报告\n\n候选人自评：具备丰富算力调度经验。' }),
  });
  assert.equal(saveRep.status, 200);
  assert.equal(saveRep.json.has_report, true);
  assert.ok(saveRep.json.report_content.includes('候选人自评'));

  const detailAfterReport = await apiFetch(`/api/candidates/${candId}`);
  const recWithReport = detailAfterReport.json.recommendations.find((r) => r.id === forcedRec.json.id);
  assert.equal(recWithReport.has_report, true);
  assert.ok(recWithReport.report_content.includes('候选人自评'));
});

test('P0-5: PUT /api/demands/:id 切换优先级绝不覆写人工硬规则 + 删除附件重算 doc_summary', async () => {
  // Create demand with manual hard rules that differ from requirements text
  const created = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company_name: '硬规则保护研究院',
      priority: '重点关注',
      requirements: '熟悉分布式系统', // No age/salary/confidential keywords in text!
      max_age: 38,
      min_degree: '博士',
      min_overseas_years: 2.5,
      salary_max: 75,
      school_requirement: 'QS前100 / 985',
      is_confidential: 1,
      confidential_note: '人工锁定保密',
      no_ai_comment: 1,
    }),
  });
  assert.equal(created.status, 201);
  const demandId = created.json.id;

  // Toggle priority ONLY
  const toggled = await apiFetch(`/api/demands/${demandId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ priority: '佛系推进' }),
  });
  assert.equal(toggled.status, 200);
  assert.equal(toggled.json.priority, '佛系推进');
  assert.equal(toggled.json.max_age, 38, '切换优先级不能覆写 max_age');
  assert.equal(toggled.json.min_degree, '博士', '切换优先级不能覆写 min_degree');
  assert.equal(toggled.json.min_overseas_years, 2.5, '切换优先级不能覆写 min_overseas_years');
  assert.equal(toggled.json.salary_max, 75, '切换优先级不能覆写 salary_max');
  assert.equal(toggled.json.school_requirement, 'QS前100 / 985');
  assert.equal(toggled.json.is_confidential, 1);
  assert.equal(toggled.json.confidential_note, '人工锁定保密');
  assert.equal(toggled.json.no_ai_comment, 1);

  // Upload two text attachments
  const uploadTextAtt = async (filename, content) => {
    const fd = new FormData();
    fd.append('file', new Blob([content], { type: 'text/plain' }), filename);
    const res = await fetch(`${BASE}/api/demands/${demandId}/attachments`, {
      method: 'POST',
      headers: { 'X-Workbench-Client': 'local-ui' },
      body: fd,
    });
    return { status: res.status, json: await res.json() };
  };

  const att1 = await uploadTextAtt('jd1.txt', '岗位一：液冷架构师，要求熟悉服务器散热');
  const att2 = await uploadTextAtt('jd2.txt', '岗位二：算电协同专家，要求熟悉微电网');
  assert.equal(att1.status, 201);
  assert.equal(att2.status, 201);

  const afterTwo = await apiFetch(`/api/demands/${demandId}`);
  assert.ok(afterTwo.json.doc_summary.includes('液冷架构师'));
  assert.ok(afterTwo.json.doc_summary.includes('算电协同专家'));

  // Delete first attachment -> doc_summary should immediately drop jd1 and keep jd2
  const del1 = await apiFetch(`/api/demands/${demandId}/attachments/${att1.json.id}`, { method: 'DELETE' });
  assert.equal(del1.status, 200);
  const afterDel1 = await apiFetch(`/api/demands/${demandId}`);
  assert.ok(!afterDel1.json.doc_summary.includes('液冷架构师'), '删除附件后 doc_summary 不应残留旧摘要');
  assert.ok(afterDel1.json.doc_summary.includes('算电协同专家'));

  // Delete second attachment -> doc_summary should become empty string
  await apiFetch(`/api/demands/${demandId}/attachments/${att2.json.id}`, { method: 'DELETE' });
  const afterDel2 = await apiFetch(`/api/demands/${demandId}`);
  assert.equal(afterDel2.json.doc_summary, '', '无剩余附件时 doc_summary 应置空');
});

test('P0-5: 微信 imageDataUrl 截图落盘 + 软删除与回收站恢复 + 彻底清理磁盘文件', async () => {
  const c = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '截图测试候选人', phone: '13911112222' }),
  });
  assert.equal(c.status, 201);
  const candId = c.json.id;

  // 1x1 transparent PNG data URL
  const pngDataUrl =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  // Save activity with pasted screenshot data URL
  const act = await apiFetch(`/api/candidates/${candId}/activities`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: '微信', content: '微信沟通截图记录', imageDataUrl: pngDataUrl }),
  });
  assert.equal(act.status, 201);
  assert.ok(act.json.screenshot_path.startsWith('screenshots/wx-'));
  const diskFile = path.join(UPLOADS_DIR, act.json.screenshot_path);
  assert.ok(fs.existsSync(diskFile), '微信截图必须实际落盘到 data/uploads/screenshots/');

  // Accessible via local /uploads/
  const imgResp = await fetch(`${BASE}/uploads/${act.json.screenshot_path}`);
  assert.equal(imgResp.status, 200);
  assert.equal(imgResp.headers.get('cross-origin-resource-policy'), 'same-site');

  // Soft delete candidate -> invisible in normal list & dedup-check, visible in /trash
  const softDel = await apiFetch(`/api/candidates/${candId}`, { method: 'DELETE' });
  assert.equal(softDel.status, 200);
  assert.equal(softDel.json.softDeleted, true);

  const listAfterDel = await apiFetch('/api/candidates');
  assert.ok(!listAfterDel.json.some((x) => x.id === candId));

  const dedupAfterDel = await apiFetch('/api/candidates/dedup-check', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ phone: '13911112222' }),
  });
  assert.equal(dedupAfterDel.json.hasDuplicates, false, '查重必须忽略软删除记录');

  const trash = await apiFetch('/api/candidates/trash');
  assert.ok(trash.json.some((x) => x.id === candId));
  assert.ok(fs.existsSync(diskFile), '软删除时不得删除磁盘截图文件');

  // Restore candidate
  const restored = await apiFetch(`/api/candidates/${candId}/restore`, { method: 'POST' });
  assert.equal(restored.status, 200);
  const listAfterRestore = await apiFetch('/api/candidates');
  assert.ok(listAfterRestore.json.some((x) => x.id === candId));

  // Permanent delete cleans up disk screenshot file
  const perm = await apiFetch(`/api/candidates/${candId}/permanent`, { method: 'DELETE' });
  assert.equal(perm.status, 200);
  assert.ok(!fs.existsSync(diskFile), '彻底删除时必须同步清理磁盘截图文件');
});

test('P0-5: CORS 安全加固与跨站攻击拒绝 (/api 和 /uploads)', async () => {
  // Evil cross-site Origin rejected on /api/candidates
  const evilOriginRes = await fetch(`${BASE}/api/candidates`, {
    headers: { Origin: 'https://evil-attacker.example' },
  });
  assert.equal(evilOriginRes.status, 403);
  assert.equal(evilOriginRes.headers.get('access-control-allow-origin'), null);

  // Evil cross-site Preflight OPTIONS rejected
  const evilPreflight = await fetch(`${BASE}/api/candidates`, {
    method: 'OPTIONS',
    headers: {
      Origin: 'https://evil-attacker.example',
      'Access-Control-Request-Method': 'POST',
    },
  });
  assert.equal(evilPreflight.status, 403);

  // Evil Referer rejected on /uploads
  const evilRefererUploads = await fetch(`${BASE}/uploads/anything.png`, {
    headers: { Referer: 'https://evil-attacker.example/steal.html' },
  });
  assert.equal(evilRefererUploads.status, 403);

  // Sec-Fetch-Site: cross-site rejected on /api
  const crossSiteFetch = await fetch(`${BASE}/api/demands`, {
    headers: { 'Sec-Fetch-Site': 'cross-site' },
  });
  assert.equal(crossSiteFetch.status, 403);

  // Whitelisted local Vite Origin allowed
  const viteAllowed = await fetch(`${BASE}/api/health`, {
    headers: { Origin: 'http://localhost:5173' },
  });
  assert.equal(viteAllowed.status, 200);
  assert.equal(viteAllowed.headers.get('access-control-allow-origin'), 'http://localhost:5173');
});

test('P0-5: SQLite VACUUM INTO 一致性热备份与滚动保留策略', async () => {
  const backupRes = await apiFetch('/api/settings/backup', { method: 'POST' });
  assert.equal(backupRes.status, 200);
  assert.equal(backupRes.json.ok, true);
  const backupPath = backupRes.json.backup.file_path;
  assert.ok(fs.existsSync(backupPath), '备份文件必须存在');

  // Open the snapshot with node:sqlite to verify it is a valid, consistent SQLite database
  const snapDb = new DatabaseSync(backupPath, { readOnly: true });
  const tables = snapDb
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all()
    .map((r) => r.name);
  snapDb.close();
  assert.ok(tables.includes('candidates'));
  assert.ok(tables.includes('demands'));
  assert.ok(tables.includes('recommendations'));

  // Test rolling retention (keep 3 out of 5 synthetic date snapshots)
  const customBackupDir = path.join(tmpDir, 'retention-test');
  for (const day of ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05']) {
    createDatabaseBackup({ backupDir: customBackupDir, dateStr: day, keepDays: 3, force: true });
  }
  const remaining = listBackups(customBackupDir);
  assert.equal(remaining.length, 3, '滚动保留应只留最新 3 份');
  assert.deepEqual(
    remaining.map((r) => r.file_name),
    ['workbench-2026-12-05.db', 'workbench-2026-12-04.db', 'workbench-2026-12-03.db']
  );
});

test('P0-1 & P0-5: 批量简历上传查重 (warn/skip 清理临时文件) + 需求软删除/恢复/彻底删除清理附件', async () => {
  // 1. Upload first resume file (no AI key -> local filename becomes name)
  const fd1 = new FormData();
  fd1.append('files', new Blob(['清华大学博士，研究人工智能与大模型'], { type: 'text/plain' }), '李明博士.txt');
  const r1 = await fetch(`${BASE}/api/candidates/parse-resume`, {
    method: 'POST',
    headers: { 'X-Workbench-Client': 'local-ui' },
    body: fd1,
  });
  assert.equal(r1.status, 201);
  const j1 = await r1.json();
  assert.equal(j1.created.length, 1);
  const candId = j1.created[0].id;

  // Give the candidate a university so name + university triggers suspected duplicate
  await apiFetch(`/api/candidates/${candId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ university: '清华大学', current_company: '清智研究院' }),
  });

  // Re-test resolve-duplicate skip cleans up stored file
  const tempFileName = 'temp-skip-check.txt';
  const tempFilePath = path.join(UPLOADS_DIR, tempFileName);
  fs.writeFileSync(tempFilePath, 'temp resume');
  const skipRes = await apiFetch('/api/candidates/resolve-duplicate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      action: 'skip',
      candidateData: { name: '李明博士', resume_stored_path: tempFileName },
    }),
  });
  assert.equal(skipRes.status, 200);
  assert.equal(skipRes.json.skipped, true);
  assert.ok(!fs.existsSync(tempFilePath), '跳过重复简历时应同步清理临时上传文件');

  // 2. Demand soft delete -> trash -> restore -> permanent delete cleans attachment file
  const dem = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company_name: '回收站测试单位', directions: '液冷' }),
  });
  const demId = dem.json.id;

  const attFd = new FormData();
  attFd.append('file', new Blob(['测试附件内容'], { type: 'text/plain' }), 'jd-trash.txt');
  const attResp = await fetch(`${BASE}/api/demands/${demId}/attachments`, {
    method: 'POST',
    headers: { 'X-Workbench-Client': 'local-ui' },
    body: attFd,
  });
  const attJson = await attResp.json();
  const attDiskPath = path.join(UPLOADS_DIR, attJson.stored_path);
  assert.ok(fs.existsSync(attDiskPath));

  // Soft delete
  const sd = await apiFetch(`/api/demands/${demId}`, { method: 'DELETE' });
  assert.equal(sd.status, 200);
  const demList = await apiFetch('/api/demands');
  assert.ok(!demList.json.some((d) => d.id === demId));
  const demTrash = await apiFetch('/api/demands/trash');
  assert.ok(demTrash.json.some((d) => d.id === demId));
  assert.ok(fs.existsSync(attDiskPath), '需求软删除时附件必须保留以便恢复');

  // Restore
  const rest = await apiFetch(`/api/demands/${demId}/restore`, { method: 'POST' });
  assert.equal(rest.status, 200);
  const demList2 = await apiFetch('/api/demands');
  assert.ok(demList2.json.some((d) => d.id === demId));

  // Permanent delete removes attachment from disk
  const perm = await apiFetch(`/api/demands/${demId}/permanent`, { method: 'DELETE' });
  assert.equal(perm.status, 200);
  assert.ok(!fs.existsSync(attDiskPath), '需求彻底删除时必须同步清理磁盘附件');
});
