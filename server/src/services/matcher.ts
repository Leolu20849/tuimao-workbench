import { db } from '../db/database.js';
import { callLLM, callLLMJson, callLLMStream, getActiveProvider } from './llm.js';
import { computeEffectiveAge, extractHardRulesFromText } from './parser.js';
import { computeHybridRecallScores, upsertEntityEmbedding } from './search.js';
import {
  formatProjectExperienceText,
  formatResearchExperienceText,
  formatWorkExperienceText,
} from '../utils/experience.js';

export interface HardCheckItem {
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export interface MatchResultItem {
  demand_id: number;
  candidate_id: number;
  company_name: string;
  group_name: string;
  category: string;
  priority: string;
  location: string;
  directions: string;
  candidate_name: string;
  candidate_university: string;
  candidate_degree: string;
  candidate_school_tags: string[];
  score: number;
  hard_checks: HardCheckItem[];
  hard_pass: boolean;
  reason: string;
  risks: string[];
  confidential_alert: string;
  no_ai_comment: boolean;
  existing_recommendation_stage?: string | null;
}

const DEGREE_RANK: Record<string, number> = {
  本科: 1,
  硕士: 2,
  博士: 3,
  博士后: 4,
};

const EXCLUDED_REC_STAGES = new Set(['已推荐', '面试中', '谈薪中', 'Offer', '已入职', '已淘汰']);

const KNOWN_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '成都', '武汉', '西安', '天津',
  '重庆', '苏州', '珠海', '雄安', '合肥', '青岛', '大连', '厦门', '长沙', '济南',
  '郑州', '沈阳', '哈尔滨', '长春', '昆明', '宁波', '无锡', '佛山', '东莞', '福州',
  '石家庄', '太原', '南昌', '贵阳', '兰州', '南宁', '海口', '呼和浩特', '乌鲁木齐',
  '香港', '澳门', '台湾', '嘉兴', '常州', '惠州', '中山', '绵阳', '廊坊', '保定',
];

const RELOCATE_HINTS = /(拟回国|意向回国|回国|可考虑|可调动|不限|全国|海外|新加坡|美国|英国|德国|瑞士|法国|日本|澳洲|澳大利亚|加拿大|荷兰|瑞典|欧洲)/;

const DOMAIN_TERMS = [
  '人工智能', '大模型', '算力调度', '算电协同', '液冷', '液冷服务器', '具身智能', '具身机器人',
  '工业大模型', '多模态', '电力电子', '电力系统', '新型电力系统', '电力能源', '变流器', '微电网',
  '储能', '新能源', '光伏', '风电', '氢能', '核能', '核电', '量子计算', '量子通信', '网络安全',
  '信息安全', '分布式系统', '云计算', '大数据', '数据中心', '智算中心', '算力装备', '算力运营',
  '嵌入式', '控制系统', '自动化', '仪控', '芯片', '半导体', '集成电路', '光刻', '先进封装',
  '机器人', '运动控制', '自动驾驶', '智能驾驶', '视觉感知', '计算机视觉', '自然语言处理',
  '机器学习', '深度学习', '强化学习', '推荐算法', '搜索引擎', '知识图谱', '结构力学', '流体力学',
  '材料科学', '航空航天', '海洋装备', '船舶', '声学', '通信工程', '无线通信', '射频', '天线',
  '生物医药', '合成生物', '基因编辑', '金融科技', '量化交易', '数据库', '操作系统', '编译器',
  '推理优化', '训练加速', '集群调度', '高性能计算',
];

const CN_STOP_BIGRAMS = new Set([
  '以上', '以下', '要求', '经验', '相关', '方向', '岗位', '优先', '具备', '熟悉',
  '精通', '负责', '从事', '研发', '工作', '人才', '博士', '硕士', '本科', '学历',
  '年龄', '需要', '能够', '进行', '以及', '或者', '具有', '良好', '优秀', '专业',
  '领域', '技术', '能力', '项目', '团队', '研究', '开发', '设计', '公司', '单位',
  '客户', '需求', '入职', '年限', '背景', '条件', '基本', '主要', '核心', '方面',
]);

function parseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function extractKnownCities(text: string): string[] {
  const s = String(text || '');
  if (!s.trim() || /(不限|全国|待定)/.test(s)) return [];
  return KNOWN_CITIES.filter((c) => s.includes(c));
}

