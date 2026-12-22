import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanCompanyName,
  cleanJobTitle,
  cleanPunctuation,
  cleanText,
  estimateOverseasYearsFromRanges,
  hasFontObfuscation,
  NON_PROFILE_HINT,
  parseAge,
  parseDegree,
  parseEmail,
  parseOverseasYears,
  parsePhone,
  parseSalary,
  parseUniversity,
  parseWechat,
  parseWorkYears,
  parseWorkExperienceItems,
  parseCompanyTitleBlock,
  extractFirstExperienceFromText,
  stripCandidateNameNoise,
} from '../src/shared/parsers.ts';
import { querySectionItemTexts } from '../src/content/types.ts';
import { parseBossSnapshot } from '../src/content/adapters/boss.ts';
import { parseLiepinSnapshot } from '../src/content/adapters/liepin.ts';
import { parseMaimaiSnapshot } from '../src/content/adapters/maimai.ts';
import { parseLinkedinSnapshot, linkedinAdapter } from '../src/content/adapters/linkedin.ts';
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

test('cleaning utilities strip zero-width chars, repeated punctuation, and job title noise', () => {
  assert.equal(cleanText('\uFEFF张\u200B先生\u00A0\u200D  \n\n\n  高级工程师'), '张先生\n\n高级工程师');
  assert.equal(cleanPunctuation('·· 华为技术有限公司 || 2012实验室 ··'), '华为技术有限公司 | 2012实验室');
  assert.equal(cleanJobTitle('首席算法专家 · Full-time（急聘）'), '首席算法专家');
  assert.equal(cleanJobTitle('Senior Staff Engineer · 全职 2021.03-至今'), 'Senior Staff Engineer');
  assert.equal(cleanCompanyName('现就职于 字节跳动 · 已认证 · D轮及以上'), '字节跳动');
});

test('hardened parsers prevent false positives and estimate overseas years from date ranges', () => {
  // Degree: avoid Scrum Master false positive, support Dr.-Ing. and M.Phil
  assert.equal(parseDegree('Certified Scrum Master | Agile Coach'), '');
  assert.equal(parseDegree('Dr.-Ing. in Robotics, TU Munich'), '博士');
  assert.equal(parseDegree('M.Phil. in Computer Vision'), '硕士');
  assert.equal(parseDegree('全日制本科 计算机科学'), '本科');

  // Age: ignore work experience start date, parse explicit birth context
  assert.equal(parseAge('工作经历：2004.07 - 2008.06 华为技术有限公司'), null);
  assert.equal(parseAge('男 | 1991.05 | 上海', 2026), 35);
  assert.equal(parseAge('出生年月：1990-08', 2026), 36);

  // Email & phone boundary guards
  assert.equal(parseEmail('img: avatar@2x.png contact: \u200BAlice.Wang@MIT.edu.'), 'alice.wang@mit.edu');
  assert.equal(parsePhone('简历编号 91381234567890 联系 +86 139 8765 4321'), '13987654321');
  assert.equal(parseUniversity('北京市海淀区学院路37号'), '');

  // Overseas years inferred from overseas university & big-tech intervals (merging overlaps, excluding domestic branches)
  const refDate = new Date(2026, 6, 1); // July 2026
  const overseasText = [
    'Stanford University · Ph.D. in Computer Science 2018.09 - 2022.06',
    'Google DeepMind, London · Research Intern 2021.06 - 2021.09',
    'Google DeepMind, London · Research Scientist 2022.07 - 2025.07',
    '微软亚洲研究院 北京 · 研究员 2017.07 - 2018.08',
  ].join('\n');
  const estimated = estimateOverseasYearsFromRanges(overseasText, refDate);
  // 2018.09 -> 2025.07 is 82 months (~6.8 yrs); domestic MSRA Beijing must NOT be counted
  assert.ok(estimated !== null && estimated >= 6.5 && estimated <= 7.0, `Expected ~6.8 yrs, got ${estimated}`);

  const domesticOnly = '微软亚洲研究院 北京 · 研究员 2019.01 - 2023.01\n清华大学 博士 2014 - 2019';
  assert.equal(parseOverseasYears(domesticOnly, refDate), null);
});

test('all six adapters reject non-resume homepages/search pages and return clear profileHint', () => {
  const bossHome = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/index',
    nameText: '推荐牛人',
    baseTags: [],
    expectTexts: [],
    workItems: [],
    eduItems: [],
    summaryText: '',
    selectionText: '',
    bodyText: 'BOSS直聘 推荐牛人 沟通 职位管理 全部职位',
  });
  assert.equal(bossHome.isProfileDetected, false);
  assert.equal(bossHome.name, '');
  assert.equal(bossHome.profileHint, NON_PROFILE_HINT);

  const liepinSearch = parseLiepinSnapshot({
    url: 'https://lpt.liepin.com/search/resume',
    nameText: '简历搜索',
    basicTags: [],
    salaryText: '',
    workItems: [],
    eduItems: [],
    summaryText: '',
    selectionText: '',
    bodyText: '猎聘通 人才搜索 简历管理 全部职位',
  });
  assert.equal(liepinSearch.isProfileDetected, false);
  assert.equal(liepinSearch.name, '');
  assert.equal(liepinSearch.profileHint, NON_PROFILE_HINT);

  const maimaiFeed = parseMaimaiSnapshot({
    url: 'https://maimai.cn/feed',
    nameText: '职言',
    headlineText: '',
    eduItems: [],
    introText: '',
    selectionText: '',
    bodyText: '脉脉 首页 职言 人脉 动态',
  });
  assert.equal(maimaiFeed.isProfileDetected, false);
  assert.equal(maimaiFeed.name, '');

  const linkedinFeed = parseLinkedinSnapshot({
    url: 'https://www.linkedin.com/feed/',
    nameText: 'Feed',
    headlineText: '',
    locationText: '',
    experienceItems: [],
    educationItems: [],
    aboutText: '',
    selectionText: '',
    bodyText: 'Home My Network Jobs Messaging Notifications',
  });
  assert.equal(linkedinFeed.isProfileDetected, false);
  assert.equal(linkedinFeed.name, '');

  const scholarSearch = parseScholarSnapshot({
    url: 'https://scholar.google.com/scholar?q=embodied+ai',
    pageTitle: 'Google Scholar',
    nameText: 'Google Scholar',
    affiliationText: '',
    interestTags: [],
    paperTitles: [],
    metaDescription: '',
    selectionText: '',
    bodyText: 'Articles Case law Profiles My library',
  });
  assert.equal(scholarSearch.isProfileDetected, false);
  assert.equal(scholarSearch.name, '');

  const genericNav = parseGenericSnapshot({
    url: 'https://example.com/',
    pageTitle: '首页 职位 公司 校园 海归',
    h1Text: '首页 职位 公司 校园 海归',
    selectionText: '',
    bodyText: '首页 职位 公司 校园 海归 登录 注册',
  });
  assert.equal(genericNav.isProfileDetected, false);
  assert.equal(genericNav.name, '');
  assert.equal(genericNav.profileHint, NON_PROFILE_HINT);
});

