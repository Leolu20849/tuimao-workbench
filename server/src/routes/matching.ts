import { Router } from 'express';
import { db } from '../db/database.js';
import { matchCandidatesForDemand, matchDemandsForCandidate } from '../services/matcher.js';
import { checkRecommendationConflict } from '../services/dedup.js';

export const matchingRouter = Router();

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
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM match_alerts WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: '预警记录不存在' });
  db.prepare('UPDATE match_alerts SET is_read = 1 WHERE id = ?').run(id);
  res.json({ ok: true });
});

matchingRouter.post('/candidate/:candidateId', async (req, res) => {
  try {
    const candidateId = Number(req.params.candidateId);
    const includeRecommended =
      req.body?.includeRecommended === true || req.query.includeRecommended === 'true';
    const result = await matchDemandsForCandidate(candidateId, { includeRecommended });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '人岗匹配失败' });
  }
});

matchingRouter.post('/demand/:demandId', async (req, res) => {
  try {
    const demandId = Number(req.params.demandId);
    const includeRecommended =
      req.body?.includeRecommended === true || req.query.includeRecommended === 'true';
    const result = await matchCandidatesForDemand(demandId, { includeRecommended });
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '岗位寻访匹配失败' });
  }
});

matchingRouter.get('/conflict-check', (req, res) => {
  const candidateId = Number(req.query.candidateId);
  const demandId = Number(req.query.demandId);
  if (!candidateId || !demandId) {
    return res.status(400).json({ error: '请提供有效的 candidateId 和 demandId' });
  }
  const result = checkRecommendationConflict(candidateId, demandId);
  res.json(result);
});

matchingRouter.post('/recommend', (req, res) => {
  const {
    candidate_id,
    demand_id,
    stage = '已推荐',
    match_score = null,
    match_reason = '',
    risk_notes = '',
    report_content = '',
    force = false,
  } = req.body;

  const candId = Number(candidate_id);
  const demId = Number(demand_id);
  if (!candId || !demId) {
    return res.status(400).json({ error: '缺少候选人或需求 ID' });
  }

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
      error: '检测到撞单或同集团/同公司近期推荐/淘汰风险，请确认后再继续推荐',
      conflictWarning: true,
      conflicts: conflictCheck.conflicts,
    });
  }

  db.prepare(`
    INSERT INTO recommendations (candidate_id, demand_id, stage, match_score, match_reason, risk_notes, report_content, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(candidate_id, demand_id) DO UPDATE SET
      stage = excluded.stage,
      match_score = COALESCE(excluded.match_score, recommendations.match_score),
      match_reason = CASE WHEN excluded.match_reason != '' THEN excluded.match_reason ELSE recommendations.match_reason END,
      risk_notes = CASE WHEN excluded.risk_notes != '' THEN excluded.risk_notes ELSE recommendations.risk_notes END,
      report_content = CASE WHEN excluded.report_content != '' THEN excluded.report_content ELSE recommendations.report_content END,
      updated_at = datetime('now', 'localtime')
  `).run(candId, demId, stage, match_score, match_reason, risk_notes, report_content);

  if (['新入库', '已触达', '沟通中'].includes(candidate.status) && stage === '已推荐') {
    db.prepare(`UPDATE candidates SET status = '已推荐', updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
      candId
    );
  }

  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
    VALUES (?, '系统', '推荐记录', ?, ?, ?)
  `).run(
    candId,
    `关联推荐至「${demand.group_name ? demand.group_name + '-' : ''}${demand.company_name}」（阶段：${stage}）${
      conflictCheck.hasConflict ? ' [已确认风险强推]' : ''
    }`,
    candidate.status || '',
    stage
  );

  // Mark any matching pre-match alert as read once recommended
  db.prepare('UPDATE match_alerts SET is_read = 1 WHERE candidate_id = ? AND demand_id = ?').run(candId, demId);

  const rec = db
    .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
    .get(candId, demId) as any;
  res.status(201).json({
    ...rec,
    has_report: Boolean(rec?.report_content && String(rec.report_content).trim()),
    conflicts: conflictCheck.conflicts,
  });
});

matchingRouter.patch('/recommendations/:id', (req, res) => {
  const id = Number(req.params.id);
  const { stage, report_content } = req.body;
  const existing = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '推荐记录不存在' });

  const nextStage = stage !== undefined ? String(stage) : existing.stage;
  const nextReport = report_content !== undefined ? String(report_content) : existing.report_content;

  db.prepare(
    `UPDATE recommendations SET stage = ?, report_content = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(nextStage, nextReport, id);

  // Sync candidate main status if progressing forward
  const stagePriority: Record<string, number> = {
    新入库: 0,
    已触达: 1,
    沟通中: 2,
    已推荐: 3,
    面试中: 4,
    谈薪中: 5,
    Offer: 6,
    已入职: 7,
  };
  const cand = db
    .prepare('SELECT status FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(existing.candidate_id) as any;
  if (stage !== undefined && cand && (stagePriority[nextStage] ?? -1) > (stagePriority[cand.status] ?? -1)) {
    db.prepare(`UPDATE candidates SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
      nextStage,
      existing.candidate_id
    );
  }

  const demand = db.prepare('SELECT company_name FROM demands WHERE id = ?').get(existing.demand_id) as any;
  if (stage !== undefined && nextStage !== existing.stage) {
    db.prepare(`
      INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
      VALUES (?, '系统', '状态变更', ?, ?, ?)
    `).run(
      existing.candidate_id,
      `「${demand?.company_name || ''}」推荐进展更新为：${nextStage}`,
      existing.stage,
      nextStage
    );
  }

  const updated = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  res.json({
    ...updated,
    has_report: Boolean(updated?.report_content && String(updated.report_content).trim()),
  });
});

// Save recommendation report by recommendation ID
matchingRouter.put('/recommendations/:id/report', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '推荐记录不存在' });

  const reportContent = String(req.body.report_content ?? '');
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
  res.json({
    ...updated,
    has_report: Boolean(updated?.report_content && String(updated.report_content).trim()),
  });
});

// Upsert recommendation report by (candidate_id, demand_id) — creates a '待推荐' record if not yet recommended
matchingRouter.put('/report', (req, res) => {
  const candId = Number(req.body.candidate_id);
  const demId = Number(req.body.demand_id);
  const reportContent = String(req.body.report_content ?? '');
  if (!candId || !demId) {
    return res.status(400).json({ error: '缺少 candidate_id 或 demand_id' });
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

  const existing = db
    .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
    .get(candId, demId) as any;

  if (existing) {
    db.prepare(
      `UPDATE recommendations SET report_content = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`
    ).run(reportContent, existing.id);
  } else {
    db.prepare(`
      INSERT INTO recommendations (candidate_id, demand_id, stage, report_content, updated_at)
      VALUES (?, ?, '待推荐', ?, datetime('now', 'localtime'))
    `).run(candId, demId, reportContent);
  }

  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content)
    VALUES (?, '系统', '推荐报告', ?)
  `).run(
    candId,
    `已存档「${demand.group_name ? demand.group_name + '-' : ''}${demand.company_name}」推荐报告（${reportContent.length} 字）`
  );

  const saved = db
    .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
    .get(candId, demId) as any;
  res.json({
    ...saved,
    has_report: Boolean(saved?.report_content && String(saved.report_content).trim()),
  });
});
