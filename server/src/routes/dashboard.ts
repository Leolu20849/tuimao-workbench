import { Router } from 'express';
import { db, getSetting } from '../db/database.js';
import { appendAuditLog } from '../services/auditLog.js';
import { classifyTaskBucket, scanAndGenerateTasks } from '../services/taskEngine.js';
import { DASHBOARD_PERIOD_SET, toText } from '../utils/validate.js';

export const dashboardRouter = Router();

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export type CheckinChannel = 'boss' | 'liepin' | 'linkedin' | 'maimai' | 'wechat' | 'other';

export function incrementDailyCheckin(
  channel: CheckinChannel,
  delta = 1,
  dateStr = getTodayDateString(),
  auditMeta?: { source?: string; candidateId?: number; url?: string }
): {
  checkin_date: string;
  boss_count: number;
  liepin_count: number;
  linkedin_count: number;
  maimai_count: number;
  wechat_count: number;
  target_count: number;
  total: number;
  note: string;
} {
  const targetCount = Number(getSetting('daily_outreach_target', '50')) || 50;
  const existing = db.prepare('SELECT * FROM daily_checkins WHERE checkin_date = ?').get(dateStr) as any;

  let boss = existing?.boss_count || 0;
  let liepin = existing?.liepin_count || 0;
  let linkedin = existing?.linkedin_count || 0;
  let maimai = existing?.maimai_count || 0;
  let wechat = existing?.wechat_count || 0;
  const note = existing?.note || '';

  if (channel === 'boss') boss = Math.max(0, boss + delta);
  else if (channel === 'liepin') liepin = Math.max(0, liepin + delta);
  else if (channel === 'linkedin') linkedin = Math.max(0, linkedin + delta);
  else if (channel === 'maimai') maimai = Math.max(0, maimai + delta);
  else wechat = Math.max(0, wechat + delta); // wechat or other

  db.prepare(`
    INSERT INTO daily_checkins (
      checkin_date, boss_count, liepin_count, linkedin_count, maimai_count, wechat_count,
      target_count, note, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(checkin_date) DO UPDATE SET
      boss_count = excluded.boss_count,
      liepin_count = excluded.liepin_count,
      linkedin_count = excluded.linkedin_count,
      maimai_count = excluded.maimai_count,
      wechat_count = excluded.wechat_count,
      target_count = excluded.target_count,
      updated_at = datetime('now', 'localtime')
  `).run(dateStr, boss, liepin, linkedin, maimai, wechat, targetCount, note);

  const total = boss + liepin + linkedin + maimai + wechat;
  appendAuditLog('CHECKIN', {
    source: auditMeta?.source || 'extension_auto',
    date: dateStr,
    channel,
    delta: delta >= 0 ? `+${delta}` : String(delta),
    boss,
    liepin,
    linkedin,
    maimai,
    wechat,
    total,
    candidate_id: auditMeta?.candidateId,
    url: auditMeta?.url,
  });

  return {
    checkin_date: dateStr,
    boss_count: boss,
    liepin_count: liepin,
    linkedin_count: linkedin,
    maimai_count: maimai,
    wechat_count: wechat,
    target_count: targetCount,
    total,
    note,
  };
}

function getPeriodDays(period: string): number | null {
  if (period === '7d') return 7;
  if (period === '30d') return 30;
  if (period === '90d') return 90;
  return null;
}