export function evaluateHardRules(candidate: any, demand: any): {
  checks: HardCheckItem[];
  hardPass: boolean;
  ruleBonus: number;
} {
  const checks: HardCheckItem[] = [];
  let hasFail = false;
  let ruleBonus = 0;

  // 1. Age check (prefer dynamic birth_year calculation when available)
  const effectiveAge = computeEffectiveAge(candidate.age, candidate.birth_year);
  if (demand.max_age && effectiveAge != null) {
    if (effectiveAge <= demand.max_age) {
      checks.push({ label: '年龄红线', status: 'pass', detail: `${effectiveAge}岁 ≤ ${demand.max_age}岁` });
      ruleBonus += 8;
    } else if (effectiveAge <= demand.max_age + 2) {
      checks.push({ label: '年龄擦边', status: 'warn', detail: `${effectiveAge}岁，略超 ${demand.max_age}岁要求` });
    } else {
      checks.push({ label: '年龄超限', status: 'fail', detail: `${effectiveAge}岁 > ${demand.max_age}岁红线` });
      hasFail = true;
    }
  }
  if (demand.min_age && effectiveAge != null && effectiveAge < demand.min_age) {
    checks.push({
      label: '年龄偏轻',
      status: 'warn',
      detail: `${effectiveAge}岁 < ${demand.min_age}岁岗位年龄下限`,
    });
  }

  // 2. Degree check
  if (demand.min_degree) {
    const reqRank = DEGREE_RANK[demand.min_degree] || 0;
    const candRank = DEGREE_RANK[candidate.highest_degree] || 0;
    if (candRank === 0) {
      checks.push({ label: '学历待核', status: 'warn', detail: `要求${demand.min_degree}，候选人学历待补` });
    } else if (candRank >= reqRank) {
      checks.push({ label: '学历达标', status: 'pass', detail: `${candidate.highest_degree} 满足 ${demand.min_degree}+` });
      ruleBonus += 8;
    } else {
      checks.push({ label: '学历不足', status: 'fail', detail: `${candidate.highest_degree} 低于 ${demand.min_degree}` });
      hasFail = true;
    }
  }

  // 3. School tags check — independent parallel checks for QS, Domestic (C9/985/211), and Overseas
  const schoolReq = String(demand.school_requirement || '');
  const candTags = parseJsonArray(candidate.school_tags);
  if (schoolReq) {
    const reqUpper = schoolReq.toUpperCase();

    // 3a. QS ranking check (strictest QS tier mentioned)
    let qsTarget = '';
    let qsMatched = false;
    if (reqUpper.includes('QS前50') || reqUpper.includes('QS50')) {
      qsTarget = 'QS前50';
      qsMatched = candTags.includes('QS50');
    } else if (reqUpper.includes('QS前100') || reqUpper.includes('QS100')) {
      qsTarget = 'QS前100';
      qsMatched = candTags.includes('QS50') || candTags.includes('QS100');
    } else if (reqUpper.includes('QS前200') || reqUpper.includes('QS200')) {
      qsTarget = 'QS前200';
      qsMatched = candTags.includes('QS50') || candTags.includes('QS100') || candTags.includes('QS200');
    }

    if (qsTarget) {
      if (qsMatched) {
        checks.push({ label: 'QS排名', status: 'pass', detail: `命中 ${qsTarget}` });
        ruleBonus += 8;
      } else if (candTags.length === 0) {
        checks.push({ label: 'QS排名待核', status: 'warn', detail: `要求 ${qsTarget}，候选人院校标签未补全` });
      } else {
        checks.push({ label: 'QS排名不符', status: 'warn', detail: `要求 ${qsTarget}，当前为 ${candTags.join('/')}` });
      }
    }

    // 3b. Domestic tier check (C9 / 985 / 211) — runs independently of QS!
    const wantsC9 = /\bC9\b/i.test(schoolReq);
    const wants985 = /985/.test(schoolReq);
    const wants211 = /211/.test(schoolReq);
    if (wantsC9 || wants985 || wants211) {
      let domTarget = '';
      let domMatched = false;
      if (wantsC9 && !wants985 && !wants211) {
        domTarget = 'C9';
        domMatched = candTags.includes('C9');
      } else if (wants985 && wants211) {
        // "985/211" or "985 / 211" -> 211 and above satisfies
        domTarget = '985/211';
        domMatched = candTags.includes('211') || candTags.includes('985') || candTags.includes('C9');
      } else if (wants985) {
        domTarget = '985';
        domMatched = candTags.includes('985') || candTags.includes('C9');
      } else {
        domTarget = '211';
        domMatched = candTags.includes('211') || candTags.includes('985') || candTags.includes('C9');
      }

      if (domMatched) {
        checks.push({ label: '国内院校', status: 'pass', detail: `满足 ${domTarget}` });
        ruleBonus += 6;
      } else if (candTags.length === 0) {
        checks.push({ label: '国内院校待核', status: 'warn', detail: `要求 ${domTarget}，候选人院校标签未补全` });
      } else {
        checks.push({ label: '国内院校不符', status: 'warn', detail: `要求 ${domTarget}，当前为 ${candTags.join('/')}` });
      }
    }

    // 3c. Overseas background check — runs independently of QS and Domestic!
    if (/海外/.test(schoolReq)) {
      const hasOverseas =
        candTags.includes('海外高校') ||
        (typeof candidate.overseas_years === 'number' && candidate.overseas_years > 0);
      if (hasOverseas) {
        checks.push({ label: '海外高校/背景', status: 'pass', detail: '具备海外高校或海外经历' });
        ruleBonus += 6;
      } else {
        checks.push({ label: '海外背景不足', status: 'warn', detail: '需求要求海外高校/背景，当前未标注' });
      }
    }
  }

  // 4. Work years check
  if (demand.min_work_years && candidate.work_years != null) {
    if (candidate.work_years >= demand.min_work_years) {
      checks.push({ label: '工作年限', status: 'pass', detail: `${candidate.work_years}年 ≥ ${demand.min_work_years}年` });
      ruleBonus += 6;
    } else {
      checks.push({ label: '年限不足', status: 'warn', detail: `${candidate.work_years}年 < ${demand.min_work_years}年要求` });
    }
  }

  // 5. Overseas years check
  const reqOverseasYears =
    typeof demand.min_overseas_years === 'number' && demand.min_overseas_years > 0
      ? demand.min_overseas_years
      : extractHardRulesFromText(demand.requirements || '', demand.notes || '').min_overseas_years;

  if (reqOverseasYears && reqOverseasYears > 0) {
    if (candidate.overseas_years == null) {
      checks.push({
        label: '海外年限待核',
        status: 'warn',
        detail: `要求海外≥${reqOverseasYears}年，候选人海外年限未填`,
      });
    } else if (candidate.overseas_years >= reqOverseasYears) {
      checks.push({
        label: '海外年限',
        status: 'pass',
        detail: `海外${candidate.overseas_years}年 ≥ ${reqOverseasYears}年`,
      });
      ruleBonus += 8;
    } else if (candidate.overseas_years >= reqOverseasYears - 0.5) {
      checks.push({
        label: '海外年限擦边',
        status: 'warn',
        detail: `海外${candidate.overseas_years}年，略低于 ${reqOverseasYears}年要求`,
      });
    } else {
      checks.push({
        label: '海外年限不足',
        status: 'fail',
        detail: `海外${candidate.overseas_years}年 < ${reqOverseasYears}年硬性要求`,
      });
      hasFail = true;
    }
  }

  // 6. Location check
  const demandCities = extractKnownCities(demand.location || '');
  const candLocationText = String(candidate.location || '').trim();
  if (demandCities.length > 0 && candLocationText) {
    const candCities = extractKnownCities(candLocationText);
    const strictLocal = /(仅限本地|必须本地|限当地|必须常驻)/.test(`${demand.requirements || ''} ${demand.notes || ''}`);
    if (candCities.length > 0) {
      const overlap = demandCities.filter((c) => candCities.includes(c));
      if (overlap.length > 0) {
        checks.push({ label: '城市意向', status: 'pass', detail: `命中 ${overlap.join('/')}` });
        ruleBonus += 4;
      } else if (RELOCATE_HINTS.test(candLocationText)) {
        checks.push({
          label: '城市待确认',
          status: 'warn',
          detail: `岗位在${demandCities.join('/')}，候选人标注「${candLocationText}」`,
        });
      } else if (strictLocal) {
        checks.push({
          label: '城市不符',
          status: 'fail',
          detail: `岗位限本地(${demandCities.join('/')})，候选人在${candCities.join('/')}`,
        });
        hasFail = true;
      } else {
        checks.push({
          label: '跨城差异',
          status: 'warn',
          detail: `岗位在${demandCities.join('/')}，候选人在${candCities.join('/')}`,
        });
      }
    } else if (RELOCATE_HINTS.test(candLocationText)) {
      checks.push({
        label: '城市待确认',
        status: 'warn',
        detail: `岗位在${demandCities.join('/')}，候选人当前「${candLocationText}」`,
      });
    }
  }

  // 7. Salary budget check
  if (demand.salary_max && candidate.expected_salary_min) {
    if (candidate.expected_salary_min <= demand.salary_max) {
      checks.push({
        label: '薪酬预算',
        status: 'pass',
        detail: `期望${candidate.expected_salary_min}W+ 在预算≤${demand.salary_max}W内`,
      });
      ruleBonus += 6;
    } else {
      checks.push({
        label: '薪资倒挂风险',
        status: 'warn',
        detail: `期望${candidate.expected_salary_min}W+ 高于预算上限${demand.salary_max}W`,
      });
    }
  }

  // 8. Special talent type check (CC / BSH / 应届博士 / 卓越工程师)
  if (demand.category === 'special') {
    const candTypes = parseJsonArray(candidate.talent_types);
    const demandTypes = Array.from(
      new Set(
        [
          demand.talent_cc ? 'CC' : '',
          demand.talent_bsh ? 'BSH' : '',
          demand.talent_phd ? '应届博士' : '',
          String(demand.talent_type || '').trim(),
        ].filter(Boolean)
      )
    );

    if (demandTypes.length > 0 && candTypes.length > 0) {
      const overlap = demandTypes.filter((t) => candTypes.includes(t));
      if (overlap.length > 0) {
        checks.push({ label: '专项类型', status: 'pass', detail: `匹配 ${overlap.join('/')}` });
        ruleBonus += 10;
      } else {
        checks.push({
          label: '专项类型',
          status: 'warn',
          detail: `需求要 ${demandTypes.join('/')}，候选人为 ${candTypes.join('/')}`,
        });
      }
    }
  }

  return { checks, hardPass: !hasFail, ruleBonus };
}