test('site adapters handle boundary cases cleanly across BOSS, Liepin, Maimai, LinkedIn, Scholar, and Generic', () => {
  // BOSS with zero-width chars, date-range work_years fallback, and overseas education interval
  const bossEdge = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/recommend',
    nameText: '\u200B赵博士（在职-月内到岗）',
    baseTags: ['33岁', '博士'],
    expectTexts: ['期望薪资：90-120W · 深圳'],
    workItems: ['腾讯混元 · 架构师（全职） 2021.07 - 2025.07'],
    eduItems: ['ETH Zurich · PhD 2017.09 - 2021.06'],
    summaryText: '邮箱：\u200Bzhao.ai@ethz.ch',
    selectionText: '',
    bodyText: '赵博士 33岁 博士 腾讯混元 架构师',
  });
  assert.equal(bossEdge.isProfileDetected, true);
  assert.equal(bossEdge.name, '赵博士');
  assert.equal(bossEdge.current_company, '腾讯混元');
  assert.equal(bossEdge.current_title, '架构师');
  assert.equal(bossEdge.work_years, 4);
  assert.ok(typeof bossEdge.overseas_years === 'number' && bossEdge.overseas_years >= 3.5);
  assert.equal(bossEdge.email, 'zhao.ai@ethz.ch');

  // Liepin body fallback without workItems
  const liepinEdge = parseLiepinSnapshot({
    nameText: '',
    basicTags: ['硕士', '杭州'],
    salaryText: '',
    workItems: [],
    eduItems: ['浙江大学 计算机硕士'],
    summaryText: '',
    selectionText: '',
    bodyText: '姓名：孙工\n目前公司：阿里云（已认证）\n目前职位：资深内核专家（急聘）\n工作年限：7年\n期望薪资：65-80K·16薪',
  });
  assert.equal(liepinEdge.isProfileDetected, true);
  assert.equal(liepinEdge.name, '孙工');
  assert.equal(liepinEdge.current_company, '阿里云');
  assert.equal(liepinEdge.current_title, '资深内核专家');
  assert.equal(liepinEdge.work_years, 7);
  assert.equal(liepinEdge.expected_salary, '65-80K·16薪');

  // Maimai noisy headline & body fallback
  const maimaiEdge = parseMaimaiSnapshot({
    nameText: '吴同学（已认证）',
    headlineText: '现就职于 华为技术有限公司 · 昇腾编译器专家 · 全职',
    eduItems: ['中国科学技术大学 博士'],
    introText: '联系手机 137-0011-2233',
    selectionText: '',
    bodyText: '吴同学 深圳 8年工作经验',
  });
  assert.equal(maimaiEdge.isProfileDetected, true);
  assert.equal(maimaiEdge.name, '吴同学');
  assert.equal(maimaiEdge.current_company, '华为技术有限公司');
  assert.equal(maimaiEdge.current_title, '昇腾编译器专家');
  assert.equal(maimaiEdge.phone, '13700112233');

  // LinkedIn comma headline + date-range experience
  const linkedinEdge = parseLinkedinSnapshot({
    url: 'https://www.linkedin.com/in/li-chen/',
    nameText: '\uFEFFLi Chen',
    headlineText: 'Principal Engineer, NVIDIA',
    locationText: 'Santa Clara, California, United States',
    experienceItems: ['Principal Engineer · NVIDIA · Full-time · 2020.01 - 2025.01'],
    educationItems: ['Carnegie Mellon University · Master of Science · 2018 - 2020'],
    aboutText: '',
    selectionText: '',
    bodyText: 'Li Chen Principal Engineer NVIDIA',
  });
  assert.equal(linkedinEdge.isProfileDetected, true);
  assert.equal(linkedinEdge.name, 'Li Chen');
  assert.equal(linkedinEdge.current_title, 'Principal Engineer');
  assert.equal(linkedinEdge.current_company, 'NVIDIA');
  assert.equal(linkedinEdge.degree, '硕士');
  assert.equal(linkedinEdge.work_years, 5);
  assert.ok(typeof linkedinEdge.overseas_years === 'number' && linkedinEdge.overseas_years >= 6.5);

  // Generic explicit labels fallback
  const genericEdge = parseGenericSnapshot({
    url: 'https://blog.example.org/resume',
    pageTitle: '个人简介',
    h1Text: '个人简介',
    selectionText: '',
    bodyText: '姓名：周明\n现公司：智谱AI\n当前职位：大模型预训练负责人\n毕业于清华大学博士，10年工作经验，邮箱 zhouming@example.org',
  });
  assert.equal(genericEdge.isProfileDetected, true);
  assert.equal(genericEdge.name, '周明');
  assert.equal(genericEdge.current_company, '智谱AI');
  assert.equal(genericEdge.current_title, '大模型预训练负责人');
  assert.equal(genericEdge.degree, '博士');
  assert.equal(genericEdge.university, '清华大学');
  assert.equal(genericEdge.email, 'zhouming@example.org');
});

