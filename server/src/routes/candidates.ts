import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { AUDIO_DIR, db, SCREENSHOTS_DIR, syncCandidateIndex, UPLOADS_DIR } from '../db/database.js';
import {
  computeEffectiveAge,
  extractTextFromFile,
  parseCandidateWithAI,
  parseWechatUpdateWithAI,
} from '../services/parser.js';
import {
  detectAsrEnvironment,
  formatInterviewSummaryForActivity,
  InterviewSummary6D,
  summarizeInterviewTranscript,
  transcribeAudioFile,
} from '../services/audio.js';
import { EducationEntry, inferSchoolTagsFromProfile } from '../services/universities.js';
import {
  generateOutreachMessage,
  generateRecommendationReport,
  streamOutreachMessage,
  streamRecommendationReport,
  triggerPreMatchForCandidateAsync,
} from '../services/matcher.js';
import { getActiveProvider } from '../services/llm.js';
import {
  findDuplicateCandidates,
  hydrateCandidateRow,
  mergeCandidateRecord,
} from '../services/dedup.js';
import { naturalLanguageSearchCandidates } from '../services/search.js';

export const candidatesRouter = Router();

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOADS_DIR),
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname);
    cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});
const upload = multer({ storage, limits: { fileSize: 30 * 1024 * 1024 } });

