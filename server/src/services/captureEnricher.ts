import fs from 'node:fs';
import path from 'node:path';
import { db, syncCandidateIndex, UPLOADS_DIR } from '../db/database.js';
import { getActiveProvider, getResumeParseProvider } from './llm.js';
import { isMacOcrAvailable, ocrFilesWithMacVision } from './macOcr.js';
import { findDuplicateCandidates, mergeCandidateRecord } from './dedup.js';
import { parseCandidateLocally, parseCandidateWithAI } from './parser.js';
import { inferSchoolTagsFromProfile } from './universities.js';
import { fastMatchDemandsForCandidate, triggerPreMatchForCandidateAsync } from './matcher.js';
import { sendMacNotification } from './notifier.js';
import { resolveSafePath } from '../utils/validate.js';

const PLACEHOLDER_NAME_RE = /^(?:待补充候选人|插件采集候选人|未命名候选人|截图候选人|候选人\s*#?\d*)$/;
const FONT_OBFUSCATION_RE = /[\uE000-\uF8FF]/;
const MAX_CONCURRENCY = 2;

const pendingQueue: number[] = [];
const queuedSet = new Set<number>();
let runningCount = 0;

function hasObfuscatedGlyphs(text: string): boolean {
  const matches = text.match(/[\uE000-\uF8FF]/g);
  return Boolean(matches && matches.length >= 2) || FONT_OBFUSCATION_RE.test(text);
}

function parseScreenshotPaths(raw: unknown): string[] {
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed)
      ? parsed.map((p) => String(p || '').trim()).filter(Boolean).slice(0, 8)
      : [];
  } catch {
    return [];
  }
}

function readImageFilesAsDataUrls(relPaths: string[]): string[] {
  const urls: string[] = [];
  for (const rel of relPaths.slice(0, 6)) {
    const full = resolveSafePath(UPLOADS_DIR, rel);
    if (!full || !fs.existsSync(full)) continue;
    try {
      const ext = path.extname(full).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      const buf = fs.readFileSync(full);
      if (buf.length > 0 && buf.length <= 12 * 1024 * 1024) {
        urls.push(`data:${mime};base64,${buf.toString('base64')}`);
      }
    } catch {
      // skip unreadable screenshot
    }
  }
  return urls;
}

function isNonEmptyValue(v: unknown): boolean {
  if (v === undefined || v === null) return false;
  if (typeof v === 'string' && v.trim() === '') return false;
  if (Array.isArray(v) && v.length === 0) return false;
  return true;
}

function mergeEnrichedFieldsIntoCandidate(
  candidateId: number,
  parsed: Record<string, any>,
  sourceLabel: string,
  options?: { trustAsAuthoritative?: boolean }
): any {
  const existing = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as any;
  if (!existing) return null;

  const authoritative = Boolean(options?.trustAsAuthoritative);

  // Replace name when:
  // 1) This enrichment is authoritative (freshly created row + real LLM result), OR
  // 2) Existing name is blank / placeholder / matches its own job title / known non-person word
  const extractedName = String(parsed.name || '').trim();
  const currentName = String(existing.name || '').trim();
  const currentTitle = String(existing.current_title || '').trim();
  const nameMatchesTitle = Boolean(
    currentName && currentTitle && (currentName === currentTitle || currentTitle.startsWith(currentName))
  );
  const looksLikeJobTitle =
    /(?:翻译|助理|业务|经理|工程师|总监|专员|主管|顾问|老师|教师|研究员|开发|运营|销售|财务|行政|实习|管理)$/.test(
      currentName
    ) && currentName.length >= 2;
  if (
    extractedName &&
    !PLACEHOLDER_NAME_RE.test(extractedName) &&
    (authoritative ||
      !currentName ||
      PLACEHOLDER_NAME_RE.test(currentName) ||
      nameMatchesTitle ||
      looksLikeJobTitle)
  ) {
    db.prepare('UPDATE candidates SET name = ? WHERE id = ?').run(extractedName, candidateId);
  }

  // Merge non-empty enriched fields (never wiping existing user-edited or populated fields)
  const payload: Record<string, any> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k === 'name') continue;
    if (isNonEmptyValue(v)) payload[k] = v;
  }
  const hasRealCompany =
    typeof existing.current_company === 'string' &&
    existing.current_company.trim() !== '' &&
    !/^[|｜]/.test(existing.current_company.trim());
  const overwriteBadSeed = authoritative || (!hasRealCompany && Boolean(payload.current_company));

  const university = String(payload.university || existing.university || '').trim();
  const eduHistory = Array.isArray(payload.education_history) ? payload.education_history : [];
  const prevTags = (() => {
    try {
      const p = JSON.parse(existing.school_tags || '[]');
      return Array.isArray(p) ? p.map(String) : [];
    } catch {
      return [];
    }
  })();
  payload.school_tags = inferSchoolTagsFromProfile(university, eduHistory, [
    ...prevTags,
    ...(Array.isArray(payload.school_tags) ? payload.school_tags.map(String) : []),
  ]);

  const merged = mergeCandidateRecord(candidateId, payload, {
    sourceLabel,
    overwriteFields: overwriteBadSeed,
  });
  syncCandidateIndex(candidateId);
  triggerPreMatchForCandidateAsync(candidateId);
  return merged;
}

