import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { db, getSetting, syncCandidateIndex, UPLOADS_DIR } from '../db/database.js';
import { findDuplicateCandidates, mergeCandidateRecord } from './dedup.js';
import { getResumeParseProvider } from './llm.js';
import { fastMatchDemandsForCandidate, triggerPreMatchForCandidateAsync } from './matcher.js';
import { sendMacNotification } from './notifier.js';
import { extractTextFromFile, parseCandidateLocally, parseCandidateWithAI } from './parser.js';
import { inferSchoolTagsFromProfile } from './universities.js';
import { insertNewCandidate } from '../routes/candidates.js';

const SUPPORTED_EXTS = new Set(['.pdf', '.docx', '.doc']);
const MIN_FILE_BYTES = 2 * 1024;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const POLL_INTERVAL_MS = 4000;

const RESUME_NAME_RE =
  /(简历|resume|cv|curriculum|vitae|候选人|博士|求职|猎聘|boss|zhipin|linkedin|profile|个人履历)/i;
const RESUME_TEXT_SIGNAL_RE =
  /(教育经历|工作经历|项目经历|求职意向|期望薪资|Education|Work\s+Experience|Experience|Publications|Ph\.?\s*D|博士|硕士|本科|1[3-9]\d{9}|@[A-Za-z0-9.-]+\.[A-Za-z]{2,})/gi;

let fsWatcher: fs.FSWatcher | null = null;
let pollTimer: NodeJS.Timeout | null = null;
let watchingDir = '';
let watcherStartedAtMs = 0;
let lastIngestedAt: string | null = null;
let processingSet = new Set<string>();

export interface DownloadWatcherStatus {
  enabled: boolean;
  running: boolean;
  dir: string;
  resumeOnly: boolean;
  ingestedCount: number;
  lastIngestedAt: string | null;
  error: string | null;
}

let watcherError: string | null = null;

export function resolveWatchDir(configured?: string): string {
  const raw = String(configured ?? getSetting('watch_download_dir', '')).trim();
  if (!raw) return path.join(os.homedir(), 'Downloads');
  if (raw === '~') return os.homedir();
  if (raw.startsWith('~/')) return path.join(os.homedir(), raw.slice(2));
  return path.resolve(raw);
}

function sha256File(filePath: string): string {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(filePath));
  return hash.digest('hex');
}

function isLikelyResumeFileName(fileName: string): boolean {
  return RESUME_NAME_RE.test(fileName);
}

function hasResumeTextSignals(text: string): boolean {
  const matches = text.match(RESUME_TEXT_SIGNAL_RE);
  return Boolean(matches && matches.length >= 2);
}

function recordIngestedFile(entry: {
  fileHash: string;
  fileName: string;
  filePath: string;
  candidateId?: number | null;
  status: 'ingested' | 'skipped' | 'failed';
  note?: string;
}): void {
  try {
    db.prepare(`
      INSERT INTO ingested_download_files (file_hash, file_name, file_path, candidate_id, status, note)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(file_hash) DO UPDATE SET
        status = excluded.status,
        candidate_id = COALESCE(excluded.candidate_id, ingested_download_files.candidate_id),
        note = excluded.note
    `).run(
      entry.fileHash,
      entry.fileName,
      entry.filePath,
      entry.candidateId ?? null,
      entry.status,
      String(entry.note || '').slice(0, 300)
    );
  } catch {
    // ignore log failure
  }
}