const ALLOWED_AUDIO_EXTS = new Set(['.m4a', '.mp3', '.wav', '.ogg', '.webm', '.aac', '.flac', '.mp4']);
const audioStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(AUDIO_DIR, { recursive: true });
    cb(null, AUDIO_DIR);
  },
  filename: (_req, file, cb) => {
    const rawExt = path.extname(file.originalname).toLowerCase();
    const ext = ALLOWED_AUDIO_EXTS.has(rawExt) ? rawExt : '.m4a';
    cb(null, `call-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});
const uploadAudio = multer({
  storage: audioStorage,
  limits: { fileSize: 100 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ALLOWED_AUDIO_EXTS.has(ext) || file.mimetype.startsWith('audio/') || file.mimetype === 'video/webm') {
      cb(null, true);
    } else {
      cb(new Error('仅支持上传 .m4a / .mp3 / .wav / .ogg / .webm 音频文件'));
    }
  },
});

const wechatUpload = upload.fields([
  { name: 'file', maxCount: 1 },
  { name: 'files', maxCount: 6 },
]);

function hydrateActivityRow(row: any) {
  if (!row) return row;
  let screenshots: string[] = [];
  try {
    const parsed = JSON.parse(row.screenshots_json || '[]');
    if (Array.isArray(parsed)) screenshots = parsed.map(String).filter(Boolean);
  } catch {}
  if (screenshots.length === 0 && row.screenshot_path) {
    screenshots = [String(row.screenshot_path)];
  }
  let structured_summary_obj: InterviewSummary6D | null = null;
  if (row.structured_summary) {
    try {
      const parsed = JSON.parse(row.structured_summary);
      if (parsed && typeof parsed === 'object') structured_summary_obj = parsed;
    } catch {}
  }
  return {
    ...row,
    screenshots,
    structured_summary_obj,
  };
}

const VALID_REC_STAGE_SET = new Set(['待推荐', '已推荐', '面试中', '谈薪中', 'Offer', '已入职', '已淘汰']);
const STAGE_PROGRESS_PRIORITY: Record<string, number> = {
  新入库: 0,
  已触达: 1,
  沟通中: 2,
  已推荐: 3,
  面试中: 4,
  谈薪中: 5,
  Offer: 6,
  已入职: 7,
};

function syncRecommendationStageFromFollowUp(
  candidateId: number,
  recommendationId: number,
  targetStage: string
): { updated: boolean; recommendation: any | null } {
  if (!recommendationId || !VALID_REC_STAGE_SET.has(targetStage)) {
    return { updated: false, recommendation: null };
  }
  const existing = db
    .prepare('SELECT * FROM recommendations WHERE id = ? AND candidate_id = ?')
    .get(recommendationId, candidateId) as any;
  if (!existing) return { updated: false, recommendation: null };

  if (existing.stage !== targetStage) {
    db.prepare(
      `UPDATE recommendations SET stage = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(targetStage, recommendationId);

    const cand = db.prepare('SELECT status FROM candidates WHERE id = ?').get(candidateId) as any;
    if (
      cand &&
      (STAGE_PROGRESS_PRIORITY[targetStage] ?? -1) > (STAGE_PROGRESS_PRIORITY[cand.status] ?? -1)
    ) {
      db.prepare(`UPDATE candidates SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
        targetStage,
        candidateId
      );
    }

    const demand = db.prepare('SELECT company_name FROM demands WHERE id = ?').get(existing.demand_id) as any;
    db.prepare(`
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
      VALUES (?, '系统', '状态变更', ?, ?, ?)
    `).run(
      candidateId,
      `微信同步「${demand?.company_name || ''}」推荐阶段：${existing.stage} → ${targetStage}`,
      existing.stage,
      targetStage
    );
  }

  const updated = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(recommendationId);
  return { updated: true, recommendation: updated };
}

function decodeOriginalName(raw: string): string {
  try {
    return Buffer.from(raw, 'latin1').toString('utf8');
  } catch {
    return raw;
  }
}

function safeUnlink(filePath?: string | null): void {
  if (!filePath) return;
  try {
    if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
  } catch {
    // ignore
  }
}

function safeUnlinkUploadRelative(relPath?: string | null): void {
  if (!relPath) return;
  const normalized = path.normalize(relPath).replace(/^(\.\.[/\\])+/, '');
  const full = path.resolve(UPLOADS_DIR, normalized);
  if (!full.startsWith(path.resolve(UPLOADS_DIR))) return;
  safeUnlink(full);
}

export function saveDataUrlScreenshot(imageDataUrl: string): string {
  const match = imageDataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/i);
  if (!match) {
    throw new Error('无效的截图数据格式');
  }
  const rawExt = match[1].toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const buf = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
  if (buf.length === 0 || buf.length > 20 * 1024 * 1024) {
    throw new Error('截图大小异常（需在 1B ~ 20MB 之间）');
  }
  fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
  const fileName = `wx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const fullPath = path.join(SCREENSHOTS_DIR, fileName);
  fs.writeFileSync(fullPath, buf);
  return `screenshots/${fileName}`;
}

function parseBirthYear(raw: unknown): number | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const n = Number(raw);
  const currentYear = new Date().getFullYear();
  if (!Number.isFinite(n) || n < 1940 || n > currentYear) return null;
  return Math.trunc(n);
}

function sanitizeEduList(raw: unknown): EducationEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((e: any) => {
      if (!e || typeof e !== 'object') return null;
      const degree = String(e.degree || '').trim();
      const school = String(e.school || '').trim();
      const major = String(e.major || '').trim();
      const start_year =
        e.start_year !== undefined && e.start_year !== null && e.start_year !== '' && Number.isFinite(Number(e.start_year))
          ? Math.trunc(Number(e.start_year))
          : null;
      const end_year =
        e.end_year !== undefined && e.end_year !== null && e.end_year !== '' && Number.isFinite(Number(e.end_year))
          ? Math.trunc(Number(e.end_year))
          : null;
      if (!degree && !school) return null;
      return { degree, school, major, start_year, end_year };
    })
    .filter(Boolean) as EducationEntry[];
}

export function insertNewCandidate(payload: Record<string, any>, activityNote: string) {
  const university = String(payload.university || '').trim();
  const eduHistory = sanitizeEduList(payload.education_history);
  const inputTags = Array.isArray(payload.school_tags) ? payload.school_tags.map(String) : [];
  const schoolTags = inferSchoolTagsFromProfile(university, eduHistory, inputTags);
  const birthYear = parseBirthYear(payload.birth_year);
  const rawAge =
    payload.age !== undefined && payload.age !== null && payload.age !== '' && Number.isFinite(Number(payload.age))
      ? Math.trunc(Number(payload.age))
      : null;
  const effectiveAge = computeEffectiveAge(rawAge, birthYear);
  const status = payload.status || '新入库';

  const info = db
    .prepare(`
      INSERT INTO candidates (
        name, status, highest_degree, university, school_tags, work_years, overseas_years,
        gender, age, birth_year, education_history,
        expected_salary_min, expected_salary_max, expected_salary_text,
        talent_types, current_company, current_title, location, phone, email, wechat,
        skills, summary, raw_resume_text, resume_file_name, resume_stored_path, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      String(payload.name || '未命名候选人').trim(),
      status,
      String(payload.highest_degree || '').trim(),
      university,
      JSON.stringify(schoolTags),
      payload.work_years ?? null,
      payload.overseas_years ?? null,
      String(payload.gender || '').trim(),
      effectiveAge,
      birthYear,
      JSON.stringify(eduHistory),
      payload.expected_salary_min ?? null,
      payload.expected_salary_max ?? null,
      String(payload.expected_salary_text || '').trim(),
      JSON.stringify(Array.isArray(payload.talent_types) ? payload.talent_types : []),
      String(payload.current_company || '').trim(),
      String(payload.current_title || '').trim(),
      String(payload.location || '').trim(),
      String(payload.phone || '').trim(),
      String(payload.email || '').trim(),
      String(payload.wechat || '').trim(),
      JSON.stringify(Array.isArray(payload.skills) ? payload.skills : []),
      String(payload.summary || '').trim(),
      String(payload.raw_resume_text || ''),
      String(payload.resume_file_name || ''),
      String(payload.resume_stored_path || ''),
      String(payload.notes || '').trim()
    );

  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, new_status)
    VALUES (?, '系统', '状态变更', ?, ?)
  `).run(info.lastInsertRowid, activityNote, status);

  const newId = Number(info.lastInsertRowid);
  syncCandidateIndex(newId);
  triggerPreMatchForCandidateAsync(newId);

  const created = db.prepare('SELECT * FROM candidates WHERE id = ?').get(newId);
  return hydrateCandidateRow(created);
}

candidatesRouter.get('/', (req, res) => {
  const { status, degree, school_tag, q } = req.query;
  const conditions: string[] = ['c.deleted_at IS NULL'];
  const params: any[] = [];

  if (status && status !== 'all') {
    conditions.push('c.status = ?');
    params.push(String(status));
  }
  if (degree && degree !== 'all') {
    conditions.push('c.highest_degree = ?');
    params.push(String(degree));
  }
  if (school_tag && school_tag !== 'all') {
    conditions.push('c.school_tags LIKE ?');
    params.push(`%"${String(school_tag)}"%`);
  }
  if (q && String(q).trim()) {
    const like = `%${String(q).trim()}%`;
    conditions.push(
      '(c.name LIKE ? OR c.university LIKE ? OR c.current_company LIKE ? OR c.current_title LIKE ? OR c.skills LIKE ? OR c.summary LIKE ? OR c.school_tags LIKE ? OR c.location LIKE ? OR c.phone LIKE ? OR c.wechat LIKE ?)'
    );
    params.push(like, like, like, like, like, like, like, like, like, like);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const rows = db
    .prepare(`
      SELECT
        c.*,
        (SELECT COUNT(*) FROM recommendations r JOIN demands d ON d.id = r.demand_id WHERE r.candidate_id = c.id AND d.deleted_at IS NULL) as rec_count,
        (SELECT COUNT(*) FROM candidate_activities a WHERE a.candidate_id = c.id) as activity_count
      FROM candidates c
      ${where}
      ORDER BY c.updated_at DESC
    `)
    .all(...params)
    .map(hydrateCandidateRow);

  res.json(rows);
});

// Recycle Bin list (must be declared BEFORE /:id)
candidatesRouter.get('/trash', (_req, res) => {
  const rows = db
    .prepare(`
      SELECT
        c.*,
        (SELECT COUNT(*) FROM recommendations r WHERE r.candidate_id = c.id) as rec_count,
        (SELECT COUNT(*) FROM candidate_activities a WHERE a.candidate_id = c.id) as activity_count
      FROM candidates c
      WHERE c.deleted_at IS NOT NULL
      ORDER BY c.deleted_at DESC
    `)
    .all()
    .map(hydrateCandidateRow);
  res.json(rows);
});

// Natural Language Candidate Search (LLM + local regex fallback -> SQL hard filters -> FTS5 + Vector hybrid rank)
candidatesRouter.post('/nl-search', async (req, res) => {
  try {
    const query = String(req.body?.query || '').trim();
    const hardFilters = req.body?.hardFilters;
    const semanticQuery = req.body?.semanticQuery;
    if (!query && !hardFilters) {
      return res.status(400).json({ error: '请输入自然语言找人条件' });
    }
    const result = await naturalLanguageSearchCandidates({
      query,
      hardFilters,
      semanticQuery,
    });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '自然语言搜人失败' });
  }
});

