import crypto from 'node:crypto';
import {
  db,
  getSetting,
  rebuildAllSearchIndexes,
  syncCandidateIndex,
  syncDemandIndex,
  tokenizeForFts,
} from '../db/database.js';
import { callLLMJson, getActiveProvider } from './llm.js';
import { hydrateCandidateRow } from './dedup.js';
import { computeEffectiveAge } from './parser.js';
import {
  formatProjectExperienceText,
  formatResearchExperienceText,
  formatWorkExperienceText,
} from '../utils/experience.js';

export interface EmbeddingConfig {
  base_url: string;
  api_key: string;
  model: string;
}

export interface NLHardFilters {
  maxAge?: number | null;
  minDegree?: string | null;
  universityTag?: string | null;
  minOverseasYears?: number | null;
  minWorkYears?: number | null;
  maxSalary?: number | null;
  location?: string | null;
  talentType?: string | null;
}

export interface ParsedNLQuery {
  hardFilters: NLHardFilters;
  semanticQuery: string;
  mode: 'ai' | 'local_rules';
}

export interface HybridScoreEntry {
  id: number;
  hybridScore: number; // 0..100
  ftsScore: number; // 0..100
  vectorScore: number | null; // 0..100 or null
}

const DEGREE_RANK: Record<string, number> = {
  本科: 1,
  硕士: 2,
  博士: 3,
  博士后: 4,
};

const KNOWN_CITIES = [
  '北京', '上海', '深圳', '广州', '杭州', '南京', '成都', '武汉', '西安', '天津',
  '重庆', '苏州', '珠海', '雄安', '合肥', '青岛', '大连', '厦门', '长沙', '济南',
  '郑州', '沈阳', '哈尔滨', '长春', '昆明', '宁波', '无锡', '佛山', '东莞', '福州',
  '石家庄', '太原', '南昌', '贵阳', '兰州', '南宁', '海口', '香港', '澳门', '台湾',
];

export function getEmbeddingConfig(): EmbeddingConfig {
  return {
    base_url: getSetting('embedding_base_url', '').trim(),
    api_key: getSetting('embedding_api_key', '').trim(),
    model: getSetting('embedding_model', 'bge-m3').trim() || 'bge-m3',
  };
}

export function hasEmbeddingConfig(override?: Partial<EmbeddingConfig>): boolean {
  const cfg = { ...getEmbeddingConfig(), ...(override || {}) };
  return Boolean(cfg.base_url && cfg.base_url.trim() && cfg.model && cfg.model.trim());
}

export function vectorToBlob(vec: Float32Array): Uint8Array {
  return new Uint8Array(vec.buffer, vec.byteOffset, vec.byteLength);
}

export function blobToVector(blob: Uint8Array | Buffer | ArrayBufferView): Float32Array {
  const bytes = new Uint8Array(blob.buffer, blob.byteOffset, blob.byteLength);
  // Copy into aligned ArrayBuffer to avoid unaligned Float32Array offset issues
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Float32Array(copy.buffer);
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const va = a[i];
    const vb = b[i];
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (!denom || !Number.isFinite(denom)) return 0;
  return dot / denom;
}

function sha256(text: string): string {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function resolveEmbeddingEndpoint(baseUrl: string): { url: string; isOllamaNative: boolean } {
  const clean = baseUrl.trim().replace(/\/+$/, '');
  if (clean.endsWith('/api/embeddings') || clean.endsWith('/api/embed')) {
    return { url: clean, isOllamaNative: true };
  }
  if (clean.endsWith('/embeddings')) {
    return { url: clean, isOllamaNative: false };
  }
  return { url: `${clean}/embeddings`, isOllamaNative: false };
}

export async function requestEmbeddingVector(
  text: string,
  override?: Partial<EmbeddingConfig>
): Promise<{ vector: Float32Array; model: string; latencyMs: number }> {
  const cfg: EmbeddingConfig = {
    base_url: (override?.base_url !== undefined ? override.base_url : getSetting('embedding_base_url', '')).trim(),
    api_key: (override?.api_key !== undefined ? override.api_key : getSetting('embedding_api_key', '')).trim(),
    model: (override?.model !== undefined ? override.model : getSetting('embedding_model', 'bge-m3')).trim() || 'bge-m3',
  };

  if (!cfg.base_url) {
    throw new Error('未配置 Embedding Base URL');
  }

  const trimmed = String(text || '').trim().slice(0, 8000);
  if (!trimmed) {
    throw new Error('待向量化文本为空');
  }

  const { url, isOllamaNative } = resolveEmbeddingEndpoint(cfg.base_url);
  const start = Date.now();

  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (cfg.api_key) {
    headers.Authorization = `Bearer ${cfg.api_key}`;
  }

  const body = isOllamaNative
    ? { model: cfg.model, prompt: trimmed, input: trimmed }
    : { model: cfg.model, input: trimmed };

  const resp = await fetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await resp.json().catch(() => ({}))) as any;
  if (!resp.ok) {
    const errMsg = data?.error?.message || data?.error || JSON.stringify(data).slice(0, 200);
    throw new Error(`Embedding 接口调用失败 (${resp.status}): ${errMsg}`);
  }

  const rawVec: unknown =
    data?.data?.[0]?.embedding ??
    data?.embedding ??
    (Array.isArray(data?.embeddings) ? data.embeddings[0] : null);

  if (!Array.isArray(rawVec) || rawVec.length === 0) {
    throw new Error('Embedding 接口未返回有效向量数组');
  }

  const vector = Float32Array.from(rawVec.map((v: any) => Number(v) || 0));
  return { vector, model: cfg.model, latencyMs: Date.now() - start };
}

