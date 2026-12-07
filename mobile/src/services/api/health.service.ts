import { isAxiosError, type AxiosInstance } from 'axios';
import { ENDPOINTS } from '../../config/endpoints.ts';
import { createAxiosInstance } from './axios-client.ts';

export type ProbeResult =
  | { kind: 'reachable' }
  | { kind: 'http'; status: number }
  | { kind: 'not-scm' | 'timeout' | 'cancelled' | 'unreachable' };

/**
 * Checks the remote server health endpoint (`GET /health`) using Axios without authenticating.
 */
export async function probeServerHealth(
  baseUrl: URL,
  {
    signal,
    timeoutMs = 6500,
    http = createAxiosInstance(timeoutMs),
  }: {
    signal?: AbortSignal;
    timeoutMs?: number;
    http?: AxiosInstance;
  } = {},
): Promise<ProbeResult> {
  if (signal?.aborted) return { kind: 'cancelled' };

  const healthUrl = new URL(ENDPOINTS.health, baseUrl);
  const controller = new AbortController();
  let timedOut = false;
  let cancelled = false;

  const onAbort = () => {
    cancelled = true;
    controller.abort();
  };
  signal?.addEventListener('abort', onAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  try {
    const response = await http.request({
      url: healthUrl.href,
      method: 'GET',
      signal: controller.signal,
      timeout: timeoutMs,
      withCredentials: false,
      maxRedirects: 0,
      validateStatus: () => true,
      headers: { Accept: 'application/json' },
    });

    if (response.status < 200 || response.status >= 300) {
      return { kind: 'http', status: response.status };
    }

    const responseUrl = (response.request as { responseURL?: string; res?: { responseUrl?: string } } | undefined)?.responseURL
      ?? (response.request as { res?: { responseUrl?: string } } | undefined)?.res?.responseUrl;
    if (typeof responseUrl === 'string' && responseUrl.length > 0) {
      const finalUrl = new URL(responseUrl);
      if (finalUrl.origin !== healthUrl.origin) return { kind: 'not-scm' };
    }

    const headers = response.headers as Record<string, unknown> | undefined;
    const rawContentType = headers?.['content-type'];
    const contentType = typeof rawContentType === 'string' ? rawContentType.toLowerCase() : '';
    if (contentType.startsWith('text/html')) return { kind: 'not-scm' };

    const data: unknown = response.data;
    if (typeof data === 'string') {
      if (data.trim().startsWith('<')) return { kind: 'not-scm' };
    } else if (data !== null && typeof data === 'object' && !Array.isArray(data)) {
      const record = data as Record<string, unknown>;
      if (record.ok === false || (typeof record.status === 'string' && record.status.toUpperCase() === 'DOWN')) {
        return { kind: 'not-scm' };
      }
    } else if (contentType.includes('application/json')) {
      return { kind: 'not-scm' };
    }

    return { kind: 'reachable' };
  } catch (error) {
    if (cancelled || signal?.aborted) return { kind: 'cancelled' };
    if (timedOut || (isAxiosError(error) && error.code === 'ECONNABORTED')) return { kind: 'timeout' };
    return { kind: 'unreachable' };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
