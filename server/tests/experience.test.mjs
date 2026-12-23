import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import PizZip from 'pizzip';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-exp-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase, migratePostdocEducationEntries } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const {
  sanitizeEducationHistory,
  sanitizeWorkExperience,
  sanitizeProjectExperience,
  mergeWorkExperience,
  mergeProjectExperience,
  hasExplicitProjectExperienceSection,
  hasExplicitResearchExperienceSection,
  hasExplicitPublicationsSection,
  hasExplicitCertificatesSection,
  hasExplicitLanguagesMention,
} = await import('../dist/utils/experience.js');
const { mergeCandidateRecord } = await import('../dist/services/dedup.js');
const { parseCandidateWithAI } = await import('../dist/services/parser.js');
const { buildCandidateEmbeddingText } = await import('../dist/services/search.js');
const { REPORT_TEMPLATE_PLACEHOLDERS, anonymizeCandidateForBlindReport, generateReportDocxBuffer } =
  await import('../dist/services/reportExport.js');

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

test('Experience-1: 经历清洗纯函数（博士后迁出教育经历、字段别名、去重合并）', () => {
  const split = sanitizeEducationHistory([
    { degree: '博士后', school: '斯坦福大学', major: '人工智能', start_year: '2021', end_year: '2023' },
    { degree: '博士研究生', school: '清华大学', major: '计算机', start_year: 2016, end_year: 2021 },
    { degree: 'Postdoc', school: 'MIT', major: '物理', startDate: '2019-01', endDate: '2020-12' },
    { degree: '本科', school: '北京大学', major: '物理', start_year: 2012, end_year: 2016 },
  ]);
  assert.equal(split.education.length, 2);
  assert.deepEqual(
    split.education.map((e) => e.degree),
    ['博士', '本科']
  );
  assert.equal(split.postdocWork.length, 2);
  assert.equal(split.postdocWork[0].company, '斯坦福大学');
  assert.equal(split.postdocWork[0].title, '博士后');
  assert.equal(split.postdocWork[0].start_date, '2021');
  assert.ok(split.postdocWork[0].description.includes('研究方向：人工智能'));
  assert.equal(split.postdocWork[1].title, 'Postdoc');

  const work = sanitizeWorkExperience([
    { 单位: '某能源集团', 岗位: '高级工程师', start_time: '2020-07', end_time: '至今', 职责: '负责调度算法' },
    { unit: '某高校', position: '博士后', from: 2019, to: 2020, details: '研究储能' },
    { company: '', title: '', description: '' },
  ]);
  assert.equal(work.length, 2);
  assert.equal(work[0].company, '某能源集团');
  assert.equal(work[0].title, '高级工程师');
  assert.equal(work[0].start_date, '2020-07');
  assert.equal(work[0].description, '负责调度算法');
  assert.equal(work[1].start_date, '2019');

  const projects = sanitizeProjectExperience([
    { project_name: '液冷项目', 角色: '负责人', start_date: '2021-01', end_date: '2022-01', highlights: 'PUE降低15%' },
    { name: 'AI课题', title: '核心成员', year: '2020' },
  ]);
  assert.equal(projects.length, 2);
  assert.equal(projects[0].name, '液冷项目');
  assert.equal(projects[0].role, '负责人');
  assert.equal(projects[1].name, 'AI课题');

  // Work dedupe: same key skipped, postdoc leniently deduped
  const mergedWork = mergeWorkExperience(
    [{ company: 'A公司', title: '工程师', start_date: '2020-01' }],
    [
      { company: 'A公司', title: '工程师', start_date: '2020-01', description: '重复' },
      { company: 'B公司', title: '总监', start_date: '2023-01' },
    ]
  );
  assert.equal(mergedWork.length, 2);
  assert.equal(mergedWork[1].company, 'B公司');

  const postdocDedup = mergeWorkExperience(
    [{ company: '斯坦福大学', title: '博士后', start_date: '2021' }],
    [{ company: '斯坦福大学', title: '博士后', start_date: '2021-09', description: '同一段' }]
  );
  assert.equal(postdocDedup.length, 1);

  const mergedProjects = mergeProjectExperience(
    [{ name: '项目一', role: '负责人', start_date: '2021' }],
    [
      { name: '项目一', role: '负责人', start_date: '2021', description: '重复' },
      { name: '项目二', role: '成员', start_date: '2022' },
    ]
  );
  assert.equal(mergedProjects.length, 2);
});

