import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import XLSX from 'xlsx';
import PizZip from 'pizzip';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-demand-ciic-test-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { initDatabase } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');

initDatabase();
const app = createApp();
const server = http.createServer(app);
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

test.after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('标准岗位双表模板下载、导入、导出与 Round-Trip 一致性', async () => {
  // 1. Download template
  const tplRes = await fetch(`${baseUrl}/api/demands/import/template`);
  assert.equal(tplRes.status, 200);
  const tplBuf = Buffer.from(await tplRes.arrayBuffer());
  const tplWb = XLSX.read(tplBuf, { type: 'buffer' });
  assert.deepEqual(tplWb.SheetNames, ['专项', '非专项']);

  const specialRows = XLSX.utils.sheet_to_json(tplWb.Sheets['专项'], { header: 1 });
  const nonSpecialRows = XLSX.utils.sheet_to_json(tplWb.Sheets['非专项'], { header: 1 });
  assert.deepEqual(specialRows[0], [
    '所属集团',
    '招聘公司',
    '专项类型',
    '所属年份',
    '岗位名称',
    '工作地点',
    '招聘人数',
    '职责描述',
    '能力要求',
    '岗位薪酬',
    '需求方向/岗位关键词',
    '硬性要求（学历、年龄、院校、年限）',
    '备注与保密/注意事项',
    '对接人',
  ]);
  assert.deepEqual(nonSpecialRows[0], [
    '所属集团',
    '招聘公司',
    '岗位名称',
    '所属年份',
    '工作地点',
    '招聘人数',
    '职责描述',
    '能力要求',
    '岗位薪酬',
    '硬性要求（学历、年龄、院校、年限）',
    '备注与保密/注意事项',
    '对接人',
  ]);

  // 2. Import template directly
  const fd = new FormData();
  fd.append(
    'file',
    new Blob([tplBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'standard-demands.xlsx'
  );
  fd.append('mode', 'upsert');
  const impRes = await fetch(`${baseUrl}/api/demands/import`, { method: 'POST', body: fd });
  assert.equal(impRes.status, 200);
  const impJson = await impRes.json();
  assert.equal(impJson.inserted, 2);

  // Verify stored fields
  const listRes = await fetch(`${baseUrl}/api/demands`);
  const list = await listRes.json();
  assert.equal(list.length, 2);
  const special = list.find((d) => d.category === 'special');
  const nonSpecial = list.find((d) => d.category === 'non_special');
  assert.ok(special);
  assert.ok(nonSpecial);
  assert.equal(special.talent_type, 'CC青年');
  assert.equal(special.talent_cc, 1);
  assert.ok(special.demand_year);
  assert.ok(special.job_responsibilities.includes('液冷'));
  assert.ok(special.salary_text.includes('80-120万'));
  assert.equal(special.salary_min, 80);
  assert.equal(special.salary_max, 120);
  assert.equal(special.min_degree, '博士');
  assert.equal(special.max_age, 40);
  assert.equal(special.min_overseas_years, 3);
  assert.ok(nonSpecial.job_responsibilities.includes('嵌入式'));
  assert.equal(nonSpecial.salary_min, 50);
  assert.equal(nonSpecial.salary_max, 80);

  // 3. Export all demands and verify headers & round-trip preview
  const expRes = await fetch(`${baseUrl}/api/demands/export`);
  assert.equal(expRes.status, 200);
  const expBuf = Buffer.from(await expRes.arrayBuffer());
  const expWb = XLSX.read(expBuf, { type: 'buffer' });
  assert.deepEqual(expWb.SheetNames, ['专项', '非专项']);
  const expSpecial = XLSX.utils.sheet_to_json(expWb.Sheets['专项'], { header: 1 });
  const expNonSpecial = XLSX.utils.sheet_to_json(expWb.Sheets['非专项'], { header: 1 });
  assert.equal(expSpecial.length, 2);
  assert.equal(expNonSpecial.length, 2);
  assert.equal(expSpecial[1][2], 'CC青年');

  // Round-trip preview should detect 0 new creates
  const fd2 = new FormData();
  fd2.append(
    'file',
    new Blob([expBuf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    'exported.xlsx'
  );
  const prevRes = await fetch(`${baseUrl}/api/demands/import/preview`, { method: 'POST', body: fd2 });
  assert.equal(prevRes.status, 200);
  const prevJson = await prevRes.json();
  assert.equal(prevJson.toCreate.length, 0);
  assert.equal(prevJson.unchanged.length, 2);
});

test('中智 CIIC 标准推荐报告模板为默认模板并完整导出原版版式与盲推脱敏', async () => {
  const tplRes = await fetch(`${baseUrl}/api/reports/templates`);
  assert.equal(tplRes.status, 200);
  const tplJson = await tplRes.json();
  assert.equal(tplJson.templates[0].template_type, 'builtin_ciic');
  assert.equal(tplJson.templates[0].is_default, 1);

  // Create candidate & demand
  const candRes = await fetch(`${baseUrl}/api/candidates`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '张明远',
      gender: '男',
      age: 31,
      birth_year: 1995,
      highest_degree: '博士',
      university: '伦敦大学学院 / 哈尔滨工业大学',
      school_tags: ['QS50', '985', '211', '海外高校'],
      work_years: 3,
      overseas_years: 4,
      current_company: '某海外机器人实验室',
      current_title: '研究助理',
      location: '英国',
      expected_salary_text: '60-80万/年',
      phone: '13812345678',
      email: 'zhang@example.com',
      skills: ['Python', 'ROS2', '软体机器人'],
      education_history: [
        { degree: '博士', school: '伦敦大学学院', major: '计算机科学', start_year: 2022, end_year: 2026 },
      ],
      work_experience: [
        { company: '香港中文大学', title: '研究助理', start_date: '2023.05', end_date: '2023.09', description: '负责手术机器人仿真平台开发' },
      ],
      project_experience: [
        { name: '软体触觉传感项目', role: '核心成员', start_date: '2023', end_date: '至今', description: '开展软体机器人触觉感知研究' },
      ],
    }),
  });
  assert.equal(candRes.status, 201);
  const cand = await candRes.json();

  const demRes = await fetch(`${baseUrl}/api/demands`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      category: 'special',
      group_name: '中智集团',
      company_name: '中智研究院',
      job_title: '工程机械专家',
      talent_type: 'CC创新',
      directions: '工程机械、智能机器人',
      notes: '常规推荐',
    }),
  });
  assert.equal(demRes.status, 201);
  const dem = await demRes.json();

  // Export using default CIIC template with structured markdown
  const mdReport = [
    '推荐方向：工程机械',
    '出生年月：1995年06月',
    '来源国家/地区：英国',
    'Ref：GB04EM8888',
    '## 候选人简评',
    '1. **教育背景**：伦敦大学学院计算机科学博士。',
    '2. **工作背景**：具备机器人全链条研发经验。',
    '## 个人信息',
    '期望地点：北京/上海',
    '期望薪酬：60-80万/年',
    '## 教育背景',
    '2022 - 至今 | 伦敦大学学院 (QS:9) / 计算机科学 / 博士',
    '## 工作履历',
    '### 2023.05 - 2023.09 | 香港中文大学 | 研究助理',
    '工作内容：',
    '1. 开发自适应触觉辅助训练框架。',
    '## 荣誉与奖励',
    '1. 伦敦大学学院全额科研奖学金',
  ].join('\n');

  const expRes = await fetch(`${baseUrl}/api/reports/export-docx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidateId: cand.id,
      demandId: dem.id,
      reportContent: mdReport,
      blindMode: false,
    }),
  });
  assert.equal(expRes.status, 200);
  const encodedFileName = expRes.headers.get('X-Report-Filename') || '';
  const decodedName = decodeURIComponent(encodedFileName);
  assert.match(decodedName, /张明远.*_工程机械专家_中智CIIC推荐报告\.docx$/);

  const docxBuf = Buffer.from(await expRes.arrayBuffer());
  const zip = new PizZip(docxBuf);
  assert.ok(zip.file('word/media/image1.jpeg'), '应保留 CIIC 官方 Logo 图片');
  assert.ok(zip.file('word/header3.xml'), '应保留 CIIC 页眉与水印');
  assert.ok(zip.file('word/footer1.xml'), '应保留 CIIC 页脚');
  const docXml = zip.file('word/document.xml').asText();
  assert.ok(docXml.includes('中智推荐候选人报告'));
  assert.ok(docXml.includes('张明远先生'));
  assert.ok(docXml.includes('GB04EM8888'));
  assert.ok(docXml.includes('w:pgBorders'), '应保留双蓝线页面边框');
  assert.ok(docXml.includes('伦敦大学学院全额科研奖学金'));

  // Blind mode export should scrub real name and phone
  const blindRes = await fetch(`${baseUrl}/api/reports/export-docx`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      candidateId: cand.id,
      demandId: dem.id,
      reportContent: `${mdReport}\n联系电话：13812345678`,
      blindMode: true,
    }),
  });
  assert.equal(blindRes.status, 200);
  const blindZip = new PizZip(Buffer.from(await blindRes.arrayBuffer()));
  const blindXml = blindZip.file('word/document.xml').asText();
  assert.ok(!blindXml.includes('张明远'), '盲推模式不应包含真实姓名');
  assert.ok(!blindXml.includes('13812345678'), '盲推模式不应包含手机号');
  assert.ok(blindXml.includes('盲推脱敏版'));
});

test('支持导入公司名称为空的「2026年引才需求」表头（含 领域/关键词/专业方向/岗位职责/岗位要求）', async () => {
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet([
    ['序号', '公司名称', '公司简介', '领域', '关键词', '岗位名称', '工作地点', '岗位职责', '岗位要求', '专业方向'],
    [
      1,
      '',
      '',
      '人工智能',
      '人工智能、电力大模型',
      '行业大模型研发岗位',
      '广州',
      '带领团队攻克电力大模型关键核心技术。',
      '具备5年以上工作经验者优先，熟练使用PyTorch、vLLM。',
      '计算机科学、人工智能、数据科学等相关领域',
    ],
    [
      2,
      '',
      '',
      '能源经济',
      '输电价格机制、电价管理',
      '电价研究岗位',
      '广州',
      '深化跨省跨区输电价格机制研究。',
      '电气类、能源经济类相关专业，博士学历。',
      '电气类、能源经济类、经济学类、数学类相关业务专业，博士学历',
    ],
  ]);
  XLSX.utils.book_append_sheet(wb, ws, '2026年引才需求');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

  const form = new FormData();
  form.append(
    'file',
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    '2026年引才需求.xlsx'
  );
  const previewRes = await fetch(`${baseUrl}/api/demands/import/preview`, {
    method: 'POST',
    body: form,
  });
  assert.equal(previewRes.status, 200);
  const preview = await previewRes.json();
  assert.equal(preview.totalParsed, 2, '空公司名称但有岗位名称的行不应被静默跳过');
  assert.equal(preview.toCreate.length, 2);
  assert.ok(
    (preview.warnings || []).some((w) => String(w).includes('待补充公司')),
    '应提示未填写公司名称已暂填为「待补充公司」'
  );
  assert.equal(preview.toCreate[0].company_name, '待补充公司');
  assert.equal(preview.toCreate[0].demand_year, '2026');
  assert.equal(preview.toCreate[0].business_field, '人工智能');
  assert.equal(preview.toCreate[0].job_title, '行业大模型研发岗位');
  assert.ok(preview.toCreate[0].directions.includes('电力大模型'));
  assert.ok(preview.toCreate[0].directions.includes('计算机科学'));
  assert.equal(preview.toCreate[1].min_degree, '博士');
});
