import { Router } from 'express';
import { db, generateExtensionToken, getSetting, runInTransaction, setSetting } from '../db/database.js';
import { callSpecificProvider, ModelProvider } from '../services/llm.js';
import { sendMacNotification } from '../services/notifier.js';
import { createDatabaseBackup, getBackupStatus } from '../services/backup.js';
import {
  getEmbeddingConfig,
  rebuildAllIndexesAndEmbeddings,
  testEmbeddingConnection,
} from '../services/search.js';
import { detectAsrEnvironment, getAsrConfig } from '../services/audio.js';
import { getDownloadWatcherStatus, startDownloadWatcher } from '../services/downloadWatcher.js';
import {
  isMaskedApiKey,
  isValidHttpUrl,
  maskApiKey,
  parseBooleanInput,
  toFlag,
  toText,
} from '../utils/validate.js';

export const settingsRouter = Router();

function serializeProvider(p: ModelProvider) {
  const masked = maskApiKey(p.api_key);
  return {
    ...p,
    has_api_key: Boolean(p.api_key && p.api_key.trim()),
    api_key_masked: masked,
    api_key: masked,
  };
}

settingsRouter.get('/', (_req, res) => {
  const providers = (
    db.prepare('SELECT * FROM model_providers ORDER BY created_at ASC').all() as unknown as ModelProvider[]
  ).map(serializeProvider);

  let reminderTimes: string[] = ['09:30', '14:30', '17:30'];
  try {
    reminderTimes = JSON.parse(getSetting('reminder_times', '["09:30","14:30","17:30"]'));
  } catch {}

  const embCfg = getEmbeddingConfig();
  const asrCfg = getAsrConfig();
  const embCountRow = db
    .prepare('SELECT COUNT(*) as c FROM embeddings')
    .get() as { c: number };

  const embMasked = maskApiKey(embCfg.api_key);
  const asrMasked = maskApiKey(asrCfg.asr_api_key);

  res.json({
    providers,
    app: {
      daily_outreach_target: Number(getSetting('daily_outreach_target', '50')) || 50,
      reminder_enabled: getSetting('reminder_enabled', 'true') === 'true',
      reminder_times: reminderTimes,
      stale_demand_days: Number(getSetting('stale_demand_days', '5')) || 5,
      client_nudge_days: Number(getSetting('client_nudge_days', '3')) || 3,
      backup_dir: getSetting('backup_dir', ''),
      backup_keep_days: Number(getSetting('backup_keep_days', '14')) || 14,
      embedding_base_url: embCfg.base_url,
      embedding_model: embCfg.model,
      embedding_enabled: Boolean(embCfg.base_url && embCfg.model),
      has_embedding_api_key: Boolean(embCfg.api_key),
      embedding_api_key: embMasked,
      embedding_api_key_masked: embMasked,
      embedding_vector_count: embCountRow?.c || 0,
      asr_provider: asrCfg.asr_provider,
      asr_local_bin: asrCfg.asr_local_bin,
      asr_local_model: asrCfg.asr_local_model,
      asr_base_url: asrCfg.asr_base_url,
      asr_model: asrCfg.asr_model,
      has_asr_api_key: Boolean(asrCfg.asr_api_key),
      asr_api_key: asrMasked,
      asr_api_key_masked: asrMasked,
      resume_parse_provider_id: getSetting('resume_parse_provider_id', ''),
      watch_download_enabled: getSetting('watch_download_enabled', 'false') === 'true',
      watch_download_dir: getSetting('watch_download_dir', ''),
      watch_download_resume_only: getSetting('watch_download_resume_only', 'true') === 'true',
    },
    backup: getBackupStatus(),
    downloadWatcher: getDownloadWatcherStatus(),
  });
});

settingsRouter.get('/providers', (_req, res) => {
  const providers = (
    db.prepare('SELECT * FROM model_providers ORDER BY created_at ASC').all() as unknown as ModelProvider[]
  ).map(serializeProvider);
  res.json(providers);
});

