import { db, getSetting } from '../db/database.js';

export interface ModelProvider {
  id: string;
  name: string;
  vendor: string;
  base_url: string;
  api_key: string;
  model_name: string;
  supports_vision: number;
  enabled: number;
  is_default_text: number;
  is_default_vision: number;
  extra_headers: string;
}

export interface ChatMessagePart {
  type: 'text' | 'image_url';
  text?: string;
  image_url?: { url: string };
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | ChatMessagePart[];
}

export interface LlmTokenUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

export interface LlmCallResult {
  content: string;
  providerName: string;
  modelName: string;
  latencyMs: number;
  usage: LlmTokenUsage;
  finishReason?: string;
}

function isTruncatedFinishReason(reason?: string): boolean {
  return reason === 'length' || reason === 'max_tokens';
}

const DEFAULT_TIMEOUT_MS = 90_000;
const DEFAULT_RETRY_DELAYS_MS = [500, 1500];

function createAbortError(message = '请求已取消'): Error {
  const err = new Error(message);
  err.name = 'AbortError';
  return err;
}

export function isAbortError(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && (err as any).name === 'AbortError');
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(createAbortError());
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status < 600);
}

class NonRetryableLlmError extends Error {
  status?: number;
  usage?: LlmTokenUsage;
  constructor(message: string, status?: number, usage?: LlmTokenUsage) {
    super(message);
    this.name = 'NonRetryableLlmError';
    this.status = status;
    this.usage = usage;
  }
}

class RetryableLlmError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'RetryableLlmError';
    this.status = status;
  }
}

