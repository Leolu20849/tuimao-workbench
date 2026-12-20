import { db, getSetting } from '../db/database.js';
import { sendMacNotification } from './notifier.js';

export function formatLocalDateTime(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  return `${y}-${m}-${d} ${hh}:${mm}`;
}

export function getLocalDateString(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Normalizes due_at into comparable "YYYY-MM-DD HH:mm" local format.
 * Date-only "YYYY-MM-DD" becomes "YYYY-MM-DD 23:59" so it stays in the 'today' bucket all day.
 */
export function normalizeDueAt(raw?: string | null, fallbackDate?: Date): string {
  const s = String(raw || '').trim();
  if (!s) {
    const base = fallbackDate || new Date();
    const todayStr = getLocalDateString(base);
    const curHour = base.getHours();
    return curHour < 18 ? `${todayStr} 18:00` : `${todayStr} 23:59`;
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    return `${s} 23:59`;
  }
  const isoMatch = s.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/);
  if (isoMatch) {
    return `${isoMatch[1]} ${isoMatch[2]}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return formatLocalDateTime(parsed);
  }
  return `${getLocalDateString()} 18:00`;
}

export function classifyTaskBucket(dueAt: string, now: Date = new Date()): 'overdue' | 'today' | 'upcoming' {
  const norm = normalizeDueAt(dueAt, now);
  const nowStr = formatLocalDateTime(now);
  const todayEnd = `${getLocalDateString(now)} 23:59`;
  if (norm < nowStr) return 'overdue';
  if (norm <= todayEnd) return 'today';
  return 'upcoming';
}

export function scanAndGenerateTasks(options?: { notify?: boolean }): {
  clientNudgeCreated: number;
  staleDemandCreated: number;
  notifiedCount: number;
} {
  const clientNudgeDays = Math.max(1, Number(getSetting('client_nudge_days', '3')) || 3);
  const staleDemandDays = Math.max(1, Number(getSetting('stale_demand_days', '5')) || 5);
  const todayDue = `${getLocalDateString()} 18:00`;

  let clientNudgeCreated = 0;
  let staleDemandCreated = 0;

  const insertAutoTask = db.prepare(`
    INSERT OR IGNORE INTO follow_up_tasks (
      title, task_type, candidate_id, demand_id, recommendation_id,
      due_at, priority, status, note, source_key
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `);

  // Rule 1: Recommendations stuck in '已推荐' for >= clientNudgeDays days
  const staleRecs = db
    .prepare(`
      SELECT
        r.id as rec_id,
        r.candidate_id,
        r.demand_id,
        r.updated_at,
        c.name as candidate_name,
        d.company_name,
        d.group_name,
        CAST((julianday('now', 'localtime') - julianday(COALESCE(r.updated_at, r.created_at))) AS REAL) as days_elapsed
      FROM recommendations r
      JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
      JOIN demands d ON d.id = r.demand_id AND d.deleted_at IS NULL AND d.priority != '已停止'
      WHERE r.stage = '已推荐'
        AND (julianday('now', 'localtime') - julianday(COALESCE(r.updated_at, r.created_at))) >= ?
    `)
    .all(clientNudgeDays) as any[];

  for (const r of staleRecs) {
    const sourceKey = `client_nudge:rec:${r.rec_id}`;
    const org = r.group_name ? `${r.group_name}-${r.company_name}` : r.company_name;
    const daysInt = Math.floor(r.days_elapsed || clientNudgeDays);
    const info = insertAutoTask.run(
      `催客户反馈：${r.candidate_name} → ${org}`,
      'client_nudge',
      r.candidate_id,
      r.demand_id,
      r.rec_id,
      todayDue,
      'high',
      `已推荐至「${org}」超过 ${daysInt} 天未更新阶段（上次更新：${r.updated_at}），请主动催促客户评估与约面反馈。`,
      sourceKey
    );
    if (Number(info.changes || 0) > 0) clientNudgeCreated++;
  }

  // Rule 2: Active '重点关注' demands with no new recommendation/activity for >= staleDemandDays days
  const staleDemands = db
    .prepare(`
      SELECT
        d.id as demand_id,
        d.company_name,
        d.group_name,
        d.directions,
        d.created_at,
        d.updated_at,
        (
          SELECT MAX(COALESCE(r.updated_at, r.created_at))
          FROM recommendations r
          JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
          WHERE r.demand_id = d.id
        ) as last_rec_at,
        (
          SELECT COUNT(*)
          FROM recommendations r
          JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
          WHERE r.demand_id = d.id
        ) as rec_count
      FROM demands d
      WHERE d.deleted_at IS NULL AND d.priority = '重点关注'
    `)
    .all() as any[];

  const nowRow = db.prepare(`SELECT julianday('now', 'localtime') as jd`).get() as { jd: number };
  const nowJd = nowRow?.jd || 0;

  for (const d of staleDemands) {
    const refTimestamp =
      d.last_rec_at && d.last_rec_at > (d.updated_at || '')
        ? d.last_rec_at
        : d.updated_at || d.created_at;
    if (!refTimestamp) continue;

    const refRow = db.prepare('SELECT julianday(?) as jd').get(refTimestamp) as { jd: number | null };
    if (!refRow?.jd) continue;

    const elapsedDays = nowJd - refRow.jd;
    if (elapsedDays < staleDemandDays) continue;

    const sourceKey = `stale_demand:demand:${d.demand_id}`;
    const org = d.group_name ? `${d.group_name}-${d.company_name}` : d.company_name;
    const daysInt = Math.floor(elapsedDays);
    const info = insertAutoTask.run(
      `停滞缺口告警：${org}`,
      'stale_demand',
      null,
      d.demand_id,
      null,
      todayDue,
      'high',
      `重点关注需求「${org}」已超过 ${daysInt} 天无新推荐或推进动态（当前已推 ${d.rec_count || 0} 人），建议立即开展人才库检索或定向寻访。`,
      sourceKey
    );
    if (Number(info.changes || 0) > 0) staleDemandCreated++;
  }

  // Rule 3: Notify due or upcoming (within 2h) high-priority tasks via macOS Notification Center
  let notifiedCount = 0;
  if (options?.notify && getSetting('reminder_enabled', 'true') === 'true') {
    notifiedCount = notifyDueHighPriorityTasks();
  }

  return { clientNudgeCreated, staleDemandCreated, notifiedCount };
}

export function notifyDueHighPriorityTasks(now: Date = new Date()): number {
  const twoHoursLater = formatLocalDateTime(new Date(now.getTime() + 2 * 60 * 60 * 1000));
  const dueTasks = db
    .prepare(`
      SELECT id, title, due_at, note
      FROM follow_up_tasks
      WHERE status IN ('pending', 'snoozed')
        AND priority = 'high'
        AND notified_at IS NULL
        AND due_at <= ?
      ORDER BY due_at ASC
      LIMIT 5
    `)
    .all(twoHoursLater) as Array<{ id: number; title: string; due_at: string; note: string }>;

  if (dueTasks.length === 0) return 0;

  const markStmt = db.prepare(
    `UPDATE follow_up_tasks SET notified_at = datetime('now', 'localtime') WHERE id = ?`
  );

  for (const t of dueTasks) {
    markStmt.run(t.id);
    void sendMacNotification(
      '腿毛工作台 · 高优待办提醒',
      `${t.title}（截止：${t.due_at}）`
    );
  }

  return dueTasks.length;
}

let taskBootTimer: NodeJS.Timeout | null = null;
let taskIntervalTimer: NodeJS.Timeout | null = null;

export function startTaskEngineScheduler(): void {
  stopTaskEngineScheduler();

  // Initial scan shortly after boot
  taskBootTimer = setTimeout(() => {
    taskBootTimer = null;
    try {
      scanAndGenerateTasks({ notify: true });
    } catch {
      // ignore
    }
  }, 3000);
  taskBootTimer.unref();

  // Periodic scan every 10 minutes
  taskIntervalTimer = setInterval(() => {
    try {
      scanAndGenerateTasks({ notify: true });
    } catch {
      // ignore
    }
  }, 10 * 60 * 1000);
  taskIntervalTimer.unref();
}

export function stopTaskEngineScheduler(): void {
  if (taskBootTimer) {
    clearTimeout(taskBootTimer);
    taskBootTimer = null;
  }
  if (taskIntervalTimer) {
    clearInterval(taskIntervalTimer);
    taskIntervalTimer = null;
  }
}
