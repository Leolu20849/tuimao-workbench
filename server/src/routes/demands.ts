import { Router, Request, Response } from 'express';
import fs from 'node:fs';
import { db, runInTransaction, syncDemandIndex, UPLOADS_DIR } from '../db/database.js';
import {
  buildDemandImportTemplateXlsx,
  buildDemandsExportXlsx,
  extractDemandYear,
  extractHardRulesFromText,
  extractTextFromFile,
  joinLocationLabel,
  normalizeTalentType,
  ParsedDemandRow,
  parseDemandsExcelWithMeta,
  parseDemandWithAI,
  talentTypeToFlags,
} from '../services/parser.js';
import { callLLM, getActiveProvider } from '../services/llm.js';
import { triggerPreMatchForDemandAsync } from '../services/matcher.js';
import { upload } from '../services/uploads.js';
import {
  decodeOriginalName,
  DEMAND_CATEGORY_SET,
  DEMAND_PRIORITY_SET,
  DEMAND_TALENT_TYPE_SET,
  parseIdOr400,
  parsePositiveIntId,
  resolveSafePath,
  toFlag,
  toNullableNumber,
  toText,
  validateDemandNumericFields,
  validateEnumValue,
} from '../utils/validate.js';

export const demandsRouter = Router();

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
  const full = resolveSafePath(UPLOADS_DIR, relPath);
  if (!full) return;
  safeUnlink(full);
}

