import { db } from '../db/database.js';
import { callLLM, callLLMJson, callLLMStream, getActiveProvider } from './llm.js';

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
}

const DEGREE_RANK: Record<string, number> = {
  本科: 1,
  硕士: 2,
  博士: 3,
  博士后: 4,
};

function parseJsonArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String);
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function evaluateHardRules(candidate: any, demand: any): {
  checks: HardCheckItem[];
  hardPass: boolean;
  ruleBonus: number;
} {
  const checks: HardCheckItem[] = [];
  let hasFail = false;
  let ruleBonus = 0;

  // 1. Age check
  if (demand.max_age && candidate.age) {
    if (candidate.age <= demand.max_age) {
      checks.push({ label: '年龄红线', status: 'pass', detail: `${candidate.age}岁 ≤ ${demand.max_age}岁` });
      ruleBonus += 8;
    } else if (candidate.age <= demand.max_age + 2) {
      checks.push({ label: '年龄擦边', status: 'warn', detail: `${candidate.age}岁，略超 ${demand.max_age}岁要求` });
    } else {
      checks.push({ label: '年龄超限', status: 'fail', detail: `${candidate.age}岁 > ${demand.max_age}岁红线` });
      hasFail = true;
    }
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

  // 3. School tags check (QS50/100/200, 985, 211)
  const schoolReq = String(demand.school_requirement || '');
  const candTags = parseJsonArray(candidate.school_tags);
  if (schoolReq) {
    const reqUpper = schoolReq.toUpperCase();
    let matched = true;
    if (reqUpper.includes('QS前50') || reqUpper.includes('QS50')) {
      matched = candTags.includes('QS50');
    } else if (reqUpper.includes('QS前100') || reqUpper.includes('QS100')) {
      matched = candTags.includes('QS50') || candTags.includes('QS100');
    } else if (reqUpper.includes('QS前200') || reqUpper.includes('QS200')) {
      matched = candTags.includes('QS50') || candTags.includes('QS100') || candTags.includes('QS200');
    } else if (reqUpper.includes('985')) {
      matched = candTags.includes('985') || candTags.includes('C9');
    } else if (reqUpper.includes('211')) {
      matched = candTags.includes('211') || candTags.includes('985') || candTags.includes('C9');
    }

    if (matched) {
      checks.push({ label: '院校属性', status: 'pass', detail: `命中 ${schoolReq}` });
      ruleBonus += 10;
    } else if (candTags.length === 0) {
      checks.push({ label: '院校待核', status: 'warn', detail: `要求 ${schoolReq}，候选人院校标签未补全` });
    } else {
      checks.push({ label: '院校不符', status: 'warn', detail: `要求 ${schoolReq}，当前为 ${candTags.join('/')}` });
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

  // 5. Salary budget check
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

  // 6. Special talent type check (CC / BSH / 应届博士)
  if (demand.category === 'special') {
    const candTypes = parseJsonArray(candidate.talent_types);
    const demandTypes: string[] = [];
    if (demand.talent_cc) demandTypes.push('CC');
    if (demand.talent_bsh) demandTypes.push('BSH');
    if (demand.talent_phd) demandTypes.push('应届博士');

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

function computeLocalKeywordScore(candidate: any, demand: any): number {
  const skills = parseJsonArray(candidate.skills);
  const candBag = `${candidate.summary || ''} ${candidate.current_title || ''} ${skills.join(' ')} ${candidate.raw_resume_text || ''}`.toLowerCase();
  const demandText = `${demand.directions || ''} ${demand.requirements || ''} ${demand.doc_summary || ''}`.toLowerCase();

  const tokens = demandText
    .split(/[\s,，、；;。:：()（）/\\|\-\n]+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);

  const uniqueTokens = Array.from(new Set(tokens));
  if (uniqueTokens.length === 0) return 35;

  let hits = 0;
  for (const tk of uniqueTokens) {
    if (candBag.includes(tk)) hits++;
  }

  const ratio = hits / Math.min(uniqueTokens.length, 10);
  return Math.min(92, Math.round(35 + ratio * 55));
}

function clip(s: unknown, max: number): string {
  const clean = String(s || '').replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max) + '…' : clean;
}

export async function matchDemandsForCandidate(candidateId: number): Promise<{
  mode: 'ai' | 'local_rules';
  providerName?: string;
  latencyMs?: number;
  scannedCount: number;
  results: MatchResultItem[];
}> {
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId) as any;
  if (!candidate) throw new Error('未找到该候选人');

  const activeDemands = db
    .prepare(`SELECT * FROM demands WHERE priority != '已停止' ORDER BY CASE priority WHEN '重点关注' THEN 1 WHEN '佛系推进' THEN 2 ELSE 3 END, id ASC`)
    .all() as any[];

  if (activeDemands.length === 0) {
    return { mode: 'local_rules', scannedCount: 0, results: [] };
  }

  // Evaluate deterministic hard rules for every active demand
  const evaluated = activeDemands.map((d) => {
    const hard = evaluateHardRules(candidate, d);
    const kwScore = computeLocalKeywordScore(candidate, d);
    const priorityBoost = d.priority === '重点关注' ? 6 : 0;
    const localScore = Math.max(10, Math.min(98, kwScore + hard.ruleBonus + priorityBoost - (hard.hardPass ? 0 : 25)));
    return { demand: d, hard, localScore };
  });

  // Keep hard-pass demands first so semantic scan covers virtually the whole active ledger (up to 60 compact lines)
  const hardPassList = evaluated.filter((e) => e.hard.hardPass);
  const hardFailList = evaluated.filter((e) => !e.hard.hardPass).sort((a, b) => b.localScore - a.localScore);
  const scanPool = [...hardPassList, ...hardFailList].slice(0, 60);

  const provider = getActiveProvider('text');
  if (!provider) {
    const fallback = [...evaluated].sort((a, b) => b.localScore - a.localScore).slice(0, 10);
    return {
      mode: 'local_rules',
      scannedCount: evaluated.length,
      results: fallback.map((item) =>
        buildMatchItem(
          candidate,
          item.demand,
          item.hard,
          item.localScore,
          '基于硬门槛与关键词规则匹配（配置模型 API Key 后可开启深度语义匹配）',
          []
        )
      ),
    };
  }

  // Ultra-compact candidate profile (only 6 essential dimensions, zero PII/noise)
  const schoolTags = parseJsonArray(candidate.school_tags);
  const skills = parseJsonArray(candidate.skills).slice(0, 8);
  const talentTypes = parseJsonArray(candidate.talent_types);
  const candLine = [
    `学历院校: ${candidate.highest_degree || '未知'} | ${candidate.university || '未知'}${schoolTags.length ? ` [${schoolTags.join(',')}]` : ''}`,
    `年限年龄: ${candidate.age ?? '?'}岁 | 工作${candidate.work_years ?? '?'}年(海外${candidate.overseas_years ?? 0}年) | 期望${candidate.expected_salary_text || `${candidate.expected_salary_min ?? '?'}~${candidate.expected_salary_max ?? '?'}W`}`,
    talentTypes.length ? `专项类型: ${talentTypes.join('/')}` : '',
    `现职: ${clip(`${candidate.current_company || ''} ${candidate.current_title || ''}`, 50) || '未知'}`,
    skills.length ? `方向词: ${skills.join('、')}` : '',
    `亮点: ${clip(candidate.summary, 110) || '无'}`,
  ]
    .filter(Boolean)
    .join('\n');

  // Ultra-compact pipe-delimited demand lines (saves ~60% tokens vs pretty JSON)
  const demandLines = scanPool
    .map(({ demand, hard }) => {
      const spTypes =
        demand.category === 'special'
          ? [demand.talent_cc ? 'CC' : '', demand.talent_bsh ? 'BSH' : '', demand.talent_phd ? '博士' : '']
              .filter(Boolean)
              .join('/')
          : '非专项';
      const hardSummary =
        hard.checks.length === 0
          ? '无硬卡'
          : hard.checks.map((c) => `${c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗'}${c.label}`).join(',');
      const noteSnippet = clip(demand.notes || demand.doc_summary, 65);
      return `${demand.id}|${demand.group_name ? demand.group_name + '-' : ''}${demand.company_name}(${spTypes})|${clip(demand.location, 15)}|${clip(demand.directions, 100)}|${clip(demand.requirements, 80)}|${noteSnippet}|${hardSummary}`;
    })
    .join('\n');

  const prompt = `你是资深央国企高层次人才猎头。根据候选人画像，从下方客户需求中做深度语义匹配，选出最契合的 Top 8（实现一鱼多吃）。
要求：只输出合法 JSON 数组，不要多余解释；每条 reason 35~65 字，risks 最多 2 条简短提醒。
输出格式：[{"demand_id":数字,"score":0-100整数,"reason":"契合亮点","risks":["风险点"]}]

【候选人】
${candLine}

【客户需求列表（格式：ID|单位(类型)|地点|方向|要求|备注雷区|硬门槛）】
${demandLines}`;

  const { data: aiList, providerName, latencyMs } = await callLLMJson<
    Array<{ demand_id: number; score: number; reason: string; risks?: string[] }>
  >({
    messages: [
      { role: 'system', content: '你是专业猎头语义匹配引擎，只输出严格合法的紧凑 JSON 数组。' },
      { role: 'user', content: prompt },
    ],
    mode: 'text',
    temperature: 0.2,
  });

  const poolMap = new Map(scanPool.map((s) => [s.demand.id, s]));
  const results: MatchResultItem[] = [];

  for (const item of Array.isArray(aiList) ? aiList : []) {
    const found = poolMap.get(Number(item.demand_id));
    if (!found) continue;
    results.push(
      buildMatchItem(
        candidate,
        found.demand,
        found.hard,
        Math.max(0, Math.min(100, Math.round(Number(item.score) || found.localScore))),
        String(item.reason || ''),
        Array.isArray(item.risks) ? item.risks.map(String) : []
      )
    );
  }

  results.sort((a, b) => b.score - a.score);
  return { mode: 'ai', providerName, latencyMs, scannedCount: scanPool.length, results };
}

export async function matchCandidatesForDemand(demandId: number): Promise<{
  mode: 'ai' | 'local_rules';
  providerName?: string;
  latencyMs?: number;
  scannedCount: number;
  results: MatchResultItem[];
}> {
  const demand = db.prepare('SELECT * FROM demands WHERE id = ?').get(demandId) as any;
  if (!demand) throw new Error('未找到该客户需求');

  const candidates = db.prepare(`SELECT * FROM candidates WHERE status != '暂不考虑' ORDER BY updated_at DESC`).all() as any[];
  if (candidates.length === 0) {
    return { mode: 'local_rules', scannedCount: 0, results: [] };
  }

  const evaluated = candidates.map((c) => {
    const hard = evaluateHardRules(c, demand);
    const kwScore = computeLocalKeywordScore(c, demand);
    const localScore = Math.max(10, Math.min(98, kwScore + hard.ruleBonus - (hard.hardPass ? 0 : 25)));
    return { candidate: c, hard, localScore };
  });

  const hardPassList = evaluated.filter((e) => e.hard.hardPass);
  const hardFailList = evaluated.filter((e) => !e.hard.hardPass).sort((a, b) => b.localScore - a.localScore);
  const scanPool = [...hardPassList, ...hardFailList].slice(0, 45);

  const provider = getActiveProvider('text');
  if (!provider) {
    const fallback = [...evaluated].sort((a, b) => b.localScore - a.localScore).slice(0, 10);
    return {
      mode: 'local_rules',
      scannedCount: evaluated.length,
      results: fallback.map((item) =>
        buildMatchItem(
          item.candidate,
          demand,
          item.hard,
          item.localScore,
          '基于硬门槛与关键词规则匹配（配置模型 API Key 后可开启深度语义匹配）',
          []
        )
      ),
    };
  }

  const candLines = scanPool
    .map(({ candidate, hard }) => {
      const tags = parseJsonArray(candidate.school_tags);
      const skills = parseJsonArray(candidate.skills).slice(0, 6);
      const hardSummary =
        hard.checks.length === 0
          ? '无硬卡'
          : hard.checks.map((c) => `${c.status === 'pass' ? '✓' : c.status === 'warn' ? '!' : '✗'}${c.label}`).join(',');
      return `${candidate.id}|${candidate.highest_degree || '?'}·${clip(candidate.university, 28)}${tags.length ? `[${tags.join(',')}]` : ''}|${candidate.age ?? '?'}岁/${candidate.work_years ?? '?'}年(海${candidate.overseas_years ?? 0})/${candidate.expected_salary_text || '?'}|${clip(`${candidate.current_company || ''} ${candidate.current_title || ''}`, 35)}|${skills.join('、')}|${clip(candidate.summary, 90)}|${hardSummary}`;
    })
    .join('\n');

  const prompt = `你是资深央国企高层次人才猎头。请为以下客户需求，从人才库中做深度语义匹配，挑出最契合的 Top 8 位候选人。
要求：只输出合法 JSON 数组；每条 reason 35~65 字，risks 最多 2 条简短提醒。
输出格式：[{"candidate_id":数字,"score":0-100整数,"reason":"契合理由","risks":["需确认项"]}]

【客户需求】
单位：${demand.group_name ? demand.group_name + '-' : ''}${demand.company_name}（${demand.location || '地点不限'}）
方向：${clip(demand.directions, 180)}
要求：${clip(demand.requirements, 160)}
备注：${clip(demand.notes, 100)}
${demand.doc_summary ? `附件要点：${clip(demand.doc_summary, 240)}` : ''}

【候选人列表（格式：ID|学历院校[属性]|年龄/年限/薪资|现职|技能|亮点|硬门槛）】
${candLines}`;

  const { data: aiList, providerName, latencyMs } = await callLLMJson<
    Array<{ candidate_id: number; score: number; reason: string; risks?: string[] }>
  >({
    messages: [
      { role: 'system', content: '你是专业猎头语义匹配引擎，只输出严格合法的紧凑 JSON 数组。' },
      { role: 'user', content: prompt },
    ],
    mode: 'text',
    temperature: 0.2,
  });

  const poolMap = new Map(scanPool.map((s) => [s.candidate.id, s]));
  const results: MatchResultItem[] = [];

  for (const item of Array.isArray(aiList) ? aiList : []) {
    const found = poolMap.get(Number(item.candidate_id));
    if (!found) continue;
    results.push(
      buildMatchItem(
        found.candidate,
        demand,
        found.hard,
        Math.max(0, Math.min(100, Math.round(Number(item.score) || found.localScore))),
        String(item.reason || ''),
        Array.isArray(item.risks) ? item.risks.map(String) : []
      )
    );
  }

  results.sort((a, b) => b.score - a.score);
  return { mode: 'ai', providerName, latencyMs, scannedCount: scanPool.length, results };
}

function buildMatchItem(
  candidate: any,
  demand: any,
  hard: { checks: HardCheckItem[]; hardPass: boolean },
  score: number,
  reason: string,
  risks: string[]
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
  };
}

export function buildOutreachPrompt(candidateId: number, demandId?: number): {
  prompt: string;
  confidentialMasked: boolean;
} {
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId) as any;
  if (!candidate) throw new Error('未找到候选人');

  const demand = demandId ? (db.prepare('SELECT * FROM demands WHERE id = ?').get(demandId) as any) : null;
  const confidentialMasked = Boolean(demand?.is_confidential);

  const prompt = `请你以资深高层次人才猎头顾问的口吻，给以下候选人写 2 个版本的破冰私信（适合 BOSS直聘 / 猎聘 / 领英 / 微信）：
- 版本一：简短专业版（80字内，适合招聘平台首次打招呼）
- 版本二：深度定制版（160字内，点出候选人具体亮点与岗位契合点，不像群发）

${confidentialMasked ? '⚠️ 重要保密红线：该客户需求要求保密/脱敏，请绝对不要透露客户具体公司名称，统一用「某头部央企核心研究院/集团」替代！' : ''}

候选人信息：
姓名：${candidate.name}
学历院校：${candidate.highest_degree} · ${candidate.university}（${parseJsonArray(candidate.school_tags).join('/')}）
当前：${candidate.current_company} ${candidate.current_title}
核心亮点：${candidate.summary}

${
  demand
    ? `目标机会：
单位：${confidentialMasked ? '（已脱敏，某头部央企/科研机构）' : `${demand.group_name} ${demand.company_name}`}
方向：${demand.directions}
地点：${demand.location}
要求与亮点：${demand.requirements} ${demand.notes}`
    : '目标机会：头部央国企高层次人才引进专项机会'
}`;

  return { prompt, confidentialMasked };
}

export async function generateOutreachMessage(candidateId: number, demandId?: number): Promise<{
  content: string;
  confidentialMasked: boolean;
}> {
  const { prompt, confidentialMasked } = buildOutreachPrompt(candidateId, demandId);
  const res = await callLLM({
    messages: [
      { role: 'system', content: '你是高情商、极专业的猎头顾问，文风克制真诚，绝不油腻，不堆砌感叹号和Emoji。' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.5,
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
      { role: 'system', content: '你是高情商、极专业的猎头顾问，文风克制真诚，绝不油腻，不堆砌感叹号和Emoji。' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.5,
    signal: callbacks.signal,
    onThinking: callbacks.onThinking,
    onChunk: callbacks.onChunk,
  });
}

export function buildReportPrompt(candidateId: number, demandId: number): {
  prompt: string;
  noAiCommentWarning: boolean;
} {
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(candidateId) as any;
  const demand = db.prepare('SELECT * FROM demands WHERE id = ?').get(demandId) as any;
  if (!candidate || !demand) throw new Error('候选人或客户需求不存在');

  const activities = db
    .prepare('SELECT content, created_at FROM candidate_activities WHERE candidate_id = ? ORDER BY created_at DESC LIMIT 8')
    .all(candidateId) as Array<{ content: string; created_at: string }>;

  const noAiCommentWarning = Boolean(demand.no_ai_comment);

  const prompt = `请为以下候选人生成一份专业的《候选人推荐报告》（Markdown 格式），用于推荐给客户对接人。
${
  noAiCommentWarning
    ? '⚠️ 特别注意：该客户明确要求「评述部分不可AI生成，只写候选人自评内容」。请将【顾问评述】板块留空并用占位符标注「[请填入候选人原始自评，本客户禁止AI撰写评述]」，其余客观信息正常整理。'
    : ''
}

报告结构：
1. 基本信息一览（姓名、性别、年龄、学历、毕业院校及属性、工作年限、现居地、期望薪酬区间、到岗意向）
2. 核心亮点与岗位匹配度分析（对照客户需求逐条回应）
3. 代表性科研/项目经历提炼
4. ${noAiCommentWarning ? '候选人自评（留白占位，禁止AI编写）' : '顾问综合评述与沟通纪要'}

客户需求：
${demand.group_name} - ${demand.company_name}（${demand.location}）
方向：${demand.directions}
要求：${demand.requirements}
备注：${demand.notes}

候选人档案：
姓名：${candidate.name} | 性别：${candidate.gender} | 年龄：${candidate.age ?? '未知'}
学历：${candidate.highest_degree} | 院校：${candidate.university}（${parseJsonArray(candidate.school_tags).join('、')}）
工作年限：${candidate.work_years ?? '未知'}年 | 海外经历：${candidate.overseas_years ?? '未知'}年
期望薪酬：${candidate.expected_salary_text || '待确认'}
当前任职：${candidate.current_company} ${candidate.current_title}
简历摘要：${candidate.summary}
简历原文节选：${String(candidate.raw_resume_text || '').slice(0, 4000)}
近期沟通记录：${activities.map((a) => `[${a.created_at}] ${a.content}`).join('\n')}`;

  return { prompt, noAiCommentWarning };
}

export async function generateRecommendationReport(candidateId: number, demandId: number): Promise<{
  content: string;
  noAiCommentWarning: boolean;
}> {
  const { prompt, noAiCommentWarning } = buildReportPrompt(candidateId, demandId);
  const res = await callLLM({
    messages: [
      { role: 'system', content: '你是顶级猎头交付顾问，撰写客观、精准、结构清晰的推荐报告，严禁编造简历中不存在的经历。' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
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
      { role: 'system', content: '你是顶级猎头交付顾问，撰写客观、精准、结构清晰的推荐报告，严禁编造简历中不存在的经历。' },
      { role: 'user', content: prompt },
    ],
    temperature: 0.2,
    signal: callbacks.signal,
    onThinking: callbacks.onThinking,
    onChunk: callbacks.onChunk,
  });
}
