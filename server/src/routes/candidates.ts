import { Router, type Request, type Response } from 'express';
import multer from 'multer';
import path from 'node:path';
import fs from 'node:fs';
import XLSX from 'xlsx';
import { AUDIO_DIR, db, runInTransaction, SCREENSHOTS_DIR, syncCandidateIndex, UPLOADS_DIR } from '../db/database.js';
import {
  recomputeCandidateStatusFromRecommendations,
  recordRecommendationStageLog,
} from './matching.js';
import {
  CANDIDATE_STATUS_SET,
  decodeOriginalName,
  parseIdOr400,
  parsePositiveIntId,
  RECOMMENDATION_STAGE_SET,
  resolveSafePath,
  toNullableNumber,
  toText,
  validateCandidateNumericFields,
  validateEnumValue,
} from '../utils/validate.js';
import { upload } from '../services/uploads.js';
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
  normalizeExperienceData,
  parseExperienceArray,
  sanitizeResearchExperience,
  sanitizeStringList,
} from '../utils/experience.js';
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

function syncRecommendationStageFromFollowUp(
  candidateId: number,
  recommendationId: number,
  targetStage: string
): { updated: boolean; recommendation: any | null } {
  if (!recommendationId || !RECOMMENDATION_STAGE_SET.has(targetStage)) {
    return { updated: false, recommendation: null };
  }
  const existing = db
    .prepare('SELECT * FROM recommendations WHERE id = ? AND candidate_id = ?')
    .get(recommendationId, candidateId) as any;
  if (!existing) return { updated: false, recommendation: null };

  if (existing.stage !== targetStage) {
    runInTransaction(() => {
      db.prepare(
        `UPDATE recommendations
         SET stage = ?, stage_changed_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime')
         WHERE id = ?`
      ).run(targetStage, recommendationId);

      recordRecommendationStageLog(recommendationId, existing.stage, targetStage, '微信跟进同步');
      recomputeCandidateStatusFromRecommendations(candidateId);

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
    });
  }

  const updated = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(recommendationId);
  return { updated: true, recommendation: updated };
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
  const full = resolveSafePath(UPLOADS_DIR, relPath);
  if (!full) return;
  safeUnlink(full);
}

