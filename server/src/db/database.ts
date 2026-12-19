import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inferSchoolTagsFromProfile } from '../services/universities.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');
export const DATA_DIR = process.env.WORKBENCH_DATA_DIR
  ? path.resolve(process.env.WORKBENCH_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const SCREENSHOTS_DIR = path.join(UPLOADS_DIR, 'screenshots');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = path.join(DATA_DIR, 'workbench.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

export function initDatabase(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS demands (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      category TEXT NOT NULL DEFAULT 'non_special', -- 'non_special' | 'special'
      start_time TEXT DEFAULT '',
      group_name TEXT DEFAULT '',
      company_name TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT '重点关注', -- '重点关注' | '佛系推进' | '基本无反馈' | '已停止'
      directions TEXT DEFAULT '',
      requirements TEXT DEFAULT '',
      location TEXT DEFAULT '',
      contact_person TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      talent_cc INTEGER NOT NULL DEFAULT 0,
      talent_bsh INTEGER NOT NULL DEFAULT 0,
      talent_phd INTEGER NOT NULL DEFAULT 0,
      max_age INTEGER,
      min_degree TEXT DEFAULT '',
      min_work_years INTEGER,
      salary_min INTEGER,
      salary_max INTEGER,
      school_requirement TEXT DEFAULT '',
      is_confidential INTEGER NOT NULL DEFAULT 0,
      confidential_note TEXT DEFAULT '',
      no_ai_comment INTEGER NOT NULL DEFAULT 0,
      doc_summary TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS demand_attachments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      demand_id INTEGER NOT NULL,
      file_name TEXT NOT NULL,
      stored_path TEXT NOT NULL,
      file_size INTEGER DEFAULT 0,
      mime_type TEXT DEFAULT '',
      extracted_text TEXT DEFAULT '',
      ai_summary TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (demand_id) REFERENCES demands(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS candidates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT '新入库', -- 新入库 | 已触达 | 沟通中 | 已推荐 | 面试中 | 谈薪中 | Offer | 已入职 | 暂不考虑
      highest_degree TEXT DEFAULT '',
      university TEXT DEFAULT '',
      school_tags TEXT DEFAULT '[]', -- JSON array: ["QS50","985","211","海外高校",...]
      work_years REAL,
      overseas_years REAL,
      gender TEXT DEFAULT '',
      age INTEGER,
      expected_salary_min INTEGER,
      expected_salary_max INTEGER,
      expected_salary_text TEXT DEFAULT '',
      talent_types TEXT DEFAULT '[]', -- JSON array: ["CC","BSH","应届博士","社招"]
      current_company TEXT DEFAULT '',
      current_title TEXT DEFAULT '',
      location TEXT DEFAULT '',
      phone TEXT DEFAULT '',
      email TEXT DEFAULT '',
      wechat TEXT DEFAULT '',
      skills TEXT DEFAULT '[]', -- JSON array
      summary TEXT DEFAULT '',
      raw_resume_text TEXT DEFAULT '',
      resume_file_name TEXT DEFAULT '',
      resume_stored_path TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS candidate_activities (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL,
      channel TEXT NOT NULL DEFAULT '微信', -- 微信 | 电话 | 邮件 | 系统
      activity_type TEXT NOT NULL DEFAULT '跟进记录', -- 跟进记录 | 状态变更 | 截图解析 | 推荐报告 | 破冰话术
      content TEXT NOT NULL,
      old_status TEXT DEFAULT '',
      new_status TEXT DEFAULT '',
      screenshot_path TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS recommendations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL,
      demand_id INTEGER NOT NULL,
      stage TEXT NOT NULL DEFAULT '已推荐', -- 待推荐 | 已推荐 | 面试中 | 谈薪中 | Offer | 已入职 | 已淘汰
      match_score INTEGER,
      match_reason TEXT DEFAULT '',
      risk_notes TEXT DEFAULT '',
      report_content TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE,
      FOREIGN KEY (demand_id) REFERENCES demands(id) ON DELETE CASCADE,
      UNIQUE(candidate_id, demand_id)
    );

    CREATE TABLE IF NOT EXISTS daily_checkins (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      checkin_date TEXT NOT NULL UNIQUE, -- YYYY-MM-DD
      boss_count INTEGER NOT NULL DEFAULT 0,
      liepin_count INTEGER NOT NULL DEFAULT 0,
      linkedin_count INTEGER NOT NULL DEFAULT 0,
      target_count INTEGER NOT NULL DEFAULT 50,
      note TEXT DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS model_providers (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      vendor TEXT NOT NULL, -- minimax | openai | gemini | deepseek | qwen | claude | custom
      base_url TEXT NOT NULL,
      api_key TEXT DEFAULT '',
      model_name TEXT NOT NULL,
      supports_vision INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      is_default_text INTEGER NOT NULL DEFAULT 0,
      is_default_vision INTEGER NOT NULL DEFAULT 0,
      extra_headers TEXT DEFAULT '{}',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_demands_priority ON demands(priority);
    CREATE INDEX IF NOT EXISTS idx_demands_category ON demands(category);
    CREATE INDEX IF NOT EXISTS idx_candidates_status ON candidates(status);
    CREATE INDEX IF NOT EXISTS idx_recommendations_demand ON recommendations(demand_id);
    CREATE INDEX IF NOT EXISTS idx_recommendations_candidate ON recommendations(candidate_id);
  `);

  // Backward-compatible schema migrations (safe for existing workbench.db)
  ensureColumn('demands', 'min_overseas_years', 'REAL');
  ensureColumn('demands', 'deleted_at', 'TEXT DEFAULT NULL');
  ensureColumn('candidates', 'birth_year', 'INTEGER');
  ensureColumn('candidates', 'education_history', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'deleted_at', 'TEXT DEFAULT NULL');

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_demands_deleted_at ON demands(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_candidates_deleted_at ON candidates(deleted_at);
  `);

  refreshHistoricalSchoolTags();
  seedDefaultProvidersAndSettings();
}

export function refreshHistoricalSchoolTags(): number {
  const rows = db
    .prepare("SELECT id, university, school_tags, education_history FROM candidates WHERE university != ''")
    .all() as Array<{ id: number; university: string; school_tags: string; education_history: string }>;

  let updatedCount = 0;
  const updateStmt = db.prepare('UPDATE candidates SET school_tags = ? WHERE id = ?');
  for (const row of rows) {
    let existingTags: string[] = [];
    let eduHistory: any[] = [];
    try {
      const parsed = JSON.parse(row.school_tags || '[]');
      if (Array.isArray(parsed)) existingTags = parsed;
    } catch {}
    try {
      const parsed = JSON.parse(row.education_history || '[]');
      if (Array.isArray(parsed)) eduHistory = parsed;
    } catch {}

    const nextTags = inferSchoolTagsFromProfile(row.university, eduHistory, existingTags);
    const nextJson = JSON.stringify(nextTags);
    if (nextJson !== row.school_tags) {
      updateStmt.run(nextJson, row.id);
      updatedCount++;
    }
  }
  return updatedCount;
}

function seedDefaultProvidersAndSettings(): void {
  const providerCount = db.prepare('SELECT COUNT(*) as c FROM model_providers').get() as { c: number };
  if (providerCount.c === 0) {
    const insert = db.prepare(`
      INSERT INTO model_providers (
        id, name, vendor, base_url, api_key, model_name,
        supports_vision, enabled, is_default_text, is_default_vision
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insert.run(
      'minimax-cn',
      'MiniMax（国内站）',
      'minimax',
      'https://api.minimaxi.com/v1',
      '',
      'MiniMax-M2.5',
      1,
      1,
      1,
      1
    );
    insert.run(
      'minimax-intl',
      'MiniMax（国际站）',
      'minimax',
      'https://api.minimax.io/v1',
      '',
      'MiniMax-M2.5',
      1,
      0,
      0,
      0
    );
    insert.run(
      'gemini',
      'Google Gemini',
      'gemini',
      'https://generativelanguage.googleapis.com/v1beta/openai',
      '',
      'gemini-2.5-flash',
      1,
      0,
      0,
      0
    );
    insert.run(
      'deepseek',
      'DeepSeek',
      'deepseek',
      'https://api.deepseek.com/v1',
      '',
      'deepseek-chat',
      0,
      0,
      0,
      0
    );
    insert.run(
      'qwen',
      '通义千问 Qwen',
      'qwen',
      'https://dashscope.aliyuncs.com/compatible-mode/v1',
      '',
      'qwen-vl-max',
      1,
      0,
      0,
      0
    );
    insert.run(
      'openai',
      'OpenAI',
      'openai',
      'https://api.openai.com/v1',
      '',
      'gpt-4o-mini',
      1,
      0,
      0,
      0
    );
  }

  const defaultSettings: Array<[string, string]> = [
    ['daily_outreach_target', '50'],
    ['reminder_enabled', 'true'],
    ['reminder_times', '["09:30","14:30","17:30"]'],
    ['stale_demand_days', '5'],
    ['backup_dir', ''],
    ['backup_keep_days', '14'],
  ];

  const insertSetting = db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)');
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v);
  }
}

export function getSetting(key: string, fallback = ''): string {
  const row = db.prepare('SELECT value FROM app_settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row ? row.value : fallback;
}

export function setSetting(key: string, value: string): void {
  db.prepare(`
    INSERT INTO app_settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `).run(key, value);
}