dashboardRouter.get('/', (req, res) => {
  const periodRaw = String(req.query.period || 'all').trim();
  if (!DASHBOARD_PERIOD_SET.has(periodRaw)) {
    return res.status(400).json({ error: '无效的 period 参数，仅支持 all / 7d / 30d / 90d' });
  }
  const period = periodRaw as 'all' | '7d' | '30d' | '90d';
  const periodDays = getPeriodDays(period);

  // Lightweight auto-rule refresh for stale demands / client feedback nudges
  try {
    scanAndGenerateTasks({ notify: false });
  } catch {
    // non-fatal
  }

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
      maimai_count: 0,
      wechat_count: 0,
      target_count: targetCount,
      note: '',
    };
  }

  // Gap demands: single aggregated LEFT JOIN (rec_count excludes '待推荐'; interview_count includes 面试中/谈薪中/Offer/已入职)
  const gapDemands = db
    .prepare(`
      SELECT
        d.*,
        COALESCE(rec_agg.rec_count, 0) as rec_count,
        COALESCE(rec_agg.interview_count, 0) as interview_count,
        COALESCE(rec_agg.onboard_count, 0) as onboard_count
      FROM demands d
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
      WHERE d.deleted_at IS NULL AND d.priority = '重点关注'
      ORDER BY rec_count ASC, d.updated_at ASC
      LIMIT 12
    `)
    .all();

  const totalDemandsRow = db
    .prepare(`SELECT COUNT(*) as c FROM demands WHERE deleted_at IS NULL AND priority != '已停止'`)
    .get() as { c: number };

  let outreachTotal = 0;
  let candidatesTotal = 0;
  let funnelRecommended = 0;
  let funnelInterviewing = 0;
  let funnelSalaryTalk = 0;
  let funnelOnboarded = 0;

  if (periodDays === null) {
    // All-time funnel
    const totalOutreachRow = db
      .prepare(
        'SELECT COALESCE(SUM(boss_count + liepin_count + linkedin_count + COALESCE(maimai_count, 0) + COALESCE(wechat_count, 0)), 0) as total FROM daily_checkins'
      )
      .get() as { total: number };
    const totalCandidatesRow = db
      .prepare('SELECT COUNT(*) as c FROM candidates WHERE deleted_at IS NULL')
      .get() as { c: number };

    // Exclude '待推荐' from rec_count; count recommendations that reached each stage (current stage OR audit log)
    const recStats = db
      .prepare(`
        SELECT
          SUM(CASE WHEN r.stage != '待推荐' THEN 1 ELSE 0 END) as total_rec,
          SUM(CASE WHEN r.stage IN ('面试中','谈薪中','Offer','已入职')
            OR EXISTS (
              SELECT 1 FROM recommendation_stage_logs l
              WHERE l.recommendation_id = r.id AND l.to_stage IN ('面试中','谈薪中','Offer','已入职')
            ) THEN 1 ELSE 0 END) as total_interview,
          SUM(CASE WHEN r.stage IN ('谈薪中','Offer','已入职')
            OR EXISTS (
              SELECT 1 FROM recommendation_stage_logs l
              WHERE l.recommendation_id = r.id AND l.to_stage IN ('谈薪中','Offer','已入职')
            ) THEN 1 ELSE 0 END) as total_offer_talk,
          SUM(CASE WHEN r.stage = '已入职' THEN 1 ELSE 0 END) as total_onboard
        FROM recommendations r
        JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
        JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL
      `)
      .get() as any;

    // Include candidates manually marked in advancing stages even without a linked recommendation
    const candStageStats = db
      .prepare(`
        SELECT
          SUM(CASE WHEN status IN ('已推荐','面试中','谈薪中','Offer','已入职') THEN 1 ELSE 0 END) as s_rec,
          SUM(CASE WHEN status IN ('面试中','谈薪中','Offer','已入职') THEN 1 ELSE 0 END) as s_interview,
          SUM(CASE WHEN status IN ('谈薪中','Offer','已入职') THEN 1 ELSE 0 END) as s_talk,
          SUM(CASE WHEN status = '已入职' THEN 1 ELSE 0 END) as s_onboard
        FROM candidates
        WHERE deleted_at IS NULL
      `)
      .get() as any;

    outreachTotal = totalOutreachRow.total || 0;
    candidatesTotal = totalCandidatesRow.c || 0;
    funnelRecommended = Math.max(recStats?.total_rec || 0, candStageStats?.s_rec || 0);
    funnelInterviewing = Math.max(recStats?.total_interview || 0, candStageStats?.s_interview || 0);
    funnelSalaryTalk = Math.max(recStats?.total_offer_talk || 0, candStageStats?.s_talk || 0);
    funnelOnboarded = Math.max(recStats?.total_onboard || 0, candStageStats?.s_onboard || 0);
  } else {
    // Windowed period funnel based on real stage logs & timestamps
    const modifier = `-${periodDays} days`;
    const dateModifier = `-${Math.max(0, periodDays - 1)} days`;

    const periodOutreachRow = db
      .prepare(`
        SELECT COALESCE(SUM(boss_count + liepin_count + linkedin_count + COALESCE(maimai_count, 0) + COALESCE(wechat_count, 0)), 0) as total
        FROM daily_checkins
        WHERE checkin_date >= date('now', 'localtime', ?)
      `)
      .get(dateModifier) as { total: number };

    const periodCandidatesRow = db
      .prepare(`
        SELECT COUNT(*) as c FROM candidates
        WHERE deleted_at IS NULL AND created_at >= datetime('now', 'localtime', ?)
      `)
      .get(modifier) as { c: number };

    const periodRecStats = db
      .prepare(`
        SELECT
          SUM(CASE WHEN
            (r.stage != '待推荐' AND COALESCE(r.stage_changed_at, r.updated_at, r.created_at) >= datetime('now', 'localtime', ?))
            OR EXISTS (
              SELECT 1 FROM recommendation_stage_logs l
              WHERE l.recommendation_id = r.id
                AND l.to_stage != '待推荐'
                AND l.created_at >= datetime('now', 'localtime', ?)
            ) THEN 1 ELSE 0 END) as total_rec,
          SUM(CASE WHEN
            (r.stage IN ('面试中','谈薪中','Offer','已入职') AND COALESCE(r.stage_changed_at, r.updated_at, r.created_at) >= datetime('now', 'localtime', ?))
            OR EXISTS (
              SELECT 1 FROM recommendation_stage_logs l
              WHERE l.recommendation_id = r.id
                AND l.to_stage IN ('面试中','谈薪中','Offer','已入职')
                AND l.created_at >= datetime('now', 'localtime', ?)
            ) THEN 1 ELSE 0 END) as total_interview,
          SUM(CASE WHEN
            (r.stage IN ('谈薪中','Offer','已入职') AND COALESCE(r.stage_changed_at, r.updated_at, r.created_at) >= datetime('now', 'localtime', ?))
            OR EXISTS (
              SELECT 1 FROM recommendation_stage_logs l
              WHERE l.recommendation_id = r.id
                AND l.to_stage IN ('谈薪中','Offer','已入职')
                AND l.created_at >= datetime('now', 'localtime', ?)
            ) THEN 1 ELSE 0 END) as total_offer_talk,
          SUM(CASE WHEN
            (r.stage = '已入职' AND COALESCE(r.stage_changed_at, r.updated_at, r.created_at) >= datetime('now', 'localtime', ?))
            OR EXISTS (
              SELECT 1 FROM recommendation_stage_logs l
              WHERE l.recommendation_id = r.id
                AND l.to_stage = '已入职'
                AND l.created_at >= datetime('now', 'localtime', ?)
            ) THEN 1 ELSE 0 END) as total_onboard
        FROM recommendations r
        JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
        JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL
      `)
      .get(modifier, modifier, modifier, modifier, modifier, modifier, modifier, modifier) as any;

    outreachTotal = periodOutreachRow.total || 0;
    candidatesTotal = periodCandidatesRow.c || 0;
    funnelRecommended = periodRecStats?.total_rec || 0;
    funnelInterviewing = periodRecStats?.total_interview || 0;
    funnelSalaryTalk = periodRecStats?.total_offer_talk || 0;
    funnelOnboarded = periodRecStats?.total_onboard || 0;
  }

  // Recent outreach history (14 days default, or up to periodDays capped at 90)
  const historyLimit = periodDays ? Math.min(90, Math.max(7, periodDays)) : 14;
  const checkinHistory = db
    .prepare(`
      SELECT checkin_date, boss_count, liepin_count, linkedin_count,
             COALESCE(maimai_count, 0) as maimai_count,
             COALESCE(wechat_count, 0) as wechat_count,
             target_count,
             (boss_count + liepin_count + linkedin_count + COALESCE(maimai_count, 0) + COALESCE(wechat_count, 0)) as total
      FROM daily_checkins
      ORDER BY checkin_date DESC
      LIMIT ?
    `)
    .all(historyLimit)
    .reverse();

  // Recent activities
  const recentActivities = db
    .prepare(`
      SELECT a.*, c.name as candidate_name
      FROM candidate_activities a
      JOIN candidates c ON c.id = a.candidate_id
      WHERE c.deleted_at IS NULL
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT 10
    `)
    .all();

  // Check if any provider has an API key configured
  const configuredProviders = db
    .prepare(`SELECT COUNT(*) as c FROM model_providers WHERE enabled = 1 AND TRIM(api_key) != ''`)
    .get() as { c: number };

  // Unread background pre-match alerts count
  const unreadAlertsRow = db
    .prepare(`
      SELECT COUNT(*) as c
      FROM match_alerts a
      JOIN candidates c ON c.id = a.candidate_id AND c.deleted_at IS NULL
      JOIN demands d ON d.id = a.demand_id AND d.deleted_at IS NULL AND d.priority != '已停止'
      WHERE a.is_read = 0
    `)
    .get() as { c: number };

  // Active tasks summary counts
  const activeTaskRows = db
    .prepare(`SELECT due_at FROM follow_up_tasks WHERE status IN ('pending', 'snoozed')`)
    .all() as Array<{ due_at: string }>;
  const now = new Date();
  const tasksSummary = { overdue: 0, today: 0, upcoming: 0, total: activeTaskRows.length };
  for (const t of activeTaskRows) {
    const b = classifyTaskBucket(t.due_at, now);
    tasksSummary[b]++;
  }

  const maimaiCount = checkin.maimai_count || 0;
  const wechatCount = checkin.wechat_count || 0;

  res.json({
    period,
    today: {
      ...checkin,
      maimai_count: maimaiCount,
      wechat_count: wechatCount,
      target_count: targetCount,
      total:
        (checkin.boss_count || 0) +
        (checkin.liepin_count || 0) +
        (checkin.linkedin_count || 0) +
        maimaiCount +
        wechatCount,
    },
    funnel: {
      outreach_total: outreachTotal,
      candidates_total: candidatesTotal,
      active_demands: totalDemandsRow.c || 0,
      recommended: funnelRecommended,
      interviewing: funnelInterviewing,
      salary_talk: funnelSalaryTalk,
      onboarded: funnelOnboarded,
    },
    gapDemands,
    checkinHistory,
    recentActivities,
    hasConfiguredModel: configuredProviders.c > 0,
    unreadAlertsCount: unreadAlertsRow?.c || 0,
    tasksSummary,
  });
});

