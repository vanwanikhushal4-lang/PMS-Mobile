import { create as createAxios, isAxiosError, type AxiosError, type AxiosInstance, type AxiosProgressEvent, type AxiosRequestConfig } from 'axios';
import { AuthError } from '../../domain/errors.ts';

export type ApiRequestOptions = {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE';
  body?: object;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
  token?: string;
  timeoutMs?: number;
  debugFeature?: string;
  idempotencyKey?: string;
};

export type ApiUploadOptions = {
  formData: FormData;
  signal?: AbortSignal;
  token?: string;
  timeoutMs?: number;
  headers?: Record<string, string>;
};

export type ApiDownloadOptions = {
  method?: 'GET' | 'POST';
  body?: object;
  accept?: string;
  signal?: AbortSignal;
  token?: string;
  timeoutMs?: number;
  onProgress?: (percent: number | null) => void;
};

export type ApiResponse<T = unknown> = {
  status: number;
  headers: Record<string, string>;
  data: T;
};

export type HttpClient = ReturnType<typeof createHttpClient>;

const sensitiveHeaderKey = /auth|token|cookie|key|secret|pass/i;
const sensitiveBodyKey = /pass|password|otp|token|secret|authorization|cookie|setupuri/i;
const sensitiveDashboardKey = /auth|token|cookie|key|secret|pass|email|phone|mobile|name|user|person|address|birth|gender|employee|contact|identity|national|tax|passport|ssn|message|description|remark|note|comment|title/i;
const sensitiveDashboardText = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b|\+?\d[\d\s().-]{6,}\d/gi;

function sanitizeHeaders(headers: Record<string, string>): Record<string, string> {
  const sanitized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    sanitized[key] = sensitiveHeaderKey.test(key) ? '[REDACTED]' : value;
  }
  return sanitized;
}

function redactSensitive(value: unknown): unknown {
  if (value === null || value === undefined) return value;
  if (Array.isArray(value)) return value.map(redactSensitive);
  if (typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    result[key] = sensitiveBodyKey.test(key) ? '[REDACTED]' : redactSensitive(entry);
  }
  return result;
}

function redactDashboardData(value: unknown): unknown {
  if (typeof value === 'string') return value.replace(sensitiveDashboardText, '[REDACTED]');
  if (Array.isArray(value)) return value.map(redactDashboardData);
  if (value === null || typeof value !== 'object') return value;
  const result: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    result[key] = sensitiveDashboardKey.test(key) ? '[REDACTED]' : redactDashboardData(entry);
  }
  return result;
}

function redactDebugData(feature: string | undefined, value: unknown): unknown {
  return feature === 'Dashboard' ? redactDashboardData(value) : redactSensitive(value);
}

function queryMap(url: URL): Record<string, string> {
  const params: Record<string, string> = {};
  url.searchParams.forEach((value, key) => {
    params[key] = value;
  });
  return params;
}

function normalizeHeaders(raw: Record<string, unknown> | undefined): Record<string, string> {
  const normalized: Record<string, string> = {};
  if (!raw) return normalized;
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value === 'string') normalized[key.toLowerCase()] = value;
    else if (Array.isArray(value)) normalized[key.toLowerCase()] = value.join(', ');
  }
  return normalized;
}

function resolveTargetUrl(baseUrl: URL, path: string, query?: Record<string, string | number | undefined>): URL {
  const cleanPath = path.replace(/^\/+/, '');
  const url = new URL(cleanPath, baseUrl);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && String(value).length > 0) {
        url.searchParams.set(key, String(value));
      }
    }
  }
  return url;
}

function checkResponseOrigin(expectedUrl: URL, responseUrl: unknown) {
  if (typeof responseUrl === 'string' && responseUrl.length > 0 && responseUrl !== expectedUrl.href) {
    throw new AuthError('bad-response');
  }
}

