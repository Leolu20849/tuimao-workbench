import { Router, Request, Response } from 'express';
import { db, runInTransaction, syncCandidateIndex } from '../db/database.js';
import { matchCandidatesForDemand, matchDemandsForCandidate } from '../services/matcher.js';
import { isAbortError } from '../services/llm.js';
import { checkRecommendationConflict } from '../services/dedup.js';
import {
  DEMAND_PRIORITY_SET,
  parseIdOr400,
  parsePositiveIntId,
  RECOMMENDATION_STAGE_SET,
  toNullableNumber,
  toText,
  VALID_RECOMMENDATION_STAGES,
  validateEnumValue,
} from '../utils/validate.js';

export const matchingRouter = Router();

const ADVANCING_STAGE_RANK: Record<string, number> = {
  已推荐: 1,
  面试中: 2,
  谈薪中: 3,
  Offer: 4,
  已入职: 5,
};

const ADVANCING_STATUS_SET = new Set<string>(Object.keys(ADVANCING_STAGE_RANK));

const RECOMMENDATION_STAGE_RANK: Record<string, number> = {
  待推荐: 0,
  已推荐: 1,
  面试中: 2,
  谈薪中: 3,
  Offer: 4,
  已入职: 5,
};

function recommendationStageRank(stage: string): number {
  return RECOMMENDATION_STAGE_RANK[stage] ?? -1;
}

/**
 * Bidirectional candidate status synchronization:
 * - If the candidate has any active advancing recommendation (non-rejected, non-待推荐, non-deleted demand),
 *   sync candidates.status to the highest active stage (已入职 > Offer > 谈薪中 > 面试中 > 已推荐).
 * - If no active advancing recommendation remains (all rejected / deleted / only 待推荐) and
 *   candidates.status is still in an advancing stage, automatically roll back to '沟通中'.
 */
