import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { db, UPLOADS_DIR } from '../db/database.js';
import {
  extractTextFromFile,
  parseCandidateWithAI,
  parseWechatUpdateWithAI,
} from '../services/parser.js';
import { inferSchoolTags } from '../services/universities.js';
import {
  generateOutreachMessage,
  generateRecommendationReport,
  streamOutreachMessage,
  streamRecommendationReport,
} from '../services/matcher.js';
import { getActiveProvider } from '../services/llm.js';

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

function hydrateCandidate(row: any) {
  if (!row) return null;
  const parseArr = (v: any) => {
    try {
      const a = JSON.parse(v || '[]');
      return Array.isArray(a) ? a : [];
    } catch {
      return [];
    }
  };
  return {
    ...row,
    school_tags: parseArr(row.school_tags),
    talent_types: parseArr(row.talent_types),
    skills: parseArr(row.skills),
  };
}

candidatesRouter.get('/', (req, res) => {
  const { status, degree, school_tag, q } = req.query;
  const conditions: string[] = [];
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
      '(c.name LIKE ? OR c.university LIKE ? OR c.current_company LIKE ? OR c.current_title LIKE ? OR c.skills LIKE ? OR c.summary LIKE ? OR c.school_tags LIKE ?)'
    );
    params.push(like, like, like, like, like, like, like);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT
        c.*,
        (SELECT COUNT(*) FROM recommendations r WHERE r.candidate_id = c.id) as rec_count,
        (SELECT COUNT(*) FROM candidate_activities a WHERE a.candidate_id = c.id) as activity_count
      FROM candidates c
      ${where}
      ORDER BY c.updated_at DESC
    `)
    .all(...params)
    .map(hydrateCandidate);

  res.json(rows);
});

candidatesRouter.get('/:id', (req, res) => {
  const id = Number(req.params.id);
  const row = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  if (!row) return res.status(404).json({ error: '候选人不存在' });

  const activities = db
    .prepare('SELECT * FROM candidate_activities WHERE candidate_id = ? ORDER BY created_at DESC, id DESC')
    .all(id);

  const recommendations = db
    .prepare(`
      SELECT r.*, d.company_name, d.group_name, d.priority, d.location, d.is_confidential, d.confidential_note, d.no_ai_comment
      FROM recommendations r
      JOIN demands d ON d.id = r.demand_id
      WHERE r.candidate_id = ?
      ORDER BY r.updated_at DESC
    `)
    .all(id);

  res.json({
    ...hydrateCandidate(row),
    activities,
    recommendations,
  });
});

candidatesRouter.post('/', (req, res) => {
  const b = req.body;
  if (!b.name || !String(b.name).trim()) {
    return res.status(400).json({ error: '请填写候选人姓名' });
  }

  const university = String(b.university || '').trim();
  const schoolTags = inferSchoolTags(university, Array.isArray(b.school_tags) ? b.school_tags : []);

  const info = db
    .prepare(`
      INSERT INTO candidates (
        name, status, highest_degree, university, school_tags, work_years, overseas_years,
        gender, age, expected_salary_min, expected_salary_max, expected_salary_text,
        talent_types, current_company, current_title, location, phone, email, wechat,
        skills, summary, raw_resume_text, notes
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      String(b.name).trim(),
      b.status || '新入库',
      b.highest_degree || '',
      university,
      JSON.stringify(schoolTags),
      b.work_years ?? null,
      b.overseas_years ?? null,
      b.gender || '',
      b.age ?? null,
      b.expected_salary_min ?? null,
      b.expected_salary_max ?? null,
      b.expected_salary_text || '',
      JSON.stringify(Array.isArray(b.talent_types) ? b.talent_types : []),
      b.current_company || '',
      b.current_title || '',
      b.location || '',
      b.phone || '',
      b.email || '',
      b.wechat || '',
      JSON.stringify(Array.isArray(b.skills) ? b.skills : []),
      b.summary || '',
      b.raw_resume_text || '',
      b.notes || ''
    );

  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, new_status)
    VALUES (?, '系统', '状态变更', '手动建档入库', ?)
  `).run(info.lastInsertRowid, b.status || '新入库');

  const created = db.prepare('SELECT * FROM candidates WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(hydrateCandidate(created));
});

candidatesRouter.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '候选人不存在' });

  const b = req.body;
  const university = b.university !== undefined ? String(b.university).trim() : existing.university;
  const inputTags = b.school_tags !== undefined ? b.school_tags : JSON.parse(existing.school_tags || '[]');
  const schoolTags = inferSchoolTags(university, Array.isArray(inputTags) ? inputTags : []);
  const newStatus = b.status ?? existing.status;

  db.prepare(`
    UPDATE candidates SET
      name = ?, status = ?, highest_degree = ?, university = ?, school_tags = ?,
      work_years = ?, overseas_years = ?, gender = ?, age = ?,
      expected_salary_min = ?, expected_salary_max = ?, expected_salary_text = ?,
      talent_types = ?, current_company = ?, current_title = ?, location = ?,
      phone = ?, email = ?, wechat = ?, skills = ?, summary = ?, notes = ?,
      updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(
    b.name ?? existing.name,
    newStatus,
    b.highest_degree ?? existing.highest_degree,
    university,
    JSON.stringify(schoolTags),
    b.work_years !== undefined ? b.work_years : existing.work_years,
    b.overseas_years !== undefined ? b.overseas_years : existing.overseas_years,
    b.gender ?? existing.gender,
    b.age !== undefined ? b.age : existing.age,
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

  const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  res.json(hydrateCandidate(updated));
});

