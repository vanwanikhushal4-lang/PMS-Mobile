export type ConnectionConfig = { kind: 'configured'; url: URL } | { kind: 'unconfigured' | 'invalid' };

export type ProbeResult =
  | { kind: 'reachable' }
  | { kind: 'http'; status: number }
  | { kind: 'not-scm' | 'timeout' | 'cancelled' | 'unreachable' };

const localDevelopment = new Set(['127.0.0.1', 'localhost', '[::1]', '10.0.2.2']);
const privateIpv4 = /^(?:10(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;

export function resolveConnection(value: string | undefined, development: boolean, allowLanHttp = false): ConnectionConfig {
  if (!value?.trim()) return { kind: 'unconfigured' };
  try {
    const url = new URL(value.trim());
    if (url.username || url.password || url.search || url.hash || !url.hostname) return { kind: 'invalid' };
    const localHttp = development && url.protocol === 'http:' && localDevelopment.has(url.hostname);
    const lanHttp = development && allowLanHttp && url.protocol === 'http:' && privateIpv4.test(url.hostname);
    if (url.protocol !== 'https:' && !localHttp && !lanHttp) {
      return { kind: 'invalid' };
    }
    url.pathname = url.pathname.replace(/\/+$/, '') + '/';
    return { kind: 'configured', url };
  } catch {
    return { kind: 'invalid' };
  }
}

export async function probeScm(url: URL, { signal, timeoutMs = 6500, fetcher = fetch }: {
  signal?: AbortSignal;
  timeoutMs?: number;
  fetcher?: typeof fetch;
} = {}): Promise<ProbeResult> {
  if (signal?.aborted) return { kind: 'cancelled' };
  const controller = new AbortController();
  let finishEarly: (result: ProbeResult) => void = () => {};
  const early = new Promise<ProbeResult>((resolve) => { finishEarly = resolve; });
  const end = (kind: 'cancelled' | 'timeout') => {
    finishEarly({ kind });
    controller.abort();
  };
  const cancel = () => end('cancelled');
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => end('timeout'), timeoutMs);
  const healthUrl = new URL('health', url);
  const request = async (): Promise<ProbeResult> => {
    try {
      const response = await fetcher(healthUrl.href, {
        method: 'GET',
        credentials: 'omit',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!response.ok) return { kind: 'http', status: response.status };
      const finalUrl = response.url ? new URL(response.url) : null;
      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!finalUrl || finalUrl.origin !== healthUrl.origin || contentType.startsWith('text/html')) {
        return { kind: 'not-scm' };
      }
      if (contentType.includes('application/json')) {
        const data: unknown = await response.json().catch(() => null);
        if (data === null || typeof data !== 'object' || Array.isArray(data)) return { kind: 'not-scm' };
        const record = data as Record<string, unknown>;
        if (record.ok === false || (typeof record.status === 'string' && record.status.toUpperCase() === 'DOWN')) {
          return { kind: 'not-scm' };
        }
      }
      return { kind: 'reachable' };
    } catch {
      return { kind: 'unreachable' };
    }
  };
  try {
    return await Promise.race([early, request()]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}
