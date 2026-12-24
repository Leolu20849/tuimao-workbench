import fs from 'node:fs';
import path from 'node:path';
import { DATA_DIR } from '../db/database.js';

export const LOGS_DIR = path.join(DATA_DIR, 'logs');
export const AUDIT_LOG_PATH = path.join(LOGS_DIR, 'audit.log');
const MAX_AUDIT_LOG_BYTES = 2 * 1024 * 1024; // 2 MB

function formatLocalTimestamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
}

function sanitizeValue(val: unknown, maxLen = 240): string {
  if (val === undefined || val === null) return '';
  return String(val)
    .replace(/[\r\n\t]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

/**
 * Append a single-line, secret-free audit log entry to `data/logs/audit.log`.
 * Never throws; rotates cleanly once the file exceeds 2 MB.
 */
export function appendAuditLog(
  category: 'CHECKIN' | 'CAPTURE' | 'SYSTEM',
  fields: Record<string, string | number | boolean | null | undefined>
): void {
  try {
    fs.mkdirSync(LOGS_DIR, { recursive: true });
    if (fs.existsSync(AUDIT_LOG_PATH)) {
      const stat = fs.statSync(AUDIT_LOG_PATH);
      if (stat.size >= MAX_AUDIT_LOG_BYTES) {
        const backupPath = `${AUDIT_LOG_PATH}.1`;
        try {
          if (fs.existsSync(backupPath)) fs.unlinkSync(backupPath);
          fs.renameSync(AUDIT_LOG_PATH, backupPath);
        } catch {
          // non-fatal rotation failure
        }
      }
    }

    const pairs = Object.entries(fields)
      .filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
      .map(([k, v]) => `${k}=${sanitizeValue(v)}`)
      .join(' ');

    const line = `[${formatLocalTimestamp()}] [${category}] ${pairs}\n`;
    fs.appendFileSync(AUDIT_LOG_PATH, line, 'utf-8');
  } catch {
    // Audit logging must never break primary API operations
  }
}