dashboardRouter.post('/checkin', (req, res) => {
  const b = req.body || {};
  let today = getTodayDateString();
  if (b.date !== undefined && b.date !== null && b.date !== '') {
    if (typeof b.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(b.date)) {
      return res.status(400).json({ error: '无效的寻访日期格式，应为 YYYY-MM-DD' });
    }
    const parsed = new Date(`${b.date}T00:00:00Z`);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== b.date) {
      return res.status(400).json({ error: '无效的寻访日期格式，应为 YYYY-MM-DD' });
    }
    today = b.date;
  }
  const targetCount = Number(getSetting('daily_outreach_target', '50')) || 50;

  const existing = db
    .prepare('SELECT * FROM daily_checkins WHERE checkin_date = ?')
    .get(today) as any;

  let boss = existing?.boss_count || 0;
  let liepin = existing?.liepin_count || 0;
  let linkedin = existing?.linkedin_count || 0;
  let maimai = existing?.maimai_count || 0;
  let wechat = existing?.wechat_count || 0;
  const note = b.note !== undefined ? toText(b.note) : existing?.note || '';
  const toInt = (value: unknown): number | null => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return null;
    return Math.trunc(value);
  };

  const delta = toInt(b.delta);
  if (b.channel && delta !== null) {
    if (b.channel === 'boss') boss = Math.max(0, boss + delta);
    if (b.channel === 'liepin') liepin = Math.max(0, liepin + delta);
    if (b.channel === 'linkedin') linkedin = Math.max(0, linkedin + delta);
    if (b.channel === 'maimai') maimai = Math.max(0, maimai + delta);
    if (b.channel === 'wechat' || b.channel === 'other') wechat = Math.max(0, wechat + delta);
  } else {
    const bossCount = toInt(b.boss_count);
    const liepinCount = toInt(b.liepin_count);
    const linkedinCount = toInt(b.linkedin_count);
    const maimaiCount = toInt(b.maimai_count);
    const wechatCount = toInt(b.wechat_count);
    if (bossCount !== null) boss = Math.max(0, bossCount);
    if (liepinCount !== null) liepin = Math.max(0, liepinCount);
    if (linkedinCount !== null) linkedin = Math.max(0, linkedinCount);
    if (maimaiCount !== null) maimai = Math.max(0, maimaiCount);
    if (wechatCount !== null) wechat = Math.max(0, wechatCount);
  }

  db.prepare(`
    INSERT INTO daily_checkins (
      checkin_date, boss_count, liepin_count, linkedin_count, maimai_count, wechat_count,
      target_count, note, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(checkin_date) DO UPDATE SET
      boss_count = excluded.boss_count,
      liepin_count = excluded.liepin_count,
      linkedin_count = excluded.linkedin_count,
      maimai_count = excluded.maimai_count,
      wechat_count = excluded.wechat_count,
      target_count = excluded.target_count,
      note = excluded.note,
      updated_at = datetime('now', 'localtime')
  `).run(today, boss, liepin, linkedin, maimai, wechat, targetCount, note);

  const total = boss + liepin + linkedin + maimai + wechat;
  appendAuditLog('CHECKIN', {
    source: 'dashboard_manual',
    date: today,
    channel: b.channel ? String(b.channel) : 'direct_set',
    delta: delta !== null ? (delta >= 0 ? `+${delta}` : String(delta)) : undefined,
    boss,
    liepin,
    linkedin,
    maimai,
    wechat,
    total,
  });

  res.json({
    checkin_date: today,
    boss_count: boss,
    liepin_count: liepin,
    linkedin_count: linkedin,
    maimai_count: maimai,
    wechat_count: wechat,
    target_count: targetCount,
    total,
    note,
  });
});