test('shared company/title parser keeps hyphenated English names and parses flattened blocks', () => {
  assert.equal(stripCandidateNameNoise('Jean-Luc Picard'), 'Jean-Luc Picard');
  assert.equal(stripCandidateNameNoise("Mary-Jane O'Connor, PhD"), "Mary-Jane O'Connor");
  assert.equal(stripCandidateNameNoise('Wei Zhang - Staff Engineer at Google'), 'Wei Zhang');
  assert.equal(stripCandidateNameNoise('Wei Zhang | LinkedIn'), 'Wei Zhang');

  const linkedinBlock = parseCompanyTitleBlock(
    'Staff Software Engineer\nStaff Software Engineer\nGoogle · Full-time\nJan 2022 - Present · 3 yrs 5 mos',
    'title-first'
  );
  assert.equal(linkedinBlock.title, 'Staff Software Engineer');
  assert.equal(linkedinBlock.company, 'Google');

  const bossFlat = parseCompanyTitleBlock('华为技术有限公司 高级算法工程师 2020.01-2023.01', 'company-first');
  assert.equal(bossFlat.company, '华为技术有限公司');
  assert.equal(bossFlat.title, '高级算法工程师');

  const bossReverseFlat = parseCompanyTitleBlock('高级算法工程师 腾讯 2021.03-至今', 'company-first');
  assert.equal(bossReverseFlat.company, '腾讯');
  assert.equal(bossReverseFlat.title, '高级算法工程师');

  const bossNoSpace = parseCompanyTitleBlock('华为技术有限公司高级算法工程师', 'company-first');
  assert.equal(bossNoSpace.company, '华为技术有限公司');
  assert.equal(bossNoSpace.title, '高级算法工程师');
});

test('parseLinkedinSnapshot parses LinkedIn Recruiter (Talent Solutions) profile DOM text', () => {
  const result = parseLinkedinSnapshot({
    url: 'https://www.linkedin.com/talent/hire/1244749338/manage/all/profile/AEMAACRe8I4BUO40PdWTaBDIzzlu_YWEG5Wonk8?project=1244749338',
    pageTitle: '待联系-LQ | LinkedIn Talent Solutions',
    nameText: 'Li-Yang Chen',
    headlineText: 'Analog/Mixed-Signal IC Design Engineer',
    locationText: '· 洛杉矶地区',
    currentCompanyText: 'AMD',
    latestEducationText: '· University of California, Los Angeles',
    experienceItems: [
      'AMD 5 年 7 个月\n职位名称 Senior Member of Technical Staff, Silicon design engineer\n招聘日期 2023年7月 - 现在\n工作地点 美国 加利福尼亚 圣荷西\n职位名称 Member of Technical Staff, Silicon design engineer\n招聘日期 2021年6月 - 2023年7月\n工作地点 美国 加利福尼亚 圣荷西',
      '职位名称 Intern\n公司名称 Cadence Design Systems · 实习\n招聘日期 2019年6月 - 2019年9月\n工作地点 San Jose, CA',
    ],
    educationItems: [
      '学校名称 美国加州大学洛杉矶分校 学位名称 Doctor of Philosophy - PhD 专业名称 Electrical and Electronics Engineering 在读时间 2016年 - 2021年',
      '学校名称 台湾大学 学位名称 Master\'s degree 专业名称 Electonics Engineering 在读时间 2012年 - 2015年',
      '学校名称 清华大学 学位名称 Bachelor\'s degree 专业名称 Physics 在读时间 2008年 - 2012年',
    ],
    aboutText: '',
    selectionText: '',
    bodyText:
      '来自: 待联系-LQ 分页 退出档案视图 Li-Yang Chen 3 度人脉 Analog/Mixed-Signal IC Design Engineer\n最近动态\n我司正在为该职位招聘，有意向请联系 手机 18003173527 邮箱 liqi.rc@ciic.com.cn 微信 recruiter_liqi 期望薪资 80k',
  });

  assert.equal(result.isProfileDetected, true);
  assert.equal(result.name, 'Li-Yang Chen');
  assert.equal(result.current_title, 'Analog/Mixed-Signal IC Design Engineer');
  assert.equal(result.current_company, 'AMD');
  assert.equal(result.location, '洛杉矶地区');
  assert.equal(result.university, '美国加州大学洛杉矶分校 / 台湾大学');
  assert.equal(result.degree, '博士');
  assert.ok(typeof result.work_years === 'number' && result.work_years >= 5);
  assert.ok(typeof result.overseas_years === 'number' && result.overseas_years >= 10);
  assert.equal(result.phone, '');
  assert.equal(result.email, '');
  assert.equal(result.wechat, '');

  const work = result.work_experience || [];
  assert.equal(work.length, 3);
  assert.equal(work[0].company, 'AMD');
  assert.equal(work[0].title, 'Senior Member of Technical Staff, Silicon design engineer');
  assert.equal(work[0].start_date, '2023-07');
  assert.equal(work[0].end_date, '至今');
  assert.equal(work[1].start_date, '2021-06');
  assert.equal(work[1].end_date, '2023-07');
  assert.equal(work[2].company, 'Cadence Design Systems');
  assert.equal(work[2].title, 'Intern');
});