settingsRouter.post('/providers', (req, res) => {
  const b = req.body || {};
  if (typeof b.name !== 'string' || typeof b.base_url !== 'string' || typeof b.model_name !== 'string') {
    return res.status(400).json({ error: '请填写厂商名称、Base URL 和模型名称' });
  }
  const name = b.name.trim();
  const baseUrl = b.base_url.trim();
  const modelName = b.model_name.trim();
  if (!name || !baseUrl || !modelName) {
    return res.status(400).json({ error: '请填写厂商名称、Base URL 和模型名称' });
  }
  if (!isValidHttpUrl(baseUrl)) {
    return res.status(400).json({ error: 'Base URL 必须是有效的 http(s) 地址' });
  }
  const cleanKey =
    typeof b.api_key === 'string' && !isMaskedApiKey(b.api_key) ? b.api_key.trim() : '';
  const vendor = typeof b.vendor === 'string' && b.vendor.trim() ? b.vendor.trim() : 'custom';
  const supportsVision = b.supports_vision !== undefined ? toFlag(b.supports_vision) : 1;
  const isDefaultText = toFlag(b.is_default_text);
  const isDefaultVision = toFlag(b.is_default_vision);
  const id = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  runInTransaction(() => {
    if (isDefaultText) {
      db.prepare('UPDATE model_providers SET is_default_text = 0').run();
    }
    if (isDefaultVision) {
      db.prepare('UPDATE model_providers SET is_default_vision = 0').run();
    }

    db.prepare(`
      INSERT INTO model_providers (
        id, name, vendor, base_url, api_key, model_name,
        supports_vision, enabled, is_default_text, is_default_vision
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
    `).run(
      id,
      name,
      vendor,
      baseUrl,
      cleanKey,
      modelName,
      supportsVision,
      isDefaultText,
      isDefaultVision
    );
  });

  const created = db.prepare('SELECT * FROM model_providers WHERE id = ?').get(id) as ModelProvider | undefined;
  res.status(201).json({ id, provider: created ? serializeProvider(created) : undefined });
});

settingsRouter.put('/providers/:id', (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM model_providers WHERE id = ?').get(id) as ModelProvider | undefined;
  if (!existing) return res.status(404).json({ error: '模型配置不存在' });

  const b = req.body || {};
  if (b.name !== undefined && (typeof b.name !== 'string' || !b.name.trim())) {
    return res.status(400).json({ error: '厂商名称不能为空' });
  }
  if (b.model_name !== undefined && (typeof b.model_name !== 'string' || !b.model_name.trim())) {
    return res.status(400).json({ error: '模型名称不能为空' });
  }
  if (
    b.base_url !== undefined &&
    (typeof b.base_url !== 'string' || !isValidHttpUrl(b.base_url.trim()))
  ) {
    return res.status(400).json({ error: 'Base URL 必须是有效的 http(s) 地址' });
  }
  if (b.api_key !== undefined && b.api_key !== null && typeof b.api_key !== 'string') {
    return res.status(400).json({ error: 'API Key 格式不正确' });
  }

  let nextApiKey = existing.api_key;
  let updatedNewKey = false;
  if (b.clear_api_key === true || b.api_key === null) {
    nextApiKey = '';
  } else if (typeof b.api_key === 'string' && b.api_key.trim() !== '' && !isMaskedApiKey(b.api_key)) {
    nextApiKey = b.api_key.trim();
    updatedNewKey = true;
  }

  const nextName =
    typeof b.name === 'string' && b.name.trim() !== '' ? b.name.trim() : existing.name;
  const nextBaseUrl =
    typeof b.base_url === 'string' && b.base_url.trim() !== '' ? b.base_url.trim() : existing.base_url;
  const nextModelName =
    typeof b.model_name === 'string' && b.model_name.trim() !== '' ? b.model_name.trim() : existing.model_name;

  const defaultTextFlag = b.is_default_text !== undefined ? toFlag(b.is_default_text) : undefined;
  const defaultVisionFlag = b.is_default_vision !== undefined ? toFlag(b.is_default_vision) : undefined;
  const enabledFlag = b.enabled !== undefined ? toFlag(b.enabled) : undefined;
  const promotedDefault = Boolean(defaultTextFlag || defaultVisionFlag);
  const nextEnabled =
    enabledFlag !== undefined ? enabledFlag : promotedDefault || updatedNewKey ? 1 : existing.enabled;

  runInTransaction(() => {
    if (defaultTextFlag) {
      db.prepare('UPDATE model_providers SET is_default_text = 0').run();
    }
    if (defaultVisionFlag) {
      db.prepare('UPDATE model_providers SET is_default_vision = 0').run();
    }

    db.prepare(`
      UPDATE model_providers SET
        name = ?, base_url = ?, api_key = ?, model_name = ?,
        supports_vision = ?, enabled = ?,
        is_default_text = ?, is_default_vision = ?,
        updated_at = datetime('now', 'localtime')
      WHERE id = ?
    `).run(
      nextName,
      nextBaseUrl,
      nextApiKey,
      nextModelName,
      b.supports_vision !== undefined ? toFlag(b.supports_vision) : existing.supports_vision,
      nextEnabled,
      defaultTextFlag !== undefined ? defaultTextFlag : existing.is_default_text,
      defaultVisionFlag !== undefined ? defaultVisionFlag : existing.is_default_vision,
      id
    );
  });

  const updated = db.prepare('SELECT * FROM model_providers WHERE id = ?').get(id) as ModelProvider | undefined;
  res.json({ ok: true, provider: updated ? serializeProvider(updated) : undefined });
});

