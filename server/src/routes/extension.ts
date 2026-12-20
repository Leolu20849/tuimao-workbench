import crypto from 'node:crypto';
import { Router, RequestHandler } from 'express';
import { db, getSetting, syncCandidateIndex } from '../db/database.js';
import { getActiveProvider } from '../services/llm.js';
import {
  computeEffectiveAge,
  parseCandidateLocally,
  parseCandidateWithAI,
} from '../services/parser.js';
import { inferSchoolTagsFromProfile } from '../services/universities.js';
import {
  findDuplicateCandidates,
  mergeCandidateRecord,
} from '../services/dedup.js';
import {
  buildLocalOutreachTemplate,
  fastMatchDemandsForCandidate,
  generateOutreachMessage,
} from '../services/matcher.js';
import { insertNewCandidate, saveDataUrlScreenshot } from './candidates.js';
import { CheckinChannel, incrementDailyCheckin } from './dashboard.js';
import { parsePositiveIntId } from '../utils/validate.js';

export const extensionRouter = Router();

function safeCompareToken(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

const requireExtensionToken: RequestHandler = (req, res, next) => {
  const provided =
    typeof req.headers['x-workbench-token'] === 'string'
      ? req.headers['x-workbench-token'].trim()
      : '';
  const expected = getSetting('extension_token', '').trim();

  if (!safeCompareToken(provided, expected)) {
    return res.status(401).json({
      error: '无效或缺失的 X-Workbench-Token，请在工作台「模型与提醒 → Chrome 伴侣插件配对」中复制最新 Token',
    });
  }
  next();
};

extensionRouter.use(requireExtensionToken);

function parseSalaryHint(raw: unknown): { min: number | null; max: number | null; text: string } {
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return { min: raw, max: raw, text: `${raw}万/年` };
  }
  const s = String(raw || '').trim();
  if (!s) return { min: null, max: null, text: '' };
  const range = s.match(/(\d{2,3})\s*[-~至到]\s*(\d{2,3})/);
  if (range) {
    return { min: parseInt(range[1], 10), max: parseInt(range[2], 10), text: s };
  }
  const single = s.match(/(\d{2,3})/);
  if (single) {
    const n = parseInt(single[1], 10);
    return { min: n, max: n, text: s };
  }
  return { min: null, max: null, text: s };
}

function enrichMatchWithLastActivity(match: { candidate: any; confidence: 'high' | 'suspected'; reasons: string[] }) {
  const lastAct = db
    .prepare(
      'SELECT content, created_at FROM candidate_activities WHERE candidate_id = ? ORDER BY created_at DESC, id DESC LIMIT 1'
    )
    .get(match.candidate.id) as { content: string; created_at: string } | undefined;

  return {
    ...match,
    last_activity_at: lastAct?.created_at || null,
    last_activity_summary: lastAct?.content ? String(lastAct.content).slice(0, 120) : '',
  };
}

function inferChannel(channel?: string, source?: string, url?: string): CheckinChannel {
  const valid: CheckinChannel[] = ['boss', 'liepin', 'maimai', 'linkedin', 'wechat', 'other'];
  if (channel && valid.includes(channel as CheckinChannel)) {
    return channel as CheckinChannel;
  }
  const hint = `${source || ''} ${url || ''}`.toLowerCase();
  if (hint.includes('zhipin') || hint.includes('boss')) return 'boss';
  if (hint.includes('liepin') || hint.includes('猎聘')) return 'liepin';
  if (hint.includes('maimai') || hint.includes('脉脉')) return 'maimai';
  if (hint.includes('linkedin') || hint.includes('领英')) return 'linkedin';
  if (hint.includes('wechat') || hint.includes('微信')) return 'wechat';
  return 'other';
}

// 1. Ping / handshake
extensionRouter.get('/ping', (_req, res) => {
  res.json({
    ok: true,
    version: '2.0',
    appName: '腿毛工作台',
  });
});

