import test from 'node:test';
import assert from 'node:assert/strict';
import {
  hasFontObfuscation,
  parseAge,
  parseDegree,
  parseEmail,
  parseOverseasYears,
  parsePhone,
  parseSalary,
  parseUniversity,
  parseWechat,
  parseWorkYears,
} from '../src/shared/parsers.ts';
import { parseBossSnapshot } from '../src/content/adapters/boss.ts';
import { parseLiepinSnapshot } from '../src/content/adapters/liepin.ts';
import { parseMaimaiSnapshot } from '../src/content/adapters/maimai.ts';
import { parseLinkedinSnapshot } from '../src/content/adapters/linkedin.ts';
import { parseScholarSnapshot } from '../src/content/adapters/scholar.ts';
import { parseGenericSnapshot } from '../src/content/adapters/generic.ts';

test('shared parsers extract structured fields from Chinese and English text', () => {
  assert.equal(parseDegree('清华大学 计算机博士后'), '博士后');
  assert.equal(parseDegree('Ph.D. in Electrical Engineering'), '博士');
  assert.equal(parseDegree('Master of Science'), '硕士');
  assert.equal(parseAge('男 | 34岁 | 10年经验'), 34);
  assert.equal(parseWorkYears('8年工作经验 | 博士'), 8);
  assert.equal(parseOverseasYears('海外科研经历5年，主持多项重点项目'), 5);
  assert.equal(parseSalary('期望薪资：60-80K·15薪'), '60-80K·15薪');
  assert.equal(parsePhone('联系电话 138-1234-5678'), '13812345678');
  assert.equal(parseEmail('Contact: Dr.Chen@tsinghua.edu.cn'), 'dr.chen@tsinghua.edu.cn');
  assert.equal(parseWechat('微信号：chen_ai_2025'), 'chen_ai_2025');
  assert.equal(parseUniversity('毕业于上海交通大学电子信息学院'), '上海交通大学');
  assert.equal(hasFontObfuscation('正常文本\uE001\uE002\uE003'), true);
  assert.equal(hasFontObfuscation('正常简历文本 32岁'), false);
});

test('parseBossSnapshot parses BOSS直聘 candidate profile and detects font obfuscation', () => {
  const result = parseBossSnapshot({
    nameText: '陈先生 刚刚活跃',
    baseTags: ['35岁', '9年经验', '博士', '在职-考虑机会'],
    expectTexts: ['期望：大模型架构师 · 北京 · 70-90K'],
    workItems: ['华为2012实验室 · 首席算法专家 2021.03-至今'],
    eduItems: ['清华大学 · 计算机科学与技术 · 博士'],
    summaryText: '海外工作4年，深耕多模态大模型与芯片协同优化',
    selectionText: '',
    bodyText: '陈先生\uE012\uE015 35岁 9年经验 清华大学博士',
  });

  assert.equal(result.name, '陈先生');
  assert.equal(result.age, 35);
  assert.equal(result.work_years, 9);
  assert.equal(result.overseas_years, 4);
  assert.equal(result.degree, '博士');
  assert.equal(result.university, '清华大学');
  assert.equal(result.current_company, '华为2012实验室');
  assert.equal(result.current_title, '首席算法专家');
  assert.equal(result.expected_salary, '70-90K');
  assert.equal(result.location, '北京');
  assert.equal(result.fontObfuscationDetected, true);
});

test('parseLiepinSnapshot extracts Liepin resume fields cleanly', () => {
  const result = parseLiepinSnapshot({
    nameText: '林女士（ID: 9981）',
    basicTags: ['女', '31岁', '硕士', '6年经验', '上海'],
    salaryText: '年薪85万',
    workItems: ['商汤科技 | 高级研发经理 2022.01-至今'],
    eduItems: ['复旦大学 | 人工智能 | 硕士'],
    summaryText: '负责自动驾驶感知算法落地',
    selectionText: '',
    bodyText: '林女士 上海 复旦大学 硕士 年薪85万',
  });

  assert.equal(result.name, '林女士');
  assert.equal(result.age, 31);
  assert.equal(result.degree, '硕士');
  assert.equal(result.work_years, 6);
  assert.equal(result.university, '复旦大学');
  assert.equal(result.current_company, '商汤科技');
  assert.equal(result.current_title, '高级研发经理');
  assert.equal(result.expected_salary, '年薪85万');
  assert.equal(result.location, '上海');
});

test('parseMaimaiSnapshot extracts Maimai company, title, and university', () => {
  const result = parseMaimaiSnapshot({
    nameText: '周工',
    headlineText: '字节跳动 · 资深分布式系统专家',
    eduItems: ['浙江大学 · 硕士'],
    introText: '10年工作经验，微信号：zhou_dist_01',
    selectionText: '',
    bodyText: '杭州 字节跳动 浙江大学 硕士 10年工作经验',
  });

  assert.equal(result.name, '周工');
  assert.equal(result.current_company, '字节跳动');
  assert.equal(result.current_title, '资深分布式系统专家');
  assert.equal(result.university, '浙江大学');
  assert.equal(result.degree, '硕士');
  assert.equal(result.work_years, 10);
  assert.equal(result.wechat, 'zhou_dist_01');
});