settingsRouter.delete('/providers/:id', (req, res) => {
  db.prepare('DELETE FROM model_providers WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});

settingsRouter.post('/providers/:id/test', async (req, res) => {
  try {
    const id = req.params.id;
    const existing = db.prepare('SELECT * FROM model_providers WHERE id = ?').get(id) as ModelProvider | undefined;
    if (!existing) return res.status(404).json({ error: '模型配置不存在' });

    const b = req.body || {};
    if (b.base_url !== undefined && (typeof b.base_url !== 'string' || !isValidHttpUrl(b.base_url.trim()))) {
      return res.status(400).json({ ok: false, error: 'Base URL 必须是有效的 http(s) 地址' });
    }
    if (b.model_name !== undefined && typeof b.model_name !== 'string') {
      return res.status(400).json({ ok: false, error: '模型名称格式不正确' });
    }
    if (b.api_key !== undefined && b.api_key !== null && typeof b.api_key !== 'string') {
      return res.status(400).json({ ok: false, error: 'API Key 格式不正确' });
    }
    const providedKey = typeof b.api_key === 'string' ? b.api_key.trim() : '';
    const testProvider: ModelProvider = {
      ...existing,
      base_url: typeof b.base_url === 'string' && b.base_url.trim() ? b.base_url.trim() : existing.base_url,
      model_name: typeof b.model_name === 'string' && b.model_name.trim() ? b.model_name.trim() : existing.model_name,
      api_key: providedKey && !isMaskedApiKey(providedKey) ? providedKey : existing.api_key,
    };

    const result = await callSpecificProvider(testProvider, {
      messages: [{ role: 'user', content: '请只回复两个字：连通' }],
      maxTokens: 32,
      temperature: 0,
      scene: 'provider_test',
    });

    res.json({
      ok: true,
      reply: result.content.slice(0, 60),
      latencyMs: result.latencyMs,
      modelName: result.modelName,
    });
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || '连通性测试失败' });
  }
});

settingsRouter.put('/app', (req, res) => {
  const b = req.body || {};
  const updates: Array<[string, string]> = [];

  if (b.daily_outreach_target !== undefined) {
    const target = Number(b.daily_outreach_target);
    if (!Number.isFinite(target) || target <= 0) {
      return res.status(400).json({ error: '每日寻访目标必须为正整数' });
    }
    updates.push(['daily_outreach_target', String(Math.trunc(target))]);
  }
  if (b.reminder_enabled !== undefined) {
    const enabled = parseBooleanInput(b.reminder_enabled);
    if (enabled === null) return res.status(400).json({ error: '提醒开关格式不正确' });
    updates.push(['reminder_enabled', String(enabled)]);
  }
  if (b.reminder_times !== undefined) {
    if (
      !Array.isArray(b.reminder_times) ||
      !b.reminder_times.every(
        (t: unknown) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t)
      )
    ) {
      return res.status(400).json({ error: '提醒时间格式应为 HH:MM' });
    }
    updates.push(['reminder_times', JSON.stringify(b.reminder_times)]);
  }
  if (b.stale_demand_days !== undefined) {
    const days = Number(b.stale_demand_days);
    if (!Number.isFinite(days) || days <= 0) {
      return res.status(400).json({ error: '停滞天数必须为正整数' });
    }
    updates.push(['stale_demand_days', String(Math.trunc(days))]);
  }
  if (b.client_nudge_days !== undefined) {
    const days = Number(b.client_nudge_days);
    if (!Number.isFinite(days) || days <= 0) {
      return res.status(400).json({ error: '客户跟进提醒天数必须为正整数' });
    }
    updates.push(['client_nudge_days', String(Math.trunc(days))]);
  }
  if (b.backup_keep_days !== undefined) {
    const days = Number(b.backup_keep_days);
    if (!Number.isFinite(days) || days <= 0) {
      return res.status(400).json({ error: '备份保留天数必须为正整数' });
    }
    updates.push(['backup_keep_days', String(Math.trunc(days))]);
  }
  if (b.backup_dir !== undefined) updates.push(['backup_dir', toText(b.backup_dir).trim()]);
  if (b.embedding_base_url !== undefined) {
    updates.push(['embedding_base_url', toText(b.embedding_base_url).trim()]);
  }
  if (b.embedding_model !== undefined) {
    updates.push(['embedding_model', toText(b.embedding_model).trim() || 'bge-m3']);
  }
  if (b.clear_embedding_api_key === true || b.embedding_api_key === null) {
    updates.push(['embedding_api_key', '']);
  } else if (
    typeof b.embedding_api_key === 'string' &&
    b.embedding_api_key.trim() !== '' &&
    !isMaskedApiKey(b.embedding_api_key)
  ) {
    updates.push(['embedding_api_key', b.embedding_api_key.trim()]);
  }
  if (b.asr_provider !== undefined) {
    updates.push(['asr_provider', toText(b.asr_provider).trim() || 'auto']);
  }
  if (b.asr_local_bin !== undefined) {
    updates.push(['asr_local_bin', toText(b.asr_local_bin).trim()]);
  }
  if (b.asr_local_model !== undefined) {
    updates.push(['asr_local_model', toText(b.asr_local_model).trim() || 'small']);
  }
  if (b.asr_base_url !== undefined) {
    updates.push(['asr_base_url', toText(b.asr_base_url).trim()]);
  }
  if (b.asr_model !== undefined) {
    updates.push(['asr_model', toText(b.asr_model).trim() || 'whisper-1']);
  }
  if (b.clear_asr_api_key === true || b.asr_api_key === null) {
    updates.push(['asr_api_key', '']);
  } else if (
    typeof b.asr_api_key === 'string' &&
    b.asr_api_key.trim() !== '' &&
    !isMaskedApiKey(b.asr_api_key)
  ) {
    updates.push(['asr_api_key', b.asr_api_key.trim()]);
  }
  if (b.resume_parse_provider_id !== undefined) {
    updates.push(['resume_parse_provider_id', toText(b.resume_parse_provider_id).trim()]);
  }
  let touchWatcher = false;
  if (b.watch_download_enabled !== undefined) {
    const enabled = parseBooleanInput(b.watch_download_enabled);
    if (enabled === null) return res.status(400).json({ error: '下载监听开关格式不正确' });
    updates.push(['watch_download_enabled', String(enabled)]);
    touchWatcher = true;
  }
  if (b.watch_download_dir !== undefined) {
    updates.push(['watch_download_dir', toText(b.watch_download_dir).trim()]);
    touchWatcher = true;
  }
  if (b.watch_download_resume_only !== undefined) {
    const resumeOnly = parseBooleanInput(b.watch_download_resume_only);
    if (resumeOnly === null) return res.status(400).json({ error: '仅监听简历开关格式不正确' });
    updates.push(['watch_download_resume_only', String(resumeOnly)]);
  }

  runInTransaction(() => {
    for (const [k, v] of updates) setSetting(k, v);
  });
  const downloadWatcher = touchWatcher ? startDownloadWatcher() : getDownloadWatcherStatus();
  res.json({ ok: true, backup: getBackupStatus(), asr: detectAsrEnvironment(), downloadWatcher });
});

