import crypto from 'node:crypto';
import { Router, RequestHandler } from 'express';
import { db, getSetting, syncCandidateIndex } from '../db/database.js';
import { getActiveProvider } from '../services/llm.js';
import {
  computeEffectiveAge,
  parseCandidateLocally,
  parseCandidateWithAI,
} from '../services/parser.js';
import { isMacOcrAvailable, ocrDataUrlsWithMacVision } from '../services/macOcr.js';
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
import {
  appendScreenshotsToJob,
  getCaptureJobById,
  scheduleCaptureEnrichment,
} from '../services/captureEnricher.js';
import { CheckinChannel, incrementDailyCheckin } from './dashboard.js';
import { appendAuditLog } from '../services/auditLog.js';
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

// Shared radar computation used by both /radar and /extract
function computeRadarResult(b: Record<string, any>) {
  const dedupRaw = findDuplicateCandidates({
    name: b.name,
    phone: b.phone,
    email: b.email,
    wechat: b.wechat,
    university: b.university,
    current_company: b.current_company,
    age:
      b.age !== undefined && b.age !== null && b.age !== ''
        ? Number(b.age)
        : undefined,
    degree: b.degree || b.highest_degree || undefined,
    work_years:
      b.work_years !== undefined && b.work_years !== null && b.work_years !== ''
        ? Number(b.work_years)
        : undefined,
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
  const salaryInfo = parseSalaryHint(b.expected_salary ?? b.expected_salary_text);
  const university = String(b.university || rawTextParsed?.university || topExisting?.university || '').trim();
  const eduHistory = Array.isArray(b.education_history) && b.education_history.length > 0
    ? b.education_history
    : topExisting?.education_history || [];
  const inferredTags = inferSchoolTagsFromProfile(
    university,
    eduHistory,
    Array.isArray(b.school_tags) && b.school_tags.length > 0
      ? b.school_tags
      : Array.isArray(topExisting?.school_tags)
        ? topExisting.school_tags
        : []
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
    birth_year: b.birth_year ?? topExisting?.birth_year ?? rawTextParsed?.birth_year ?? null,
    expected_salary_min: b.expected_salary_min ?? salaryInfo.min ?? rawTextParsed?.expected_salary_min ?? topExisting?.expected_salary_min ?? null,
    expected_salary_max: b.expected_salary_max ?? salaryInfo.max ?? rawTextParsed?.expected_salary_max ?? topExisting?.expected_salary_max ?? null,
    expected_salary_text: salaryInfo.text || rawTextParsed?.expected_salary_text || topExisting?.expected_salary_text || '',
    talent_types: Array.isArray(b.talent_types) && b.talent_types.length > 0 ? b.talent_types : topExisting?.talent_types || rawTextParsed?.talent_types || [],
    current_company: String(b.current_company || rawTextParsed?.current_company || topExisting?.current_company || '').trim(),
    current_title: String(b.current_title || rawTextParsed?.current_title || topExisting?.current_title || '').trim(),
    location: String(b.location || rawTextParsed?.location || topExisting?.location || '').trim(),
    skills: Array.from(new Set([...(Array.isArray(b.skills) ? b.skills : []), ...(topExisting?.skills || []), ...(rawTextParsed?.skills || [])])),
    summary: String(b.summary || rawTextParsed?.summary || topExisting?.summary || '').trim(),
    work_experience: Array.isArray(b.work_experience) ? b.work_experience : topExisting?.work_experience || [],
    project_experience: Array.isArray(b.project_experience) ? b.project_experience : topExisting?.project_experience || [],
    raw_resume_text: String(b.raw_text || topExisting?.raw_resume_text || ''),
  };

  const topMatches = fastMatchDemandsForCandidate(profileForMatch, {
    limit: 3,
    excludeRecommended: false,
    candidateId: topExisting?.id || null,
  });

  return {
    status,
    dedup: {
      exactMatches,
      possibleMatches,
    },
    collisions,
    topMatches,
    preview: {
      name: profileForMatch.name,
      degree: profileForMatch.highest_degree,
      university: profileForMatch.university,
      school_tags: profileForMatch.school_tags,
      current_company: profileForMatch.current_company,
      current_title: profileForMatch.current_title,
      work_years: profileForMatch.work_years,
      overseas_years: profileForMatch.overseas_years,
      location: profileForMatch.location,
    },
  };
}

// 2. Radar: instant (<100ms DOM / ~200ms local Vision header OCR, zero LLM) dedup + 180-day collision + Top 3 demand match
extensionRouter.post('/radar', async (req, res) => {
  try {
    const rawBody = req.body || {};
    let radarInput: Record<string, any> = { ...rawBody };

    // For Canvas resumes (e.g., BOSS 直聘) whose DOM carries zero candidate identity clues,
    // run fast local Apple Vision OCR (0 cloud tokens!) on the tiny top header strip.
    const hasIdentity = Boolean(
      radarInput.name || radarInput.phone || radarInput.email || radarInput.wechat
    );
    const headerImg =
      typeof rawBody.headerImageDataUrl === 'string' &&
      rawBody.headerImageDataUrl.startsWith('data:image/')
        ? rawBody.headerImageDataUrl.trim()
        : '';

    if (!hasIdentity && headerImg && isMacOcrAvailable()) {
      try {
        const ocr = await ocrDataUrlsWithMacVision([headerImg]);
        if (ocr.ok && ocr.text.length >= 4) {
          const parsedHeader = parseCandidateLocally(ocr.text, '');
          const backfillKeys = [
            'name',
            'phone',
            'email',
            'wechat',
            'university',
            'current_company',
            'current_title',
            'location',
            'expected_salary_text',
          ] as const;
          for (const k of backfillKeys) {
            if (!radarInput[k] && parsedHeader[k]) {
              radarInput[k] = parsedHeader[k];
            }
          }
          if (!radarInput.degree && parsedHeader.highest_degree) {
            radarInput.degree = parsedHeader.highest_degree;
          }
          if (radarInput.age == null && parsedHeader.age != null) {
            radarInput.age = parsedHeader.age;
          }
          if (radarInput.work_years == null && parsedHeader.work_years != null) {
            radarInput.work_years = parsedHeader.work_years;
          }
          if (!radarInput.raw_text || String(radarInput.raw_text).length < ocr.text.length) {
            radarInput.raw_text = ocr.text;
          }
        }
      } catch {
        // Non-fatal: continue with DOM-only radar
      }
    }

    const result = computeRadarResult(radarInput);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Radar 检测失败' });
  }
});

// 2.5. Preview Extract: semi-auto AI structured extraction (DOES NOT write to DB)
extensionRouter.post('/extract', async (req, res) => {
  const startedAt = Date.now();
  try {
    const b = req.body || {};
    const mode = String(b.mode || 'text') as 'text' | 'screenshot';
    const url = String(b.url || '').trim();
    const pageTitle = String(b.pageTitle || '').trim();
    const source = String(b.source || '').trim();
    const rawText = String(b.raw_text || '').trim();
    const imageUrls = Array.from(
      new Set([
        ...(Array.isArray(b.imageDataUrls) ? b.imageDataUrls : []),
        ...(typeof b.imageDataUrl === 'string' && b.imageDataUrl.trim() ? [b.imageDataUrl.trim()] : []),
      ].filter((u): u is string => typeof u === 'string' && u.startsWith('data:image/')))
    ).slice(0, 4);

    if (mode === 'screenshot' && imageUrls.length === 0) {
      return res.status(400).json({ error: '截屏视觉提取至少需要 1 张页面截图' });
    }
    if (mode === 'text' && !rawText && imageUrls.length === 0) {
      return res.status(400).json({ error: '当前页面未提取到有效文本，请改用「截屏视觉提取」或先划选正文' });
    }

    const useVision = mode === 'screenshot' || imageUrls.length > 0;
    let parsed: Record<string, any>;
    let usedAI = false;
    let ocrUsed = false;
    let ocrDurationMs = 0;
    let effectiveProviderName = '';
    let effectiveModelName = '';
    let warning = '';

    if (useVision) {
      // Fast Path (macOS Apple Silicon): Local Apple Vision OCR (~0.4s, 0 token) -> pure-text LLM (~8s)
      let ocrText = '';
      if (isMacOcrAvailable()) {
        const ocr = await ocrDataUrlsWithMacVision(imageUrls);
        ocrDurationMs = ocr.durationMs;
        if (ocr.ok && ocr.text.length >= 30) {
          ocrText = ocr.text;
          ocrUsed = true;
          console.log(
            `[MacOCR] ${imageUrls.length} 屏本地识别完成 (${ocr.durationMs}ms, ${ocr.text.length} 字)`
          );
        }
      }

      if (ocrUsed && ocrText) {
        const textProvider = getActiveProvider('text');
        if (textProvider) {
          parsed = await parseCandidateWithAI({
            text: ocrText,
            fileName: source || '浏览器截屏(Apple Vision OCR)',
            sourceUrl: url || undefined,
            pageTitle: pageTitle || undefined,
            isWebPage: true,
          });
          usedAI = true;
          effectiveProviderName = `Apple Vision OCR + ${textProvider.name}`;
          effectiveModelName = textProvider.model_name;
        } else {
          parsed = parseCandidateLocally(ocrText, pageTitle || '截图候选人');
          effectiveProviderName = 'Apple Vision OCR (本地规则)';
          warning = '已完成本地 Apple Vision 识字，但未配置大模型 API Key，已降级为本地基础提取';
        }
      } else {
        // Fallback: send images directly to cloud multimodal vision provider
        const visionProvider = getActiveProvider('vision');
        if (!visionProvider) {
          return res.status(400).json({
            error: '尚未配置支持多模态视觉的大模型 API Key，请前往工作台「模型与提醒」完成配置',
          });
        }
        parsed = await parseCandidateWithAI({
          text: rawText || undefined,
          imageDataUrls: imageUrls,
          fileName: source || '浏览器截屏',
          sourceUrl: url || undefined,
          pageTitle: pageTitle || undefined,
          isWebPage: true,
        });
        usedAI = true;
        effectiveProviderName = visionProvider.name;
        effectiveModelName = visionProvider.model_name;
      }
    } else {
      const textProvider = getActiveProvider('text');
      if (textProvider) {
        parsed = await parseCandidateWithAI({
          text: rawText,
          fileName: source || '浏览器页面',
          sourceUrl: url || undefined,
          pageTitle: pageTitle || undefined,
          isWebPage: true,
        });
        usedAI = true;
        effectiveProviderName = textProvider.name;
        effectiveModelName = textProvider.model_name;
      } else {
        parsed = parseCandidateLocally(rawText, pageTitle || '未命名候选人');
        warning = '当前未配置大模型 API Key，已降级为本地基础提取，建议前往设置页配置模型获得高准确率识别';
      }
    }

    const radar = computeRadarResult({
      ...parsed,
      degree: parsed.highest_degree,
      expected_salary: parsed.expected_salary_text,
      raw_text: rawText,
    });

    res.json({
      extracted: {
        name: parsed.name || '',
        degree: parsed.highest_degree || '',
        highest_degree: parsed.highest_degree || '',
        university: parsed.university || '',
        school_tags: parsed.school_tags || [],
        current_company: parsed.current_company || '',
        current_title: parsed.current_title || '',
        work_years: parsed.work_years ?? null,
        overseas_years: parsed.overseas_years ?? null,
        age: parsed.age ?? null,
        birth_year: parsed.birth_year ?? null,
        gender: parsed.gender || '',
        expected_salary: parsed.expected_salary_text || '',
        expected_salary_min: parsed.expected_salary_min ?? null,
        expected_salary_max: parsed.expected_salary_max ?? null,
        expected_salary_text: parsed.expected_salary_text || '',
        talent_types: parsed.talent_types || [],
        location: parsed.location || '',
        phone: parsed.phone || '',
        email: parsed.email || '',
        wechat: parsed.wechat || '',
        skills: parsed.skills || [],
        summary: parsed.summary || '',
        work_experience: parsed.work_experience || [],
        education_history: parsed.education_history || [],
        project_experience: parsed.project_experience || [],
      },
      radar,
      usedAI,
      ocrUsed,
      ocrDurationMs,
      providerName: effectiveProviderName,
      modelName: effectiveModelName,
      latencyMs: Date.now() - startedAt,
      warning,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'AI 提取页面信息失败' });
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
    const imageUrls = Array.from(
      new Set([
        ...(Array.isArray(b.imageDataUrls) ? b.imageDataUrls : []),
        ...(typeof b.imageDataUrl === 'string' && b.imageDataUrl.trim() ? [b.imageDataUrl.trim()] : []),
      ].filter((u): u is string => typeof u === 'string' && u.startsWith('data:image/')))
    ).slice(0, 4);

    let parsedBase: Record<string, any> = {};
    let savedScreenshotPath = '';

    // Save first screenshot as archival attachment even in structured mode when passed along
    if (imageUrls.length > 0) {
      savedScreenshotPath = saveDataUrlScreenshot(imageUrls[0]);
    }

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
            sourceUrl: url || undefined,
            isWebPage: true,
          });
        } catch {
          parsedBase = parseCandidateLocally(rawText, inputData.name || '未命名候选人');
        }
      } else {
        parsedBase = parseCandidateLocally(rawText, inputData.name || '未命名候选人');
      }
    } else if (mode === 'screenshot') {
      if (imageUrls.length === 0) {
        return res.status(400).json({ error: 'screenshot 模式请提供 imageDataUrl 或 imageDataUrls' });
      }
      let ocrText = '';
      if (isMacOcrAvailable()) {
        const ocr = await ocrDataUrlsWithMacVision(imageUrls);
        if (ocr.ok && ocr.text.length >= 30) {
          ocrText = ocr.text;
          console.log(`[MacOCR/capture] ${imageUrls.length} 屏本地识别完成 (${ocr.durationMs}ms, ${ocr.text.length} 字)`);
        }
      }
      if (ocrText) {
        if (getActiveProvider('text')) {
          try {
            parsedBase = await parseCandidateWithAI({
              text: ocrText,
              fileName: source || 'Chrome插件截图(OCR)',
              sourceUrl: url || undefined,
              isWebPage: true,
            });
          } catch {
            parsedBase = parseCandidateLocally(ocrText, inputData.name || '截图候选人');
          }
        } else {
          parsedBase = parseCandidateLocally(ocrText, inputData.name || '截图候选人');
        }
      } else {
        const hasVisionModel = Boolean(getActiveProvider('vision'));
        if (hasVisionModel) {
          try {
            parsedBase = await parseCandidateWithAI({
              imageDataUrls: imageUrls,
              text: rawText || undefined,
              fileName: source || 'Chrome插件截图',
              sourceUrl: url || undefined,
              isWebPage: true,
            });
          } catch {
            parsedBase = parseCandidateLocally(rawText, inputData.name || '截图候选人');
          }
        } else {
          parsedBase = parseCandidateLocally(rawText, inputData.name || '截图候选人');
        }
      }
    }

    const isNonEmpty = (v: unknown): boolean => {
      if (v === undefined || v === null) return false;
      if (typeof v === 'string' && v.trim() === '') return false;
      if (Array.isArray(v) && v.length === 0) return false;
      return true;
    };

    // Merge priority:
    // - structured mode: user-reviewed form `inputData` is authoritative.
    // - text / screenshot mode: AI `parsedBase` takes precedence so stale client heuristics never overwrite AI results;
    //   `inputData` only backfills fields that AI left empty.
    const mergedData: Record<string, any> = {};
    if (mode === 'structured') {
      for (const [k, v] of Object.entries(inputData)) {
        if (isNonEmpty(v)) mergedData[k] = v;
      }
    } else {
      for (const [k, v] of Object.entries(inputData)) {
        if (isNonEmpty(v)) mergedData[k] = v;
      }
      for (const [k, v] of Object.entries(parsedBase)) {
        if (isNonEmpty(v)) mergedData[k] = v;
      }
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
    if (autoCheckin && action === 'created') {
      incrementDailyCheckin(channel, 1, undefined, {
        source: 'extension_capture',
        candidateId: candidate.id,
        url,
      });
      checkinUpdated = true;
    }

    appendAuditLog('CAPTURE', {
      source: 'extension_capture',
      mode,
      action,
      candidate_id: candidate.id,
      channel,
      checkin_updated: checkinUpdated,
      url,
    });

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

// 3.5. Flagship One-Click Capture: <300ms direct save/merge to formal candidates + background AI enrichment
extensionRouter.post('/one-click-capture', (req, res) => {
  try {
    const b = req.body || {};
    const requestKey =
      typeof b.request_key === 'string' && b.request_key.trim()
        ? b.request_key.trim().slice(0, 128)
        : `oc-${Date.now()}-${crypto.randomBytes(6).toString('hex')}`;
    const url = String(b.url || '').trim();
    const pageTitle = String(b.pageTitle || '').trim();
    const source = String(b.source || '').trim();
    const channel = inferChannel(b.channel, source, url);
    const autoCheckin = b.autoCheckin !== false;
    const rawText = String(b.raw_text || '').trim();
    const preferVision = Boolean(b.preferVision || b.fontObfuscationDetected || b.hasLargeCanvas);
    const inputData = b.data && typeof b.data === 'object' ? { ...b.data } : {};
    const appendToCandidateId = parsePositiveIntId(b.appendToCandidateId);

    const imageUrls = Array.from(
      new Set(
        [
          ...(Array.isArray(b.imageDataUrls) ? b.imageDataUrls : []),
          ...(typeof b.imageDataUrl === 'string' && b.imageDataUrl.trim() ? [b.imageDataUrl.trim()] : []),
        ].filter((u): u is string => typeof u === 'string' && u.startsWith('data:image/'))
      )
    ).slice(0, 8);

    // Idempotency check: prevent double-create, double-checkin, or double-LLM spend on retries
    if (!appendToCandidateId) {
      const existingJob = db
        .prepare('SELECT id FROM extension_capture_jobs WHERE request_key = ?')
        .get(requestKey) as { id: number } | undefined;
      if (existingJob) {
        const job = getCaptureJobById(existingJob.id);
        const existingCand = job?.candidate_id
          ? db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(job.candidate_id)
          : null;
        return res.status(200).json({
          action: job?.action || 'created',
          deduplicated: true,
          candidate: existingCand ? { ...existingCand, id: Number((existingCand as any).id) } : null,
          jobId: existingJob.id,
          enrichStatus: job?.status || 'queued',
          checkinUpdated: false,
          radar: computeRadarResult({ ...inputData, raw_text: rawText }),
        });
      }
    }

    // Persist any captured screenshots immediately so background enrichment survives tab close
    const savedPaths: string[] = [];
    for (const imgUrl of imageUrls) {
      try {
        savedPaths.push(saveDataUrlScreenshot(imgUrl));
      } catch {
        // ignore invalid individual image
      }
    }

    // Mode A: Append extra screenshot screen to an already-captured candidate (long Canvas resumes)
    if (appendToCandidateId) {
      const target = db
        .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
        .get(appendToCandidateId) as any;
      if (!target) {
        return res.status(404).json({ error: '待补拍关联的候选人不存在' });
      }
      if (savedPaths.length === 0 && !rawText) {
        return res.status(400).json({ error: '未收到可追加的截图或正文' });
      }
      const { jobId, screenshotCount } = appendScreenshotsToJob({
        candidateId: appendToCandidateId,
        newScreenshotPaths: savedPaths,
        rawText: rawText || undefined,
      });
      return res.status(200).json({
        action: 'appended',
        candidate: { id: target.id, name: target.name, enrich_status: 'queued' },
        jobId,
        screenshotCount,
        enrichStatus: 'queued',
        checkinUpdated: false,
        radar: computeRadarResult({ ...target, raw_text: rawText || target.raw_resume_text }),
      });
    }

    // Mode B: Instant 0-LLM local seed + formal candidates table write/merge (<300ms)
    const localSeed = rawText ? parseCandidateLocally(rawText, String(inputData.name || '')) : null;
    const mergedData: Record<string, any> = {};
    if (localSeed) {
      for (const [k, v] of Object.entries(localSeed)) {
        if (v !== undefined && v !== null && v !== '' && (!Array.isArray(v) || v.length > 0)) {
          mergedData[k] = v;
        }
      }
    }
    for (const [k, v] of Object.entries(inputData)) {
      if (v !== undefined && v !== null && !(typeof v === 'string' && v.trim() === '') && (!Array.isArray(v) || v.length > 0)) {
        mergedData[k] = v;
      }
    }
    // For hybrid Canvas resumes whose DOM text starts with "### 经历概览", do not seed a job title as name
    if (
      preferVision &&
      !inputData.name &&
      /^###\s*经历概览/.test(rawText)
    ) {
      mergedData.name = '待补充候选人';
    }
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
    if (savedPaths.length > 0) {
      mergedData.resume_stored_path = savedPaths[0];
      mergedData.resume_file_name = source ? `${source}-截图.jpg` : '插件截图.jpg';
    }

    const sourceLine = [source || channel ? `[插件采集·${source || channel}]` : '[插件采集]', url || '']
      .filter(Boolean)
      .join(' ');
    const prevNotes = String(mergedData.notes || '').trim();
    if (sourceLine && !prevNotes.includes(sourceLine)) {
      mergedData.notes = prevNotes ? `${prevNotes}\n${sourceLine}` : sourceLine;
    }

    const shouldEnrich = rawText.length >= 20 || savedPaths.length > 0;
    const dedupRaw = findDuplicateCandidates({
      name: mergedData.name,
      phone: mergedData.phone,
      email: mergedData.email,
      wechat: mergedData.wechat,
      university: mergedData.university,
      current_company: mergedData.current_company,
    });

    const explicitMergeId = parsePositiveIntId(b.mergeTargetId);
    const highMatch = dedupRaw.matches.find((m) => m.confidence === 'high');
    const uniqueSuspected = !highMatch && dedupRaw.suspectedCount === 1 ? dedupRaw.matches[0] : undefined;
    const mergeTargetId = explicitMergeId || highMatch?.candidate?.id || uniqueSuspected?.candidate?.id || null;

    let action: 'created' | 'merged';
    let candidate: any;
    if (mergeTargetId) {
      candidate = mergeCandidateRecord(mergeTargetId, mergedData, {
        sourceLabel: source ? `Chrome一键入库 (${source})` : 'Chrome一键入库',
      });
      syncCandidateIndex(candidate.id);
      action = 'merged';
    } else {
      if (!mergedData.name || !String(mergedData.name).trim()) {
        mergedData.name = '待补充候选人';
      }
      candidate = insertNewCandidate(
        mergedData,
        `一键入库（来源：${source || channel}${url ? ` · ${url}` : ''}）`
      );
      action = 'created';
    }

    let checkinUpdated = false;
    if (autoCheckin && action === 'created') {
      incrementDailyCheckin(channel, 1, undefined, {
        source: 'extension_one_click',
        candidateId: candidate.id,
        url,
      });
      checkinUpdated = true;
    }

    appendAuditLog('CAPTURE', {
      source: 'extension_one_click',
      action,
      candidate_id: candidate.id,
      channel,
      checkin_updated: checkinUpdated,
      screenshots: savedPaths.length,
      url,
    });

    // Create job record & trigger detached background enrichment
    const initialStatus = shouldEnrich ? 'queued' : 'done';
    const info = db
      .prepare(`
        INSERT INTO extension_capture_jobs (
          request_key, candidate_id, action, status, source, channel, url, page_title,
          raw_text, screenshot_paths_json, prefer_vision
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        requestKey,
        candidate.id,
        action,
        initialStatus,
        source,
        channel,
        url,
        pageTitle,
        rawText,
        JSON.stringify(savedPaths),
        preferVision ? 1 : 0
      );
    const jobId = Number(info.lastInsertRowid);

    db.prepare(`
      UPDATE candidates
      SET enrich_status = ?, enrich_error = '', enrich_updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(initialStatus, candidate.id);

    candidate.enrich_status = initialStatus;

    if (shouldEnrich) {
      scheduleCaptureEnrichment(jobId);
    }

    const radar = computeRadarResult({
      ...candidate,
      degree: candidate.highest_degree,
      expected_salary: candidate.expected_salary_text,
      raw_text: rawText,
    });

    res.status(action === 'created' ? 201 : 200).json({
      action,
      candidate,
      jobId,
      enrichStatus: initialStatus,
      screenshotCount: savedPaths.length,
      checkinUpdated,
      radar,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '一键入库失败' });
  }
});

// 3.6. Lightweight poll endpoint for background enrichment status
extensionRouter.get('/capture-jobs/:id', (req, res) => {
  const jobId = parsePositiveIntId(req.params.id);
  if (!jobId) return res.status(400).json({ error: '无效的任务 ID' });
  const job = getCaptureJobById(jobId);
  if (!job) return res.status(404).json({ error: '任务不存在' });
  res.json(job);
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