// Multi-factor deduplication check
candidatesRouter.post('/dedup-check', (req, res) => {
  const result = findDuplicateCandidates({
    name: req.body?.name,
    phone: req.body?.phone,
    email: req.body?.email,
    wechat: req.body?.wechat,
    university: req.body?.university,
    current_company: req.body?.current_company,
    exclude_id: req.body?.exclude_id,
  });
  res.json(result);
});

// Resolve a pending duplicate from batch upload or manual form
candidatesRouter.post('/resolve-duplicate', (req, res) => {
  try {
    const { action, targetId, candidateData = {}, sourceLabel } = req.body;
    if (!['merge', 'skip', 'create'].includes(action)) {
      return res.status(400).json({ error: '无效的查重处理策略，支持 merge / skip / create' });
    }

    if (action === 'skip') {
      if (candidateData?.resume_stored_path) {
        safeUnlinkUploadRelative(candidateData.resume_stored_path);
      }
      return res.json({ ok: true, skipped: true });
    }

    if (action === 'merge') {
      const id = Number(targetId);
      if (!id) return res.status(400).json({ error: '缺少合并目标候选人 ID' });
      const merged = mergeCandidateRecord(id, candidateData, {
        sourceLabel: sourceLabel || candidateData.resume_file_name || '重复简历合并',
      });
      return res.json({ ok: true, merged: true, candidate: merged });
    }

    // action === 'create'
    const created = insertNewCandidate(
      candidateData,
      sourceLabel ? `通过「${sourceLabel}」确认新建入库` : '确认查重后新建入库'
    );
    return res.status(201).json({ ok: true, created: true, candidate: created });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '处理重复候选人失败' });
  }
});

candidatesRouter.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!row) return res.status(404).json({ error: '候选人不存在' });

  const activities = (
    db
      .prepare('SELECT * FROM candidate_activities WHERE candidate_id = ? ORDER BY created_at DESC, id DESC')
      .all(id) as any[]
  ).map(hydrateActivityRow);

  const recommendations = (
    db
      .prepare(`
        SELECT r.*, d.company_name, d.group_name, d.directions, d.priority, d.location, d.is_confidential, d.confidential_note, d.no_ai_comment
        FROM recommendations r
        JOIN demands d ON d.id = r.demand_id
        WHERE r.candidate_id = ? AND d.deleted_at IS NULL
        ORDER BY r.updated_at DESC
      `)
      .all(id) as any[]
  ).map((r) => ({
    ...r,
    has_report: Boolean(r.report_content && String(r.report_content).trim()),
  }));

  res.json({
    ...hydrateCandidateRow(row),
    activities,
    recommendations,
  });
});

candidatesRouter.post('/', (req, res) => {
  const b = req.body;
  if (!b.name || !String(b.name).trim()) {
    return res.status(400).json({ error: '请填写候选人姓名' });
  }

  const onDuplicate = String(b.onDuplicate || 'warn') as 'warn' | 'merge' | 'skip' | 'create';

  if (onDuplicate !== 'create') {
    const dedup = findDuplicateCandidates({
      name: b.name,
      phone: b.phone,
      email: b.email,
      wechat: b.wechat,
      university: b.university,
      current_company: b.current_company,
    });

    if (dedup.hasDuplicates) {
      if (onDuplicate === 'skip') {
        return res.status(200).json({ skipped: true, matches: dedup.matches });
      }
      if (onDuplicate === 'merge') {
        const targetId = Number(b.mergeTargetId) || dedup.matches[0].candidate.id;
        const merged = mergeCandidateRecord(targetId, b, { sourceLabel: '手动建档合并' });
        return res.status(200).json({ merged: true, candidate: merged });
      }
      // Default: 'warn'
      return res.status(409).json({
        error: '检测到高置信或疑似重复候选人，请选择合并更新、跳过或强制新建',
        duplicateWarning: true,
        ...dedup,
      });
    }
  }

  const created = insertNewCandidate(b, '手动建档入库');
  res.status(201).json(created);
});

candidatesRouter.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
  if (!existing) return res.status(404).json({ error: '候选人不存在' });

  const b = req.body;
  const university = b.university !== undefined ? String(b.university).trim() : existing.university;
  const existingEdu = (() => {
    try {
      const a = JSON.parse(existing.education_history || '[]');
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  })();
  const eduHistory = b.education_history !== undefined ? sanitizeEduList(b.education_history) : existingEdu;

  const uniOrEduChanged =
    (b.university !== undefined && university !== existing.university) || b.education_history !== undefined;

  let baseTags: string[];
  if (b.school_tags !== undefined) {
    baseTags = Array.isArray(b.school_tags) ? b.school_tags.map(String) : [];
  } else if (uniOrEduChanged) {
    // Recompute cleanly from updated university + education_history so stale tags are cleared
    baseTags = [];
  } else {
    try {
      const parsed = JSON.parse(existing.school_tags || '[]');
      baseTags = Array.isArray(parsed) ? parsed : [];
    } catch {
      baseTags = [];
    }
  }
  const schoolTags = inferSchoolTagsFromProfile(university, eduHistory, baseTags);

  const nextBirthYear = b.birth_year !== undefined ? parseBirthYear(b.birth_year) : existing.birth_year;
  const rawAge = b.age !== undefined ? b.age : existing.age;
  const nextAge = computeEffectiveAge(rawAge, nextBirthYear);
  const newStatus = b.status ?? existing.status;

  db.prepare(`
    UPDATE candidates SET
      name = ?, status = ?, highest_degree = ?, university = ?, school_tags = ?,
      work_years = ?, overseas_years = ?, gender = ?, age = ?, birth_year = ?, education_history = ?,
      expected_salary_min = ?, expected_salary_max = ?, expected_salary_text = ?,
      talent_types = ?, current_company = ?, current_title = ?, location = ?,
      phone = ?, email = ?, wechat = ?, skills = ?, summary = ?, notes = ?,
      updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(
    b.name !== undefined ? String(b.name).trim() || existing.name : existing.name,
    newStatus,
    b.highest_degree ?? existing.highest_degree,
    university,
    JSON.stringify(schoolTags),
    b.work_years !== undefined ? b.work_years : existing.work_years,
    b.overseas_years !== undefined ? b.overseas_years : existing.overseas_years,
    b.gender ?? existing.gender,
    nextAge,
    nextBirthYear,
    JSON.stringify(eduHistory),
    b.expected_salary_min !== undefined ? b.expected_salary_min : existing.expected_salary_min,
    b.expected_salary_max !== undefined ? b.expected_salary_max : existing.expected_salary_max,
    b.expected_salary_text ?? existing.expected_salary_text,
    b.talent_types !== undefined ? JSON.stringify(b.talent_types) : existing.talent_types,
    b.current_company ?? existing.current_company,
    b.current_title ?? existing.current_title,
    b.location ?? existing.location,
    b.phone ?? existing.phone,
    b.email ?? existing.email,
    b.wechat ?? existing.wechat,
    b.skills !== undefined ? JSON.stringify(b.skills) : existing.skills,
    b.summary ?? existing.summary,
    b.notes ?? existing.notes,
    id
  );

  if (newStatus !== existing.status) {
    db.prepare(`
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
      VALUES (?, '系统', '状态变更', ?, ?, ?)
    `).run(id, `状态由「${existing.status}」更新为「${newStatus}」`, existing.status, newStatus);
  }

  syncCandidateIndex(id);

  const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  res.json(hydrateCandidateRow(updated));
});

// Soft delete candidate
candidatesRouter.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!existing) return res.status(404).json({ error: '候选人不存在' });

  db.prepare(
    `UPDATE candidates SET deleted_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(id);
  syncCandidateIndex(id);
  res.json({ ok: true, softDeleted: true });
});

