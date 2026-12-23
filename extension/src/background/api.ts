import { normalizeApiBase } from '../shared/sites.ts';
import type {
  AiExtractRequest,
  AiExtractResponse,
  BackgroundResponse,
  CaptureJobStatus,
  CaptureRequest,
  CaptureResponse,
  ExtensionConfig,
  OneClickCaptureRequest,
  OneClickCaptureResponse,
  OutreachRequest,
  OutreachResponse,
  PingResponse,
  RadarRequest,
  RadarResponse,
} from '../shared/types.ts';

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

interface RequestOptions {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
  timeoutMs: number;
  config: ExtensionConfig;
  fetchImpl?: FetchLike;
}

export async function workbenchRequest<T>(opts: RequestOptions): Promise<BackgroundResponse<T>> {
  const base = normalizeApiBase(opts.config.apiBase);
  const token = (opts.config.token || '').trim();
  const url = `${base}${opts.path}`;
  const doFetch: FetchLike = opts.fetchImpl ?? fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs);

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (token) {
    headers['X-Workbench-Token'] = token;
  }
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  try {
    const res = await doFetch(url, {
      method: opts.method,
      headers,
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      signal: controller.signal,
    });

    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    let parseFailed = false;
    if (text) {
      try {
        parsed = JSON.parse(text) as Record<string, unknown>;
      } catch {
        parsed = null;
        parseFailed = true;
      }
    }

    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        code: 'UNAUTHORIZED',
        status: res.status,
        error:
          (parsed?.error as string) ||
          '配对 Token 无效或未配置，请在腿毛工作台「设置页」复制最新配对 Token',
      };
    }

    if (!res.ok) {
      const serverMsg = (parsed?.error as string) || (parsed?.message as string) || '';
      if (res.status === 404) {
        return {
          ok: false,
          code: 'HTTP_ERROR',
          status: res.status,
          error: serverMsg || '插件接口不存在（404），请确认腿毛工作台后端已启动最新版本',
        };
      }
      return {
        ok: false,
        code: 'HTTP_ERROR',
        status: res.status,
        error: serverMsg || `工作台请求失败（HTTP ${res.status}）`,
      };
    }

    if (parseFailed || !parsed) {
      return {
        ok: false,
        code: 'HTTP_ERROR',
        status: res.status,
        error: `工作台返回内容为空或不是有效 JSON，请确认本地服务地址（${base}）指向腿毛工作台`,
      };
    }

    return {
      ok: true,
      data: parsed as T,
    };
  } catch (err) {
    if ((err as { name?: string } | null)?.name === 'AbortError') {
      return {
        ok: false,
        code: 'TIMEOUT',
        error: '请求超时：工作台处理时间较长，请检查本地服务或 AI 模型连通性',
      };
    }
    return {
      ok: false,
      code: 'NETWORK',
      error: `无法连接本地腿毛工作台（${base}），请确认工作台已运行`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export function apiPing(config: ExtensionConfig, fetchImpl?: FetchLike): Promise<BackgroundResponse<PingResponse>> {
  return workbenchRequest<PingResponse>({
    method: 'GET',
    path: '/api/extension/ping',
    timeoutMs: 10_000,
    config,
    fetchImpl,
  });
}

export function apiRadar(
  config: ExtensionConfig,
  payload: RadarRequest,
  fetchImpl?: FetchLike
): Promise<BackgroundResponse<RadarResponse>> {
  return workbenchRequest<RadarResponse>({
    method: 'POST',
    path: '/api/extension/radar',
    body: payload,
    timeoutMs: 20_000,
    config,
    fetchImpl,
  });
}

export function apiExtract(
  config: ExtensionConfig,
  payload: AiExtractRequest,
  fetchImpl?: FetchLike
): Promise<BackgroundResponse<AiExtractResponse>> {
  return workbenchRequest<AiExtractResponse>({
    method: 'POST',
    path: '/api/extension/extract',
    body: payload,
    timeoutMs: 120_000,
    config,
    fetchImpl,
  });
}

export function apiCapture(
  config: ExtensionConfig,
  payload: CaptureRequest,
  fetchImpl?: FetchLike
): Promise<BackgroundResponse<CaptureResponse>> {
  return workbenchRequest<CaptureResponse>({
    method: 'POST',
    path: '/api/extension/capture',
    body: payload,
    timeoutMs: 90_000,
    config,
    fetchImpl,
  });
}

export function apiOutreach(
  config: ExtensionConfig,
  payload: OutreachRequest,
  fetchImpl?: FetchLike
): Promise<BackgroundResponse<OutreachResponse>> {
  return workbenchRequest<OutreachResponse>({
    method: 'POST',
    path: '/api/extension/outreach',
    body: payload,
    timeoutMs: 60_000,
    config,
    fetchImpl,
  });
}

export function apiOneClickCapture(
  config: ExtensionConfig,
  payload: OneClickCaptureRequest,
  fetchImpl?: FetchLike
): Promise<BackgroundResponse<OneClickCaptureResponse>> {
  return workbenchRequest<OneClickCaptureResponse>({
    method: 'POST',
    path: '/api/extension/one-click-capture',
    body: payload,
    timeoutMs: 25_000,
    config,
    fetchImpl,
  });
}

export function apiGetCaptureJob(
  config: ExtensionConfig,
  jobId: number,
  fetchImpl?: FetchLike
): Promise<BackgroundResponse<CaptureJobStatus>> {
  return workbenchRequest<CaptureJobStatus>({
    method: 'GET',
    path: `/api/extension/capture-jobs/${encodeURIComponent(String(jobId))}`,
    timeoutMs: 10_000,
    config,
    fetchImpl,
  });
}