export async function generateEmbedding(
  text: string,
  override?: Partial<EmbeddingConfig>
): Promise<Float32Array | null> {
  if (!hasEmbeddingConfig(override)) return null;
  try {
    const { vector } = await requestEmbeddingVector(text, override);
    return vector;
  } catch (err: any) {
    console.warn(`[Embedding] 降级为 FTS5 本地检索：${err?.message || String(err)}`);
    return null;
  }
}

export async function testEmbeddingConnection(
  override?: Partial<EmbeddingConfig>
): Promise<{ ok: true; dims: number; latencyMs: number; model: string }> {
  const { vector, model, latencyMs } = await requestEmbeddingVector('人工智能 算电协同 液冷 博士', override);
  return { ok: true, dims: vector.length, latencyMs, model };
}

export function buildCandidateEmbeddingText(row: any): string {
  const parseArr = (raw: unknown): string[] => {
    if (Array.isArray(raw)) return raw.map(String);
    try {
      const p = JSON.parse(String(raw || '[]'));
      return Array.isArray(p) ? p.map(String) : [];
    } catch {
      return [];
    }
  };

  return [
    row.name,
    row.highest_degree,
    row.university,
    parseArr(row.school_tags).join(' '),
    row.current_company,
    row.current_title,
    row.location,
    parseArr(row.skills).join(' '),
    parseArr(row.talent_types).join(' '),
    row.summary,
    row.notes,
    formatWorkExperienceText(row.work_experience),
    formatProjectExperienceText(row.project_experience),
    formatResearchExperienceText(row.research_experience),
    parseArr(row.publications).join(' '),
    parseArr(row.certificates).join(' '),
    parseArr(row.languages).join(' '),
    String(row.raw_resume_text || '').slice(0, 3000),
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildDemandEmbeddingText(row: any): string {
  return [
    row.group_name,
    row.direct_unit,
    row.company_name,
    row.job_title,
    row.job_level,
    row.business_field,
    row.talent_type,
    row.location || [row.province, row.city].filter(Boolean).join(''),
    row.directions,
    row.requirements,
    row.school_requirement,
    row.notes,
    String(row.doc_summary || '').slice(0, 3000),
  ]
    .filter(Boolean)
    .join('\n');
}

export function storeEntityVector(
  entityType: 'candidate' | 'demand',
  entityId: number,
  vector: Float32Array,
  model = 'local',
  contentHash = ''
): void {
  db.prepare(`
    INSERT INTO embeddings (entity_type, entity_id, model, dims, vector, content_hash, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, datetime('now', 'localtime'))
    ON CONFLICT(entity_type, entity_id) DO UPDATE SET
      model = excluded.model,
      dims = excluded.dims,
      vector = excluded.vector,
      content_hash = excluded.content_hash,
      updated_at = datetime('now', 'localtime')
  `).run(entityType, entityId, model, vector.length, vectorToBlob(vector), contentHash);
}

export function getEntityVector(entityType: 'candidate' | 'demand', entityId: number): Float32Array | null {
  const row = db
    .prepare('SELECT vector FROM embeddings WHERE entity_type = ? AND entity_id = ?')
    .get(entityType, entityId) as { vector: Uint8Array } | undefined;
  if (!row?.vector) return null;
  return blobToVector(row.vector);
}

export async function upsertEntityEmbedding(
  entityType: 'candidate' | 'demand',
  entityId: number
): Promise<boolean> {
  if (!hasEmbeddingConfig()) return false;

  const row =
    entityType === 'candidate'
      ? (db.prepare('SELECT * FROM candidates WHERE id = ? AND deleted_at IS NULL').get(entityId) as any)
      : (db.prepare('SELECT * FROM demands WHERE id = ? AND deleted_at IS NULL').get(entityId) as any);

  if (!row) {
    db.prepare('DELETE FROM embeddings WHERE entity_type = ? AND entity_id = ?').run(entityType, entityId);
    return false;
  }

  const text = entityType === 'candidate' ? buildCandidateEmbeddingText(row) : buildDemandEmbeddingText(row);
  if (!text.trim()) return false;

  const cfg = getEmbeddingConfig();
  const hash = sha256(`${cfg.model}|${text}`);
  const existing = db
    .prepare('SELECT content_hash, model FROM embeddings WHERE entity_type = ? AND entity_id = ?')
    .get(entityType, entityId) as { content_hash: string; model: string } | undefined;

  if (existing && existing.content_hash === hash && existing.model === cfg.model) {
    return true;
  }

  const vec = await generateEmbedding(text, cfg);
  if (!vec) return false;

  storeEntityVector(entityType, entityId, vec, cfg.model, hash);
  return true;
}

export function scanEntityVectors(
  entityType: 'candidate' | 'demand',
  queryVector: Float32Array,
  allowedIds?: Set<number>
): Map<number, number> {
  const scores = new Map<number, number>();
  if (!queryVector || queryVector.length === 0) return scores;

  const rows = db
    .prepare('SELECT entity_id, dims, vector FROM embeddings WHERE entity_type = ?')
    .all(entityType) as Array<{ entity_id: number; dims: number; vector: Uint8Array }>;

  for (const row of rows) {
    if (allowedIds && !allowedIds.has(row.entity_id)) continue;
    if (row.dims !== queryVector.length || !row.vector) continue;
    const vec = blobToVector(row.vector);
    const sim = cosineSimilarity(queryVector, vec);
    if (sim > 0) {
      scores.set(row.entity_id, Math.max(0, Math.min(100, Math.round(sim * 100))));
    }
  }
  return scores;
}

export async function rebuildAllIndexesAndEmbeddings(): Promise<{
  ftsCandidates: number;
  ftsDemands: number;
  embeddedCandidates: number;
  embeddedDemands: number;
  embeddingEnabled: boolean;
  embeddingError?: string;
  durationMs: number;
}> {
  const start = Date.now();
  const fts = rebuildAllSearchIndexes();
  const embeddingEnabled = hasEmbeddingConfig();

  let embeddedCandidates = 0;
  let embeddedDemands = 0;
  let embeddingError: string | undefined;

  if (embeddingEnabled) {
    try {
      // Quick connectivity check first so we fail fast if Ollama/provider is offline
      await testEmbeddingConnection();

      const candIds = db
        .prepare('SELECT id FROM candidates WHERE deleted_at IS NULL')
        .all() as Array<{ id: number }>;
      for (const row of candIds) {
        if (await upsertEntityEmbedding('candidate', row.id)) embeddedCandidates++;
      }

      const demIds = db
        .prepare('SELECT id FROM demands WHERE deleted_at IS NULL')
        .all() as Array<{ id: number }>;
      for (const row of demIds) {
        if (await upsertEntityEmbedding('demand', row.id)) embeddedDemands++;
      }
    } catch (err: any) {
      embeddingError = err?.message || String(err);
    }
  }

  return {
    ftsCandidates: fts.candidatesIndexed,
    ftsDemands: fts.demandsIndexed,
    embeddedCandidates,
    embeddedDemands,
    embeddingEnabled,
    embeddingError,
    durationMs: Date.now() - start,
  };
}

/**
 * Converts a user query into a safe SQLite FTS5 MATCH expression:
 * - Supports quoted phrases `"算电协同"` -> `"算电 电协 协同"`
 * - Supports explicit boolean operators `AND`, `OR`, `NOT` (and Chinese `或` -> `OR`)
 * - Converts Chinese runs (>=3 chars) into 2-gram phrases so Chinese substring queries are accurate
 * - Leaves English/alphanumeric tokens intact
 */
export function buildFtsQuery(rawQuery: string, defaultOperator: 'AND' | 'OR' = 'OR'): string {
  const input = String(rawQuery || '').trim();
  if (!input) return '';

  // Tokenize preserving quoted phrases and boolean operators
  const parts: string[] = [];
  const tokenRe = /"([^"]+)"|“([^”]+)”|(\bAND\b|\bOR\b|\bNOT\b|或|或者|并且|且)|([^\s"“”，,、；;（）()]+)/g;
  let match: RegExpExecArray | null;

  const formatTerm = (term: string, isPhrase: boolean): string => {
    const tokenized = tokenizeForFts(term);
    if (!tokenized) return '';
    const pieces = tokenized.split(/\s+/).filter(Boolean);
    if (pieces.length === 0) return '';
    if (pieces.length === 1) return `"${pieces[0]}"`;

    if (isPhrase) {
      // Quoted phrase: require 2-grams to appear in adjacent order (ignore extra full-run token at end)
      const cnRuns = term.match(/[\u4e00-\u9fff]+/g);
      if (cnRuns && cnRuns.length === 1 && cnRuns[0] === term.trim() && term.trim().length >= 3) {
        const bigrams: string[] = [];
        const s = term.trim();
        for (let i = 0; i <= s.length - 2; i++) {
          bigrams.push(s.slice(i, i + 2));
        }
        return `"${bigrams.join(' ')}"`;
      }
      return `"${pieces.join(' ')}"`;
    }

    // For a single contiguous Chinese word >= 3 chars (e.g. 算电协同), require its 2-grams together
    if (/^[\u4e00-\u9fff]{3,}$/.test(term.trim())) {
      const s = term.trim();
      const bigrams: string[] = [];
      for (let i = 0; i <= s.length - 2; i++) {
        bigrams.push(`"${s.slice(i, i + 2)}"`);
      }
      return `(${bigrams.join(' AND ')})`;
    }

    return `(${pieces.map((p) => `"${p}"`).join(' OR ')})`;
  };

  let prevWasOperator = true;
  while ((match = tokenRe.exec(input)) !== null) {
    const quoted = match[1] || match[2];
    const op = match[3];
    const word = match[4];

    if (op) {
      const normalizedOp =
        op === '或' || op === '或者' || op === 'OR'
          ? 'OR'
          : op === '并且' || op === '且' || op === 'AND'
            ? 'AND'
            : 'NOT';
      if (!prevWasOperator) {
        parts.push(normalizedOp);
        prevWasOperator = true;
      }
      continue;
    }

    const formatted = quoted ? formatTerm(quoted, true) : formatTerm(word, false);
    if (!formatted) continue;

    if (!prevWasOperator) {
      parts.push(defaultOperator);
    }
    parts.push(formatted);
    prevWasOperator = false;
  }

  // Strip trailing dangling operator
  while (parts.length > 0 && ['AND', 'OR', 'NOT'].includes(parts[parts.length - 1])) {
    parts.pop();
  }

  return parts.join(' ');
}