test('Experience-2: 历史数据博士后迁移幂等且同步 FTS 索引', () => {
  const info = db
    .prepare('INSERT INTO candidates (name, education_history, work_experience, project_experience) VALUES (?, ?, ?, ?)')
    .run(
      '历史博后候选人',
      JSON.stringify([
        { degree: '博士后', school: '中科院物理所', major: '凝聚态物理', start_year: 2019, end_year: 2021 },
        { degree: '博士', school: '清华大学', major: '物理', start_year: 2014, end_year: 2019 },
      ]),
      JSON.stringify([{ company: '现单位', title: '工程师', start_date: '2021' }]),
      '[]'
    );
  const id = Number(info.lastInsertRowid);

  const first = migratePostdocEducationEntries();
  assert.ok(first >= 1);

  const row = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  const edu = JSON.parse(row.education_history);
  const work = JSON.parse(row.work_experience);
  assert.equal(edu.length, 1);
  assert.equal(edu[0].degree, '博士');
  assert.equal(work.length, 2);
  const postdoc = work.find((w) => w.title === '博士后');
  assert.ok(postdoc);
  assert.equal(postdoc.company, '中科院物理所');
  assert.ok(postdoc.description.includes('研究方向：凝聚态物理'));

  const second = migratePostdocEducationEntries();
  assert.equal(second, 0, '重复执行迁移不应再修改数据');

  const ftsRow = db.prepare('SELECT notes FROM candidates_fts WHERE candidate_id = ?').get(id);
  assert.ok(String(ftsRow.notes || '').includes('科院'));
});