function refreshDemandDocSummary(demandId: number): string {
  const allSummaries = db
    .prepare('SELECT file_name, ai_summary FROM demand_attachments WHERE demand_id = ? ORDER BY created_at ASC, id ASC')
    .all(demandId) as Array<{ file_name: string; ai_summary: string }>;

  const combinedSummary =
    allSummaries.length === 0
      ? ''
      : allSummaries
          .map((a) => `【${a.file_name}】\n${a.ai_summary || ''}`)
          .join('\n\n')
          .trim();

  db.prepare(`UPDATE demands SET doc_summary = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
    combinedSummary,
    demandId
  );
  syncDemandIndex(demandId);

  return combinedSummary;
}

function buildDemandsListQuery(query: Record<string, any>): { sql: string; params: any[] } {
  const { category, priority, q, only_gap } = query;
  const conditions: string[] = ['d.deleted_at IS NULL'];
  const params: any[] = [];

  if (category && category !== 'all') {
    conditions.push('d.category = ?');
    params.push(String(category));
  }
  if (priority && priority !== 'all') {
    conditions.push('d.priority = ?');
    params.push(String(priority));
  }
  if (q && String(q).trim()) {
    const like = `%${String(q).trim()}%`;
    conditions.push(
      '(d.company_name LIKE ? OR d.group_name LIKE ? OR d.direct_unit LIKE ? OR d.job_title LIKE ? OR d.job_level LIKE ? OR d.business_field LIKE ? OR d.talent_type LIKE ? OR d.demand_year LIKE ? OR d.directions LIKE ? OR d.job_responsibilities LIKE ? OR d.requirements LIKE ? OR d.salary_text LIKE ? OR d.hard_requirements_text LIKE ? OR d.location LIKE ? OR d.province LIKE ? OR d.city LIKE ? OR d.contact_person LIKE ? OR d.notes LIKE ?)'
    );
    params.push(
      like, like, like, like, like, like, like, like, like,
      like, like, like, like, like, like, like, like, like
    );
  }
  if (only_gap === 'true') {
    conditions.push(`d.priority != '已停止' AND COALESCE(rec_agg.rec_count, 0) = 0`);
  }

  const whereClause = `WHERE ${conditions.join(' AND ')}`;
  const sql = `
      SELECT
        d.*,
        COALESCE(att_agg.attachment_count, 0) as attachment_count,
        COALESCE(rec_agg.rec_count, 0) as rec_count,
        COALESCE(rec_agg.interview_count, 0) as interview_count,
        COALESCE(rec_agg.onboard_count, 0) as onboard_count
      FROM demands d
      LEFT JOIN (
        SELECT demand_id, COUNT(*) as attachment_count
        FROM demand_attachments
        GROUP BY demand_id
      ) att_agg ON att_agg.demand_id = d.id
      LEFT JOIN (
        SELECT
          r.demand_id,
          SUM(CASE WHEN r.stage != '待推荐' THEN 1 ELSE 0 END) as rec_count,
          SUM(CASE WHEN r.stage IN ('面试中', '谈薪中', 'Offer', '已入职') THEN 1 ELSE 0 END) as interview_count,
          SUM(CASE WHEN r.stage = '已入职' THEN 1 ELSE 0 END) as onboard_count
        FROM recommendations r
        JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
        GROUP BY r.demand_id
      ) rec_agg ON rec_agg.demand_id = d.id
      ${whereClause}
      ORDER BY
        CASE d.priority
          WHEN '重点关注' THEN 1
          WHEN '佛系推进' THEN 2
          WHEN '基本无反馈' THEN 3
          WHEN '已停止' THEN 4
          ELSE 5
        END,
        d.id DESC
    `;
  return { sql, params };
}

demandsRouter.get('/', (req, res) => {
  const { sql, params } = buildDemandsListQuery(req.query as Record<string, any>);
  const rows = db.prepare(sql).all(...params);
  res.json(rows);
});

// One-click Excel export (must be declared BEFORE /:id)
demandsRouter.get('/export', (req, res) => {
  try {
    const { sql, params } = buildDemandsListQuery(req.query as Record<string, any>);
    const rows = db.prepare(sql).all(...params) as Array<Record<string, any>>;
    const buf = buildDemandsExportXlsx(rows);
    const today = new Date().toISOString().slice(0, 10);
    const fileName = `岗位需求导出_${today}.xlsx`;
    const encodedName = encodeURIComponent(fileName);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="demands-export.xlsx"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('X-Export-Filename', encodedName);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Export-Filename');
    res.send(buf);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '导出岗位 Excel 失败' });
  }
});

// Recycle Bin list (must be declared BEFORE /:id)
demandsRouter.get('/trash', (_req, res) => {
  const rows = db
    .prepare(`
      SELECT
        d.*,
        (SELECT COUNT(*) FROM demand_attachments a WHERE a.demand_id = d.id) as attachment_count,
        (SELECT COUNT(*) FROM recommendations r WHERE r.demand_id = d.id) as rec_count
      FROM demands d
      WHERE d.deleted_at IS NOT NULL
      ORDER BY d.deleted_at DESC
    `)
    .all();
  res.json(rows);
});

demandsRouter.get('/:id', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const demand = db.prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!demand) return res.status(404).json({ error: '需求不存在' });

  const attachments = db
    .prepare('SELECT * FROM demand_attachments WHERE demand_id = ? ORDER BY created_at DESC, id DESC')
    .all(id);

  const recommendations = (
    db
      .prepare(`
        SELECT r.*, c.name as candidate_name, c.highest_degree, c.university, c.school_tags, c.status as candidate_status
        FROM recommendations r
        JOIN candidates c ON c.id = r.candidate_id
        WHERE r.demand_id = ? AND c.deleted_at IS NULL
        ORDER BY r.updated_at DESC, r.id DESC
      `)
      .all(id) as any[]
  ).map((r) => ({
    ...r,
    has_report: Boolean(r.report_content && String(r.report_content).trim()),
  }));

  res.json({ ...demand, attachments, recommendations });
});

demandsRouter.post('/', (req, res) => {
  const b = req.body || {};
  const companyName = typeof b.company_name === 'string' ? b.company_name.trim() : '';
  if (!companyName) {
    return res.status(400).json({ error: '请填写客户公司名称' });
  }
  if (b.category !== undefined && String(b.category).trim() !== '') {
    const catCheck = validateEnumValue(b.category, DEMAND_CATEGORY_SET, '需求分类');
    if (!catCheck.valid) return res.status(400).json({ error: catCheck.error });
  }
  if (b.priority !== undefined && String(b.priority).trim() !== '') {
    const prioCheck = validateEnumValue(b.priority, DEMAND_PRIORITY_SET, '需求优先级');
    if (!prioCheck.valid) return res.status(400).json({ error: prioCheck.error });
  }
  if (b.status !== undefined && String(b.status).trim() !== '') {
    const statusCheck = validateEnumValue(b.status, DEMAND_PRIORITY_SET, '需求状态');
    if (!statusCheck.valid) return res.status(400).json({ error: statusCheck.error });
  }
  if (b.talent_type !== undefined && String(b.talent_type).trim() !== '') {
    const talentCheck = validateEnumValue(b.talent_type, DEMAND_TALENT_TYPE_SET, '需求人才类型');
    if (!talentCheck.valid) return res.status(400).json({ error: talentCheck.error });
  }
  const numErr = validateDemandNumericFields(b);
  if (numErr) return res.status(400).json({ error: numErr });

  const requirements = toText(b.requirements);
  const jobResponsibilities = toText(b.job_responsibilities);
  const salaryText = toText(b.salary_text).trim();
  const hardRequirementsText = toText(b.hard_requirements_text);
  const notes = toText(b.notes);
  const autoRules = extractHardRulesFromText(
    [hardRequirementsText, requirements, salaryText].filter(Boolean).join('\n'),
    notes
  );
  const priority = b.priority && String(b.priority).trim() ? String(b.priority).trim() : '重点关注';
  const province = toText(b.province).trim();
  const city = toText(b.city).trim();
  const location = toText(b.location).trim() || joinLocationLabel(province, city);
  const category = b.category === 'special' ? 'special' : 'non_special';
  const talentType = category === 'special' ? normalizeTalentType(b.talent_type) : '';
  const typeFlags = talentTypeToFlags(talentType);
  const startTime = toText(b.start_time);
  const demandYear = toText(b.demand_year).trim() || extractDemandYear({ start_time: startTime });

  const stmt = db.prepare(`
    INSERT INTO demands (
      category, start_time, demand_year, group_name, direct_unit, company_name, job_title, job_level, business_field,
      priority, directions, job_responsibilities, requirements, salary_text, hard_requirements_text,
      location, province, city, headcount, contact_person, notes,
      talent_cc, talent_bsh, talent_phd, talent_type,
      max_age, min_age, min_degree, min_work_years, min_overseas_years, salary_min, salary_max, school_requirement,
      is_confidential, confidential_note, no_ai_comment
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const info = stmt.run(
    category,
    startTime || (demandYear ? `${demandYear}年` : ''),
    demandYear,
    toText(b.group_name),
    toText(b.direct_unit).trim(),
    companyName,
    toText(b.job_title).trim(),
    toText(b.job_level).trim(),
    toText(b.business_field).trim(),
    priority,
    toText(b.directions),
    jobResponsibilities,
    requirements,
    salaryText,
    hardRequirementsText,
    location,
    province,
    city,
    b.headcount !== undefined ? toNullableNumber(b.headcount) : null,
    toText(b.contact_person),
    notes,
    b.talent_cc !== undefined ? toFlag(b.talent_cc) : typeFlags.talent_cc,
    b.talent_bsh !== undefined ? toFlag(b.talent_bsh) : typeFlags.talent_bsh,
    b.talent_phd !== undefined ? toFlag(b.talent_phd) : typeFlags.talent_phd,
    talentType,
    b.max_age !== undefined ? toNullableNumber(b.max_age) : autoRules.max_age,
    b.min_age !== undefined ? toNullableNumber(b.min_age) : autoRules.min_age,
    b.min_degree !== undefined ? toText(b.min_degree) : autoRules.min_degree,
    b.min_work_years !== undefined ? toNullableNumber(b.min_work_years) : autoRules.min_work_years,
    b.min_overseas_years !== undefined ? toNullableNumber(b.min_overseas_years) : autoRules.min_overseas_years,
    b.salary_min !== undefined ? toNullableNumber(b.salary_min) : autoRules.salary_min,
    b.salary_max !== undefined ? toNullableNumber(b.salary_max) : autoRules.salary_max,
    b.school_requirement !== undefined ? toText(b.school_requirement) : autoRules.school_requirement,
    b.is_confidential !== undefined ? toFlag(b.is_confidential) : autoRules.is_confidential,
    b.confidential_note !== undefined ? toText(b.confidential_note) : autoRules.confidential_note,
    b.no_ai_comment !== undefined ? toFlag(b.no_ai_comment) : autoRules.no_ai_comment
  );

  const newId = Number(info.lastInsertRowid);
  syncDemandIndex(newId);
  if (priority === '重点关注') {
    triggerPreMatchForDemandAsync(newId);
  }

  const created = db.prepare('SELECT * FROM demands WHERE id = ?').get(newId);
  res.status(201).json(created);
});

demandsRouter.put('/:id', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db.prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL').get(id) as any;
  if (!existing) return res.status(404).json({ error: '需求不存在' });

  const b = req.body || {};
  if (b.company_name !== undefined && (typeof b.company_name !== 'string' || !b.company_name.trim())) {
    return res.status(400).json({ error: '请填写客户公司名称' });
  }
  if (b.category !== undefined) {
    const catCheck = validateEnumValue(b.category, DEMAND_CATEGORY_SET, '需求分类');
    if (!catCheck.valid) return res.status(400).json({ error: catCheck.error });
  }
  if (b.priority !== undefined) {
    const prioCheck = validateEnumValue(b.priority, DEMAND_PRIORITY_SET, '需求优先级');
    if (!prioCheck.valid) return res.status(400).json({ error: prioCheck.error });
  }
  if (b.status !== undefined) {
    const statusCheck = validateEnumValue(b.status, DEMAND_PRIORITY_SET, '需求状态');
    if (!statusCheck.valid) return res.status(400).json({ error: statusCheck.error });
  }
  if (b.talent_type !== undefined && String(b.talent_type).trim() !== '') {
    const talentCheck = validateEnumValue(b.talent_type, DEMAND_TALENT_TYPE_SET, '需求人才类型');
    if (!talentCheck.valid) return res.status(400).json({ error: talentCheck.error });
  }
  const numErr = validateDemandNumericFields(b);
  if (numErr) return res.status(400).json({ error: numErr });
  const reqText = b.requirements !== undefined ? toText(b.requirements) : existing.requirements;
  const respText =
    b.job_responsibilities !== undefined ? toText(b.job_responsibilities) : existing.job_responsibilities || '';
  const salaryText = b.salary_text !== undefined ? toText(b.salary_text).trim() : existing.salary_text || '';
  const hardReqText =
    b.hard_requirements_text !== undefined ? toText(b.hard_requirements_text) : existing.hard_requirements_text || '';
  const notesText = b.notes !== undefined ? toText(b.notes) : existing.notes;
  const reqChanged = b.requirements !== undefined && reqText !== existing.requirements;
  const hardReqChanged = b.hard_requirements_text !== undefined && hardReqText !== (existing.hard_requirements_text || '');
  const salaryChanged = b.salary_text !== undefined && salaryText !== (existing.salary_text || '');
  const notesChanged = b.notes !== undefined && notesText !== existing.notes;
  const shouldReExtract = (reqChanged || hardReqChanged || salaryChanged || notesChanged) && !b.rules_locked;
  const autoRules = shouldReExtract
    ? extractHardRulesFromText([hardReqText, reqText, salaryText].filter(Boolean).join('\n'), notesText)
    : null;
  const nextProvince = b.province !== undefined ? toText(b.province).trim() : existing.province || '';
  const nextCity = b.city !== undefined ? toText(b.city).trim() : existing.city || '';
  const nextLocation =
    b.location !== undefined
      ? toText(b.location).trim()
      : b.province !== undefined || b.city !== undefined
        ? joinLocationLabel(nextProvince, nextCity)
        : existing.location;
  const nextCategory = b.category !== undefined ? String(b.category).trim() : existing.category;
  const nextTalentType =
    nextCategory === 'special'
      ? b.talent_type !== undefined
        ? normalizeTalentType(b.talent_type)
        : existing.talent_type || ''
      : '';
  const nextTypeFlags = talentTypeToFlags(nextTalentType);
  const nextStartTime = b.start_time !== undefined ? toText(b.start_time) : existing.start_time;
  const nextDemandYear =
    b.demand_year !== undefined
      ? toText(b.demand_year).trim()
      : existing.demand_year || extractDemandYear({ start_time: nextStartTime });

  const nextMaxAge =
    b.max_age !== undefined
      ? toNullableNumber(b.max_age)
      : shouldReExtract && autoRules
        ? autoRules.max_age
        : existing.max_age;
  const nextMinAge =
    b.min_age !== undefined
      ? toNullableNumber(b.min_age)
      : shouldReExtract && autoRules
        ? autoRules.min_age
        : existing.min_age;
  if (nextMinAge !== null && nextMaxAge !== null && nextMinAge > nextMaxAge) {
    return res.status(400).json({ error: '年龄下限不能大于年龄上限' });
  }

  db.prepare(`
    UPDATE demands SET
      category = ?, start_time = ?, demand_year = ?, group_name = ?, direct_unit = ?, company_name = ?,
      job_title = ?, job_level = ?, business_field = ?, priority = ?,
      directions = ?, job_responsibilities = ?, requirements = ?, salary_text = ?, hard_requirements_text = ?,
      location = ?, province = ?, city = ?, headcount = ?,
      contact_person = ?, notes = ?,
      talent_cc = ?, talent_bsh = ?, talent_phd = ?, talent_type = ?,
      max_age = ?, min_age = ?, min_degree = ?, min_work_years = ?, min_overseas_years = ?,
      salary_min = ?, salary_max = ?,
      school_requirement = ?, is_confidential = ?, confidential_note = ?, no_ai_comment = ?,
      updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(
    nextCategory,
    nextStartTime,
    nextDemandYear,
    b.group_name !== undefined ? toText(b.group_name) : existing.group_name,
    b.direct_unit !== undefined ? toText(b.direct_unit).trim() : existing.direct_unit,
    b.company_name !== undefined ? b.company_name.trim() : existing.company_name,
    b.job_title !== undefined ? toText(b.job_title).trim() : existing.job_title,
    b.job_level !== undefined ? toText(b.job_level).trim() : existing.job_level,
    b.business_field !== undefined ? toText(b.business_field).trim() : existing.business_field,
    b.priority ?? existing.priority,
    b.directions !== undefined ? toText(b.directions) : existing.directions,
    respText,
    reqText,
    salaryText,
    hardReqText,
    nextLocation,
    nextProvince,
    nextCity,
    b.headcount !== undefined ? toNullableNumber(b.headcount) : existing.headcount,
    b.contact_person !== undefined ? toText(b.contact_person) : existing.contact_person,
    notesText,
    b.talent_cc !== undefined
      ? toFlag(b.talent_cc)
      : b.talent_type !== undefined
        ? nextTypeFlags.talent_cc
        : existing.talent_cc,
    b.talent_bsh !== undefined
      ? toFlag(b.talent_bsh)
      : b.talent_type !== undefined
        ? nextTypeFlags.talent_bsh
        : existing.talent_bsh,
    b.talent_phd !== undefined
      ? toFlag(b.talent_phd)
      : b.talent_type !== undefined
        ? nextTypeFlags.talent_phd
        : existing.talent_phd,
    nextTalentType,
    nextMaxAge,
    nextMinAge,
    b.min_degree !== undefined
      ? toText(b.min_degree)
      : shouldReExtract && autoRules
        ? autoRules.min_degree
        : existing.min_degree,
    b.min_work_years !== undefined
      ? toNullableNumber(b.min_work_years)
      : shouldReExtract && autoRules?.min_work_years !== undefined
        ? autoRules.min_work_years
        : existing.min_work_years,
    b.min_overseas_years !== undefined
      ? toNullableNumber(b.min_overseas_years)
      : shouldReExtract && autoRules?.min_overseas_years !== undefined
        ? autoRules.min_overseas_years
        : existing.min_overseas_years,
    b.salary_min !== undefined
      ? toNullableNumber(b.salary_min)
      : shouldReExtract && autoRules?.salary_min !== undefined
        ? autoRules.salary_min
        : existing.salary_min,
    b.salary_max !== undefined
      ? toNullableNumber(b.salary_max)
      : shouldReExtract && autoRules?.salary_max !== undefined
        ? autoRules.salary_max
        : existing.salary_max,
    b.school_requirement !== undefined
      ? toText(b.school_requirement)
      : shouldReExtract && autoRules
        ? autoRules.school_requirement
        : existing.school_requirement,
    b.is_confidential !== undefined
      ? toFlag(b.is_confidential)
      : shouldReExtract && autoRules
        ? autoRules.is_confidential
        : existing.is_confidential,
    b.confidential_note !== undefined
      ? toText(b.confidential_note)
      : shouldReExtract && autoRules
        ? autoRules.confidential_note
        : existing.confidential_note,
    b.no_ai_comment !== undefined
      ? toFlag(b.no_ai_comment)
      : shouldReExtract && autoRules
        ? autoRules.no_ai_comment
        : existing.no_ai_comment,
    id
  );

  syncDemandIndex(id);

  const updated = db.prepare('SELECT * FROM demands WHERE id = ?').get(id);
  res.json(updated);
});

// Batch soft delete demands into recycle bin
demandsRouter.post('/batch-delete', (req, res) => {
  const rawIds = req.body?.ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return res.status(400).json({ error: '请选择至少一个职位' });
  }
  if (rawIds.length > 500) {
    return res.status(400).json({ error: '单次批量删除最多支持 500 个职位' });
  }

  const ids: number[] = [];
  for (const raw of rawIds) {
    const id = parsePositiveIntId(raw);
    if (id === null) return res.status(400).json({ error: '无效的职位 ID 列表' });
    ids.push(id);
  }
  const uniqueIds = Array.from(new Set(ids));

  const deletedIds = runInTransaction(() => {
    const placeholders = uniqueIds.map(() => '?').join(',');
    const existingRows = db
      .prepare(`SELECT id FROM demands WHERE id IN (${placeholders}) AND deleted_at IS NULL`)
      .all(...uniqueIds) as Array<{ id: number }>;
    const updateStmt = db.prepare(
      `UPDATE demands SET deleted_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime') WHERE id = ?`
    );
    const changedIds: number[] = [];
    for (const row of existingRows) {
      updateStmt.run(row.id);
      changedIds.push(row.id);
    }
    return changedIds;
  });

  for (const id of deletedIds) {
    syncDemandIndex(id);
  }

  res.json({ ok: true, softDeleted: true, deletedCount: deletedIds.length, ids: deletedIds });
});