test('Recruiter labeled experience strips section labels from title and keeps job summary', () => {
  const raw = [
    'AMD 5 年 7 个月',
    '职位名称 Senior Member of Technical Staff, Silicon design engineer',
    '职位招聘状况 全职',
    '招聘日期 2023年7月 - 现在 3 年 6 个月',
    '工作地点 美国 加利福尼亚 圣荷西',
    '职位简介 224-Gb/s Tx - micro-architecture, DAC-based Driver',
    '职位名称 Member of Technical Staff, Silicon design engineer',
    '职位招聘状况 全职',
    '招聘日期 2021年6月 - 2023年7月 2 年 2 个月',
    '工作地点 美国 加利福尼亚 圣荷西',
    '职位简介 224-Gb/s Tx in 7nm CMOS',
  ].join(' ');

  const work = parseWorkExperienceItems([raw], { order: 'title-first' });
  assert.equal(work.length, 2);
  assert.equal(work[0].company, 'AMD');
  assert.equal(work[0].title, 'Senior Member of Technical Staff, Silicon design engineer');
  assert.equal(work[0].start_date, '2023-07');
  assert.equal(work[0].end_date, '至今');
  assert.ok(work[0].description?.includes('工作地点：美国 加利福尼亚 圣荷西'));
  assert.ok(work[0].description?.includes('224-Gb/s Tx - micro-architecture'));
  assert.ok(!/职位名称|职位招聘状况|招聘状况/.test(work[0].title));
  assert.equal(work[1].title, 'Member of Technical Staff, Silicon design engineer');
  assert.equal(work[1].start_date, '2021-06');
  assert.equal(work[1].end_date, '2023-07');
  assert.ok(work[1].description?.includes('224-Gb/s Tx in 7nm CMOS'));
});

test('LinkedIn Recruiter page title never becomes candidate name', () => {
  const result = parseLinkedinSnapshot({
    url: 'https://www.linkedin.com/talent/hire/1244749338/manage/all/profile/AEMAACRe8I4BUO40PdWTaBDIzzlu_YWEG5Wonk8?project=1244749338',
    pageTitle: '待联系-LQ | LinkedIn Talent Solutions',
    nameText: '',
    headlineText: 'Analog/Mixed-Signal IC Design Engineer',
    locationText: '洛杉矶地区',
    currentCompanyText: 'AMD',
    experienceItems: [],
    educationItems: [],
    aboutText: '',
    selectionText: '',
    bodyText: '来自: 待联系-LQ 分页 退出档案视图\nLi-Yang Chen\n3 度人脉\nAnalog/Mixed-Signal IC Design Engineer',
  });

  assert.equal(result.isProfileDetected, true);
  assert.equal(result.name, 'Li-Yang Chen');
  assert.notEqual(result.name, '待联系-LQ');
});

test('linkedinAdapter extracts LinkedIn Recruiter (Talent Solutions) DOM selectors', () => {
  const mkEl = (text: string): any => ({
    innerText: text,
    textContent: text,
    contains(target: any) {
      return target === this;
    },
    querySelector: () => null,
    querySelectorAll: () => [],
    parentElement: null,
  });
  const selectorMap: Record<string, any[]> = {
    '[data-test-profile-background-card] [data-test-group-position-list-container]': [
      mkEl('AMD 5 年 7 个月 职位名称 Senior Member of Technical Staff, Silicon design engineer 2023年7月 - 现在'),
    ],
    '[data-test-profile-background-card] [data-test-position-list-container]': [
      mkEl('职位名称 Intern 公司名称 Cadence Design Systems 2019年6月 - 2019年9月'),
    ],
    '[data-test-education-card] [data-test-education-item]': [
      mkEl('学校名称 美国加州大学洛杉矶分校 学位名称 Doctor of Philosophy - PhD 2016年 - 2021年'),
      mkEl('学校名称 清华大学 学位名称 Bachelor\'s degree 2008年 - 2012年'),
    ],
    '[data-test-profile-topcard-wrapper] [data-test-row-lockup-full-name]': [mkEl('Li-Yang Chen')],
    '[data-test-profile-topcard-wrapper] [data-test-row-lockup-headline]': [
      mkEl('Analog/Mixed-Signal IC Design Engineer'),
    ],
    '[data-test-profile-topcard-wrapper] [data-test-row-lockup-location]': [mkEl('· 洛杉矶地区')],
    '[data-test-profile-topcard-wrapper] [data-test-topcard-condensed-lockup-current-employer]': [mkEl('AMD')],
    '[data-test-profile-topcard-wrapper] [data-test-latest-education]': [
      mkEl('· University of California, Los Angeles'),
    ],
  };
  const fakeDoc: any = {
    querySelector(sel: string) {
      return selectorMap[sel]?.[0] ?? null;
    },
    querySelectorAll(sel: string) {
      return selectorMap[sel] ?? [];
    },
  };

  const extracted = linkedinAdapter.extract({
    doc: fakeDoc,
    url: 'https://www.linkedin.com/talent/hire/1244749338/manage/all/profile/AEMAACRe8I4BUO40PdWTaBDIzzlu_YWEG5Wonk8?project=1244749338',
    title: '待联系-LQ | LinkedIn Talent Solutions',
    selectionText: '',
    bodyText: '来自: 待联系-LQ 分页 Li-Yang Chen 3 度人脉 Analog/Mixed-Signal IC Design Engineer',
    site: {
      siteId: 'linkedin',
      channel: 'linkedin',
      label: '领英 LinkedIn',
      shortLabel: '领英',
      source: '领英',
      badgeTone: 'sky',
    },
  });

  assert.equal(extracted.isProfileDetected, true);
  assert.equal(extracted.name, 'Li-Yang Chen');
  assert.equal(extracted.current_title, 'Analog/Mixed-Signal IC Design Engineer');
  assert.equal(extracted.current_company, 'AMD');
  assert.equal(extracted.location, '洛杉矶地区');
  assert.equal(extracted.university, '美国加州大学洛杉矶分校 / 清华大学');
  assert.equal(extracted.degree, '博士');
});

