import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tuimao-minimax-thinking-'));
process.env.WORKBENCH_DATA_DIR = tmpDir;

const { db, initDatabase } = await import('../dist/db/database.js');
const {
  isMiniMaxProvider,
  getMiniMaxThinkingParamCandidates,
  buildOpenAICompatibleRequestBody,
  stripThinkTags,
  resolveMaxTokens,
  callSpecificProvider,
  callLLMStream,
} = await import('../dist/services/llm.js');
const { buildOutreachPrompt, buildReportPrompt } = await import('../dist/services/matcher.js');

initDatabase();

test.after(() => {
  try {
    db.close();
  } catch {}
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('MiniMax-1: 精准识别 MiniMax Provider 并按模型构造关闭/抑制思考参数，非 MiniMax 模型不受影响', () => {
  // Detection across vendor / id / name / base_url / model_name
  assert.equal(isMiniMaxProvider({ vendor: 'minimax', id: 'p1', name: 'A', base_url: 'https://x.com/v1', model_name: 'foo' }), true);
  assert.equal(isMiniMaxProvider({ vendor: 'custom', id: 'minimax-cn', name: 'A', base_url: 'https://x.com/v1', model_name: 'foo' }), true);
  assert.equal(isMiniMaxProvider({ vendor: 'custom', id: 'p2', name: '我的MiniMax中转', base_url: 'https://x.com/v1', model_name: 'foo' }), true);
  assert.equal(isMiniMaxProvider({ vendor: 'custom', id: 'p3', name: 'Relay', base_url: 'https://api.minimaxi.com/v1', model_name: 'foo' }), true);
  assert.equal(isMiniMaxProvider({ vendor: 'custom', id: 'p4', name: 'Relay', base_url: 'https://relay.example.com/v1', model_name: 'MiniMax-M4' }), true);

  // Non-MiniMax providers must NOT be matched
  const nonMiniMax = [
    { vendor: 'openai', id: 'openai', name: 'OpenAI', base_url: 'https://api.openai.com/v1', model_name: 'gpt-4o-mini' },
    { vendor: 'deepseek', id: 'deepseek', name: 'DeepSeek', base_url: 'https://api.deepseek.com/v1', model_name: 'deepseek-chat' },
    { vendor: 'qwen', id: 'qwen', name: '通义千问', base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model_name: 'qwen-max' },
    { vendor: 'gemini', id: 'gemini', name: 'Gemini', base_url: 'https://generativelanguage.googleapis.com/v1beta/openai', model_name: 'gemini-2.5-flash' },
    { vendor: 'claude', id: 'claude', name: 'Anthropic Claude', base_url: 'https://api.anthropic.com/v1', model_name: 'claude-sonnet-4' },
  ];
  for (const p of nonMiniMax) {
    assert.equal(isMiniMaxProvider(p), false, `${p.id} should not match MiniMax`);
    assert.deepEqual(getMiniMaxThinkingParamCandidates(p, 'openai'), [{}]);
    assert.deepEqual(getMiniMaxThinkingParamCandidates(p, 'anthropic'), [{}]);
    const body = buildOpenAICompatibleRequestBody(p, {
      messages: [{ role: 'user', content: 'hi' }],
      temperature: 0,
      maxTokens: 2048,
    });
    assert.equal(body.reasoning_effort, undefined);
    assert.equal(body.thinking, undefined);
    assert.equal(body.temperature, 0);
  }

  // MiniMax-M4 OpenAI-compatible candidate order
  const m4Provider = {
    vendor: 'minimax',
    id: 'minimax-cn',
    name: 'MiniMax（国内站）',
    base_url: 'https://api.minimaxi.com/v1',
    model_name: 'MiniMax-M4',
  };
  assert.deepEqual(getMiniMaxThinkingParamCandidates(m4Provider, 'openai'), [
    { reasoning_effort: 'minimal' },
    { reasoning_effort: 'low' },
    {},
  ]);
  assert.deepEqual(getMiniMaxThinkingParamCandidates(m4Provider, 'anthropic'), [
    { output_config: { effort: 'low' } },
    {},
  ]);

  const m4Body = buildOpenAICompatibleRequestBody(
    m4Provider,
    { messages: [{ role: 'user', content: 'hi' }], temperature: 0, maxTokens: 4096 },
    getMiniMaxThinkingParamCandidates(m4Provider, 'openai')[0]
  );
  assert.equal(m4Body.reasoning_effort, 'minimal');
  assert.equal(m4Body.temperature, 0.01);
  assert.equal(m4Body.max_tokens, 4096);

  // MiniMax-M2.5 OpenAI-compatible candidate order
  const m25Provider = { ...m4Provider, model_name: 'MiniMax-M2.5' };
  assert.deepEqual(getMiniMaxThinkingParamCandidates(m25Provider, 'openai'), [
    { thinking: { type: 'disabled' } },
    { reasoning_effort: 'minimal' },
    { reasoning_effort: 'low' },
    {},
  ]);

  // MiniMax-M2.7 OpenAI-compatible candidate order
  const m27Provider = { ...m4Provider, model_name: 'MiniMax-M2.7' };
  assert.deepEqual(getMiniMaxThinkingParamCandidates(m27Provider, 'openai'), [
    { reasoning_effort: 'low' },
    { thinking: { type: 'disabled' } },
    {},
  ]);

  // max_tokens safety clamping
  assert.equal(resolveMaxTokens(undefined, 4096), 4096);
  assert.equal(resolveMaxTokens(32, 4096), 32);
  assert.equal(resolveMaxTokens(999999, 4096), 16384);
  assert.equal(resolveMaxTokens(-10, 4096), 4096);

  // stripThinkTags handles closed, uppercase, and unclosed truncated tags
  assert.equal(stripThinkTags('<think>internal</think>\n你好'), '你好');
  assert.equal(stripThinkTags('<THINK>internal</THINK>结果'), '结果');
  assert.equal(stripThinkTags('<think>truncated without closing tag'), '');
});

test('MiniMax-2: 端点返回 400 不兼容关闭思考参数时自动降级重试（非流式 + 流式 + Anthropic），非 MiniMax 不误重试', async () => {
  const receivedOpenAIBodies = [];
  let rejectAllThinkingParams = false;

  const mockServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => {
      raw += c;
    });
    req.on('end', () => {
      const parsed = JSON.parse(raw || '{}');

      if (req.url === '/anthropic/v1/messages') {
        if (parsed.output_config || parsed.thinking) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: 'unsupported output_config' } }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            content: [{ type: 'text', text: '<think>brief</think>Anthropic 降级成功' }],
            usage: { input_tokens: 20, output_tokens: 10 },
          })
        );
        return;
      }

      receivedOpenAIBodies.push(parsed);

      if (parsed.model === 'gpt-4o-mini') {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'bad request on openai' } }));
        return;
      }

      // Reject 'minimal' or any thinking param depending on mode
      if (rejectAllThinkingParams && (parsed.thinking || parsed.reasoning_effort)) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'unsupported extra param' } }));
        return;
      }
      if (!rejectAllThinkingParams && (parsed.thinking || parsed.reasoning_effort === 'minimal')) {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: { message: 'reasoning_effort minimal not supported on this proxy' } }));
        return;
      }

      if (parsed.stream) {
        res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { reasoning_content: 'hidden thought' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '<think>leak</think>您好，' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '这是一段干净的破冰话术。' } }] })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          choices: [{ message: { content: '<think>short</think>降级后成功返回正文' } }],
          usage: { prompt_tokens: 100, completion_tokens: 25, total_tokens: 125 },
        })
      );
    });
  });

  await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
  const { port } = mockServer.address();
  const baseUrl = `http://127.0.0.1:${port}/v1`;

  try {
    // 1) MiniMax-M4: minimal -> 400 -> auto downgrade to low -> 200
    receivedOpenAIBodies.length = 0;
    rejectAllThinkingParams = false;
    const m4Res = await callSpecificProvider(
      {
        id: 'minimax-cn',
        name: 'MiniMax（国内站）',
        vendor: 'minimax',
        base_url: baseUrl,
        api_key: 'test-key-not-real',
        model_name: 'MiniMax-M4',
        supports_vision: 1,
        enabled: 1,
        is_default_text: 1,
        is_default_vision: 1,
        extra_headers: '{}',
      },
      {
        messages: [{ role: 'user', content: '生成破冰话术' }],
        scene: 'outreach',
        retryDelaysMs: [],
      }
    );
    assert.equal(m4Res.content, '降级后成功返回正文');
    assert.equal(receivedOpenAIBodies.length, 2);
    assert.equal(receivedOpenAIBodies[0].reasoning_effort, 'minimal');
    assert.equal(receivedOpenAIBodies[1].reasoning_effort, 'low');

    // 2) MiniMax-M2.5 on strict proxy that rejects ALL extra thinking params -> downgrades to {} -> 200
    receivedOpenAIBodies.length = 0;
    rejectAllThinkingParams = true;
    const m25Res = await callSpecificProvider(
      {
        id: 'minimax-relay',
        name: 'MiniMax 中转',
        vendor: 'minimax',
        base_url: baseUrl,
        api_key: 'test-key-not-real',
        model_name: 'MiniMax-M2.5',
        supports_vision: 1,
        enabled: 1,
        is_default_text: 0,
        is_default_vision: 0,
        extra_headers: '{}',
      },
      {
        messages: [{ role: 'user', content: 'hello' }],
        scene: 'outreach',
        retryDelaysMs: [],
      }
    );
    assert.equal(m25Res.content, '降级后成功返回正文');
    assert.equal(receivedOpenAIBodies.length, 4);
    assert.deepEqual(receivedOpenAIBodies[0].thinking, { type: 'disabled' });
    assert.equal(receivedOpenAIBodies[1].reasoning_effort, 'minimal');
    assert.equal(receivedOpenAIBodies[2].reasoning_effort, 'low');
    assert.equal(receivedOpenAIBodies[3].thinking, undefined);
    assert.equal(receivedOpenAIBodies[3].reasoning_effort, undefined);

    // 3) Streaming callLLMStream with 400 downgrade + <think> & reasoning_content filtering
    receivedOpenAIBodies.length = 0;
    rejectAllThinkingParams = false;
    db.prepare(`
      UPDATE model_providers
      SET base_url = ?, api_key = ?, model_name = 'MiniMax-M4', enabled = 1, is_default_text = 1
      WHERE id = 'minimax-cn'
    `).run(baseUrl, 'test-key-not-real');

    let streamed = '';
    let thinkingHits = 0;
    const streamRes = await callLLMStream({
      messages: [{ role: 'user', content: '流式破冰话术' }],
      providerId: 'minimax-cn',
      scene: 'outreach',
      onThinking: () => {
        thinkingHits++;
      },
      onChunk: (chunk) => {
        streamed += chunk;
      },
    });
    assert.equal(streamRes.content, '您好，这是一段干净的破冰话术。');
    assert.equal(streamed, '您好，这是一段干净的破冰话术。');
    assert.ok(!streamed.includes('<think>') && !streamed.includes('hidden thought'));
    assert.ok(thinkingHits >= 1);
    assert.equal(receivedOpenAIBodies.length, 2);
    assert.equal(receivedOpenAIBodies[0].reasoning_effort, 'minimal');
    assert.equal(receivedOpenAIBodies[1].reasoning_effort, 'low');

    // 4) MiniMax Anthropic-compatible endpoint 400 downgrade
    const anthRes = await callSpecificProvider(
      {
        id: 'minimax-anth',
        name: 'MiniMax Anthropic',
        vendor: 'claude',
        base_url: `http://127.0.0.1:${port}/anthropic/v1`,
        api_key: 'test-key-not-real',
        model_name: 'MiniMax-M4',
        supports_vision: 1,
        enabled: 1,
        is_default_text: 0,
        is_default_vision: 0,
        extra_headers: '{}',
      },
      {
        messages: [{ role: 'user', content: 'hi' }],
        scene: 'outreach',
        retryDelaysMs: [],
      }
    );
    assert.equal(anthRes.content, 'Anthropic 降级成功');

    // 5) Non-MiniMax provider: no MiniMax params injected & no parameter-fallback retry on 400
    receivedOpenAIBodies.length = 0;
    await assert.rejects(
      () =>
        callSpecificProvider(
          {
            id: 'openai',
            name: 'OpenAI',
            vendor: 'openai',
            base_url: baseUrl,
            api_key: 'test-key-not-real',
            model_name: 'gpt-4o-mini',
            supports_vision: 1,
            enabled: 1,
            is_default_text: 0,
            is_default_vision: 0,
            extra_headers: '{}',
          },
          {
            messages: [{ role: 'user', content: 'hi' }],
            scene: 'outreach',
            retryDelaysMs: [],
          }
        ),
      /400/
    );
    assert.equal(receivedOpenAIBodies.length, 1);
    assert.equal(receivedOpenAIBodies[0].reasoning_effort, undefined);
    assert.equal(receivedOpenAIBodies[0].thinking, undefined);
  } finally {
    mockServer.close();
  }
});

