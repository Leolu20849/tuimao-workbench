import { Router } from 'express';
import { db } from '../db/database.js';
import {
  classifyTaskBucket,
  formatLocalDateTime,
  normalizeDueAt,
  scanAndGenerateTasks,
} from '../services/taskEngine.js';

export const tasksRouter = Router();

const VALID_TASK_TYPES = new Set([
  'follow_up',
  'client_nudge',
  'interview_prep',
  'stale_demand',
  'guarantee_check',
  'custom',
]);
const VALID_PRIORITIES = new Set(['high', 'normal', 'low']);
const VALID_STATUSES = new Set(['pending', 'done', 'snoozed', 'dismissed']);

function hydrateTaskRow(row: any, now: Date = new Date()) {
  if (!row) return null;
  return {
    ...row,
    bucket: classifyTaskBucket(row.due_at, now),
  };
}

function getTaskById(id: number) {
  const row = db
    .prepare(`
      SELECT
        t.*,
        c.name as candidate_name,
        c.current_company as candidate_company,
        c.current_title as candidate_title,
        c.status as candidate_status,
        d.company_name as demand_company_name,
        d.group_name as demand_group_name,
        d.directions as demand_directions,
        d.priority as demand_priority
      FROM follow_up_tasks t
      LEFT JOIN candidates c ON c.id = t.candidate_id
      LEFT JOIN demands d ON d.id = t.demand_id
      WHERE t.id = ?
    `)
    .get(id);
  return hydrateTaskRow(row);
}