test('Experience-3: AI 解析工作/项目经历、博士后归类、长文本截断放宽与多图输入', async () => {
  const capturedRequests = [];
  const aiPayload = {
    name: '陈博后',
    highest_degree: '博士后',
    university: '清华大学 / 斯坦福大学',
    school_tags: ['C9', 'QS50'],
    education_history: [
      { degree: '博士后', school: '斯坦福大学', major: '人工智能', start_year: 2021, end_year: 2023 },
      { degree: '博士', school: '清华大学', major: '计算机', start_year: 2016, end_year: 2021 },
      { degree: '本科', school: '北京大学', major: '物理', start_year: 2012, end_year: 2016 },
    ],
    work_experience: [
      {
        company: '某能源集团',
        title: '高级算法工程师',
        start_date: '2023-07',
        end_date: '至今',
        description: '负责大模型调度与算电协同优化',
      },
      {
        company: '某云厂商',
        title: '实习研究员',
        start_date: '2020-06',
        end_date: '2020-09',
        description: '研究推理加速',
      },
    ],
    project_experience: [
      {
        name: '液冷智算中心项目',
        role: '技术负责人',
        start_date: '2022-01',
        end_date: '2023-05',
        description: '实现 PUE 降低 15%',
      },
      {
        name: '电力负荷预测课题',
        role: '核心成员',
        start_date: '2020-03',
        end_date: '2021-06',
        description: '预测准确率提升 8%',
      },
    ],
    work_years: 3,
    overseas_years: 2,
    gender: '男',
    birth_year: 1992,
    expected_salary_text: '60-80万/年',
    talent_types: ['BSH', '社招'],
    current_company: '某能源集团',
    current_title: '高级算法工程师',
    location: '深圳',
    phone: '13900002222',
    email: 'chen.postdoc@example.com',
    skills: ['大模型', '算电协同'],
    summary: '清华博士、斯坦福博士后，专注算电协同。',
  };

  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      try {
        capturedRequests.push(JSON.parse(body));
      } catch {
        capturedRequests.push({ raw: body });
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: JSON.stringify(aiPayload) } }],
          usage: { prompt_tokens: 500, completion_tokens: 400, total_tokens: 900 },
        })
      );
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockPort = mockServer.address().port;
  const mockBase = `http://127.0.0.1:${mockPort}/mock`;

  db.prepare('UPDATE model_providers SET api_key = ?, enabled = 0, is_default_text = 0, is_default_vision = 0').run('');
  db.prepare(
    "UPDATE model_providers SET base_url = ?, api_key = 'sk-mock-resume', vendor = 'openai', model_name = 'mock-resume', supports_vision = 1, enabled = 1, is_default_text = 1, is_default_vision = 1 WHERE id = (SELECT id FROM model_providers ORDER BY id ASC LIMIT 1)"
  ).run(mockBase);

  try {
    const marker = '【关键经历标记_TAIL_MARKER_9981】';
    const tailMarker = '【尾部超长截断标记_TAIL_7777】';
    const filler = '补充履历说明文字。'.repeat(2000);
    const longResume = `姓名：陈博后\n${filler}\n${marker}\n${filler}\n${tailMarker}\n项目经历：液冷智算中心项目，技术负责人，实现PUE降低15%。`;

    const res = await apiFetch('/api/candidates/parse-resume', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: longResume, onDuplicate: 'create' }),
    });
    assert.equal(res.status, 201, res.text);
    assert.equal(res.json.created.length, 1);
    const created = res.json.created[0];

    // 博士后从教育经历迁出，归入工作经历
    assert.equal(created.highest_degree, '博士后');
    assert.equal(created.education_history.length, 2);
    assert.ok(created.education_history.every((e) => e.degree !== '博士后'));
    assert.equal(created.work_experience.length, 3);
    const postdoc = created.work_experience.find((w) => w.title === '博士后');
    assert.ok(postdoc);
    assert.equal(postdoc.company, '斯坦福大学');
    assert.ok(postdoc.description.includes('研究方向：人工智能'));
    assert.equal(
      created.work_experience.filter((w) => w.title === '高级算法工程师').length,
      1
    );
    assert.equal(created.project_experience.length, 2);
    assert.equal(created.project_experience[0].name, '液冷智算中心项目');
    assert.ok(created.project_experience[0].description.includes('PUE'));

    // 校验发送给模型的请求：max_tokens>=16384、新 schema、长文本 >18000 仍完整传入
    const resumeReq = capturedRequests.find((r) =>
      JSON.stringify(r.messages || []).includes('work_experience')
    );
    assert.ok(resumeReq, '应捕获到简历解析请求');
    assert.ok(Number(resumeReq.max_tokens) >= 16384, `max_tokens 应提升至 16384，实际 ${resumeReq.max_tokens}`);
    const systemText = resumeReq.messages.find((m) => m.role === 'system')?.content || '';
    assert.ok(String(systemText).includes('project_experience'));
    assert.ok(String(systemText).includes('博士后（含 Postdoc/博后）属于工作经历'));
    assert.ok(String(systemText).includes('"degree": "本科 | 硕士 | 博士"'));
    const userText = String(resumeReq.messages.find((m) => m.role === 'user')?.content || '');
    assert.ok(userText.includes(marker), '18000 字符之后的内容也应传入模型');
    assert.ok(!userText.includes(tailMarker), '仍应限制最大输入长度（30000 字符）');

    // 多页扫描图片输入：2 张图片均以 image_url 传入
    const multiImageResult = await parseCandidateWithAI({
      imageDataUrls: ['data:image/png;base64,AAAA', 'data:image/png;base64,BBBB'],
      fileName: '扫描简历.pdf',
    });
    assert.equal(multiImageResult.work_experience.length, 3);
    assert.equal(multiImageResult.education_history.length, 2);
    assert.equal(multiImageResult.project_experience.length, 2);
    const visionReq = [...capturedRequests]
      .reverse()
      .find((r) => {
        const userMsg = (r.messages || []).find((m) => m.role === 'user');
        return Array.isArray(userMsg?.content);
      });
    assert.ok(visionReq, '应捕获到多图视觉解析请求');
    const visionParts = visionReq.messages.find((m) => m.role === 'user')?.content;
    assert.equal(visionParts.filter((p) => p.type === 'image_url').length, 2);
    assert.equal(new Set(visionParts.filter((p) => p.type === 'image_url').map((p) => p.image_url.url)).size, 2);
  } finally {
    db.prepare("UPDATE model_providers SET api_key = ''").run();
    mockServer.close();
  }
});