function extractWeightedKeywords(text: string): Map<string, number> {
  const weights = new Map<string, number>();
  const lower = String(text || '').toLowerCase();

  // 1. Domain phrase dictionary (highest signal weight)
  for (const term of DOMAIN_TERMS) {
    const termLower = term.toLowerCase();
    if (lower.includes(termLower)) {
      weights.set(termLower, Math.max(weights.get(termLower) || 0, 2.5));
    }
  }

  // 2. English / alphanumeric tokens (e.g., llm, vla, icra, infra, gpu, cuda, fpga)
  const enTokens = lower.match(/[a-z][a-z0-9+#._-]{1,}/g) || [];
  for (const tk of enTokens) {
    if (tk.length >= 2 && !['and', 'the', 'for', 'with', 'from', 'that', 'this', 'qs'].includes(tk)) {
      weights.set(tk, Math.max(weights.get(tk) || 0, 1.8));
    }
  }

  // 3. Chinese 2-grams over contiguous Chinese runs (solves unpunctuated long Chinese sentences!)
  const cnRuns = lower.match(/[\u4e00-\u9fff]{2,}/g) || [];
  for (const run of cnRuns) {
    if (run.length <= 4 && !CN_STOP_BIGRAMS.has(run)) {
      weights.set(run, Math.max(weights.get(run) || 0, 1.4));
    }
    for (let i = 0; i <= run.length - 2; i++) {
      const bg = run.slice(i, i + 2);
      if (CN_STOP_BIGRAMS.has(bg)) continue;
      if (!weights.has(bg)) {
        weights.set(bg, 1.0);
      }
    }
  }

  return weights;
}

export function computeLocalKeywordScore(candidate: any, demand: any): number {
  const skills = parseJsonArray(candidate.skills);
  const candBag = `${candidate.summary || ''} ${candidate.current_title || ''} ${candidate.current_company || ''} ${skills.join(' ')} ${parseJsonArray(candidate.certificates).join(' ')} ${parseJsonArray(candidate.languages).join(' ')} ${parseJsonArray(candidate.publications).join(' ')} ${formatWorkExperienceText(candidate.work_experience)} ${formatProjectExperienceText(candidate.project_experience)} ${formatResearchExperienceText(candidate.research_experience)} ${candidate.raw_resume_text || ''}`.toLowerCase();
  const demandText = `${demand.direct_unit || ''} ${demand.job_title || ''} ${demand.job_level || ''} ${demand.business_field || ''} ${demand.talent_type || ''} ${demand.directions || ''} ${demand.requirements || ''} ${demand.doc_summary || ''}`.toLowerCase();

  const weightedTokens = extractWeightedKeywords(demandText);
  if (weightedTokens.size === 0) return 35;

  let hitWeight = 0;
  let totalWeight = 0;
  for (const [tk, w] of weightedTokens.entries()) {
    totalWeight += w;
    if (candBag.includes(tk)) {
      hitWeight += w;
    }
  }

  // Normalize denominator so long JDs don't unfairly dilute strong domain matches
  const effectiveDenom = Math.min(totalWeight, 14);
  const ratio = effectiveDenom > 0 ? Math.min(1, hitWeight / effectiveDenom) : 0;
  return Math.min(92, Math.round(35 + ratio * 55));
}

function clip(s: unknown, max: number): string {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max) + '…' : clean;
}

function createMatchAbortError(): Error {
  const err = new Error('匹配请求已取消');
  err.name = 'AbortError';
  return err;
}

export async function matchDemandsForCandidate(
  candidateId: number,
  options?: { includeRecommended?: boolean; signal?: AbortSignal }
): Promise<{
  mode: 'ai' | 'local_rules';
  providerName?: string;
  latencyMs?: number;
  scannedCount: number;
  hardPassCount: number;
  excludedCount: number;
  results: MatchResultItem[];
}> {
  if (options?.signal?.aborted) throw createMatchAbortError();
  const includeRecommended = Boolean(options?.includeRecommended);
  const candidate = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as any;
  if (!candidate) throw new Error('未找到该候选人');

  const activeDemands = db
    .prepare(
      `SELECT * FROM demands WHERE deleted_at IS NULL AND priority != '已停止' ORDER BY CASE priority WHEN '重点关注' THEN 1 WHEN '佛系推进' THEN 2 ELSE 3 END, id ASC`
    )
    .all() as any[];

  if (activeDemands.length === 0) {
    return { mode: 'local_rules', scannedCount: 0, hardPassCount: 0, excludedCount: 0, results: [] };
  }

  // Query existing recommendations for this candidate
  const existingRecs = db
    .prepare('SELECT demand_id, stage FROM recommendations WHERE candidate_id = ?')
    .all(candidateId) as Array<{ demand_id: number; stage: string }>;
  const recStageByDemand = new Map<number, string>(existingRecs.map((r) => [r.demand_id, r.stage]));

  let excludedCount = 0;
  const eligibleDemands = activeDemands.filter((d) => {
    const existingStage = recStageByDemand.get(d.id);
    if (!includeRecommended && existingStage && EXCLUDED_REC_STAGES.has(existingStage)) {
      excludedCount++;
      return false;
    }
    return true;
  });

  if (eligibleDemands.length === 0) {
    return { mode: 'local_rules', scannedCount: 0, hardPassCount: 0, excludedCount, results: [] };
  }

  // Evaluate deterministic hard rules + Hybrid retrieval (FTS5 BM25 + Cosine Vector + local 2-gram)
  const candQueryText = [
    candidate.current_title,
    candidate.current_company,
    parseJsonArray(candidate.skills).join(' '),
    candidate.summary,
    formatWorkExperienceText(candidate.work_experience),
    formatProjectExperienceText(candidate.project_experience),
    formatResearchExperienceText(candidate.research_experience),
    parseJsonArray(candidate.publications).join(' '),
    parseJsonArray(candidate.certificates).join(' '),
    parseJsonArray(candidate.languages).join(' '),
    String(candidate.raw_resume_text || '').slice(0, 1200),
  ]
    .filter(Boolean)
    .join(' ');
  const eligibleIds = new Set<number>(eligibleDemands.map((d) => d.id));
  const hybridScores = computeHybridRecallScores('candidate', candidateId, candQueryText, 'demand', eligibleIds);

  const evaluated = eligibleDemands.map((d) => {
    const hard = evaluateHardRules(candidate, d);
    const kwScore = computeLocalKeywordScore(candidate, d);
    const hybridEntry = hybridScores.get(d.id);
    const retrievalScore = hybridEntry
      ? hybridEntry.vectorScore !== null
        ? Math.round(kwScore * 0.4 + hybridEntry.ftsScore * 0.25 + hybridEntry.vectorScore * 0.35)
        : Math.round(kwScore * 0.65 + hybridEntry.ftsScore * 0.35)
      : kwScore;
    const priorityBoost = d.priority === '重点关注' ? 6 : 0;
    const localScore = Math.max(10, Math.min(98, retrievalScore + hard.ruleBonus + priorityBoost - (hard.hardPass ? 0 : 25)));
    return { demand: d, hard, localScore, existingStage: recStageByDemand.get(d.id) || null };
  });

  // Sort BOTH hard-pass and hard-fail lists by localScore DESC BEFORE truncation!
  const hardPassList = evaluated.filter((e) => e.hard.hardPass).sort((a, b) => b.localScore - a.localScore);
  const hardFailList = evaluated.filter((e) => !e.hard.hardPass).sort((a, b) => b.localScore - a.localScore);
  const scanPool = [...hardPassList, ...hardFailList].slice(0, 60);

  const provider = getActiveProvider('text');
  if (!provider) {
    const fallback = scanPool.slice(0, 10);
    return {
      mode: 'local_rules',
      scannedCount: evaluated.length,
      hardPassCount: hardPassList.length,
      excludedCount,
      results: fallback.map((item) =>
        buildMatchItem(
          candidate,
          item.demand,
          item.hard,
          item.localScore,
          '基于硬性条件与关键词规则匹配（配置模型 API Key 后可开启深度语义匹配）',
          [],
          item.existingStage
        )
      ),
    };
  }

  if (options?.signal?.aborted) throw createMatchAbortError();

  const schoolTags = parseJsonArray(candidate.school_tags);
  const skills = parseJsonArray(candidate.skills).slice(0, 8);
  const talentTypes = parseJsonArray(candidate.talent_types);
  const effectiveAge = computeEffectiveAge(candidate.age, candidate.birth_year);
  const candLine = [
    `学历院校: ${candidate.highest_degree || '未知'} | ${candidate.university || '未知'}${schoolTags.length ? ` [${schoolTags.join(',')}]` : ''}`,
    `年限年龄: ${effectiveAge ?? '?'}岁 | 工作${candidate.work_years ?? '?'}年(海外${candidate.overseas_years ?? 0}年) | 期望${candidate.expected_salary_text || `${candidate.expected_salary_min ?? '?'}~${candidate.expected_salary_max ?? '?'}W`}`,
    talentTypes.length ? `专项类型: ${talentTypes.join('/')}` : '',
    `现职: ${clip(`${candidate.current_company || ''} ${candidate.current_title || ''}`, 50) || '未知'}`,
    skills.length ? `方向词: ${skills.join('、')}` : '',
    formatWorkExperienceText(candidate.work_experience)
      ? `工作经历: ${clip(formatWorkExperienceText(candidate.work_experience), 500)}`
      : '',
    formatProjectExperienceText(candidate.project_experience)
      ? `项目经历: ${clip(formatProjectExperienceText(candidate.project_experience), 400)}`
      : '',
    `亮点: ${clip(candidate.summary, 110) || '无'}`,
  ]
    .filter(Boolean)
    .join('\n');

  const demandLines = scanPool
    .map(({ demand, hard }) => {
      const spTypes =
        demand.category === 'special'
          ? [
              demand.talent_cc ? 'CC' : '',
              demand.talent_bsh ? 'BSH' : '',
              demand.talent_phd ? '博士' : '',
              String(demand.talent_type || '').trim(),
            ]
              .filter(Boolean)
              .join('/')
          : '非专项';
      const hardSummary =
        hard.checks.length === 0
          ? '无硬性条件'
          : hard.checks.map((c) => `${c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗'}${c.label}`).join(',');
      const noteSnippet = clip(demand.notes || demand.doc_summary, 65);
      const roleMeta = [demand.job_title, demand.job_level, demand.business_field].filter(Boolean).join('/');
      const dirWithRole = roleMeta ? `[${roleMeta}] ${demand.directions || ''}` : demand.directions || '';
      return `${demand.id}|${demand.group_name ? demand.group_name + '-' : ''}${demand.company_name}(${spTypes})|${clip(demand.location, 15)}|${clip(dirWithRole, 120)}|${clip(demand.requirements, 80)}|${noteSnippet}|${hardSummary}`;
    })
    .join('\n');

  const prompt = `你是资深央国企高层次人才猎头。根据候选人画像，从下方客户需求中做深度语义匹配，选出最契合的 Top 8（实现多岗匹配）。
要求：直接输出最终的合法 JSON 数组，禁止输出思考分析过程或多余解释；每条 reason 35~65 字，risks 最多 2 条简短提醒。
输出格式：[{"demand_id":数字,"score":0-100整数,"reason":"契合亮点","risks":["风险点"]}]

【候选人】
${candLine}

【客户需求列表（格式：ID|单位(类型)|地点|方向|要求|备注限制|硬性条件）】
${demandLines}`;

  const { data: aiList, providerName, latencyMs } = await callLLMJson<
    Array<{ demand_id: number; score: number; reason: string; risks?: string[] }>
  >({
    messages: [
      { role: 'system', content: '你是专业猎头语义匹配引擎，直接输出严格合法的紧凑 JSON 数组，禁止输出思考分析过程。' },
      { role: 'user', content: prompt },
    ],
    mode: 'text',
    temperature: 0.2,
    maxTokens: 4096,
    scene: 'matching',
    signal: options?.signal,
  });

  if (options?.signal?.aborted) throw createMatchAbortError();

  const poolMap = new Map(scanPool.map((s) => [s.demand.id, s]));
  const results: MatchResultItem[] = [];

  for (const item of Array.isArray(aiList) ? aiList : []) {
    const found = poolMap.get(Number(item.demand_id));
    if (!found) continue;
    const scoreVal: unknown = item.score;
    const rawScore = scoreVal === null || scoreVal === undefined || scoreVal === '' ? NaN : Number(scoreVal);
    const score = Number.isFinite(rawScore) ? rawScore : found.localScore;
    results.push(
      buildMatchItem(
        candidate,
        found.demand,
        found.hard,
        Math.max(0, Math.min(100, Math.round(score))),
        String(item.reason || ''),
        Array.isArray(item.risks) ? item.risks.map(String) : [],
        found.existingStage
      )
    );
  }

  results.sort((a, b) => b.score - a.score);
  return {
    mode: 'ai',
    providerName,
    latencyMs,
    scannedCount: scanPool.length,
    hardPassCount: hardPassList.length,
    excludedCount,
    results,
  };
}

export async function matchCandidatesForDemand(
  demandId: number,
  options?: { includeRecommended?: boolean; signal?: AbortSignal }
): Promise<{
  mode: 'ai' | 'local_rules';
  providerName?: string;
  latencyMs?: number;
  scannedCount: number;
  hardPassCount: number;
  excludedCount: number;
  results: MatchResultItem[];
}> {
  if (options?.signal?.aborted) throw createMatchAbortError();
  const includeRecommended = Boolean(options?.includeRecommended);
  const demand = db
    .prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL')
    .get(demandId) as any;
  if (!demand) throw new Error('未找到该客户需求');

  const candidates = db
    .prepare(`SELECT * FROM candidates WHERE deleted_at IS NULL AND status != '暂不考虑' ORDER BY updated_at DESC`)
    .all() as any[];
  if (candidates.length === 0) {
    return { mode: 'local_rules', scannedCount: 0, hardPassCount: 0, excludedCount: 0, results: [] };
  }

  // Query existing recommendations for this demand
  const existingRecs = db
    .prepare('SELECT candidate_id, stage FROM recommendations WHERE demand_id = ?')
    .all(demandId) as Array<{ candidate_id: number; stage: string }>;
  const recStageByCand = new Map<number, string>(existingRecs.map((r) => [r.candidate_id, r.stage]));

  let excludedCount = 0;
  const eligibleCandidates = candidates.filter((c) => {
    const existingStage = recStageByCand.get(c.id);
    if (!includeRecommended && existingStage && EXCLUDED_REC_STAGES.has(existingStage)) {
      excludedCount++;
      return false;
    }
    return true;
  });

  if (eligibleCandidates.length === 0) {
    return { mode: 'local_rules', scannedCount: 0, hardPassCount: 0, excludedCount, results: [] };
  }

  const demandQueryText = [
    demand.direct_unit,
    demand.job_title,
    demand.job_level,
    demand.business_field,
    demand.talent_type,
    demand.directions,
    demand.requirements,
    demand.doc_summary,
    demand.company_name,
  ]
    .filter(Boolean)
    .join(' ');
  const eligibleCandIds = new Set<number>(eligibleCandidates.map((c) => c.id));
  const hybridScores = computeHybridRecallScores('demand', demandId, demandQueryText, 'candidate', eligibleCandIds);

  const evaluated = eligibleCandidates.map((c) => {
    const hard = evaluateHardRules(c, demand);
    const kwScore = computeLocalKeywordScore(c, demand);
    const hybridEntry = hybridScores.get(c.id);
    const retrievalScore = hybridEntry
      ? hybridEntry.vectorScore !== null
        ? Math.round(kwScore * 0.4 + hybridEntry.ftsScore * 0.25 + hybridEntry.vectorScore * 0.35)
        : Math.round(kwScore * 0.65 + hybridEntry.ftsScore * 0.35)
      : kwScore;
    const localScore = Math.max(10, Math.min(98, retrievalScore + hard.ruleBonus - (hard.hardPass ? 0 : 25)));
    return { candidate: c, hard, localScore, existingStage: recStageByCand.get(c.id) || null };
  });

  // Sort BOTH hard-pass and hard-fail lists by localScore DESC BEFORE slicing to 45!
  const hardPassList = evaluated.filter((e) => e.hard.hardPass).sort((a, b) => b.localScore - a.localScore);
  const hardFailList = evaluated.filter((e) => !e.hard.hardPass).sort((a, b) => b.localScore - a.localScore);
  const scanPool = [...hardPassList, ...hardFailList].slice(0, 45);

  const provider = getActiveProvider('text');
  if (!provider) {
    const fallback = scanPool.slice(0, 10);
    return {
      mode: 'local_rules',
      scannedCount: evaluated.length,
      hardPassCount: hardPassList.length,
      excludedCount,
      results: fallback.map((item) =>
        buildMatchItem(
          item.candidate,
          demand,
          item.hard,
          item.localScore,
          '基于硬性条件与关键词规则匹配（配置模型 API Key 后可开启深度语义匹配）',
          [],
          item.existingStage
        )
      ),
    };
  }

  if (options?.signal?.aborted) throw createMatchAbortError();

  const candLines = scanPool
    .map(({ candidate, hard }) => {
      const tags = parseJsonArray(candidate.school_tags);
      const skills = parseJsonArray(candidate.skills).slice(0, 6);
      const effectiveAge = computeEffectiveAge(candidate.age, candidate.birth_year);
      const workBrief = clip(formatWorkExperienceText(candidate.work_experience), 140);
      const projBrief = clip(formatProjectExperienceText(candidate.project_experience), 100);
      const expBrief = [workBrief ? `工作:${workBrief}` : '', projBrief ? `项目:${projBrief}` : '']
        .filter(Boolean)
        .join('；');
      const hardSummary =
        hard.checks.length === 0
          ? '无硬性条件'
          : hard.checks.map((c) => `${c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗'}${c.label}`).join(',');
      return `${candidate.id}|${candidate.highest_degree || '?'}·${clip(candidate.university, 28)}${tags.length ? `[${tags.join(',')}]` : ''}|${effectiveAge ?? '?'}岁/${candidate.work_years ?? '?'}年(海${candidate.overseas_years ?? 0})/${candidate.expected_salary_text || '?'}|${clip(`${candidate.current_company || ''} ${candidate.current_title || ''}`, 35)}|${skills.join('、')}|${clip(expBrief || candidate.summary, 180)}|${hardSummary}`;
    })
    .join('\n');

  const demandSpTypes =
    demand.category === 'special'
      ? Array.from(
          new Set(
            [
              demand.talent_type ? String(demand.talent_type).trim() : '',
              demand.talent_cc ? 'CC' : '',
              demand.talent_bsh ? 'BSH' : '',
              demand.talent_phd ? '应届博士' : '',
            ].filter(Boolean)
          )
        ).join('/')
      : '';
  const demandRoleLine = [
    demand.job_title ? `岗位：${demand.job_title}` : '',
    demand.job_level ? `层级：${demand.job_level}` : '',
    demand.business_field ? `业务领域：${demand.business_field}` : '',
    demandSpTypes ? `专项人才类型：${demandSpTypes}` : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const prompt = `你是资深央国企高层次人才猎头。请为以下客户需求，从人才库中做深度语义匹配，挑出最契合的 Top 8 位候选人。
要求：直接输出最终的合法 JSON 数组，禁止输出思考分析过程或多余解释；每条 reason 35~65 字，risks 最多 2 条简短提醒。
输出格式：[{"candidate_id":数字,"score":0-100整数,"reason":"契合理由","risks":["需确认项"]}]

【客户需求】
单位：${[demand.group_name, demand.direct_unit, demand.company_name].filter(Boolean).join('-')}（${demand.location || [demand.province, demand.city].filter(Boolean).join('') || '地点不限'}）${demandRoleLine ? `\n${demandRoleLine}` : ''}
方向：${clip(demand.directions, 180)}
要求：${clip(demand.requirements, 160)}
备注：${clip(demand.notes, 100)}
${demand.doc_summary ? `附件要点：${clip(demand.doc_summary, 240)}` : ''}

【候选人列表（格式：ID|学历院校[属性]|年龄/年限/薪资|现职|技能|工作项目经历与亮点|硬性条件）】
${candLines}`;

  const { data: aiList, providerName, latencyMs } = await callLLMJson<
    Array<{ candidate_id: number; score: number; reason: string; risks?: string[] }>
  >({
    messages: [
      { role: 'system', content: '你是专业猎头语义匹配引擎，直接输出严格合法的紧凑 JSON 数组，禁止输出思考分析过程。' },
      { role: 'user', content: prompt },
    ],
    mode: 'text',
    temperature: 0.2,
    maxTokens: 4096,
    scene: 'matching',
    signal: options?.signal,
  });

  if (options?.signal?.aborted) throw createMatchAbortError();

  const poolMap = new Map(scanPool.map((s) => [s.candidate.id, s]));
  const results: MatchResultItem[] = [];

  for (const item of Array.isArray(aiList) ? aiList : []) {
    const found = poolMap.get(Number(item.candidate_id));
    if (!found) continue;
    const scoreVal: unknown = item.score;
    const rawScore = scoreVal === null || scoreVal === undefined || scoreVal === '' ? NaN : Number(scoreVal);
    const score = Number.isFinite(rawScore) ? rawScore : found.localScore;
    results.push(
      buildMatchItem(
        found.candidate,
        demand,
        found.hard,
        Math.max(0, Math.min(100, Math.round(score))),
        String(item.reason || ''),
        Array.isArray(item.risks) ? item.risks.map(String) : [],
        found.existingStage
      )
    );
  }

  results.sort((a, b) => b.score - a.score);
  return {
    mode: 'ai',
    providerName,
    latencyMs,
    scannedCount: scanPool.length,
    hardPassCount: hardPassList.length,
    excludedCount,
    results,
  };
}

function buildMatchItem(
  candidate: any,
  demand: any,
  hard: { checks: HardCheckItem[]; hardPass: boolean },
  score: number,
  reason: string,
  risks: string[],
  existingStage: string | null = null
): MatchResultItem {
  return {
    demand_id: demand.id,
    candidate_id: candidate.id,
    company_name: demand.company_name,
    group_name: demand.group_name || '',
    category: demand.category,
    priority: demand.priority,
    location: demand.location || '',
    directions: demand.directions || '',
    candidate_name: candidate.name,
    candidate_university: candidate.university || '',
    candidate_degree: candidate.highest_degree || '',
    candidate_school_tags: parseJsonArray(candidate.school_tags),
    score,
    hard_checks: hard.checks,
    hard_pass: hard.hardPass,
    reason,
    risks,
    confidential_alert: demand.is_confidential ? demand.confidential_note || '该需求涉及保密/脱敏要求，请谨慎转发' : '',
    no_ai_comment: Boolean(demand.no_ai_comment),
    existing_recommendation_stage: existingStage,
  };
}

export function buildOutreachPrompt(candidateId: number, demandId?: number): {
  prompt: string;
  confidentialMasked: boolean;
} {
  const candidate = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as any;
  if (!candidate) throw new Error('未找到候选人');

  const demand = demandId
    ? (db.prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL').get(demandId) as any)
    : null;
  if (demandId && !demand) throw new Error('未找到该客户需求');
  const confidentialMasked = Boolean(demand?.is_confidential);

  const candName = clip(candidate.name, 60);
  const candDegree = clip(candidate.highest_degree, 30);
  const candUniversity = clip(candidate.university, 80);
  const candTags = parseJsonArray(candidate.school_tags).slice(0, 6).join('/');
  const candCurrent = clip(`${candidate.current_company || ''} ${candidate.current_title || ''}`, 120);
  const candHighlights = clip(candidate.summary || candidate.raw_resume_text, 450);

  const demandDocSnippet = demand ? clip(demand.doc_summary, 280) : '';
  const targetSection = demand
    ? `目标机会：
单位：${confidentialMasked ? '（已脱敏，某头部央企/科研机构）' : clip(`${demand.group_name || ''} ${demand.company_name || ''}`, 100)}
方向：${clip(demand.directions, 220)}
地点：${clip(demand.location, 60)}
要求与亮点：${clip(`${demand.requirements || ''} ${demand.notes || ''}`, 320)}${demandDocSnippet ? `\n附件要点：${demandDocSnippet}` : ''}`
    : '目标机会：头部央国企高层次人才引进专项机会';

  const prompt = `请你以资深高层次人才猎头顾问的口吻，给以下候选人写 2 个版本的首次触达私信（适合 BOSS直聘 / 猎聘 / 领英 / 微信）：
- 版本一：简短专业版（80字内，适合招聘平台首次打招呼）
- 版本二：深度定制版（160字内，点出候选人具体亮点与岗位契合点，避免群发感）
要求：直接输出最终的两个版本触达话术，禁止输出思考分析过程。

${confidentialMasked ? '⚠️ 重要保密红线：该客户需求要求保密/脱敏，请绝对不要透露客户具体公司名称，统一用「某头部央企核心研究院/集团」替代！' : ''}

候选人信息：
姓名：${candName}
学历院校：${candDegree} · ${candUniversity}（${candTags}）
当前：${candCurrent}
核心亮点：${candHighlights}

${targetSection}`;

  return { prompt, confidentialMasked };
}

export async function generateOutreachMessage(candidateId: number, demandId?: number): Promise<{
  content: string;
  confidentialMasked: boolean;
}> {
  const { prompt, confidentialMasked } = buildOutreachPrompt(candidateId, demandId);
  const res = await callLLM({
    messages: [
      {
        role: 'system',
        content: '你是资深、专业的猎头顾问，文风克制真诚，避免夸张表述，不堆砌感叹号和 Emoji。直接输出最终结果，禁止输出思考分析过程。',
      },
      { role: 'user', content: prompt },
    ],
    temperature: 0.5,
    maxTokens: 4096,
    scene: 'outreach',
  });

  return { content: res.content, confidentialMasked };
}

export async function streamOutreachMessage(
  candidateId: number,
  demandId: number | undefined,
  callbacks: {
    signal?: AbortSignal;
    onMeta: (meta: { confidentialMasked: boolean }) => void;
    onThinking: () => void;
    onChunk: (chunk: string) => void;
  }
) {
  const { prompt, confidentialMasked } = buildOutreachPrompt(candidateId, demandId);
  callbacks.onMeta({ confidentialMasked });
  return callLLMStream({
    messages: [
      {
        role: 'system',
        content: '你是资深、专业的猎头顾问，文风克制真诚，避免夸张表述，不堆砌感叹号和 Emoji。直接输出最终结果，禁止输出思考分析过程。',
      },
      { role: 'user', content: prompt },
    ],
    temperature: 0.5,
    maxTokens: 4096,
    scene: 'outreach',
    signal: callbacks.signal,
    onThinking: callbacks.onThinking,
    onChunk: callbacks.onChunk,
  });
}

export function buildReportPrompt(candidateId: number, demandId: number): {
  prompt: string;
  noAiCommentWarning: boolean;
} {
  const candidate = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as any;
  const demand = db
    .prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL')
    .get(demandId) as any;
  if (!candidate || !demand) throw new Error('候选人或客户需求不存在');

  const activities = db
    .prepare(
      'SELECT content, created_at FROM candidate_activities WHERE candidate_id = ? ORDER BY created_at DESC, id DESC LIMIT 8'
    )
    .all(candidateId) as Array<{ content: string; created_at: string }>;

  const noAiCommentWarning = Boolean(demand.no_ai_comment);
  const effectiveAge = computeEffectiveAge(candidate.age, candidate.birth_year);
  const demandDocSnippet = clip(demand.doc_summary, 600);
  const workText = formatWorkExperienceText(candidate.work_experience);
  const projectText = formatProjectExperienceText(candidate.project_experience);
  const researchText = formatResearchExperienceText(candidate.research_experience);
  const pubList = parseJsonArray(candidate.publications);
  const certList = parseJsonArray(candidate.certificates);
  const langList = parseJsonArray(candidate.languages);
  const structuredExperienceText = [
    workText ? `工作经历：\n${workText}` : '',
    projectText ? `项目经历：\n${projectText}` : '',
    researchText ? `科研经历：\n${researchText}` : '',
    pubList.length ? `论文成果：\n${pubList.join('\n')}` : '',
    certList.length ? `资格证书：${certList.join('、')}` : '',
    langList.length ? `语言能力：${langList.join('、')}` : '',
  ]
    .filter(Boolean)
    .join('\n');
  const resumeExcerpt = clip(
    structuredExperienceText
      ? `${structuredExperienceText}\n简历原文节选：\n${candidate.raw_resume_text || ''}`
      : candidate.raw_resume_text,
    2500
  );
  const activitiesText = activities
    .map((a) => `[${a.created_at}] ${clip(a.content, 260)}`)
    .join('\n');

  const prompt = `请严格按照【中智 CIIC 推荐候选人报告】标准模板结构，为以下候选人生成一份专业、客观的推荐报告（Markdown 格式），用于直接交付客户或导出为中智标准 Word 报告。
要求：直接输出最终推荐报告正文，禁止输出思考分析过程，严禁编造简历中不存在的经历、论文或奖项。
${
  noAiCommentWarning
    ? '⚠️ 特别注意：该客户明确要求「评述部分不可AI生成，只写候选人自评内容」。请将【候选人简评】留白并用占位符标注「[请填入候选人原始自评，本客户禁止AI撰写评述]」，其余客观信息正常整理。'
    : ''
}

请严格按以下章节标题与格式输出：

推荐方向：${clip(demand.job_title || demand.directions || '核心技术方向', 40)}
出生年月：${candidate.birth_year ? `${candidate.birth_year}年` : '待补充'}
来源国家/地区：根据候选人当前所在/留学国家或城市填写（如 英国 / 美国 / 中国北京）

## 候选人简评
${
  noAiCommentWarning
    ? '[请填入候选人原始自评，本客户禁止AI撰写评述]'
    : `1. **教育背景**：概括最高学历及本硕博院校（标注 QS/985/211 属性）、专业及核心研究方向与擅长领域。
2. **工作背景**：概括核心科研/产业工作经历、主导研发或工程实践成果及团队/学术服务经验。
3. **技术擅长**：分点概括熟练掌握的编程语言、工具平台、算法/工程方法及专业领域技能。
4. **科研情况**：概括奖学金、竞赛获奖、论文发表、专利或审稿人等学术/技术荣誉（如无科研经历则概括核心项目业绩）。`
}

## 个人信息
籍贯：待补充
婚育状况：待补充
政治面貌：待补充
期望地点：${clip(candidate.location, 40) || '待确认'}
目前薪酬：待确认
期望薪酬：${clip(candidate.expected_salary_text, 60) || '薪酬可谈'}
看新机会原因：结合沟通记录或客观情况填写（如：寻求国内高层次研发平台与发展机会）

## 教育背景
按时间倒序逐行输出，每行格式：\`起始年 - 结束年 | 学校名称 (QS/985/211属性) / 专业 / 学历\`

## 工作履历
按时间倒序输出每段工作/博后/研究助理经历（无工作经历可略去本节）：
### 起始时间 - 结束时间 | 公司/机构名称 | 职位
工作内容：
1. ...
2. ...

## 项目经历
按时间倒序输出核心项目/课题经历（无则结合简历提炼）：
### 起始时间 - 结束时间 | 机构/公司名称 | 项目名称
项目描述：一句话概括项目背景与目标。
项目内容：
1. ...
2. ...

## 论文
（仅当简历中有论文/专利/谷歌学术信息时输出，无则省略本节）

## 学术服务
（仅当简历中有审稿人/会议组织/助教等学术服务时输出，无则省略本节）

## 荣誉与奖励
（仅当简历中有奖学金/竞赛获奖/荣誉称号时输出，无则省略本节）

客户需求：
${clip(`${demand.group_name || ''} - ${demand.company_name || ''}`, 120)}（${clip(demand.location, 60)}）
岗位：${clip(demand.job_title, 80)}
方向：${clip(demand.directions, 300)}
职责：${clip(demand.job_responsibilities, 300)}
要求：${clip(demand.requirements, 400)}
备注：${clip(demand.notes, 300)}${demandDocSnippet ? `\n附件要点：${demandDocSnippet}` : ''}

候选人档案：
姓名：${clip(candidate.name, 60)} | 性别：${clip(candidate.gender, 20)} | 年龄：${effectiveAge ?? '未知'} | 出生年份：${candidate.birth_year ?? '未知'}
学历：${clip(candidate.highest_degree, 30)} | 院校：${clip(candidate.university, 80)}（${parseJsonArray(candidate.school_tags).slice(0, 6).join('、')}）
工作年限：${candidate.work_years ?? '未知'}年 | 海外经历：${candidate.overseas_years ?? '未知'}年
期望薪酬：${clip(candidate.expected_salary_text, 80) || '薪酬可谈'}
当前任职：${clip(`${candidate.current_company || ''} ${candidate.current_title || ''}`, 120)}
简历摘要：${clip(candidate.summary, 600)}
简历原文节选：${resumeExcerpt}
近期沟通记录：${activitiesText}`;

  return { prompt, noAiCommentWarning };
}

export async function generateRecommendationReport(candidateId: number, demandId: number): Promise<{
  content: string;
  noAiCommentWarning: boolean;
}> {
  const { prompt, noAiCommentWarning } = buildReportPrompt(candidateId, demandId);
  const res = await callLLM({
    messages: [
      {
        role: 'system',
        content: '你是顶级猎头交付顾问，撰写客观、精准、结构清晰的推荐报告，严禁编造简历中不存在的经历。直接输出最终结果，禁止输出思考分析过程。',
      },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
    maxTokens: 6144,
    scene: 'report',
  });

  return { content: res.content, noAiCommentWarning };
}

export async function streamRecommendationReport(
  candidateId: number,
  demandId: number,
  callbacks: {
    signal?: AbortSignal;
    onMeta: (meta: { noAiCommentWarning: boolean }) => void;
    onThinking: () => void;
    onChunk: (chunk: string) => void;
  }
) {
  const { prompt, noAiCommentWarning } = buildReportPrompt(candidateId, demandId);
  callbacks.onMeta({ noAiCommentWarning });
  return callLLMStream({
    messages: [
      {
        role: 'system',
        content: '你是顶级猎头交付顾问，撰写客观、精准、结构清晰的推荐报告，严禁编造简历中不存在的经历。直接输出最终结果，禁止输出思考分析过程。',
      },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
    maxTokens: 6144,
    scene: 'report',
    signal: callbacks.signal,
    onThinking: callbacks.onThinking,
    onChunk: callbacks.onChunk,
  });
}

export interface FastDemandMatchItem {
  demand_id: number;
  company_name: string;
  group_name: string;
  category: string;
  priority: string;
  location: string;
  directions: string;
  direction: string;
  score: number;
  hardPass: boolean;
  hardFails: string[];
  reasons: string[];
  is_confidential: boolean;
  no_ai_comment: boolean;
  alreadyRecommendedStage: string | null;
}

/**
 * Fast, synchronous (<100ms, zero LLM) demand matching for a candidate profile.
 * Used by both Chrome Extension Radar and background pre-match alerts.
 */
export function fastMatchDemandsForCandidate(
  candidateLike: Record<string, any>,
  options?: { limit?: number; excludeRecommended?: boolean; candidateId?: number | null }
): FastDemandMatchItem[] {
  const limit = options?.limit ?? 3;
  const excludeRecommended = Boolean(options?.excludeRecommended);
  const candidateId = options?.candidateId ?? (candidateLike.id ? Number(candidateLike.id) : null);

  const activeDemands = db
    .prepare(
      `SELECT * FROM demands WHERE deleted_at IS NULL AND priority != '已停止'
       ORDER BY CASE priority WHEN '重点关注' THEN 1 WHEN '佛系推进' THEN 2 ELSE 3 END, id ASC`
    )
    .all() as any[];

  if (activeDemands.length === 0) return [];

  const recStageByDemand = new Map<number, string>();
  if (candidateId) {
    const existingRecs = db
      .prepare('SELECT demand_id, stage FROM recommendations WHERE candidate_id = ?')
      .all(candidateId) as Array<{ demand_id: number; stage: string }>;
    for (const r of existingRecs) recStageByDemand.set(r.demand_id, r.stage);
  }

  const eligibleDemands = activeDemands.filter((d) => {
    const stage = recStageByDemand.get(d.id);
    if (excludeRecommended && stage && EXCLUDED_REC_STAGES.has(stage)) return false;
    return true;
  });

  if (eligibleDemands.length === 0) return [];

  const candQueryText = [
    candidateLike.current_title,
    candidateLike.current_company,
    parseJsonArray(candidateLike.skills).join(' '),
    candidateLike.summary,
    formatWorkExperienceText(candidateLike.work_experience),
    formatProjectExperienceText(candidateLike.project_experience),
    String(candidateLike.raw_resume_text || '').slice(0, 1200),
  ]
    .filter(Boolean)
    .join(' ');
  const eligibleIds = new Set<number>(eligibleDemands.map((d) => d.id));
  const hybridScores = computeHybridRecallScores('candidate', candidateId, candQueryText, 'demand', eligibleIds);

  const scored = eligibleDemands.map((d) => {
    const hard = evaluateHardRules(candidateLike, d);
    const kwScore = computeLocalKeywordScore(candidateLike, d);
    const hybridEntry = hybridScores.get(d.id);
    const retrievalScore = hybridEntry
      ? hybridEntry.vectorScore !== null
        ? Math.round(kwScore * 0.4 + hybridEntry.ftsScore * 0.25 + hybridEntry.vectorScore * 0.35)
        : Math.round(kwScore * 0.65 + hybridEntry.ftsScore * 0.35)
      : kwScore;
    const priorityBoost = d.priority === '重点关注' ? 8 : 0;
    const score = Math.max(10, Math.min(99, retrievalScore + hard.ruleBonus + priorityBoost - (hard.hardPass ? 0 : 28)));

    const hardFails = hard.checks.filter((c) => c.status === 'fail').map((c) => `${c.label}：${c.detail}`);
    const reasons: string[] = [];
    for (const c of hard.checks) {
      if (c.status === 'pass') reasons.push(`${c.label}(${c.detail})`);
    }
    if (hybridEntry && hybridEntry.vectorScore !== null && hybridEntry.vectorScore >= 55) {
      reasons.push(`语义向量契合 ${hybridEntry.vectorScore}%`);
    } else if (kwScore >= 55 || (hybridEntry && hybridEntry.ftsScore >= 55)) {
      reasons.push(`技术方向高度契合`);
    }
    if (d.priority === '重点关注') {
      reasons.push('重点关注缺口岗');
    }

    return {
      demand_id: d.id,
      company_name: d.company_name,
      group_name: d.group_name || '',
      category: d.category,
      priority: d.priority,
      location: d.location || '',
      directions: d.directions || '',
      direction: d.directions || '',
      score,
      hardPass: hard.hardPass,
      hardFails,
      reasons: reasons.slice(0, 4),
      is_confidential: Boolean(d.is_confidential),
      no_ai_comment: Boolean(d.no_ai_comment),
      alreadyRecommendedStage: recStageByDemand.get(d.id) || null,
    };
  });

  scored.sort((a, b) => {
    if (a.hardPass !== b.hardPass) return a.hardPass ? -1 : 1;
    if (b.score !== a.score) return b.score - a.score;
    return a.priority === '重点关注' ? -1 : 1;
  });

  return scored.slice(0, limit);
}

/**
 * Background pre-match for a newly created candidate.
 * Writes Top 3 high-score (>= 80, hardPass, not already recommended) pairs into match_alerts.
 */
export function runPreMatchForCandidate(candidateId: number, threshold = 80): number {
  const candidate = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as any;
  if (!candidate || candidate.status === '暂不考虑') return 0;

  const matches = fastMatchDemandsForCandidate(candidate, {
    limit: 6,
    excludeRecommended: true,
    candidateId,
  });

  const qualified = matches.filter((m) => m.hardPass && m.score >= threshold && !m.alreadyRecommendedStage).slice(0, 3);
  if (qualified.length === 0) return 0;

  const stmt = db.prepare(`
    INSERT INTO match_alerts (candidate_id, demand_id, score, reasons, trigger_source, is_read, created_at)
    VALUES (?, ?, ?, ?, 'candidate_created', 0, datetime('now', 'localtime'))
    ON CONFLICT(candidate_id, demand_id) DO UPDATE SET
      score = CASE WHEN excluded.score > match_alerts.score THEN excluded.score ELSE match_alerts.score END,
      reasons = excluded.reasons
  `);

  let inserted = 0;
  for (const m of qualified) {
    stmt.run(candidateId, m.demand_id, m.score, JSON.stringify(m.reasons));
    inserted++;
  }
  return inserted;
}

/**
 * Background pre-match for a newly created priority demand.
 * Writes Top 3 high-score (>= 80, hardPass, not already recommended) pairs into match_alerts.
 */
export function runPreMatchForDemand(demandId: number, threshold = 80): number {
  const demand = db
    .prepare("SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL AND priority = '重点关注'")
    .get(demandId) as any;
  if (!demand) return 0;

  const candidates = db
    .prepare("SELECT * FROM candidates WHERE deleted_at IS NULL AND status != '暂不考虑' ORDER BY updated_at DESC")
    .all() as any[];
  if (candidates.length === 0) return 0;

  const existingRecs = db
    .prepare('SELECT candidate_id, stage FROM recommendations WHERE demand_id = ?')
    .all(demandId) as Array<{ candidate_id: number; stage: string }>;
  const excludedCandIds = new Set<number>(
    existingRecs.filter((r) => EXCLUDED_REC_STAGES.has(r.stage)).map((r) => r.candidate_id)
  );

  const eligible = candidates.filter((c) => !excludedCandIds.has(c.id));
  if (eligible.length === 0) return 0;

  const demandQueryText = [demand.directions, demand.requirements, demand.doc_summary, demand.company_name]
    .filter(Boolean)
    .join(' ');
  const eligibleIds = new Set<number>(eligible.map((c) => c.id));
  const hybridScores = computeHybridRecallScores('demand', demandId, demandQueryText, 'candidate', eligibleIds);

  const scored = eligible.map((c) => {
    const hard = evaluateHardRules(c, demand);
    const kwScore = computeLocalKeywordScore(c, demand);
    const hybridEntry = hybridScores.get(c.id);
    const retrievalScore = hybridEntry
      ? hybridEntry.vectorScore !== null
        ? Math.round(kwScore * 0.4 + hybridEntry.ftsScore * 0.25 + hybridEntry.vectorScore * 0.35)
        : Math.round(kwScore * 0.65 + hybridEntry.ftsScore * 0.35)
      : kwScore;
    const priorityBoost = 8; // 重点关注
    const score = Math.max(10, Math.min(99, retrievalScore + hard.ruleBonus + priorityBoost - (hard.hardPass ? 0 : 28)));
    const reasons = hard.checks.filter((ch) => ch.status === 'pass').map((ch) => `${ch.label}(${ch.detail})`);
    if (kwScore >= 55 || (hybridEntry && hybridEntry.ftsScore >= 55)) {
      reasons.push('技术方向高度契合');
    }
    return { candidateId: c.id, score, hardPass: hard.hardPass, reasons: reasons.slice(0, 4) };
  });

  const qualified = scored
    .filter((s) => s.hardPass && s.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  const stmt = db.prepare(`
    INSERT INTO match_alerts (candidate_id, demand_id, score, reasons, trigger_source, is_read, created_at)
    VALUES (?, ?, ?, ?, 'demand_created', 0, datetime('now', 'localtime'))
    ON CONFLICT(candidate_id, demand_id) DO UPDATE SET
      score = CASE WHEN excluded.score > match_alerts.score THEN excluded.score ELSE match_alerts.score END,
      reasons = excluded.reasons
  `);

  let inserted = 0;
  for (const item of qualified) {
    stmt.run(item.candidateId, demandId, item.score, JSON.stringify(item.reasons));
    inserted++;
  }
  return inserted;
}

export function triggerPreMatchForCandidateAsync(candidateId: number): void {
  setImmediate(() => {
    try {
      runPreMatchForCandidate(candidateId);
      void upsertEntityEmbedding('candidate', candidateId).catch(() => {});
    } catch {
      // Never crash background hook
    }
  });
}

export function triggerPreMatchForDemandAsync(demandId: number): void {
  setImmediate(() => {
    try {
      runPreMatchForDemand(demandId);
      void upsertEntityEmbedding('demand', demandId).catch(() => {});
    } catch {
      // Never crash background hook
    }
  });
}

export function buildLocalOutreachTemplate(candidateId: number, demandId?: number): {
  content: string;
  confidentialMasked: boolean;
  noAiComment: boolean;
} {
  const candidate = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as any;
  if (!candidate) throw new Error('未找到候选人');

  const demand = demandId
    ? (db.prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL').get(demandId) as any)
    : null;
  const confidentialMasked = Boolean(demand?.is_confidential);
  const noAiComment = Boolean(demand?.no_ai_comment);

  const targetOrg = !demand
    ? '头部央国企核心研发平台'
    : confidentialMasked
      ? '某头部央企核心研究院（客户保密脱敏）'
      : `${demand.group_name ? demand.group_name + '旗下' : ''}${demand.company_name}`;
  const direction = demand?.directions ? clip(demand.directions, 40) : '高层次技术研发方向';
  const loc = demand?.location ? `（${demand.location}）` : '';
  const candHighlight = [candidate.highest_degree, candidate.university, candidate.current_title]
    .filter(Boolean)
    .join(' · ');

  const script = `【简短打招呼版】
${candidate.name}您好，关注到您在${candHighlight || '相关技术领域'}的积累非常扎实。目前受${targetOrg}委托，重点寻访「${direction}」方向专家${loc}，平台与激励均有竞争力，方便加微信或简单聊几分钟吗？

【深度定制版】
${candidate.name}您好，冒昧打扰。看到您的背景（${candHighlight || '核心科研与工程履历'}），与我们正在推进的${targetOrg}${loc}「${direction}」核心岗位高度契合。该项目目前由集团重点投入，待遇和科研资源支持力度较大。如果您近期对新平台或专项引进机会保持开放，非常期待与您电话沟通 10 分钟，介绍更详细的业务方向。`;

  return { content: script, confidentialMasked, noAiComment };
}