// Soft delete demand
demandsRouter.delete('/:id', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db.prepare('SELECT id FROM demands WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!existing) return res.status(404).json({ error: '需求不存在' });

  db.prepare(
    `UPDATE demands SET deleted_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(id);
  syncDemandIndex(id);
  res.json({ ok: true, softDeleted: true });
});

// Restore soft-deleted demand
demandsRouter.post('/:id/restore', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db.prepare('SELECT id FROM demands WHERE id = ? AND deleted_at IS NOT NULL').get(id);
  if (!existing) return res.status(404).json({ error: '回收站中未找到该需求' });

  db.prepare(`UPDATE demands SET deleted_at = NULL, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(id);
  syncDemandIndex(id);
  const restored = db.prepare('SELECT * FROM demands WHERE id = ?').get(id);
  res.json({ ok: true, demand: restored });
});

// Permanently delete demand and clean up its disk attachment files
demandsRouter.delete('/:id/permanent', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const attachments = db
    .prepare('SELECT stored_path FROM demand_attachments WHERE demand_id = ?')
    .all(id) as Array<{ stored_path: string }>;

  for (const att of attachments) {
    if (att.stored_path) {
      safeUnlinkUploadRelative(att.stored_path);
    }
  }
  db.prepare('DELETE FROM demands WHERE id = ?').run(id);
  syncDemandIndex(id);
  res.json({ ok: true, permanent: true });
});