test('Experience-4: 建档/编辑保存多段经历、保留既有经历、搜索命中与合并去重', async () => {
  const createRes = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '经历测试甲',
      phone: '13900001111',
      onDuplicate: 'create',
      highest_degree: '博士后',
      university: '清华大学',
      education_history: [
        { degree: '博士后', school: '某高校研究院', major: '储能', start_year: 2021, end_year: 2023 },
        { degree: '博士', school: '清华大学', major: '计算机', start_year: 2016, end_year: 2021 },
      ],
      work_experience: [
        { company: 'A公司', title: '工程师', start_date: '2020-01', end_date: '2022-01', description: '负责调度算法' },
      ],
      project_experience: [
        { name: '项目一', role: '负责人', start_date: '2021-01', end_date: '2021-12', description: '成果一' },
        { name: '项目二', role: '成员', start_date: '2020-01', end_date: '2020-12', description: '成果二' },
      ],
    }),
  });
  assert.equal(createRes.status, 201, createRes.text);
  const id = createRes.json.id;
  assert.equal(createRes.json.education_history.length, 1);
  assert.equal(createRes.json.education_history[0].degree, '博士');
  assert.equal(createRes.json.work_experience.length, 2);
  const movedPostdoc = createRes.json.work_experience.find((w) => w.title === '博士后');
  assert.ok(movedPostdoc);
  assert.equal(movedPostdoc.company, '某高校研究院');
  assert.equal(createRes.json.project_experience.length, 2);

  // PUT 更新工作/项目经历（含唯一搜索关键词）
  const putRes = await apiFetch(`/api/candidates/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      work_experience: [
        {
          company: 'A公司',
          title: '高级工程师',
          start_date: '2020-01',
          end_date: '2022-01',
          description: '负责拓扑量子调度算法',
        },
        { company: 'B集团', title: '技术总监', start_date: '2022-02', end_date: '至今', description: '负责研发团队' },
      ],
      project_experience: [
        { name: '项目一', role: '负责人', start_date: '2021-01', end_date: '2021-12', description: '成果一' },
        { name: '项目三', role: '架构师', start_date: '2022-01', end_date: '2022-12', description: '新项目成果' },
      ],
    }),
  });
  assert.equal(putRes.status, 200, putRes.text);
  assert.equal(putRes.json.work_experience.length, 2);
  assert.equal(putRes.json.work_experience[1].company, 'B集团');
  assert.equal(putRes.json.project_experience.length, 2);

  // 仅更新摘要时，既有工作/项目经历不得丢失
  const patchRes = await apiFetch(`/api/candidates/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ summary: '仅更新摘要' }),
  });
  assert.equal(patchRes.status, 200, patchRes.text);
  assert.equal(patchRes.json.work_experience.length, 2);
  assert.equal(patchRes.json.project_experience.length, 2);

  // 列表搜索可命中工作经历中的描述文本
  const listRes = await apiFetch(`/api/candidates?q=${encodeURIComponent('拓扑量子调度')}`);
  assert.equal(listRes.status, 200);
  assert.ok(Array.isArray(listRes.json));
  assert.ok(listRes.json.some((c) => c.id === id));

  // Embedding 文本包含工作/项目经历
  const embText = buildCandidateEmbeddingText({
    name: '经历测试甲',
    work_experience: JSON.stringify(putRes.json.work_experience),
    project_experience: JSON.stringify(putRes.json.project_experience),
  });
  assert.ok(embText.includes('B集团'));
  assert.ok(embText.includes('项目三'));

  // 合并去重：重复经历不重复追加，新经历追加，缺失字段不清空原经历
  const merged = mergeCandidateRecord(id, {
    name: '经历测试甲',
    work_experience: [
      { company: 'A公司', title: '高级工程师', start_date: '2020-01', description: '重复的工作经历' },
      { company: 'C研究院', title: '首席科学家', start_date: '2024-01', description: '新增经历' },
    ],
    project_experience: [
      { name: '项目一', role: '负责人', start_date: '2021-01', description: '重复项目' },
      { name: '项目四', role: '顾问', start_date: '2024-01', description: '新增项目' },
    ],
  });
  assert.equal(merged.work_experience.length, 3);
  assert.ok(merged.work_experience.some((w) => w.company === 'C研究院'));
  assert.equal(merged.project_experience.length, 3);
  assert.ok(merged.project_experience.some((p) => p.name === '项目四'));

  const mergedKeep = mergeCandidateRecord(id, { name: '经历测试甲', summary: '合并但不带经历' });
  assert.equal(mergedKeep.work_experience.length, 3);
  assert.equal(mergedKeep.project_experience.length, 3);
});