export async function processDownloadedFile(filePath: string, opts?: { ignoreAgeGate?: boolean }): Promise<{
  status: 'ingested' | 'merged' | 'skipped' | 'failed';
  candidateId?: number;
  reason?: string;
}> {
  const fileName = path.basename(filePath);
  const ext = path.extname(fileName).toLowerCase();
  if (
    !SUPPORTED_EXTS.has(ext) ||
    fileName.startsWith('~$') ||
    fileName.startsWith('.') ||
    /\.(crdownload|part|download|tmp)$/i.test(fileName)
  ) {
    return { status: 'skipped', reason: '非简历格式或临时文件' };
  }

  if (processingSet.has(filePath)) return { status: 'skipped', reason: '正在处理中' };
  processingSet.add(filePath);

  try {
    if (!fs.existsSync(filePath)) return { status: 'skipped', reason: '文件不存在' };
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return { status: 'skipped', reason: '非普通文件' };
    if (stat.size < MIN_FILE_BYTES || stat.size > MAX_FILE_BYTES) {
      return { status: 'skipped', reason: '文件体积超出简历合理范围' };
    }
    if (!opts?.ignoreAgeGate && watcherStartedAtMs > 0 && stat.mtimeMs < watcherStartedAtMs - 10_000) {
      return { status: 'skipped', reason: '启用前历史文件' };
    }

    // Small settle check so partially flushed browser downloads aren't read too early
    const fileHash = sha256File(filePath);
    const seen = db
      .prepare('SELECT file_hash, status, candidate_id FROM ingested_download_files WHERE file_hash = ?')
      .get(fileHash) as { file_hash: string; status: string; candidate_id: number | null } | undefined;
    if (seen) {
      return { status: 'skipped', candidateId: seen.candidate_id ?? undefined, reason: '已处理过相同文件' };
    }

    const resumeOnly = getSetting('watch_download_resume_only', 'true') === 'true';
    const nameLooksLikeResume = isLikelyResumeFileName(fileName);

    const extracted = await extractTextFromFile(filePath, fileName);
    const text = String(extracted.text || '').trim();
    const isScannedPdf = Boolean(ext === '.pdf' && text.length < 40);

    if (resumeOnly && !nameLooksLikeResume) {
      if (isScannedPdf || !hasResumeTextSignals(text)) {
        recordIngestedFile({
          fileHash,
          fileName,
          filePath,
          status: 'skipped',
          note: '文件名及内容不像简历，已自动跳过',
        });
        return { status: 'skipped', reason: '未识别为简历' };
      }
    }

    // Copy original file into local uploads archive (never deletes/moves user download)
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    const storedName = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}${ext}`;
    const storedFullPath = path.join(UPLOADS_DIR, storedName);
    fs.copyFileSync(filePath, storedFullPath);

    const parseProvider = getResumeParseProvider();
    let parsed: Record<string, any>;
    if (text.length >= 20 && parseProvider) {
      parsed = await parseCandidateWithAI({
        text,
        fileName,
        providerId: parseProvider.id,
      });
    } else if (text.length >= 20) {
      parsed = parseCandidateLocally(text, fileName.replace(/\.[^.]+$/, ''));
    } else {
      parsed = {
        name: fileName.replace(/\.[^.]+$/, '').slice(0, 40) || '下载简历候选人',
        summary: '已自动存档扫描版 PDF 原件，请在工作台点击解析或补充关键信息',
      };
    }

    const mergedPayload: Record<string, any> = {
      ...parsed,
      raw_resume_text: text,
      resume_file_name: fileName,
      resume_stored_path: storedName,
      school_tags: inferSchoolTagsFromProfile(
        String(parsed.university || ''),
        Array.isArray(parsed.education_history) ? parsed.education_history : [],
        Array.isArray(parsed.school_tags) ? parsed.school_tags.map(String) : []
      ),
      notes: `[下载自动入库] ${fileName}`,
    };

    const dedup = findDuplicateCandidates({
      name: mergedPayload.name,
      phone: mergedPayload.phone,
      email: mergedPayload.email,
      wechat: mergedPayload.wechat,
      university: mergedPayload.university,
      current_company: mergedPayload.current_company,
    });

    let candidate: any;
    let action: 'ingested' | 'merged' = 'ingested';
    const highMatch = dedup.matches.find((m) => m.confidence === 'high');
    const uniqueSuspected =
      !highMatch && dedup.suspectedCount === 1 ? dedup.matches[0] : undefined;
    const mergeTarget = highMatch || uniqueSuspected;

    if (mergeTarget) {
      candidate = mergeCandidateRecord(mergeTarget.candidate.id, mergedPayload, {
        sourceLabel: `下载自动入库 (${fileName})`,
      });
      syncCandidateIndex(candidate.id);
      triggerPreMatchForCandidateAsync(candidate.id);
      action = 'merged';
    } else {
      candidate = insertNewCandidate(mergedPayload, `下载目录自动监听入库（原件：${fileName}）`);
      action = 'ingested';
    }

    recordIngestedFile({
      fileHash,
      fileName,
      filePath,
      candidateId: candidate.id,
      status: 'ingested',
      note: action === 'merged' ? '已自动合并更新原档案' : '已自动建档入库',
    });
    lastIngestedAt = new Date().toISOString();

    const top = fastMatchDemandsForCandidate(candidate, {
      limit: 1,
      excludeRecommended: false,
      candidateId: candidate.id,
    })[0];
    const topMsg = top ? ` · 最高匹配「${top.company_name}」${Math.round(top.score)}分` : '';
    void sendMacNotification(
      action === 'merged' ? '腿毛工作台 · 下载简历已合并' : '腿毛工作台 · 下载简历已自动入库',
      `${candidate.name}${candidate.highest_degree ? ` (${candidate.highest_degree})` : ''}${topMsg}`
    );

    console.log(`[DownloadWatcher] ${action}: ${fileName} -> candidate#${candidate.id} (${candidate.name})`);
    return { status: action, candidateId: candidate.id };
  } catch (err: any) {
    const msg = String(err?.message || '自动入库失败').slice(0, 200);
    console.warn(`[DownloadWatcher] 处理失败 ${fileName}: ${msg}`);
    try {
      const h = sha256File(filePath);
      recordIngestedFile({ fileHash: h, fileName, filePath, status: 'failed', note: msg });
    } catch {}
    return { status: 'failed', reason: msg };
  } finally {
    processingSet.delete(filePath);
  }
}

