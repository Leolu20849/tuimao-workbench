import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate DB before importing server modules
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-ext-extract-test-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { initDatabase, db, getSetting, DB_PATH } = await import('../dist/db/database.js');
const { createApp } = await import('../dist/app.js');

// Hard safety guard: never touch the real workbench.db in tests
assert.ok(
  path.resolve(DB_PATH).startsWith(path.resolve(tmpDir) + path.sep),
  `Test DB must be isolated under tmpDir, got: ${DB_PATH}`
);

initDatabase();

// Ensure no live LLM keys in this unit test DB so deterministic fallback / validation runs locally
db.prepare("UPDATE model_providers SET api_key = '', enabled = 0").run();

const token = getSetting('extension_token', '');
assert.ok(token.length >= 16, 'extension_token should be initialized');

const app = createApp();
const server = await new Promise((resolve) => {
  const s = app.listen(0, '127.0.0.1', () => resolve(s));
});
const { port } = server.address();
const baseUrl = `http://127.0.0.1:${port}`;

test.after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('POST /api/extension/extract parses text preview without writing to candidates table', async () => {
  const beforeCount = db.prepare('SELECT COUNT(*) as c FROM candidates').get().c;

  const resp = await fetch(`${baseUrl}/api/extension/extract`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Workbench-Token': token,
    },
    body: JSON.stringify({
      mode: 'text',
      url: 'https://people.ethz.ch/~lin',
      pageTitle: '林致远 - ETH Zurich',
      source: 'ETH Zurich',
      raw_text: '姓名：林致远\n博士，清华大学与ETH Zurich，人工智能与算力调度方向，电话13911112222',
    }),
  });

  assert.equal(resp.status, 200);
  const json = await resp.json();
  assert.equal(json.usedAI, false);
  assert.ok(json.warning);
  assert.equal(json.extracted.name, '林致远');
  assert.equal(json.extracted.highest_degree, '博士');
  assert.ok(json.radar && typeof json.radar.status === 'string');

  const afterCount = db.prepare('SELECT COUNT(*) as c FROM candidates').get().c;
  assert.equal(afterCount, beforeCount, '/api/extension/extract must NOT mutate candidates table');
});

test('POST /api/extension/extract rejects screenshot mode when no vision provider is configured and OCR finds no text', async () => {
  const resp = await fetch(`${baseUrl}/api/extension/extract`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Workbench-Token': token,
    },
    body: JSON.stringify({
      mode: 'screenshot',
      imageDataUrls: ['data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='],
    }),
  });

  assert.equal(resp.status, 400);
  const json = await resp.json();
  assert.ok(String(json.error || '').includes('视觉'));
});

test('macOcr service executes native Apple Vision binary cleanly on darwin', async () => {
  const { isMacOcrAvailable, ocrDataUrlsWithMacVision } = await import('../dist/services/macOcr.js');
  if (process.platform === 'darwin') {
    assert.equal(isMacOcrAvailable(), true, 'mac-ocr native binary should be compiled and executable');
    const tinyBlank = await ocrDataUrlsWithMacVision([
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
    ]);
    assert.equal(tinyBlank.ok, false);
    assert.equal(tinyBlank.text, '');
  }
});

test('POST /api/extension/capture in text mode prefers parsedBase over stale client form fields', async () => {
  const resp = await fetch(`${baseUrl}/api/extension/capture`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Workbench-Token': token,
    },
    body: JSON.stringify({
      mode: 'text',
      onDuplicate: 'create',
      autoCheckin: false,
      raw_text: '姓名：陈思琪\n博士，上海交通大学，13888889999，人工智能方向',
      data: {
        name: '前端误抓脏名字',
        location: '上海',
      },
    }),
  });

  assert.equal(resp.status, 201);
  const json = await resp.json();
  // parsedBase extracted "陈思琪" and must win over stale frontend heuristic "前端误抓脏名字"
  assert.equal(json.candidate.name, '陈思琪');
  // Fields not extracted by parsedBase can still be backfilled by inputData
  assert.equal(json.candidate.location, '上海');
});