export function recomputeCandidateStatusFromRecommendations(candidateId: number): string | null {
  const cand = db
    .prepare('SELECT id, status FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candidateId) as { id: number; status: string } | undefined;
  if (!cand) return null;

  const recs = db
    .prepare(`
      SELECT r.stage
      FROM recommendations r
      JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL
      WHERE r.candidate_id = ?
    `)
    .all(candidateId) as Array<{ stage: string }>;

  let highestStage: string | null = null;
  let highestRank = 0;
  for (const r of recs) {
    const rank = ADVANCING_STAGE_RANK[r.stage] || 0;
    if (rank > highestRank) {
      highestRank = rank;
      highestStage = r.stage;
    }
  }

  let nextStatus = cand.status;
  if (highestStage) {
    nextStatus = highestStage;
  } else if (ADVANCING_STATUS_SET.has(cand.status)) {
    nextStatus = '沟通中';
  }

  if (nextStatus !== cand.status) {
    db.prepare(`UPDATE candidates SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
      nextStatus,
      candidateId
    );
    syncCandidateIndex(candidateId);
  }

  return nextStatus;
}

export function recordRecommendationStageLog(
  recommendationId: number,
  fromStage: string,
  toStage: string,
  note = ''
): void {
  db.prepare(`
    INSERT INTO recommendation_stage_logs (recommendation_id, from_stage, to_stage, note)
    VALUES (?, ?, ?, ?)
  `).run(recommendationId, fromStage || '', toStage, note || '');
}

function computeDaysInStage(stageChangedAt?: string | null, fallbackAt?: string | null): number {
  const ref = stageChangedAt || fallbackAt;
  if (!ref) return 0;
  const row = db
    .prepare(`SELECT MAX(0, CAST((julianday('now', 'localtime') - julianday(?)) AS INTEGER)) as d`)
    .get(ref) as { d: number } | undefined;
  return typeof row?.d === 'number' && Number.isFinite(row.d) ? Math.max(0, row.d) : 0;
}

function hydrateRecommendationRow(row: any) {
  if (!row) return row;
  const stageChangedAt = row.stage_changed_at || row.updated_at || row.created_at || null;
  return {
    ...row,
    interview_at: row.interview_at || '',
    reject_reason: row.reject_reason || '',
    client_feedback: row.client_feedback || '',
    notes: row.notes || '',
    stage_changed_at: stageChangedAt,
    days_in_stage:
      typeof row.days_in_stage === 'number' && Number.isFinite(row.days_in_stage)
        ? Math.max(0, row.days_in_stage)
        : computeDaysInStage(stageChangedAt, row.updated_at),
    has_report: Boolean(row.report_content && String(row.report_content).trim()),
  };
}

// Global Pipeline Kanban API (all active recommendations across non-deleted demands & candidates)
matchingRouter.get('/pipeline', (req, res) => {
  const stageParam = String(req.query.stage || '').trim();
  const priorityParam = String(req.query.priority || '').trim();
  const searchParam = String(req.query.search || req.query.q || '').trim();
  const demandIdParam = req.query.demandId ? parsePositiveIntId(req.query.demandId) : null;
  const candidateIdParam = req.query.candidateId ? parsePositiveIntId(req.query.candidateId) : null;

  if (req.query.demandId && demandIdParam === null) {
    return res.status(400).json({ error: '无效的 demandId' });
  }
  if (req.query.candidateId && candidateIdParam === null) {
    return res.status(400).json({ error: '无效的 candidateId' });
  }

  const baseConditions: string[] = ['c.deleted_at IS NULL', 'd.deleted_at IS NULL'];
  const baseParams: any[] = [];

  if (priorityParam && priorityParam !== 'all') {
    if (!DEMAND_PRIORITY_SET.has(priorityParam)) {
      return res.status(400).json({ error: `无效的需求优先级筛选：${priorityParam}` });
    }
    baseConditions.push('d.priority = ?');
    baseParams.push(priorityParam);
  }
  if (demandIdParam !== null) {
    baseConditions.push('r.demand_id = ?');
    baseParams.push(demandIdParam);
  }
  if (candidateIdParam !== null) {
    baseConditions.push('r.candidate_id = ?');
    baseParams.push(candidateIdParam);
  }
  if (searchParam) {
    const like = `%${searchParam}%`;
    baseConditions.push(`(
      c.name LIKE ? OR c.university LIKE ? OR c.current_company LIKE ? OR c.current_title LIKE ?
      OR d.company_name LIKE ? OR d.group_name LIKE ? OR d.directions LIKE ?
      OR r.client_feedback LIKE ? OR r.reject_reason LIKE ? OR r.notes LIKE ?
    )`);
    baseParams.push(like, like, like, like, like, like, like, like, like, like);
  }

  const baseWhere = `WHERE ${baseConditions.join(' AND ')}`;

  // Compute stageCounts across base filters (before stage filter) for Kanban column badges
  const stageCountRows = db
    .prepare(`
      SELECT r.stage, COUNT(*) as c
      FROM recommendations r
      JOIN candidates c ON c.id = r.candidate_id
      JOIN demands d ON d.id = r.demand_id
      ${baseWhere}
      GROUP BY r.stage
    `)
    .all(...baseParams) as Array<{ stage: string; c: number }>;

  const stageCounts: Record<string, number> = {};
  for (const s of VALID_RECOMMENDATION_STAGES) stageCounts[s] = 0;
  for (const row of stageCountRows) {
    stageCounts[row.stage] = Number(row.c || 0);
  }

  const itemConditions = [...baseConditions];
  const itemParams = [...baseParams];
  if (stageParam && stageParam !== 'all') {
    const stages = stageParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    for (const s of stages) {
      if (!RECOMMENDATION_STAGE_SET.has(s)) {
        return res.status(400).json({ error: `无效的推荐阶段筛选：${s}` });
      }
    }
    if (stages.length === 1) {
      itemConditions.push('r.stage = ?');
      itemParams.push(stages[0]);
    } else if (stages.length > 1) {
      itemConditions.push(`r.stage IN (${stages.map(() => '?').join(',')})`);
      itemParams.push(...stages);
    }
  }

  const rows = db
    .prepare(`
      SELECT
        r.*,
        MAX(0, CAST((julianday('now', 'localtime') - julianday(COALESCE(r.stage_changed_at, r.updated_at, r.created_at))) AS INTEGER)) as days_in_stage,
        c.name as candidate_name,
        c.university as candidate_university,
        c.highest_degree as candidate_degree,
        c.school_tags as candidate_school_tags,
        c.current_company as candidate_company,
        c.current_title as candidate_title,
        c.status as candidate_status,
        d.group_name as demand_group_name,
        d.company_name as demand_company_name,
        d.directions as demand_directions,
        d.priority as demand_priority,
        d.location as demand_location,
        d.is_confidential as demand_is_confidential,
        d.confidential_note as demand_confidential_note,
        d.no_ai_comment as demand_no_ai_comment
      FROM recommendations r
      JOIN candidates c ON c.id = r.candidate_id
      JOIN demands d ON d.id = r.demand_id
      WHERE ${itemConditions.join(' AND ')}
      ORDER BY
        CASE r.stage
          WHEN 'Offer' THEN 1
          WHEN '谈薪中' THEN 2
          WHEN '面试中' THEN 3
          WHEN '已推荐' THEN 4
          WHEN '待推荐' THEN 5
          WHEN '已入职' THEN 6
          WHEN '已淘汰' THEN 7
          ELSE 8
        END,
        COALESCE(r.stage_changed_at, r.updated_at) DESC,
        r.id DESC
    `)
    .all(...itemParams) as any[];

  const items = rows.map((r) => {
    let schoolTags: string[] = [];
    try {
      const parsed = JSON.parse(r.candidate_school_tags || '[]');
      if (Array.isArray(parsed)) schoolTags = parsed.map(String);
    } catch {}
    return {
      ...hydrateRecommendationRow(r),
      candidate_school_tags: schoolTags,
      demand_is_confidential: Boolean(r.demand_is_confidential),
      demand_no_ai_comment: Boolean(r.demand_no_ai_comment),
    };
  });

  // Unlinked in-flight candidates: status in advancing stages but no active (non-rejected) recommendation on any live demand
  const unlinkedRows = db
    .prepare(`
      SELECT
        c.id,
        c.name,
        c.status,
        c.highest_degree,
        c.university,
        c.school_tags,
        c.current_company,
        c.current_title,
        c.updated_at
      FROM candidates c
      WHERE c.deleted_at IS NULL
        AND c.status IN ('已推荐', '面试中', '谈薪中', 'Offer', '已入职')
        AND NOT EXISTS (
          SELECT 1
          FROM recommendations r
          JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL
          WHERE r.candidate_id = c.id
            AND r.stage != '已淘汰'
        )
      ORDER BY c.updated_at DESC, c.id DESC
    `)
    .all() as any[];

  const unlinkedCandidates = unlinkedRows.map((c) => {
    let schoolTags: string[] = [];
    try {
      const parsed = JSON.parse(c.school_tags || '[]');
      if (Array.isArray(parsed)) schoolTags = parsed.map(String);
    } catch {}
    return {
      id: c.id,
      name: c.name || '',
      status: c.status || '',
      highest_degree: c.highest_degree || '',
      university: c.university || '',
      school_tags: schoolTags,
      current_company: c.current_company || '',
      current_title: c.current_title || '',
      updated_at: c.updated_at || '',
    };
  });

  res.json({
    items,
    total: items.length,
    stageCounts,
    unlinkedCandidates,
  });
});

// Background pre-match alerts endpoints
matchingRouter.get('/alerts', (req, res) => {
  const unreadOnly = req.query.unreadOnly === 'true' || req.query.unreadOnly === '1';
  const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 30));

  const rows = db
    .prepare(`
      SELECT
        a.*,
        c.name as candidate_name,
        c.highest_degree as candidate_degree,
        c.university as candidate_university,
        c.school_tags as candidate_school_tags,
        c.current_company as candidate_company,
        c.current_title as candidate_title,
        d.company_name as demand_company_name,
        d.group_name as demand_group_name,
        d.directions as demand_directions,
        d.priority as demand_priority,
        d.location as demand_location,
        d.is_confidential as demand_is_confidential,
        (SELECT r.stage FROM recommendations r WHERE r.candidate_id = a.candidate_id AND r.demand_id = a.demand_id LIMIT 1) as existing_stage
      FROM match_alerts a
      JOIN candidates c ON c.id = a.candidate_id AND c.deleted_at IS NULL
      JOIN demands d ON d.id = a.demand_id AND d.deleted_at IS NULL AND d.priority != '已停止'
      ${unreadOnly ? 'WHERE a.is_read = 0' : ''}
      ORDER BY a.is_read ASC, a.score DESC, a.created_at DESC
      LIMIT ?
    `)
    .all(limit) as any[];

  const unreadRow = db
    .prepare(`
      SELECT COUNT(*) as c
      FROM match_alerts a
      JOIN candidates c ON c.id = a.candidate_id AND c.deleted_at IS NULL
      JOIN demands d ON d.id = a.demand_id AND d.deleted_at IS NULL AND d.priority != '已停止'
      WHERE a.is_read = 0
    `)
    .get() as { c: number };

  const alerts = rows.map((r) => {
    let reasons: string[] = [];
    let schoolTags: string[] = [];
    try {
      const p = JSON.parse(r.reasons || '[]');
      if (Array.isArray(p)) reasons = p.map(String);
    } catch {}
    try {
      const p = JSON.parse(r.candidate_school_tags || '[]');
      if (Array.isArray(p)) schoolTags = p.map(String);
    } catch {}
    return {
      ...r,
      is_read: Boolean(r.is_read),
      reasons,
      candidate_school_tags: schoolTags,
      demand_is_confidential: Boolean(r.demand_is_confidential),
    };
  });

  res.json({
    unreadCount: unreadRow?.c || 0,
    alerts,
  });
});

matchingRouter.post('/alerts/read-all', (_req, res) => {
  const info = db.prepare('UPDATE match_alerts SET is_read = 1 WHERE is_read = 0').run();
  res.json({ ok: true, updated: Number(info.changes || 0) });
});

matchingRouter.post('/alerts/:id/read', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db.prepare('SELECT id FROM match_alerts WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: '预警记录不存在' });
  db.prepare('UPDATE match_alerts SET is_read = 1 WHERE id = ?').run(id);
  res.json({ ok: true });
});

function attachClientAbortController(req: Request, res: Response): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  const triggerAbort = () => {
    if (!controller.signal.aborted) {
      controller.abort(new Error('客户端已主动取消匹配请求'));
    }
  };
  const onReqClose = () => {
    // In Node 18+, req 'close' fires once the request body finishes reading (req.complete === true).
    // Only treat req 'close' as client disconnect when the body was incomplete or the socket closed before response ended.
    if (!req.complete || (!res.writableEnded && Boolean(req.socket?.destroyed))) {
      triggerAbort();
    }
  };
  const onResClose = () => {
    if (!res.writableEnded) {
      triggerAbort();
    }
  };

  req.on('aborted', triggerAbort);
  req.on('close', onReqClose);
  res.on('close', onResClose);

  return {
    controller,
    cleanup: () => {
      req.off('aborted', triggerAbort);
      req.off('close', onReqClose);
      res.off('close', onResClose);
    },
  };
}

matchingRouter.post('/candidate/:candidateId', async (req, res) => {
  const { controller, cleanup } = attachClientAbortController(req, res);
  try {
    const candidateId = parseIdOr400(res, req.params.candidateId);
    if (candidateId === null) return;
    const exists = db.prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL').get(candidateId);
    if (!exists) return res.status(404).json({ error: '未找到该候选人' });
    const includeRecommended =
      req.body?.includeRecommended === true || req.query.includeRecommended === 'true';
    const result = await matchDemandsForCandidate(candidateId, {
      includeRecommended,
      signal: controller.signal,
    });
    if (controller.signal.aborted || res.writableEnded) return;
    res.json(result);
  } catch (err: any) {
    if (controller.signal.aborted || isAbortError(err)) {
      if (!res.headersSent && !res.writableEnded) {
        res.status(499).json({ error: '匹配请求已取消', cancelled: true });
      }
      return;
    }
    if (!res.headersSent && !res.writableEnded) {
      res.status(500).json({ error: err.message || '人岗匹配失败' });
    }
  } finally {
    cleanup();
  }
});

matchingRouter.post('/demand/:demandId', async (req, res) => {
  const { controller, cleanup } = attachClientAbortController(req, res);
  try {
    const demandId = parseIdOr400(res, req.params.demandId);
    if (demandId === null) return;
    const exists = db.prepare('SELECT id FROM demands WHERE id = ? AND deleted_at IS NULL').get(demandId);
    if (!exists) return res.status(404).json({ error: '未找到该客户需求' });
    const includeRecommended =
      req.body?.includeRecommended === true || req.query.includeRecommended === 'true';
    const result = await matchCandidatesForDemand(demandId, {
      includeRecommended,
      signal: controller.signal,
    });
    if (controller.signal.aborted || res.writableEnded) return;
    res.json(result);
  } catch (err: any) {
    if (controller.signal.aborted || isAbortError(err)) {
      if (!res.headersSent && !res.writableEnded) {
        res.status(499).json({ error: '匹配请求已取消', cancelled: true });
      }
      return;
    }
    if (!res.headersSent && !res.writableEnded) {
      res.status(500).json({ error: err.message || '岗位寻访匹配失败' });
    }
  } finally {
    cleanup();
  }
});

matchingRouter.get('/conflict-check', (req, res) => {
  const candidateId = parsePositiveIntId(req.query.candidateId);
  const demandId = parsePositiveIntId(req.query.demandId);
  if (!candidateId || !demandId) {
    return res.status(400).json({ error: '请提供有效的 candidateId 和 demandId' });
  }
  const result = checkRecommendationConflict(candidateId, demandId);
  res.json(result);
});

matchingRouter.post('/recommend', (req, res) => {
  const b = req.body || {};
  const {
    candidate_id,
    demand_id,
    stage = '已推荐',
    match_reason = '',
    risk_notes = '',
    report_content = '',
    notes = '',
    interview_at = '',
    client_feedback = '',
    reject_reason = '',
    force = false,
  } = b;

  const candId = parsePositiveIntId(candidate_id);
  const demId = parsePositiveIntId(demand_id);
  if (!candId || !demId) {
    return res.status(400).json({ error: '缺少有效的候选人或需求 ID' });
  }

  const stageCheck = validateEnumValue(stage, RECOMMENDATION_STAGE_SET, '推荐阶段');
  if (!stageCheck.valid) {
    return res.status(400).json({ error: stageCheck.error });
  }
  const validStage = stageCheck.value;

  const matchScore = toNullableNumber(b.match_score);
  if (b.match_score !== undefined && b.match_score !== null && b.match_score !== '' && matchScore === null) {
    return res.status(400).json({ error: '匹配分数格式不正确' });
  }
  const matchReason = toText(match_reason);
  const riskNotesText = toText(risk_notes);
  const reportContent = toText(report_content);
  const notesText = toText(notes);
  const interviewAt = toText(interview_at);
  const clientFeedback = toText(client_feedback);
  const rejectReason = toText(reject_reason);

  const demand = db
    .prepare('SELECT company_name, group_name FROM demands WHERE id = ? AND deleted_at IS NULL')
    .get(demId) as any;
  if (!demand) {
    return res.status(404).json({ error: '目标需求不存在或已删除' });
  }

  const candidate = db
    .prepare('SELECT status FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candId) as any;
  if (!candidate) {
    return res.status(404).json({ error: '目标候选人不存在或已删除' });
  }

  // Anti-collision check: same demand, same company, or same group within 180 days (or historical rejection)
  const conflictCheck = checkRecommendationConflict(candId, demId);
  if (conflictCheck.hasConflict && !force) {
    return res.status(409).json({
      error: '检测到重复推荐或同集团/同公司近期推荐/淘汰风险，请确认后再继续推荐',
      conflictWarning: true,
      conflicts: conflictCheck.conflicts,
    });
  }

  const { rec, candidateStatus } = runInTransaction(() => {
    const prev = db
      .prepare('SELECT id, stage FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
      .get(candId, demId) as { id: number; stage: string } | undefined;

    // Re-submitting a recommendation must not regress an already-advanced stage.
    // Historical rejections (已淘汰) may be re-engaged explicitly with force.
    const effectiveStage =
      prev &&
      prev.stage !== '已淘汰' &&
      validStage !== '已淘汰' &&
      recommendationStageRank(prev.stage) > recommendationStageRank(validStage)
        ? prev.stage
        : validStage;

    db.prepare(`
      INSERT INTO recommendations (
        candidate_id, demand_id, stage, match_score, match_reason, risk_notes, report_content,
        notes, interview_at, client_feedback, reject_reason, stage_changed_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
      ON CONFLICT(candidate_id, demand_id) DO UPDATE SET
        stage = excluded.stage,
        match_score = COALESCE(excluded.match_score, recommendations.match_score),
        match_reason = CASE WHEN excluded.match_reason != '' THEN excluded.match_reason ELSE recommendations.match_reason END,
        risk_notes = CASE WHEN excluded.risk_notes != '' THEN excluded.risk_notes ELSE recommendations.risk_notes END,
        report_content = CASE WHEN excluded.report_content != '' THEN excluded.report_content ELSE recommendations.report_content END,
        notes = CASE WHEN excluded.notes != '' THEN excluded.notes ELSE recommendations.notes END,
        interview_at = CASE WHEN excluded.interview_at != '' THEN excluded.interview_at ELSE recommendations.interview_at END,
        client_feedback = CASE WHEN excluded.client_feedback != '' THEN excluded.client_feedback ELSE recommendations.client_feedback END,
        reject_reason = CASE WHEN excluded.reject_reason != '' THEN excluded.reject_reason ELSE recommendations.reject_reason END,
        stage_changed_at = CASE WHEN recommendations.stage != excluded.stage THEN datetime('now', 'localtime') ELSE COALESCE(recommendations.stage_changed_at, datetime('now', 'localtime')) END,
        updated_at = datetime('now', 'localtime')
    `).run(
      candId,
      demId,
      effectiveStage,
      matchScore,
      matchReason,
      riskNotesText,
      reportContent,
      notesText,
      interviewAt,
      clientFeedback,
      rejectReason
    );

    const savedRec = db
      .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
      .get(candId, demId) as any;

    if (!prev || prev.stage !== effectiveStage) {
      recordRecommendationStageLog(
        savedRec.id,
        prev?.stage || '',
        effectiveStage,
        conflictCheck.hasConflict ? '已确认风险继续推荐' : ''
      );
    }

    const nextCandidateStatus = recomputeCandidateStatusFromRecommendations(candId);

    db.prepare(`
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
      VALUES (?, '系统', '推荐记录', ?, ?, ?)
    `).run(
      candId,
      `关联推荐至「${demand.group_name ? demand.group_name + '-' : ''}${demand.company_name}」（阶段：${effectiveStage}）${
        conflictCheck.hasConflict ? ' [已确认风险继续推荐]' : ''
      }`,
      candidate.status || '',
      nextCandidateStatus || effectiveStage
    );

    // Mark any matching pre-match alert as read once recommended
    db.prepare('UPDATE match_alerts SET is_read = 1 WHERE candidate_id = ? AND demand_id = ?').run(candId, demId);

    return { rec: savedRec, candidateStatus: nextCandidateStatus };
  });

  res.status(201).json({
    ...hydrateRecommendationRow(rec),
    candidate_status: candidateStatus,
    conflicts: conflictCheck.conflicts,
  });
});

function handleUpdateRecommendation(req: Request, res: Response) {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;

  const existing = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '推荐记录不存在' });

  const b = req.body || {};
  let nextStage = existing.stage as string;
  if (b.stage !== undefined) {
    const check = validateEnumValue(b.stage, RECOMMENDATION_STAGE_SET, '推荐阶段');
    if (!check.valid) return res.status(400).json({ error: check.error });
    nextStage = check.value;
  }

  const nextReport = b.report_content !== undefined ? toText(b.report_content) : existing.report_content;
  const nextNotes = b.notes !== undefined ? toText(b.notes) : existing.notes || '';
  const nextRiskNotes = b.risk_notes !== undefined ? toText(b.risk_notes) : existing.risk_notes || '';
  const nextInterviewAt = b.interview_at !== undefined ? toText(b.interview_at) : existing.interview_at || '';
  const nextClientFeedback =
    b.client_feedback !== undefined ? toText(b.client_feedback) : existing.client_feedback || '';
  const nextRejectReason =
    b.reject_reason !== undefined ? toText(b.reject_reason) : existing.reject_reason || '';
  const stageChanged = nextStage !== existing.stage;

  const { updated, candidateStatus } = runInTransaction(() => {
    db.prepare(`
      UPDATE recommendations SET
        stage = ?,
        report_content = ?,
        notes = ?,
        risk_notes = ?,
        interview_at = ?,
        client_feedback = ?,
        reject_reason = ?,
        stage_changed_at = CASE WHEN ? = 1 THEN datetime('now', 'localtime') ELSE COALESCE(stage_changed_at, datetime('now', 'localtime')) END,
        updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(
      nextStage,
      nextReport,
      nextNotes,
      nextRiskNotes,
      nextInterviewAt,
      nextClientFeedback,
      nextRejectReason,
      stageChanged ? 1 : 0,
      id
    );

    if (stageChanged) {
      const logNote =
        String(b.log_note || '').trim() ||
        (nextStage === '已淘汰' && nextRejectReason ? `淘汰原因：${nextRejectReason}` : '') ||
        (nextClientFeedback ? nextClientFeedback.slice(0, 120) : '');
      recordRecommendationStageLog(id, existing.stage, nextStage, logNote);
    }

    const nextCandidateStatus = recomputeCandidateStatusFromRecommendations(existing.candidate_id);

    const demand = db.prepare('SELECT company_name FROM demands WHERE id = ?').get(existing.demand_id) as any;
    if (stageChanged) {
      const extraDetail =
        nextStage === '已淘汰' && nextRejectReason
          ? `（原因：${nextRejectReason}）`
          : nextInterviewAt && nextStage === '面试中'
            ? `（面试时间：${nextInterviewAt}）`
            : '';
      db.prepare(`
        INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
        VALUES (?, '系统', '状态变更', ?, ?, ?)
      `).run(
        existing.candidate_id,
        `「${demand?.company_name || ''}」推荐进展更新为：${nextStage}${extraDetail}`,
        existing.stage,
        nextStage
      );
    }

    const row = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
    return { updated: row, candidateStatus: nextCandidateStatus };
  });

  res.json({
    ...hydrateRecommendationRow(updated),
    candidate_status: candidateStatus,
  });
}

matchingRouter.patch('/recommendations/:id', handleUpdateRecommendation);
matchingRouter.put('/recommendations/:id', handleUpdateRecommendation);

matchingRouter.delete('/recommendations/:id', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;

  const existing = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '推荐记录不存在' });

  const demand = db.prepare('SELECT company_name, group_name FROM demands WHERE id = ?').get(existing.demand_id) as any;

  const candidateStatus = runInTransaction(() => {
    db.prepare('DELETE FROM recommendations WHERE id = ?').run(id);
    const nextStatus = recomputeCandidateStatusFromRecommendations(existing.candidate_id);

    const candExists = db
      .prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL')
      .get(existing.candidate_id);
    if (candExists) {
      db.prepare(`
        INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
        VALUES (?, '系统', '状态变更', ?, ?, ?)
      `).run(
        existing.candidate_id,
        `撤回/删除「${demand?.group_name ? demand.group_name + '-' : ''}${demand?.company_name || ''}」推荐记录（原阶段：${existing.stage}）`,
        existing.stage,
        nextStatus || ''
      );
    }
    return nextStatus;
  });

  res.json({
    ok: true,
    id,
    candidate_id: existing.candidate_id,
    demand_id: existing.demand_id,
    candidate_status: candidateStatus,
  });
});

