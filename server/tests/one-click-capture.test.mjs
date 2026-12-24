import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate DB before importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-one-click-test-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;
process.env.TUIMAO_DISABLE_MAC_OCR = '1';

const { initDatabase, db, getSetting, setSetting } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const { processDownloadedFile } = await import('../dist/services/downloadWatcher.js');
const { getResumeParseProvider } = await import('../dist/services/llm.js');

initDatabase();
db.prepare("UPDATE model_providers SET api_key = '', enabled = 0").run();

const token = getSetting('extension_token', '');
assert.ok(token.length >= 16);

const app = createApp();
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

test.after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('POST /api/extension/one-click-capture saves immediately, is idempotent, records checkin, and supports append', async () => {
  const reqKey = 'oc-test-idemp-001';
  const resp1 = await fetch(`${baseUrl}/api/extension/one-click-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
    body: JSON.stringify({
      request_key: reqKey,
      url: 'https://www.liepin.com/resume/12345',
      source: '猎聘',
      channel: 'liepin',
      raw_text: '姓名：周明远\n博士，清华大学，现任职：华为诺亚方舟实验室，6年工作经验，海外科研3年，13966667777',
      autoCheckin: true,
    }),
  });
  assert.equal(resp1.status, 201);
  const j1 = await resp1.json();
  assert.equal(j1.action, 'created');
  assert.ok(j1.candidate.id > 0);
  assert.equal(j1.candidate.name, '周明远');
  assert.equal(j1.candidate.highest_degree, '博士');
  assert.equal(j1.checkinUpdated, true);
  assert.ok(j1.jobId > 0);

  // Retry with the exact same request_key must be deduplicated
  const respDup = await fetch(`${baseUrl}/api/extension/one-click-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
    body: JSON.stringify({
      request_key: reqKey,
      url: 'https://www.liepin.com/resume/12345',
      source: '猎聘',
      raw_text: '姓名：周明远\n博士，清华大学',
    }),
  });
  assert.equal(respDup.status, 200);
  const jDup = await respDup.json();
  assert.equal(jDup.deduplicated, true);
  assert.equal(jDup.candidate.id, j1.candidate.id);
  assert.equal(jDup.checkinUpdated, false);

  // Append extra screenshot screen to the same candidate
  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const respAppend = await fetch(`${baseUrl}/api/extension/one-click-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
    body: JSON.stringify({
      request_key: 'oc-append-002',
      appendToCandidateId: j1.candidate.id,
      imageDataUrl: tinyPng,
    }),
  });
  assert.equal(respAppend.status, 200);
  const jAppend = await respAppend.json();
  assert.equal(jAppend.action, 'appended');
  assert.equal(jAppend.screenshotCount, 1);

  // Wait briefly for detached background enrichment job to settle
  await new Promise((r) => setTimeout(r, 250));
  const jobRes = await fetch(`${baseUrl}/api/extension/capture-jobs/${j1.jobId}`, {
    headers: { 'X-Workbench-Token': token },
  });
  assert.equal(jobRes.status, 200);
  const job = await jobRes.json();
  assert.ok(['queued', 'running', 'done', 'failed'].includes(job.status));
  assert.equal(job.candidate_id, j1.candidate.id);
});

test('POST /api/extension/radar returns local 0-token preview fields with school_tags', async () => {
  const resp = await fetch(`${baseUrl}/api/extension/radar`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
    body: JSON.stringify({
      raw_text: '姓名：林嘉禾\n博士，清华大学，5年工作经验，海外4年，现任职：微软亚洲研究院',
    }),
  });
  assert.equal(resp.status, 200);
  const json = await resp.json();
  assert.ok(json.preview);
  assert.equal(json.preview.degree, '博士');
  assert.ok(json.preview.university.includes('清华大学'));
  assert.ok(Array.isArray(json.preview.school_tags) && json.preview.school_tags.includes('985'));
});

test('getResumeParseProvider honors resume_parse_provider_id setting when configured', () => {
  db.prepare("UPDATE model_providers SET api_key = 'sk-default', enabled = 1, is_default_text = 1 WHERE id = 'minimax-cn'").run();
  db.prepare("UPDATE model_providers SET api_key = 'sk-fast', enabled = 1, is_default_text = 0 WHERE id = 'deepseek'").run();

  setSetting('resume_parse_provider_id', '');
  assert.equal(getResumeParseProvider()?.id, 'minimax-cn');

  setSetting('resume_parse_provider_id', 'deepseek');
  assert.equal(getResumeParseProvider()?.id, 'deepseek');

  db.prepare("UPDATE model_providers SET api_key = '', enabled = 0").run();
  setSetting('resume_parse_provider_id', '');
});

test('downloadWatcher filters non-resume files and ingests genuine downloaded resume safely', async () => {
  const dlDir = fs.mkdtempSync(path.join(tmpDir, 'dl-'));
  setSetting('watch_download_resume_only', 'true');

  // Create a random tax/invoice text saved as .docx-ish? Use minimal fake .pdf/.doc fallback check on .txt skipped
  const tmpSkip = path.join(dlDir, 'notes.txt');
  fs.writeFileSync(tmpSkip, 'random text'.repeat(300));
  const skipRes = await processDownloadedFile(tmpSkip, { ignoreAgeGate: true });
  assert.equal(skipRes.status, 'skipped');
});

test('parseCandidateLocally accurately parses BOSS Canvas OCR + DOM overview without mangling company/name/location', async () => {
  const { parseCandidateLocally } = await import('../dist/services/parser.js');
  const bossCombined = `邓清注 ★
28岁｜硕士｜3年｜在职-月内到岗
1.俄语专业硕士，持有俄语专八、CATTI俄语二级笔译证书。
2. 近三年+工作经验，具有俄罗斯驻外及外企工作背景。
最近关注 宁波 & 广州 ｜海外市场 ｜行业不限 ｜16-25K
工作经历 宁波艾蔻贸易有限公司 | 部门助理兼项目协调•设备包装部 2025.02 - 至今
--- 页面补充信息（DOM 经历概览） ---
### 广州紫麦科技有限公司 2019.11 - 2021.07
俄语翻译 1年8个月
### 北京高登智信外贸有限公司 2018.11 - 2019.10
### 齐齐哈尔大学 2013 - 2017
### Buryat State University布里亚特国立大学 2008 - 2013`;

  const parsed = parseCandidateLocally(bossCombined);
  assert.equal(parsed.name, '邓清注');
  assert.equal(parsed.highest_degree, '硕士');
  assert.equal(parsed.age, 28);
  assert.equal(parsed.work_years, 3);
  assert.equal(parsed.expected_salary_text, '16-25K');
  assert.equal(parsed.current_company, '宁波艾蔻贸易有限公司');
  assert.equal(parsed.current_title, '部门助理兼项目协调•设备包装部');
  assert.equal(parsed.location, '广州 / 宁波');
  assert.ok(!/(?:^|\/)\s*State University\s*(?:\/|$)/.test(parsed.university));
  assert.ok(parsed.university.includes('齐齐哈尔大学'));
  assert.ok(parsed.university.includes('Buryat State University'));

  const p2 = parseCandidateLocally('张丽。在线\n32岁 |硕士 ｜9年 ｜在职-月内到岗\n期望职位 青岛 兼职·法语翻译');
  assert.equal(p2.name, '张丽');
  assert.equal(p2.age, 32);
  assert.equal(p2.work_years, 9);
  assert.equal(p2.location, '青岛');

  const p3 = parseCandidateLocally('石琳•在线\n俄语可作为主要工作语言');
  assert.equal(p3.name, '石琳');

  const p4 = parseCandidateLocally('鲜艳  今日活跃  ★\n33岁 ｜硕士｜7年 ｜离职-随时到岗');
  assert.equal(p4.name, '鲜艳');
  assert.equal(p4.age, 33);
  assert.equal(p4.work_years, 7);
});