test('LinkedIn full-English candidate falls back to page title and body sections', () => {
  const bodyLines = [
    'Skip to main content',
    'LinkedIn',
    'Wei Zhang',
    'He/Him',
    'San Francisco Bay Area',
    'About',
    'Building large-scale recommendation systems.',
    'Experience',
    'Staff Software Engineer',
    'Google · Full-time',
    'Jan 2022 - Present · 3 yrs 5 mos',
    'Mountain View, California, United States',
    'Research Scientist',
    'Meta AI · Full-time',
    'Jun 2019 - Dec 2021 · 2 yrs 7 mos',
    'Education',
    'Stanford University',
    'Master of Science in Computer Science',
    '2018 - 2020',
  ];
  const result = parseLinkedinSnapshot({
    url: 'https://www.linkedin.com/in/wei-zhang/',
    pageTitle: 'Wei Zhang - Staff Software Engineer at Google | LinkedIn',
    nameText: '',
    headlineText: '',
    locationText: '',
    experienceItems: [],
    educationItems: [],
    aboutText: '',
    selectionText: '',
    bodyText: bodyLines.join('\n'),
  });

  assert.equal(result.isProfileDetected, true);
  assert.equal(result.name, 'Wei Zhang');
  assert.equal(result.current_title, 'Staff Software Engineer');
  assert.equal(result.current_company, 'Google');
  assert.equal(result.university, 'Stanford University');
  assert.equal(result.degree, '硕士');
  assert.ok(result.location?.includes('San Francisco'));
  assert.ok(result.summary?.includes('recommendation systems'));
  assert.equal(result.work_experience?.length, 2);
  assert.equal(result.work_experience?.[0].company, 'Google');
  assert.equal(result.work_experience?.[0].title, 'Staff Software Engineer');
  assert.equal(result.work_experience?.[0].start_date, '2022-01');
  assert.equal(result.work_experience?.[0].end_date, '至今');
  assert.equal(result.work_experience?.[1].company, 'Meta AI');
  assert.equal(result.work_experience?.[1].start_date, '2019-06');
  assert.equal(result.work_experience?.[1].end_date, '2021-12');
});

test('LinkedIn parses modern title-first experience blocks and hyphenated English names', () => {
  const result = parseLinkedinSnapshot({
    url: 'https://www.linkedin.com/in/jean-luc-picard/',
    pageTitle: 'Jean-Luc Picard | LinkedIn',
    nameText: 'Jean-Luc Picard',
    headlineText: '',
    locationText: 'London, England, United Kingdom',
    experienceItems: [
      [
        'Staff AI Infra Architect',
        'Staff AI Infra Architect',
        'NVIDIA · Full-time',
        'NVIDIA · Full-time',
        'Jul 2022 - Present · 3 yrs',
        'Lead AI infra architecture.',
      ].join('\n'),
    ],
    educationItems: [
      'Stanford University\nPh.D. in Computer Science\n2014 - 2018',
    ],
    aboutText: '',
    selectionText: '',
    bodyText: 'Jean-Luc Picard London',
  });

  assert.equal(result.name, 'Jean-Luc Picard');
  assert.equal(result.current_title, 'Staff AI Infra Architect');
  assert.equal(result.current_company, 'NVIDIA');
  assert.equal(result.university, 'Stanford University');
  assert.equal(result.degree, '博士');
  assert.ok(typeof result.overseas_years === 'number' && result.overseas_years >= 3);
  assert.equal(result.work_experience?.length, 1);
  assert.equal(result.work_experience?.[0].company, 'NVIDIA');
  assert.equal(result.work_experience?.[0].title, 'Staff AI Infra Architect');
  assert.equal(result.work_experience?.[0].start_date, '2022-07');
  assert.equal(result.work_experience?.[0].end_date, '至今');
  assert.ok(result.work_experience?.[0].description?.includes('Lead AI infra architecture.'));
});

test('Liepin fills name, current company, and title from page title, multiline items, and body fallback', () => {
  const fromItem = parseLiepinSnapshot({
    url: 'https://lpt.liepin.com/resume/detail/123',
    pageTitle: '林女士的简历_猎聘',
    nameText: '',
    basicTags: ['31岁', '硕士', '6年经验', '上海'],
    salaryText: '年薪85万',
    workItems: ['高级研发经理\n商汤科技\n2022.01 - 至今'],
    eduItems: ['复旦大学\n人工智能\n硕士'],
    summaryText: '',
    selectionText: '',
    bodyText: '林女士 上海 复旦大学 硕士 年薪85万',
  });

  assert.equal(fromItem.isProfileDetected, true);
  assert.equal(fromItem.name, '林女士');
  assert.equal(fromItem.current_company, '商汤科技');
  assert.equal(fromItem.current_title, '高级研发经理');
  assert.equal(fromItem.work_experience?.length, 1);
  assert.equal(fromItem.work_experience?.[0].company, '商汤科技');
  assert.equal(fromItem.work_experience?.[0].title, '高级研发经理');
  assert.equal(fromItem.work_experience?.[0].start_date, '2022-01');
  assert.equal(fromItem.work_experience?.[0].end_date, '至今');

  const fromBody = parseLiepinSnapshot({
    url: 'https://lpt.liepin.com/resume/detail/456',
    pageTitle: '猎聘',
    nameText: '简历详情',
    basicTags: ['32岁', '硕士', '8年经验', '上海'],
    salaryText: '',
    workItems: [],
    eduItems: ['复旦大学 硕士'],
    summaryText: '',
    selectionText: '',
    bodyText: [
      '王女士 32岁 硕士 8年经验 上海',
      '工作经历',
      '字节跳动',
      '高级算法工程师',
      '2021.03 - 至今',
      '项目经历',
      '推荐系统排序优化',
    ].join('\n'),
  });

  assert.equal(fromBody.isProfileDetected, true);
  assert.equal(fromBody.name, '王女士');
  assert.equal(fromBody.current_company, '字节跳动');
  assert.equal(fromBody.current_title, '高级算法工程师');
  assert.equal(fromBody.work_experience?.length, 1);
  assert.equal(fromBody.work_experience?.[0].company, '字节跳动');
  assert.equal(fromBody.work_experience?.[0].title, '高级算法工程师');
  assert.equal(fromBody.work_experience?.[0].start_date, '2021-03');
  assert.equal(fromBody.work_experience?.[0].end_date, '至今');
});