async function processCaptureJob(jobId: number): Promise<void> {
  const startedAt = Date.now();
  const job = db.prepare('SELECT * FROM extension_capture_jobs WHERE id = ?').get(jobId) as any;
  if (!job) return;

  const candidateId = Number(job.candidate_id);
  if (!candidateId) {
    db.prepare(
      "UPDATE extension_capture_jobs SET status = 'failed', error_message = '关联候选人不存在', updated_at = datetime('now', 'localtime') WHERE id = ?"
    ).run(jobId);
    return;
  }

  const candExists = db
    .prepare('SELECT id, name FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as { id: number; name: string } | undefined;
  if (!candExists) {
    db.prepare(
      "UPDATE extension_capture_jobs SET status = 'failed', error_message = '候选人已被删除', updated_at = datetime('now', 'localtime') WHERE id = ?"
    ).run(jobId);
    return;
  }

  db.prepare(
    "UPDATE extension_capture_jobs SET status = 'running', error_message = '', updated_at = datetime('now', 'localtime') WHERE id = ?"
  ).run(jobId);
  db.prepare(
    "UPDATE candidates SET enrich_status = 'running', enrich_error = '', enrich_updated_at = datetime('now', 'localtime') WHERE id = ?"
  ).run(candidateId);

  try {
    const rawText = String(job.raw_text || '').trim();
    const screenshotRels = parseScreenshotPaths(job.screenshot_paths_json);
    const screenshotFullPaths = screenshotRels
      .map((rel) => resolveSafePath(UPLOADS_DIR, rel))
      .filter((fp): fp is string => Boolean(fp && fs.existsSync(fp)));

    const textObfuscated = hasObfuscatedGlyphs(rawText);
    const shouldTryVision =
      screenshotFullPaths.length > 0 &&
      (Boolean(job.prefer_vision) || textObfuscated || rawText.length < 250);

    const parseProvider = getResumeParseProvider();
    let parsed: Record<string, any> | null = null;
    let providerName = '';
    let modelName = '';
    let warningMsg = '';
    let usedAI = false;

    if (shouldTryVision) {
      let ocrText = '';
      if (isMacOcrAvailable()) {
        const ocr = await ocrFilesWithMacVision(screenshotFullPaths.slice(0, 8));
        if (ocr.ok && ocr.text.length >= 20) {
          ocrText = ocr.text;
          console.log(
            `[Enricher/MacOCR] job#${jobId} 识别 ${screenshotFullPaths.length} 屏完成 (${ocr.durationMs}ms, ${ocr.text.length} 字)`
          );
        }
      }

      const combinedText = [
        ocrText,
        rawText && !textObfuscated && rawText.length >= 40
          ? `\n--- 页面底部 DOM 补充文本（仅作补充；若姓名/学校/经历与上方实时截图 OCR 不属于同一人，请务必严格以上方截图 OCR 为准，忽略下方冲突内容） ---\n${rawText}`
          : '',
      ]
        .filter(Boolean)
        .join('\n')
        .trim();

      if (combinedText.length >= 20 && parseProvider) {
        parsed = await parseCandidateWithAI({
          text: combinedText,
          fileName: job.source || 'Chrome插件一键采集(OCR)',
          sourceUrl: job.url || undefined,
          pageTitle: job.page_title || undefined,
          isWebPage: true,
          providerId: parseProvider.id,
        });
        usedAI = true;
        providerName = ocrText ? `Apple Vision OCR + ${parseProvider.name}` : parseProvider.name;
        modelName = parseProvider.model_name;
      } else if (getActiveProvider('vision')) {
        const visionProvider = getActiveProvider('vision')!;
        const dataUrls = readImageFilesAsDataUrls(screenshotRels);
        if (dataUrls.length > 0) {
          parsed = await parseCandidateWithAI({
            imageDataUrls: dataUrls,
            text: rawText && !textObfuscated ? rawText : undefined,
            fileName: job.source || 'Chrome插件一键采集(视觉)',
            sourceUrl: job.url || undefined,
            pageTitle: job.page_title || undefined,
            isWebPage: true,
          });
          usedAI = true;
          providerName = visionProvider.name;
          modelName = visionProvider.model_name;
        }
      } else if (combinedText.length >= 10) {
        parsed = parseCandidateLocally(combinedText, candExists.name);
        providerName = ocrText ? 'Apple Vision OCR (未配AI·本地粗提)' : '本地规则粗提';
        warningMsg = '未配置 AI 模型 API Key，当前仅做了本地正则粗提（准确率受限）；请在设置页填写模型 Key';
      }
    } else if (rawText.length >= 20) {
      if (parseProvider) {
        parsed = await parseCandidateWithAI({
          text: rawText,
          fileName: job.source || 'Chrome插件一键采集',
          sourceUrl: job.url || undefined,
          pageTitle: job.page_title || undefined,
          isWebPage: true,
          providerId: parseProvider.id,
        });
        usedAI = true;
        providerName = parseProvider.name;
        modelName = parseProvider.model_name;
      } else {
        parsed = parseCandidateLocally(rawText, candExists.name);
        providerName = '本地规则粗提';
        warningMsg = '未配置 AI 模型 API Key，当前仅做了本地正则粗提（准确率受限）；请在设置页填写模型 Key';
      }
    }

    if (!parsed) {
      throw new Error('未提取到可用于补全的页面文本或截图文字');
    }

    const sourceLabel = job.source
      ? `后台自动补全 (${job.source})`
      : '后台自动补全';

    // Post-enrichment deduplication: for Canvas resumes that entered as placeholder "待补充候选人"
    // before OCR/AI revealed their real identity, merge into existing matching candidate instead of
    // leaving a duplicate row (e.g., #23 郝阳春 -> #22 郝阳春).
    let effectiveCandidateId = candidateId;
    let effectiveAction: 'created' | 'merged' = job.action === 'merged' ? 'merged' : 'created';
    const extractedRealName = String(parsed.name || '').trim();
    if (job.action === 'created' && extractedRealName && !PLACEHOLDER_NAME_RE.test(extractedRealName)) {
      const postDup = findDuplicateCandidates({
        name: extractedRealName,
        phone: parsed.phone,
        email: parsed.email,
        wechat: parsed.wechat,
        university: parsed.university,
        current_company: parsed.current_company,
        age: parsed.age,
        degree: parsed.highest_degree,
        work_years: parsed.work_years,
        exclude_id: candidateId,
      });
      const highDup = postDup.matches.find((m) => m.confidence === 'high');
      const uniqueSuspected = !highDup && postDup.suspectedCount === 1 ? postDup.matches[0] : undefined;
      const targetDupId = highDup?.candidate?.id || uniqueSuspected?.candidate?.id || null;
      if (targetDupId && Number(targetDupId) !== candidateId) {
        effectiveCandidateId = Number(targetDupId);
        effectiveAction = 'merged';
        const seedRow = db
          .prepare('SELECT resume_stored_path, resume_file_name, raw_resume_text, notes FROM candidates WHERE id = ?')
          .get(candidateId) as any;
        if (seedRow?.resume_stored_path && !parsed.resume_stored_path) {
          parsed.resume_stored_path = seedRow.resume_stored_path;
        }
        if (seedRow?.resume_file_name && !parsed.resume_file_name) {
          parsed.resume_file_name = seedRow.resume_file_name;
        }
        db.prepare(
          "UPDATE extension_capture_jobs SET candidate_id = ?, action = 'merged', updated_at = datetime('now', 'localtime') WHERE id = ?"
        ).run(effectiveCandidateId, jobId);
        // Clean up the temporary orphan seed row only if nothing important references it
        const refRecs = (
          db.prepare('SELECT COUNT(*) as c FROM recommendations WHERE candidate_id = ?').get(candidateId) as { c: number }
        ).c;
        if (refRecs === 0) {
          db.prepare('DELETE FROM candidate_activities WHERE candidate_id = ?').run(candidateId);
          db.prepare('DELETE FROM match_alerts WHERE candidate_id = ?').run(candidateId);
          db.prepare('DELETE FROM candidates WHERE id = ?').run(candidateId);
          syncCandidateIndex(candidateId);
        }
        console.log(`[Enricher] job#${jobId} 补全后识别为重复候选人 #${candidateId} -> 自动合并入 #${effectiveCandidateId} (${extractedRealName})`);
      }
    }

    const updatedCandidate = mergeEnrichedFieldsIntoCandidate(effectiveCandidateId, parsed, sourceLabel, {
      trustAsAuthoritative: usedAI && effectiveAction === 'created',
    });
    const durationMs = Date.now() - startedAt;

    db.prepare(`
      UPDATE extension_capture_jobs
      SET status = 'done',
          provider_name = ?,
          model_name = ?,
          error_message = ?,
          duration_ms = ?,
          updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(providerName, modelName, warningMsg, durationMs, jobId);

    db.prepare(`
      UPDATE candidates
      SET enrich_status = 'done',
          enrich_error = ?,
          enrich_updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(warningMsg, effectiveCandidateId);

    if (updatedCandidate) {
      const top = fastMatchDemandsForCandidate(updatedCandidate, {
        limit: 1,
        excludeRecommended: false,
        candidateId: updatedCandidate.id,
      })[0];
      const topMsg = top ? ` · 最高匹配「${top.company_name}」${Math.round(top.score)}分` : '';
      void sendMacNotification(
        effectiveAction === 'merged' ? '腿毛工作台 · 已合并重复简历' : '腿毛工作台 · 简历补全完成',
        `${updatedCandidate.name}${updatedCandidate.highest_degree ? ` (${updatedCandidate.highest_degree})` : ''}${topMsg}`
      );
    }

    console.log(`[Enricher] job#${jobId} candidate#${effectiveCandidateId} 完成 (${durationMs}ms via ${providerName || 'local'})`);
  } catch (err: any) {
    const msg = String(err?.message || '后台补全失败').slice(0, 300);
    const durationMs = Date.now() - startedAt;
    console.warn(`[Enricher] job#${jobId} candidate#${candidateId} 失败: ${msg}`);

    db.prepare(`
      UPDATE extension_capture_jobs
      SET status = 'failed',
          error_message = ?,
          duration_ms = ?,
          updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(msg, durationMs, jobId);

    db.prepare(`
      UPDATE candidates
      SET enrich_status = 'failed',
          enrich_error = ?,
          enrich_updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(msg, candidateId);
  }
}

function pumpQueue(): void {
  while (runningCount < MAX_CONCURRENCY && pendingQueue.length > 0) {
    const nextJobId = pendingQueue.shift()!;
    queuedSet.delete(nextJobId);
    runningCount++;
    void processCaptureJob(nextJobId).finally(() => {
      runningCount = Math.max(0, runningCount - 1);
      pumpQueue();
    });
  }
}

export function scheduleCaptureEnrichment(jobId: number): void {
  if (!Number.isInteger(jobId) || jobId <= 0) return;
  if (queuedSet.has(jobId)) return;
  queuedSet.add(jobId);
  pendingQueue.push(jobId);
  setImmediate(pumpQueue);
}

/**
 * On server startup, resume any enrichment jobs that were interrupted by a restart.
 */
export function resumePendingCaptureJobs(): number {
  const rows = db
    .prepare("SELECT id FROM extension_capture_jobs WHERE status IN ('queued', 'running') ORDER BY id ASC")
    .all() as Array<{ id: number }>;
  for (const row of rows) {
    db.prepare(
      "UPDATE extension_capture_jobs SET status = 'queued', updated_at = datetime('now', 'localtime') WHERE id = ?"
    ).run(row.id);
    scheduleCaptureEnrichment(row.id);
  }
  return rows.length;
}

export function getCaptureJobById(jobId: number): any | null {
  const row = db
    .prepare(`
      SELECT
        j.id, j.request_key, j.candidate_id, j.action, j.status, j.source, j.channel, j.url,
        j.provider_name, j.model_name, j.error_message, j.duration_ms,
        j.screenshot_paths_json, j.created_at, j.updated_at,
        c.name as candidate_name, c.highest_degree, c.university, c.current_company,
        c.enrich_status, c.enrich_error
      FROM extension_capture_jobs j
      LEFT JOIN candidates c ON c.id = j.candidate_id
      WHERE j.id = ?
    `)
    .get(jobId) as any;
  if (!row) return null;
  return {
    id: row.id,
    request_key: row.request_key,
    candidate_id: row.candidate_id,
    candidate_name: row.candidate_name || '',
    highest_degree: row.highest_degree || '',
    university: row.university || '',
    current_company: row.current_company || '',
    action: row.action,
    status: row.status,
    enrich_status: row.enrich_status || row.status,
    enrich_error: row.enrich_error || row.error_message || '',
    source: row.source || '',
    channel: row.channel || '',
    url: row.url || '',
    provider_name: row.provider_name || '',
    model_name: row.model_name || '',
    error_message: row.error_message || '',
    duration_ms: Number(row.duration_ms) || 0,
    screenshot_count: parseScreenshotPaths(row.screenshot_paths_json).length,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

export function appendScreenshotsToJob(params: {
  candidateId: number;
  newScreenshotPaths: string[];
  rawText?: string;
}): { jobId: number; screenshotCount: number } {
  const latestJob = db
    .prepare('SELECT * FROM extension_capture_jobs WHERE candidate_id = ? ORDER BY id DESC LIMIT 1')
    .get(params.candidateId) as any;

  if (latestJob) {
    const existing = parseScreenshotPaths(latestJob.screenshot_paths_json);
    const mergedPaths = Array.from(new Set([...existing, ...params.newScreenshotPaths])).slice(-8);
    const nextRawText =
      params.rawText && params.rawText.length > String(latestJob.raw_text || '').length
        ? params.rawText
        : String(latestJob.raw_text || '');

    db.prepare(`
      UPDATE extension_capture_jobs
      SET screenshot_paths_json = ?,
          raw_text = ?,
          prefer_vision = 1,
          status = 'queued',
          error_message = '',
          updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(JSON.stringify(mergedPaths), nextRawText, latestJob.id);

    db.prepare(`
      UPDATE candidates
      SET enrich_status = 'queued',
          enrich_error = '',
          enrich_updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(params.candidateId);

    scheduleCaptureEnrichment(latestJob.id);
    return { jobId: Number(latestJob.id), screenshotCount: mergedPaths.length };
  }

  // No prior job existed (e.g., manual candidate): create one
  const reqKey = `append-${params.candidateId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const info = db
    .prepare(`
      INSERT INTO extension_capture_jobs (
        request_key, candidate_id, action, status, source, channel, raw_text,
        screenshot_paths_json, prefer_vision
      ) VALUES (?, ?, 'merged', 'queued', '补拍截图', 'other', ?, ?, 1)
    `)
    .run(reqKey, params.candidateId, params.rawText || '', JSON.stringify(params.newScreenshotPaths));

  const newJobId = Number(info.lastInsertRowid);
  db.prepare(`
    UPDATE candidates
    SET enrich_status = 'queued',
        enrich_error = '',
        enrich_updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(params.candidateId);

  scheduleCaptureEnrichment(newJobId);
  return { jobId: newJobId, screenshotCount: params.newScreenshotPaths.length };
}