function findMatchingActiveDemand(row: ParsedDemandRow): any | undefined {
  if (row.job_title) {
    const byJobTitle = db
      .prepare(
        'SELECT * FROM demands WHERE deleted_at IS NULL AND category = ? AND company_name = ? AND job_title = ? AND directions = ? LIMIT 1'
      )
      .get(row.category, row.company_name, row.job_title, row.directions);
    if (byJobTitle) return byJobTitle;

    if (!row.directions) {
      const byTitleOnly = db
        .prepare(
          'SELECT * FROM demands WHERE deleted_at IS NULL AND category = ? AND company_name = ? AND job_title = ? LIMIT 1'
        )
        .get(row.category, row.company_name, row.job_title);
      if (byTitleOnly) return byTitleOnly;
      return undefined;
    }
  }

  const exact = db
    .prepare(
      'SELECT * FROM demands WHERE deleted_at IS NULL AND category = ? AND company_name = ? AND directions = ? LIMIT 1'
    )
    .get(row.category, row.company_name, row.directions);
  if (exact) return exact;

  return db
    .prepare('SELECT * FROM demands WHERE deleted_at IS NULL AND company_name = ? AND directions = ? LIMIT 1')
    .get(row.company_name, row.directions);
}

function diffDemandForUpsert(existing: any, incoming: ParsedDemandRow): {
  changedFields: string[];
  merged: Record<string, any>;
} {
  const merged: Record<string, any> = {};
  const changedFields: string[] = [];

  const textFields: Array<keyof ParsedDemandRow> = [
    'start_time',
    'demand_year',
    'group_name',
    'direct_unit',
    'job_title',
    'job_level',
    'business_field',
    'priority',
    'job_responsibilities',
    'requirements',
    'salary_text',
    'hard_requirements_text',
    'location',
    'province',
    'city',
    'contact_person',
    'notes',
    'talent_type',
  ];
  for (const field of textFields) {
    const incVal = String(incoming[field] ?? '').trim();
    const curVal = String(existing[field] ?? '').trim();
    if (incVal && incVal !== curVal) {
      merged[field] = incVal;
      changedFields.push(field);
    } else {
      merged[field] = existing[field] ?? '';
    }
  }

  const incomingHeadcount = incoming.headcount ?? null;
  merged.headcount = incomingHeadcount ?? existing.headcount ?? null;
  if (incomingHeadcount !== null && incomingHeadcount !== (existing.headcount ?? null)) {
    changedFields.push('headcount');
  }

  for (const flag of ['talent_cc', 'talent_bsh', 'talent_phd'] as const) {
    const nextVal = incoming[flag] ? 1 : existing[flag] ? 1 : 0;
    merged[flag] = nextVal;
    if (nextVal !== (existing[flag] ? 1 : 0)) {
      changedFields.push(flag);
    }
  }

  const reqOrNotesChanged =
    changedFields.includes('requirements') ||
    changedFields.includes('hard_requirements_text') ||
    changedFields.includes('salary_text') ||
    changedFields.includes('notes');
  const nextRules = reqOrNotesChanged
    ? extractHardRulesFromText(
        [merged.hard_requirements_text, merged.requirements, merged.salary_text].filter(Boolean).join('\n'),
        merged.notes
      )
    : null;

  merged.max_age = incoming.max_age ?? nextRules?.max_age ?? existing.max_age ?? null;
  merged.min_age = incoming.min_age ?? nextRules?.min_age ?? existing.min_age ?? null;
  merged.min_degree = incoming.min_degree || nextRules?.min_degree || existing.min_degree || '';
  if (merged.max_age !== (existing.max_age ?? null)) changedFields.push('max_age');
  if (merged.min_age !== (existing.min_age ?? null)) changedFields.push('min_age');
  if (String(merged.min_degree || '') !== String(existing.min_degree || '')) changedFields.push('min_degree');
  merged.min_work_years = nextRules?.min_work_years ?? incoming.min_work_years ?? existing.min_work_years ?? null;
  merged.min_overseas_years =
    nextRules?.min_overseas_years ?? incoming.min_overseas_years ?? existing.min_overseas_years ?? null;
  merged.salary_min = nextRules?.salary_min ?? incoming.salary_min ?? existing.salary_min ?? null;
  merged.salary_max = nextRules?.salary_max ?? incoming.salary_max ?? existing.salary_max ?? null;
  merged.school_requirement =
    nextRules?.school_requirement || incoming.school_requirement || existing.school_requirement || '';
  merged.is_confidential =
    nextRules?.is_confidential ?? (incoming.is_confidential || existing.is_confidential ? 1 : 0);
  merged.confidential_note =
    nextRules?.confidential_note || incoming.confidential_note || existing.confidential_note || '';
  merged.no_ai_comment = nextRules?.no_ai_comment ?? (incoming.no_ai_comment || existing.no_ai_comment ? 1 : 0);

  return { changedFields, merged };
}