function createSseSender(res: Response) {
  return (obj: Record<string, any>) => {
    if (res.writableEnded || res.destroyed) return;
    try {
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    } catch {}
  };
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

export function insertNewCandidate(payload: Record<string, any>, activityNote: string) {
  const university = toText(payload.university).trim();
  const normalizedExp = normalizeExperienceData({
    educationHistory: payload.education_history,
    workExperience: payload.work_experience,
    projectExperience: payload.project_experience,
  });
  const eduHistory = normalizedExp.education_history;
  const workExperience = normalizedExp.work_experience;
  const projectExperience = normalizedExp.project_experience;
  const inputTags = Array.isArray(payload.school_tags) ? payload.school_tags.map(String) : [];
  const schoolTags = inferSchoolTagsFromProfile(university, eduHistory, inputTags);
  const birthYear = parseBirthYear(payload.birth_year);
  const rawAgeNum = toNullableNumber(payload.age);
  const rawAge = rawAgeNum !== null ? Math.trunc(rawAgeNum) : null;
  const effectiveAge = computeEffectiveAge(rawAge, birthYear);
  const rawStatus = typeof payload.status === 'string' ? payload.status.trim() : '';
  const status = CANDIDATE_STATUS_SET.has(rawStatus) ? rawStatus : '新入库';

  const newId = runInTransaction(() => {
    const info = db
      .prepare(`
        INSERT INTO candidates (
          name, status, highest_degree, university, school_tags, work_years, overseas_years,
          gender, age, birth_year, education_history, work_experience, project_experience,
          research_experience, publications, certificates, languages,
          expected_salary_min, expected_salary_max, expected_salary_text,
          talent_types, current_company, current_title, location, phone, email, wechat,
          skills, summary, raw_resume_text, resume_file_name, resume_stored_path, notes
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        toText(payload.name || '未命名候选人').trim(),
        status,
        toText(payload.highest_degree).trim(),
        university,
        JSON.stringify(schoolTags),
        toNullableNumber(payload.work_years),
        toNullableNumber(payload.overseas_years),
        toText(payload.gender).trim(),
        effectiveAge,
        birthYear,
        JSON.stringify(eduHistory),
        JSON.stringify(workExperience),
        JSON.stringify(projectExperience),
        JSON.stringify(sanitizeResearchExperience(payload.research_experience)),
        JSON.stringify(sanitizeStringList(payload.publications, 40, 320)),
        JSON.stringify(sanitizeStringList(payload.certificates, 30, 160)),
        JSON.stringify(sanitizeStringList(payload.languages, 20, 120)),
        toNullableNumber(payload.expected_salary_min),
        toNullableNumber(payload.expected_salary_max),
        toText(payload.expected_salary_text).trim(),
        JSON.stringify(Array.isArray(payload.talent_types) ? payload.talent_types : []),
        toText(payload.current_company).trim(),
        toText(payload.current_title).trim(),
        toText(payload.location).trim(),
        toText(payload.phone).trim(),
        toText(payload.email).trim(),
        toText(payload.wechat).trim(),
        JSON.stringify(Array.isArray(payload.skills) ? payload.skills : []),
        toText(payload.summary).trim(),
        toText(payload.raw_resume_text),
        toText(payload.resume_file_name),
        toText(payload.resume_stored_path),
        toText(payload.notes).trim()
      );

    db.prepare(`
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, new_status)
      VALUES (?, '系统', '状态变更', ?, ?)
    `).run(info.lastInsertRowid, activityNote, status);

    return Number(info.lastInsertRowid);
  });

  syncCandidateIndex(newId);
  triggerPreMatchForCandidateAsync(newId);

  const created = db.prepare('SELECT * FROM candidates WHERE id = ?').get(newId);
  return hydrateCandidateRow(created);
}

const CANDIDATE_SORT_COLUMN: Record<string, string> = {
  updated_at: 'c.updated_at',
  created_at: 'c.created_at',
  age: 'COALESCE(? - c.birth_year, c.age)',
  work_years: 'c.work_years',
  overseas_years: 'c.overseas_years',
  expected_salary_min: 'c.expected_salary_min',
  name: 'c.name',
};

const DEGREE_RANK_SQL = `CASE c.highest_degree
  WHEN '本科' THEN 1
  WHEN '硕士' THEN 2
  WHEN '博士' THEN 3
  WHEN '博士后' THEN 4
  ELSE 0
END`;

const DEGREE_MIN_RANK_MAP: Record<string, number> = {
  本科: 1,
  硕士: 2,
  博士: 3,
  博士后: 4,
};

function queryFilteredCandidates(query: Record<string, any>, options?: { paginate?: boolean }) {
  const {
    status,
    degree,
    minDegree,
    school_tag,
    universityTag,
    q,
    search,
    minAge,
    maxAge,
    minWorkYears,
    minOverseasYears,
    maxSalary,
    location,
    talentType,
    sortBy,
    sortOrder,
    page,
    pageSize,
  } = query || {};

  const currentYear = new Date().getFullYear();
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
  if (minDegree && minDegree !== 'all') {
    const rank = DEGREE_MIN_RANK_MAP[String(minDegree).trim()];
    if (rank) {
      conditions.push(`(${DEGREE_RANK_SQL}) >= ?`);
      params.push(rank);
    }
  }

  const uniTag = String(universityTag || school_tag || '').trim();
  if (uniTag && uniTag !== 'all') {
    const upper = uniTag.toUpperCase();
    if (upper === 'QS50' || upper === 'QS前50') {
      conditions.push('c.school_tags LIKE ?');
      params.push('%"QS50"%');
    } else if (upper === 'QS100' || upper === 'QS前100') {
      conditions.push('(c.school_tags LIKE ? OR c.school_tags LIKE ?)');
      params.push('%"QS50"%', '%"QS100"%');
    } else if (upper === 'QS200' || upper === 'QS前200') {
      conditions.push('(c.school_tags LIKE ? OR c.school_tags LIKE ? OR c.school_tags LIKE ?)');
      params.push('%"QS50"%', '%"QS100"%', '%"QS200"%');
    } else if (upper === '985') {
      conditions.push('(c.school_tags LIKE ? OR c.school_tags LIKE ?)');
      params.push('%"985"%', '%"C9"%');
    } else if (upper === '211') {
      conditions.push('(c.school_tags LIKE ? OR c.school_tags LIKE ? OR c.school_tags LIKE ?)');
      params.push('%"211"%', '%"985"%', '%"C9"%');
    } else {
      conditions.push('c.school_tags LIKE ?');
      params.push(`%"${uniTag}"%`);
    }
  }

  const minAgeNum = minAge !== undefined && minAge !== '' ? Number(minAge) : null;
  if (minAgeNum !== null && Number.isFinite(minAgeNum)) {
    conditions.push('COALESCE(? - c.birth_year, c.age) >= ?');
    params.push(currentYear, minAgeNum);
  }
  const maxAgeNum = maxAge !== undefined && maxAge !== '' ? Number(maxAge) : null;
  if (maxAgeNum !== null && Number.isFinite(maxAgeNum)) {
    conditions.push('COALESCE(? - c.birth_year, c.age) <= ?');
    params.push(currentYear, maxAgeNum);
  }

  const minWorkNum = minWorkYears !== undefined && minWorkYears !== '' ? Number(minWorkYears) : null;
  if (minWorkNum !== null && Number.isFinite(minWorkNum)) {
    conditions.push('c.work_years IS NOT NULL AND c.work_years >= ?');
    params.push(minWorkNum);
  }

  const minOverseasNum =
    minOverseasYears !== undefined && minOverseasYears !== '' ? Number(minOverseasYears) : null;
  if (minOverseasNum !== null && Number.isFinite(minOverseasNum)) {
    conditions.push('c.overseas_years IS NOT NULL AND c.overseas_years >= ?');
    params.push(minOverseasNum);
  }

  const maxSalaryNum = maxSalary !== undefined && maxSalary !== '' ? Number(maxSalary) : null;
  if (maxSalaryNum !== null && Number.isFinite(maxSalaryNum)) {
    conditions.push('COALESCE(c.expected_salary_min, c.expected_salary_max) IS NOT NULL AND COALESCE(c.expected_salary_min, c.expected_salary_max) <= ?');
    params.push(maxSalaryNum);
  }

  if (location && String(location).trim()) {
    conditions.push('c.location LIKE ?');
    params.push(`%${String(location).trim()}%`);
  }

  if (talentType && talentType !== 'all' && String(talentType).trim()) {
    conditions.push('c.talent_types LIKE ?');
    params.push(`%"${String(talentType).trim()}"%`);
  }

  const searchTerm = String(search || q || '').trim();
  if (searchTerm) {
    const like = `%${searchTerm}%`;
    conditions.push(
      '(c.name LIKE ? OR c.university LIKE ? OR c.current_company LIKE ? OR c.current_title LIKE ? OR c.skills LIKE ? OR c.summary LIKE ? OR c.school_tags LIKE ? OR c.location LIKE ? OR c.phone LIKE ? OR c.wechat LIKE ? OR c.notes LIKE ? OR c.work_experience LIKE ? OR c.project_experience LIKE ? OR c.research_experience LIKE ? OR c.publications LIKE ? OR c.certificates LIKE ? OR c.languages LIKE ?)'
    );
    params.push(like, like, like, like, like, like, like, like, like, like, like, like, like, like, like, like, like);
  }

  const where = `WHERE ${conditions.join(' AND ')}`;
  const sortKey = String(sortBy || 'updated_at').trim();
  const sortCol = CANDIDATE_SORT_COLUMN[sortKey] || 'c.updated_at';
  const dir = String(sortOrder || 'desc').trim().toLowerCase() === 'asc' ? 'ASC' : 'DESC';

  const countRow = db
    .prepare(`SELECT COUNT(*) as total FROM candidates c ${where}`)
    .get(...params) as { total: number };
  const total = Number(countRow?.total || 0);

  const orderParams: any[] = sortKey === 'age' ? [currentYear] : [];
  let limitClause = '';
  const limitParams: any[] = [];
  const wantsPagination = options?.paginate !== false && (page !== undefined || pageSize !== undefined);
  const pageNum = Math.max(1, Math.trunc(Number(page) || 1));
  const pageSizeNum = Math.min(200, Math.max(1, Math.trunc(Number(pageSize) || 50)));

  if (wantsPagination) {
    limitClause = 'LIMIT ? OFFSET ?';
    limitParams.push(pageSizeNum, (pageNum - 1) * pageSizeNum);
  }

  const rows = db
    .prepare(`
      SELECT
        c.*,
        COALESCE(rec_agg.rec_count, 0) as rec_count,
        COALESCE(act_agg.activity_count, 0) as activity_count
      FROM candidates c
      LEFT JOIN (
        SELECT r.candidate_id, SUM(CASE WHEN r.stage != '待推荐' THEN 1 ELSE 0 END) as rec_count
        FROM recommendations r
        JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL
        GROUP BY r.candidate_id
      ) rec_agg ON rec_agg.candidate_id = c.id
      LEFT JOIN (
        SELECT candidate_id, COUNT(*) as activity_count
        FROM candidate_activities
        GROUP BY candidate_id
      ) act_agg ON act_agg.candidate_id = c.id
      ${where}
      ORDER BY ${sortCol} ${dir}, c.id DESC
      ${limitClause}
    `)
    .all(...params, ...orderParams, ...limitParams)
    .map(hydrateCandidateRow);

  return {
    rows,
    total,
    wantsPagination,
    page: pageNum,
    pageSize: pageSizeNum,
    totalPages: Math.max(1, Math.ceil(total / pageSizeNum)),
  };
}

candidatesRouter.get('/', (req, res) => {
  const result = queryFilteredCandidates(req.query as Record<string, any>);
  res.setHeader('X-Total-Count', String(result.total));
  res.setHeader('Access-Control-Expose-Headers', 'X-Total-Count');

  if (result.wantsPagination) {
    return res.json({
      items: result.rows,
      total: result.total,
      page: result.page,
      pageSize: result.pageSize,
      totalPages: result.totalPages,
    });
  }

  res.json(result.rows);
});

// Export filtered candidates to standard .xlsx ledger (must be declared BEFORE /:id)
candidatesRouter.get('/export', (req, res) => {
  try {
    const { rows } = queryFilteredCandidates(req.query as Record<string, any>, { paginate: false });

    const sheetData = rows.map((c: any) => ({
      姓名: c.name || '',
      跟进状态: c.status || '',
      最高学历: c.highest_degree || '',
      毕业院校: c.university || '',
      院校属性: Array.isArray(c.school_tags) ? c.school_tags.join(' / ') : '',
      工作年限: c.work_years ?? '',
      海外年限: c.overseas_years ?? '',
      性别: c.gender || '',
      年龄: c.age ?? '',
      期望薪酬:
        c.expected_salary_text ||
        (c.expected_salary_min != null || c.expected_salary_max != null
          ? `${c.expected_salary_min ?? ''}~${c.expected_salary_max ?? ''}万/年`
          : ''),
      专项类型: Array.isArray(c.talent_types) ? c.talent_types.join(' / ') : '',
      当前公司: c.current_company || '',
      当前职位: c.current_title || '',
      所在城市: c.location || '',
      手机号: c.phone || '',
      邮箱: c.email || '',
      微信号: c.wechat || '',
      核心技能: Array.isArray(c.skills) ? c.skills.join('、') : '',
      人才亮点: c.summary || '',
      关联推荐数: c.rec_count ?? 0,
      顾问备注: c.notes || '',
      更新时间: c.updated_at || '',
    }));

    const headers = [
      '姓名', '跟进状态', '最高学历', '毕业院校', '院校属性', '工作年限', '海外年限', '性别', '年龄',
      '期望薪酬', '专项类型', '当前公司', '当前职位', '所在城市', '手机号', '邮箱', '微信号',
      '核心技能', '人才亮点', '关联推荐数', '顾问备注', '更新时间',
    ];

    const ws =
      sheetData.length > 0
        ? XLSX.utils.json_to_sheet(sheetData, { header: headers })
        : XLSX.utils.aoa_to_sheet([headers]);

    // Compute adaptive column widths considering double-width CJK characters
    const displayLen = (val: unknown): number => {
      const s = String(val ?? '');
      let w = 0;
      for (const ch of s) {
        w += ch.charCodeAt(0) > 255 ? 2 : 1;
      }
      return w;
    };

    ws['!cols'] = headers.map((h) => {
      let maxW = displayLen(h);
      for (const row of sheetData) {
        maxW = Math.max(maxW, Math.min(48, displayLen((row as any)[h])));
      }
      return { wch: Math.min(50, Math.max(10, maxW + 3)) };
    });

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, '人才库台账');
    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;

    const dateTag = new Date().toISOString().slice(0, 10);
    const fileName = `腿毛工作台-人才台账-${dateTag}.xlsx`;
    const encodedName = encodeURIComponent(fileName);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="candidates-export.xlsx"; filename*=UTF-8''${encodedName}`
    );
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition');
    res.send(buf);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '导出人才库 Excel 失败' });
  }
});

