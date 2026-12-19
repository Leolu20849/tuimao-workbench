import { db } from '../db/database.js';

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
  constructor(message: string, status?: number) {
    super(message);
    this.name = 'NonRetryableLlmError';
    this.status = status;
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
    .prepare(`SELECT * FROM model_providers WHERE ${col} = 1 AND enabled = 1 AND api_key != '' LIMIT 1`)
    .get() as ModelProvider | undefined;
  if (preferred) return preferred;

  // Fallback to any enabled provider with api_key
  const fallback = db
    .prepare(
      mode === 'vision'
        ? `SELECT * FROM model_providers WHERE enabled = 1 AND api_key != '' ORDER BY supports_vision DESC, is_default_text DESC LIMIT 1`
        : `SELECT * FROM model_providers WHERE enabled = 1 AND api_key != '' ORDER BY is_default_text DESC LIMIT 1`
    )
    .get() as ModelProvider | undefined;

  return fallback || null;
}

function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
}

export function extractJsonFromText<T>(raw: string): T {
  const cleaned = stripThinkTags(raw);

  // Try direct parse
  try {
    return JSON.parse(cleaned) as T;
  } catch {
    // Try fenced ```json ... ```
    const fenced = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
    if (fenced?.[1]) {
      return JSON.parse(fenced[1].trim()) as T;
    }

    // Try outermost { ... } or [ ... ]
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');

    if (firstBrace !== -1 && lastBrace > firstBrace && (firstBracket === -1 || firstBrace < firstBracket)) {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1)) as T;
    }
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      return JSON.parse(cleaned.slice(firstBracket, lastBracket + 1)) as T;
    }

    throw new Error(`模型返回内容无法解析为 JSON：${cleaned.slice(0, 240)}`);
  }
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

async function executeNonStreamAttempt(
  provider: ModelProvider,
  options: {
    messages: ChatMessage[];
    temperature?: number;
    maxTokens?: number;
    timeoutMs: number;
    signal?: AbortSignal;
  }
): Promise<{ content: string; usage: LlmTokenUsage }> {
  if (options.signal?.aborted) {
    throw createAbortError();
  }
  const baseUrl = provider.base_url.replace(/\/+$/, '');
  const timeoutSignal = AbortSignal.timeout(options.timeoutMs);
  const combinedSignal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;
  let extraHeaders: Record<string, string> = {};
  try {
    extraHeaders = provider.extra_headers ? JSON.parse(provider.extra_headers) : {};
  } catch {
    extraHeaders = {};
  }

  // Anthropic Claude native protocol support
  if (provider.vendor === 'claude' || baseUrl.includes('api.anthropic.com')) {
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

    let resp: Response;
    try {
      resp = await fetch(`${baseUrl}/messages`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': provider.api_key.trim(),
          'anthropic-version': '2023-06-01',
          ...extraHeaders,
        },
        body: JSON.stringify({
          model: provider.model_name,
          max_tokens: options.maxTokens ?? 4096,
          temperature: options.temperature ?? 0.2,
          system: systemParts || undefined,
          messages: userMessages,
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

    const data = (await resp.json().catch(() => ({}))) as any;
    if (options.signal?.aborted) {
      throw createAbortError();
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

    return {
      content: stripThinkTags(content),
      usage: normalizeUsage(data.usage),
    };
  }

  // OpenAI-compatible protocol (MiniMax, Gemini OpenAI endpoint, DeepSeek, Qwen, OpenAI, Custom)
  const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
  // MiniMax requires temperature in (0.0, 1.0]
  const rawTemp = options.temperature ?? 0.2;
  const temperature = provider.vendor === 'minimax' && rawTemp <= 0 ? 0.01 : rawTemp;

  console.log(`[LLM] -> ${provider.name} (${provider.model_name}) max_tokens=${options.maxTokens ?? 8192}`);

  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.api_key.trim()}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: provider.model_name,
        messages: options.messages,
        temperature,
        max_tokens: options.maxTokens ?? 8192,
      }),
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

  const data = (await resp.json().catch(() => ({}))) as any;
  if (options.signal?.aborted) {
    throw createAbortError();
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

  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new NonRetryableLlmError(`${provider.name} 返回格式异常：未包含有效的回复内容`);
  }

  const cleaned = stripThinkTags(content);
  if (!cleaned) {
    throw new NonRetryableLlmError(`${provider.name} 思考过程耗尽了输出上限，未生成正文内容，请重试或调大 max_tokens`);
  }

  return {
    content: cleaned,
    usage: normalizeUsage(data.usage),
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
  recordLlmUsageLog({
    providerName: provider.name,
    model: provider.model_name,
    scene,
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
  if (provider.vendor === 'claude' || baseUrl.includes('api.anthropic.com')) {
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
  const rawTemp = options.temperature ?? 0.2;
  const temperature = provider.vendor === 'minimax' && rawTemp <= 0 ? 0.01 : rawTemp;

  let extraHeaders: Record<string, string> = {};
  try {
    extraHeaders = provider.extra_headers ? JSON.parse(provider.extra_headers) : {};
  } catch {}

  console.log(`[LLM Stream] -> ${provider.name} (${provider.model_name})`);

  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const combinedSignal = options.signal ? AbortSignal.any([options.signal, timeoutSignal]) : timeoutSignal;

  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${provider.api_key.trim()}`,
        ...extraHeaders,
      },
      body: JSON.stringify({
        model: provider.model_name,
        messages: options.messages,
        temperature,
        max_tokens: options.maxTokens ?? 8192,
        stream: true,
      }),
      signal: combinedSignal,
    });
  } catch (err: any) {
    const durationMs = Date.now() - start;
    const finalErr =
      err?.name === 'TimeoutError'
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

  if (!resp.ok || !resp.body) {
    const data = (await resp.json().catch(() => ({}))) as any;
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
      if (inThinkBlock) {
        const endIdx = s.indexOf('</think>');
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
        const startIdx = s.indexOf('<think>');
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
          if (lastLt !== -1 && '<think>'.startsWith(s.slice(lastLt))) {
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

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });

      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === '[DONE]') continue;
        try {
          const json = JSON.parse(payload);
          if (json?.usage) {
            usage = normalizeUsage(json.usage);
          }
          const delta = json?.choices?.[0]?.delta;
          if (!delta) continue;
          if (delta.reasoning_content) {
            options.onThinking?.();
          }
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            emitFiltered(delta.content);
          }
        } catch {
          // Ignore partial SSE JSON lines
        }
      }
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
    recordLlmUsageLog({
      providerName: provider.name,
      model: provider.model_name,
      scene,
      durationMs: Date.now() - start,
      status: 'error',
      errorMessage: err?.message || String(err),
    });
    throw err;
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
  const parsed = extractJsonFromText<T>(res.content);
  return {
    data: parsed,
    providerName: res.providerName,
    modelName: res.modelName,
    latencyMs: res.latencyMs,
    usage: res.usage,
  };
}