test('BOSS fills current company and title from flattened items, section fallback, and labels', () => {
  const fromFlatItem = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/recommend',
    pageTitle: '陈先生的简历_牛人_BOSS直聘',
    nameText: '',
    baseTags: ['35岁', '9年经验', '博士'],
    expectTexts: [],
    workItems: ['腾讯 高级算法工程师 2021.03-至今'],
    eduItems: ['清华大学 博士'],
    summaryText: '',
    selectionText: '',
    bodyText: '陈先生 35岁 9年经验 博士 腾讯 高级算法工程师',
  });

  assert.equal(fromFlatItem.isProfileDetected, true);
  assert.equal(fromFlatItem.name, '陈先生');
  assert.equal(fromFlatItem.current_company, '腾讯');
  assert.equal(fromFlatItem.current_title, '高级算法工程师');
  assert.equal(fromFlatItem.work_experience?.length, 1);
  assert.equal(fromFlatItem.work_experience?.[0].company, '腾讯');
  assert.equal(fromFlatItem.work_experience?.[0].title, '高级算法工程师');
  assert.equal(fromFlatItem.work_experience?.[0].start_date, '2021-03');
  assert.equal(fromFlatItem.work_experience?.[0].end_date, '至今');

  const fromSection = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/recommend',
    pageTitle: 'BOSS直聘',
    nameText: '',
    baseTags: ['35岁', '9年经验', '博士'],
    expectTexts: [],
    workItems: [],
    eduItems: [],
    summaryText: '',
    selectionText: '',
    bodyText: [
      '推荐牛人',
      '陈先生 刚刚活跃',
      '35岁 9年经验 博士',
      '工作经历',
      '华为技术有限公司',
      '首席算法专家',
      '2021.03 - 至今',
      '教育经历',
      '清华大学 博士',
    ].join('\n'),
  });

  assert.equal(fromSection.isProfileDetected, true);
  assert.equal(fromSection.name, '陈先生');
  assert.equal(fromSection.current_company, '华为技术有限公司');
  assert.equal(fromSection.current_title, '首席算法专家');
  assert.equal(fromSection.work_experience?.length, 1);
  assert.equal(fromSection.work_experience?.[0].company, '华为技术有限公司');
  assert.equal(fromSection.work_experience?.[0].title, '首席算法专家');
  assert.equal(fromSection.work_experience?.[0].start_date, '2021-03');
  assert.equal(fromSection.work_experience?.[0].end_date, '至今');

  const fromLabels = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/recommend',
    pageTitle: '陈先生-简历-BOSS直聘',
    nameText: '',
    baseTags: ['35岁', '博士'],
    expectTexts: [],
    workItems: [],
    eduItems: [],
    summaryText: '',
    selectionText: '',
    bodyText: '姓名：陈先生\n当前公司：字节跳动\n当前职位：资深架构师\n期望职位：算法专家',
  });

  assert.equal(fromLabels.isProfileDetected, true);
  assert.equal(fromLabels.name, '陈先生');
  assert.equal(fromLabels.current_company, '字节跳动');
  assert.equal(fromLabels.current_title, '资深架构师');
});