test('Experience-5: 推荐报告占位符、内置模板导出与盲推脱敏覆盖工作/项目经历', async () => {
  assert.ok(REPORT_TEMPLATE_PLACEHOLDERS.some((p) => p.key === '{work_experience}'));
  assert.ok(REPORT_TEMPLATE_PLACEHOLDERS.some((p) => p.key === '{project_experience}'));

  const candidate = {
    id: 999,
    name: '林志远',
    gender: '男',
    highest_degree: '博士',
    university: '清华大学',
    school_tags: '["C9","985"]',
    education_history: JSON.stringify([
      { degree: '博士', school: '清华大学', major: '电力电子', start_year: 2016, end_year: 2021 },
    ]),
    work_experience: JSON.stringify([
      {
        company: '华为数字能源有限公司',
        title: '高级工程师',
        start_date: '2021-07',
        end_date: '2023-06',
        description: '林志远主导液冷架构设计，联系 138-1234-5678',
      },
      {
        company: '比亚迪半导体股份有限公司',
        title: '研发工程师',
        start_date: '2019-07',
        end_date: '2021-06',
        description: '在比亚迪半导体主导车规级功率芯片封装研发',
      },
    ]),
    project_experience: JSON.stringify([
      {
        name: '千卡液冷项目',
        role: '技术负责人',
        start_date: '2021-08',
        end_date: '2023-05',
        description: '实现 PUE 降低 15%',
      },
    ]),
    phone: '138-1234-5678',
    email: 'lin.zhiyuan@huawei.com',
    wechat: 'wx_linzhiyuan',
    current_company: '华为数字能源有限公司',
    current_title: '高级工程师',
    skills: JSON.stringify(['液冷']),
    talent_types: '[]',
    summary: '林志远在华为数字能源负责液冷。',
    notes: '',
    location: '深圳',
    work_years: 4,
    overseas_years: 0,
    expected_salary_text: '60-80万/年',
  };

  const anon = anonymizeCandidateForBlindReport(
    candidate,
    '正文提到林志远、华为数字能源有限公司和比亚迪半导体股份有限公司',
    ''
  );
  const workStr = JSON.stringify(anon.candidate.work_experience);
  const projectStr = JSON.stringify(anon.candidate.project_experience);
  assert.ok(!workStr.includes('林志远'));
  assert.ok(!workStr.includes('138-1234-5678'));
  assert.ok(!workStr.includes('华为数字能源有限公司'));
  assert.ok(!workStr.includes('比亚迪半导体'), '历史任职公司也必须在盲推工作经历中脱敏');
  assert.ok(!anon.reportContent.includes('比亚迪半导体'), '历史任职公司也必须在盲推报告正文中脱敏');
  assert.ok(workStr.includes('林博士') || workStr.includes('脱敏'));
  assert.ok(!projectStr.includes('林志远'));

  const template = {
    id: 1,
    name: '央企标准版',
    template_type: 'builtin_soe',
    description: '',
    file_path: '',
    is_default: 1,
    created_at: '',
    updated_at: '',
  };
  const demand = {
    id: 1,
    group_name: '某集团',
    company_name: '某研究院',
    directions: '液冷架构',
    job_title: '专家',
    location: '深圳',
    is_confidential: 0,
    no_ai_comment: 0,
  };
  const { buffer } = await generateReportDocxBuffer({
    candidate,
    demand,
    template,
    blindMode: false,
    reportContent: '匹配分析正文',
    candidateSelfComment: '',
  });
  const text = extractDocxXmlText(buffer);
  assert.ok(text.includes('华为数字能源有限公司'));
  assert.ok(text.includes('高级工程师'));
  assert.ok(text.includes('主导液冷架构设计'));
  assert.ok(text.includes('千卡液冷项目'));
  assert.ok(text.includes('PUE 降低 15%'));
});

