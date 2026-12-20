import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate workspace data directory before loading server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-settings-reg-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');
const { getActiveProvider } = await import('../dist/services/llm.js');

initDatabase();

const app = createApp(0);
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const BASE = `http://127.0.0.1:${port}`;

async function apiFetch(urlPath, opts = {}) {
  const res = await fetch(`${BASE}${urlPath}`, {
    ...opts,
    headers: {
      'X-Workbench-Client': 'local-ui',
      ...(opts.headers || {}),
    },
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

test.after(() => {
  server.close();
  try {
    db.close();
  } catch {}
  try {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  } catch {}
});

test('Settings-1: 修改模型名/BaseURL/默认状态时不传或传掩码 api_key 必须 100% 保留原密钥', async () => {
  const originalKey = 'sk-minimax-real-secret-token-2026-abcd';

  // 1. Save real API key on MiniMax CN
  const saveRes = await apiFetch('/api/settings/providers/minimax-cn', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      api_key: originalKey,
      model_name: 'MiniMax-M4',
      base_url: 'https://api.minimaxi.com/v1',
      is_default_text: 1,
    }),
  });
  assert.equal(saveRes.status, 200);
  assert.equal(saveRes.json.ok, true);
  assert.equal(saveRes.json.provider.has_api_key, true);
  assert.equal(saveRes.json.provider.api_key_masked, 'sk-****abcd');
  assert.ok(!JSON.stringify(saveRes.json).includes(originalKey));

  // 2. Verify GET /api/settings/providers masks api_key and exposes has_api_key + api_key_masked
  const listRes = await apiFetch('/api/settings/providers');
  assert.equal(listRes.status, 200);
  const mm = listRes.json.find((p) => p.id === 'minimax-cn');
  assert.ok(mm, 'minimax-cn should exist');
  assert.equal(mm.has_api_key, true);
  assert.equal(mm.api_key_masked, 'sk-****abcd');
  assert.equal(mm.api_key, 'sk-****abcd');
  assert.ok(!JSON.stringify(listRes.json).includes(originalKey));

  // 3. Update model_name & base_url WITHOUT sending api_key
  const updateNoKey = await apiFetch('/api/settings/providers/minimax-cn', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model_name: 'MiniMax-M2.5-highspeed',
      base_url: 'https://api.minimaxi.com/v1',
      is_default_vision: 1,
    }),
  });
  assert.equal(updateNoKey.status, 200);
  assert.equal(updateNoKey.json.provider.model_name, 'MiniMax-M2.5-highspeed');
  assert.equal(updateNoKey.json.provider.has_api_key, true);

  let row = db.prepare("SELECT api_key, model_name, enabled, is_default_vision FROM model_providers WHERE id = 'minimax-cn'").get();
  assert.equal(row.api_key, originalKey);
  assert.equal(row.model_name, 'MiniMax-M2.5-highspeed');
  assert.equal(row.enabled, 1);
  assert.equal(row.is_default_vision, 1);

  // 4. Update with empty string, whitespace, and masked api_key variants
  for (const bogusKey of ['', '   ', 'sk-****abcd', 'sk-••••abcd', '****']) {
    const r = await apiFetch('/api/settings/providers/minimax-cn', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: bogusKey,
        model_name: 'MiniMax-M4',
      }),
    });
    assert.equal(r.status, 200);
    row = db.prepare("SELECT api_key FROM model_providers WHERE id = 'minimax-cn'").get();
    assert.equal(row.api_key, originalKey, `api_key must not be overwritten by ${JSON.stringify(bogusKey)}`);
  }

  // 5. Switching default text to a previously disabled provider (with key) auto-enables it
  const dsKey = 'sk-deepseek-key-9999';
  await apiFetch('/api/settings/providers/deepseek', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ api_key: dsKey, enabled: 0 }),
  });
  await apiFetch('/api/settings/providers/deepseek', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_default_text: 1 }),
  });
  const activeText = getActiveProvider('text');
  assert.equal(activeText?.id, 'deepseek');
  assert.equal(activeText?.api_key, dsKey);

  // Switch back to minimax-cn without resending key -> still intact & active
  await apiFetch('/api/settings/providers/minimax-cn', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ is_default_text: 1 }),
  });
  const activeAfterSwitchBack = getActiveProvider('text');
  assert.equal(activeAfterSwitchBack?.id, 'minimax-cn');
  assert.equal(activeAfterSwitchBack?.api_key, originalKey);

  // 6. Explicit clear_api_key works cleanly
  const clearRes = await apiFetch('/api/settings/providers/deepseek', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clear_api_key: true }),
  });
  assert.equal(clearRes.status, 200);
  assert.equal(clearRes.json.provider.has_api_key, false);
  const dsRow = db.prepare("SELECT api_key FROM model_providers WHERE id = 'deepseek'").get();
  assert.equal(dsRow.api_key, '');
});