// Restore soft-deleted candidate
candidatesRouter.post('/:id/restore', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NOT NULL').get(id);
  if (!existing) return res.status(404).json({ error: '回收站中未找到该候选人' });

  db.prepare(`UPDATE candidates SET deleted_at = NULL, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(id);
  syncCandidateIndex(id);
  const restored = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  res.json({ ok: true, candidate: hydrateCandidateRow(restored) });
});

// Permanently delete candidate and clean up resume file, activity screenshots & audio files from disk
candidatesRouter.delete('/:id/permanent', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT resume_stored_path FROM candidates WHERE id = ?').get(id) as any;
  if (existing?.resume_stored_path) {
    safeUnlinkUploadRelative(existing.resume_stored_path);
  }
  const actAssets = db
    .prepare(
      `SELECT screenshot_path, screenshots_json, audio_path
       FROM candidate_activities
       WHERE candidate_id = ? AND (screenshot_path != '' OR screenshots_json != '[]' OR audio_path != '')`
    )
    .all(id) as Array<{ screenshot_path: string; screenshots_json: string; audio_path: string }>;
  const relPaths = new Set<string>();
  for (const row of actAssets) {
    if (row.screenshot_path) relPaths.add(row.screenshot_path);
    if (row.audio_path) relPaths.add(row.audio_path);
    try {
      const arr = JSON.parse(row.screenshots_json || '[]');
      if (Array.isArray(arr)) {
        for (const p of arr) if (p) relPaths.add(String(p));
      }
    } catch {}
  }
  for (const rel of relPaths) {
    safeUnlinkUploadRelative(rel);
  }
  db.prepare('DELETE FROM candidates WHERE id = ?').run(id);
  syncCandidateIndex(id);
  res.json({ ok: true, permanent: true });
});

// Single or batch resume upload + AI parse + deduplication strategy
candidatesRouter.post('/parse-resume', upload.array('files', 20), async (req, res) => {
  try {
    const files = (req.files as Express.Multer.File[]) || [];
    const rawText = String(req.body.text || '').trim();
    const onDuplicate = String(req.body.onDuplicate || 'warn') as 'warn' | 'merge' | 'skip' | 'create';
    const createdList: any[] = [];
    const mergedList: any[] = [];
    const skippedList: Array<{ file: string; reason: string }> = [];
    const duplicates: Array<{
      file: string;
      parsed: any;
      matches: any[];
    }> = [];
    const errors: Array<{ file: string; error: string }> = [];

    if (files.length === 0 && !rawText) {
      return res.status(400).json({ error: '请上传简历文件（PDF/Word/图片）或粘贴简历文本' });
    }

    const hasModel = Boolean(getActiveProvider('text'));

    // Handle pasted text resume
    if (files.length === 0 && rawText) {
      const parsed = hasModel
        ? await parseCandidateWithAI({ text: rawText, fileName: '粘贴简历' })
        : {
            name: '新候选人(待补充)',
            highest_degree: '',
            university: '',
            school_tags: [],
            work_years: null,
            overseas_years: null,
            gender: '',
            age: null,
            birth_year: null,
            education_history: [],
            expected_salary_min: null,
            expected_salary_max: null,
            expected_salary_text: '',
            talent_types: [],
            current_company: '',
            current_title: '',
            location: '',
            phone: '',
            email: '',
            wechat: '',
            skills: [],
            summary: rawText.slice(0, 120),
          };

      const candidatePayload = { ...parsed, raw_resume_text: rawText };
      const dedup = onDuplicate === 'create' ? { hasDuplicates: false, matches: [] } : findDuplicateCandidates(parsed);

      if (dedup.hasDuplicates) {
        if (onDuplicate === 'merge') {
          const merged = mergeCandidateRecord(dedup.matches[0].candidate.id, candidatePayload, {
            sourceLabel: '粘贴简历文本',
          });
          mergedList.push(merged);
        } else if (onDuplicate === 'skip') {
          skippedList.push({ file: '粘贴简历', reason: dedup.matches[0].reasons.join('；') });
        } else {
          duplicates.push({ file: '粘贴简历', parsed: candidatePayload, matches: dedup.matches });
        }
      } else {
        const created = insertNewCandidate(candidatePayload, `通过粘贴文本${hasModel ? ' AI 解析入库' : '本地建档入库'}`);
        createdList.push(created);
      }

      return res.status(201).json({
        created: createdList,
        merged: mergedList,
        skipped: skippedList,
        duplicates,
        errors,
        usedAI: hasModel,
      });
    }

    // Handle uploaded files
    for (const file of files) {
      const originalName = decodeOriginalName(file.originalname);
      let keepFile = false;
      try {
        const extracted = await extractTextFromFile(file.path, file.mimetype);
        const parsed = hasModel
          ? await parseCandidateWithAI({
              text: extracted.isImage ? undefined : extracted.text,
              imageDataUrl: extracted.imageDataUrl,
              fileName: originalName,
            })
          : {
              name: originalName.replace(/\.[^.]+$/, ''),
              highest_degree: '',
              university: '',
              school_tags: [],
              work_years: null,
              overseas_years: null,
              gender: '',
              age: null,
              birth_year: null,
              education_history: [],
              expected_salary_min: null,
              expected_salary_max: null,
              expected_salary_text: '',
              talent_types: [],
              current_company: '',
              current_title: '',
              location: '',
              phone: '',
              email: '',
              wechat: '',
              skills: [],
              summary: extracted.text.slice(0, 140) || '已上传简历文件（配置模型 API Key 后可自动深度解析）',
            };

        const candidatePayload = {
          ...parsed,
          raw_resume_text: extracted.text.slice(0, 50000),
          resume_file_name: originalName,
          resume_stored_path: file.filename,
        };

        const dedup =
          onDuplicate === 'create' ? { hasDuplicates: false, matches: [] } : findDuplicateCandidates(parsed);

        if (dedup.hasDuplicates) {
          if (onDuplicate === 'merge') {
            keepFile = true;
            const merged = mergeCandidateRecord(dedup.matches[0].candidate.id, candidatePayload, {
              sourceLabel: originalName,
            });
            mergedList.push(merged);
          } else if (onDuplicate === 'skip') {
            // Do not keep file — cleaned up in finally
            skippedList.push({ file: originalName, reason: dedup.matches[0].reasons.join('；') });
          } else {
            // 'warn': keep temp file temporarily so user can choose merge/create; frontend calls resolve-duplicate(skip) to clean up
            keepFile = true;
            duplicates.push({
              file: originalName,
              parsed: candidatePayload,
              matches: dedup.matches,
            });
          }
        } else {
          keepFile = true;
          const created = insertNewCandidate(
            candidatePayload,
            `通过简历「${originalName}」${hasModel ? 'AI 多模态解析入库' : '本地建档入库'}`
          );
          createdList.push(created);
        }
      } catch (e: any) {
        errors.push({ file: originalName, error: e.message || '解析失败' });
      } finally {
        if (!keepFile) {
          safeUnlink(file.path);
        }
      }
    }

    res.status(201).json({
      created: createdList,
      merged: mergedList,
      skipped: skippedList,
      duplicates,
      errors,
      usedAI: hasModel,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '简历解析失败' });
  }
});

// WeChat single or multi-image screenshot / pasted chat log -> AI parse & persist screenshots & update candidate + recommendation stage
candidatesRouter.post('/:id/wechat-update', wechatUpload, async (req, res) => {
  const savedScreenshotRelPaths: string[] = [];
  let persistedInDb = false;
  try {
    const id = Number(req.params.id);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });

    const text = String(req.body.text || '').trim();
    const channel = String(req.body.channel || '微信');
    const imageDataUrlsForAI: string[] = [];

    // 1. Collect multipart uploaded files ('files' and/or legacy 'file')
    const fileMap = (req.files || {}) as Record<string, Express.Multer.File[]>;
    const uploadedFiles = [...(fileMap.file || []), ...(fileMap.files || [])].slice(0, 6);
    for (const f of uploadedFiles) {
      savedScreenshotRelPaths.push(f.filename);
      const extracted = await extractTextFromFile(f.path, f.mimetype);
      if (extracted.imageDataUrl) imageDataUrlsForAI.push(extracted.imageDataUrl);
    }

    // 2. Collect base64 data URLs ('imageDataUrls' array or legacy 'imageDataUrl')
    let rawDataUrls: string[] = [];
    if (Array.isArray(req.body.imageDataUrls)) {
      rawDataUrls = req.body.imageDataUrls.map(String).filter((s: string) => s.trim());
    } else if (typeof req.body.imageDataUrls === 'string' && req.body.imageDataUrls.trim()) {
      try {
        const parsedArr = JSON.parse(req.body.imageDataUrls);
        if (Array.isArray(parsedArr)) rawDataUrls = parsedArr.map(String).filter((s: string) => s.trim());
      } catch {}
    }
    if (rawDataUrls.length === 0 && typeof req.body.imageDataUrl === 'string' && req.body.imageDataUrl.trim()) {
      rawDataUrls = [req.body.imageDataUrl.trim()];
    }

    for (const dataUrl of rawDataUrls.slice(0, Math.max(0, 6 - savedScreenshotRelPaths.length))) {
      const rel = saveDataUrlScreenshot(dataUrl);
      savedScreenshotRelPaths.push(rel);
      imageDataUrlsForAI.push(dataUrl);
    }

    if (!text && imageDataUrlsForAI.length === 0) {
      return res.status(400).json({ error: '请粘贴微信聊天截图（支持最多 6 张）或输入沟通文字' });
    }

    // Load active recommendations for this candidate so AI can detect which client/position is progressing
    const candRecs = db
      .prepare(`
        SELECT r.id, r.demand_id, d.group_name, d.company_name, d.directions, r.stage
        FROM recommendations r
        JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL
        WHERE r.candidate_id = ?
        ORDER BY r.updated_at DESC
      `)
      .all(id) as Array<{
      id: number;
      demand_id: number;
      group_name: string;
      company_name: string;
      directions: string;
      stage: string;
    }>;

    const parsed = await parseWechatUpdateWithAI({
      candidateName: candidate.name,
      currentStatus: candidate.status,
      text: text || undefined,
      imageDataUrls: imageDataUrlsForAI.length > 0 ? imageDataUrlsForAI : undefined,
      recommendations: candRecs,
    });

    const autoApply = req.body.autoApply !== 'false' && req.body.autoApply !== false;
    let createdTask: any = null;
    let updatedRecommendation: any = null;
    const primaryScreenshot = savedScreenshotRelPaths[0] || '';

    if (autoApply) {
      const nextStatus = parsed.suggested_status || candidate.status;
      db.prepare(`
        UPDATE candidates SET
          status = ?,
          expected_salary_min = COALESCE(?, expected_salary_min),
          expected_salary_max = COALESCE(?, expected_salary_max),
          expected_salary_text = CASE WHEN ? != '' THEN ? ELSE expected_salary_text END,
          updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(
        nextStatus,
        parsed.expected_salary_min,
        parsed.expected_salary_max,
        parsed.expected_salary_text,
        parsed.expected_salary_text,
        id
      );

      const content = parsed.next_action
        ? `${parsed.summary}\n下一步：${parsed.next_action}`
        : parsed.summary;

      db.prepare(`
        INSERT INTO candidate_activities (
          candidate_id, channel, activity_type, content, old_status, new_status, screenshot_path, screenshots_json
        ) VALUES (?, ?, '截图解析', ?, ?, ?, ?, ?)
      `).run(
        id,
        channel,
        content,
        candidate.status,
        nextStatus,
        primaryScreenshot,
        JSON.stringify(savedScreenshotRelPaths)
      );
      persistedInDb = true;
      syncCandidateIndex(id);

      // Optional recommendation stage sync (explicit params or AI-detected when syncRecommendation !== false)
      const explicitRecId = Number(req.body.recommendationId || req.body.matched_recommendation_id || 0);
      const explicitRecStage = String(
        req.body.recommendationStage || req.body.suggested_recommendation_stage || ''
      ).trim();
      const targetRecId = explicitRecId || parsed.matched_recommendation_id || 0;
      const targetRecStage = explicitRecStage || parsed.suggested_recommendation_stage || '';
      const shouldSyncRec =
        req.body.syncRecommendation === true ||
        req.body.syncRecommendation === 'true' ||
        (req.body.syncRecommendation !== false &&
          req.body.syncRecommendation !== 'false' &&
          Boolean(explicitRecId && explicitRecStage));

      if (shouldSyncRec && targetRecId && targetRecStage) {
        const syncRes = syncRecommendationStageFromFollowUp(id, targetRecId, targetRecStage);
        updatedRecommendation = syncRes.recommendation;
      }

      // Optional auto-creation of follow-up task when requested
      if (req.body.createTask === true || req.body.createTask === 'true') {
        const taskTitle = String(req.body.taskTitle || parsed.suggested_task?.title || '').trim();
        const taskDueAt = String(req.body.taskDueAt || parsed.suggested_task?.due_at || '').trim();
        if (taskTitle && taskDueAt) {
          const tInfo = db
            .prepare(`
              INSERT INTO follow_up_tasks (title, task_type, candidate_id, recommendation_id, due_at, priority, status, note)
              VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
            `)
            .run(
              taskTitle,
              parsed.suggested_task?.task_type || 'follow_up',
              id,
              targetRecId || null,
              taskDueAt,
              parsed.suggested_task?.priority || 'normal',
              parsed.suggested_task?.note || parsed.next_action || ''
            );
          createdTask = db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(tInfo.lastInsertRowid);
        }
      }
    }

    const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
    res.json({
      parsed,
      suggested_task: parsed.suggested_task || null,
      created_task: createdTask,
      updated_recommendation: updatedRecommendation,
      screenshot_path: primaryScreenshot,
      screenshots: savedScreenshotRelPaths,
      candidate: hydrateCandidateRow(updated),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '微信记录解析失败' });
  } finally {
    if (!persistedInDb && savedScreenshotRelPaths.length > 0) {
      for (const rel of savedScreenshotRelPaths) {
        safeUnlinkUploadRelative(rel);
      }
    }
  }
});