export function recordLlmUsageLog(entry: {
  providerName: string;
  model: string;
  scene?: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  durationMs?: number;
  status: 'success' | 'error';
  errorMessage?: string;
}): void {
  try {
    const prompt = Math.max(0, Math.trunc(Number(entry.promptTokens) || 0));
    const completion = Math.max(0, Math.trunc(Number(entry.completionTokens) || 0));
    const total = Math.max(prompt + completion, Math.trunc(Number(entry.totalTokens) || 0));
    const duration = Math.max(0, Math.trunc(Number(entry.durationMs) || 0));
    db.prepare(`
      INSERT INTO llm_usage_logs (
        provider_name, model, scene, prompt_tokens, completion_tokens, total_tokens,
        duration_ms, status, error_message
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      String(entry.providerName || ''),
      String(entry.model || ''),
      String(entry.scene || 'general'),
      prompt,
      completion,
      total,
      duration,
      entry.status,
      String(entry.errorMessage || '').slice(0, 500)
    );
  } catch {
    // Never let usage logging break LLM responses
  }
}

function normalizeUsage(raw: any): LlmTokenUsage {
  if (!raw || typeof raw !== 'object') {
    return { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }
  const promptTokens = Math.max(0, Math.trunc(Number(raw.prompt_tokens ?? raw.input_tokens ?? 0) || 0));
  const completionTokens = Math.max(0, Math.trunc(Number(raw.completion_tokens ?? raw.output_tokens ?? 0) || 0));
  const totalTokens = Math.max(
    promptTokens + completionTokens,
    Math.trunc(Number(raw.total_tokens ?? 0) || 0)
  );
  return { promptTokens, completionTokens, totalTokens };
}

export function getActiveProvider(mode: 'text' | 'vision' = 'text', providerId?: string): ModelProvider | null {
  if (providerId) {
    const p = db.prepare('SELECT * FROM model_providers WHERE id = ?').get(providerId) as ModelProvider | undefined;
    if (p && p.api_key.trim()) return p;
  }

  const col = mode === 'vision' ? 'is_default_vision' : 'is_default_text';
  const preferred = db
    .prepare(`SELECT * FROM model_providers WHERE ${col} = 1 AND enabled = 1 AND TRIM(api_key) != '' LIMIT 1`)
    .get() as ModelProvider | undefined;
  if (preferred) return preferred;

  // Fallback to any enabled provider with api_key
  const fallback = db
    .prepare(
      mode === 'vision'
        ? `SELECT * FROM model_providers WHERE enabled = 1 AND TRIM(api_key) != '' ORDER BY supports_vision DESC, is_default_text DESC LIMIT 1`
        : `SELECT * FROM model_providers WHERE enabled = 1 AND TRIM(api_key) != '' ORDER BY is_default_text DESC LIMIT 1`
    )
    .get() as ModelProvider | undefined;

  return fallback || null;
}

/**
 * Returns the dedicated fast model provider for resume extraction when configured
 * via `resume_parse_provider_id` in app_settings; falls back to the default text provider.
 */
export function getResumeParseProvider(): ModelProvider | null {
  const configuredId = getSetting('resume_parse_provider_id', '').trim();
  if (configuredId) {
    const p = db
      .prepare("SELECT * FROM model_providers WHERE id = ? AND TRIM(api_key) != ''")
      .get(configuredId) as ModelProvider | undefined;
    if (p) return p;
  }
  return getActiveProvider('text');
}

export function stripThinkTags(text: string): string {
  return text
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<think>[\s\S]*$/gi, '')
    .trim();
}

export type MiniMaxIdentifiableProvider = Pick<
  ModelProvider,
  'id' | 'name' | 'vendor' | 'base_url' | 'model_name'
>;

export function isMiniMaxProvider(provider: Partial<MiniMaxIdentifiableProvider> | null | undefined): boolean {
  if (!provider) return false;
  const haystacks = [
    provider.vendor,
    provider.id,
    provider.name,
    provider.base_url,
    provider.model_name,
  ]
    .filter(Boolean)
    .map((v) => String(v).toLowerCase());
  return haystacks.some((s) => s.includes('minimax') || s.includes('minimaxi'));
}

function isMiniMaxAdaptiveOnlyModel(modelName: string): boolean {
  const m = String(modelName || '').toLowerCase();
  return /minimax[-_\s]?m(?:4|3\.1)/i.test(m) || /\bm4(?:-|$|\s)/i.test(m) || /\bm3\.1(?:-|$|\s)/i.test(m);
}

function isMiniMaxM27Model(modelName: string): boolean {
  const m = String(modelName || '').toLowerCase();
  return /minimax[-_\s]?m2\.7/i.test(m) || /\bm2\.7(?:-|$|\s)/i.test(m);
}

/**
 * Returns an ordered list of extra request-body parameter sets for suppressing / minimizing
 * internal thinking on MiniMax endpoints. If an endpoint rejects a parameter set with HTTP 400/422,
 * callers automatically downgrade to the next candidate until `{}` (standard request body).
 * Non-MiniMax providers always receive `[{}]`.
 */
export function getMiniMaxThinkingParamCandidates(
  provider: Partial<MiniMaxIdentifiableProvider> | null | undefined,
  protocol: 'openai' | 'anthropic' = 'openai'
): Array<Record<string, any>> {
  if (!isMiniMaxProvider(provider)) {
    return [{}];
  }

  const modelName = String(provider?.model_name || '');
  if (protocol === 'anthropic') {
    if (isMiniMaxAdaptiveOnlyModel(modelName)) {
      return [{ output_config: { effort: 'low' } }, {}];
    }
    return [{ thinking: { type: 'disabled' } }, { output_config: { effort: 'low' } }, {}];
  }

  // OpenAI-compatible protocol (api.minimaxi.com/v1, api.minimax.io/v1, custom relays)
  if (isMiniMaxAdaptiveOnlyModel(modelName)) {
    // MiniMax-M4 / M3.1 require adaptive thinking (reject thinking.type="disabled" & reasoning_effort="none" with 400)
    // and default to reasoning_effort="max" when omitted. "minimal" is accepted and yields the shortest thinking.
    return [{ reasoning_effort: 'minimal' }, { reasoning_effort: 'low' }, {}];
  }
  if (isMiniMaxM27Model(modelName)) {
    return [{ reasoning_effort: 'low' }, { thinking: { type: 'disabled' } }, {}];
  }
  // MiniMax-M2.5 / M2.1 / M3 / custom aliases: try explicit thinking disabled first, then lowest reasoning_effort
  return [
    { thinking: { type: 'disabled' } },
    { reasoning_effort: 'minimal' },
    { reasoning_effort: 'low' },
    {},
  ];
}

export function resolveMaxTokens(requested?: number, defaultValue = 4096): number {
  const raw = requested ?? defaultValue;
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return defaultValue;
  return Math.min(16384, Math.max(16, Math.trunc(num)));
}

export function buildOpenAICompatibleRequestBody(
  provider: MiniMaxIdentifiableProvider,
  options: {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
    stream?: boolean;
  },
  extraParams: Record<string, any> = {}
): Record<string, any> {
  const rawTemp = options.temperature ?? 0.2;
  // MiniMax requires temperature in (0.0, 1.0]
  const temperature = isMiniMaxProvider(provider)
    ? Math.min(1.0, Math.max(0.01, rawTemp))
    : rawTemp;

  const body: Record<string, any> = {
    model: provider.model_name,
    messages: options.messages,
    temperature,
    max_tokens: resolveMaxTokens(options.maxTokens, 4096),
  };

  if (options.stream) {
    body.stream = true;
  }

  for (const [k, v] of Object.entries(extraParams)) {
    if (v !== undefined) {
      body[k] = v;
    }
  }

  return body;
}

function isParamCompatErrorStatus(status: number): boolean {
  return status === 400 || status === 422;
}

export function extractJsonFromText<T>(raw: string): T {
  const cleaned = stripThinkTags(raw).replace(/^﻿/, '');

  // Try direct parse
  try {
    return JSON.parse(cleaned) as T;
  } catch {}

  // Try fenced ```json ... ``` blocks, skipping invalid ones
  for (const match of cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (!match[1]) continue;
    try {
      return JSON.parse(match[1].trim()) as T;
    } catch {}
  }

  // Try outermost { ... } and [ ... ] candidates independently
  const candidates: string[] = [];
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    candidates.push(cleaned.slice(firstBrace, lastBrace + 1));
  }
  const firstBracket = cleaned.indexOf('[');
  const lastBracket = cleaned.lastIndexOf(']');
  if (firstBracket !== -1 && lastBracket > firstBracket) {
    candidates.push(cleaned.slice(firstBracket, lastBracket + 1));
  }
  for (const candidate of candidates) {
    try {
      return JSON.parse(candidate) as T;
    } catch {}
  }

  throw new Error(`模型返回内容无法解析为 JSON：${cleaned.slice(0, 240)}`);
}

export async function callLLM(options: {
  messages: ChatMessage[];
  mode?: 'text' | 'vision';
  providerId?: string;
  temperature?: number;
  maxTokens?: number;
  scene?: string;
  timeoutMs?: number;
  retryDelaysMs?: number[];
  signal?: AbortSignal;
}): Promise<LlmCallResult> {
  const provider = getActiveProvider(options.mode || 'text', options.providerId);
  if (!provider) {
    throw new Error('尚未配置可用的模型 API Key，请先前往「模型配置」填写 MiniMax 或其他厂商的 API Key。');
  }

  return callSpecificProvider(provider, options);
}

function parseExtraHeaders(raw: string | null | undefined): Record<string, string> {
  try {
    const parsed = raw ? JSON.parse(raw) : {};
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, string>;
    }
  } catch {}
  return {};
}

async function executeNonStreamAttempt(
  provider: ModelProvider,
  options: {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
    timeoutMs: number;
    signal?: AbortSignal;
  }
): Promise<{ content: string; usage: LlmTokenUsage; finishReason?: string }> {
  if (options.signal?.aborted) {
    throw createAbortError();
  }
  const baseUrl = provider.base_url.replace(/\/+$/, '');
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
  const combinedSignal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
  const extraHeaders = parseExtraHeaders(provider.extra_headers);

  // Anthropic Claude native protocol support (including MiniMax Anthropic-compatible endpoints)
  if (
    provider.vendor === 'claude' ||
    baseUrl.includes('api.anthropic.com') ||
    baseUrl.toLowerCase().includes('/anthropic')
  ) {
    const systemParts = options.messages
      .filter((m) => m.role === 'system')
      .map((m) => (typeof m.content === 'string' ? m.content : m.content.map((p) => p.text || '').join('\n')))
      .join('\n');

    const userMessages = options.messages
      .filter((m) => m.role !== 'system')
      .map((m) => {
        if (typeof m.content === 'string') {
          return { role: m.role, content: m.content };
        }
        return {
          role: m.role,
          content: m.content.map((part) => {
            if (part.type === 'image_url' && part.image_url?.url.startsWith('data:')) {
              const match = part.image_url.url.match(/^data:(.*?);base64,(.*)$/);
              if (match) {
                return {
                  type: 'image',
                  source: { type: 'base64', media_type: match[1], data: match[2] },
                };
              }
            }
            return { type: 'text', text: part.text || '' };
          }),
        };
      });

    const thinkingCandidates = getMiniMaxThinkingParamCandidates(provider, 'anthropic');
    const maxTokens = resolveMaxTokens(options.maxTokens, 4096);
    const messagesEndpoint = baseUrl.endsWith('/messages') ? baseUrl : `${baseUrl}/messages`;

    let resp!: Response;
    let data: any = {};
    for (let i = 0; i < thinkingCandidates.length; i++) {
      const thinkingExtra = thinkingCandidates[i];
      try {
        resp = await fetch(messagesEndpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-api-key': provider.api_key.trim(),
            'anthropic-version': '2023-06-01',
            ...extraHeaders,
          },
          body: JSON.stringify({
            model: provider.model_name,
            max_tokens: maxTokens,
            temperature: options.temperature ?? 0.2,
            system: systemParts || undefined,
            messages: userMessages,
            ...thinkingExtra,
          }),
          signal: combinedSignal,
        });
      } catch (err: any) {
        if (options.signal?.aborted) {
          throw createAbortError();
        }
        if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
          throw new NonRetryableLlmError(
            `${provider.name} (${provider.model_name}) 响应超时（超过 ${Math.round(options.timeoutMs / 1000)} 秒），请检查网络或切换更快的模型`
          );
        }
        throw new RetryableLlmError(`${provider.name} 网络请求失败：${err?.message || String(err)}`);
      }

      data = (await resp.json().catch(() => ({}))) as any;
      if (options.signal?.aborted) {
        throw createAbortError();
      }
      if (!resp.ok && isParamCompatErrorStatus(resp.status) && i + 1 < thinkingCandidates.length) {
        const paramKeys = Object.keys(thinkingExtra).join(',');
        console.warn(
          `[LLM] ${provider.name} (${provider.model_name}) 端点不支持参数 [${paramKeys}] (HTTP ${resp.status})，自动降级重试`
        );
        continue;
      }
      break;
    }

    if (!resp.ok) {
      const msg = `${provider.name} 调用失败 (${resp.status}): ${data?.error?.message || JSON.stringify(data).slice(0, 300)}`;
      if (isRetryableStatus(resp.status)) {
        throw new RetryableLlmError(msg, resp.status);
      }
      throw new NonRetryableLlmError(msg, resp.status);
    }

    const content = (data.content || [])
      .filter((c: any) => c.type === 'text')
      .map((c: any) => c.text)
      .join('\n');

    const cleaned = stripThinkTags(content);
    const usage = normalizeUsage(data.usage);
    if (!cleaned) {
      throw new NonRetryableLlmError(
        `${provider.name} 思考过程耗尽了输出上限，未生成正文内容，请重试或调大 max_tokens`,
        undefined,
        usage
      );
    }

    const finishReason = typeof data?.stop_reason === 'string' ? data.stop_reason : undefined;
    if (isTruncatedFinishReason(finishReason)) {
      console.warn(
        `[LLM] ${provider.name} (${provider.model_name}) 输出达到 max_tokens=${maxTokens} 被截断，completion_tokens=${usage.completionTokens}`
      );
    }

    return {
      content: cleaned,
      usage,
      finishReason,
    };
  }

  // OpenAI-compatible protocol (MiniMax, Gemini OpenAI endpoint, DeepSeek, Qwen, OpenAI, Custom)
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const thinkingCandidates = getMiniMaxThinkingParamCandidates(provider, 'openai');
  const maxTokens = resolveMaxTokens(options.maxTokens, 4096);

  console.log(
    `[LLM] -> ${provider.name} (${provider.model_name}) max_tokens=${maxTokens}` +
      (Object.keys(thinkingCandidates[0]).length > 0
        ? ` minimax_opt=${JSON.stringify(thinkingCandidates[0])}`
        : '')
  );

  let resp!: Response;
  let data: any = {};
  for (let i = 0; i < thinkingCandidates.length; i++) {
    const thinkingExtra = thinkingCandidates[i];
    const payload = buildOpenAICompatibleRequestBody(
      provider,
      {
        messages: options.messages,
        temperature: options.temperature,
        maxTokens,
      },
      thinkingExtra
    );

    try {
      resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.api_key.trim()}`,
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
        signal: combinedSignal,
      });
    } catch (err: any) {
      if (options.signal?.aborted) {
        throw createAbortError();
      }
      if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
        throw new NonRetryableLlmError(
          `${provider.name} (${provider.model_name}) 响应超时（超过 ${Math.round(options.timeoutMs / 1000)} 秒），请检查网络或尝试切换更快的模型`
        );
      }
      throw new RetryableLlmError(`${provider.name} 网络请求失败：${err?.message || String(err)}`);
    }

    data = (await resp.json().catch(() => ({}))) as any;
    if (options.signal?.aborted) {
      throw createAbortError();
    }

    if (!resp.ok && isParamCompatErrorStatus(resp.status) && i + 1 < thinkingCandidates.length) {
      const paramKeys = Object.keys(thinkingExtra).join(',');
      console.warn(
        `[LLM] ${provider.name} (${provider.model_name}) 端点不支持参数 [${paramKeys}] (HTTP ${resp.status})，自动降级重试`
      );
      continue;
    }
    break;
  }

  if (!resp.ok) {
    const errMsg = data?.error?.message || data?.base_resp?.status_msg || JSON.stringify(data).slice(0, 300);
    console.error(`[LLM] ERROR (${resp.status}):`, errMsg);
    const fullMsg = `${provider.name} 调用失败 (${resp.status}): ${errMsg}`;
    if (isRetryableStatus(resp.status)) {
      throw new RetryableLlmError(fullMsg, resp.status);
    }
    throw new NonRetryableLlmError(fullMsg, resp.status);
  }

  const usage = normalizeUsage(data.usage);
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new NonRetryableLlmError(`${provider.name} 返回格式异常：未包含有效的回复内容`, undefined, usage);
  }

  const cleaned = stripThinkTags(content);
  if (!cleaned) {
    throw new NonRetryableLlmError(
      `${provider.name} 思考过程耗尽了输出上限，未生成正文内容，请重试或调大 max_tokens`,
      undefined,
      usage
    );
  }

  const finishReason = typeof data?.choices?.[0]?.finish_reason === 'string' ? data.choices[0].finish_reason : undefined;
  if (finishReason === 'length') {
    console.warn(
      `[LLM] ${provider.name} (${provider.model_name}) 输出达到 max_tokens=${maxTokens} 被截断，completion_tokens=${usage.completionTokens}`
    );
  }

  return {
    content: cleaned,
    usage,
    finishReason,
  };
}