tasksRouter.get('/', (req, res) => {
  if (req.query.refresh === 'true' || req.query.refresh === '1') {
    scanAndGenerateTasks({ notify: false });
  }

  const statusParam = String(req.query.status || 'active').trim();
  const scopeParam = String(req.query.scope || 'all').trim();
  const candidateId = req.query.candidate_id ? Number(req.query.candidate_id) : null;
  const demandId = req.query.demand_id ? Number(req.query.demand_id) : null;

  const conditions: string[] = [];
  const params: any[] = [];

  if (statusParam === 'active') {
    conditions.push("t.status IN ('pending', 'snoozed')");
  } else if (statusParam !== 'all' && VALID_STATUSES.has(statusParam)) {
    conditions.push('t.status = ?');
    params.push(statusParam);
  }

  if (candidateId) {
    conditions.push('t.candidate_id = ?');
    params.push(candidateId);
  }
  if (demandId) {
    conditions.push('t.demand_id = ?');
    params.push(demandId);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = db
    .prepare(`
      SELECT
        t.*,
        c.name as candidate_name,
        c.current_company as candidate_company,
        c.current_title as candidate_title,
        c.status as candidate_status,
        d.company_name as demand_company_name,
        d.group_name as demand_group_name,
        d.directions as demand_directions,
        d.priority as demand_priority
      FROM follow_up_tasks t
      LEFT JOIN candidates c ON c.id = t.candidate_id
      LEFT JOIN demands d ON d.id = t.demand_id
      ${where}
      ORDER BY
        CASE t.status WHEN 'pending' THEN 1 WHEN 'snoozed' THEN 2 WHEN 'done' THEN 3 ELSE 4 END,
        t.due_at ASC,
        CASE t.priority WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
        t.id DESC
    `)
    .all(...params) as any[];

  const now = new Date();
  let hydrated = rows.map((r) => hydrateTaskRow(r, now));

  if (scopeParam === 'overdue' || scopeParam === 'today' || scopeParam === 'upcoming') {
    hydrated = hydrated.filter((t) => t.bucket === scopeParam);
  }

  res.json(hydrated);
});

tasksRouter.post('/scan', (_req, res) => {
  const result = scanAndGenerateTasks({ notify: false });
  res.json({ ok: true, ...result });
});

tasksRouter.post('/', (req, res) => {
  const b = req.body || {};
  const title = String(b.title || '').trim();
  if (!title) {
    return res.status(400).json({ error: '请填写待办任务标题' });
  }

  const taskType = VALID_TASK_TYPES.has(String(b.task_type || '')) ? String(b.task_type) : 'follow_up';
  const priority = VALID_PRIORITIES.has(String(b.priority || '')) ? String(b.priority) : 'normal';
  const status = VALID_STATUSES.has(String(b.status || '')) ? String(b.status) : 'pending';
  const dueAt = normalizeDueAt(b.due_at);
  const candidateId = b.candidate_id ? Number(b.candidate_id) : null;
  const demandId = b.demand_id ? Number(b.demand_id) : null;
  const recId = b.recommendation_id ? Number(b.recommendation_id) : null;
  const note = String(b.note || '').trim();
  const sourceKey = b.source_key ? String(b.source_key).trim() : null;

  const info = db
    .prepare(`
      INSERT INTO follow_up_tasks (
        title, task_type, candidate_id, demand_id, recommendation_id,
        due_at, priority, status, note, source_key
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(title, taskType, candidateId, demandId, recId, dueAt, priority, status, note, sourceKey);

  const created = getTaskById(Number(info.lastInsertRowid));
  res.status(201).json(created);
});

tasksRouter.put('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '待办任务不存在' });

  const b = req.body || {};
  const title = b.title !== undefined ? String(b.title).trim() || existing.title : existing.title;
  const taskType =
    b.task_type !== undefined && VALID_TASK_TYPES.has(String(b.task_type))
      ? String(b.task_type)
      : existing.task_type;
  const priority =
    b.priority !== undefined && VALID_PRIORITIES.has(String(b.priority))
      ? String(b.priority)
      : existing.priority;
  const status =
    b.status !== undefined && VALID_STATUSES.has(String(b.status))
      ? String(b.status)
      : existing.status;
  const dueAt = b.due_at !== undefined ? normalizeDueAt(b.due_at) : existing.due_at;
  const candidateId = b.candidate_id !== undefined ? (b.candidate_id ? Number(b.candidate_id) : null) : existing.candidate_id;
  const demandId = b.demand_id !== undefined ? (b.demand_id ? Number(b.demand_id) : null) : existing.demand_id;
  const note = b.note !== undefined ? String(b.note) : existing.note;

  db.prepare(`
    UPDATE follow_up_tasks SET
      title = ?, task_type = ?, candidate_id = ?, demand_id = ?,
      due_at = ?, priority = ?, status = ?, note = ?,
      updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(title, taskType, candidateId, demandId, dueAt, priority, status, note, id);

  res.json(getTaskById(id));
});

tasksRouter.post('/:id/complete', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '待办任务不存在' });

  db.prepare(
    `UPDATE follow_up_tasks SET status = 'done', updated_at = datetime('now', 'localtime') WHERE id = ?`
  ).run(id);

  let createdActivity: any = null;
  const b = req.body || {};
  const shouldLog = b.logActivity === true || (b.logActivity !== false && Boolean(b.activityNote));
  if (shouldLog && existing.candidate_id) {
    const cand = db
      .prepare('SELECT id, status FROM candidates WHERE id = ? AND deleted_at IS NULL')
      .get(existing.candidate_id) as any;
    if (cand) {
      const channel = String(b.channel || '微信');
      const activityText =
        String(b.activityNote || '').trim() || `完成待办：${existing.title}${existing.note ? `（${existing.note}）` : ''}`;
      const actInfo = db
        .prepare(`
          INSERT INTO candidate_activities (candidate_id, channel, activity_type, content, old_status, new_status)
          VALUES (?, ?, '跟进记录', ?, ?, ?)
        `)
        .run(cand.id, channel, activityText, cand.status, cand.status);
      db.prepare(`UPDATE candidates SET updated_at = datetime('now', 'localtime') WHERE id = ?`).run(cand.id);
      createdActivity = db.prepare('SELECT * FROM candidate_activities WHERE id = ?').get(actInfo.lastInsertRowid);
    }
  }

  res.json({
    ok: true,
    task: getTaskById(id),
    activity: createdActivity,
  });
});

tasksRouter.post('/:id/snooze', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM follow_up_tasks WHERE id = ?').get(id) as any;
  if (!existing) return res.status(404).json({ error: '待办任务不存在' });

  const b = req.body || {};
  let nextDueAt: string;
  if (b.due_at) {
    nextDueAt = normalizeDueAt(String(b.due_at));
  } else {
    const days = Math.max(1, Math.min(90, Number(b.days) || 1));
    const now = new Date();
    const currentDue = new Date(String(existing.due_at || '').replace(' ', 'T'));
    const base = !Number.isNaN(currentDue.getTime()) && currentDue.getTime() > now.getTime() ? currentDue : now;
    const target = new Date(base.getTime() + days * 24 * 60 * 60 * 1000);
    // Keep a sensible working hour if bumped from now
    if (base === now) {
      target.setHours(10, 0, 0, 0);
    }
    nextDueAt = formatLocalDateTime(target);
  }

  db.prepare(`
    UPDATE follow_up_tasks SET
      due_at = ?,
      status = 'snoozed',
      notified_at = NULL,
      updated_at = datetime('now', 'localtime')
    WHERE id = ?
  `).run(nextDueAt, id);

  res.json({
    ok: true,
    task: getTaskById(id),
  });
});

tasksRouter.delete('/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id FROM follow_up_tasks WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: '待办任务不存在' });
  db.prepare('DELETE FROM follow_up_tasks WHERE id = ?').run(id);
  res.json({ ok: true });
});
