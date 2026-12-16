export type ConnectionConfig = { kind: 'configured'; url: URL } | { kind: 'unconfigured' | 'invalid' };

export type ApiConfig = {
  baseUrl: URL;
  mobileApiUrl: URL;
  authUrl: URL;
  lanHttp: boolean;
};

const localHosts = new Set(['127.0.0.1', 'localhost', '[::1]', '10.0.2.2']);
const privateIpv4 = /^(?:10(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;
const defaultDevServerUrl = 'http://192.168.0.175:8080';

function parseAllowedHosts(raw: string | undefined): ReadonlySet<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(',')
      .map((host) => host.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Validates and normalizes a remote backend base URL.
 * Enforces HTTPS unless LAN HTTP on a private IPv4 (or local dev host, or an explicit allowlisted host) is permitted.
 */
export function resolveServerUrl(
  value: string | undefined,
  allowLanHttp = false,
  development = typeof __DEV__ !== 'undefined' ? __DEV__ : false,
  allowedInsecureHttpHosts: ReadonlySet<string> = new Set(),
): { url: URL; lanHttp: boolean } | null {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!url.hostname || url.username || url.password || url.search || url.hash) return null;
    const isLocalHttp = development && url.protocol === 'http:' && localHosts.has(url.hostname);
    const isLanHttp = allowLanHttp && url.protocol === 'http:' && privateIpv4.test(url.hostname);
    const isAllowedInsecureHttp = allowLanHttp && url.protocol === 'http:' && allowedInsecureHttpHosts.has(url.hostname.toLowerCase());
    if (url.protocol !== 'https:' && !isLocalHttp && !isLanHttp && !isAllowedInsecureHttp) return null;
    url.pathname = url.pathname.replace(/\/+$/, '') + '/';
    return { url, lanHttp: isLanHttp || isLocalHttp };
  } catch {
    return null;
  }
}

export function resolveApiConfig(
  value: string | undefined,
  allowLanHttp = false,
  development = typeof __DEV__ !== 'undefined' ? __DEV__ : false,
  allowedInsecureHttpHosts: ReadonlySet<string> = new Set(),
): ApiConfig | null {
  const resolved = resolveServerUrl(value, allowLanHttp, development, allowedInsecureHttpHosts);
  if (!resolved) return null;
  const mobileApiUrl = new URL('api/mobile/', resolved.url);
  const authUrl = new URL('auth/', mobileApiUrl);
  return {
    baseUrl: resolved.url,
    mobileApiUrl,
    authUrl,
    lanHttp: resolved.lanHttp,
  };
}

export function resolveConnection(
  value: string | undefined,
  development: boolean,
  allowLanHttp = false,
  allowedInsecureHttpHosts: ReadonlySet<string> = new Set(),
): ConnectionConfig {
  if (!value?.trim()) return { kind: 'unconfigured' };
  const resolved = resolveServerUrl(value, allowLanHttp, development, allowedInsecureHttpHosts);
  return resolved ? { kind: 'configured', url: resolved.url } : { kind: 'invalid' };
}

const isDev = typeof __DEV__ !== 'undefined' ? __DEV__ : false;
const rawBaseUrl = process.env.EXPO_PUBLIC_API_BASE_URL
  ?? process.env.EXPO_PUBLIC_SCM_URL
  ?? (isDev ? defaultDevServerUrl : undefined);
const allowLanHttp = process.env.EXPO_PUBLIC_ALLOW_LAN_HTTP === '1'
  || process.env.EXPO_PUBLIC_SCM_IOS_LAN_HTTP === '1'
  || isDev;
const configuredInsecureHttpHosts = parseAllowedHosts(process.env.EXPO_PUBLIC_ALLOW_INSECURE_HTTP_HOSTS);

export const apiConfig: ApiConfig | null = resolveApiConfig(rawBaseUrl, allowLanHttp, isDev, configuredInsecureHttpHosts);
export const connectionConfig: ConnectionConfig = resolveConnection(rawBaseUrl, isDev, allowLanHttp, configuredInsecureHttpHosts);