function buildFallbackOrQuery(rawQuery: string): string {
  const tokens = Array.from(new Set(tokenizeForFts(rawQuery).split(/\s+/).filter(Boolean))).slice(0, 24);
  if (tokens.length === 0) return '';
  return tokens.map((t) => `"${t}"`).join(' OR ');
}

function normalizeBm25Scores(rows: Array<{ id: number; rank: number }>): Map<number, number> {
  const result = new Map<number, number>();
  if (rows.length === 0) return result;

  // SQLite bm25() returns negative scores; smaller (more negative) = better match.
  const absRanks = rows.map((r) => Math.abs(Number(r.rank) || 0));
  const maxAbs = Math.max(...absRanks, 1e-6);

  for (let i = 0; i < rows.length; i++) {
    const norm = absRanks[i] / maxAbs;
    // Scale into 35..100 so top FTS hits have strong signal
    result.set(rows[i].id, Math.round(35 + norm * 65));
  }
  return result;
}

export function searchCandidatesFts(
  rawQuery: string,
  options?: { limit?: number; defaultOperator?: 'AND' | 'OR' }
): Map<number, number> {
  const limit = options?.limit ?? 200;
  const expr = buildFtsQuery(rawQuery, options?.defaultOperator ?? 'OR');
  if (!expr) return new Map();

  const run = (q: string) =>
    db
      .prepare(
        `SELECT candidate_id as id, bm25(candidates_fts, 0.0, 2.0, 1.5, 1.5, 2.0, 1.2, 2.5, 1.0, 1.2, 0.8) as rank
         FROM candidates_fts
         WHERE candidates_fts MATCH ?
         ORDER BY rank ASC
         LIMIT ?`
      )
      .all(q, limit) as Array<{ id: number; rank: number }>;

  try {
    const rows = run(expr);
    if (rows.length > 0) return normalizeBm25Scores(rows);
    // If strict AND/phrase returned nothing, gently retry with OR tokens
    const fallback = buildFallbackOrQuery(rawQuery);
    if (fallback && fallback !== expr) {
      return normalizeBm25Scores(run(fallback));
    }
    return new Map();
  } catch {
    const fallback = buildFallbackOrQuery(rawQuery);
    if (!fallback) return new Map();
    try {
      return normalizeBm25Scores(run(fallback));
    } catch {
      return new Map();
    }
  }
}