function scanDirectoryOnce(dir: string): void {
  if (!dir || !fs.existsSync(dir)) return;
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return;
  }
  for (const name of entries) {
    const ext = path.extname(name).toLowerCase();
    if (!SUPPORTED_EXTS.has(ext) || name.startsWith('~$') || name.startsWith('.')) continue;
    const full = path.join(dir, name);
    try {
      const st = fs.statSync(full);
      if (st.isFile() && st.mtimeMs >= watcherStartedAtMs - 10_000) {
        void processDownloadedFile(full);
      }
    } catch {
      // ignore transient files disappearing during download rename
    }
  }
}

export function stopDownloadWatcher(): void {
  if (fsWatcher) {
    try {
      fsWatcher.close();
    } catch {}
    fsWatcher = null;
  }
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
  watchingDir = '';
}

export function startDownloadWatcher(): DownloadWatcherStatus {
  stopDownloadWatcher();
  watcherError = null;

  const enabled = getSetting('watch_download_enabled', 'false') === 'true';
  if (!enabled) {
    return getDownloadWatcherStatus();
  }

  const targetDir = resolveWatchDir();
  if (!fs.existsSync(targetDir)) {
    watcherError = `目录不存在：${targetDir}`;
    return getDownloadWatcherStatus();
  }

  watchingDir = targetDir;
  watcherStartedAtMs = Date.now();

  try {
    fsWatcher = fs.watch(targetDir, (_eventType, filename) => {
      if (!filename) return;
      const full = path.join(targetDir, String(filename));
      setTimeout(() => {
        void processDownloadedFile(full);
      }, 800);
    });
    fsWatcher.on('error', (err) => {
      watcherError = err?.message || '监听异常';
    });
  } catch (err: any) {
    watcherError = err?.message || '无法监听该目录（请检查 macOS 文件夹访问权限）';
  }

  pollTimer = setInterval(() => {
    scanDirectoryOnce(targetDir);
  }, POLL_INTERVAL_MS);
  pollTimer.unref();

  console.log(`[DownloadWatcher] 已启动监听：${targetDir}`);
  return getDownloadWatcherStatus();
}

export function getDownloadWatcherStatus(): DownloadWatcherStatus {
  const enabled = getSetting('watch_download_enabled', 'false') === 'true';
  const dir = resolveWatchDir();
  const resumeOnly = getSetting('watch_download_resume_only', 'true') === 'true';
  let ingestedCount = 0;
  try {
    const row = db
      .prepare("SELECT COUNT(*) as c FROM ingested_download_files WHERE status = 'ingested'")
      .get() as { c: number };
    ingestedCount = Number(row?.c || 0);
  } catch {}

  return {
    enabled,
    running: Boolean(enabled && (fsWatcher || pollTimer)),
    dir,
    resumeOnly,
    ingestedCount,
    lastIngestedAt,
    error: watcherError,
  };
}