settingsRouter.get('/asr-status', (_req, res) => {
  res.json(detectAsrEnvironment());
});

settingsRouter.post('/embedding/test', async (req, res) => {
  try {
    const providedEmbKey =
      typeof req.body?.embedding_api_key === 'string' ? req.body.embedding_api_key.trim() : '';
    const result = await testEmbeddingConnection({
      base_url: req.body?.embedding_base_url !== undefined ? String(req.body.embedding_base_url) : undefined,
      api_key: providedEmbKey && !isMaskedApiKey(providedEmbKey) ? providedEmbKey : undefined,
      model: req.body?.embedding_model !== undefined ? String(req.body.embedding_model) : undefined,
    });
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ ok: false, error: err.message || 'Embedding 连通性测试失败' });
  }
});

settingsRouter.post('/search/rebuild', async (_req, res) => {
  try {
    const result = await rebuildAllIndexesAndEmbeddings();
    res.json({ ok: true, ...result });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message || '重建全文与向量索引失败' });
  }
});

function getLocalApiBase(): string {
  const port = Number(process.env.PORT) || 3888;
  return `http://127.0.0.1:${port}`;
}

settingsRouter.get('/extension-token', (_req, res) => {
  let token = getSetting('extension_token', '').trim();
  if (!token) {
    token = generateExtensionToken();
  }
  res.json({
    token,
    apiBase: getLocalApiBase(),
  });
});