test('MiniMax-3: 超长简历/需求摘要传入破冰话术与推荐报告时 Prompt 被合理裁剪且要求禁止输出思考过程', () => {
  const hugeSummary = '深度学习与大模型集群架构经验。'.repeat(2000); // ~30,000 chars
  const hugeResume = '代表性论文与超长项目经历详情。'.repeat(3000); // ~45,000 chars
  const hugeDocSummary = '附件JD超长技术要求与业务背景说明。'.repeat(1500); // ~25,500 chars
  const hugeDirections = '大模型推理优化、算力调度、分布式训练。'.repeat(800);
  const hugeRequirements = '博士学历、海外科研背景、顶会一作论文。'.repeat(800);
  const hugeNotes = '注意保密、薪资可谈、支持科研启动经费。'.repeat(800);

  const candInfo = db
    .prepare(`
      INSERT INTO candidates (
        name, status, highest_degree, university, school_tags, current_company, current_title,
        summary, raw_resume_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      '陈超长',
      '沟通中',
      '博士',
      '清华大学',
      JSON.stringify(['C9', '985', '211']),
      '某头部AI实验室',
      '首席架构师',
      hugeSummary,
      hugeResume
    );
  const candId = Number(candInfo.lastInsertRowid);

  // Also test candidate with empty summary and huge raw_resume_text
  const candNoSummaryInfo = db
    .prepare(`
      INSERT INTO candidates (
        name, status, highest_degree, university, school_tags, current_company, current_title,
        summary, raw_resume_text
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run('王无摘要', '沟通中', '博士', '北京大学', JSON.stringify(['C9']), '研究院', '研究员', '', hugeResume);
  const candNoSummaryId = Number(candNoSummaryInfo.lastInsertRowid);

  const demandInfo = db
    .prepare(`
      INSERT INTO demands (
        category, group_name, company_name, priority, directions, requirements, location, notes,
        doc_summary, is_confidential, no_ai_comment
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `)
    .run(
      'special',
      '央企保密集团',
      '核心保密研究院',
      '重点关注',
      hugeDirections,
      hugeRequirements,
      '北京',
      hugeNotes,
      hugeDocSummary,
      1,
      1
    );
  const demandId = Number(demandInfo.lastInsertRowid);

  // Insert 8 huge activities for report prompt test
  for (let i = 0; i < 8; i++) {
    db.prepare('INSERT INTO candidate_activities (candidate_id, activity_type, content) VALUES (?, ?, ?)').run(
      candId,
      '跟进记录',
      `第${i + 1}次深度沟通纪要：${'候选人详细反馈与薪资诉求。'.repeat(100)}`
    );
  }

  const outreach = buildOutreachPrompt(candId, demandId);
  assert.equal(outreach.confidentialMasked, true);
  assert.ok(outreach.prompt.length < 2200, `Outreach prompt too long: ${outreach.prompt.length}`);
  assert.ok(outreach.prompt.includes('禁止输出思考分析过程'));
  assert.ok(!outreach.prompt.includes('核心保密研究院'), 'Confidential company name must be masked');

  const outreachFallback = buildOutreachPrompt(candNoSummaryId, demandId);
  assert.ok(outreachFallback.prompt.length < 2200, `Fallback outreach prompt too long: ${outreachFallback.prompt.length}`);
  assert.ok(outreachFallback.prompt.includes('代表性论文与超长项目经历详情'));

  const report = buildReportPrompt(candId, demandId);
  assert.equal(report.noAiCommentWarning, true);
  assert.ok(report.prompt.length < 8500, `Report prompt too long: ${report.prompt.length}`);
  assert.ok(report.prompt.includes('禁止输出思考分析过程'));
});
