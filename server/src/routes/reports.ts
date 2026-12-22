import { Router } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import { db, TEMPLATES_DIR, UPLOADS_DIR } from '../db/database.js';
import {
  generateReportDocxBuffer,
  REPORT_TEMPLATE_PLACEHOLDERS,
  ReportTemplateRecord,
  validateCustomDocxTemplate,
} from '../services/reportExport.js';
import { decodeOriginalName, parseIdOr400, parsePositiveIntId, resolveSafePath } from '../utils/validate.js';

export const reportsRouter = Router();

const templateStorage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(TEMPLATES_DIR, { recursive: true });
    cb(null, TEMPLATES_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase() || '.docx';
    cb(null, `tpl-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
  },
});

const uploadTemplate = multer({
  storage: templateStorage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (
      ext === '.docx' ||
      file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      cb(null, true);
    } else {
      cb(new Error('仅支持上传 .docx 格式的 Word 模板文件'));
    }
  },
});

function safeUnlinkUploadRelative(relPath?: string | null): void {
  if (!relPath) return;
  const full = resolveSafePath(UPLOADS_DIR, relPath);
  if (!full) return;
  try {
    if (fs.existsSync(full)) fs.unlinkSync(full);
  } catch {
    // ignore
  }
}

reportsRouter.get('/templates', (_req, res) => {
  const templates = db
    .prepare(
      `SELECT * FROM report_templates
       ORDER BY is_default DESC, CASE template_type
         WHEN 'builtin_ciic' THEN 1
         WHEN 'builtin_soe' THEN 2
         WHEN 'builtin_blind' THEN 3
         WHEN 'builtin_exec' THEN 4
         ELSE 5
       END, id ASC`
    )
    .all() as unknown as ReportTemplateRecord[];

  res.json({
    templates,
    placeholders: REPORT_TEMPLATE_PLACEHOLDERS,
  });
});

reportsRouter.post('/templates', (req, res) => {
  uploadTemplate.single('file')(req, res, (err: any) => {
    if (err) {
      return res.status(400).json({ error: err.message || '上传模板文件失败' });
    }
    const file = req.file;
    if (!file) {
      return res.status(400).json({ error: '请上传 .docx 格式的自定义推荐报告模板' });
    }

    const originalName = decodeOriginalName(file.originalname);
    const relPath = `templates/${file.filename}`;

    try {
      validateCustomDocxTemplate(file.path);
    } catch (valErr: any) {
      safeUnlinkUploadRelative(relPath);
      return res.status(400).json({ error: valErr.message || '无效的 .docx 模板文件' });
    }

    const name = String(req.body.name || originalName.replace(/\.docx$/i, '') || '自定义推荐模板').trim();
    const description = String(req.body.description || `自定义 Word 模板（${originalName}）`).trim();

    const info = db
      .prepare(`
        INSERT INTO report_templates (name, template_type, description, file_path, is_default)
        VALUES (?, 'custom_docx', ?, ?, 0)
      `)
      .run(name, description, relPath);

    const created = db
      .prepare('SELECT * FROM report_templates WHERE id = ?')
      .get(info.lastInsertRowid);

    res.status(201).json(created);
  });
});

reportsRouter.delete('/templates/:id', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db
    .prepare('SELECT * FROM report_templates WHERE id = ?')
    .get(id) as ReportTemplateRecord | undefined;
  if (!existing) {
    return res.status(404).json({ error: '模板不存在' });
  }
  if (existing.template_type !== 'custom_docx') {
    return res.status(400).json({ error: '内置标准模板不可删除，仅支持删除自定义上传的 .docx 模板' });
  }

  safeUnlinkUploadRelative(existing.file_path);
  db.prepare('DELETE FROM report_templates WHERE id = ?').run(id);
  res.json({ ok: true, id });
});

reportsRouter.post('/export-docx', async (req, res) => {
  try {
    const {
      recommendationId,
      candidateId,
      demandId,
      templateId,
      blindMode,
      reportContent,
      candidateSelfComment = '',
      saveToRecommendation,
    } = req.body || {};

    let rec: any = null;
    if (recommendationId !== undefined && recommendationId !== null && recommendationId !== '') {
      const recIdNum = parsePositiveIntId(recommendationId);
      if (recIdNum === null) return res.status(400).json({ error: '无效的 recommendationId' });
      rec = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(recIdNum);
    }

    const resolvedCandidateId = parsePositiveIntId(candidateId ?? rec?.candidate_id);
    const resolvedDemandId = parsePositiveIntId(demandId ?? rec?.demand_id);
    if (!resolvedCandidateId || !resolvedDemandId) {
      return res.status(400).json({ error: '请提供有效的 candidateId 和 demandId（或 recommendationId）' });
    }

    const candidate = db
      .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
      .get(resolvedCandidateId) as any;
    if (!candidate) {
      return res.status(404).json({ error: '候选人不存在或已删除' });
    }

    const demand = db
      .prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL')
      .get(resolvedDemandId) as any;
    if (!demand) {
      return res.status(404).json({ error: '目标客户需求不存在或已删除' });
    }

    if (!rec) {
      rec = db
        .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
        .get(resolvedCandidateId, resolvedDemandId);
    }

    let template: ReportTemplateRecord | undefined;
    if (templateId !== undefined && templateId !== null && templateId !== '') {
      const tplIdNum = parsePositiveIntId(templateId);
      if (tplIdNum === null) return res.status(400).json({ error: '无效的 templateId' });
      template = db
        .prepare('SELECT * FROM report_templates WHERE id = ?')
        .get(tplIdNum) as ReportTemplateRecord | undefined;
      if (!template) {
        return res.status(404).json({ error: '指定的推荐报告模板不存在' });
      }
    } else {
      template = (db
        .prepare('SELECT * FROM report_templates WHERE is_default = 1 ORDER BY id ASC LIMIT 1')
        .get() ||
        db.prepare('SELECT * FROM report_templates ORDER BY id ASC LIMIT 1').get()) as ReportTemplateRecord | undefined;
      if (!template) {
        return res.status(500).json({ error: '未找到可用的推荐报告模板' });
      }
    }

    // Optionally persist unmasked reportContent back to recommendations archive
    if (
      rec &&
      typeof reportContent === 'string' &&
      reportContent.trim() !== '' &&
      saveToRecommendation !== false &&
      (recommendationId !== undefined || saveToRecommendation === true)
    ) {
      db.prepare(
        `UPDATE recommendations SET report_content = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(reportContent, rec.id);
    }

    const { buffer, fileName, blindMode: effectiveBlindMode } = await generateReportDocxBuffer({
      candidate,
      demand,
      template,
      blindMode: typeof blindMode === 'boolean' ? blindMode : undefined,
      reportContent: typeof reportContent === 'string' ? reportContent : undefined,
      candidateSelfComment: typeof candidateSelfComment === 'string' ? candidateSelfComment : '',
      recommendation: rec,
    });

    const encodedName = encodeURIComponent(fileName);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="recommendation-report.docx"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Report-Filename', encodedName);
    res.setHeader('X-Report-Blind-Mode', effectiveBlindMode ? 'true' : 'false');
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Report-Filename, X-Report-Blind-Mode');
    res.send(buffer);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '导出 Word 推荐报告失败' });
  }
});