test('Experience-6: 模型输出因 max_tokens 截断时给出明确错误而非含糊 JSON 解析失败', async () => {
  const { callLLMJson } = await import('../dist/services/llm.js');
  const mockServer = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'length',
              message: { content: '{"name":"张三","education_history":[{"degree":"本科"' },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 8192, total_tokens: 8292 },
        })
      );
    });
  });
  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const mockBase = `http://127.0.0.1:${mockServer.address().port}/mock`;

  db.prepare('UPDATE model_providers SET api_key = ?, enabled = 0, is_default_text = 0, is_default_vision = 0').run('');
  db.prepare(
    "UPDATE model_providers SET base_url = ?, api_key = 'sk-mock-trunc', vendor = 'openai', model_name = 'mock-trunc', enabled = 1, is_default_text = 1 WHERE id = (SELECT id FROM model_providers ORDER BY id ASC LIMIT 1)"
  ).run(mockBase);

  try {
    await assert.rejects(
      () =>
        callLLMJson({
          messages: [{ role: 'user', content: 'parse' }],
          maxTokens: 8192,
          scene: 'resume_parse',
        }),
      /长度上限/
    );

    // Anthropic Messages API stop_reason: 'max_tokens' 同样应触发明确截断提示
    const anthropicServer = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            stop_reason: 'max_tokens',
            content: [{ type: 'text', text: '{"name":"李四","work_experience":[{"company":"测试"' }],
            usage: { input_tokens: 120, output_tokens: 8192 },
          })
        );
      });
    });
    await new Promise((resolve) => anthropicServer.listen(0, '127.0.0.1', resolve));
    const anthropicBase = `http://127.0.0.1:${anthropicServer.address().port}/anthropic`;
    db.prepare(
      "UPDATE model_providers SET base_url = ?, api_key = 'sk-mock-anthropic', vendor = 'anthropic', model_name = 'claude-mock', enabled = 1, is_default_text = 1 WHERE id = (SELECT id FROM model_providers ORDER BY id ASC LIMIT 1)"
    ).run(anthropicBase);
    try {
      await assert.rejects(
        () =>
          callLLMJson({
            messages: [{ role: 'user', content: 'parse' }],
            maxTokens: 8192,
            scene: 'resume_parse',
          }),
        /长度上限/
      );
    } finally {
      anthropicServer.close();
    }
  } finally {
    db.prepare("UPDATE model_providers SET api_key = ''").run();
    mockServer.close();
  }
});

test('Experience-7: 候选人批量软删除移入回收站、重复幂等、恢复与非法参数拦截', async () => {
  const mk = async (name) => {
    const res = await apiFetch('/api/candidates', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, university: '清华大学', highest_degree: '博士' }),
    });
    assert.equal(res.status, 201);
    return res.json;
  };

  const c1 = await mk('批量删除候选人甲');
  const c2 = await mk('批量删除候选人乙');
  const keep = await mk('保留候选人丙');

  const delRes = await apiFetch('/api/candidates/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [c1.id, c2.id, c1.id, 99999999] }),
  });
  assert.equal(delRes.status, 200);
  assert.equal(delRes.json.softDeleted, true);
  assert.equal(delRes.json.deletedCount, 2);
  assert.deepEqual(delRes.json.ids.sort((a, b) => a - b), [c1.id, c2.id].sort((a, b) => a - b));

  const active = (await apiFetch('/api/candidates')).json;
  assert.ok(active.some((c) => c.id === keep.id));
  assert.ok(!active.some((c) => c.id === c1.id || c.id === c2.id));

  const trash = (await apiFetch('/api/candidates/trash')).json;
  assert.ok(trash.some((c) => c.id === c1.id));
  assert.ok(trash.some((c) => c.id === c2.id));

  // 重复删除不报错，计数 0
  const repeat = await apiFetch('/api/candidates/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [c1.id] }),
  });
  assert.equal(repeat.status, 200);
  assert.equal(repeat.json.deletedCount, 0);

  // 恢复其一
  const restored = await apiFetch(`/api/candidates/${c2.id}/restore`, { method: 'POST' });
  assert.equal(restored.status, 200);
  assert.ok((await apiFetch('/api/candidates')).json.some((c) => c.id === c2.id));

  // 非法参数 400
  const empty = await apiFetch('/api/candidates/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [] }),
  });
  assert.equal(empty.status, 400);
  const bad = await apiFetch('/api/candidates/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: ['abc'] }),
  });
  assert.equal(bad.status, 400);
});

