import { DatabaseSync } from 'node:sqlite';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inferSchoolTagsFromProfile } from '../services/universities.js';
import {
  formatProjectExperienceText,
  formatResearchExperienceText,
  formatWorkExperienceText,
  isPostdocDegree,
  mergeWorkExperience,
  parseExperienceArray,
  sanitizeEducationHistory,
  sanitizeWorkExperience,
} from '../utils/experience.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const ROOT_DIR = path.resolve(__dirname, '..', '..', '..');
if (process.env.NODE_TEST_CONTEXT && !process.env.WORKBENCH_DATA_DIR) {
  throw new Error(
    '安全拦截：检测到测试环境（NODE_TEST_CONTEXT）但未设置 WORKBENCH_DATA_DIR，拒绝打开真实 data/workbench.db！'
  );
}
export const DATA_DIR = process.env.WORKBENCH_DATA_DIR
  ? path.resolve(process.env.WORKBENCH_DATA_DIR)
  : path.join(ROOT_DIR, 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
export const SCREENSHOTS_DIR = path.join(UPLOADS_DIR, 'screenshots');
export const TEMPLATES_DIR = path.join(UPLOADS_DIR, 'templates');
export const AUDIO_DIR = path.join(UPLOADS_DIR, 'audio');
export const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
export const DB_PATH = path.join(DATA_DIR, 'workbench.db');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });
fs.mkdirSync(SCREENSHOTS_DIR, { recursive: true });
fs.mkdirSync(TEMPLATES_DIR, { recursive: true });
fs.mkdirSync(AUDIO_DIR, { recursive: true });
fs.mkdirSync(BACKUPS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA busy_timeout = 5000;');

let txDepth = 0;

/**
 * Executes a synchronous callback inside a SQLite transaction (with savepoint support for nesting).
 */
export function runInTransaction<T>(fn: () => T): T {
  const isRoot = txDepth === 0;
  const spName = `sp_${txDepth + 1}`;
  if (isRoot) {
    db.exec('BEGIN IMMEDIATE;');
  } else {
    db.exec(`SAVEPOINT ${spName};`);
  }
  txDepth++;
  try {
    const result = fn();
    txDepth--;
    if (isRoot) {
      db.exec('COMMIT;');
    } else {
      db.exec(`RELEASE SAVEPOINT ${spName};`);
    }
    return result;
  } catch (err) {
    txDepth--;
    try {
      if (isRoot) {
        db.exec('ROLLBACK;');
      } else {
        db.exec(`ROLLBACK TO SAVEPOINT ${spName}; RELEASE SAVEPOINT ${spName};`);
      }
    } catch {
      // ignore rollback error
    }
    throw err;
  }
}

function ensureColumn(table: string, column: string, definition: string): void {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

/**
 * Preprocess mixed Chinese + English text into space-delimited tokens suitable for SQLite FTS5 unicode61:
 * - Preserves English/alphanumeric terms (e.g. "QS100", "LLM", "CUDA", "C9", "985")
 * - Generates Chinese character 2-grams over contiguous Han sequences (plus full 2-4 char words)
 *   so substring, boolean (AND/OR), and phrase matching work accurately on Chinese text.
 */
export function tokenizeForFts(raw: unknown): string {
  const text = String(raw || '').trim();
  if (!text) return '';

  const tokens: string[] = [];

  // Extract alphanumeric / technical tokens (keep +, #, _ inside words split cleanly for unicode61)
  const enMatches = text.match(/[A-Za-z0-9]+/g);
  if (enMatches) {
    for (const tk of enMatches) {
      tokens.push(tk.toLowerCase());
    }
  }

  // Extract contiguous Chinese runs and emit 2-grams (and single chars for 1-char runs)
  const cnRuns = text.match(/[\u4e00-\u9fff]+/g);
  if (cnRuns) {
    for (const run of cnRuns) {
      if (run.length === 1) {
        tokens.push(run);
      } else {
        for (let i = 0; i <= run.length - 2; i++) {
          tokens.push(run.slice(i, i + 2));
        }
        if (run.length >= 3 && run.length <= 4) {
          tokens.push(run);
        }
      }
    }
  }

  return tokens.join(' ');
}

function parseJsonStringArray(raw: unknown): string {
  if (Array.isArray(raw)) return raw.map(String).join(' ');
  try {
    const parsed = JSON.parse(String(raw || '[]'));
    return Array.isArray(parsed) ? parsed.map(String).join(' ') : String(raw || '');
  } catch {
    return String(raw || '');
  }
}

export function syncCandidateIndex(candidateId: number): void {
  const id = Number(candidateId);
  if (!Number.isFinite(id) || id <= 0) return;

  db.prepare('DELETE FROM candidates_fts WHERE candidate_id = ?').run(id);

  const row = db
    .prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL')
    .get(id) as any;

  if (!row) {
    // Soft-deleted or permanently deleted: remove any stale embedding too
    db.prepare("DELETE FROM embeddings WHERE entity_type = 'candidate' AND entity_id = ?").run(id);
    return;
  }

  const skillsText = parseJsonStringArray(row.skills);
  const schoolTagsText = parseJsonStringArray(row.school_tags);
  const talentTypesText = parseJsonStringArray(row.talent_types);
  const eduText = (() => {
    try {
      const arr = JSON.parse(row.education_history || '[]');
      if (!Array.isArray(arr)) return '';
      return arr.map((e: any) => `${e.degree || ''} ${e.school || ''} ${e.major || ''}`).join(' ');
    } catch {
      return '';
    }
  })();

  const workText = formatWorkExperienceText(row.work_experience);
  const projectText = formatProjectExperienceText(row.project_experience);
  const researchText = formatResearchExperienceText(row.research_experience);
  const pubsText = parseJsonStringArray(row.publications);
  const certsText = parseJsonStringArray(row.certificates);
  const langsText = parseJsonStringArray(row.languages);

  db.prepare(`
    INSERT INTO candidates_fts (
      candidate_id, name, current_company, current_title, university,
      highest_degree, skills, location, notes, raw_resume_text
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    tokenizeForFts(row.name),
    tokenizeForFts(row.current_company),
    tokenizeForFts(row.current_title),
    tokenizeForFts(`${row.university || ''} ${schoolTagsText} ${eduText}`),
    tokenizeForFts(`${row.highest_degree || ''} ${talentTypesText}`),
    tokenizeForFts(`${skillsText} ${certsText} ${langsText}`),
    tokenizeForFts(row.location),
    tokenizeForFts(`${row.summary || ''} ${row.notes || ''}\n${workText}\n${projectText}\n${researchText}\n${pubsText}`),
    tokenizeForFts(String(row.raw_resume_text || '').slice(0, 30000))
  );
}

export function syncDemandIndex(demandId: number): void {
  const id = Number(demandId);
  if (!Number.isFinite(id) || id <= 0) return;

  db.prepare('DELETE FROM demands_fts WHERE demand_id = ?').run(id);

  const row = db
    .prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL')
    .get(id) as any;

  if (!row) {
    db.prepare("DELETE FROM embeddings WHERE entity_type = 'demand' AND entity_id = ?").run(id);
    return;
  }

  db.prepare(`
    INSERT INTO demands_fts (
      demand_id, group_name, company_name, directions, requirements, notes, doc_summary
    ) VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    id,
    tokenizeForFts(`${row.group_name || ''} ${row.direct_unit || ''} ${row.demand_year || ''}`),
    tokenizeForFts(`${row.company_name || ''} ${row.location || ''} ${row.province || ''} ${row.city || ''}`),
    tokenizeForFts(
      `${row.directions || ''} ${row.job_title || ''} ${row.job_level || ''} ${row.business_field || ''} ${row.talent_type || ''} ${row.salary_text || ''}`
    ),
    tokenizeForFts(
      `${row.job_responsibilities || ''} ${row.requirements || ''} ${row.hard_requirements_text || ''} ${row.school_requirement || ''} ${row.min_degree || ''}`
    ),
    tokenizeForFts(row.notes),
    tokenizeForFts(String(row.doc_summary || '').slice(0, 20000))
  );
}

export function rebuildAllSearchIndexes(): { candidatesIndexed: number; demandsIndexed: number } {
  db.exec('DELETE FROM candidates_fts;');
  db.exec('DELETE FROM demands_fts;');

  const candIds = db
    .prepare('SELECT id FROM candidates WHERE deleted_at IS NULL')
    .all() as Array<{ id: number }>;
  for (const row of candIds) {
    syncCandidateIndex(row.id);
  }

  const demIds = db
    .prepare('SELECT id FROM demands WHERE deleted_at IS NULL')
    .all() as Array<{ id: number }>;
  for (const row of demIds) {
    syncDemandIndex(row.id);
  }

  return {
    candidatesIndexed: candIds.length,
    demandsIndexed: demIds.length,
  };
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
      province TEXT DEFAULT '',
      city TEXT DEFAULT '',
      direct_unit TEXT DEFAULT '',
      job_title TEXT DEFAULT '',
      job_level TEXT DEFAULT '',
      business_field TEXT DEFAULT '',
      headcount INTEGER,
      contact_person TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      talent_cc INTEGER NOT NULL DEFAULT 0,
      talent_bsh INTEGER NOT NULL DEFAULT 0,
      talent_phd INTEGER NOT NULL DEFAULT 0,
      talent_type TEXT DEFAULT '',
      max_age INTEGER,
      min_age INTEGER,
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
      education_history TEXT DEFAULT '[]', -- JSON array of education entries
      work_experience TEXT DEFAULT '[]', -- JSON array of work experience entries
      project_experience TEXT DEFAULT '[]', -- JSON array of project experience entries
      research_experience TEXT DEFAULT '[]', -- JSON array of research experience entries
      publications TEXT DEFAULT '[]', -- JSON array of paper/publication strings
      certificates TEXT DEFAULT '[]', -- JSON array of qualification/certificate strings
      languages TEXT DEFAULT '[]', -- JSON array of language proficiency strings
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
      activity_type TEXT NOT NULL DEFAULT '跟进记录', -- 跟进记录 | 状态变更 | 截图解析 | 推荐报告 | 触达话术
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
  ensureColumn('demands', 'direct_unit', "TEXT DEFAULT ''");
  ensureColumn('demands', 'job_title', "TEXT DEFAULT ''");
  ensureColumn('demands', 'job_level', "TEXT DEFAULT ''");
  ensureColumn('demands', 'business_field', "TEXT DEFAULT ''");
  ensureColumn('demands', 'province', "TEXT DEFAULT ''");
  ensureColumn('demands', 'city', "TEXT DEFAULT ''");
  ensureColumn('demands', 'headcount', 'INTEGER');
  ensureColumn('demands', 'min_age', 'INTEGER');
  ensureColumn('demands', 'talent_type', "TEXT DEFAULT ''");
  ensureColumn('demands', 'demand_year', "TEXT DEFAULT ''");
  ensureColumn('demands', 'job_responsibilities', "TEXT DEFAULT ''");
  ensureColumn('demands', 'salary_text', "TEXT DEFAULT ''");
  ensureColumn('demands', 'hard_requirements_text', "TEXT DEFAULT ''");
  ensureColumn('candidates', 'birth_year', 'INTEGER');
  ensureColumn('candidates', 'education_history', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'work_experience', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'project_experience', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'research_experience', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'publications', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'certificates', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'languages', "TEXT DEFAULT '[]'");
  ensureColumn('candidates', 'deleted_at', 'TEXT DEFAULT NULL');
  ensureColumn('candidates', 'enrich_status', "TEXT DEFAULT ''");
  ensureColumn('candidates', 'enrich_error', "TEXT DEFAULT ''");
  ensureColumn('candidates', 'enrich_updated_at', 'TEXT DEFAULT NULL');
  ensureColumn('daily_checkins', 'maimai_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('daily_checkins', 'wechat_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('candidate_activities', 'audio_path', "TEXT DEFAULT ''");
  ensureColumn('candidate_activities', 'transcript', "TEXT DEFAULT ''");
  ensureColumn('candidate_activities', 'structured_summary', "TEXT DEFAULT ''");
  ensureColumn('candidate_activities', 'screenshots_json', "TEXT DEFAULT '[]'");
  ensureColumn('recommendations', 'interview_at', "TEXT DEFAULT ''");
  ensureColumn('recommendations', 'reject_reason', "TEXT DEFAULT ''");
  ensureColumn('recommendations', 'client_feedback', "TEXT DEFAULT ''");
  ensureColumn('recommendations', 'stage_changed_at', 'TEXT DEFAULT NULL');
  ensureColumn('recommendations', 'notes', "TEXT DEFAULT ''");

  // Backfill stage_changed_at for legacy recommendations
  db.exec(`
    UPDATE recommendations
    SET stage_changed_at = COALESCE(updated_at, created_at, datetime('now', 'localtime'))
    WHERE stage_changed_at IS NULL
  `);

  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_demands_deleted_at ON demands(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_candidates_deleted_at ON candidates(deleted_at);
    CREATE INDEX IF NOT EXISTS idx_candidates_active_status_updated ON candidates(deleted_at, status, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_demands_active_priority_updated ON demands(deleted_at, priority, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_recommendations_demand_stage ON recommendations(demand_id, stage);
    CREATE INDEX IF NOT EXISTS idx_recommendations_candidate_stage ON recommendations(candidate_id, stage);
    CREATE INDEX IF NOT EXISTS idx_activities_candidate_created ON candidate_activities(candidate_id, created_at DESC);

    -- Recommendation stage transition audit log (for accurate periodic conversion funnels)
    CREATE TABLE IF NOT EXISTS recommendation_stage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      recommendation_id INTEGER NOT NULL,
      from_stage TEXT NOT NULL DEFAULT '',
      to_stage TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (recommendation_id) REFERENCES recommendations(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_rec_stage_logs_rec_created ON recommendation_stage_logs(recommendation_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_rec_stage_logs_created ON recommendation_stage_logs(created_at DESC);

    -- LLM usage & observability logs
    CREATE TABLE IF NOT EXISTS llm_usage_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider_name TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      scene TEXT NOT NULL DEFAULT 'general',
      prompt_tokens INTEGER NOT NULL DEFAULT 0,
      completion_tokens INTEGER NOT NULL DEFAULT 0,
      total_tokens INTEGER NOT NULL DEFAULT 0,
      duration_ms INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'success',
      error_message TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );
    CREATE INDEX IF NOT EXISTS idx_llm_usage_created ON llm_usage_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_llm_usage_scene ON llm_usage_logs(scene, created_at DESC);

    -- Phase 2A: FTS5 Full-Text Search virtual tables (with Chinese 2-gram + English preprocessing)
    CREATE VIRTUAL TABLE IF NOT EXISTS candidates_fts USING fts5(
      candidate_id UNINDEXED,
      name,
      current_company,
      current_title,
      university,
      highest_degree,
      skills,
      location,
      notes,
      raw_resume_text,
      tokenize = 'unicode61'
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS demands_fts USING fts5(
      demand_id UNINDEXED,
      group_name,
      company_name,
      directions,
      requirements,
      notes,
      doc_summary,
      tokenize = 'unicode61'
    );

    -- Phase 2A: Semantic Vector Embeddings table
    CREATE TABLE IF NOT EXISTS embeddings (
      entity_type TEXT NOT NULL, -- 'candidate' | 'demand'
      entity_id INTEGER NOT NULL,
      model TEXT NOT NULL DEFAULT '',
      dims INTEGER NOT NULL DEFAULT 0,
      vector BLOB NOT NULL,
      content_hash TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      PRIMARY KEY (entity_type, entity_id)
    );

    -- Phase 2A: Background Pre-Match Alerts table
    CREATE TABLE IF NOT EXISTS match_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      candidate_id INTEGER NOT NULL,
      demand_id INTEGER NOT NULL,
      score INTEGER NOT NULL,
      reasons TEXT NOT NULL DEFAULT '[]',
      trigger_source TEXT NOT NULL DEFAULT 'candidate_created', -- 'candidate_created' | 'demand_created'
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE CASCADE,
      FOREIGN KEY (demand_id) REFERENCES demands(id) ON DELETE CASCADE,
      UNIQUE(candidate_id, demand_id)
    );

    -- Phase 2A: Daily Action Engine / Follow-up Tasks table
    CREATE TABLE IF NOT EXISTS follow_up_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      task_type TEXT NOT NULL DEFAULT 'follow_up', -- 'follow_up' | 'client_nudge' | 'interview_prep' | 'stale_demand' | 'guarantee_check' | 'custom'
      candidate_id INTEGER,
      demand_id INTEGER,
      recommendation_id INTEGER,
      due_at TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'normal', -- 'high' | 'normal' | 'low'
      status TEXT NOT NULL DEFAULT 'pending', -- 'pending' | 'done' | 'snoozed' | 'dismissed'
      note TEXT DEFAULT '',
      source_key TEXT DEFAULT NULL,
      notified_at TEXT DEFAULT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE SET NULL,
      FOREIGN KEY (demand_id) REFERENCES demands(id) ON DELETE SET NULL,
      FOREIGN KEY (recommendation_id) REFERENCES recommendations(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_match_alerts_unread ON match_alerts(is_read, created_at);
    CREATE UNIQUE INDEX IF NOT EXISTS idx_follow_up_tasks_source_key ON follow_up_tasks(source_key) WHERE source_key IS NOT NULL;
    CREATE INDEX IF NOT EXISTS idx_follow_up_tasks_status_due ON follow_up_tasks(status, due_at);
    CREATE INDEX IF NOT EXISTS idx_tasks_status_due ON follow_up_tasks(status, due_at);

    -- Phase 2C: Word Recommendation Report Templates table
    CREATE TABLE IF NOT EXISTS report_templates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      template_type TEXT NOT NULL, -- 'builtin_soe' | 'builtin_blind' | 'builtin_exec' | 'custom_docx'
      description TEXT DEFAULT '',
      file_path TEXT DEFAULT '',
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
    );

    -- One-click Extension Capture Async Enrichment Jobs (idempotency + background queue)
    CREATE TABLE IF NOT EXISTS extension_capture_jobs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      request_key TEXT NOT NULL UNIQUE,
      candidate_id INTEGER,
      action TEXT NOT NULL DEFAULT 'created', -- 'created' | 'merged'
      status TEXT NOT NULL DEFAULT 'queued', -- 'queued' | 'running' | 'done' | 'failed'
      source TEXT DEFAULT '',
      channel TEXT DEFAULT '',
      url TEXT DEFAULT '',
      page_title TEXT DEFAULT '',
      raw_text TEXT DEFAULT '',
      screenshot_paths_json TEXT DEFAULT '[]',
      prefer_vision INTEGER NOT NULL DEFAULT 0,
      provider_name TEXT DEFAULT '',
      model_name TEXT DEFAULT '',
      error_message TEXT DEFAULT '',
      duration_ms INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE SET NULL
    );
    CREATE INDEX IF NOT EXISTS idx_capture_jobs_status ON extension_capture_jobs(status, created_at);
    CREATE INDEX IF NOT EXISTS idx_capture_jobs_candidate ON extension_capture_jobs(candidate_id, id DESC);

    -- Zero-click Download Folder Watcher SHA-256 Deduplication Log
    CREATE TABLE IF NOT EXISTS ingested_download_files (
      file_hash TEXT PRIMARY KEY,
      file_name TEXT NOT NULL,
      file_path TEXT DEFAULT '',
      candidate_id INTEGER,
      status TEXT NOT NULL DEFAULT 'ingested', -- 'ingested' | 'skipped' | 'failed'
      note TEXT DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
      FOREIGN KEY (candidate_id) REFERENCES candidates(id) ON DELETE SET NULL
    );
  `);

  migratePostdocEducationEntries();
  refreshHistoricalSchoolTags();
  seedDefaultProvidersAndSettings();
  seedDefaultReportTemplates();
  ensureSearchIndexesSynced();
}

function ensureSearchIndexesSynced(): void {
  const activeCands = (
    db.prepare('SELECT COUNT(*) as c FROM candidates WHERE deleted_at IS NULL').get() as { c: number }
  ).c;
  const ftsCands = (db.prepare('SELECT COUNT(*) as c FROM candidates_fts').get() as { c: number }).c;
  const activeDems = (
    db.prepare('SELECT COUNT(*) as c FROM demands WHERE deleted_at IS NULL').get() as { c: number }
  ).c;
  const ftsDems = (db.prepare('SELECT COUNT(*) as c FROM demands_fts').get() as { c: number }).c;

  if (activeCands !== ftsCands || activeDems !== ftsDems) {
    rebuildAllSearchIndexes();
  }
}

export function migratePostdocEducationEntries(): number {
  const rows = db
    .prepare("SELECT id, education_history, work_experience FROM candidates WHERE education_history LIKE '%博士后%' OR education_history LIKE '%博后%' OR LOWER(education_history) LIKE '%postdoc%' OR LOWER(education_history) LIKE '%post-doc%' OR LOWER(education_history) LIKE '%post doc%'")
    .all() as Array<{ id: number; education_history: string; work_experience: string }>;

  let migrated = 0;
  const updateStmt = db.prepare(
    'UPDATE candidates SET education_history = ?, work_experience = ? WHERE id = ?'
  );

  runInTransaction(() => {
    for (const row of rows) {
      const eduRaw = parseExperienceArray(row.education_history);
      if (!eduRaw.some((item: any) => isPostdocDegree(item?.degree))) continue;

      const { education, postdocWork } = sanitizeEducationHistory(eduRaw);
      const existingWork = sanitizeWorkExperience(parseExperienceArray(row.work_experience));
      const mergedWork = mergeWorkExperience(existingWork, postdocWork);

      updateStmt.run(JSON.stringify(education), JSON.stringify(mergedWork), row.id);
      syncCandidateIndex(row.id);
      migrated++;
    }
  });

  return migrated;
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
    insert.run(
      'claude',
      'Anthropic Claude',
      'claude',
      'https://api.anthropic.com/v1',
      '',
      'claude-sonnet-4-20250514',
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
    ['client_nudge_days', '3'],
    ['backup_dir', ''],
    ['backup_keep_days', '14'],
    ['embedding_base_url', ''],
    ['embedding_api_key', ''],
    ['embedding_model', 'bge-m3'],
    ['asr_provider', 'auto'],
    ['asr_local_bin', ''],
    ['asr_local_model', 'small'],
    ['asr_base_url', ''],
    ['asr_api_key', ''],
    ['asr_model', 'whisper-1'],
    ['resume_parse_provider_id', ''],
    ['watch_download_enabled', 'false'],
    ['watch_download_dir', ''],
    ['watch_download_resume_only', 'true'],
  ];

  const insertSetting = db.prepare('INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)');
  for (const [k, v] of defaultSettings) {
    insertSetting.run(k, v);
  }

  // Ensure a random 32-byte hex extension pairing token exists on first boot
  const existingToken = getSetting('extension_token', '').trim();
  if (!existingToken) {
    const token = crypto.randomBytes(32).toString('hex');
    setSetting('extension_token', token);
  }
}

function seedDefaultReportTemplates(): void {
  const builtins: Array<{
    name: string;
    template_type: 'builtin_ciic' | 'builtin_soe' | 'builtin_blind' | 'builtin_exec';
    description: string;
    is_default: number;
  }> = [
    {
      name: '中智 CIIC 标准推荐候选人报告',
      template_type: 'builtin_ciic',
      description:
        '完全还原中智国际人才资源服务有限公司（CIIC）官方推荐报告版式：CIIC 抬头页眉与水印、双蓝线边框、候选人简评、个人信息、教育背景、工作履历、项目经历、论文、学术服务与荣誉奖励',
      is_default: 1,
    },
    {
      name: '央国企高层次 / 海外引才专项标准推荐表',
      template_type: 'builtin_soe',
      description:
        '突出基本信息、本硕博教育经历、QS/985/211 院校属性、海外经历年限、代表性成果、人岗契合度及候选人原始自评专区（严格遵循评述禁 AI 红线）',
      is_default: 0,
    },
    {
      name: '高管/核心社招精简盲推版',
      template_type: 'builtin_blind',
      description: '默认开启一键脱敏盲推，自动隐去姓名/联系方式/现公司名，紧凑排布突出核心履历与量化业绩',
      is_default: 0,
    },
    {
      name: '通用猎头专业推荐报告',
      template_type: 'builtin_exec',
      description: '标准中高端社招交付版式，完整覆盖候选人画像、岗位匹配分析、核心项目业绩与顾问评述',
      is_default: 0,
    },
  ];

  const existsStmt = db.prepare('SELECT id FROM report_templates WHERE template_type = ? LIMIT 1');
  const insertStmt = db.prepare(`
    INSERT INTO report_templates (name, template_type, description, file_path, is_default)
    VALUES (?, ?, ?, '', ?)
  `);

  const hadCiic = Boolean(existsStmt.get('builtin_ciic'));
  if (!hadCiic) {
    // Migrate default template to CIIC standard template on first upgrade
    db.prepare("UPDATE report_templates SET is_default = 0 WHERE template_type = 'builtin_soe'").run();
  }

  for (const tpl of builtins) {
    const found = existsStmt.get(tpl.template_type);
    if (!found) {
      insertStmt.run(tpl.name, tpl.template_type, tpl.description, tpl.is_default);
    }
  }
}

export function generateExtensionToken(): string {
  const token = crypto.randomBytes(32).toString('hex');
  setSetting('extension_token', token);
  return token;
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
