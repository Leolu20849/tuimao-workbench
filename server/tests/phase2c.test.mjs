import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import PizZip from 'pizzip';
import { Document, Packer, Paragraph, TextRun } from 'docx';

// Isolate workspace data directory before importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-p2c-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase, UPLOADS_DIR, AUDIO_DIR } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const { anonymizeCandidateForBlindReport } = await import('../dist/services/reportExport.js');
const { extractInterviewSummaryLocally } = await import('../dist/services/audio.js');

initDatabase();
// Clear LLM keys so summarization / WeChat parsing test deterministic local paths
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

function extractDocxXmlText(buffer) {
  const zip = new PizZip(buffer);
  const xml = zip.file('word/document.xml')?.asText() || '';
  return xml.replace(/<[^>]+>/g, '');
}

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('Phase2C-1: 盲推脱敏纯函数（姓名/性别/博士称呼、复合姓、联系方式清零与正文全脱敏）', () => {
  const phdMale = {
    name: '林志远',
    gender: '男',
    highest_degree: '博士',
    phone: '138-1234-5678',
    email: 'lin.zhiyuan@huawei.com',
    wechat: 'wx_linzhiyuan',
    current_company: '华为数字能源有限公司',
    skills: ['液冷服务器', '算电协同'],
    summary: '林志远在华为数字能源有限公司负责液冷架构，联系13812345678。',
  };

  const reportBody =
    '候选人林志远目前就职于华为数字能源有限公司，曾在华为数字能源主导千卡液冷项目。手机：138-1234-5678，邮箱：lin.zhiyuan@huawei.com，微信：wx_linzhiyuan。';
  const res1 = anonymizeCandidateForBlindReport(phdMale, reportBody, '林志远本人自评：熟悉液冷与微电网。');

  assert.equal(res1.maskedName, '林博士');
  assert.equal(res1.candidate.name, '林博士');
  assert.ok(res1.candidate.phone.includes('盲推已脱敏'));
  assert.ok(res1.candidate.email.includes('盲推已脱敏'));
  assert.ok(res1.candidate.wechat.includes('盲推已脱敏'));
  assert.ok(!res1.candidate.current_company.includes('华为'));
  assert.ok(res1.candidate.current_company.includes('脱敏'));

  // Report body & summary & self-comment must not contain any real identity/contact/company leaks
  for (const field of [res1.reportContent, res1.candidate.summary, res1.candidateSelfComment]) {
    assert.ok(!field.includes('林志远'), `不应残留真实姓名: ${field}`);
    assert.ok(!field.includes('138-1234-5678'), `不应残留手机号: ${field}`);
    assert.ok(!field.includes('13812345678'), `不应残留数字手机号: ${field}`);
    assert.ok(!field.includes('lin.zhiyuan@huawei.com'), `不应残留邮箱: ${field}`);
    assert.ok(!field.includes('wx_linzhiyuan'), `不应残留微信号: ${field}`);
    assert.ok(!field.includes('华为数字能源'), `不应残留现公司名: ${field}`);
  }
  assert.ok(res1.reportContent.includes('林博士'));

  // Female master + compound surname
  const femaleMaster = anonymizeCandidateForBlindReport(
    { name: '欧阳静', gender: '女', highest_degree: '硕士', current_company: '腾讯研究院' },
    '欧阳静在腾讯研究院负责多模态研发。'
  );
  assert.equal(femaleMaster.maskedName, '欧阳女士');
  assert.ok(femaleMaster.candidate.current_company.includes('科研院所'));
  assert.ok(!femaleMaster.reportContent.includes('欧阳静'));
  assert.ok(!femaleMaster.reportContent.includes('腾讯研究院'));

  // Male master
  const maleMaster = anonymizeCandidateForBlindReport(
    { name: '陈浩', gender: '男', highest_degree: '硕士', current_company: '商汤科技' },
    ''
  );
  assert.equal(maleMaster.maskedName, '陈先生');
});