test('BOSS, Maimai, Scholar, and Generic adapters parse multi-role work sections from body text', () => {
  const bossBody = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/recommend',
    pageTitle: 'BOSS直聘',
    nameText: '',
    baseTags: ['35岁', '9年经验', '博士'],
    expectTexts: [],
    workItems: [],
    eduItems: [],
    summaryText: '',
    selectionText: '',
    bodyText: [
      '推荐牛人',
      '陈先生 刚刚活跃',
      '35岁 9年经验 博士',
      '工作经历',
      '华为技术有限公司',
      '首席算法专家',
      '2021.03 - 至今',
      '负责大模型架构设计与算法研发',
      '腾讯科技',
      '高级工程师',
      '2018.06 - 2021.12',
      '参与推荐系统优化',
      '教育经历',
      '清华大学 博士',
    ].join('\n'),
  });
  assert.equal(bossBody.current_company, '华为技术有限公司');
  assert.equal(bossBody.current_title, '首席算法专家');
  assert.equal(bossBody.work_experience?.length, 2);
  assert.equal(bossBody.work_experience?.[0].description, '负责大模型架构设计与算法研发');
  assert.equal(bossBody.work_experience?.[1].company, '腾讯科技');
  assert.equal(bossBody.work_experience?.[1].title, '高级工程师');
  assert.equal(bossBody.work_experience?.[1].start_date, '2018-06');
  assert.equal(bossBody.work_experience?.[1].end_date, '2021-12');

  // BOSS Zhipin date-first timeline layout & heading with count suffix
  const bossDateFirst = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/recommend',
    pageTitle: '刘先生 - BOSS直聘',
    nameText: '刘先生',
    baseTags: ['33岁', '6年经验', '博士'],
    expectTexts: ['深圳 · 60-90K'],
    workItems: [],
    eduItems: ['清华大学 博士'],
    summaryText: '',
    selectionText: '',
    bodyText: [
      '刘先生 刚刚活跃',
      '工作经历（共2段）',
      '2022.03-至今',
      '华为技术有限公司',
      '高级算法专家',
      '工作内容：负责大模型推理加速与算子优化',
      '2019.07-2022.02',
      '字节跳动 · 算法工程师',
      '工作内容：负责推荐排序模型研发',
      '教育经历',
      '2014-2019 清华大学 计算机 博士',
    ].join('\n'),
  });
  assert.equal(bossDateFirst.work_experience?.length, 2);
  assert.equal(bossDateFirst.work_experience?.[0].company, '华为技术有限公司');
  assert.equal(bossDateFirst.work_experience?.[0].title, '高级算法专家');
  assert.equal(bossDateFirst.work_experience?.[0].start_date, '2022-03');
  assert.equal(bossDateFirst.work_experience?.[0].end_date, '至今');
  assert.equal(bossDateFirst.work_experience?.[1].company, '字节跳动');
  assert.equal(bossDateFirst.work_experience?.[1].title, '算法工程师');
  assert.equal(bossDateFirst.work_experience?.[1].start_date, '2019-07');
  assert.equal(bossDateFirst.work_experience?.[1].end_date, '2022-02');

  // BOSS Zhipin workItems where date is on line 1
  const bossItemDateFirst = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/boss/chat',
    pageTitle: '孙女士 - BOSS直聘',
    nameText: '孙女士',
    baseTags: ['31岁', '5年经验', '硕士'],
    expectTexts: [],
    workItems: [
      '2021.05 - 至今\n宁德时代新能源科技股份有限公司\n电芯研发工程师\n主导固态电池正极材料开发',
    ],
    eduItems: ['浙江大学 硕士'],
    summaryText: '',
    selectionText: '',
    bodyText: '孙女士 宁德时代 浙江大学 硕士',
  });
  assert.equal(bossItemDateFirst.work_experience?.length, 1);
  assert.equal(bossItemDateFirst.work_experience?.[0].company, '宁德时代新能源科技股份有限公司');
  assert.equal(bossItemDateFirst.work_experience?.[0].title, '电芯研发工程师');
  assert.equal(bossItemDateFirst.work_experience?.[0].start_date, '2021-05');
  assert.equal(bossItemDateFirst.work_experience?.[0].end_date, '至今');

  // BOSS Zhipin title-only workItems enriched by full body work descriptions
  const bossEnriched = parseBossSnapshot({
    url: 'https://www.zhipin.com/web/chat/recommend',
    pageTitle: '周先生 - BOSS直聘',
    nameText: '周先生',
    baseTags: ['34岁', '7年经验', '博士'],
    expectTexts: ['上海 · 60-80K'],
    workItems: [
      '华为技术有限公司 · 首席架构师 2022.01-至今',
      '腾讯科技 · 高级工程师 2019.06-2021.12',
    ],
    eduItems: ['复旦大学 博士'],
    summaryText: '',
    selectionText: '',
    bodyText: [
      '周先生 刚刚活跃',
      '工作经历',
      '2022.01-至今',
      '华为技术有限公司 · 首席架构师',
      '工作内容：负责分布式推理引擎架构设计与性能优化，吞吐提升3倍',
      '2019.06-2021.12',
      '腾讯科技 · 高级工程师',
      '工作内容：负责推荐系统召回与排序服务开发',
      '教育经历',
      '复旦大学 博士',
    ].join('\n'),
  });
  assert.equal(bossEnriched.work_experience?.length, 2);
  assert.ok((bossEnriched.work_experience?.[0].description || '').includes('分布式推理引擎'));
  assert.ok((bossEnriched.work_experience?.[1].description || '').includes('推荐系统召回'));

  const maimaiFromItems = parseMaimaiSnapshot({
    url: 'https://maimai.cn/web/maimai_provider_new/profile_detail?',
    pageTitle: '周工 - 脉脉',
    nameText: '周工',
    headlineText: '字节跳动 · 资深分布式系统专家',
    workItems: [
      '字节跳动\n资深分布式系统专家\n2022.03 - 至今\n负责调度系统',
      '腾讯科技\n后端工程师\n2019.07 - 2022.02',
    ],
    eduItems: ['浙江大学 · 硕士'],
    introText: '',
    selectionText: '',
    bodyText: '杭州 字节跳动 浙江大学 硕士',
  });
  assert.equal(maimaiFromItems.work_experience?.length, 2);
  assert.equal(maimaiFromItems.work_experience?.[0].company, '字节跳动');
  assert.equal(maimaiFromItems.work_experience?.[0].start_date, '2022-03');
  assert.equal(maimaiFromItems.work_experience?.[1].company, '腾讯科技');
  assert.equal(maimaiFromItems.work_experience?.[1].end_date, '2022-02');

  const maimaiFromBody = parseMaimaiSnapshot({
    url: 'https://maimai.cn/web/maimai_provider_new/profile_detail?',
    pageTitle: '吴同学 - 脉脉',
    nameText: '',
    headlineText: '',
    workItems: [],
    eduItems: ['中国科学技术大学 博士'],
    introText: '',
    selectionText: '',
    bodyText: [
      '吴同学',
      '工作经历',
      '华为技术有限公司',
      '昇腾编译器专家',
      '2021.03 - 至今',
      '负责编译器优化',
      '中科院计算所',
      '助理研究员',
      '2018.07 - 2021.02',
    ].join('\n'),
  });
  assert.equal(maimaiFromBody.name, '吴同学');
  assert.equal(maimaiFromBody.current_company, '华为技术有限公司');
  assert.equal(maimaiFromBody.current_title, '昇腾编译器专家');
  assert.equal(maimaiFromBody.work_experience?.length, 2);
  assert.equal(maimaiFromBody.work_experience?.[1].company, '中科院计算所');

  const scholarFromBody = parseScholarSnapshot({
    url: 'https://www.tsinghua.edu.cn/faculty/li.html',
    pageTitle: '李明 - 清华大学',
    nameText: '李明',
    affiliationText: '清华大学 计算机系 教授',
    interestTags: [],
    paperTitles: [],
    metaDescription: '',
    selectionText: '',
    bodyText: [
      '工作经历',
      '清华大学',
      '教授',
      '2020.08 - 至今',
      '斯坦福大学',
      '博士后',
      '2018.09 - 2020.07',
    ].join('\n'),
  });
  assert.equal(scholarFromBody.work_experience?.length, 2);
  assert.equal(scholarFromBody.work_experience?.[0].company, '清华大学');
  assert.equal(scholarFromBody.work_experience?.[0].title, '教授');
  assert.equal(scholarFromBody.work_experience?.[1].company, '斯坦福大学');
  assert.equal(scholarFromBody.work_experience?.[1].end_date, '2020-07');

  const genericFromBody = parseGenericSnapshot({
    url: 'https://blog.example.org/resume',
    pageTitle: '个人简介',
    h1Text: '周明',
    selectionText: '',
    bodyText: [
      '姓名：周明',
      '工作经历',
      '智谱AI',
      '大模型预训练负责人',
      '2022.04 - 至今',
      '负责预训练框架',
      '教育经历',
      '清华大学 博士，10年工作经验',
    ].join('\n'),
  });
  assert.equal(genericFromBody.name, '周明');
  assert.equal(genericFromBody.current_company, '智谱AI');
  assert.equal(genericFromBody.current_title, '大模型预训练负责人');
  assert.equal(genericFromBody.work_experience?.length, 1);
  assert.equal(genericFromBody.work_experience?.[0].company, '智谱AI');
  assert.equal(genericFromBody.work_experience?.[0].title, '大模型预训练负责人');
  assert.equal(genericFromBody.work_experience?.[0].start_date, '2022-04');
  assert.equal(genericFromBody.work_experience?.[0].end_date, '至今');
});