// Commit a previously previewed WeChat parse result (multi-image screenshots + optional recommendation stage sync + follow-up task)
candidatesRouter.post('/:id/wechat-commit', (req, res) => {
  try {
    const id = Number(req.params.id);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });

    const {
      channel = '微信',
      summary = '',
      suggested_status,
      expected_salary_min = null,
      expected_salary_max = null,
      expected_salary_text = '',
      next_action = '',
      imageDataUrl = '',
      imageDataUrls = [],
      syncRecommendation = false,
      recommendationId = null,
      recommendationStage = '',
      createTask = false,
      task = null,
    } = req.body;

    const rawImages: string[] = Array.isArray(imageDataUrls) && imageDataUrls.length > 0
      ? imageDataUrls.map(String).filter((s: string) => s.trim()).slice(0, 6)
      : imageDataUrl && String(imageDataUrl).trim()
        ? [String(imageDataUrl).trim()]
        : [];

    const savedScreenshots: string[] = [];
    for (const img of rawImages) {
      savedScreenshots.push(saveDataUrlScreenshot(img));
    }
    const primaryScreenshot = savedScreenshots[0] || '';

    const nextStatus = String(suggested_status || candidate.status).trim() || candidate.status;
    db.prepare(`
      UPDATE candidates SET
        status = ?,
        expected_salary_min = COALESCE(?, expected_salary_min),
        expected_salary_max = COALESCE(?, expected_salary_max),
        expected_salary_text = CASE WHEN ? != '' THEN ? ELSE expected_salary_text END,
        updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(
      nextStatus,
      expected_salary_min,
      expected_salary_max,
      String(expected_salary_text || ''),
      String(expected_salary_text || ''),
      id
    );

    const content = next_action ? `${summary}\n下一步：${next_action}` : summary || '已更新微信跟进进度';
    db.prepare(`
      INSERT INTO candidate_activities (
        candidate_id, channel, activity_type, content, old_status, new_status, screenshot_path, screenshots_json
      ) VALUES (?, ?, '截图解析', ?, ?, ?, ?, ?)
    `).run(
      id,
      channel,
      content,
      candidate.status,
      nextStatus,
      primaryScreenshot,
      JSON.stringify(savedScreenshots)
    );
    syncCandidateIndex(id);

    let updatedRecommendation: any = null;
    const recIdNum = Number(recommendationId || 0);
    if (syncRecommendation && recIdNum && recommendationStage) {
      const syncRes = syncRecommendationStageFromFollowUp(id, recIdNum, String(recommendationStage).trim());
      updatedRecommendation = syncRes.recommendation;
    }

    let createdTask: any = null;
    if (createTask && task && String(task.title || '').trim()) {
      const dueAt = String(task.due_at || '').trim().replace('T', ' ');
      const tInfo = db
        .prepare(`
          INSERT INTO follow_up_tasks (title, task_type, candidate_id, recommendation_id, due_at, priority, status, note)
          VALUES (?, ?, ?, ?, ?, ?, 'pending', ?)
        `)
        .run(
          String(task.title).trim(),
          String(task.task_type || 'follow_up'),
          id,
          recIdNum || null,
          dueAt || new Date(Date.now() + 86400_000).toISOString().slice(0, 16).replace('T', ' '),
          String(task.priority || 'normal'),
          String(task.note || next_action || '')
        );
      createdTask = db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(tInfo.lastInsertRowid);
    }

    const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
    res.json({
      ok: true,
      screenshot_path: primaryScreenshot,
      screenshots: savedScreenshots,
      updated_recommendation: updatedRecommendation,
      created_task: createdTask,
      candidate: hydrateCandidateRow(updated),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '保存微信跟进失败' });
  }
});

// Phase 2C: Upload phone call audio -> Mac Local Whisper / Cloud ASR transcribe -> 6-dim structured interview summary
candidatesRouter.post('/:id/transcribe-audio', (req, res) => {
  uploadAudio.single('file')(req, res, async (err: any) => {
    if (err) {
      return res.status(400).json({ error: err.message || '上传录音文件失败' });
    }
    const id = Number(req.params.id);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!candidate) {
      if (req.file) safeUnlink(req.file.path);
      return res.status(404).json({ error: '候选人不存在' });
    }

    const file = req.file;
    const providedTranscript = String(req.body?.transcript || '').trim();
    if (!file && !providedTranscript) {
      return res.status(400).json({ error: '请上传电话录音文件（.m4a/.mp3/.wav/.ogg/.webm）或粘贴通话文本' });
    }

    const audioRelPath = file ? `audio/${file.filename}` : '';
    try {
      let transcript = providedTranscript;
      let backend = 'manual_text';
      let durationMs = 0;

      if (file && !transcript) {
        const originalName = decodeOriginalName(file.originalname);
        const asrResult = await transcribeAudioFile(file.path, originalName);
        transcript = asrResult.transcript;
        backend = asrResult.backend;
        durationMs = asrResult.durationMs;
      }

      const summarized = await summarizeInterviewTranscript(transcript, candidate);
      res.json({
        audio_path: audioRelPath,
        transcript,
        backend,
        durationMs,
        mode: summarized.mode,
        summary: summarized.summary,
      });
    } catch (e: any) {
      if (audioRelPath) safeUnlinkUploadRelative(audioRelPath);
      const asrStatus = detectAsrEnvironment();
      res.status(asrStatus.activeBackend === 'unavailable' ? 422 : 500).json({
        error: e.message || '音频转写失败',
        asrStatus,
      });
    }
  });
});

// Phase 2C: Summarize pasted interview transcript directly into 6-dim structured headhunter summary (works without Whisper)
candidatesRouter.post('/:id/summarize-interview', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });

    const transcript = String(req.body?.transcript || '').trim();
    const audio_path = String(req.body?.audio_path || '').trim();
    if (!transcript) {
      return res.status(400).json({ error: '请先输入或粘贴电话访谈转写文本' });
    }

    const summarized = await summarizeInterviewTranscript(transcript, candidate);
    res.json({
      audio_path,
      transcript,
      mode: summarized.mode,
      summary: summarized.summary,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '提炼 6 维访谈纪要失败' });
  }
});

// Phase 2C: Persist 6-dim interview summary as activity + optionally backfill candidate profile + create follow-up task
candidatesRouter.post('/:id/apply-interview-summary', (req, res) => {
  try {
    const id = Number(req.params.id);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });

    const {
      transcript = '',
      audio_path = '',
      summary,
      backfillProfile = true,
      backfillFields = { salary: true, location: true, highlights: true, notes: true },
      new_status,
      createTask = false,
      task = null,
    } = req.body || {};

    if (!summary || typeof summary !== 'object') {
      return res.status(400).json({ error: '缺少 6 维结构化访谈纪要内容' });
    }

    const normalizedSummary: InterviewSummary6D = {
      motivation: String(summary.motivation || '').trim(),
      compensation: String(summary.compensation || '').trim(),
      location_constraints: String(summary.location_constraints || '').trim(),
      competing_processes: String(summary.competing_processes || '').trim(),
      key_achievements: String(summary.key_achievements || '').trim(),
      risks_and_next_action: String(summary.risks_and_next_action || '').trim(),
      extracted_salary_min:
        typeof summary.extracted_salary_min === 'number' ? summary.extracted_salary_min : null,
      extracted_salary_max:
        typeof summary.extracted_salary_max === 'number' ? summary.extracted_salary_max : null,
      extracted_salary_text: String(summary.extracted_salary_text || '').trim(),
      extracted_location: String(summary.extracted_location || '').trim(),
      extracted_highlights: String(summary.extracted_highlights || '').trim(),
      suggested_status: String(summary.suggested_status || '').trim(),
      suggested_task: summary.suggested_task || null,
    };

    const content = formatInterviewSummaryForActivity(normalizedSummary);
    const targetStatus = String(new_status || '').trim() || candidate.status;

    const actInfo = db
      .prepare(`
        INSERT INTO candidate_activities (
          candidate_id, channel, activity_type, content, old_status, new_status, audio_path, transcript, structured_summary
        ) VALUES (?, '电话', '访谈纪要', ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        content,
        candidate.status,
        targetStatus,
        String(audio_path || '').trim(),
        String(transcript || '').trim(),
        JSON.stringify(normalizedSummary)
      );

    if (backfillProfile) {
      const bf = backfillFields || {};
      const nextSalaryMin =
        bf.salary !== false && normalizedSummary.extracted_salary_min != null
          ? normalizedSummary.extracted_salary_min
          : candidate.expected_salary_min;
      const nextSalaryMax =
        bf.salary !== false && normalizedSummary.extracted_salary_max != null
          ? normalizedSummary.extracted_salary_max
          : candidate.expected_salary_max;
      const nextSalaryText =
        bf.salary !== false && normalizedSummary.extracted_salary_text
          ? normalizedSummary.extracted_salary_text
          : candidate.expected_salary_text;
      const nextLocation =
        bf.location !== false && normalizedSummary.extracted_location
          ? normalizedSummary.extracted_location
          : candidate.location;
      const nextSummary =
        bf.highlights !== false && normalizedSummary.extracted_highlights
          ? candidate.summary
            ? `${candidate.summary}\n[访谈亮点] ${normalizedSummary.extracted_highlights}`
            : normalizedSummary.extracted_highlights
          : candidate.summary;

      const noteSnippet = [
        `[${new Date().toISOString().slice(0, 10)} 电话访谈]`,
        normalizedSummary.motivation ? `动因：${normalizedSummary.motivation}` : '',
        normalizedSummary.location_constraints ? `城市/家庭：${normalizedSummary.location_constraints}` : '',
        normalizedSummary.competing_processes ? `其他流程：${normalizedSummary.competing_processes}` : '',
        normalizedSummary.risks_and_next_action ? `风险/下一步：${normalizedSummary.risks_and_next_action}` : '',
      ]
        .filter(Boolean)
        .join(' | ');

      const nextNotes =
        bf.notes !== false
          ? candidate.notes
            ? `${candidate.notes}\n${noteSnippet}`
            : noteSnippet
          : candidate.notes;

      db.prepare(`
        UPDATE candidates SET
          status = ?,
          expected_salary_min = ?,
          expected_salary_max = ?,
          expected_salary_text = ?,
          location = ?,
          summary = ?,
          notes = ?,
          updated_at = datetime('now', 'localtime')
        WHERE id = ?
      `).run(
        targetStatus,
        nextSalaryMin,
        nextSalaryMax,
        nextSalaryText,
        nextLocation,
        nextSummary,
        nextNotes,
        id
      );
      syncCandidateIndex(id);
    } else if (targetStatus !== candidate.status) {
      db.prepare(`UPDATE candidates SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
        targetStatus,
        id
      );
      syncCandidateIndex(id);
    }

    let createdTask: any = null;
    const effectiveTask = task || normalizedSummary.suggested_task;
    if (createTask && effectiveTask && String(effectiveTask.title || '').trim()) {
      const dueAt = String(effectiveTask.due_at || '').trim().replace('T', ' ');
      const tInfo = db
        .prepare(`
          INSERT INTO follow_up_tasks (title, task_type, candidate_id, due_at, priority, status, note)
          VALUES (?, ?, ?, ?, ?, 'pending', ?)
        `)
        .run(
          String(effectiveTask.title).trim(),
          String(effectiveTask.task_type || 'follow_up'),
          id,
          dueAt || new Date(Date.now() + 86400_000).toISOString().slice(0, 16).replace('T', ' '),
          String(effectiveTask.priority || 'normal'),
          String(effectiveTask.note || normalizedSummary.risks_and_next_action || '')
        );
      createdTask = db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(tInfo.lastInsertRowid);
    }

    const createdActivity = hydrateActivityRow(
      db.prepare('SELECT * FROM candidate_activities WHERE id = ?').get(actInfo.lastInsertRowid)
    );
    const updatedCandidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);

    res.status(201).json({
      ok: true,
      activity: createdActivity,
      created_task: createdTask,
      candidate: hydrateCandidateRow(updatedCandidate),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '保存访谈纪要失败' });
  }
});

candidatesRouter.post('/:id/activities', (req, res) => {
  const id = Number(req.params.id);
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
  if (!candidate) return res.status(404).json({ error: '候选人不存在' });

  const { channel = '微信', content, new_status, imageDataUrl, imageDataUrls } = req.body;
  const trimmedContent = String(content || '').trim();
  const rawImages: string[] = Array.isArray(imageDataUrls) && imageDataUrls.length > 0
    ? imageDataUrls.map(String).filter((s: string) => s.trim()).slice(0, 6)
    : imageDataUrl && String(imageDataUrl).trim()
      ? [String(imageDataUrl).trim()]
      : [];

  if (!trimmedContent && rawImages.length === 0) {
    return res.status(400).json({ error: '请填写跟进内容或粘贴截图' });
  }

  const savedScreenshots: string[] = [];
  for (const img of rawImages) {
    try {
      savedScreenshots.push(saveDataUrlScreenshot(img));
    } catch (e: any) {
      for (const s of savedScreenshots) safeUnlinkUploadRelative(s);
      return res.status(400).json({ error: e.message || '截图保存失败' });
    }
  }
  const screenshotPath = savedScreenshots[0] || '';

  const targetStatus = new_status || candidate.status;
  if (new_status && new_status !== candidate.status) {
    db.prepare(`UPDATE candidates SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
      new_status,
      id
    );
  } else {
    db.prepare(`UPDATE candidates SET updated_at = datetime('now', 'localtime') WHERE id = ?`).run(id);
  }

  const info = db
    .prepare(`
      INSERT INTO candidate_activities (
        candidate_id, channel, activity_type, content, old_status, new_status, screenshot_path, screenshots_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      channel,
      savedScreenshots.length > 0 ? '截图记录' : '跟进记录',
      trimmedContent || `已上传 ${savedScreenshots.length} 张沟通截图`,
      candidate.status,
      targetStatus,
      screenshotPath,
      JSON.stringify(savedScreenshots)
    );

  const created = hydrateActivityRow(
    db.prepare('SELECT * FROM candidate_activities WHERE id = ?').get(info.lastInsertRowid)
  );
  res.status(201).json(created);
});

candidatesRouter.post('/:id/outreach', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const demandId = req.body.demandId ? Number(req.body.demandId) : undefined;
    const result = await generateOutreachMessage(id, demandId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '生成破冰话术失败' });
  }
});

candidatesRouter.post('/:id/outreach/stream', async (req, res) => {
  const id = Number(req.params.id);
  const demandId = req.body.demandId ? Number(req.body.demandId) : undefined;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const ac = new AbortController();
  req.on('close', () => ac.abort());

  const sendEvent = (obj: Record<string, any>) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  try {
    await streamOutreachMessage(id, demandId, {
      signal: ac.signal,
      onMeta: (meta) => sendEvent({ type: 'meta', ...meta }),
      onThinking: () => sendEvent({ type: 'thinking' }),
      onChunk: (chunk) => sendEvent({ type: 'chunk', chunk }),
    });
    sendEvent({ type: 'done' });
  } catch (err: any) {
    if (!ac.signal.aborted) {
      sendEvent({ type: 'error', error: err.message || '生成破冰话术失败' });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});

candidatesRouter.post('/:id/report', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const demandId = Number(req.body.demandId);
    if (!demandId) return res.status(400).json({ error: '请选择目标客户需求' });
    const result = await generateRecommendationReport(id, demandId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '生成推荐报告失败' });
  }
});

candidatesRouter.post('/:id/report/stream', async (req, res) => {
  const id = Number(req.params.id);
  const demandId = Number(req.body.demandId);
  if (!demandId) return res.status(400).json({ error: '请选择目标客户需求' });

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const ac = new AbortController();
  req.on('close', () => ac.abort());

  const sendEvent = (obj: Record<string, any>) => {
    if (!res.writableEnded) res.write(`data: ${JSON.stringify(obj)}\n\n`);
  };

  try {
    await streamRecommendationReport(id, demandId, {
      signal: ac.signal,
      onMeta: (meta) => sendEvent({ type: 'meta', ...meta }),
      onThinking: () => sendEvent({ type: 'thinking' }),
      onChunk: (chunk) => sendEvent({ type: 'chunk', chunk }),
    });
    sendEvent({ type: 'done' });
  } catch (err: any) {
    if (!ac.signal.aborted) {
      sendEvent({ type: 'error', error: err.message || '生成推荐报告失败' });
    }
  } finally {
    if (!res.writableEnded) res.end();
  }
});