test('parseLinkedinSnapshot parses English headline, degree, and overseas experience', () => {
  const result = parseLinkedinSnapshot({
    nameText: 'Wei Zhang',
    headlineText: 'Staff Research Scientist at Google DeepMind',
    locationText: 'San Francisco, California, United States',
    experienceItems: [
      'Staff Research Scientist · Google DeepMind · 4 yrs 6 mos',
      'Research Scientist · Meta AI · 3 yrs',
    ],
    educationItems: ['Stanford University · Ph.D. in Computer Science'],
    aboutText: 'Focusing on embodied AI and multimodal foundation models.',
    selectionText: '',
    bodyText: 'Wei Zhang Staff Research Scientist at Google DeepMind Stanford University',
  });

  assert.equal(result.name, 'Wei Zhang');
  assert.equal(result.current_title, 'Staff Research Scientist');
  assert.equal(result.current_company, 'Google DeepMind');
  assert.equal(result.university, 'Stanford University');
  assert.equal(result.degree, '博士');
  assert.equal(result.work_years, 7.5);
  assert.equal(result.overseas_years, 7.5);
  assert.equal(result.location, 'San Francisco, California, United States');
});

test('parseLinkedinSnapshot combines overseas PhD and domestic bachelor universities cleanly', () => {
  const result = parseLinkedinSnapshot({
    nameText: '沈明轩 (Mingxuan Shen)',
    headlineText: 'Staff AI Infra & Liquid Cooling Architect @ NVIDIA | 算力调度 · 液冷服务器',
    locationText: 'San Jose, California, United States（拟回国 · 北京/深圳/广州）',
    experienceItems: [
      'Staff AI Infra & Liquid Cooling Architect NVIDIA · Full-time Jul 2022 - Present · 4 yrs',
      'Research Scientist Google DeepMind Jun 2021 - Jun 2022 · 1 yr',
    ],
    educationItems: [
      'Stanford University Ph.D. in Computer Science 2018 - 2022',
      '清华大学 本科 · 计算机科学与技术 2014 - 2018',
    ],
    aboutText: '31岁，5年工作经验，海外科研经历4年，期望薪资：60-70万/年，微信：shen_ai_infra_demo',
    selectionText: '',
    bodyText: 'mingxuan.shen.demo@stanford-alumni.example',
  });

  assert.equal(result.name, '沈明轩');
  assert.equal(result.current_title, 'Staff AI Infra & Liquid Cooling Architect');
  assert.equal(result.current_company, 'NVIDIA');
  assert.equal(result.degree, '博士');
  assert.equal(result.university, 'Stanford University / 清华大学');
  assert.equal(result.work_years, 5);
  assert.equal(result.overseas_years, 4);
  assert.equal(result.age, 31);
  assert.equal(result.expected_salary, '60-70万/年');
  assert.equal(result.email, 'mingxuan.shen.demo@stanford-alumni.example');
  assert.equal(result.wechat, 'shen_ai_infra_demo');
});

test('parseScholarSnapshot parses Google Scholar / university faculty homepage', () => {
  const result = parseScholarSnapshot({
    url: 'https://scholar.google.com/citations?user=12345',
    pageTitle: 'Ming Li - Google Scholar',
    nameText: 'Ming Li',
    affiliationText: 'Associate Professor of Robotics, ETH Zurich',
    interestTags: ['Embodied AI', 'Robotics', 'Control Theory'],
    paperTitles: ['Scaling Dexterous Manipulation Policies'],
    metaDescription: '',
    selectionText: '',
    bodyText: 'Verified email at ethz.ch ming.li@ethz.ch 海外科研经历6年',
  });

  assert.equal(result.name, 'Ming Li');
  assert.equal(result.current_title, 'Associate Professor');
  assert.equal(result.degree, '博士');
  assert.equal(result.email, 'ming.li@ethz.ch');
  assert.equal(result.overseas_years, 6);
  assert.ok(result.summary?.includes('Embodied AI'));
});

test('parseGenericSnapshot prioritizes user selection text when available', () => {
  const result = parseGenericSnapshot({
    pageTitle: '中科院计算所师资队伍',
    h1Text: '王强',
    selectionText: '王强，博士生导师，毕业于北京大学，邮箱 wangqiang@ict.ac.cn，北京',
    bodyText: '其他导航菜单与无关人员列表...',
  });

  assert.equal(result.selectionUsed, true);
  assert.equal(result.name, '王强');
  assert.equal(result.degree, '博士');
  assert.equal(result.university, '北京大学');
  assert.equal(result.email, 'wangqiang@ict.ac.cn');
  assert.equal(result.location, '北京');
  assert.ok(result.raw_text?.includes('博士生导师'));
  assert.ok(!result.raw_text?.includes('其他导航菜单'));
});