// Batch update candidate status inside a single SQLite transaction
candidatesRouter.post('/batch-status', (req, res) => {
  const b = req.body || {};
  const rawIds = b.ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return res.status(400).json({ error: '请选择至少一位候选人' });
  }
  if (rawIds.length > 500) {
    return res.status(400).json({ error: '单次批量修改最多支持 500 位候选人' });
  }

  const ids: number[] = [];
  for (const raw of rawIds) {
    const id = parsePositiveIntId(raw);
    if (id === null) {
      return res.status(400).json({ error: '无效的候选人 ID 列表' });
    }
    ids.push(id);
  }
  const uniqueIds = Array.from(new Set(ids));

  const statusCheck = validateEnumValue(b.status, CANDIDATE_STATUS_SET, '候选人状态');
  if (!statusCheck.valid) {
    return res.status(400).json({ error: statusCheck.error });
  }
  const nextStatus = statusCheck.value;
  const note = String(b.note || '').trim();

  const { updatedIds, skippedCount } = runInTransaction(() => {
    const placeholders = uniqueIds.map(() => '?').join(',');
    const existingRows = db
      .prepare(`SELECT id, status FROM candidates WHERE id IN (${placeholders}) AND deleted_at IS NULL`)
      .all(...uniqueIds) as Array<{ id: number; status: string }>;

    const updateStmt = db.prepare(
      `UPDATE candidates SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    );
    const actStmt = db.prepare(`
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
      VALUES (?, '系统', '状态变更', ?, ?, ?)
    `);

    const changedIds: number[] = [];
    for (const row of existingRows) {
      if (row.status === nextStatus) continue;
      updateStmt.run(nextStatus, row.id);
      actStmt.run(
        row.id,
        `批量状态变更：「${row.status}」→「${nextStatus}」${note ? `（${note}）` : ''}`,
        row.status,
        nextStatus
      );
      syncCandidateIndex(row.id);
      changedIds.push(row.id);
    }

    return {
      updatedIds: changedIds,
      skippedCount: uniqueIds.length - changedIds.length,
    };
  });

  res.json({
    ok: true,
    status: nextStatus,
    updatedCount: updatedIds.length,
    skippedCount,
    ids: updatedIds,
  });
});

// Batch soft delete candidates into recycle bin
candidatesRouter.post('/batch-delete', (req, res) => {
  const rawIds = req.body?.ids;
  if (!Array.isArray(rawIds) || rawIds.length === 0) {
    return res.status(400).json({ error: '请选择至少一位候选人' });
  }
  if (rawIds.length > 500) {
    return res.status(400).json({ error: '单次批量删除最多支持 500 位候选人' });
  }

  const ids: number[] = [];
  for (const raw of rawIds) {
    const id = parsePositiveIntId(raw);
    if (id === null) {
      return res.status(400).json({ error: '无效的候选人 ID 列表' });
    }
    ids.push(id);
  }
  const uniqueIds = Array.from(new Set(ids));

  const deletedIds = runInTransaction(() => {
    const placeholders = uniqueIds.map(() => '?').join(',');
    const existingRows = db
      .prepare(`SELECT id FROM candidates WHERE id IN (${placeholders}) AND deleted_at IS NULL`)
      .all(...uniqueIds) as Array<{ id: number }>;

    const updateStmt = db.prepare(
      `UPDATE candidates SET deleted_at = datetime('now', 'localtime'), updated_at = datetime('now', 'localtime') WHERE id = ?`
    );
    const changedIds: number[] = [];
    for (const row of existingRows) {
      updateStmt.run(row.id);
      changedIds.push(row.id);
    }
    return changedIds;
  });

  for (const id of deletedIds) {
    syncCandidateIndex(id);
  }

  res.json({
    ok: true,
    softDeleted: true,
    deletedCount: deletedIds.length,
    ids: deletedIds,
  });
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
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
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
  const b = req.body || {};
  if (typeof b.name !== 'string' || !b.name.trim()) {
    return res.status(400).json({ error: '请填写候选人姓名' });
  }
  if (b.status !== undefined && String(b.status).trim() !== '') {
    const statusCheck = validateEnumValue(b.status, CANDIDATE_STATUS_SET, '候选人状态');
    if (!statusCheck.valid) return res.status(400).json({ error: statusCheck.error });
  }
  const numErr = validateCandidateNumericFields(b);
  if (numErr) return res.status(400).json({ error: numErr });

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
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
  if (!existing) return res.status(404).json({ error: '候选人不存在' });

  const b = req.body || {};
  if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) {
    return res.status(400).json({ error: '请填写候选人姓名' });
  }
  if (b.status !== undefined) {
    const statusCheck = validateEnumValue(b.status, CANDIDATE_STATUS_SET, '候选人状态');
    if (!statusCheck.valid) return res.status(400).json({ error: statusCheck.error });
  }
  const numErr = validateCandidateNumericFields(b);
  if (numErr) return res.status(400).json({ error: numErr });
  const university = b.university !== undefined ? toText(b.university).trim() : existing.university;
  const existingExp = normalizeExperienceData({
    educationHistory: parseExperienceArray(existing.education_history),
    workExperience: parseExperienceArray(existing.work_experience),
    projectExperience: parseExperienceArray(existing.project_experience),
  });
  const normalizedExp = normalizeExperienceData({
    educationHistory:
      b.education_history !== undefined
        ? b.education_history
        : existingExp.education_history,
    workExperience:
      b.work_experience !== undefined
        ? b.work_experience
        : existingExp.work_experience,
    projectExperience:
      b.project_experience !== undefined
        ? b.project_experience
        : existingExp.project_experience,
  });
  const eduHistory = normalizedExp.education_history;
  const workExperience = normalizedExp.work_experience;
  const projectExperience = normalizedExp.project_experience;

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
  const rawAge = b.age !== undefined ? toNullableNumber(b.age) : existing.age;
  const nextAge = computeEffectiveAge(rawAge, nextBirthYear);
  const newStatus = b.status ?? existing.status;

  runInTransaction(() => {
    const researchExperience =
      b.research_experience !== undefined
        ? sanitizeResearchExperience(b.research_experience)
        : sanitizeResearchExperience(parseExperienceArray(existing.research_experience));
    const publications =
      b.publications !== undefined
        ? sanitizeStringList(b.publications, 40, 320)
        : sanitizeStringList(parseExperienceArray(existing.publications), 40, 320);
    const certificates =
      b.certificates !== undefined
        ? sanitizeStringList(b.certificates, 30, 160)
        : sanitizeStringList(parseExperienceArray(existing.certificates), 30, 160);
    const languages =
      b.languages !== undefined
        ? sanitizeStringList(b.languages, 20, 120)
        : sanitizeStringList(parseExperienceArray(existing.languages), 20, 120);

    db.prepare(`
      UPDATE candidates SET
        name = ?, status = ?, highest_degree = ?, university = ?, school_tags = ?,
        work_years = ?, overseas_years = ?, gender = ?, age = ?, birth_year = ?, education_history = ?,
        work_experience = ?, project_experience = ?,
        research_experience = ?, publications = ?, certificates = ?, languages = ?,
        expected_salary_min = ?, expected_salary_max = ?, expected_salary_text = ?,
        talent_types = ?, current_company = ?, current_title = ?, location = ?,
        phone = ?, email = ?, wechat = ?, skills = ?, summary = ?, notes = ?,
        updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(
      b.name !== undefined ? b.name.trim() : existing.name,
      newStatus,
      b.highest_degree !== undefined ? toText(b.highest_degree) : existing.highest_degree,
      university,
      JSON.stringify(schoolTags),
      b.work_years !== undefined ? toNullableNumber(b.work_years) : existing.work_years,
      b.overseas_years !== undefined ? toNullableNumber(b.overseas_years) : existing.overseas_years,
      b.gender !== undefined ? toText(b.gender) : existing.gender,
      nextAge,
      nextBirthYear,
      JSON.stringify(eduHistory),
      JSON.stringify(workExperience),
      JSON.stringify(projectExperience),
      JSON.stringify(researchExperience),
      JSON.stringify(publications),
      JSON.stringify(certificates),
      JSON.stringify(languages),
      b.expected_salary_min !== undefined ? toNullableNumber(b.expected_salary_min) : existing.expected_salary_min,
      b.expected_salary_max !== undefined ? toNullableNumber(b.expected_salary_max) : existing.expected_salary_max,
      b.expected_salary_text !== undefined ? toText(b.expected_salary_text) : existing.expected_salary_text,
      Array.isArray(b.talent_types) ? JSON.stringify(b.talent_types) : existing.talent_types,
      b.current_company !== undefined ? toText(b.current_company) : existing.current_company,
      b.current_title !== undefined ? toText(b.current_title) : existing.current_title,
      b.location !== undefined ? toText(b.location) : existing.location,
      b.phone !== undefined ? toText(b.phone) : existing.phone,
      b.email !== undefined ? toText(b.email) : existing.email,
      b.wechat !== undefined ? toText(b.wechat) : existing.wechat,
      Array.isArray(b.skills) ? JSON.stringify(b.skills) : existing.skills,
      b.summary !== undefined ? toText(b.summary) : existing.summary,
      b.notes !== undefined ? toText(b.notes) : existing.notes,
      id
    );

    if (newStatus !== existing.status) {
      db.prepare(`
        INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
        VALUES (?, '系统', '状态变更', ?, ?, ?)
      `).run(id, `状态由「${existing.status}」更新为「${newStatus}」`, existing.status, newStatus);
    }
  });

  syncCandidateIndex(id);

  const updated = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  res.json(hydrateCandidateRow(updated));
});