settingsRouter.post('/extension-token/regenerate', (_req, res) => {
  const token = generateExtensionToken();
  res.json({
    token,
    apiBase: getLocalApiBase(),
  });
});

settingsRouter.post('/backup', (req, res) => {
  try {
    const customDir = typeof req.body?.backup_dir === 'string' ? req.body.backup_dir : undefined;
    const result = createDatabaseBackup({ backupDir: customDir, force: true });
    res.json({
      ok: true,
      ...result,
      status: getBackupStatus(),
    });
  } catch (err: any) {
    res.status(500).json({ ok: false, error: err.message || '数据库备份失败' });
  }
});

settingsRouter.get('/llm-usage', (req, res) => {
  const rawDays = Number(req.query.days ?? 30);
  const days = Number.isFinite(rawDays) ? Math.min(365, Math.max(1, Math.trunc(rawDays))) : 30;
  const modifier = `-${days} days`;

  const summaryRow = db
    .prepare(`
      SELECT
        COUNT(*) as total_calls,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_calls,
        SUM(CASE WHEN status != 'success' THEN 1 ELSE 0 END) as error_calls,
        COALESCE(SUM(prompt_tokens), 0) as total_prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) as total_completion_tokens,
        COALESCE(SUM(total_tokens), 0) as total_tokens,
        COALESCE(AVG(duration_ms), 0) as avg_duration_ms
      FROM llm_usage_logs
      WHERE created_at >= datetime('now', 'localtime', ?)
    `)
    .get(modifier) as any;

  const totalCalls = Number(summaryRow?.total_calls || 0);
  const successCalls = Number(summaryRow?.success_calls || 0);
  const errorCalls = Number(summaryRow?.error_calls || 0);
  const successRate = totalCalls > 0 ? Math.round((successCalls / totalCalls) * 1000) / 10 : 100;

  const byModel = db
    .prepare(`
      SELECT
        provider_name,
        model,
        COUNT(*) as calls,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_calls,
        COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) as completion_tokens,
        COALESCE(SUM(total_tokens), 0) as total_tokens,
        ROUND(COALESCE(AVG(duration_ms), 0)) as avg_duration_ms
      FROM llm_usage_logs
      WHERE created_at >= datetime('now', 'localtime', ?)
      GROUP BY provider_name, model
      ORDER BY total_tokens DESC, calls DESC
    `)
    .all(modifier);

  const byScene = db
    .prepare(`
      SELECT
        scene,
        COUNT(*) as calls,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_calls,
        COALESCE(SUM(prompt_tokens), 0) as prompt_tokens,
        COALESCE(SUM(completion_tokens), 0) as completion_tokens,
        COALESCE(SUM(total_tokens), 0) as total_tokens,
        ROUND(COALESCE(AVG(duration_ms), 0)) as avg_duration_ms
      FROM llm_usage_logs
      WHERE created_at >= datetime('now', 'localtime', ?)
      GROUP BY scene
      ORDER BY calls DESC, total_tokens DESC
    `)
    .all(modifier);

  const daily = db
    .prepare(`
      SELECT
        substr(created_at, 1, 10) as date,
        COUNT(*) as calls,
        SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as success_calls,
        COALESCE(SUM(total_tokens), 0) as total_tokens
      FROM llm_usage_logs
      WHERE created_at >= datetime('now', 'localtime', ?)
      GROUP BY substr(created_at, 1, 10)
      ORDER BY date ASC
    `)
    .all(modifier);

  res.json({
    days,
    summary: {
      totalCalls,
      successCalls,
      errorCalls,
      successRate,
      totalPromptTokens: Number(summaryRow?.total_prompt_tokens || 0),
      totalCompletionTokens: Number(summaryRow?.total_completion_tokens || 0),
      totalTokens: Number(summaryRow?.total_tokens || 0),
      avgDurationMs: Math.round(Number(summaryRow?.avg_duration_ms || 0)),
    },
    byModel,
    byScene,
    daily,
  });
});

settingsRouter.post('/test-notification', async (_req, res) => {
  const sent = await sendMacNotification(
    '腿毛工作台 · 提醒测试',
    'macOS 原生桌面提醒已就绪，每日将按时提醒您完成 50 条寻访记录！'
  );
  res.json({ ok: sent });
});