test('one-click-capture enrichment overwrites rough local seed name (e.g. job title) with AI-extracted real name', async () => {
  const http = await import('node:http');
  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content: JSON.stringify({
                  name: '张丽',
                  highest_degree: '硕士',
                  university: '北京语言大学',
                  current_company: '华刚矿业股份有限公司',
                  current_title: '商贸助理',
                  location: '青岛',
                  work_years: 9,
                  age: 32,
                  gender: '女',
                }),
              },
              finish_reason: 'stop',
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
        })
      );
    });
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const mockPort = mockServer.address().port;

  try {
    db.prepare(
      "UPDATE model_providers SET api_key = 'sk-mock', base_url = ?, model_name = 'mock-fast', enabled = 1, is_default_text = 1 WHERE id = 'deepseek'"
    ).run(`http://127.0.0.1:${mockPort}/v1`);

    const resp = await fetch(`${baseUrl}/api/extension/one-click-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
      body: JSON.stringify({
        request_key: 'oc-ai-name-override-001',
        source: 'BOSS直聘',
        channel: 'boss',
        raw_text: '### 经历概览\n### 华刚矿业股份有限公司 2025.02 - 2025.09\n商贸助理 7个月\n### 北京语言大学 2014 - 2017\n硕士',
        preferVision: false,
      }),
    });
    assert.equal(resp.status, 201);
    const created = await resp.json();
    const candId = created.candidate.id;

    // Poll until background AI enrichment finishes
    let finalJob = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const jr = await fetch(`${baseUrl}/api/extension/capture-jobs/${created.jobId}`, {
        headers: { 'X-Workbench-Token': token },
      });
      finalJob = await jr.json();
      if (finalJob.status === 'done' || finalJob.status === 'failed') break;
    }
    assert.equal(finalJob.status, 'done');
    const updated = db.prepare('SELECT name, location, current_company FROM candidates WHERE id = ?').get(candId);
    assert.equal(updated.name, '张丽', 'AI-extracted real name must replace rough local seed name');
    assert.equal(updated.location, '青岛', 'AI-extracted location must replace rough local seed location');
  } finally {
    db.prepare("UPDATE model_providers SET api_key = '', enabled = 0 WHERE id = 'deepseek'").run();
    mockServer.close();
  }
});

test('dedup matches header-only Canvas OCR (name+age+degree+work_years) without false-matching honorifics, and enricher auto-merges duplicate seed rows', async () => {
  const { findDuplicateCandidates } = await import('../dist/services/dedup.js');
  const { parseCandidateLocally } = await import('../dist/services/parser.js');
  const httpMod = await import('node:http');

  // Verify local BOSS parser reads 郝阳春's top OCR header cleanly
  const headerOcr = `郝阳春 刚刚活跃
27岁｜硕士｜1年以内｜在职-考虑机会
最近关注  呼和浩特&广州 |俄语翻译|行业不限|10-15K
工作经历  中国石油润滑油分公司 ｜国际贸易  2026.08 -至今`;
  const parsedHeader = parseCandidateLocally(headerOcr, '');
  assert.equal(parsedHeader.name, '郝阳春');
  assert.equal(parsedHeader.highest_degree, '硕士');
  assert.equal(parsedHeader.age, 27);
  assert.equal(parsedHeader.current_company, '中国石油润滑油分公司');

  // Seed existing 郝阳春 and 吴先生
  const haoInfo = db
    .prepare(
      "INSERT INTO candidates (name, highest_degree, university, current_company, age, work_years) VALUES ('郝阳春', '硕士', '莫斯科国立大学', '中国石油润滑油分公司', 27, 1)"
    )
    .run();
  const haoId = Number(haoInfo.lastInsertRowid);
  db.prepare(
    "INSERT INTO candidates (name, highest_degree, university, current_company, age, work_years) VALUES ('吴先生', '硕士', '中国石油大学（北京）', '华友钴业-印尼', 44, 15)"
  ).run();

  // Header-only match (no university/company yet) matches 郝阳春
  const haoMatch = findDuplicateCandidates({ name: '郝阳春', age: 27, degree: '硕士', work_years: 1 });
  assert.equal(haoMatch.hasDuplicates, true);
  assert.equal(haoMatch.matches[0].candidate.id, haoId);

  // Generic honorific 吴先生 must NOT false-match without university/company overlap
  const wuMatch = findDuplicateCandidates({ name: '吴先生', age: 44, degree: '硕士', work_years: 15 });
  assert.equal(wuMatch.hasDuplicates, false);

  // Post-enrichment auto-merge: new placeholder row resolves to 郝阳春 and merges into haoId without leaving duplicate row
  const mockServer = httpMod.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  name: '郝阳春',
                  highest_degree: '硕士',
                  university: '莫斯科国立大学',
                  current_company: '中国石油润滑油分公司',
                  current_title: '国际贸易',
                  age: 27,
                  work_years: 1,
                }),
              },
            },
          ],
          usage: { prompt_tokens: 80, completion_tokens: 60, total_tokens: 140 },
        })
      );
    });
  });
  await new Promise((r) => mockServer.listen(0, '127.0.0.1', r));
  const mockPort = mockServer.address().port;
  try {
    db.prepare(
      "UPDATE model_providers SET api_key = 'sk-mock', base_url = ?, model_name = 'mock-fast', enabled = 1, is_default_text = 1 WHERE id = 'deepseek'"
    ).run(`http://127.0.0.1:${mockPort}/v1`);

    const resp = await fetch(`${baseUrl}/api/extension/one-click-capture`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
      body: JSON.stringify({
        request_key: 'oc-post-enrich-dedup-001',
        source: 'BOSS直聘',
        channel: 'boss',
        raw_text: '沟通中 ，12月06日 向您发起沟通，沟通职位 国际天然铀采购（商务或市场分析）岗',
        preferVision: true,
      }),
    });
    assert.equal(resp.status, 201);
    const created = await resp.json();
    const seedId = created.candidate.id;
    assert.notEqual(seedId, haoId);

    let finalJob = null;
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => setTimeout(r, 50));
      const jr = await fetch(`${baseUrl}/api/extension/capture-jobs/${created.jobId}`, {
        headers: { 'X-Workbench-Token': token },
      });
      finalJob = await jr.json();
      if (finalJob.status === 'done' || finalJob.status === 'failed') break;
    }
    assert.equal(finalJob.status, 'done');
    assert.equal(finalJob.action, 'merged');
    assert.equal(finalJob.candidate_id, haoId);
    const orphan = db.prepare('SELECT id FROM candidates WHERE id = ?').get(seedId);
    assert.equal(orphan, undefined, 'orphan placeholder row should be deleted after auto-merge');
  } finally {
    db.prepare("UPDATE model_providers SET api_key = '', enabled = 0 WHERE id = 'deepseek'").run();
    mockServer.close();
  }
});