// Save recommendation report by recommendation ID
matchingRouter.put('/recommendations/:id/report', (req, res) => {
  const id = parseIdOr400(res, req.params.id);
  if (id === null) return;
  const existing = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '推荐记录不存在' });

  const reportContent = String(req.body?.report_content ?? '');
  db.prepare(
    `UPDATE recommendations SET report_content = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(reportContent, id);

  const demand = db.prepare('SELECT company_name, group_name FROM demands WHERE id = ?').get(existing.demand_id) as any;
  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content)
    VALUES (?, '系统', '推荐报告', ?)
  `).run(
    existing.candidate_id,
    `已保存/更新「${demand?.group_name ? demand.group_name + '-' : ''}${demand?.company_name || ''}」推荐报告（${reportContent.length} 字）`
  );

  const updated = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  res.json(hydrateRecommendationRow(updated));
});

// Upsert recommendation report by (candidate_id, demand_id) — creates a '待推荐' record if not yet recommended
matchingRouter.put('/report', (req, res) => {
  const candId = parsePositiveIntId(req.body?.candidate_id);
  const demId = parsePositiveIntId(req.body?.demand_id);
  const reportContent = String(req.body?.report_content ?? '');
  if (!candId || !demId) {
    return res.status(400).json({ error: '缺少有效的 candidate_id 或 demand_id' });
  }

  const candidate = db
    .prepare('SELECT id FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(candId);
  const demand = db
    .prepare('SELECT id, company_name, group_name FROM demands WHERE id = ? AND deleted_at IS NULL')
    .get(demId) as any;
  if (!candidate || !demand) {
    return res.status(404).json({ error: '候选人或目标需求不存在' });
  }

  const saved = runInTransaction(() => {
    const existing = db
      .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
      .get(candId, demId) as any;

    if (existing) {
      db.prepare(
        `UPDATE recommendations SET report_content = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
      ).run(reportContent, existing.id);
    } else {
      const info = db
        .prepare(`
          INSERT INTO recommendations (candidate_id, demand_id, stage, report_content, stage_changed_at, updated_at)
          VALUES (?, ?, '待推荐', ?, datetime('now', 'localtime'), datetime('now', 'localtime'))
        `)
        .run(candId, demId, reportContent);
      recordRecommendationStageLog(Number(info.lastInsertRowid), '', '待推荐', '生成推荐报告预存档');
    }

    db.prepare(`
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content)
      VALUES (?, '系统', '推荐报告', ?)
    `).run(
      candId,
      `已存档「${demand.group_name ? demand.group_name + '-' : ''}${demand.company_name}」推荐报告（${reportContent.length} 字）`
    );

    return db
      .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
      .get(candId, demId) as any;
  });

  res.json(hydrateRecommendationRow(saved));
});