// Soft delete candidate
candidatesRouter.delete('/:id', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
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
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db.prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NOT NULL').get(id);
  if (!existing) return res.status(404).json({ error: '回收站中未找到该候选人' });

  db.prepare(`UPDATE candidates SET deleted_at = NULL, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(id);
  syncCandidateIndex(id);
  const restored = db.prepare('SELECT * FROM candidates WHERE id = ?').get(id);
  res.json({ ok: true, candidate: hydrateCandidateRow(restored) });
});

// Permanently delete candidate and clean up resume file, activity screenshots & audio files from disk
candidatesRouter.delete('/:id/permanent', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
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

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<void>
): Promise<void> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  let cursor = 0;
  const runners = Array.from({ length: limit }, async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= items.length) break;
      await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
}

// Single or batch resume upload + AI parse (concurrency 3) + optional SSE real-time progress + deduplication strategy
candidatesRouter.post('/parse-resume', upload.array('files', 20), async (req, res) => {
  const isStream =
    req.query.stream === '1' ||
    req.query.stream === 'true' ||
    (typeof req.headers.accept === 'string' && req.headers.accept.includes('text/event-stream'));

  const sendSse = (payload: Record<string, any>) => {
    if (isStream && !res.writableEnded) {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    }
  };

  try {
    const files = (req.files as Express.Multer.File[]) || [];
    const rawText = String(req.body?.text || '').trim();
    const onDuplicate = String(req.body?.onDuplicate || 'warn') as 'warn' | 'merge' | 'skip' | 'create';
    const createdList: any[] = [];
    const mergedList: any[] = [];
    const skippedList: Array<{ file: string; reason: string }> = [];
    const duplicates: Array<{
      file: string;
      parsed: any;
      matches: any[];
    }> = [];
    const errors: Array<{ file: string; error: string }> = [];
    const ocrFallbackFiles: string[] = [];

    if (files.length === 0 && !rawText) {
      return res.status(400).json({ error: '请上传简历文件（PDF/Word/图片）或粘贴简历文本' });
    }

    const hasTextModel = Boolean(getActiveProvider('text'));
    const hasVisionModel = Boolean(getActiveProvider('vision'));
    const hasModel = hasTextModel || hasVisionModel;

    if (isStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
    }

    // Handle pasted text resume
    if (files.length === 0 && rawText) {
      const parsed = hasTextModel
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
            work_experience: [],
            project_experience: [],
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
          sendSse({ index: 0, total: 1, filename: '粘贴简历', status: 'parsed', action: 'merged', candidate: merged, ocrFallback: false });
        } else if (onDuplicate === 'skip') {
          skippedList.push({ file: '粘贴简历', reason: dedup.matches[0].reasons.join('；') });
          sendSse({ index: 0, total: 1, filename: '粘贴简历', status: 'duplicate', action: 'skipped', dedup: { matches: dedup.matches }, ocrFallback: false });
        } else {
          const dupEntry = { file: '粘贴简历', parsed: candidatePayload, matches: dedup.matches };
          duplicates.push(dupEntry);
          sendSse({ index: 0, total: 1, filename: '粘贴简历', status: 'duplicate', dedup: dupEntry, ocrFallback: false });
        }
      } else {
        const created = insertNewCandidate(candidatePayload, `通过粘贴文本${hasTextModel ? ' AI 解析入库' : '本地建档入库'}`);
        createdList.push(created);
        sendSse({ index: 0, total: 1, filename: '粘贴简历', status: 'parsed', action: 'created', candidate: created, ocrFallback: false });
      }

      const summaryPayload = {
        created: createdList,
        merged: mergedList,
        skipped: skippedList,
        duplicates,
        errors,
        usedAI: hasTextModel,
        ocrFallbackFiles,
      };
      if (isStream) {
        sendSse({ type: 'done', ...summaryPayload });
        return res.end();
      }
      return res.status(201).json(summaryPayload);
    }

    // Handle uploaded files with concurrency limit 3
    const totalFiles = files.length;
    await runWithConcurrency(files, 3, async (file, index) => {
      const originalName = decodeOriginalName(file.originalname);
      let keepFile = false;
      let ocrFallback = false;
      try {
        const extracted = await extractTextFromFile(file.path, file.mimetype);
        ocrFallback = Boolean(extracted.ocrFallback);
        if (ocrFallback) ocrFallbackFiles.push(originalName);

        const canUseAI = extracted.isImage ? hasVisionModel : hasTextModel;
        const parsed = canUseAI
          ? await parseCandidateWithAI({
              text: extracted.isImage ? undefined : extracted.text,
              imageDataUrl: extracted.imageDataUrl,
              imageDataUrls: extracted.imageDataUrls,
              fileName: originalName,
            })
          : {
              name: originalName.replace(/\.[^.]+$/, '') || '新候选人(待补充)',
              highest_degree: '',
              university: '',
              school_tags: [],
              work_years: null,
              overseas_years: null,
              gender: '',
              age: null,
              birth_year: null,
              education_history: [],
              work_experience: [],
              project_experience: [],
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
              summary:
                extracted.text.slice(0, 140) ||
                (ocrFallback
                  ? '检测到扫描版 PDF 并已转为图像（配置多模态视觉模型 API Key 后可自动深度识别）'
                  : '已上传简历文件（配置模型 API Key 后可自动深度解析）'),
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
            sendSse({
              index,
              total: totalFiles,
              filename: originalName,
              status: 'parsed',
              action: 'merged',
              ocrFallback,
              candidate: merged,
            });
          } else if (onDuplicate === 'skip') {
            // Do not keep file — cleaned up in finally
            const reason = dedup.matches[0].reasons.join('；');
            skippedList.push({ file: originalName, reason });
            sendSse({
              index,
              total: totalFiles,
              filename: originalName,
              status: 'duplicate',
              action: 'skipped',
              ocrFallback,
              dedup: { reason, matches: dedup.matches },
            });
          } else {
            // 'warn': keep temp file temporarily so user can choose merge/create; frontend calls resolve-duplicate(skip) to clean up
            keepFile = true;
            const dupEntry = {
              file: originalName,
              parsed: candidatePayload,
              matches: dedup.matches,
              ocrFallback,
            };
            duplicates.push(dupEntry);
            sendSse({
              index,
              total: totalFiles,
              filename: originalName,
              status: 'duplicate',
              ocrFallback,
              dedup: dupEntry,
            });
          }
        } else {
          keepFile = true;
          const created = insertNewCandidate(
            candidatePayload,
            `通过简历「${originalName}」${canUseAI ? (ocrFallback ? '扫描 PDF 视觉 OCR 解析入库' : 'AI 多模态解析入库') : '本地建档入库'}`
          );
          createdList.push(created);
          sendSse({
            index,
            total: totalFiles,
            filename: originalName,
            status: 'parsed',
            action: 'created',
            ocrFallback,
            candidate: created,
          });
        }
      } catch (e: any) {
        const errMsg = e?.message || '解析失败';
        errors.push({ file: originalName, error: errMsg });
        sendSse({
          index,
          total: totalFiles,
          filename: originalName,
          status: 'error',
          ocrFallback,
          error: errMsg,
        });
      } finally {
        if (!keepFile) {
          safeUnlink(file.path);
        }
      }
    });

    const finalPayload = {
      created: createdList,
      merged: mergedList,
      skipped: skippedList,
      duplicates,
      errors,
      usedAI: hasModel,
      ocrFallbackFiles,
    };

    if (isStream) {
      sendSse({ type: 'done', ...finalPayload });
      return res.end();
    }

    res.status(201).json(finalPayload);
  } catch (err: any) {
    if (isStream && res.headersSent) {
      sendSse({ type: 'error', error: err.message || '简历解析失败' });
      return res.end();
    }
    res.status(500).json({ error: err.message || '简历解析失败' });
  }
});

// WeChat single or multi-image screenshot / pasted chat log -> AI parse & persist screenshots & update candidate + recommendation stage
candidatesRouter.post('/:id/wechat-update', wechatUpload, async (req, res) => {
  const savedScreenshotRelPaths: string[] = [];
  let persistedInDb = false;
  try {
    const id = parseIdOr400(res, req.params.id);
    if (id === null) return;
    const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });

    const text = toText(req.body?.text).trim();
    const channel = toText(req.body?.channel) || '微信';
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
      runInTransaction(() => {
        const suggested = typeof parsed.suggested_status === 'string' ? parsed.suggested_status.trim() : '';
        const nextStatus = CANDIDATE_STATUS_SET.has(suggested) ? suggested : candidate.status;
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
      });
      persistedInDb = true;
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
    const id = parseIdOr400(res, req.params.id);
    if (id === null) return;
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
    if (suggested_status && !CANDIDATE_STATUS_SET.has(nextStatus)) {
      return res.status(400).json({ error: `无效的候选人状态：${nextStatus}` });
    }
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
    const id = parseIdOr400(res, req.params.id);
    if (id === null) {
      if (req.file) safeUnlink(req.file.path);
      return;
    }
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
    const id = parseIdOr400(res, req.params.id);
    if (id === null) return;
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
    const id = parseIdOr400(res, req.params.id);
    if (id === null) return;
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
    if (new_status && !CANDIDATE_STATUS_SET.has(targetStatus)) {
      return res.status(400).json({ error: `无效的候选人状态：${targetStatus}` });
    }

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
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const candidate = db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id) as any;
  if (!candidate) return res.status(404).json({ error: '候选人不存在' });

  const { channel = '微信', content, new_status, imageDataUrl, imageDataUrls } = req.body || {};
  if (new_status !== undefined && String(new_status).trim() !== '') {
    const statusCheck = validateEnumValue(new_status, CANDIDATE_STATUS_SET, '候选人状态');
    if (!statusCheck.valid) return res.status(400).json({ error: statusCheck.error });
  }
  const trimmedContent = toText(content).trim();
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
  const channelText = toText(channel) || '微信';
  try {
    const created = runInTransaction(() => {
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
          channelText,
          savedScreenshots.length > 0 ? '截图记录' : '跟进记录',
          trimmedContent || `已上传 ${savedScreenshots.length} 张沟通截图`,
          candidate.status,
          targetStatus,
          screenshotPath,
          JSON.stringify(savedScreenshots)
        );

      return hydrateActivityRow(
        db.prepare('SELECT * FROM candidate_activities WHERE id = ?').get(info.lastInsertRowid)
      );
    });
    res.status(201).json(created);
  } catch (err: any) {
    for (const s of savedScreenshots) safeUnlinkUploadRelative(s);
    res.status(500).json({ error: err.message || '保存跟进记录失败' });
  }
});

function resolveOptionalDemandId(
  rawDemandId: unknown
): { ok: true; demandId: number | undefined } | { ok: false; status: number; error: string } {
  if (rawDemandId === undefined || rawDemandId === null || rawDemandId === '') {
    return { ok: true, demandId: undefined };
  }
  const demandId = parsePositiveIntId(rawDemandId);
  if (!demandId) return { ok: false, status: 400, error: '目标客户需求不合法' };
  const demand = db.prepare('SELECT id FROM demands WHERE id = ? AND deleted_at IS NULL').get(demandId);
  if (!demand) return { ok: false, status: 404, error: '目标客户需求不存在' };
  return { ok: true, demandId };
}

function resolveReportTargets(
  req: Request,
  res: Response
): { candidateId: number; demandId: number } | null {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return null;
  const candidate = db.prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!candidate) {
    res.status(404).json({ error: '候选人不存在' });
    return null;
  }
  const demandId = parsePositiveIntId(req.body?.demandId);
  if (!demandId) {
    res.status(400).json({ error: '请选择有效的目标客户需求' });
    return null;
  }
  const demand = db.prepare('SELECT id FROM demands WHERE id = ? AND deleted_at IS NULL').get(demandId);
  if (!demand) {
    res.status(404).json({ error: '目标客户需求不存在' });
    return null;
  }
  return { candidateId: id, demandId };
}

candidatesRouter.post('/:id/outreach', async (req, res) => {
  try {
    const id = parseIdOr400(res, req.params.id);
    if (id === null) return;
    const candidate = db.prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id);
    if (!candidate) return res.status(404).json({ error: '候选人不存在' });
    const target = resolveOptionalDemandId(req.body?.demandId);
    if (!target.ok) return res.status(target.status).json({ error: target.error });
    const result = await generateOutreachMessage(id, target.demandId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '生成触达话术失败' });
  }
});

candidatesRouter.post('/:id/outreach/stream', async (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const candidate = db.prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL').get(id);
  if (!candidate) return res.status(404).json({ error: '候选人不存在' });
  const target = resolveOptionalDemandId(req.body?.demandId);
  if (!target.ok) return res.status(target.status).json({ error: target.error });
  const demandId = target.demandId;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const ac = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) ac.abort();
  };
  res.on('close', onClose);

  const sendEvent = createSseSender(res);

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
      sendEvent({ type: 'error', error: err.message || '生成触达话术失败' });
    }
  } finally {
    res.removeListener('close', onClose);
    if (!res.writableEnded) res.end();
  }
});

candidatesRouter.post('/:id/report', async (req, res) => {
  try {
    const target = resolveReportTargets(req, res);
    if (!target) return;
    const result = await generateRecommendationReport(target.candidateId, target.demandId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '生成推荐报告失败' });
  }
});

candidatesRouter.post('/:id/report/stream', async (req, res) => {
  const target = resolveReportTargets(req, res);
  if (!target) return;

  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  const ac = new AbortController();
  const onClose = () => {
    if (!res.writableEnded) ac.abort();
  };
  res.on('close', onClose);

  const sendEvent = createSseSender(res);

  try {
    await streamRecommendationReport(target.candidateId, target.demandId, {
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
    res.removeListener('close', onClose);
    if (!res.writableEnded) res.end();
  }
});