export function createAxiosInstance(timeoutMs = 9000): AxiosInstance {
  return createAxios({
    timeout: timeoutMs,
    maxRedirects: 0,
    withCredentials: false,
    validateStatus: () => true,
    headers: {
      Accept: 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

export function createHttpClient(baseUrl: URL, instance: AxiosInstance = createAxiosInstance(), defaultTimeoutMs = 9000) {
  async function execute<T = unknown>(
    url: URL,
    config: AxiosRequestConfig,
    token?: string,
    skipNoAuthRedirects = true,
    debugFeature?: string,
  ): Promise<ApiResponse<T>> {
    const startedAt = debugFeature ? Date.now() : 0;
    const method = (config.method ?? 'GET').toUpperCase();
    let loggedResponse = false;
    let loggedHttpError = false;
    let responseStatus: number | null = null;
    if (debugFeature) {
      console.log(`[API][${debugFeature}] REQUEST`, JSON.stringify({
        feature: debugFeature,
        method,
        url: url.href,
        query: queryMap(url),
        headers: sanitizeHeaders((config.headers as Record<string, string> | undefined) ?? {}),
        body: config.data === undefined ? null : redactDebugData(debugFeature, config.data),
      }));
    }
    try {
      const response = await instance.request<T>({
        ...config,
        url: url.href,
        maxRedirects: 0,
        withCredentials: false,
        validateStatus: () => true,
      });

      const headers = normalizeHeaders(response.headers as Record<string, unknown> | undefined);
      const status = response.status;
      responseStatus = status;
      if (debugFeature) {
        loggedResponse = true;
        console.log(`[API][${debugFeature}] RESPONSE`, JSON.stringify({
          feature: debugFeature,
          method,
          url: url.href,
          status,
          durationMs: Date.now() - startedAt,
          body: redactDebugData(debugFeature, response.data),
        }));
        if (debugFeature === 'Dashboard' && status >= 400) {
          loggedHttpError = true;
          console.error(`[API][${debugFeature}] ERROR`, JSON.stringify({
            feature: debugFeature,
            method,
            url: url.href,
            status,
            durationMs: Date.now() - startedAt,
            errorCode: 'http_error',
            body: redactDebugData(debugFeature, response.data),
          }));
        }
      }

      const responseUrl = (response.request as { responseURL?: string; res?: { responseUrl?: string } } | undefined)?.responseURL
        ?? (response.request as { res?: { responseUrl?: string } } | undefined)?.res?.responseUrl;
      if (skipNoAuthRedirects) checkResponseOrigin(url, responseUrl);

      if (token && status === 401) throw new AuthError('expired');
      if (status >= 500) throw new AuthError('unavailable');
      if (status === 403 && token && !url.pathname.endsWith('/logout') && !url.pathname.endsWith('/sign-out')) {
        throw new AuthError('forbidden');
      }
      if (status === 429) throw new AuthError('rate-limited');

      return { status, headers, data: response.data };
    } catch (error) {
      if (debugFeature && !loggedResponse) {
        console.error(`[API][${debugFeature}] ERROR`, JSON.stringify({
          feature: debugFeature,
          method,
          url: url.href,
          durationMs: Date.now() - startedAt,
          status: isAxiosError(error) ? (error.response?.status ?? responseStatus) : responseStatus,
          errorCode: isAxiosError(error) ? (error.code ?? null) : error instanceof AuthError ? error.code : null,
          message: debugFeature === 'Dashboard' ? undefined : error instanceof Error ? error.message : String(error),
          body: isAxiosError(error) && error.response ? redactDebugData(debugFeature, error.response.data) : undefined,
        }));
      } else if (debugFeature && error instanceof AuthError && !loggedHttpError) {
        console.error(`[API][${debugFeature}] ERROR`, JSON.stringify({
          feature: debugFeature,
          method,
          url: url.href,
          durationMs: Date.now() - startedAt,
          status: responseStatus,
          errorCode: error.code,
          message: debugFeature === 'Dashboard' ? undefined : error.message,
        }));
      }
      if (error instanceof AuthError) throw error;
      if (isAxiosError(error)) {
        if (error.response) {
          const status = error.response.status;
          if (token && status === 401) throw new AuthError('expired');
          if (status >= 500) throw new AuthError('unavailable');
          if (status === 403 && token) throw new AuthError('forbidden');
          if (status === 429) throw new AuthError('rate-limited');
        }
        const axiosErr = error as AxiosError;
        if (axiosErr.code === 'ECONNABORTED' || axiosErr.code === 'ERR_CANCELED') {
          throw new AuthError('transport');
        }
      }
      throw new AuthError('transport');
    }
  }

  return {
    baseUrl,

    async request<T = unknown>(path: string, options: ApiRequestOptions = {}): Promise<ApiResponse<T>> {
      const url = resolveTargetUrl(baseUrl, path, options.query);
      const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'Cache-Control': 'no-store',
        ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(options.token === undefined ? {} : { Authorization: `Bearer ${options.token}` }),
        ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
      };
      const result = await execute<T>(
        url,
        {
          method,
          headers,
          data: options.body,
          signal: options.signal,
          timeout: options.timeoutMs ?? defaultTimeoutMs,
        },
        options.token,
        true,
        options.debugFeature,
      );

      if (result.status === 204) {
        return { status: 204, headers: result.headers, data: null as T };
      }

      const contentType = result.headers['content-type']?.toLowerCase() ?? '';
      if (contentType && !contentType.includes('application/json')) {
        if (result.status >= 200 && result.status < 300) {
          return { status: result.status, headers: result.headers, data: null as T };
        }
        throw new AuthError(result.status === 404 ? 'not-found' : 'bad-response');
      }

      return result;
    },

    async upload<T = unknown>(path: string, options: ApiUploadOptions): Promise<ApiResponse<T>> {
      const url = resolveTargetUrl(baseUrl, path);
      return execute<T>(
        url,
        {
          method: 'POST',
          data: options.formData,
          signal: options.signal,
          timeout: options.timeoutMs ?? 90_000,
          transformRequest: [(data) => data],
          headers: {
            Accept: 'application/json',
            'Content-Type': 'multipart/form-data',
            'Cache-Control': 'no-store',
            ...(options.token === undefined ? {} : { Authorization: `Bearer ${options.token}` }),
            ...options.headers,
          },
        },
        options.token,
      );
    },

    async download(path: string, options: ApiDownloadOptions): Promise<ApiResponse<ArrayBuffer>> {
      const url = resolveTargetUrl(baseUrl, path);
      let lastPercent = -1;
      return execute<ArrayBuffer>(
        url,
        {
          method: options.method ?? 'GET',
          data: options.body,
          signal: options.signal,
          timeout: options.timeoutMs ?? 30_000,
          responseType: 'arraybuffer',
          headers: {
            Accept: options.accept ?? '*/*',
            ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(options.token === undefined ? {} : { Authorization: `Bearer ${options.token}` }),
          },
          onDownloadProgress: (event: AxiosProgressEvent) => {
            if (!options.onProgress) return;
            if (event.total && event.total > 0) {
              const percent = Math.min(100, Math.floor((event.loaded / event.total) * 20) * 5);
              if (percent !== lastPercent) {
                lastPercent = percent;
                options.onProgress(percent);
              }
            } else {
              options.onProgress(null);
            }
          },
        },
        options.token,
      );
    },
  };
}