test('Experience-8: 简历原文无独立项目经历板块时严禁将工作经历拆成 project_experience', async () => {
  // Pure function checks (including BOSS 吴先生 real pattern with "项目背景：" & "项目经理/主管")
  const bossWorkOnly = `吴先生 刚刚活跃
44岁 | 硕士 | 10年以上
工作经历  华友钴业-印尼 | 高级管理职位  2023.08 - 2026.09
1. 统筹印尼园区自备电厂大宗能源物资采购保供。
协鑫新能源 | 副总裁  2022.01 - 2023.07
项目背景：埃塞俄比亚气田开发与天然气液化项目，配套LNG车辆改装。
中石化尼日利亚 | 项目经理/主管  2004.07 - 2009.09
1. 东方炼油厂总承包项目，负责政府关系协调。
教育经历  中国石油大学（北京）  2009 - 2012
油气田开发工程 | 硕士`;
  assert.equal(hasExplicitProjectExperienceSection(bossWorkOnly), false);
  assert.equal(hasExplicitProjectExperienceSection('项目经历：无\n工作经历：xxx'), false);
  assert.equal(hasExplicitProjectExperienceSection('### 项目经历\n暂无'), false);
  assert.equal(hasExplicitProjectExperienceSection('个人优势：项目经历非常丰富，擅长项目管理。'), false);

  // Explicit headings MUST be allowed
  assert.equal(hasExplicitProjectExperienceSection('项目经历  智慧电网调度平台  2022.01 - 2023.06\n负责算法研发'), true);
  assert.equal(hasExplicitProjectExperienceSection('### 项目经历（共2段）\n1. 大模型微调平台'), true);
  assert.equal(hasExplicitProjectExperienceSection('【科研项目】\n国家自然科学基金面上项目'), true);
  assert.equal(hasExplicitProjectExperienceSection('Project Experience\nLLM Serving Engine'), true);
  assert.equal(hasExplicitProjectExperienceSection('项目经验：\n供应链降本专项'), true);

  // End-to-end parseCandidateWithAI hard guard against hallucinated LLM project_experience
  let callCount = 0;
  const mockLlm = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      callCount++;
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [
            {
              finish_reason: 'stop',
              message: {
                content: JSON.stringify({
                  name: '吴先生',
                  highest_degree: '硕士',
                  university: '中国石油大学（北京）',
                  work_experience: [
                    { company: '华友钴业-印尼', title: '高级管理职位', start_date: '2023-08', end_date: '2026-09', description: '大宗能源采购保供' },
                  ],
                  project_experience: [
                    { name: '印尼园区自备电厂大宗能源采购保供', role: '统筹负责人', description: '模型硬拆出来的假项目' },
                  ],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 100, completion_tokens: 80, total_tokens: 180 },
        })
      );
    });
  });
  await new Promise((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const mockPort = mockLlm.address().port;
  db.prepare(
    "UPDATE model_providers SET base_url = ?, api_key = 'sk-mock-proj-guard', vendor = 'openai', model_name = 'mock-model', enabled = 1, is_default_text = 1 WHERE id = 'openai'"
  ).run(`http://127.0.0.1:${mockPort}/v1`);

  try {
    // 1) No explicit project section -> stripped to []
    const resWorkOnly = await parseCandidateWithAI({ text: bossWorkOnly, isWebPage: true, providerId: 'openai' });
    assert.equal(resWorkOnly.work_experience.length, 1);
    assert.deepEqual(resWorkOnly.project_experience, []);

    // 2) With explicit project section -> preserved intact!
    const withProj = `${bossWorkOnly}\n项目经历  印尼园区自备电厂大宗能源采购保供  2023.08 - 2026.09\n统筹LNG、动力煤全球采购。`;
    const resWithProj = await parseCandidateWithAI({ text: withProj, isWebPage: true, providerId: 'openai' });
    assert.equal(resWithProj.project_experience.length, 1);
    assert.equal(resWithProj.project_experience[0].name, '印尼园区自备电厂大宗能源采购保供');
    assert.equal(callCount, 2);
  } finally {
    db.prepare("UPDATE model_providers SET api_key = '', enabled = 0, is_default_text = 0 WHERE id = 'openai'").run();
    mockLlm.close();
  }
});