test('Phase2C-2: Word .docx 内置模板、盲推脱敏、no_ai_comment 原始自评与自定义 docxtemplater 模板全流程', async () => {
  // 1. Built-in templates seeded automatically
  const tplListRes = await apiFetch('/api/reports/templates');
  assert.equal(tplListRes.status, 200);
  assert.equal(tplListRes.json.templates.length, 4);
  assert.ok(tplListRes.json.placeholders.some((p) => p.key === '{candidate_name}'));
  const ciicTpl = tplListRes.json.templates.find((t) => t.template_type === 'builtin_ciic');
  const soeTpl = tplListRes.json.templates.find((t) => t.template_type === 'builtin_soe');
  const blindTpl = tplListRes.json.templates.find((t) => t.template_type === 'builtin_blind');
  assert.ok(ciicTpl && ciicTpl.is_default === 1);
  assert.ok(soeTpl);
  assert.ok(blindTpl);

  // Cannot delete built-in template
  const delBuiltin = await apiFetch(`/api/reports/templates/${soeTpl.id}`, { method: 'DELETE' });
  assert.equal(delBuiltin.status, 400);

  // 2. Create candidate & no_ai_comment demand
  const candRes = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '林志远',
      gender: '男',
      highest_degree: '博士',
      university: '清华大学 / ETH Zurich',
      birth_year: new Date().getFullYear() - 34,
      work_years: 4,
      overseas_years: 3,
      current_company: '华为数字能源',
      current_title: '液冷首席架构师',
      location: '深圳',
      expected_salary_text: '70-90万/年',
      phone: '13988887777',
      email: 'linzy@example.com',
      wechat: 'wx_linzy99',
      talent_types: ['CC', 'BSH'],
      skills: ['液冷服务器', '算电协同'],
      summary: '林志远博士主导华为数字能源大型智算中心液冷方案。',
    }),
  });
  assert.equal(candRes.status, 201);
  const candId = candRes.json.id;

  const demRes = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'special',
      group_name: '南网集团',
      company_name: '南网科研院',
      directions: '算电协同、液冷架构',
      location: '广州',
      no_ai_comment: 1,
      is_confidential: 0,
    }),
  });
  assert.equal(demRes.status, 201);
  const demandId = demRes.json.id;

  const verbatimSelfComment = '本人深耕浸没式液冷与电力电子热管理8年，愿长期扎根广州科研平台（原话保留测试）。';

  // 3. Export built-in SOE template (non-blind) with no_ai_comment self-comment
  const exportSoeResp = await fetch(`${BASE}/api/reports/export-docx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Client': 'local-ui' },
    body: JSON.stringify({
      candidateId: candId,
      demandId,
      templateId: soeTpl.id,
      blindMode: false,
      reportContent: '## 核心亮点\n- 主导千卡级液冷智算集群研发\n- 发表 IEEE 顶刊论文 6 篇',
      candidateSelfComment: verbatimSelfComment,
    }),
  });
  assert.equal(exportSoeResp.status, 200);
  assert.ok(
    exportSoeResp.headers
      .get('content-type')
      .includes('application/vnd.openxmlformats-officedocument.wordprocessingml.document')
  );
  const cdHeader = exportSoeResp.headers.get('content-disposition') || '';
  assert.ok(cdHeader.includes("filename*=UTF-8''"), '应包含 RFC 5987 UTF-8 文件名编码');
  const decodedFileName = decodeURIComponent(exportSoeResp.headers.get('x-report-filename') || '');
  assert.ok(decodedFileName.startsWith('【推荐报告】南网科研院-算电协同-林志远-'));
  assert.ok(decodedFileName.endsWith('.docx'));

  const soeBuf = Buffer.from(await exportSoeResp.arrayBuffer());
  // Valid ZIP magic bytes PK\x03\x04
  assert.equal(soeBuf[0], 0x50);
  assert.equal(soeBuf[1], 0x4b);
  const soeText = extractDocxXmlText(soeBuf);
  assert.ok(soeText.includes('林志远'));
  assert.ok(soeText.includes('主导千卡级液冷智算集群研发'));
  assert.ok(soeText.includes(verbatimSelfComment), 'no_ai_comment 需求必须完整保留候选人原始自评');

  // 4. Export built-in Blind template (blindMode auto-true) -> verify zero identity/contact/company leaks
  const exportBlindResp = await fetch(`${BASE}/api/reports/export-docx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Client': 'local-ui' },
    body: JSON.stringify({
      candidateId: candId,
      demandId,
      templateId: blindTpl.id,
      reportContent: '林志远目前在华为数字能源工作，电话 13988887777，邮箱 linzy@example.com，微信号 wx_linzy99。',
    }),
  });
  assert.equal(exportBlindResp.status, 200);
  assert.equal(exportBlindResp.headers.get('x-report-blind-mode'), 'true');
  const blindFileName = decodeURIComponent(exportBlindResp.headers.get('x-report-filename') || '');
  assert.ok(blindFileName.includes('林博士'));
  assert.ok(!blindFileName.includes('林志远'));

  const blindBuf = Buffer.from(await exportBlindResp.arrayBuffer());
  const blindText = extractDocxXmlText(blindBuf);
  assert.ok(blindText.includes('林博士'));
  assert.ok(!blindText.includes('林志远'), '盲推 DOCX 正文与表格不得包含真实姓名');
  assert.ok(!blindText.includes('13988887777'), '盲推 DOCX 不得包含真实手机号');
  assert.ok(!blindText.includes('linzy@example.com'), '盲推 DOCX 不得包含真实邮箱');
  assert.ok(!blindText.includes('wx_linzy99'), '盲推 DOCX 不得包含真实微信号');
  assert.ok(!blindText.includes('华为数字能源'), '盲推 DOCX 不得包含现公司名');

  // 5. Generate a real custom .docx template with docxtemplater placeholders, upload it, render it, then delete it
  const tplDoc = new Document({
    sections: [
      {
        children: [
          new Paragraph({
            children: [new TextRun('定制推荐函 - 候选人：{candidate_name} ({degree} · {university})')],
          }),
          new Paragraph({
            children: [new TextRun('现单位：{current_company} | 联系方式：{phone}')],
          }),
          new Paragraph({
            children: [new TextRun('正文：{report_content}')],
          }),
          new Paragraph({
            children: [new TextRun('自评：{candidate_self_comment}')],
          }),
        ],
      },
    ],
  });
  const tplBuf = Buffer.from(await Packer.toBuffer(tplDoc));
  const fd = new FormData();
  fd.append(
    'file',
    new Blob([tplBuf], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }),
    'custom-client-template.docx'
  );
  fd.append('name', '南网定制模板');
  fd.append('description', '客户专用占位符 Word 模板');

  const uploadTplResp = await fetch(`${BASE}/api/reports/templates`, {
    method: 'POST',
    headers: { 'X-Workbench-Client': 'local-ui' },
    body: fd,
  });
  assert.equal(uploadTplResp.status, 201);
  const uploadedTpl = await uploadTplResp.json();
  assert.equal(uploadedTpl.template_type, 'custom_docx');
  const tplDiskPath = path.join(UPLOADS_DIR, uploadedTpl.file_path);
  assert.ok(fs.existsSync(tplDiskPath), '上传的自定义 .docx 模板必须实际落盘到 data/uploads/templates/');

  // Export using custom template in blind mode
  const customExportResp = await fetch(`${BASE}/api/reports/export-docx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workbench-Client': 'local-ui' },
    body: JSON.stringify({
      candidateId: candId,
      demandId,
      templateId: uploadedTpl.id,
      blindMode: true,
      reportContent: '林志远主导了华为数字能源核心散热项目。',
      candidateSelfComment: verbatimSelfComment,
    }),
  });
  assert.equal(customExportResp.status, 200);
  const customOutBuf = Buffer.from(await customExportResp.arrayBuffer());
  const customOutText = extractDocxXmlText(customOutBuf);
  assert.ok(customOutText.includes('定制推荐函 - 候选人：林博士'));
  assert.ok(customOutText.includes('清华大学 / ETH Zurich'));
  assert.ok(customOutText.includes(verbatimSelfComment));
  assert.ok(!customOutText.includes('林志远'));
  assert.ok(!customOutText.includes('13988887777'));
  assert.ok(!customOutText.includes('华为数字能源'));

  // Delete custom template -> removes DB record and disk file
  const delCustom = await apiFetch(`/api/reports/templates/${uploadedTpl.id}`, { method: 'DELETE' });
  assert.equal(delCustom.status, 200);
  assert.ok(!fs.existsSync(tplDiskPath), '删除自定义模板后必须清理磁盘文件');
});

test('Phase2C-3: ASR 探测接口 + 文字访谈 6 维结构化提炼（无 LLM 降级）+ 落库回填与待办联动', async () => {
  // 1. GET /api/settings/asr-status
  const asrRes = await apiFetch('/api/settings/asr-status');
  assert.equal(asrRes.status, 200);
  assert.ok(['local_mlx', 'local_whisper_cpp', 'local_whisper', 'cloud_asr', 'unavailable'].includes(asrRes.json.activeBackend));
  assert.ok(asrRes.json.detected && 'mlx_whisper' in asrRes.json.detected && 'whisper_cpp' in asrRes.json.detected);
  assert.ok(Array.isArray(asrRes.json.installGuides) && asrRes.json.installGuides.length >= 2);

  // 2. Pure 6-dim local extractor check
  const sampleTranscript = [
    '目前团队方向调整，想看央国企核心研究院的长期稳定平台，也希望有更大算力资源。',
    '目前年包大约65万，期望薪资底线在75-90万左右。',
    '爱人在北京工作，孩子明年上小学，所以优先考虑北京落户和子女教育配套。',
    '手头目前在聊华为和某头部大模型独角兽的终面，还没拿到正式Offer。',
    '过去三年带领12人团队主导大模型推理优化项目，吞吐提升3.2倍，发表NeurIPS论文3篇。',
    '核心风险是离职交接需要1个月，下一步明天发更新后的简历并确认下周三下午约初面。',
  ].join('\n');

  const local6d = extractInterviewSummaryLocally(sampleTranscript, '赵访谈');
  assert.ok(local6d.motivation.includes('平台'));
  assert.ok(local6d.compensation.includes('75-90万'));
  assert.ok(local6d.location_constraints.includes('北京'));
  assert.ok(local6d.competing_processes.includes('终面'));
  assert.ok(local6d.key_achievements.includes('NeurIPS'));
  assert.ok(local6d.risks_and_next_action.includes('明天'));
  assert.equal(local6d.extracted_salary_min, 75);
  assert.equal(local6d.extracted_salary_max, 90);
  assert.equal(local6d.extracted_location, '北京');
  assert.ok(local6d.suggested_task && local6d.suggested_task.title.includes('赵访谈'));

  // 3. Create candidate & call summarize-interview + apply-interview-summary APIs
  const cRes = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '赵访谈', highest_degree: '博士', university: '北京大学' }),
  });
  assert.equal(cRes.status, 201);
  const candId = cRes.json.id;

  const sumRes = await apiFetch(`/api/candidates/${candId}/summarize-interview`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transcript: sampleTranscript }),
  });
  assert.equal(sumRes.status, 200);
  assert.equal(sumRes.json.mode, 'local_rules');
  assert.equal(sumRes.json.summary.extracted_salary_min, 75);

  // Create a fake audio file in AUDIO_DIR to verify /uploads/audio/* serving and permanent delete cleanup
  fs.mkdirSync(AUDIO_DIR, { recursive: true });
  const fakeAudioFile = `call-test-${Date.now()}.m4a`;
  const fakeAudioDisk = path.join(AUDIO_DIR, fakeAudioFile);
  fs.writeFileSync(fakeAudioDisk, Buffer.from('FAKE_AUDIO_BYTES'));

  const applyRes = await apiFetch(`/api/candidates/${candId}/apply-interview-summary`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      audio_path: `audio/${fakeAudioFile}`,
      transcript: sampleTranscript,
      summary: sumRes.json.summary,
      backfillProfile: true,
      createTask: true,
    }),
  });
  assert.equal(applyRes.status, 201);
  assert.equal(applyRes.json.ok, true);
  assert.equal(applyRes.json.candidate.expected_salary_min, 75);
  assert.equal(applyRes.json.candidate.expected_salary_max, 90);
  assert.equal(applyRes.json.candidate.location, '北京');
  assert.ok(applyRes.json.candidate.notes.includes('电话访谈'));
  assert.ok(applyRes.json.created_task && applyRes.json.created_task.id > 0);
  assert.equal(applyRes.json.activity.audio_path, `audio/${fakeAudioFile}`);
  assert.ok(applyRes.json.activity.structured_summary_obj.motivation.includes('平台'));

  // /uploads/audio/* inherits local security guard
  const audioServe = await fetch(`${BASE}/uploads/audio/${fakeAudioFile}`);
  assert.equal(audioServe.status, 200);
  const audioEvil = await fetch(`${BASE}/uploads/audio/${fakeAudioFile}`, {
    headers: { Origin: 'https://evil-attacker.example' },
  });
  assert.equal(audioEvil.status, 403);

  // Permanent delete cleans up audio file on disk
  await apiFetch(`/api/candidates/${candId}/permanent`, { method: 'DELETE' });
  assert.ok(!fs.existsSync(fakeAudioDisk), '彻底删除候选人时应清理录音文件');
});

test('Phase2C-4: 微信多图 imageDataUrls 批量落盘（screenshots_json）+ 推荐岗位阶段同步与彻底清理', async () => {
  const cRes = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: '孙多图', highest_degree: '博士', university: '复旦大学' }),
  });
  assert.equal(cRes.status, 201);
  const candId = cRes.json.id;

  const dRes = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      group_name: '中广核集团',
      company_name: '中广核研究院',
      directions: '核电仪控算法',
      location: '深圳',
    }),
  });
  assert.equal(dRes.status, 201);
  const demandId = dRes.json.id;

  const recRes = await apiFetch('/api/matching/recommend', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ candidate_id: candId, demand_id: demandId, stage: '已推荐' }),
  });
  assert.equal(recRes.status, 201);
  const recId = recRes.json.id;

  // 1x1 transparent PNG data URL (simulate 3 consecutive WeChat screenshots)
  const png1 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

  // 1. Preview parse via /wechat-update (autoApply: false) -> detects matched_recommendation_id & suggested_recommendation_stage
  const previewRes = await apiFetch(`/api/candidates/${candId}/wechat-update`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      text: '刚和候选人确认，中广核研究院已经约了下周二初面，期望60-75万，明天提醒发面试大纲。',
      imageDataUrls: [png1, png1],
      autoApply: false,
    }),
  });
  assert.equal(previewRes.status, 200);
  assert.equal(previewRes.json.parsed.matched_recommendation_id, recId, '应自动识别关联客户中广核研究院');
  assert.equal(previewRes.json.parsed.suggested_recommendation_stage, '面试中');

  // 2. Commit via /wechat-commit with 3 screenshots + syncRecommendation + createTask
  const commitRes = await apiFetch(`/api/candidates/${candId}/wechat-commit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      channel: '微信',
      summary: '中广核研究院已约下周二初面',
      suggested_status: '面试中',
      next_action: '明天发送面试大纲',
      imageDataUrls: [png1, png1, png1],
      syncRecommendation: true,
      recommendationId: recId,
      recommendationStage: '面试中',
      createTask: true,
      task: {
        title: '孙多图：发送中广核初面大纲',
        task_type: 'interview_prep',
        due_at: '2026-12-20 10:00',
        priority: 'high',
        note: '面试准备',
      },
    }),
  });
  assert.equal(commitRes.status, 200);
  assert.equal(commitRes.json.screenshots.length, 3, '应落盘全部 3 张微信截图');
  assert.equal(commitRes.json.screenshot_path, commitRes.json.screenshots[0], 'screenshot_path 应兼容首图');
  assert.equal(commitRes.json.updated_recommendation.stage, '面试中', '应同步更新 recommendations.stage 为面试中');
  assert.ok(commitRes.json.created_task && commitRes.json.created_task.recommendation_id === recId);

  // Verify all 3 screenshot files exist on disk
  const diskFiles = commitRes.json.screenshots.map((rel) => path.join(UPLOADS_DIR, rel));
  for (const df of diskFiles) {
    assert.ok(fs.existsSync(df), `截图文件必须落盘存在: ${df}`);
  }

  // Verify GET /api/candidates/:id hydrates activities[].screenshots & updated recommendation stage
  const detailRes = await apiFetch(`/api/candidates/${candId}`);
  assert.equal(detailRes.status, 200);
  assert.equal(detailRes.json.status, '面试中');
  const recRow = detailRes.json.recommendations.find((r) => r.id === recId);
  assert.equal(recRow.stage, '面试中');
  const wxAct = detailRes.json.activities.find((a) => a.activity_type === '截图解析');
  assert.ok(wxAct && Array.isArray(wxAct.screenshots) && wxAct.screenshots.length === 3);

  // Permanent delete must clean up all 3 screenshots
  await apiFetch(`/api/candidates/${candId}/permanent`, { method: 'DELETE' });
  for (const df of diskFiles) {
    assert.ok(!fs.existsSync(df), `彻底删除候选人必须清理全部多图截图: ${df}`);
  }
});