export function searchDemandsFts(
  rawQuery: string,
  options?: { limit?: number; defaultOperator?: 'AND' | 'OR' }
): Map<number, number> {
  const limit = options?.limit ?? 200;
  const expr = buildFtsQuery(rawQuery, options?.defaultOperator ?? 'OR');
  if (!expr) return new Map();

  const run = (q: string) =>
    db
      .prepare(
        `SELECT demand_id as id, bm25(demands_fts, 0.0, 1.2, 1.8, 2.5, 1.8, 1.0, 1.2) as rank
         FROM demands_fts
         WHERE demands_fts MATCH ?
         ORDER BY rank ASC
         LIMIT ?`
      )
      .all(q, limit) as Array<{ id: number; rank: number }>;

  try {
    const rows = run(expr);
    if (rows.length > 0) return normalizeBm25Scores(rows);
    const fallback = buildFallbackOrQuery(rawQuery);
    if (fallback && fallback !== expr) {
      return normalizeBm25Scores(run(fallback));
    }
    return new Map();
  } catch {
    const fallback = buildFallbackOrQuery(rawQuery);
    if (!fallback) return new Map();
    try {
      return normalizeBm25Scores(run(fallback));
    } catch {
      return new Map();
    }
  }
}

export function fuseFtsAndVectorScores(
  ftsMap: Map<number, number>,
  vectorMap: Map<number, number>,
  allowedIds?: Set<number>
): Map<number, HybridScoreEntry> {
  const allIds = new Set<number>();
  for (const id of ftsMap.keys()) {
    if (!allowedIds || allowedIds.has(id)) allIds.add(id);
  }
  for (const id of vectorMap.keys()) {
    if (!allowedIds || allowedIds.has(id)) allIds.add(id);
  }

  const fused = new Map<number, HybridScoreEntry>();
  const hasVectors = vectorMap.size > 0;

  for (const id of allIds) {
    const ftsScore = ftsMap.get(id) ?? 0;
    const vectorScore = vectorMap.has(id) ? vectorMap.get(id)! : null;

    let hybridScore: number;
    if (hasVectors && vectorScore !== null) {
      // Blend FTS5 exact lexical signal (50%) + dense semantic vector similarity (50%)
      hybridScore = Math.round(ftsScore * 0.5 + vectorScore * 0.5);
    } else {
      hybridScore = ftsScore;
    }

    fused.set(id, { id, hybridScore, ftsScore, vectorScore });
  }

  return fused;
}