test('company/title parser ignores descriptions, industry lines, locations, and keeps research orgs intact', () => {
  const withDesc = parseCompanyTitleBlock(
    '华为技术有限公司 高级算法工程师\n2021.03-至今\n负责大模型架构设计与算法研发',
    'company-first'
  );
  assert.equal(withDesc.company, '华为技术有限公司');
  assert.equal(withDesc.title, '高级算法工程师');

  const withIndustry = parseCompanyTitleBlock(
    '华为技术有限公司\n计算机软件 · 10000人以上\n高级算法工程师',
    'company-first'
  );
  assert.equal(withIndustry.company, '华为技术有限公司');
  assert.equal(withIndustry.title, '高级算法工程师');

  const linkedinGrouped = parseCompanyTitleBlock(
    'Google\nFull-time · 5 yrs 2 mos\nMountain View, California, United States\nStaff Software Engineer',
    'title-first'
  );
  assert.equal(linkedinGrouped.company, 'Google');
  assert.equal(linkedinGrouped.title, 'Staff Software Engineer');

  const msResearch = parseCompanyTitleBlock('Microsoft Research', 'title-first');
  assert.equal(msResearch.company, 'Microsoft Research');
  assert.equal(msResearch.title, '');

  const cas = parseCompanyTitleBlock('中科院自动化研究所', 'title-first');
  assert.equal(cas.company, '中科院自动化研究所');
  assert.equal(cas.title, '');

  const fromBodyDesc = extractFirstExperienceFromText(
    '工作经历\n华为技术有限公司 高级算法工程师\n负责核心架构与算法研发',
    'company-first'
  );
  assert.equal(fromBodyDesc.company, '华为技术有限公司');
  assert.equal(fromBodyDesc.title, '高级算法工程师');

  // Job titles and org names should not be accepted as candidate names
  assert.equal(stripCandidateNameNoise('高级算法工程师'), '');
  assert.equal(stripCandidateNameNoise('华为技术有限公司'), '');
  assert.equal(stripCandidateNameNoise('陈博士'), '陈博士');

  // LinkedIn body fallback should accept lowercase nobiliary particles
  const particleName = parseLinkedinSnapshot({
    url: 'https://www.linkedin.com/in/guido-van-rossum/',
    nameText: '',
    headlineText: '',
    locationText: '',
    experienceItems: [],
    educationItems: [],
    aboutText: '',
    selectionText: '',
    bodyText:
      'Skip to main content\nGuido van Rossum\nDistinguished Engineer at Microsoft\nExperience\nDistinguished Engineer\nMicrosoft',
  });
  assert.equal(particleName.name, 'Guido van Rossum');
});

test('querySectionItemTexts does not run fallback selectors once section anchor yields items', () => {
  const mkEl = (tag: string, text: string, children: any[] = []): any => {
    const node: any = {
      tagName: tag.toUpperCase(),
      innerText: text,
      textContent: text,
      parentElement: null,
      contains(target: any) {
        if (target === node) return true;
        return children.some((c) => c.contains(target));
      },
      querySelectorAll(sel: string) {
        if (sel.includes('li')) {
          return children.filter((c) => c.tagName === 'LI');
        }
        return [];
      },
      closest() {
        return null;
      },
    };
    for (const c of children) c.parentElement = node;
    return node;
  };

  const expLi = mkEl('li', 'Staff Engineer\nGoogle');
  const expSection = mkEl('section', 'Experience', [expLi]);
  const unrelatedActivityLi = mkEl('li', 'Posted an update about AI Summit 2026');

  const fakeDoc: any = {
    querySelector(sel: string) {
      if (sel === '#experience') return expSection;
      return null;
    },
    querySelectorAll(sel: string) {
      if (sel === 'li.fallback') return [unrelatedActivityLi];
      return [];
    },
  };

  const items = querySectionItemTexts(fakeDoc, ['#experience'], ['li.fallback'], 6);
  assert.deepEqual(items, ['Staff Engineer\nGoogle']);
});