// 2. Radar: instant (<100ms, zero LLM) dedup + 180-day collision + Top 3 demand match
extensionRouter.post('/radar', (req, res) => {
  try {
    const b = req.body || {};

    const dedupRaw = findDuplicateCandidates({
      name: b.name,
      phone: b.phone,
      email: b.email,
      wechat: b.wechat,
      university: b.university,
      current_company: b.current_company,
    });

    const exactMatches = dedupRaw.matches
      .filter((m) => m.confidence === 'high')
      .map(enrichMatchWithLastActivity);
    const possibleMatches = dedupRaw.matches
      .filter((m) => m.confidence === 'suspected')
      .map(enrichMatchWithLastActivity);

    const matchedIds = dedupRaw.matches.map((m) => Number(m.candidate.id)).filter(Boolean);
    const collisions: Array<{
      recommendation_id: number;
      candidate_id: number;
      candidate_name: string;
      demand_id: number;
      company_name: string;
      group_name: string;
      direction: string;
      stage: string;
      updated_at: string;
      is_rejected: boolean;
      message: string;
    }> = [];

    if (matchedIds.length > 0) {
      const placeholders = matchedIds.map(() => '?').join(',');
      const recRows = db
        .prepare(`
          SELECT
            r.id as recommendation_id,
            r.candidate_id,
            c.name as candidate_name,
            r.demand_id,
            r.stage,
            r.updated_at,
            r.created_at,
            d.company_name,
            d.group_name,
            d.directions,
            CAST((julianday('now', 'localtime') - julianday(COALESCE(r.updated_at, r.created_at))) AS INTEGER) as days_ago
          FROM recommendations r
          JOIN candidates c ON c.id = r.candidate_id
          JOIN demands d ON d.id = r.demand_id
          WHERE r.candidate_id IN (${placeholders})
          ORDER BY r.updated_at DESC
        `)
        .all(...matchedIds) as any[];

      for (const row of recRows) {
        const isRejected = row.stage === '已淘汰';
        const daysAgo = typeof row.days_ago === 'number' && Number.isFinite(row.days_ago) ? row.days_ago : 0;
        if (!isRejected && daysAgo > 180) continue;
        if (!isRejected && !['已推荐', '面试中', '谈薪中', 'Offer', '已入职'].includes(row.stage)) continue;

        const org = row.group_name ? `${row.group_name}-${row.company_name}` : row.company_name;
        collisions.push({
          recommendation_id: row.recommendation_id,
          candidate_id: row.candidate_id,
          candidate_name: row.candidate_name,
          demand_id: row.demand_id,
          company_name: row.company_name,
          group_name: row.group_name || '',
          direction: row.directions || '',
          stage: row.stage,
          updated_at: row.updated_at,
          is_rejected: isRejected,
          message: isRejected
            ? `曾在「${org}」被淘汰（${row.updated_at}），请注意淘汰库/再次推荐冲突风险`
            : `近 180 天内已推荐至「${org}」（当前阶段：${row.stage}，${row.updated_at}）`,
        });
      }
    }

    const status: 'new' | 'existing' | 'collision' =
      collisions.length > 0
        ? 'collision'
        : exactMatches.length > 0 || possibleMatches.length > 0
          ? 'existing'
          : 'new';

    // Construct candidate profile for millisecond Top 3 demand matching
    const topExisting = exactMatches[0]?.candidate || possibleMatches[0]?.candidate || null;
    const rawTextParsed = b.raw_text ? parseCandidateLocally(String(b.raw_text), b.name || '') : null;
    const salaryInfo = parseSalaryHint(b.expected_salary);
    const university = String(b.university || rawTextParsed?.university || topExisting?.university || '').trim();
    const inferredTags = inferSchoolTagsFromProfile(
      university,
      topExisting?.education_history || [],
      Array.isArray(topExisting?.school_tags) ? topExisting.school_tags : []
    );

    const profileForMatch = {
      id: topExisting?.id || null,
      name: String(b.name || topExisting?.name || rawTextParsed?.name || '').trim(),
      highest_degree: String(b.degree || b.highest_degree || rawTextParsed?.highest_degree || topExisting?.highest_degree || '').trim(),
      university,
      school_tags: inferredTags,
      work_years:
        b.work_years !== undefined && b.work_years !== null && b.work_years !== ''
          ? Number(b.work_years)
          : rawTextParsed?.work_years ?? topExisting?.work_years ?? null,
      overseas_years:
        b.overseas_years !== undefined && b.overseas_years !== null && b.overseas_years !== ''
          ? Number(b.overseas_years)
          : rawTextParsed?.overseas_years ?? topExisting?.overseas_years ?? null,
      age:
        b.age !== undefined && b.age !== null && b.age !== ''
          ? Number(b.age)
          : computeEffectiveAge(rawTextParsed?.age ?? topExisting?.age, topExisting?.birth_year),
      birth_year: topExisting?.birth_year ?? rawTextParsed?.birth_year ?? null,
      expected_salary_min: salaryInfo.min ?? rawTextParsed?.expected_salary_min ?? topExisting?.expected_salary_min ?? null,
      expected_salary_max: salaryInfo.max ?? rawTextParsed?.expected_salary_max ?? topExisting?.expected_salary_max ?? null,
      expected_salary_text: salaryInfo.text || rawTextParsed?.expected_salary_text || topExisting?.expected_salary_text || '',
      talent_types: topExisting?.talent_types || rawTextParsed?.talent_types || [],
      current_company: String(b.current_company || rawTextParsed?.current_company || topExisting?.current_company || '').trim(),
      current_title: String(b.current_title || rawTextParsed?.current_title || topExisting?.current_title || '').trim(),
      location: String(b.location || rawTextParsed?.location || topExisting?.location || '').trim(),
      skills: Array.from(new Set([...(topExisting?.skills || []), ...(rawTextParsed?.skills || [])])),
      summary: String(rawTextParsed?.summary || topExisting?.summary || '').trim(),
      raw_resume_text: String(b.raw_text || topExisting?.raw_resume_text || ''),
    };

    const topMatches = fastMatchDemandsForCandidate(profileForMatch, {
      limit: 3,
      excludeRecommended: false,
      candidateId: topExisting?.id || null,
    });

    res.json({
      status,
      dedup: {
        exactMatches,
        possibleMatches,
      },
      collisions,
      topMatches,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Radar 检测失败' });
  }
});

// 3. Capture: structured / text / screenshot -> dedup/merge/create -> auto checkin -> optional outreach
extensionRouter.post('/capture', async (req, res) => {
  try {
    const b = req.body || {};
    const mode = String(b.mode || 'structured') as 'structured' | 'text' | 'screenshot';
    const onDuplicate = String(b.onDuplicate || 'warn') as 'warn' | 'merge' | 'create';
    const autoCheckin = b.autoCheckin !== false;
    const url = String(b.url || '').trim();
    const source = String(b.source || '').trim();
    const channel = inferChannel(b.channel, source, url);
    const inputData = b.data && typeof b.data === 'object' ? { ...b.data } : {};
    const rawText = String(b.raw_text || inputData.raw_resume_text || '').trim();
    const imageDataUrl = String(b.imageDataUrl || '').trim();

    let parsedBase: Record<string, any> = {};
    let savedScreenshotPath = '';

    if (mode === 'text') {
      if (!rawText && Object.keys(inputData).length === 0) {
        return res.status(400).json({ error: 'text 模式请提供 raw_text' });
      }
      const hasTextModel = Boolean(getActiveProvider('text'));
      if (hasTextModel && rawText) {
        try {
          parsedBase = await parseCandidateWithAI({
            text: rawText,
            fileName: source || 'Chrome插件采集',
          });
        } catch {
          parsedBase = parseCandidateLocally(rawText, inputData.name || '未命名候选人');
        }
      } else {
        parsedBase = parseCandidateLocally(rawText, inputData.name || '未命名候选人');
      }
    } else if (mode === 'screenshot') {
      if (!imageDataUrl) {
        return res.status(400).json({ error: 'screenshot 模式请提供 imageDataUrl' });
      }
      savedScreenshotPath = saveDataUrlScreenshot(imageDataUrl);
      const hasVisionModel = Boolean(getActiveProvider('vision'));
      if (hasVisionModel) {
        try {
          parsedBase = await parseCandidateWithAI({
            imageDataUrl,
            fileName: source || 'Chrome插件截图',
          });
        } catch {
          parsedBase = parseCandidateLocally(rawText, inputData.name || '截图候选人');
        }
      } else {
        parsedBase = parseCandidateLocally(rawText, inputData.name || '截图候选人');
      }
    }

    // Merge structured `data` on top of parsedBase (non-empty overrides win)
    const mergedData: Record<string, any> = { ...parsedBase };
    for (const [k, v] of Object.entries(inputData)) {
      if (v === undefined || v === null) continue;
      if (typeof v === 'string' && v.trim() === '') continue;
      if (Array.isArray(v) && v.length === 0) continue;
      mergedData[k] = v;
    }

    // Normalize common alias fields from extension DOM scrapers
    if (!mergedData.highest_degree && mergedData.degree) {
      mergedData.highest_degree = mergedData.degree;
    }
    if (mergedData.expected_salary && !mergedData.expected_salary_text) {
      const sal = parseSalaryHint(mergedData.expected_salary);
      mergedData.expected_salary_min = mergedData.expected_salary_min ?? sal.min;
      mergedData.expected_salary_max = mergedData.expected_salary_max ?? sal.max;
      mergedData.expected_salary_text = sal.text;
    }

    const university = String(mergedData.university || '').trim();
    const eduHistory = Array.isArray(mergedData.education_history) ? mergedData.education_history : [];
    const existingTags = Array.isArray(mergedData.school_tags) ? mergedData.school_tags.map(String) : [];
    mergedData.school_tags = inferSchoolTagsFromProfile(university, eduHistory, existingTags);
    if (rawText) mergedData.raw_resume_text = rawText;
    if (savedScreenshotPath) {
      mergedData.resume_stored_path = savedScreenshotPath;
      mergedData.resume_file_name = source ? `${source}-截图.png` : '插件截图.png';
    }

    // Append source & URL provenance into notes
    const sourceLine = [
      source || channel ? `[插件采集·${source || channel}]` : '[插件采集]',
      url || '',
    ]
      .filter(Boolean)
      .join(' ');
    const prevNotes = String(mergedData.notes || '').trim();
    if (sourceLine && !prevNotes.includes(sourceLine)) {
      mergedData.notes = prevNotes ? `${prevNotes}\n${sourceLine}` : sourceLine;
    }

    const dedupRaw = findDuplicateCandidates({
      name: mergedData.name,
      phone: mergedData.phone,
      email: mergedData.email,
      wechat: mergedData.wechat,
      university: mergedData.university,
      current_company: mergedData.current_company,
    });
    const dedup = {
      ...dedupRaw,
      exactMatches: dedupRaw.matches.filter((m) => m.confidence === 'high').map(enrichMatchWithLastActivity),
      possibleMatches: dedupRaw.matches.filter((m) => m.confidence === 'suspected').map(enrichMatchWithLastActivity),
    };

    if (dedupRaw.hasDuplicates && onDuplicate === 'warn') {
      return res.json({
        action: 'duplicate_warning',
        candidate: null,
        parsedData: mergedData,
        dedup,
        checkinUpdated: false,
        outreach: null,
      });
    }

    let action: 'created' | 'merged';
    let candidate: any;

    if (onDuplicate === 'merge') {
      const targetId = Number(b.mergeTargetId) || dedupRaw.matches[0]?.candidate?.id;
      if (!targetId) {
        return res.status(400).json({ error: 'merge 模式缺少有效的 mergeTargetId 或未找到可合并的重复候选人' });
      }
      candidate = mergeCandidateRecord(targetId, mergedData, {
        sourceLabel: source ? `Chrome插件 (${source})` : 'Chrome 伴侣插件',
      });
      syncCandidateIndex(candidate.id);
      action = 'merged';
    } else {
      if (!mergedData.name || !String(mergedData.name).trim()) {
        mergedData.name = '插件采集候选人';
      }
      candidate = insertNewCandidate(
        mergedData,
        `通过 Chrome 伴侣插件采集入库（来源：${source || channel}${url ? ` · ${url}` : ''}）`
      );
      action = 'created';
    }

    let checkinUpdated = false;
    if (autoCheckin) {
      incrementDailyCheckin(channel, 1);
      checkinUpdated = true;
    }

    let outreach: { demand_id: number; script: string } | null = null;
    if (b.generateOutreachForDemandId) {
      const demandId = Number(b.generateOutreachForDemandId);
      const demand = db.prepare('SELECT id FROM demands WHERE id = ? AND deleted_at IS NULL').get(demandId);
      if (demand) {
        try {
          if (getActiveProvider('text')) {
            const out = await generateOutreachMessage(candidate.id, demandId);
            outreach = { demand_id: demandId, script: out.content };
          } else {
            const tpl = buildLocalOutreachTemplate(candidate.id, demandId);
            outreach = { demand_id: demandId, script: tpl.content };
          }
        } catch {
          const tpl = buildLocalOutreachTemplate(candidate.id, demandId);
          outreach = { demand_id: demandId, script: tpl.content };
        }
      }
    }

    res.status(action === 'created' ? 201 : 200).json({
      action,
      candidate,
      parsedData: mergedData,
      dedup,
      checkinUpdated,
      outreach,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '插件采集入库失败' });
  }
});

// 4. Outreach script generation for extension
extensionRouter.post('/outreach', async (req, res) => {
  try {
    const candidateId = parsePositiveIntId(req.body?.candidateId);
    const demandId = parsePositiveIntId(req.body?.demandId);
    if (!candidateId || !demandId) {
      return res.status(400).json({ error: '请提供有效的 candidateId 和 demandId' });
    }

    const candidate = db
      .prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL')
      .get(candidateId);
    const demand = db
      .prepare('SELECT id, is_confidential, no_ai_comment FROM demands WHERE id = ? AND deleted_at IS NULL')
      .get(demandId) as any;

    if (!candidate || !demand) {
      return res.status(404).json({ error: '候选人或目标需求不存在' });
    }

    let script = '';
    if (getActiveProvider('text')) {
      try {
        const out = await generateOutreachMessage(candidateId, demandId);
        script = out.content;
      } catch {
        script = buildLocalOutreachTemplate(candidateId, demandId).content;
      }
    } else {
      script = buildLocalOutreachTemplate(candidateId, demandId).content;
    }

    res.json({
      script,
      is_confidential: Boolean(demand.is_confidential),
      no_ai_comment: Boolean(demand.no_ai_comment),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '触达话术生成失败' });
  }
});
