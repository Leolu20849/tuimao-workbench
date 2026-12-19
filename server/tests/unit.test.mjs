import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite DB before importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-unit-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase } = await import('../dist/db/database.js');
const { inferSchoolTags, inferSchoolTagsFromProfile } = await import('../dist/services/universities.js');
const {
  extractHardRulesFromText,
  computeEffectiveAge,
  getCurrentYear,
  getCurrentYearMonth,
} = await import('../dist/services/parser.js');
const {
  evaluateHardRules,
  computeLocalKeywordScore,
  matchCandidatesForDemand,
  matchDemandsForCandidate,
} = await import('../dist/services/matcher.js');

initDatabase();

test.after(() => {
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('universities.ts: 复合海归学历正确同时标注国内与海外高校', () => {
  const tags1 = inferSchoolTags('清华大学 / ETH Zurich');
  assert.ok(tags1.includes('C9'));
  assert.ok(tags1.includes('985'));
  assert.ok(tags1.includes('211'));
  assert.ok(tags1.includes('QS50'));
  assert.ok(tags1.includes('QS100'));
  assert.ok(tags1.includes('海外高校'), '清华 + ETH 必须标出 海外高校');

  const tags2 = inferSchoolTags('上海交通大学、National University of Singapore');
  assert.ok(tags2.includes('C9'));
  assert.ok(tags2.includes('QS50'));
  assert.ok(tags2.includes('海外高校'));

  const tags3 = inferSchoolTags('中科院自动化所 / MIT');
  assert.ok(tags3.includes('211'));
  assert.ok(tags3.includes('QS50'));
  assert.ok(tags3.includes('海外高校'));

  // Pure domestic English name should NOT be tagged as 海外高校
  const tagsDomesticEn = inferSchoolTags('Tsinghua University');
  assert.ok(tagsDomesticEn.includes('C9'));
  assert.ok(tagsDomesticEn.includes('QS50'));
  assert.ok(!tagsDomesticEn.includes('海外高校'));
});

test('universities.ts: 英文短缩写词边界防误判 (Smith/Summit/Kitten/南通大学)', () => {
  const smithTags = inferSchoolTags('Smith College');
  assert.ok(!smithTags.includes('QS50'), 'Smith 不应误匹配 mit');
  assert.ok(!smithTags.includes('QS100'));
  assert.ok(smithTags.includes('海外高校'));

  const summitTags = inferSchoolTags('Summit University');
  assert.ok(!summitTags.includes('QS50'), 'Summit 不应误匹配 mit');

  const kittenTags = inferSchoolTags('Kitten Technical Institute');
  assert.ok(!kittenTags.includes('QS200'), 'Kitten 不应误匹配 kit');

  const nantongTags = inferSchoolTags('南通大学 (NTU)');
  assert.ok(!nantongTags.includes('QS50'), '南通大学不应误匹配南洋理工 NTU');
  assert.ok(!nantongTags.includes('海外高校'));

  const nwUsTags = inferSchoolTags('美国西北大学');
  assert.ok(!nwUsTags.includes('211'), '美国西北大学不应误标国内 211');
  assert.ok(nwUsTags.includes('海外高校'));
});

test('universities.ts: 国内常见高校简称准确打标且不误伤相似名称', () => {
  assert.ok(inferSchoolTags('清华 / 北大').includes('C9'));
  assert.ok(inferSchoolTags('上交').includes('C9'));
  assert.ok(inferSchoolTags('复旦').includes('C9'));
  assert.ok(inferSchoolTags('浙大').includes('C9'));
  assert.ok(inferSchoolTags('中科大').includes('C9'));
  assert.ok(inferSchoolTags('南大').includes('C9'));
  assert.ok(inferSchoolTags('哈工大').includes('C9'));
  assert.ok(inferSchoolTags('西交').includes('C9'));
  assert.ok(inferSchoolTags('国科大').includes('211'));
  assert.ok(inferSchoolTags('中科院').includes('211'));

  // 河南大学不应误匹配 南大 -> C9
  const henan = inferSchoolTags('河南大学');
  assert.ok(!henan.includes('C9'), '河南大学不应误标 C9');
  assert.ok(!henan.includes('985'));

  // Education history inference
  const fromEdu = inferSchoolTagsFromProfile('未知', [
    { degree: '本科', school: '浙大' },
    { degree: '博士', school: 'EPFL' },
  ]);
  assert.ok(fromEdu.includes('C9'));
  assert.ok(fromEdu.includes('QS50'));
  assert.ok(fromEdu.includes('海外高校'));
});

test('parser.ts: 动态年份计算、birth_year 算年龄、提取海外年限硬门槛', () => {
  const expectedYear = new Date().getFullYear();
  assert.equal(getCurrentYear(), expectedYear);
  assert.equal(getCurrentYearMonth(), `${expectedYear}年${new Date().getMonth() + 1}月`);
  assert.equal(computeEffectiveAge(20, 1994, new Date('2027-05-01')), 33);
  assert.equal(computeEffectiveAge(31, null), 31);

  const rules = extractHardRulesFromText(
    '博士QS前100，本硕985/211，40岁以下，具备3年以上海外科研工作经验，年薪60-80万',
    '信息保密，评述部分不可AI'
  );
  assert.equal(rules.max_age, 40);
  assert.equal(rules.min_degree, '博士');
  assert.equal(rules.min_overseas_years, 3);
  assert.equal(rules.salary_min, 60);
  assert.equal(rules.salary_max, 80);
  assert.ok(rules.school_requirement.includes('QS前100'));
  assert.ok(rules.school_requirement.includes('985'));
  assert.ok(rules.school_requirement.includes('211'));
  assert.equal(rules.is_confidential, 1);
  assert.equal(rules.no_ai_comment, 1);
});

test('matcher.ts: evaluateHardRules 并行校验院校条件、海外年限与城市意向', () => {
  const demand = {
    category: 'special',
    max_age: 40,
    min_degree: '博士',
    min_overseas_years: 2,
    school_requirement: 'QS前100 / 985 / 211 / 海外背景',
    location: '深圳、广州',
    requirements: '博士QS前100，本硕985/211，海外2年以上',
    notes: '',
    talent_cc: 1,
    talent_bsh: 1,
    talent_phd: 0,
  };

  // Candidate has QS50 + overseas, but NO 985/211 -> QS should pass AND domestic check should NOT be skipped!
  const candNoDomestic = {
    highest_degree: '博士',
    school_tags: JSON.stringify(['QS50', 'QS100', '海外高校']),
    age: 33,
    overseas_years: 3,
    location: '北京',
    talent_types: JSON.stringify(['CC']),
  };

  const res1 = evaluateHardRules(candNoDomestic, demand);
  assert.ok(res1.checks.some((c) => c.label === 'QS排名' && c.status === 'pass'));
  assert.ok(res1.checks.some((c) => c.label === '国内院校不符' && c.status === 'warn'), '不能因命中QS100就跳过985/211校验');
  assert.ok(res1.checks.some((c) => c.label === '海外高校/背景' && c.status === 'pass'));
  assert.ok(res1.checks.some((c) => c.label === '海外年限' && c.status === 'pass'));
  assert.ok(res1.checks.some((c) => c.label === '跨城差异' && c.status === 'warn'));

  // Candidate fails overseas_years hard check (0.5 < 2)
  const candLowOverseas = {
    highest_degree: '博士',
    school_tags: JSON.stringify(['QS50', 'QS100', '985', '211', '海外高校']),
    age: 32,
    overseas_years: 0.5,
    location: '深圳',
    talent_types: JSON.stringify(['CC']),
  };
  const res2 = evaluateHardRules(candLowOverseas, demand);
  assert.equal(res2.hardPass, false);
  assert.ok(res2.checks.some((c) => c.label === '海外年限不足' && c.status === 'fail'));
  assert.ok(res2.checks.some((c) => c.label === '城市意向' && c.status === 'pass'));
});

test('matcher.ts: 中文无标点长句关键词打分具备真实区分度', () => {
  const demand = {
    directions: '人工智能大模型算力调度与液冷服务器具身智能方向',
    requirements: '熟悉分布式集群推理优化',
    doc_summary: '',
  };

  const strongCand = {
    summary: '专注人工智能大模型算力调度与集群推理优化，主导液冷数据中心部署',
    current_title: '算力架构师',
    skills: ['大模型', '算力调度', '液冷', '具身智能'],
    raw_resume_text: '',
  };

  const unrelatedCand = {
    summary: '负责传统建筑工程造价与供应链招投标管理',
    current_title: '采购经理',
    skills: ['供应链', '招投标', '工程造价'],
    raw_resume_text: '',
  };

  const strongScore = computeLocalKeywordScore(strongCand, demand);
  const weakScore = computeLocalKeywordScore(unrelatedCand, demand);
  assert.ok(strongScore >= 65, `强相关候选人中文分词打分应较高，实际: ${strongScore}`);
  assert.ok(strongScore - weakScore >= 25, `强相关(${strongScore}) 与不相关(${weakScore}) 应有显著区分度`);
});

test('matcher.ts: 超过 45 人时按匹配分排序后截断（老高分候选人不被漏召回）+ 已推/软删除过滤', async () => {
  // Ensure no LLM provider active so local_rules runs deterministically
  db.prepare("UPDATE model_providers SET api_key = ''").run();

  const demInfo = db
    .prepare(
      `INSERT INTO demands (category, company_name, priority, directions, requirements, location, min_degree, max_age)
       VALUES ('non_special', '智算液冷测试院', '重点关注', '人工智能大模型算力调度、液冷服务器', '博士，40岁以下', '北京', '博士', 40)`
    )
    .run();
  const demandId = Number(demInfo.lastInsertRowid);

  // Insert 1 oldest perfect candidate (updated_at very old!)
  const oldBestInfo = db
    .prepare(
      `INSERT INTO candidates (name, status, highest_degree, university, school_tags, age, location, skills, summary, updated_at)
       VALUES ('老牌算力大牛', '新入库', '博士', '清华大学 / ETH Zurich', '["QS50","QS100","C9","985","211","海外高校"]', 33, '北京',
       '["人工智能","大模型","算力调度","液冷"]', '十年人工智能大模型算力调度与液冷服务器架构专家', '2020-01-01 00:00:00')`
    )
    .run();
  const oldBestId = Number(oldBestInfo.lastInsertRowid);

  // Insert 1 already-recommended high-score candidate (should be excluded by default)
  const recCandInfo = db
    .prepare(
      `INSERT INTO candidates (name, status, highest_degree, university, school_tags, age, location, skills, summary, updated_at)
       VALUES ('已推候选人', '已推荐', '博士', '清华大学', '["QS50","C9","985","211"]', 32, '北京',
       '["人工智能","大模型","算力调度","液冷"]', '人工智能大模型算力调度液冷专家', '2026-12-19 00:00:00')`
    )
    .run();
  const recCandId = Number(recCandInfo.lastInsertRowid);
  db.prepare(`INSERT INTO recommendations (candidate_id, demand_id, stage) VALUES (?, ?, '已推荐')`).run(
    recCandId,
    demandId
  );

  // Insert 1 soft-deleted high-score candidate (must be ignored)
  db.prepare(
    `INSERT INTO candidates (name, status, highest_degree, age, skills, summary, deleted_at)
     VALUES ('已软删大牛', '新入库', '博士', 31, '["人工智能","大模型","算力调度","液冷"]', '液冷算力调度专家', '2026-12-18 10:00:00')`
  ).run();

  // Insert 55 newer low-relevance filler candidates so total > 45
  const insertFiller = db.prepare(
    `INSERT INTO candidates (name, status, highest_degree, age, location, skills, summary, updated_at)
     VALUES (?, '新入库', '博士', 34, '上海', '["行政管理","财务审计"]', '普通行政财务背景', '2026-12-18 12:00:00')`
  );
  for (let i = 1; i <= 55; i++) {
    insertFiller.run(`新入库干扰人选_${i}`);
  }

  const res = await matchCandidatesForDemand(demandId);
  assert.equal(res.excludedCount, 1, '已推荐候选人应被排除计数为 1');
  assert.ok(res.results.length > 0);
  assert.equal(res.results[0].candidate_id, oldBestId, '排名第57位（最老）的高分匹配候选人必须排在首位被召回！');
  assert.ok(!res.results.some((r) => r.candidate_id === recCandId), '默认结果不应包含已推荐候选人');
  assert.ok(!res.results.some((r) => r.candidate_name === '已软删大牛'), '软删除候选人绝不应进入召回');

  // With includeRecommended = true, the recommended candidate appears with existing_recommendation_stage
  const resWithRec = await matchCandidatesForDemand(demandId, { includeRecommended: true });
  const foundRec = resWithRec.results.find((r) => r.candidate_id === recCandId);
  assert.ok(foundRec, 'includeRecommended=true 时应包含已推候选人');
  assert.equal(foundRec.existing_recommendation_stage, '已推荐');

  // Verify candidate -> demand direction also sorts before slicing
  const demMatch = await matchDemandsForCandidate(oldBestId);
  assert.ok(demMatch.results.some((r) => r.demand_id === demandId));
});
