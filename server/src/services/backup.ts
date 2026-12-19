import fs from 'node:fs';
import path from 'node:path';
import { BACKUPS_DIR, db, getSetting, SCREENSHOTS_DIR, UPLOADS_DIR } from '../db/database.js';

export interface BackupFileInfo {
  file_name: string;
  file_path: string;
  size_bytes: number;
  created_at: string;
}

export interface BackupStatus {
  backup_dir: string;
  default_backup_dir: string;
  keep_days: number;
  latest_backup: BackupFileInfo | null;
  backups: BackupFileInfo[];
}

const BACKUP_FILE_RE = /^workbench-(\d{4}-\d{2}-\d{2})\.db$/;

function getLocalDateString(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveBackupDir(customDir?: string): string {
  const configured = (customDir !== undefined ? customDir : getSetting('backup_dir', '')).trim();
  const targetDir = configured ? path.resolve(configured) : BACKUPS_DIR;
  fs.mkdirSync(targetDir, { recursive: true });
  return targetDir;
}

export function listBackups(customDir?: string): BackupFileInfo[] {
  let targetDir: string;
  try {
    targetDir = resolveBackupDir(customDir);
  } catch {
    return [];
  }
  if (!fs.existsSync(targetDir)) return [];

  const entries = fs.readdirSync(targetDir);
  const files: BackupFileInfo[] = [];
  for (const name of entries) {
    if (!BACKUP_FILE_RE.test(name)) continue;
    const full = path.join(targetDir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      files.push({
        file_name: name,
        file_path: full,
        size_bytes: stat.size,
        created_at: stat.mtime.toISOString(),
      });
    } catch {
      // ignore unreadable entry
    }
  }

  files.sort((a, b) => b.file_name.localeCompare(a.file_name));
  return files;
}

export function pruneOldBackups(targetDir: string, keepDays = 14): string[] {
  const keep = Math.max(1, Math.min(365, Math.trunc(keepDays) || 14));
  const files = listBackups(targetDir);
  const removed: string[] = [];
  if (files.length <= keep) return removed;

  for (const file of files.slice(keep)) {
    try {
      fs.unlinkSync(file.file_path);
      removed.push(file.file_name);
    } catch {
      // ignore
    }
  }
  return removed;
}

export function createDatabaseBackup(options?: {
  backupDir?: string;
  keepDays?: number;
  dateStr?: string;
  force?: boolean;
}): { created: boolean; backup: BackupFileInfo; pruned: string[] } {
  const targetDir = resolveBackupDir(options?.backupDir);
  const keepDays =
    options?.keepDays ?? (Number(getSetting('backup_keep_days', '14')) || 14);
  const dateStr = options?.dateStr || getLocalDateString();
  const fileName = `workbench-${dateStr}.db`;
  const finalPath = path.join(targetDir, fileName);

  if (!options?.force && fs.existsSync(finalPath)) {
    const stat = fs.statSync(finalPath);
    const pruned = pruneOldBackups(targetDir, keepDays);
    return {
      created: false,
      backup: {
        file_name: fileName,
        file_path: finalPath,
        size_bytes: stat.size,
        created_at: stat.mtime.toISOString(),
      },
      pruned,
    };
  }

  // Write to a temporary file via SQLite native VACUUM INTO, then atomically replace target
  const tmpPath = path.join(targetDir, `.${fileName}.${Date.now()}.tmp`);
  const escapedTmp = tmpPath.replace(/'/g, "''");

  try {
    db.exec(`VACUUM INTO '${escapedTmp}'`);
    fs.renameSync(tmpPath, finalPath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore
    }
    throw err;
  }

  const stat = fs.statSync(finalPath);
  const pruned = pruneOldBackups(targetDir, keepDays);

  return {
    created: true,
    backup: {
      file_name: fileName,
      file_path: finalPath,
      size_bytes: stat.size,
      created_at: stat.mtime.toISOString(),
    },
    pruned,
  };
}

export function getBackupStatus(): BackupStatus {
  const configuredDir = getSetting('backup_dir', '').trim();
  const keepDays = Number(getSetting('backup_keep_days', '14')) || 14;
  const backups = listBackups();
  return {
    backup_dir: configuredDir || BACKUPS_DIR,
    default_backup_dir: BACKUPS_DIR,
    keep_days: keepDays,
    latest_backup: backups[0] || null,
    backups: backups.slice(0, 14),
  };
}

export function cleanupOrphanUploads(maxAgeMs = 24 * 60 * 60 * 1000): number {
  const referenced = new Set<string>();
  const attRows = db.prepare("SELECT stored_path FROM demand_attachments WHERE stored_path != ''").all() as Array<{
    stored_path: string;
  }>;
  for (const r of attRows) referenced.add(r.stored_path);

  const candRows = db.prepare("SELECT resume_stored_path FROM candidates WHERE resume_stored_path != ''").all() as Array<{
    resume_stored_path: string;
  }>;
  for (const r of candRows) referenced.add(r.resume_stored_path);

  const actRows = db
    .prepare(
      `SELECT screenshot_path, screenshots_json, audio_path
       FROM candidate_activities
       WHERE screenshot_path != '' OR screenshots_json != '[]' OR audio_path != ''`
    )
    .all() as Array<{
    screenshot_path: string;
    screenshots_json: string;
    audio_path: string;
  }>;
  for (const r of actRows) {
    if (r.screenshot_path) referenced.add(r.screenshot_path);
    if (r.audio_path) referenced.add(r.audio_path);
    try {
      const arr = JSON.parse(r.screenshots_json || '[]');
      if (Array.isArray(arr)) {
        for (const p of arr) if (p) referenced.add(String(p));
      }
    } catch {}
  }

  const tplRows = db.prepare("SELECT file_path FROM report_templates WHERE file_path != ''").all() as Array<{
    file_path: string;
  }>;
  for (const r of tplRows) referenced.add(r.file_path);

  let removed = 0;
  const now = Date.now();

  const scanDir = (dir: string, prefix: string) => {
    if (!fs.existsSync(dir)) return;
    for (const entry of fs.readdirSync(dir)) {
      const full = path.join(dir, entry);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile()) continue;
        const rel = prefix ? `${prefix}/${entry}` : entry;
        if (!referenced.has(rel) && now - stat.mtimeMs > maxAgeMs) {
          fs.unlinkSync(full);
          removed++;
        }
      } catch {
        // ignore
      }
    }
  };

  scanDir(UPLOADS_DIR, '');
  scanDir(SCREENSHOTS_DIR, 'screenshots');
  return removed;
}

let backupTimer: NodeJS.Timeout | null = null;

export function startBackupScheduler(): void {
  try {
    const res = createDatabaseBackup({ force: false });
    if (res.created) {
      console.log(`💾 已生成当日 SQLite 快照备份：${res.backup.file_path}`);
    }
  } catch (err: any) {
    console.error('自动备份初始化失败：', err?.message || err);
  }

  if (backupTimer) clearInterval(backupTimer);
  backupTimer = setInterval(() => {
    try {
      const res = createDatabaseBackup({ force: false });
      if (res.created) {
        console.log(`💾 每日定时备份完成：${res.backup.file_path}`);
      }
      cleanupOrphanUploads();
    } catch (err: any) {
      console.error('定时备份失败：', err?.message || err);
    }
  }, 60 * 60 * 1000);
  backupTimer.unref();
}

export function stopBackupScheduler(): void {
  if (backupTimer) {
    clearInterval(backupTimer);
    backupTimer = null;
  }
}