candidatesRouter.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT resume_stored_path FROM candidates WHERE id = ?').get(id) as any;
  if (existing?.resume_stored_path) {
    try {
      fs.unlinkSync(path.join(UPLOADS_DIR, existing.resume_stored_path));
    } catch {}
  }
  db.prepare('DELETE FROM candidates WHERE id = ?').run(id);
  res.json({ ok: true });
});

// Single or batch resume upload + AI parse
candidatesRouter.post('/parse-resume', upload.array('files', 20), async (req, res) => {
  try {
    const files = (req.files as Express.Multer.File[]) || [];
    const rawText = String(req.body.text || '').trim();
    const createdList: any[] = [];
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

      const info = db
        .prepare(`
          INSERT INTO candidates (
            name, status, highest_degree, university, school_tags, work_years, overseas_years,
            gender, age, expected_salary_min, expected_salary_max, expected_salary_text,
            talent_types, current_company, current_title, location, phone, email, wechat,
            skills, summary, raw_resume_text
          ) VALUES (?, '新入库', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          parsed.name,
          parsed.highest_degree,
          parsed.university,
          JSON.stringify(parsed.school_tags),
          parsed.work_years,
          parsed.overseas_years,
          parsed.gender,
          parsed.age,
          parsed.expected_salary_min,
          parsed.expected_salary_max,
          parsed.expected_salary_text,
          JSON.stringify(parsed.talent_types),
          parsed.current_company,
          parsed.current_title,
          parsed.location,
          parsed.phone,
          parsed.email,
          parsed.wechat,
          JSON.stringify(parsed.skills),
          parsed.summary,
          rawText
        );

      const created = db.prepare('SELECT * FROM candidates WHERE id = ?').get(info.lastInsertRowid);
      createdList.push(hydrateCandidate(created));
      return res.status(201).json({ created: createdList, errors, usedAI: hasModel });
    }

    // Handle uploaded files
    for (const file of files) {
      const originalName = decodeOriginalName(file.originalname);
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

        const info = db
          .prepare(`
            INSERT INTO candidates (
              name, status, highest_degree, university, school_tags, work_years, overseas_years,
              gender, age, expected_salary_min, expected_salary_max, expected_salary_text,
              talent_types, current_company, current_title, location, phone, email, wechat,
              skills, summary, raw_resume_text, resume_file_name, resume_stored_path
            ) VALUES (?, '新入库', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `)
          .run(
            parsed.name,
            parsed.highest_degree,
            parsed.university,
            JSON.stringify(parsed.school_tags),
            parsed.work_years,
            parsed.overseas_years,
            parsed.gender,
            parsed.age,
            parsed.expected_salary_min,
            parsed.expected_salary_max,
            parsed.expected_salary_text,
            JSON.stringify(parsed.talent_types),
            parsed.current_company,
            parsed.current_title,
            parsed.location,
            parsed.phone,
            parsed.email,
            parsed.wechat,
            JSON.stringify(parsed.skills),
            parsed.summary,
            extracted.text.slice(0, 50000),
            originalName,
            file.filename
          );

        db.prepare(`
          INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, new_status)
          VALUES (?, '系统', '跟进记录', ?, '新入库')
        `).run(info.lastInsertRowid, `通过简历「${originalName}」${hasModel ? 'AI 多模态解析入库' : '本地建档入库'}`);

        const created = db.prepare('SELECT * FROM candidates WHERE id = ?').get(info.lastInsertRowid);
        createdList.push(hydrateCandidate(created));
      } catch (e: any) {
        errors.push({ file: originalName, error: e.message || '解析失败' });
      }
    }

    res.status(201).json({ created: createdList, errors, usedAI: hasModel });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '简历解析失败' });
  }
});

// WeChat screenshot or pasted chat log -> AI parse & update candidate progress
candidatesRouter.post('/:id/wechat-update', upload.single('file'), async (req, res) => {
  try {
    const id = Number(req.params.id);
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as any;
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });

    const text = String(req.body.text || '').trim();
    const channel = String(req.body.channel || '微信');
    let imageDataUrl = String(req.body.imageDataUrl || '').trim();
    let screenshotPath = '';

    if (req.file) {
      screenshotPath = req.file.filename;
      const extracted = await extractTextFromFile(req.file.path, req.file.mimetype);
      if (extracted.imageDataUrl) imageDataUrl = extracted.imageDataUrl;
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
      `).run(id, channel, content, candidate.status, nextStatus, screenshotPath);
    }

    const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
    res.json({ parsed, candidate: hydrateCandidate(updated) });
  } catch (err: any) {
    res.status(500).json({ error: err.message || '微信记录解析失败' });
  }
});

candidatesRouter.post('/:id/activities', (req, res) => {
  const id = Number(req.params.id);
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id) as any;
  if (!candidate) return res.status(404).json({ error: '候选人不存在' });

  const { channel = '微信', content, new_status } = req.body;
  if (!content || !String(content).trim()) {
    return res.status(400).json({ error: '请填写跟进内容' });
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
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
      VALUES (?, ?, '跟进记录', ?, ?, ?)
    `)
    .run(id, channel, String(content).trim(), candidate.status, targetStatus);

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