/**
 * Synchronous hybrid retrieval for matcher.ts (FTS5 BM25 + stored entity embeddings if available).
 * Zero network I/O during matching, scans 10k vectors in <15ms.
 */
export function computeHybridRecallScores(
  sourceType: 'candidate' | 'demand',
  sourceId: number | null,
  queryText: string,
  targetType: 'candidate' | 'demand',
  allowedTargetIds?: Set<number>
): Map<number, HybridScoreEntry> {
  const ftsMap =
    targetType === 'candidate'
      ? searchCandidatesFts(queryText, { limit: 500, defaultOperator: 'OR' })
      : searchDemandsFts(queryText, { limit: 500, defaultOperator: 'OR' });

  const sourceVector = sourceId ? getEntityVector(sourceType, sourceId) : null;
  const vectorMap = sourceVector ? scanEntityVectors(targetType, sourceVector, allowedTargetIds) : new Map<number, number>();

  return fuseFtsAndVectorScores(ftsMap, vectorMap, allowedTargetIds);
}

/**
 * Local deterministic regex parser for natural-language candidate search.
 * Used directly when no LLM key is configured or as fallback if LLM fails.
 */
export function parseNLQueryLocally(rawQuery: string): ParsedNLQuery {
  const q = String(rawQuery || '').trim();
  const hardFilters: NLHardFilters = {};
  let remaining = q;

  // 1. Age: e.g., 38岁以下 / 不超过40岁 / 35岁以内 / <=38岁
  const ageMatch = q.match(/(?:不超过|小于|<=|≤|小于等于)\s*(\d{2})\s*岁?|(\d{2})\s*岁(?:以下|以内|及以下)/);
  if (ageMatch) {
    hardFilters.maxAge = parseInt(ageMatch[1] || ageMatch[2], 10);
    remaining = remaining.replace(ageMatch[0], ' ');
  }

  // 2. Overseas years: e.g., 海外2年以上 / 3年以上海外 / 海外经历>=2年
  const overseasMatch =
    q.match(/海外(?:工作|科研|留学|经历|经验|年限)?\s*(?:不少于|不低于|至少|满|超过|>=|≥)?\s*(\d+(?:\.\d+)?)\s*年(?:以上|\+|及以上)?/) ||
    q.match(/(\d+(?:\.\d+)?)\s*年(?:以上|\+|及以上)?\s*海外(?:工作|科研|留学|经历|经验)?/);
  if (overseasMatch) {
    hardFilters.minOverseasYears = parseFloat(overseasMatch[1]);
    remaining = remaining.replace(overseasMatch[0], ' ');
  }

  // 3. Work years: e.g., 工作5年以上 / 5年以上工作经验 / 3年以上经验
  const workMatch =
    remaining.match(/工作(?:经验|年限)?\s*(?:不少于|不低于|至少|>=|≥)?\s*(\d+(?:\.\d+)?)\s*年(?:以上|\+|及以上)?/) ||
    remaining.match(/(\d+(?:\.\d+)?)\s*年(?:以上|\+|及以上)?\s*(?:工作|相关|产业)?经[验历]/);
  if (workMatch) {
    hardFilters.minWorkYears = parseFloat(workMatch[1]);
    remaining = remaining.replace(workMatch[0], ' ');
  }

  // 4. Max salary: e.g., 期望60万以下 / 80W以内 / 年薪不超过70万
  const salaryMatch =
    remaining.match(/(?:期望|薪资|薪酬|年薪)?\s*(?:不超过|小于|<=|≤)?\s*(\d{2,3})\s*[万wW](?:以下|以内|及以下)/) ||
    remaining.match(/(?:期望|薪资|薪酬|年薪)\s*(?:不超过|小于|<=|≤)\s*(\d{2,3})\s*[万wW]?/);
  if (salaryMatch) {
    hardFilters.maxSalary = parseInt(salaryMatch[1], 10);
    remaining = remaining.replace(salaryMatch[0], ' ');
  }

  // 5. University tag: QS50 / QS100 / QS200 / C9 / 985 / 211 / 海外高校 / 双一流
  const qsMatch = remaining.match(/qs\s*前?\s*(50|100|200)/i);
  if (qsMatch) {
    hardFilters.universityTag = `QS${qsMatch[1]}`;
    remaining = remaining.replace(qsMatch[0], ' ');
  } else if (/\bc9\b/i.test(remaining)) {
    hardFilters.universityTag = 'C9';
    remaining = remaining.replace(/\bc9\b/gi, ' ');
  } else if (/985/.test(remaining)) {
    hardFilters.universityTag = '985';
    remaining = remaining.replace(/985/g, ' ');
  } else if (/211/.test(remaining)) {
    hardFilters.universityTag = '211';
    remaining = remaining.replace(/211/g, ' ');
  } else if (/海外高校|海归|海外名校/.test(remaining)) {
    hardFilters.universityTag = '海外高校';
    remaining = remaining.replace(/海外高校|海归|海外名校/g, ' ');
  } else if (/双一流/.test(remaining)) {
    hardFilters.universityTag = '双一流';
    remaining = remaining.replace(/双一流/g, ' ');
  }

  // 6. Talent type: CC / BSH / 应届博士 / 社招
  if (/\bCC\b/i.test(remaining)) {
    hardFilters.talentType = 'CC';
    remaining = remaining.replace(/\bCC\b/gi, ' ');
  } else if (/\bBSH\b/i.test(remaining)) {
    hardFilters.talentType = 'BSH';
    remaining = remaining.replace(/\bBSH\b/gi, ' ');
  } else if (/应届博士/.test(remaining)) {
    hardFilters.talentType = '应届博士';
    remaining = remaining.replace(/应届博士/g, ' ');
  }

  // 7. Min degree: 博士后 / 博士 / 硕士 / 本科
  if (/博士后|博后/.test(remaining)) {
    hardFilters.minDegree = '博士后';
    remaining = remaining.replace(/博士后|博后/g, ' ');
  } else if (/博士|PhD/i.test(remaining)) {
    hardFilters.minDegree = '博士';
    remaining = remaining.replace(/博士|PhD/gi, ' ');
  } else if (/硕士|研究生/.test(remaining)) {
    hardFilters.minDegree = '硕士';
    remaining = remaining.replace(/硕士|研究生/g, ' ');
  } else if (/本科/.test(remaining)) {
    hardFilters.minDegree = '本科';
    remaining = remaining.replace(/本科/g, ' ');
  }

  // 8. Location (known cities)
  for (const city of KNOWN_CITIES) {
    if (remaining.includes(city)) {
      hardFilters.location = city;
      remaining = remaining.replace(new RegExp(`(?:在|意向|地点|城市)?${city}`, 'g'), ' ');
      break;
    }
  }

  // Clean remaining semantic query
  const semanticQuery = remaining
    .replace(/[、，,;；。！？!?\n]+/g, ' ')
    .replace(/(?:找|搜|查|筛|看|需要|要求|做|从事|方向|领域|背景|的人|人才|候选人|或者|以及|并且|并且做)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    hardFilters,
    semanticQuery,
    mode: 'local_rules',
  };
}

