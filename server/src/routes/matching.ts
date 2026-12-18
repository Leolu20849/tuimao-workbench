import { Router } from 'express';
import { db } from '../db/database.js';
import { matchCandidatesForDemand, matchDemandsForCandidate } from '../services/matcher.js';

export const matchingRouter = Router();

matchingRouter.post('/candidate/:candidateId', async (req, res) => {
  try {
    const candidateId = Number(req.params.candidateId);
    const result = await matchDemandsForCandidate(candidateId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '人岗匹配失败' });
  }
});

matchingRouter.post('/demand/:demandId', async (req, res) => {
  try {
    const demandId = Number(req.params.demandId);
    const result = await matchCandidatesForDemand(demandId);
    res.json(result);
  } catch (err: any) {
    res.status(500).json({ error: err.message || '岗位寻访匹配失败' });
  }
});

matchingRouter.post('/recommend', (req, res) => {
  const { candidate_id, demand_id, stage = '已推荐', match_score = null, match_reason = '', risk_notes = '' } = req.body;
  if (!candidate_id || !demand_id) {
    return res.status(400).json({ error: '缺少候选人或需求 ID' });
  }

  db.prepare(`
    INSERT INTO recommendations (candidate_id, demand_id, stage, match_score, match_reason, risk_notes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(candidate_id, demand_id) DO UPDATE SET
      stage = excluded.stage,
      match_score = COALESCE(excluded.match_score, recommendations.match_score),
      match_reason = CASE WHEN excluded.match_reason != '' THEN excluded.match_reason ELSE recommendations.match_reason END,
      risk_notes = CASE WHEN excluded.risk_notes != '' THEN excluded.risk_notes ELSE recommendations.risk_notes END,
      updated_at = datetime('now', 'localtime')
  `).run(candidate_id, demand_id, stage, match_score, match_reason, risk_notes);

  const demand = db.prepare('SELECT company_name, group_name FROM demands WHERE id = ?').get(demand_id) as any;
  const candidate = db.prepare('SELECT status FROM candidates WHERE id = ?').get(candidate_id) as any;

  if (candidate && ['新入库', '已触达', '沟通中'].includes(candidate.status) && stage === '已推荐') {
    db.prepare(`UPDATE candidates SET status = '已推荐', updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
      candidate_id
    );
  }

  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
    VALUES (?, '系统', '推荐记录', ?, ?, ?)
  `).run(
    candidate_id,
    `关联推荐至「${demand?.group_name ? demand.group_name + '-' : ''}${demand?.company_name || ''}」（阶段：${stage}）`,
    candidate?.status || '',
    stage
  );

  const rec = db
    .prepare('SELECT * FROM recommendations WHERE candidate_id = ? AND demand_id = ?')
    .get(candidate_id, demand_id);
  res.status(201).json(rec);
});

matchingRouter.patch('/recommendations/:id', (req, res) => {
  const id = Number(req.params.id);
  const { stage } = req.body;
  const existing = db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '推荐记录不存在' });

  db.prepare(`UPDATE recommendations SET stage = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
    stage,
    id
  );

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
  const cand = db.prepare('SELECT status FROM candidates WHERE id = ?').get(existing.candidate_id) as any;
  if (cand && (stagePriority[stage] ?? -1) > (stagePriority[cand.status] ?? -1)) {
    db.prepare(`UPDATE candidates SET status = ?, updated_at = datetime('now', 'localtime') WHERE id = ?`).run(
      stage,
      existing.candidate_id
    );
  }

  const demand = db.prepare('SELECT company_name FROM demands WHERE id = ?').get(existing.demand_id) as any;
  db.prepare(`
    INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
    VALUES (?, '系统', '状态变更', ?, ?, ?)
  `).run(
    existing.candidate_id,
    `「${demand?.company_name || ''}」推荐进展更新为：${stage}`,
    existing.stage,
    stage
  );

  res.json(db.prepare('SELECT * FROM recommendations WHERE id = ?').get(id));
});