demandsRouter.post('/import/preview', upload.single('file'), (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: '请上传 Excel (.xlsx/.xls) 台账文件' });
    const parsed = parseDemandsExcelWithMeta(req.file.path);

    const toCreate: ParsedDemandRow[] = [];
    const toUpdate: Array<{
      existingId: number;
      company_name: string;
      directions: string;
      changedFields: string[];
      existing: Record<string, any>;
      incoming: ParsedDemandRow;
    }> = [];
    const unchanged: Array<{
      existingId: number;
      company_name: string;
      directions: string;
    }> = [];

    const seenKeys = new Set<string>();
    const warnings = [...parsed.warnings];

    for (const row of parsed.rows) {
      const key = `${row.category}:::${row.company_name}:::${row.job_title}:::${row.directions}`;
      if (seenKeys.has(key)) {
        warnings.push(`表格内存在重复行「${row.company_name} - ${row.job_title || row.directions || '未填岗位'}」，已按首条记录去重`);
        continue;
      }
      seenKeys.add(key);

      const existing = findMatchingActiveDemand(row);
      if (!existing) {
        toCreate.push(row);
      } else {
        const { changedFields } = diffDemandForUpsert(existing, row);
        if (changedFields.length > 0) {
          toUpdate.push({
            existingId: existing.id,
            company_name: row.company_name,
            directions: row.directions,
            changedFields,
            existing: {
              id: existing.id,
              group_name: existing.group_name,
              company_name: existing.company_name,
              priority: existing.priority,
              directions: existing.directions,
              requirements: existing.requirements,
              location: existing.location,
              contact_person: existing.contact_person,
              notes: existing.notes,
            },
            incoming: row,
          });
        } else {
          unchanged.push({
            existingId: existing.id,
            company_name: row.company_name,
            directions: row.directions,
          });
        }
      }
    }

    res.json({
      totalParsed: parsed.rows.length,
      toCreate,
      toUpdate,
      unchanged,
      warnings,
      sheets: parsed.sheets,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Excel 预览解析失败' });
  } finally {
    safeUnlink(req.file?.path);
  }
});