export async function parseNLQuery(rawQuery: string): Promise<ParsedNLQuery> {
  const provider = getActiveProvider('text');
  if (!provider) {
    return parseNLQueryLocally(rawQuery);
  }

  try {
    const prompt = `你是猎头人才库搜索查询解析器。请把用户的自然语言找人条件拆解为「结构化硬过滤条件 hardFilters」和「技术方向/岗位语义检索词 semanticQuery」。
严格返回合法 JSON 对象，不要输出任何额外解释：
{
  "hardFilters": {
    "maxAge": 数字或null,
    "minDegree": "本科"|"硕士"|"博士"|"博士后"|null,
    "universityTag": "QS50"|"QS100"|"QS200"|"C9"|"985"|"211"|"海外高校"|"双一流"|null,
    "minOverseasYears": 数字或null,
    "minWorkYears": 数字或null,
    "maxSalary": 数字(单位万/年)或null,
    "location": "城市名或null",
    "talentType": "CC"|"BSH"|"应届博士"|"社招"|null
  },
  "semanticQuery": "保留技术方向、研究领域、行业、公司或关键词（如：液冷 算电协同）"
}

用户输入：${rawQuery}`;

    const { data } = await callLLMJson<{ hardFilters?: NLHardFilters; semanticQuery?: string }>({
      messages: [
        { role: 'system', content: '你是精准的猎头查询解析引擎，只返回严格合法 JSON。' },
        { role: 'user', content: prompt },
      ],
      mode: 'text',
      temperature: 0.1,
      maxTokens: 512,
      scene: 'nl_search',
    });

    const hf = data?.hardFilters || {};
    const cleanedFilters: NLHardFilters = {};
    if (typeof hf.maxAge === 'number' && Number.isFinite(hf.maxAge)) cleanedFilters.maxAge = hf.maxAge;
    if (hf.minDegree && DEGREE_RANK[hf.minDegree]) cleanedFilters.minDegree = hf.minDegree;
    if (hf.universityTag && String(hf.universityTag).trim()) cleanedFilters.universityTag = String(hf.universityTag).trim();
    if (typeof hf.minOverseasYears === 'number' && Number.isFinite(hf.minOverseasYears)) {
      cleanedFilters.minOverseasYears = hf.minOverseasYears;
    }
    if (typeof hf.minWorkYears === 'number' && Number.isFinite(hf.minWorkYears)) {
      cleanedFilters.minWorkYears = hf.minWorkYears;
    }
    if (typeof hf.maxSalary === 'number' && Number.isFinite(hf.maxSalary)) cleanedFilters.maxSalary = hf.maxSalary;
    if (hf.location && String(hf.location).trim()) cleanedFilters.location = String(hf.location).trim();
    if (hf.talentType && String(hf.talentType).trim()) cleanedFilters.talentType = String(hf.talentType).trim();

    return {
      hardFilters: cleanedFilters,
      semanticQuery: String(data?.semanticQuery || '').trim(),
      mode: 'ai',
    };
  } catch {
    return parseNLQueryLocally(rawQuery);
  }
}