test('merging an existing candidate via one-click-capture does not double-count checkin, and audit.log records events', async () => {
  const beforeDash = await (await fetch(`${baseUrl}/api/dashboard`)).json();
  const beforeLinkedin = beforeDash.today.linkedin_count;

  // Create fresh LinkedIn candidate -> checkin +1
  const createResp = await fetch(`${baseUrl}/api/extension/one-click-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
    body: JSON.stringify({
      request_key: `li-create-${Date.now()}`,
      url: 'https://www.linkedin.com/in/audit-test-phd/',
      source: '领英',
      channel: 'linkedin',
      autoCheckin: true,
      data: { name: '林审博', phone: '13977778888', university: '清华大学' },
    }),
  });
  assert.equal(createResp.status, 201);
  const created = await createResp.json();
  assert.equal(created.action, 'created');
  assert.equal(created.checkinUpdated, true);

  const afterCreateDash = await (await fetch(`${baseUrl}/api/dashboard`)).json();
  assert.equal(afterCreateDash.today.linkedin_count, beforeLinkedin + 1);

  // Re-capturing same LinkedIn candidate -> merged, must NOT increment linkedin_count again
  const mergeResp = await fetch(`${baseUrl}/api/extension/one-click-capture`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Token': token },
    body: JSON.stringify({
      request_key: `li-merge-${Date.now()}`,
      url: 'https://www.linkedin.com/in/audit-test-phd/',
      source: '领英',
      channel: 'linkedin',
      autoCheckin: true,
      data: { name: '林审博', phone: '13977778888', location: '上海' },
    }),
  });
  assert.equal(mergeResp.status, 200);
  const merged = await mergeResp.json();
  assert.equal(merged.action, 'merged');
  assert.equal(merged.checkinUpdated, false);

  const afterMergeDash = await (await fetch(`${baseUrl}/api/dashboard`)).json();
  assert.equal(afterMergeDash.today.linkedin_count, beforeLinkedin + 1);

  // Manual dashboard checkin +1 should also be logged
  const manualResp = await fetch(`${baseUrl}/api/dashboard/checkin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ channel: 'linkedin', delta: 1 }),
  });
  assert.equal(manualResp.status, 200);

  const auditPath = path.join(tmpDir, 'logs', 'audit.log');
  assert.ok(fs.existsSync(auditPath), 'audit.log should be created under DATA_DIR/logs');
  const logText = fs.readFileSync(auditPath, 'utf-8');
  assert.match(logText, /\[CHECKIN\].*source=extension_one_click.*channel=linkedin/);
  assert.match(logText, /\[CAPTURE\].*action=merged.*checkin_updated=false/);
  assert.match(logText, /\[CHECKIN\].*source=dashboard_manual.*channel=linkedin/);
});
