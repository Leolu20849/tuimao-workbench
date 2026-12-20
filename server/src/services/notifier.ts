import { execFile } from 'node:child_process';
import { db, getSetting } from '../db/database.js';

let lastTriggeredKey = '';
let reminderTimer: NodeJS.Timeout | null = null;

export function escapeAppleScriptString(raw: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .trim();
}

export function sendMacNotification(title: string, message: string): Promise<boolean> {
  return new Promise((resolve) => {
    if (process.platform !== 'darwin') {
      resolve(false);
      return;
    }
    const safeTitle = escapeAppleScriptString(title);
    const safeMessage = escapeAppleScriptString(message);
    const script = `display notification "${safeMessage}" with title "${safeTitle}" sound name "Glass"`;
    execFile('osascript', ['-e', script], { timeout: 5000 }, (err) => {
      resolve(!err);
    });
  });
}

function getTodayDateString(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function startReminderScheduler(): void {
  if (reminderTimer) clearInterval(reminderTimer);
  reminderTimer = setInterval(() => {
    try {
      const enabled = getSetting('reminder_enabled', 'true') === 'true';
      if (!enabled) return;

      const now = new Date();
      const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const today = getTodayDateString();
      const triggerKey = `${today}-${hhmm}`;
      if (triggerKey === lastTriggeredKey) return;

      let times: unknown;
      try {
        times = JSON.parse(getSetting('reminder_times', '["09:30","14:30","17:30"]'));
      } catch {
        times = ['09:30', '14:30', '17:30'];
      }

      if (!Array.isArray(times) || !times.includes(hhmm)) return;
      lastTriggeredKey = triggerKey;

      const target = Number(getSetting('daily_outreach_target', '50')) || 50;
      const row = db
        .prepare('SELECT boss_count, liepin_count, linkedin_count, maimai_count, wechat_count FROM daily_checkins WHERE checkin_date = ?')
        .get(today) as
        | { boss_count: number; liepin_count: number; linkedin_count: number; maimai_count: number; wechat_count: number }
        | undefined;

      const done = row
        ? (row.boss_count || 0) +
          (row.liepin_count || 0) +
          (row.linkedin_count || 0) +
          (row.maimai_count || 0) +
          (row.wechat_count || 0)
        : 0;

      const gapCountRow = db
        .prepare(`
          SELECT COUNT(*) as c FROM demands d
          WHERE d.deleted_at IS NULL AND d.priority = '重点关注'
          AND NOT EXISTS (
            SELECT 1 FROM recommendations r
            JOIN candidates c ON c.id = r.candidate_id AND c.deleted_at IS NULL
            WHERE r.demand_id = d.id AND r.stage != '待推荐'
          )
        `)
        .get() as { c: number };

      if (done < target) {
        const remaining = target - done;
        void sendMacNotification(
          '腿毛工作台 · 今日触达提醒',
          `今日已发 ${done}/${target} 条（还差 ${remaining} 条）；当前有 ${gapCountRow.c} 个重点关注岗位尚无推荐，建议优先攻克！`
        );
      }
    } catch (err: any) {
      console.error('[Reminder] 定时提醒检查失败：', err?.message || err);
    }
  }, 30_000);
  reminderTimer.unref();
}

export function stopReminderScheduler(): void {
  if (reminderTimer) {
    clearInterval(reminderTimer);
    reminderTimer = null;
  }
}