function matchesUniversityTag(tags: string[], requiredTag: string): boolean {
  const req = requiredTag.toUpperCase();
  if (req === 'QS50' || req === 'QS前50') return tags.includes('QS50');
  if (req === 'QS100' || req === 'QS前100') return tags.includes('QS50') || tags.includes('QS100');
  if (req === 'QS200' || req === 'QS前200') {
    return tags.includes('QS50') || tags.includes('QS100') || tags.includes('QS200');
  }
  if (req === 'C9') return tags.includes('C9');
  if (req === '985') return tags.includes('C9') || tags.includes('985');
  if (req === '211') return tags.includes('C9') || tags.includes('985') || tags.includes('211');
  return tags.some((t) => t.toUpperCase() === req || t.includes(requiredTag));
}

function computeSimpleTextOverlap(candidate: any, semanticQuery: string): number {
  const queryTokens = tokenizeForFts(semanticQuery).split(/\s+/).filter((t) => t.length >= 2);
  if (queryTokens.length === 0) return 0;

  const bag = tokenizeForFts(
    [
      candidate.name,
      candidate.current_company,
      candidate.current_title,
      candidate.university,
      Array.isArray(candidate.skills) ? candidate.skills.join(' ') : candidate.skills,
      candidate.summary,
      candidate.notes,
      formatWorkExperienceText(candidate.work_experience),
      formatProjectExperienceText(candidate.project_experience),
      formatResearchExperienceText(candidate.research_experience),
      Array.isArray(candidate.publications) ? candidate.publications.join(' ') : candidate.publications,
      Array.isArray(candidate.certificates) ? candidate.certificates.join(' ') : candidate.certificates,
      Array.isArray(candidate.languages) ? candidate.languages.join(' ') : candidate.languages,
      String(candidate.raw_resume_text || '').slice(0, 8000),
    ].join(' ')
  );

  let hits = 0;
  for (const tk of queryTokens) {
    if (bag.includes(tk)) hits++;
  }
  return Math.round((hits / queryTokens.length) * 100);
}

