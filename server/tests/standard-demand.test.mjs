import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import XLSX from 'xlsx';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-std-demand-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const {
  normalizeDegree,
  parseAgeRequirement,
  splitLocationToProvinceCity,
  joinLocationLabel,
  parseDemandsExcelWithMeta,
  buildDemandImportTemplateXlsx,
} = await import('../dist/services/parser.js');
const { evaluateHardRules } = await import('../dist/services/matcher.js');

initDatabase();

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

function buildStandardWorkbook(rows) {
  const wb = XLSX.utils.book_new();
  const aoa = [
    ['高层次及“四新”领域人才引进需求调查汇总表', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    ['附件1', '', '', '', '', '', '', '', '', '', '', '', '', ''],
    [
      '序号', '直属单位', '单位名称', '岗位名称', '职位层级', '业务领域', '专业方向',
      '工作地点\r\n（省份）', '工作地点\r\n（城市）', '岗位基本条件', '', '',
      '需求\r\n人数', '备注',
    ],
    ['', '', '', '', '', '', '', '', '', '学历', '年龄', '其他岗位要求', '', ''],
    ...rows,
  ];
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws['!merges'] = [
    { s: { r: 0, c: 0 }, e: { r: 0, c: 12 } },
    { s: { r: 2, c: 9 }, e: { r: 2, c: 11 } },
    { s: { r: 2, c: 13 }, e: { r: 3, c: 13 } },
  ];
  XLSX.utils.book_append_sheet(wb, ws, '需求计划表-安工院');
  return wb;
}

test('StandardDemand-1: 标准岗位字段解析工具（学历归一、年龄区间、省市拆分）', () => {
  assert.equal(normalizeDegree('博士研究生'), '博士');
  assert.equal(normalizeDegree('硕士研究生'), '硕士');
  assert.equal(normalizeDegree('本科及以上'), '本科');
  assert.equal(normalizeDegree('博士后'), '博士后');

  assert.deepEqual(parseAgeRequirement('30岁至45岁'), { min_age: 30, max_age: 45 });
  assert.deepEqual(parseAgeRequirement('35周岁以下'), { min_age: null, max_age: 35 });
  assert.deepEqual(parseAgeRequirement('不超过50岁'), { min_age: null, max_age: 50 });

  assert.deepEqual(splitLocationToProvinceCity('山东省青岛市'), { province: '山东省', city: '青岛市' });
  assert.deepEqual(splitLocationToProvinceCity('北京'), { province: '', city: '北京' });
  assert.equal(joinLocationLabel('山东省', '青岛市'), '山东省青岛市');
  assert.equal(joinLocationLabel('', '北京'), '北京');
});

test('StandardDemand-2: 标准岗位模板导出与解析（含合并表头「岗位基本条件」）', async () => {
  // 1. 模板导出接口
  const tplRes = await fetch(`${BASE}/api/demands/import/template`, {
    headers: { 'X-Workbench-Client': 'local-ui' },
  });
  assert.equal(tplRes.status, 200);
  assert.ok(
    (tplRes.headers.get('content-type') || '').includes(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    )
  );
  assert.ok((tplRes.headers.get('content-disposition') || '').includes("filename*=UTF-8''"));
  const tplBuf = Buffer.from(await tplRes.arrayBuffer());
  const tplPath = path.join(tmpDir, 'template.xlsx');
  fs.writeFileSync(tplPath, tplBuf);
  const tplParsed = parseDemandsExcelWithMeta(tplPath);
  assert.equal(tplParsed.sheets[0].mode, 'dynamic');
  assert.equal(tplParsed.rows.length, 2);
  const specialSample = tplParsed.rows.find((r) => r.category === 'special');
  const nonSpecialSample = tplParsed.rows.find((r) => r.category === 'non_special');
  assert.ok(specialSample && nonSpecialSample);
  assert.equal(specialSample.talent_type, 'CC青年');
  assert.equal(nonSpecialSample.province, '山东省');
  assert.equal(nonSpecialSample.city, '青岛市');
  assert.equal(nonSpecialSample.location, '山东省青岛市');
  assert.equal(nonSpecialSample.min_degree, '硕士');
  assert.equal(nonSpecialSample.min_age, 30);
  assert.equal(nonSpecialSample.max_age, 45);
  assert.equal(nonSpecialSample.headcount, 1);
  assert.ok(nonSpecialSample.requirements);

  // 2. 模拟《岗位详情.xlsx》结构（标题行 + 附件行 + 合并子表头）
  const wb = buildStandardWorkbook([
    [
      1, '中石化安全工程研究院有限公司', '微纳材料与智能传感创新团队', '专家', '中层技术', '安全环保工程',
      '仪器科学与技术、电子科学与技术', '山东省', '青岛市', '博士研究生', '30岁至45岁',
      '1.具有仪器仪表研发经验3年以上；2.熟悉工业自动化智能仪表技术。', 2, '新业态',
    ],
    [
      2, '中石化安全工程研究院有限公司', '氢能安全创新团队', '高级专家', '高层技术', '新能源',
      '机械制造及其自动化、机械工程', '广东省', '深圳市', '硕士研究生', '32岁至40岁',
      '具有高压氢能设备设计经验10年以上，具备海外经历优先。', 1, '新能源',
    ],
  ]);
  const xlsxPath = path.join(tmpDir, 'standard-demands.xlsx');
  XLSX.writeFile(wb, xlsxPath);

  const parsed = parseDemandsExcelWithMeta(xlsxPath);
  assert.equal(parsed.sheets[0].mode, 'dynamic');
  assert.equal(parsed.rows.length, 2);
  const first = parsed.rows.find((r) => r.city === '青岛市');
  assert.equal(first.direct_unit, '中石化安全工程研究院有限公司');
  assert.equal(first.company_name, '微纳材料与智能传感创新团队');
  assert.equal(first.job_title, '专家');
  assert.equal(first.job_level, '中层技术');
  assert.equal(first.business_field, '安全环保工程');
  assert.equal(first.province, '山东省');
  assert.equal(first.location, '山东省青岛市');
  assert.equal(first.min_degree, '博士');
  assert.equal(first.min_age, 30);
  assert.equal(first.max_age, 45);
  assert.equal(first.headcount, 2);
  assert.ok(first.requirements.includes('仪器仪表研发经验'));
  assert.deepEqual(parsed.rows.map((r) => r.job_title).sort(), ['专家', '高级专家']);

  // 3. 预览 + 导入 + 增量更新
  const fd = new FormData();
  fd.append('file', new Blob([fs.readFileSync(xlsxPath)]), 'standard-demands.xlsx');
  const prev = await apiFetch('/api/demands/import/preview', { method: 'POST', body: fd });
  assert.equal(prev.status, 200);
  assert.equal(prev.json.toCreate.length, 2);
  assert.equal(prev.json.toUpdate.length, 0);
  assert.equal(db.prepare("SELECT COUNT(*) as c FROM demands WHERE company_name = '微纳材料与智能传感创新团队'").get().c, 0);

  const fd2 = new FormData();
  fd2.append('file', new Blob([fs.readFileSync(xlsxPath)]), 'standard-demands.xlsx');
  fd2.append('mode', 'skip');
  const imp = await apiFetch('/api/demands/import', { method: 'POST', body: fd2 });
  assert.equal(imp.status, 200);
  assert.equal(imp.json.inserted, 2);
  assert.equal(imp.json.skipped, 0);

  const saved = db
    .prepare("SELECT * FROM demands WHERE company_name = '微纳材料与智能传感创新团队'")
    .get();
  assert.equal(saved.direct_unit, '中石化安全工程研究院有限公司');
  assert.equal(saved.job_title, '专家');
  assert.equal(saved.job_level, '中层技术');
  assert.equal(saved.business_field, '安全环保工程');
  assert.equal(saved.province, '山东省');
  assert.equal(saved.city, '青岛市');
  assert.equal(saved.location, '山东省青岛市');
  assert.equal(saved.min_degree, '博士');
  assert.equal(saved.headcount, 2);

  // 列表搜索支持新字段（岗位名称 / 业务领域）
  const searchRes = await apiFetch('/api/demands?q=' + encodeURIComponent('高级专家'));
  assert.equal(searchRes.status, 200);
  assert.ok(searchRes.json.some((d) => d.job_title === '高级专家'));

  // 修改表格后预览应识别新字段变更
  const wb2 = buildStandardWorkbook([
    [
      1, '中石化安全工程研究院有限公司', '微纳材料与智能传感创新团队', '首席专家', '高层技术', '新材料',
      '仪器科学与技术、电子科学与技术', '江苏省', '南京市', '博士研究生', '30岁至45岁',
      '1.具有仪器仪表研发经验5年以上。', 3, '新材料',
    ],
  ]);
  const xlsxPath2 = path.join(tmpDir, 'standard-demands-v2.xlsx');
  XLSX.writeFile(wb2, xlsxPath2);
  const fd3 = new FormData();
  fd3.append('file', new Blob([fs.readFileSync(xlsxPath2)]), 'standard-demands-v2.xlsx');
  const prev2 = await apiFetch('/api/demands/import/preview', { method: 'POST', body: fd3 });
  assert.equal(prev2.status, 200);
  assert.equal(prev2.json.toUpdate.length, 1);
  const changed = prev2.json.toUpdate[0].changedFields;
  for (const f of ['job_title', 'job_level', 'business_field', 'province', 'city', 'location', 'headcount']) {
    assert.ok(changed.includes(f), `变更字段应包含 ${f}`);
  }

  const fd4 = new FormData();
  fd4.append('file', new Blob([fs.readFileSync(xlsxPath2)]), 'standard-demands-v2.xlsx');
  fd4.append('mode', 'upsert');
  const up = await apiFetch('/api/demands/import', { method: 'POST', body: fd4 });
  assert.equal(up.status, 200);
  assert.equal(up.json.updated, 1);
  const updatedRow = db
    .prepare("SELECT * FROM demands WHERE company_name = '微纳材料与智能传感创新团队'")
    .get();
  assert.equal(updatedRow.job_title, '首席专家');
  assert.equal(updatedRow.business_field, '新材料');
  // 5. 单独修改学历与年龄列，预览必须检测到变更并优先使用显式列覆盖
  const wb3 = buildStandardWorkbook([
    [
      1, '', '微纳材料与智能传感创新团队', '首席专家', '高层技术', '新材料',
      '仪器科学与技术、电子科学与技术', '江苏省', '南京市', '硕士研究生', '28岁至42岁',
      '1.具有仪器仪表研发经验5年以上。', 3, '新材料',
    ],
  ]);
  const xlsxPath3 = path.join(tmpDir, 'standard-demands-v3.xlsx');
  XLSX.writeFile(wb3, xlsxPath3);
  const fd5 = new FormData();
  fd5.append('file', new Blob([fs.readFileSync(xlsxPath3)]), 'standard-demands-v3.xlsx');
  const prev3 = await apiFetch('/api/demands/import/preview', { method: 'POST', body: fd5 });
  assert.equal(prev3.status, 200);
  assert.equal(prev3.json.toUpdate.length, 1);
  for (const f of ['min_degree', 'min_age', 'max_age']) {
    assert.ok(prev3.json.toUpdate[0].changedFields.includes(f), `单独修改学历/年龄列时变更字段应包含 ${f}`);
  }
  const fd6 = new FormData();
  fd6.append('file', new Blob([fs.readFileSync(xlsxPath3)]), 'standard-demands-v3.xlsx');
  fd6.append('mode', 'upsert');
  const up3 = await apiFetch('/api/demands/import', { method: 'POST', body: fd6 });
  assert.equal(up3.status, 200);
  assert.equal(up3.json.updated, 1);
  const updatedRow3 = db
    .prepare("SELECT * FROM demands WHERE company_name = '微纳材料与智能传感创新团队'")
    .get();
  assert.equal(updatedRow3.min_degree, '硕士');
  assert.equal(updatedRow3.min_age, 28);
  assert.equal(updatedRow3.max_age, 42);

  // 6. 标准表缺省直属单位向下继承 & 无优先级列默认「重点关注」
  const wb4 = buildStandardWorkbook([
    [
      1, '中石化安全工程研究院有限公司', '中石化安全工程研究院有限公司微纳团队', '专家', '中层技术', '安全环保工程',
      '传感', '山东省', '青岛市', '博士研究生', '30岁至45岁', '研发经验3年以上', 1, '新业态',
    ],
    [
      2, '', '中石化安全工程研究院有限公司氢能安全创新团队', '专家', '中层技术', '新能源',
      '机械工程', '山东省', '青岛市', '博士研究生', '30岁至45岁', '研发经验10年以上', 1, '新能源',
    ],
  ]);
  const xlsxPath4 = path.join(tmpDir, 'standard-demands-inherit.xlsx');
  XLSX.writeFile(wb4, xlsxPath4);
  const parsed4 = parseDemandsExcelWithMeta(xlsxPath4);
  assert.equal(parsed4.rows.length, 2);
  assert.equal(parsed4.rows[0].priority, '重点关注');
  assert.equal(parsed4.rows[1].direct_unit, '中石化安全工程研究院有限公司');
  assert.equal(parsed4.rows[1].priority, '重点关注');
});

test('StandardDemand-3: 新增/编辑职位标准字段与地点派生、硬条件年龄下限', async () => {
  // 新建：仅填省市，后端自动派生 location
  const created = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company_name: '标准字段测试单位',
      direct_unit: '测试直属单位',
      group_name: '测试集团',
      job_title: '传感算法专家',
      job_level: '中层技术',
      business_field: '安全环保工程',
      province: '浙江省',
      city: '杭州市',
      headcount: 2,
      min_degree: '硕士',
      min_age: 30,
      max_age: 45,
      directions: '传感器算法',
      requirements: '需具备3年以上传感算法研发经验，博士优先。',
      contact_person: '张经理',
    }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.direct_unit, '测试直属单位');
  assert.equal(created.json.job_title, '传感算法专家');
  assert.equal(created.json.job_level, '中层技术');
  assert.equal(created.json.business_field, '安全环保工程');
  assert.equal(created.json.province, '浙江省');
  assert.equal(created.json.city, '杭州市');
  assert.equal(created.json.location, '浙江省杭州市');
  assert.equal(created.json.headcount, 2);
  assert.equal(created.json.min_age, 30);
  assert.equal(created.json.max_age, 45);

  const id = created.json.id;

  // 仅切换优先级不得覆写新字段与硬性规则
  const prioUpdated = await apiFetch(`/api/demands/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ priority: '佛系推进' }),
  });
  assert.equal(prioUpdated.status, 200);
  assert.equal(prioUpdated.json.job_title, '传感算法专家');
  assert.equal(prioUpdated.json.province, '浙江省');
  assert.equal(prioUpdated.json.city, '杭州市');
  assert.equal(prioUpdated.json.location, '浙江省杭州市');
  assert.equal(prioUpdated.json.headcount, 2);
  assert.equal(prioUpdated.json.min_age, 30);

  // 修改省份城市 -> location 自动重算
  const locUpdated = await apiFetch(`/api/demands/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ province: '北京市', city: '北京市', headcount: 4, min_age: 28 }),
  });
  assert.equal(locUpdated.status, 200);
  assert.equal(locUpdated.json.location, '北京市');
  assert.equal(locUpdated.json.headcount, 4);
  assert.equal(locUpdated.json.min_age, 28);

  // 硬条件：年龄低于下限给出 warn（而不直接 fail）
  const evalRes = evaluateHardRules(
    { age: 25, highest_degree: '硕士', school_tags: '[]' },
    { max_age: 45, min_age: 30, min_degree: '硕士', school_requirement: '' }
  );
  const lowAge = evalRes.checks.find((c) => c.label === '年龄偏轻');
  assert.ok(lowAge);
  assert.equal(lowAge.status, 'warn');

  // 非法人数/年龄及年龄区间倒挂拦截
  const badNum = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company_name: '非法字段单位', headcount: 0, min_age: 12 }),
  });
  assert.equal(badNum.status, 400);

  const invertedAgeCreate = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company_name: '倒挂年龄单位', min_age: 48, max_age: 35 }),
  });
  assert.equal(invertedAgeCreate.status, 400);
  assert.ok(invertedAgeCreate.json.error.includes('年龄下限不能大于年龄上限'));

  const invertedAgeUpdate = await apiFetch(`/api/demands/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ min_age: 50 }),
  });
  assert.equal(invertedAgeUpdate.status, 400);
  assert.ok(invertedAgeUpdate.json.error.includes('年龄下限不能大于年龄上限'));
});

test('StandardDemand-4: 新专项「需求人才类型」单选字段（枚举校验、清除、保留与匹配）', async () => {
  // 1. 创建专项职位，填写需求人才类型 + 保留旧多选标签
  const created = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company_name: '专项人才类型测试单位',
      category: 'special',
      talent_type: '卓越工程师',
      talent_cc: 1,
      directions: '智能制造',
      contact_person: '李经理',
    }),
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.category, 'special');
  assert.equal(created.json.talent_type, '卓越工程师');
  assert.equal(created.json.talent_cc, 1);
  const id = created.json.id;

  // 2. 非法枚举值被拦截
  const invalid = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company_name: '非法类型单位',
      category: 'special',
      talent_type: '不存在的类型',
    }),
  });
  assert.equal(invalid.status, 400);

  // 3. 非专项职位即使传入也不落库
  const nonSpecial = await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company_name: '非专项人才类型测试单位',
      category: 'non_special',
      talent_type: 'CC',
      directions: '化工',
    }),
  });
  assert.equal(nonSpecial.status, 201);
  assert.equal(nonSpecial.json.talent_type, '');

  // 4. 仅更新优先级保留 talent_type / 旧标签
  const prioUpdated = await apiFetch(`/api/demands/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ priority: '重点关注' }),
  });
  assert.equal(prioUpdated.status, 200);
  assert.equal(prioUpdated.json.talent_type, '卓越工程师');
  assert.equal(prioUpdated.json.talent_cc, 1);

  // 5. 切换枚举值成功，非法值拦截
  const changed = await apiFetch(`/api/demands/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ talent_type: '应届博士' }),
  });
  assert.equal(changed.status, 200);
  assert.equal(changed.json.talent_type, '应届博士');

  const badUpdate = await apiFetch(`/api/demands/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ talent_type: '社招' }),
  });
  assert.equal(badUpdate.status, 400);

  // 6. 列表搜索命中需求人才类型
  const searchRes = await apiFetch('/api/demands?q=' + encodeURIComponent('应届博士'));
  assert.equal(searchRes.status, 200);
  assert.ok(searchRes.json.some((d) => d.id === id));

  // 7. 切换为非专项时清除该字段
  const switched = await apiFetch(`/api/demands/${id}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'non_special' }),
  });
  assert.equal(switched.status, 200);
  assert.equal(switched.json.talent_type, '');

  // 8. 硬性规则与匹配：需求人才类型参与专项类型比对
  const passRes = evaluateHardRules(
    { age: 35, highest_degree: '硕士', school_tags: '[]', talent_types: JSON.stringify(['卓越工程师']) },
    { category: 'special', talent_type: '卓越工程师', min_degree: '硕士' }
  );
  const passCheck = passRes.checks.find((c) => c.label === '专项类型');
  assert.ok(passCheck);
  assert.equal(passCheck.status, 'pass');

  const warnRes = evaluateHardRules(
    { age: 35, highest_degree: '硕士', school_tags: '[]', talent_types: JSON.stringify(['CC']) },
    { category: 'special', talent_type: '卓越工程师', min_degree: '硕士' }
  );
  const warnCheck = warnRes.checks.find((c) => c.label === '专项类型');
  assert.ok(warnCheck);
  assert.equal(warnCheck.status, 'warn');
});

test('StandardDemand-5: 职位单条删除与批量删除移入回收站并支持恢复', async () => {
  const mk = async (name) => {
    const res = await apiFetch('/api/demands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ company_name: name, directions: '删除测试方向', contact_person: '测试人' }),
    });
    assert.equal(res.status, 201);
    return res.json;
  };

  const single = await mk('单条删除测试单位');
  const batchA = await mk('批量删除测试单位A');
  const batchB = await mk('批量删除测试单位B');
  const keep = await mk('保留职位测试单位');

  // 1. 单条删除进入回收站，列表不再返回
  const del = await apiFetch(`/api/demands/${single.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal(del.json.softDeleted, true);
  assert.ok(!(await apiFetch('/api/demands')).json.some((d) => d.id === single.id));
  assert.ok((await apiFetch('/api/demands/trash')).json.some((d) => d.id === single.id));

  // 2. 批量删除软删除所选职位，不影响未选职位
  const batchRes = await apiFetch('/api/demands/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [batchA.id, batchB.id, batchA.id, 99999999] }),
  });
  assert.equal(batchRes.status, 200);
  assert.equal(batchRes.json.deletedCount, 2);
  assert.deepEqual(batchRes.json.ids.sort((a, b) => a - b), [batchA.id, batchB.id].sort((a, b) => a - b));

  const activeList = (await apiFetch('/api/demands')).json;
  assert.ok(activeList.some((d) => d.id === keep.id));
  assert.ok(!activeList.some((d) => d.id === batchA.id || d.id === batchB.id));

  const trashList = (await apiFetch('/api/demands/trash')).json;
  for (const id of [single.id, batchA.id, batchB.id]) {
    assert.ok(trashList.some((d) => d.id === id));
  }

  // 3. 重复批量删除已删除职位不报错且计数为 0
  const again = await apiFetch('/api/demands/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [batchA.id] }),
  });
  assert.equal(again.status, 200);
  assert.equal(again.json.deletedCount, 0);

  // 4. 回收站恢复
  const restored = await apiFetch(`/api/demands/${batchB.id}/restore`, { method: 'POST' });
  assert.equal(restored.status, 200);
  assert.ok((await apiFetch('/api/demands')).json.some((d) => d.id === batchB.id));

  // 5. 非法参数拦截
  const empty = await apiFetch('/api/demands/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: [] }),
  });
  assert.equal(empty.status, 400);
  const badId = await apiFetch('/api/demands/batch-delete', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ids: ['abc'] }),
  });
  assert.equal(badId.status, 400);
});
