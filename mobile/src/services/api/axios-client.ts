import { create as createAxios, isAxiosError, type AxiosError, type AxiosInstance, type AxiosProgressEvent, type AxiosRequestConfig } from 'axios';
import { AuthError } from '../../domain/errors.ts';

export type ApiRequestOptions = {
  method?: 'GET' | 'POST';
  body?: object;
  query?: Record<string, string | number | undefined>;
  signal?: AbortSignal;
  token?: string;
  timeoutMs?: number;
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
  ): Promise<ApiResponse<T>> {
    try {
      const response = await instance.request<T>({
        ...config,
        url: url.href,
        maxRedirects: 0,
        withCredentials: false,
        validateStatus: () => true,
      });

      const responseUrl = (response.request as { responseURL?: string; res?: { responseUrl?: string } } | undefined)?.responseURL
        ?? (response.request as { res?: { responseUrl?: string } } | undefined)?.res?.responseUrl;
      if (skipNoAuthRedirects) checkResponseOrigin(url, responseUrl);

      const headers = normalizeHeaders(response.headers as Record<string, unknown> | undefined);
      const status = response.status;

      if (token && status === 401) throw new AuthError('expired');
      if (status >= 500) throw new AuthError('unavailable');
      if (status === 403 && token && !url.pathname.endsWith('/logout') && !url.pathname.endsWith('/sign-out')) {
        throw new AuthError('forbidden');
      }
      if (status === 429) throw new AuthError('rate-limited');

      return { status, headers, data: response.data };
    } catch (error) {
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
