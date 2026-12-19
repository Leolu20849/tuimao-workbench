import { Router } from 'express';
import { db, getSetting } from '../db/database.js';

export const dashboardRouter = Router();

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

dashboardRouter.get('/', (_req, res) => {
  const today = getTodayDateString();
  const targetCount = Number(getSetting('daily_outreach_target', '50')) || 50;

  let checkin = db
    .prepare('SELECT * FROM daily_checkins WHERE checkin_date = ?')
    .get(today) as any;

  if (!checkin) {
    checkin = {
      checkin_date: today,
      boss_count: 0,
      liepin_count: 0,
      linkedin_count: 0,
      target_count: targetCount,
      note: '',
    };
  }

  // Gap demands: high-priority active demands with zero recommendations or stale
  const gapDemands = db
    .prepare(`
      SELECT
        d.*,
        (SELECT COUNT(*) FROM recommendations r JOIN candidates c ON c.id = r.candidate_id WHERE r.demand_id = d.id AND c.deleted_at IS NULL) as rec_count,
        (SELECT COUNT(*) FROM recommendations r JOIN candidates c ON c.id = r.candidate_id WHERE r.demand_id = d.id AND c.deleted_at IS NULL AND r.stage = '面试中') as interview_count,
        (SELECT COUNT(*) FROM recommendations r JOIN candidates c ON c.id = r.candidate_id WHERE r.demand_id = d.id AND c.deleted_at IS NULL AND r.stage = '已入职') as onboard_count
      FROM demands d
      WHERE d.deleted_at IS NULL AND d.priority = '重点关注'
      ORDER BY rec_count ASC, d.updated_at ASC
      LIMIT 12
    `)
    .all();

  // Funnel stats
  const totalOutreachRow = db
    .prepare('SELECT COALESCE(SUM(boss_count + liepin_count + linkedin_count), 0) as total FROM daily_checkins')
    .get() as { total: number };
  const totalCandidatesRow = db
    .prepare('SELECT COUNT(*) as c FROM candidates WHERE deleted_at IS NULL')
    .get() as { c: number };
  const totalDemandsRow = db
    .prepare(`SELECT COUNT(*) as c FROM demands WHERE deleted_at IS NULL AND priority != '已停止'`)
    .get() as { c: number };
  const recStats = db
    .prepare(`
      SELECT
        COUNT(*) as total_rec,
        SUM(CASE WHEN r.stage IN ('面试中','谈薪中','Offer','已入职') THEN 1 ELSE 0 END) as total_interview,
        SUM(CASE WHEN r.stage IN ('谈薪中','Offer','已入职') THEN 1 ELSE 0 END) as total_offer_talk,
        SUM(CASE WHEN r.stage = '已入职' THEN 1 ELSE 0 END) as total_onboard
      FROM recommendations r
      JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
      JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL
    `)
    .get() as any;

  // Also count candidates directly marked in those stages if not yet linked via recommendation
  const candStageStats = db
    .prepare(`
      SELECT
        SUM(CASE WHEN status = '已推荐' THEN 1 ELSE 0 END) as s_rec,
        SUM(CASE WHEN status = '面试中' THEN 1 ELSE 0 END) as s_interview,
        SUM(CASE WHEN status IN ('谈薪中','Offer') THEN 1 ELSE 0 END) as s_talk,
        SUM(CASE WHEN status = '已入职' THEN 1 ELSE 0 END) as s_onboard
      FROM candidates
      WHERE deleted_at IS NULL
    `)
    .get() as any;

  // Recent 14 days outreach history
  const checkinHistory = db
    .prepare(`
      SELECT checkin_date, boss_count, liepin_count, linkedin_count, target_count,
             (boss_count + liepin_count + linkedin_count) as total
      FROM daily_checkins
      ORDER BY checkin_date DESC
      LIMIT 14
    `)
    .all()
    .reverse();

  // Recent activities
  const recentActivities = db
    .prepare(`
      SELECT a.*, c.name as candidate_name
      FROM candidate_activities a
      JOIN candidates c ON c.id = a.candidate_id
      WHERE c.deleted_at IS NULL
      ORDER BY a.created_at DESC
      LIMIT 10
    `)
    .all();

  // Check if any provider has an API key configured
  const configuredProviders = db
    .prepare(`SELECT COUNT(*) as c FROM model_providers WHERE enabled = 1 AND api_key != ''`)
    .get() as { c: number };

  res.json({
    today: {
      ...checkin,
      target_count: targetCount,
      total: (checkin.boss_count || 0) + (checkin.liepin_count || 0) + (checkin.linkedin_count || 0),
    },
    funnel: {
      outreach_total: totalOutreachRow.total || 0,
      candidates_total: totalCandidatesRow.c || 0,
      active_demands: totalDemandsRow.c || 0,
      recommended: Math.max(recStats?.total_rec || 0, candStageStats?.s_rec || 0),
      interviewing: Math.max(recStats?.total_interview || 0, candStageStats?.s_interview || 0),
      salary_talk: Math.max(recStats?.total_offer_talk || 0, candStageStats?.s_talk || 0),
      onboarded: Math.max(recStats?.total_onboard || 0, candStageStats?.s_onboard || 0),
    },
    gapDemands,
    checkinHistory,
    recentActivities,
    hasConfiguredModel: configuredProviders.c > 0,
  });
});

dashboardRouter.post('/checkin', (req, res) => {
  const today = req.body.date || getTodayDateString();
  const targetCount = Number(getSetting('daily_outreach_target', '50')) || 50;

  const existing = db
    .prepare('SELECT * FROM daily_checkins WHERE checkin_date = ?')
    .get(today) as any;

  let boss = existing?.boss_count || 0;
  let liepin = existing?.liepin_count || 0;
  let linkedin = existing?.linkedin_count || 0;
  let note = req.body.note !== undefined ? String(req.body.note) : existing?.note || '';

  if (req.body.channel && typeof req.body.delta === 'number') {
    if (req.body.channel === 'boss') boss = Math.max(0, boss + req.body.delta);
    if (req.body.channel === 'liepin') liepin = Math.max(0, liepin + req.body.delta);
    if (req.body.channel === 'linkedin') linkedin = Math.max(0, linkedin + req.body.delta);
  } else {
    if (typeof req.body.boss_count === 'number') boss = Math.max(0, req.body.boss_count);
    if (typeof req.body.liepin_count === 'number') liepin = Math.max(0, req.body.liepin_count);
    if (typeof req.body.linkedin_count === 'number') linkedin = Math.max(0, req.body.linkedin_count);
  }

  db.prepare(`
    INSERT INTO daily_checkins (checkin_date, boss_count, liepin_count, linkedin_count, target_count, note, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(checkin_date) DO UPDATE SET
      boss_count = excluded.boss_count,
      liepin_count = excluded.liepin_count,
      linkedin_count = excluded.linkedin_count,
      target_count = excluded.target_count,
      note = excluded.note,
      updated_at = datetime('now', 'localtime')
  `).run(today, boss, liepin, linkedin, targetCount, note);

  res.json({
    checkin_date: today,
    boss_count: boss,
    liepin_count: liepin,
    linkedin_count: linkedin,
    target_count: targetCount,
    total: boss + liepin + linkedin,
    note,
  });
});