test('Settings-2: 默认预设含 MiniMax/DeepSeek/Qwen/OpenAI/Claude 且支持创建自定义模型', async () => {
  const listRes = await apiFetch('/api/settings/providers');
  assert.equal(listRes.status, 200);
  const vendors = new Set(listRes.json.map((p) => p.vendor));
  for (const v of ['minimax', 'deepseek', 'qwen', 'openai', 'claude']) {
    assert.ok(vendors.has(v), `default presets should include vendor ${v}`);
  }

  const createRes = await apiFetch('/api/settings/providers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '自建中转站',
      vendor: 'custom',
      base_url: 'https://relay.example.com/v1',
      model_name: 'MiniMax-M4',
      api_key: 'sk-relay-secret-7788',
      is_default_text: true,
    }),
  });
  assert.equal(createRes.status, 201);
  assert.ok(createRes.json.id.startsWith('custom-'));
  assert.equal(createRes.json.provider.has_api_key, true);
  assert.equal(createRes.json.provider.api_key_masked, 'sk-****7788');
  assert.equal(createRes.json.provider.is_default_text, 1);

  // Clean up custom provider
  const delRes = await apiFetch(`/api/settings/providers/${createRes.json.id}`, { method: 'DELETE' });
  assert.equal(delRes.status, 200);
});

test('Settings-3: 未配置 Embedding 模型时设置接口、索引重建与自然语言检索零报错优雅降级', async () => {
  // Ensure no embedding config and no LLM key so search stays strictly local
  db.prepare("UPDATE model_providers SET api_key = ''").run();
  const clearEmbRes = await apiFetch('/api/settings/app', {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      embedding_base_url: '',
      clear_embedding_api_key: true,
    }),
  });
  assert.equal(clearEmbRes.status, 200);

  // Seed one candidate & one demand so FTS5 search has data
  await apiFetch('/api/candidates', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: '张算力',
      highest_degree: '博士',
      university: '清华大学',
      skills: ['液冷', '算电协同', 'GPU集群'],
      location: '北京',
      age: 34,
      work_years: 6,
    }),
  });
  await apiFetch('/api/demands', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      company_name: '国家算力研究院',
      directions: '算电协同 / 液冷架构师',
      requirements: '博士，熟悉GPU集群与液冷系统',
      location: '北京',
    }),
  });

  // 1. GET /api/settings reports embedding_enabled = false cleanly
  const settingsRes = await apiFetch('/api/settings');
  assert.equal(settingsRes.status, 200);
  assert.equal(settingsRes.json.app.embedding_enabled, false);
  assert.equal(settingsRes.json.app.has_embedding_api_key, false);

  // 2. Rebuild index without Embedding succeeds with FTS5 only and no error
  const rebuildRes = await apiFetch('/api/settings/search/rebuild', { method: 'POST' });
  assert.equal(rebuildRes.status, 200);
  assert.equal(rebuildRes.json.ok, true);
  assert.equal(rebuildRes.json.embeddingEnabled, false);
  assert.equal(rebuildRes.json.embeddingError, undefined);
  assert.ok(rebuildRes.json.ftsCandidates >= 1);
  assert.ok(rebuildRes.json.ftsDemands >= 1);

  // 3. Natural language search degrades gracefully to FTS5 without vector
  const nlRes = await apiFetch('/api/candidates/nl-search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: '北京 液冷 博士' }),
  });
  assert.equal(nlRes.status, 200);
  assert.equal(nlRes.json.usedVector, false);
  assert.ok(nlRes.json.total >= 1);
  assert.equal(nlRes.json.candidates[0].name, '张算力');
});
