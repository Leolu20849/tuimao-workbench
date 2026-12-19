import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { db, SCREENSHOTS_DIR, syncCandidateIndex, UPLOADS_DIR } from '../db/database.js';
import {
  computeEffectiveAge,
  extractTextFromFile,
  parseCandidateWithAI,
  parseWechatUpdateWithAI,
} from '../services/parser.js';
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

  const activities = db
    .prepare('SELECT * FROM candidate_activities WHERE candidate_id = ? ORDER BY created_at DESC, id DESC')
    .all(id);

  const recommendations = (
    db
      .prepare(`
        SELECT r.*, d.company_name, d.group_name, d.priority, d.location, d.is_confidential, d.confidential_note, d.no_ai_comment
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

// Permanently delete candidate and clean up resume file & activity screenshots from disk
candidatesRouter.delete('/:id/permanent', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT resume_stored_path FROM candidates WHERE id = ?').get(id) as any;
  if (existing?.resume_stored_path) {
    safeUnlinkUploadRelative(existing.resume_stored_path);
  }
  const screenshots = db
    .prepare("SELECT screenshot_path FROM candidate_activities WHERE candidate_id = ? AND screenshot_path != ''")
    .all(id) as Array<{ screenshot_path: string }>;
  for (const s of screenshots) {
    safeUnlinkUploadRelative(s.screenshot_path);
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

// WeChat screenshot or pasted chat log -> AI parse & persist screenshot & update candidate progress
candidatesRouter.post('/:id/wechat-update', upload.single('file'), async (req, res) => {
  let savedScreenshotRelPath = '';
  let persistedInDb = false;
  try {
    const id = Number(req.params.id);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });

    const text = String(req.body.text || '').trim();
    const channel = String(req.body.channel || '微信');
    let imageDataUrl = String(req.body.imageDataUrl || '').trim();

    if (req.file) {
      savedScreenshotRelPath = req.file.filename;
      const extracted = await extractTextFromFile(req.file.path, req.file.mimetype);
      if (extracted.imageDataUrl) imageDataUrl = extracted.imageDataUrl;
    } else if (imageDataUrl) {
      // Decode base64 data URL and persist to data/uploads/screenshots/
      savedScreenshotRelPath = saveDataUrlScreenshot(imageDataUrl);
    }

    if (!text && !imageDataUrl) {
      return res.status(400).json({ error: '请粘贴微信聊天截图或输入沟通文字' });
    }

    const parsed = await parseWechatUpdateWithAI({
      candidateName: candidate.name,
      currentStatus: candidate.status,
      text: text || undefined,
      imageDataUrl: imageDataUrl || undefined,
    });

    const autoApply = req.body.autoApply !== 'false' && req.body.autoApply !== false;
    let createdTask: any = null;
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
        INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status, screenshot_path)
        VALUES (?, ?, '截图解析', ?, ?, ?, ?)
      `).run(id, channel, content, candidate.status, nextStatus, savedScreenshotRelPath);
      persistedInDb = true;
      syncCandidateIndex(id);

      // Optional auto-creation of follow-up task when requested
      if (req.body.createTask === true || req.body.createTask === 'true') {
        const taskTitle = String(req.body.taskTitle || parsed.suggested_task?.title || '').trim();
        const taskDueAt = String(req.body.taskDueAt || parsed.suggested_task?.due_at || '').trim();
        if (taskTitle && taskDueAt) {
          const tInfo = db
            .prepare(`
              INSERT INTO follow_up_tasks (title, task_type, candidate_id, due_at, priority, status, note)
              VALUES (?, ?, ?, ?, ?, 'pending', ?)
            `)
            .run(
              taskTitle,
              parsed.suggested_task?.task_type || 'follow_up',
              id,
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
      screenshot_path: savedScreenshotRelPath,
      candidate: hydrateCandidateRow(updated),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '微信记录解析失败' });
  } finally {
    if (!persistedInDb && savedScreenshotRelPath) {
      safeUnlinkUploadRelative(savedScreenshotRelPath);
    }
  }
});

// Commit a previously previewed WeChat parse result (optionally creating a follow-up task + saving screenshot)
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
      createTask = false,
      task = null,
    } = req.body;

    let screenshotPath = '';
    if (imageDataUrl && String(imageDataUrl).trim()) {
      screenshotPath = saveDataUrlScreenshot(String(imageDataUrl).trim());
    }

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
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status, screenshot_path)
      VALUES (?, ?, '截图解析', ?, ?, ?, ?)
    `).run(id, channel, content, candidate.status, nextStatus, screenshotPath);
    syncCandidateIndex(id);

    let createdTask: any = null;
    if (createTask && task && String(task.title || '').trim()) {
      const dueAt = String(task.due_at || '').trim().replace('T', ' ');
      const tInfo = db
        .prepare(`
          INSERT INTO follow_up_tasks (title, task_type, candidate_id, due_at, priority, status, note)
          VALUES (?, ?, ?, ?, ?, 'pending', ?)
        `)
        .run(
          String(task.title).trim(),
          String(task.task_type || 'follow_up'),
          id,
          dueAt || new Date(Date.now() + 86400_000).toISOString().slice(0, 16).replace('T', ' '),
          String(task.priority || 'normal'),
          String(task.note || next_action || '')
        );
      createdTask = db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(tInfo.lastInsertRowid);
    }

    const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
    res.json({
      ok: true,
      screenshot_path: screenshotPath,
      created_task: createdTask,
      candidate: hydrateCandidateRow(updated),
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '保存微信跟进失败' });
  }
});

candidatesRouter.post('/:id/activities', (req, res) => {
  const id = Number(req.params.id);
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
  if (!candidate) return res.status(404).json({ error: '候选人不存在' });

  const { channel = '微信', content, new_status, imageDataUrl } = req.body;
  const trimmedContent = String(content || '').trim();
  const trimmedImage = String(imageDataUrl || '').trim();

  if (!trimmedContent && !trimmedImage) {
    return res.status(400).json({ error: '请填写跟进内容或粘贴截图' });
  }

  let screenshotPath = '';
  if (trimmedImage) {
    try {
      screenshotPath = saveDataUrlScreenshot(trimmedImage);
    } catch (e: any) {
      return res.status(400).json({ error: e.message || '截图保存失败' });
    }
  }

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
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status, screenshot_path)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      id,
      channel,
      screenshotPath ? '截图记录' : '跟进记录',
      trimmedContent || '已上传沟通截图',
      candidate.status,
      targetStatus,
      screenshotPath
    );

  const created = db.prepare('SELECT * FROM candidate_activities WHERE id = ?').get(info.lastInsertRowid);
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