test('Experience-9: 科研经历、论文成果、资格证书、语言能力、我的技能 按原文精准提取、落库与搜索命中', async () => {
  // Section guards (positive & negative)
  const plainWorkOnly = '工作经历\n某公司 | 采购经理 2021-2024\n负责采购谈判与供应商管理。';
  assert.equal(hasExplicitResearchExperienceSection(plainWorkOnly), false);
  assert.equal(hasExplicitPublicationsSection(plainWorkOnly), false);
  assert.equal(hasExplicitCertificatesSection(plainWorkOnly), false);
  assert.equal(hasExplicitLanguagesMention(plainWorkOnly), false);

  const richResume = `张三
我的技能
Python、PyTorch、大模型训练、算力调度
科研经历
清华大学交叉信息研究院 | 博士生研究 2020-2024
从事分布式训练通信优化研究。
论文成果
2024 · NeurIPS · 一作 · Communication-Efficient LLM Training
资格证书
PMP、注册信息安全专业人员
语言能力
英语 · IELTS 7.5（日常工作语言）`;
  assert.equal(hasExplicitResearchExperienceSection(richResume), true);
  assert.equal(hasExplicitPublicationsSection(richResume), true);
  assert.equal(hasExplicitCertificatesSection(richResume), true);
  assert.equal(hasExplicitLanguagesMention(richResume), true);

  // Create candidate with all 5 fields and verify round-trip + FTS/search
  const created = await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '张科研测试',
      highest_degree: '博士',
      university: '清华大学',
      skills: ['Python', 'PyTorch', '算力调度'],
      research_experience: [
        { title: '分布式训练通信优化', institution: '清华大学', role: '核心成员', start_date: '2020', end_date: '2024', description: '降低通信延迟40%' },
      ],
      publications: ['2024 · NeurIPS · 一作 · Communication-Efficient LLM Training'],
      certificates: ['PMP', 'CISP'],
      languages: ['英语 · IELTS 7.5'],
    }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.research_experience.length, 1);
  assert.deepEqual(created.json.publications, ['2024 · NeurIPS · 一作 · Communication-Efficient LLM Training']);
  assert.deepEqual(created.json.certificates, ['PMP', 'CISP']);
  assert.deepEqual(created.json.languages, ['英语 · IELTS 7.5']);

  // Verify LIKE search hits new fields (e.g. certificate/publication/language)
  const searchPub = await apiFetch('/api/candidates?q=NeurIPS');
  assert.ok(searchPub.json.some((c) => c.id === created.json.id));
  const searchCert = await apiFetch('/api/candidates?q=CISP');
  assert.ok(searchCert.json.some((c) => c.id === created.json.id));
  const searchLang = await apiFetch('/api/candidates?q=IELTS');
  assert.ok(searchLang.json.some((c) => c.id === created.json.id));

  // End-to-end parseCandidateWithAI strips hallucinated sections when resume lacks them, keeps when present
  const mockLlm = http.createServer((req, res) => {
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
                  name: '张三',
                  skills: ['Python', '大模型训练'],
                  research_experience: [{ title: '分布式训练通信优化', institution: '清华大学' }],
                  publications: ['2024 · NeurIPS · 一作 · Communication-Efficient LLM Training'],
                  certificates: ['PMP'],
                  languages: ['英语 · IELTS 7.5'],
                }),
              },
            },
          ],
          usage: { prompt_tokens: 90, completion_tokens: 70, total_tokens: 160 },
        })
      );
    });
  });
  await new Promise((resolve) => mockLlm.listen(0, '127.0.0.1', resolve));
  const mockPort = mockLlm.address().port;
  db.prepare(
    "UPDATE model_providers SET base_url = ?, api_key = 'sk-mock-rich', vendor = 'openai', model_name = 'mock-model', enabled = 1, is_default_text = 1 WHERE id = 'openai'"
  ).run(`http://127.0.0.1:${mockPort}/v1`);
  try {
    const paddedPlain = `${plainWorkOnly}\n工作业绩：统筹多品类招标与降本增效工作，年采购规模超2亿元。`;
    const stripped = await parseCandidateWithAI({ text: paddedPlain, isWebPage: true, providerId: 'openai' });
    assert.deepEqual(stripped.research_experience, []);
    assert.deepEqual(stripped.publications, []);
    assert.deepEqual(stripped.certificates, []);
    assert.deepEqual(stripped.languages, []);

    const kept = await parseCandidateWithAI({ text: richResume, isWebPage: true, providerId: 'openai' });
    assert.equal(kept.research_experience.length, 1);
    assert.equal(kept.publications.length, 1);
    assert.equal(kept.certificates.length, 1);
    assert.equal(kept.languages.length, 1);
    assert.deepEqual(kept.skills, ['Python', '大模型训练']);
  } finally {
    db.prepare("UPDATE model_providers SET api_key = '', enabled = 0, is_default_text = 0 WHERE id = 'openai'").run();
    mockLlm.close();
  }
});