function handleImportDemandsExcel(req: Request, res: Response) {
  try {
    if (!req.file) return res.status(400).json({ error: '请上传 Excel (.xlsx/.xls) 台账文件' });
    const modeRaw = String(req.body?.mode || req.query?.mode || 'skip').trim().toLowerCase();
    if (modeRaw !== 'skip' && modeRaw !== 'upsert') {
      return res.status(400).json({ error: '无效的导入模式，仅支持 skip 或 upsert' });
    }
    const mode = modeRaw as 'skip' | 'upsert';
    const parsed = parseDemandsExcelWithMeta(req.file.path);

    let inserted = 0;
    let updated = 0;
    let skipped = 0;
    let unchanged = 0;
    const syncedIds: number[] = [];

    const insertStmt = db.prepare(`
      INSERT INTO demands (
        category, start_time, demand_year, group_name, direct_unit, company_name, job_title, job_level, business_field,
        priority, directions, job_responsibilities, requirements, salary_text, hard_requirements_text,
        location, province, city, headcount, contact_person, notes,
        talent_cc, talent_bsh, talent_phd, talent_type,
        max_age, min_age, min_degree, min_work_years, min_overseas_years, salary_min, salary_max, school_requirement,
        is_confidential, confidential_note, no_ai_comment
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const updateStmt = db.prepare(`
      UPDATE demands SET
        start_time = ?, demand_year = ?, group_name = ?, direct_unit = ?, job_title = ?, job_level = ?, business_field = ?,
        priority = ?, job_responsibilities = ?, requirements = ?, salary_text = ?, hard_requirements_text = ?,
        location = ?, province = ?, city = ?, headcount = ?,
        contact_person = ?, notes = ?, talent_cc = ?, talent_bsh = ?, talent_phd = ?, talent_type = ?,
        max_age = ?, min_age = ?, min_degree = ?, min_work_years = ?, min_overseas_years = ?,
        salary_min = ?, salary_max = ?, school_requirement = ?,
        is_confidential = ?, confidential_note = ?, no_ai_comment = ?,
        updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `);

    runInTransaction(() => {
      for (const row of parsed.rows) {
        const existing = findMatchingActiveDemand(row);
        if (existing) {
          if (mode === 'skip') {
            skipped++;
            continue;
          }
          const { changedFields, merged } = diffDemandForUpsert(existing, row);
          if (changedFields.length === 0) {
            unchanged++;
            continue;
          }
          updateStmt.run(
            merged.start_time,
            merged.demand_year,
            merged.group_name,
            merged.direct_unit,
            merged.job_title,
            merged.job_level,
            merged.business_field,
            merged.priority,
            merged.job_responsibilities,
            merged.requirements,
            merged.salary_text,
            merged.hard_requirements_text,
            merged.location,
            merged.province,
            merged.city,
            merged.headcount,
            merged.contact_person,
            merged.notes,
            merged.talent_cc,
            merged.talent_bsh,
            merged.talent_phd,
            merged.talent_type,
            merged.max_age,
            merged.min_age,
            merged.min_degree,
            merged.min_work_years,
            merged.min_overseas_years,
            merged.salary_min,
            merged.salary_max,
            merged.school_requirement,
            merged.is_confidential,
            merged.confidential_note,
            merged.no_ai_comment,
            existing.id
          );
          syncedIds.push(existing.id);
          updated++;
          continue;
        }

        const info = insertStmt.run(
          row.category,
          row.start_time,
          row.demand_year,
          row.group_name,
          row.direct_unit,
          row.company_name,
          row.job_title,
          row.job_level,
          row.business_field,
          row.priority,
          row.directions,
          row.job_responsibilities,
          row.requirements,
          row.salary_text,
          row.hard_requirements_text,
          row.location,
          row.province,
          row.city,
          row.headcount,
          row.contact_person,
          row.notes,
          row.talent_cc,
          row.talent_bsh,
          row.talent_phd,
          row.talent_type,
          row.max_age,
          row.min_age,
          row.min_degree,
          row.min_work_years,
          row.min_overseas_years,
          row.salary_min,
          row.salary_max,
          row.school_requirement,
          row.is_confidential,
          row.confidential_note,
          row.no_ai_comment
        );
        syncedIds.push(Number(info.lastInsertRowid));
        inserted++;
      }

      for (const id of syncedIds) {
        syncDemandIndex(id);
      }
    });

    res.json({
      totalParsed: parsed.rows.length,
      inserted,
      updated,
      skipped,
      unchanged,
      mode,
      warnings: parsed.warnings,
      sheets: parsed.sheets,
    });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Excel 解析失败' });
  } finally {
    safeUnlink(req.file?.path);
  }
}

demandsRouter.post('/import', upload.single('file'), handleImportDemandsExcel);
demandsRouter.post('/import-excel', upload.single('file'), handleImportDemandsExcel);

demandsRouter.get('/import/template', (_req, res) => {
  try {
    const buf = buildDemandImportTemplateXlsx();
    const encodedName = encodeURIComponent('岗位需求导入模板.xlsx');
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="demand-import-template.xlsx"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(buf);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '生成导入模板失败' });
  }
});

demandsRouter.post('/parse-ai', upload.single('file'), async (req, res) => {
  try {
    let text = toText(req.body?.text).trim();
    let imageDataUrl = toText(req.body?.imageDataUrl).trim();

    if (req.file) {
      const extracted = await extractTextFromFile(req.file.path, req.file.mimetype);
      if (extracted.isImage && extracted.imageDataUrl) {
        imageDataUrl = extracted.imageDataUrl;
      } else {
        text = [text, extracted.text].filter(Boolean).join('\n\n');
      }
    }

    if (!text && !imageDataUrl) {
      return res.status(400).json({ error: '请提供需求文字、截图或文档' });
    }

    const parsed = await parseDemandWithAI({ text: text || undefined, imageDataUrl: imageDataUrl || undefined });
    res.json(parsed);
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'AI 解析需求失败' });
  } finally {
    safeUnlink(req.file?.path);
  }
});

demandsRouter.post('/:id/attachments', upload.single('file'), async (req, res) => {
  let savedToDb = false;
  try {
    const demandId = parseIdOr400(res, req.params.id);
    if (demandId === null) return;
    const demand = db.prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL').get(demandId) as any;
    if (!demand) return res.status(404).json({ error: '需求不存在' });
    if (!req.file) return res.status(400).json({ error: '请上传附件文件' });

    const originalName = decodeOriginalName(req.file.originalname);
    const extracted = await extractTextFromFile(req.file.path, req.file.mimetype);

    let aiSummary = '';
    const provider = getActiveProvider(extracted.isImage ? 'vision' : 'text');

    if (provider) {
      try {
        const prompt =
          '请将这份客户JD/招聘需求附件浓缩为高密度的结构化要点（列出细分岗位、关键技术方向、硬性门槛、薪酬与福利、特殊注意事项），控制在400字内：';
        const messages: any[] = [
          { role: 'system', content: '你是专业猎头需求分析助手，提炼要点准确精炼。' },
          extracted.isImage && extracted.imageDataUrl
            ? {
                role: 'user',
                content: [
                  { type: 'text', text: prompt },
                  { type: 'image_url', image_url: { url: extracted.imageDataUrl } },
                ],
              }
            : { role: 'user', content: `${prompt}\n\n${extracted.text.slice(0, 18000)}` },
        ];
        const llmRes = await callLLM({
          messages,
          mode: extracted.isImage ? 'vision' : 'text',
          temperature: 0.1,
          scene: 'demand_attachment',
        });
        aiSummary = llmRes.content;
      } catch {
        aiSummary = extracted.text.slice(0, 500);
      }
    } else {
      aiSummary = extracted.text.slice(0, 500);
    }

    const created = runInTransaction(() => {
      const info = db
        .prepare(`
          INSERT INTO demand_attachments (demand_id, file_name, stored_path, file_size, mime_type, extracted_text, ai_summary)
          VALUES (?, ?, ?, ?, ?, ?, ?)
        `)
        .run(
          demandId,
          originalName,
          req.file!.filename,
          req.file!.size,
          req.file!.mimetype,
          extracted.text.slice(0, 50000),
          aiSummary
        );
      refreshDemandDocSummary(demandId);
      return db.prepare('SELECT * FROM demand_attachments WHERE id = ?').get(info.lastInsertRowid);
    });
    savedToDb = true;

    res.status(201).json(created);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '附件上传解析失败' });
  } finally {
    if (!savedToDb) {
      safeUnlink(req.file?.path);
    }
  }
});

demandsRouter.delete('/:demandId/attachments/:attId', (req, res) => {
  const demandId = parseIdOr400(res, req.params.demandId);
  if (demandId === null) return;
  const attId = parseIdOr400(res, req.params.attId);
  if (attId === null) return;
  const att = db
    .prepare('SELECT * FROM demand_attachments WHERE id = ? AND demand_id = ?')
    .get(attId, demandId) as any;

  if (att) {
    const nextSummary = runInTransaction(() => {
      db.prepare('DELETE FROM demand_attachments WHERE id = ?').run(attId);
      return refreshDemandDocSummary(demandId);
    });
    safeUnlinkUploadRelative(att.stored_path);
    return res.json({ ok: true, doc_summary: nextSummary });
  }
  res.json({ ok: true });
});
