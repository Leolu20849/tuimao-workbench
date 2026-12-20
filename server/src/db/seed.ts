import { db, initDatabase } from './database.js';
import { extractHardRulesFromText } from '../services/parser.js';
import { inferSchoolTags } from '../services/universities.js';

initDatabase();

const existingDemands = db.prepare('SELECT COUNT(*) as c FROM demands').get() as { c: number };
if (existingDemands.c === 0) {
  const sampleDemands = [
    {
      category: 'non_special',
      start_time: '2026年7月',
      group_name: '华能智算集团（示例）',
      company_name: '电算工程研究院',
      priority: '重点关注',
      directions: '液冷服务器、嵌入式软件架构、算力装备架构、电力能源、电算协同、电力电子变流器',
      requirements: '拔尖/领军/社招，社招需40岁以下，满足211学历',
      location: '广州',
      contact_person: '张顾问',
      notes: '示例需求：支持挂靠 Word/PDF 需求明细表由 AI 自动提炼要点',
      talent_cc: 0,
      talent_bsh: 0,
      talent_phd: 0,
    },
    {
      category: 'non_special',
      start_time: '2026年8月',
      group_name: '海工科技集团（示例）',
      company_name: '数字技术中心',
      priority: '重点关注',
      directions: '计算机科学、人工智能、大数据平台架构',
      requirements: '高层次技术专家，具备大型分布式系统实战经验',
      location: '北京、天津',
      contact_person: '李顾问',
      notes: '信息保密，不得发布至公开平台（演示保密红线自动标红与触达话术自动脱敏）',
      talent_cc: 0,
      talent_bsh: 0,
      talent_phd: 0,
    },
    {
      category: 'non_special',
      start_time: '2026年8月',
      group_name: '国家算力数据中心（示例）',
      company_name: '算力运营事业部',
      priority: '重点关注',
      directions: '算力调度、算电协同、Token运营岗位，面向头部云厂商、模型厂商、AI Infra厂商定向挖掘专家',
      requirements: '需使用客户指定简历模板，评述部分不可AI（只写候选人自评内容）',
      location: '北京/雄安',
      contact_person: '陈顾问',
      notes: '演示「评述不可AI」红线保护：生成推荐报告时自动留白并预警',
      talent_cc: 0,
      talent_bsh: 0,
      talent_phd: 0,
    },
    {
      category: 'special',
      start_time: '26年6月',
      group_name: '核能数科集团（示例）',
      company_name: '工业智能研究院',
      priority: '重点关注',
      directions: '人工智能、控制系统、工业大模型、网络安全、自动化仪控',
      requirements: '北京：应届生需入驻博士后工作站；深圳、上海：要求候选人具备3年以上工作经验。',
      location: '北京、上海、深圳',
      contact_person: '杨顾问',
      notes: '薪酬范围：年薪40万起，主流60-70万，随时可入职',
      talent_cc: 1,
      talent_bsh: 1,
      talent_phd: 1,
    },
    {
      category: 'special',
      start_time: '26年7月',
      group_name: '海洋装备集团（示例）',
      company_name: '先进技术研究院',
      priority: '重点关注',
      directions: '结构力学、流体力学、人工智能与具身机器人方向',
      requirements: '博士QS前100，本硕985/211，能尽快入职',
      location: '深圳、珠海',
      contact_person: '刘顾问',
      notes: '常态化专项引才需求',
      talent_cc: 1,
      talent_bsh: 1,
      talent_phd: 1,
    },
  ];

  const insertDemand = db.prepare(`
    INSERT INTO demands (
      category, start_time, group_name, company_name, priority, directions, requirements,
      location, contact_person, notes, talent_cc, talent_bsh, talent_phd,
      max_age, min_degree, min_work_years, min_overseas_years, salary_min, salary_max, school_requirement,
      is_confidential, confidential_note, no_ai_comment
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const d of sampleDemands) {
    const rules = extractHardRulesFromText(d.requirements, d.notes);
    insertDemand.run(
      d.category,
      d.start_time,
      d.group_name,
      d.company_name,
      d.priority,
      d.directions,
      d.requirements,
      d.location,
      d.contact_person,
      d.notes,
      d.talent_cc,
      d.talent_bsh,
      d.talent_phd,
      rules.max_age,
      rules.min_degree,
      rules.min_work_years,
      rules.min_overseas_years,
      rules.salary_min,
      rules.salary_max,
      rules.school_requirement,
      rules.is_confidential,
      rules.confidential_note,
      rules.no_ai_comment
    );
  }
  console.log(`Seeded ${sampleDemands.length} demo demands.`);
}

const existingCands = db.prepare('SELECT COUNT(*) as c FROM candidates').get() as { c: number };
if (existingCands.c === 0) {
  const sampleCandidates = [
    {
      name: '林致远（示例）',
      status: '沟通中',
      highest_degree: '博士',
      university: '清华大学 / ETH Zurich',
      work_years: 4,
      overseas_years: 3,
      gender: '男',
      age: 32,
      expected_salary_min: 55,
      expected_salary_max: 70,
      expected_salary_text: '55-70万/年',
      talent_types: ['CC', 'BSH', '社招'],
      current_company: '某头部云厂商 AI Infra 团队',
      current_title: '高级算力架构师',
      location: '北京',
      skills: ['算力调度', '电算协同', '工业大模型', '人工智能', '分布式系统'],
      summary: '清华本硕 + 苏黎世联邦理工博士，3年海外科研与工业界算力集群调度经验，主导过万卡级智算中心资源调度与推理优化。',
    },
    {
      name: '陈思琪（示例）',
      status: '新入库',
      highest_degree: '博士后',
      university: '上海交通大学 / National University of Singapore',
      work_years: 2,
      overseas_years: 2,
      gender: '女',
      age: 29,
      expected_salary_min: 45,
      expected_salary_max: 60,
      expected_salary_text: '45-60万/年',
      talent_types: ['BSH', '应届博士'],
      current_company: '新加坡国立大学机器人实验室',
      current_title: '博士后研究员',
      location: '新加坡（拟回国）',
      skills: ['具身机器人', 'VLA', '运动控制', 'ICRA', 'CoRL', '人工智能'],
      summary: '上交本硕 + NUS 博士后，一作发表 ICRA / CoRL / RAL 论文 5 篇，专注具身导航与多模态机器人控制算法。',
    },
  ];

  const insertCand = db.prepare(`
    INSERT INTO candidates (
      name, status, highest_degree, university, school_tags, work_years, overseas_years,
      gender, age, expected_salary_min, expected_salary_max, expected_salary_text,
      talent_types, current_company, current_title, location, skills, summary
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  for (const c of sampleCandidates) {
    const tags = inferSchoolTags(c.university);
    insertCand.run(
      c.name,
      c.status,
      c.highest_degree,
      c.university,
      JSON.stringify(tags),
      c.work_years,
      c.overseas_years,
      c.gender,
      c.age,
      c.expected_salary_min,
      c.expected_salary_max,
      c.expected_salary_text,
      JSON.stringify(c.talent_types),
      c.current_company,
      c.current_title,
      c.location,
      JSON.stringify(c.skills),
      c.summary
    );
  }
  console.log(`Seeded ${sampleCandidates.length} sample candidates.`);
}