export async function naturalLanguageSearchCandidates(input: {
  query: string;
  hardFilters?: NLHardFilters;
  semanticQuery?: string;
  queryVectorOverride?: Float32Array;
}): Promise<{
  query: string;
  mode: 'ai' | 'local_rules';
  hardFilters: NLHardFilters;
  semanticQuery: string;
  usedVector: boolean;
  total: number;
  candidates: Array<any>;
}> {
  const rawQuery = String(input.query || '').trim();
  const parsed =
    input.hardFilters !== undefined
      ? {
          hardFilters: input.hardFilters,
          semanticQuery: input.semanticQuery !== undefined ? input.semanticQuery : rawQuery,
          mode: 'local_rules' as const,
        }
      : await parseNLQuery(rawQuery);

  const filters = parsed.hardFilters;
  const semanticQuery = parsed.semanticQuery;

  // Step 1: SQL hard filter over active candidates
  const conditions: string[] = ['c.deleted_at IS NULL'];
  const params: any[] = [];

  if (filters.minOverseasYears != null) {
    conditions.push('c.overseas_years IS NOT NULL AND c.overseas_years >= ?');
    params.push(Number(filters.minOverseasYears));
  }
  if (filters.minWorkYears != null) {
    conditions.push('c.work_years IS NOT NULL AND c.work_years >= ?');
    params.push(Number(filters.minWorkYears));
  }
  if (filters.maxSalary != null) {
    conditions.push('(c.expected_salary_min IS NULL OR c.expected_salary_min <= ?)');
    params.push(Number(filters.maxSalary));
  }
  if (filters.location) {
    conditions.push('c.location LIKE ?');
    params.push(`%${filters.location}%`);
  }
  if (filters.talentType) {
    conditions.push('c.talent_types LIKE ?');
    params.push(`%"${filters.talentType}"%`);
  }

  const sqlRows = db
    .prepare(`
      SELECT
        c.*,
        (SELECT COUNT(*) FROM recommendations r JOIN demands d ON d.id = r.demand_id WHERE r.candidate_id = c.id AND d.deleted_at IS NULL) as rec_count,
        (SELECT COUNT(*) FROM candidate_activities a WHERE a.candidate_id = c.id) as activity_count
      FROM candidates c
      WHERE ${conditions.join(' AND ')}
      ORDER BY c.updated_at DESC
    `)
    .all(...params)
    .map(hydrateCandidateRow);

  // Step 2: Refine hard filters that depend on hierarchy / dynamic birth_year age
  const filtered = sqlRows.filter((c: any) => {
    if (filters.maxAge != null) {
      const effAge = computeEffectiveAge(c.age, c.birth_year);
      if (effAge == null || effAge > Number(filters.maxAge)) return false;
    }
    if (filters.minDegree) {
      const reqRank = DEGREE_RANK[filters.minDegree] || 0;
      const candRank = DEGREE_RANK[c.highest_degree] || 0;
      if (reqRank > 0 && candRank < reqRank) return false;
    }
    if (filters.universityTag) {
      const tags: string[] = Array.isArray(c.school_tags) ? c.school_tags : [];
      if (!matchesUniversityTag(tags, filters.universityTag)) return false;
    }
    return true;
  });

  if (!semanticQuery || filtered.length === 0) {
    return {
      query: rawQuery,
      mode: parsed.mode,
      hardFilters: filters,
      semanticQuery,
      usedVector: false,
      total: filtered.length,
      candidates: filtered,
    };
  }

  // Step 3: Hybrid ranking (FTS5 BM25 + Cosine Vector Similarity + local 2-gram fallback)
  const allowedIds = new Set<number>(filtered.map((c: any) => c.id));
  const ftsMap = searchCandidatesFts(semanticQuery, { limit: 500, defaultOperator: 'OR' });
  const queryVec = input.queryVectorOverride || (await generateEmbedding(semanticQuery));
  const vectorMap = queryVec ? scanEntityVectors('candidate', queryVec, allowedIds) : new Map<number, number>();
  const fusedMap = fuseFtsAndVectorScores(ftsMap, vectorMap, allowedIds);
  const usedVector = vectorMap.size > 0;

  const scored = filtered
    .map((c: any) => {
      const entry = fusedMap.get(c.id);
      const overlap = computeSimpleTextOverlap(c, semanticQuery);
      const hybrid = entry ? Math.max(entry.hybridScore, Math.round(overlap * 0.85)) : overlap;
      return {
        ...c,
        search_score: hybrid,
        fts_score: entry?.ftsScore ?? 0,
        vector_score: entry?.vectorScore ?? null,
      };
    })
    .filter((c: any) => c.search_score > 0 || !semanticQuery);

  scored.sort((a: any, b: any) => {
    if (b.search_score !== a.search_score) return b.search_score - a.search_score;
    return String(b.updated_at || '').localeCompare(String(a.updated_at || ''));
  });

  return {
    query: rawQuery,
    mode: parsed.mode,
    hardFilters: filters,
    semanticQuery,
    usedVector,
    total: scored.length,
    candidates: scored,
  };
}

export { syncCandidateIndex, syncDemandIndex, rebuildAllSearchIndexes };