export async function callSpecificProvider(
  provider: ModelProvider,
  options: {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
    scene?: string;
    timeoutMs?: number;
    retryDelaysMs?: number[];
    signal?: AbortSignal;
  }
): Promise<LlmCallResult> {
  if (!provider.api_key || !provider.api_key.trim()) {
    throw new Error(`模型「${provider.name}」尚未填写 API Key`);
  }
  if (options.signal?.aborted) {
    throw createAbortError();
  }

  const start = Date.now();
  const timeoutMs = Math.max(1000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const retryDelays = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const scene = options.scene || 'general';

  let lastError: Error | null = null;
  for (let attempt = 0; attempt <= retryDelays.length; attempt++) {
    if (options.signal?.aborted) {
      lastError = createAbortError();
      break;
    }
    try {
      const result = await executeNonStreamAttempt(provider, {
        messages: options.messages,
        temperature: options.temperature,
        maxTokens: options.maxTokens,
        timeoutMs,
        signal: options.signal,
      });

      const latencyMs = Date.now() - start;
      console.log(
        `[LLM] <- ${provider.name} (${provider.model_name}) ${latencyMs}ms, len=${result.content.length}, tokens=${result.usage.totalTokens}`
      );

      recordLlmUsageLog({
        providerName: provider.name,
        model: provider.model_name,
        scene,
        promptTokens: result.usage.promptTokens,
        completionTokens: result.usage.completionTokens,
        totalTokens: result.usage.totalTokens,
        durationMs: latencyMs,
        status: 'success',
      });

      return {
        content: result.content,
        providerName: provider.name,
        modelName: provider.model_name,
        latencyMs,
        usage: result.usage,
        finishReason: result.finishReason,
      };
    } catch (err: any) {
      lastError = err instanceof Error ? err : new Error(String(err));
      if (options.signal?.aborted || isAbortError(err)) {
        lastError = createAbortError();
        break;
      }
      const canRetry = err instanceof RetryableLlmError && attempt < retryDelays.length;
      if (canRetry) {
        const delayMs = retryDelays[attempt];
        console.warn(
          `[LLM] 瞬时错误，${delayMs}ms 后进行第 ${attempt + 1}/${retryDelays.length} 次重试：${lastError.message}`
        );
        try {
          await sleep(delayMs, options.signal);
        } catch (abortErr: any) {
          lastError = abortErr instanceof Error ? abortErr : createAbortError();
          break;
        }
        continue;
      }
      break;
    }
  }

  const latencyMs = Date.now() - start;
  const errUsage = lastError instanceof NonRetryableLlmError ? lastError.usage : undefined;
  recordLlmUsageLog({
    providerName: provider.name,
    model: provider.model_name,
    scene,
    promptTokens: errUsage?.promptTokens,
    completionTokens: errUsage?.completionTokens,
    totalTokens: errUsage?.totalTokens,
    durationMs: latencyMs,
    status: 'error',
    errorMessage: lastError?.message || 'Unknown LLM error',
  });

  throw lastError || new Error(`${provider.name} 调用失败`);
}

export async function callLLMStream(options: {
  messages: ChatMessage[];
  mode?: 'text' | 'vision';
  providerId?: string;
  temperature?: number;
  maxTokens?: number;
  scene?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onThinking?: () => void;
  onChunk: (chunk: string) => void;
}): Promise<LlmCallResult> {
  const provider = getActiveProvider(options.mode || 'text', options.providerId);
  if (!provider) {
    throw new Error('尚未配置可用的模型 API Key，请先前往「模型配置」填写 MiniMax 或其他厂商的 API Key。');
  }

  const baseUrl = provider.base_url.replace(/\/+$/, '');
  const scene = options.scene || 'general';
  // Fallback to non-streaming for Anthropic native protocol
  if (
    provider.vendor === 'claude' ||
    baseUrl.includes('api.anthropic.com') ||
    baseUrl.toLowerCase().includes('/anthropic')
  ) {
    const res = await callSpecificProvider(provider, {
      messages: options.messages,
      temperature: options.temperature,
      maxTokens: options.maxTokens,
      scene,
      timeoutMs: options.timeoutMs,
      signal: options.signal,
    });
    options.onChunk(res.content);
    return res;
  }

  const start = Date.now();
  const timeoutMs = Math.max(1000, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  const thinkingCandidates = getMiniMaxThinkingParamCandidates(provider, 'openai');
  const maxTokens = resolveMaxTokens(options.maxTokens, 4096);

  const extraHeaders = parseExtraHeaders(provider.extra_headers);

  console.log(
    `[LLM Stream] -> ${provider.name} (${provider.model_name}) max_tokens=${maxTokens}` +
      (Object.keys(thinkingCandidates[0]).length > 0
        ? ` minimax_opt=${JSON.stringify(thinkingCandidates[0])}`
        : '')
  );

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  let resp!: Response;
  let errorPayload: any = null;
  for (let i = 0; i < thinkingCandidates.length; i++) {
    const thinkingExtra = thinkingCandidates[i];
    const payload = buildOpenAICompatibleRequestBody(
      provider,
      {
        messages: options.messages,
        temperature: options.temperature,
        maxTokens,
        stream: true,
      },
      thinkingExtra
    );

    try {
      resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${provider.api_key.trim()}`,
          ...extraHeaders,
        },
        body: JSON.stringify(payload),
        signal: combinedSignal,
      });
    } catch (err: any) {
      const durationMs = Date.now() - start;
      const finalErr = options.signal?.aborted
        ? createAbortError()
        : err?.name === 'TimeoutError'
          ? new Error(`${provider.name} (${provider.model_name}) 流式连接超时（${Math.round(timeoutMs / 1000)}秒）`)
          : err instanceof Error
            ? err
            : new Error(String(err));
      recordLlmUsageLog({
        providerName: provider.name,
        model: provider.model_name,
        scene,
        durationMs,
        status: 'error',
        errorMessage: finalErr.message,
      });
      throw finalErr;
    }

    if (!resp.ok) {
      errorPayload = (await resp.json().catch(() => ({}))) as any;
      if (isParamCompatErrorStatus(resp.status) && i + 1 < thinkingCandidates.length) {
        const paramKeys = Object.keys(thinkingExtra).join(',');
        console.warn(
          `[LLM Stream] ${provider.name} (${provider.model_name}) 端点不支持参数 [${paramKeys}] (HTTP ${resp.status})，自动降级重试`
        );
        continue;
      }
      break;
    }
    break;
  }

  if (!resp.ok || !resp.body) {
    const data = errorPayload || ((await resp.json().catch(() => ({}))) as any);
    const errMsg = data?.error?.message || data?.base_resp?.status_msg || `HTTP ${resp.status}`;
    const finalErr = new Error(`${provider.name} 调用失败 (${resp.status}): ${errMsg}`);
    recordLlmUsageLog({
      providerName: provider.name,
      model: provider.model_name,
      scene,
      durationMs: Date.now() - start,
      status: 'error',
      errorMessage: finalErr.message,
    });
    throw finalErr;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';
  let fullContent = '';
  let inThinkBlock = false;
  let pendingTagBuf = '';
  let usage: LlmTokenUsage = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  const emitFiltered = (text: string) => {
    let s = pendingTagBuf + text;
    pendingTagBuf = '';

    while (s.length > 0) {
      const lower = s.toLowerCase();
      if (inThinkBlock) {
        const endIdx = lower.indexOf('</think>');
        if (endIdx !== -1) {
          inThinkBlock = false;
          s = s.slice(endIdx + 8);
        } else {
          if (s.length > 10) s = s.slice(-10);
          pendingTagBuf = s;
          options.onThinking?.();
          return;
        }
      } else {
        const startIdx = lower.indexOf('<think>');
        if (startIdx !== -1) {
          const before = s.slice(0, startIdx);
          if (before) {
            fullContent += before;
            options.onChunk(before);
          }
          inThinkBlock = true;
          options.onThinking?.();
          s = s.slice(startIdx + 7);
        } else {
          const lastLt = s.lastIndexOf('<');
          if (lastLt !== -1 && '<think>'.startsWith(lower.slice(lastLt))) {
            const safe = s.slice(0, lastLt);
            if (safe) {
              fullContent += safe;
              options.onChunk(safe);
            }
            pendingTagBuf = s.slice(lastLt);
            return;
          }
          fullContent += s;
          options.onChunk(s);
          return;
        }
      }
    }
  };

  const processLine = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const payload = trimmed.slice(5).trim();
    if (payload === '[DONE]') return;
    try {
      const json = JSON.parse(payload);
      if (json?.usage) {
        usage = normalizeUsage(json.usage);
      }
      const delta = json?.choices?.[0]?.delta;
      if (!delta) return;
      if (delta.reasoning_content) {
        options.onThinking?.();
      }
      if (typeof delta.content === 'string' && delta.content.length > 0) {
        emitFiltered(delta.content);
      }
    } catch {
      // Ignore partial SSE JSON lines
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) processLine(line);
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      for (const line of buffer.split('\n')) processLine(line);
    }

    if (!inThinkBlock && pendingTagBuf) {
      fullContent += pendingTagBuf;
      options.onChunk(pendingTagBuf);
    }

    const latencyMs = Date.now() - start;
    console.log(`[LLM Stream] <- ${provider.name} (${provider.model_name}) ${latencyMs}ms, len=${fullContent.length}`);
    recordLlmUsageLog({
      providerName: provider.name,
      model: provider.model_name,
      scene,
      promptTokens: usage.promptTokens,
      completionTokens: usage.completionTokens,
      totalTokens: usage.totalTokens,
      durationMs: latencyMs,
      status: 'success',
    });

    return {
      content: fullContent.trim(),
      providerName: provider.name,
      modelName: provider.model_name,
      latencyMs,
      usage,
    };
  } catch (err: any) {
    try {
      await reader.cancel();
    } catch {}
    let finalErr: any = err;
    if (options.signal?.aborted) {
      finalErr = createAbortError();
    } else if (timeoutSignal.aborted) {
      finalErr = new Error(
        `${provider.name} (${provider.model_name}) 流式响应超时（${Math.round(timeoutMs / 1000)}秒）`
      );
    }
    recordLlmUsageLog({
      providerName: provider.name,
      model: provider.model_name,
      scene,
      durationMs: Date.now() - start,
      status: 'error',
      errorMessage: finalErr?.message || String(finalErr),
    });
    throw finalErr;
  } finally {
    try {
      reader.releaseLock();
    } catch {}
  }
}

export async function callLLMJson<T>(options: {
  messages: ChatMessage[];
  mode?: 'text' | 'vision';
  providerId?: string;
  temperature?: number;
  maxTokens?: number;
  scene?: string;
  timeoutMs?: number;
  retryDelaysMs?: number[];
  signal?: AbortSignal;
}): Promise<{ data: T; providerName: string; modelName: string; latencyMs: number; usage: LlmTokenUsage }> {
  const res = await callLLM(options);
  let parsed: T;
  try {
    parsed = extractJsonFromText<T>(res.content);
  } catch (err) {
    if (isTruncatedFinishReason(res.finishReason)) {
      throw new Error(
        `模型输出达到长度上限（max_tokens=${resolveMaxTokens(options.maxTokens, 4096)}）被截断，未能生成完整 JSON，请重试或缩短输入内容`
      );
    }
    throw err;
  }
  return {
    data: parsed,
    providerName: res.providerName,
    modelName: res.modelName,
    latencyMs: res.latencyMs,
    usage: res.usage,
  };
}
