import { AuthError } from './auth-error.ts';
import type { AuthStep, Identity } from './auth-contract.ts';
import { helpdeskAccess } from './helpdesk-contract.ts';
import type { Profile } from './projects-contract.ts';

export type MobileGrant = { sessionToken: string; expiresAt: number };
export type MobileAuthResult =
  | Exclude<AuthStep, { kind: 'authenticated' }>
  | { kind: 'authenticated'; grant: MobileGrant; session: Extract<AuthStep, { kind: 'authenticated' }> };
export type MobileRecoveryResult =
  | { kind: 'recovery-sent'; challengeId: string; expiresAt: number }
  | { kind: 'recovery-verified'; resetGrant: string; expiresAt: number }
  | { kind: 'password-changed' }
  | Extract<AuthStep, { kind: 'rejected' }>;
export type MobileRequester = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'url' | 'headers' | 'json'>>;

const capabilityPattern = /^[a-z][a-z0-9_.:-]{0,95}$/;
const jwtPattern = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const opaquePattern = /^[A-Za-z0-9_-]{22,256}$/;

export function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

export function str(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value.trim() : typeof value === 'number' && Number.isFinite(value) ? String(value) : fallback;
}

export function firstStr(row: Record<string, unknown>, keys: readonly string[], fallback = ''): string {
  for (const key of keys) {
    const text = str(row[key]);
    if (text) return text;
  }
  return fallback;
}

export function posInt(value: unknown): number | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647) return value;
  if (typeof value === 'string' && /^[1-9]\d{0,9}$/.test(value.trim())) {
    const parsed = Number(value.trim());
    return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 2_147_483_647 ? parsed : null;
  }
  return null;
}

export function asList(value: unknown, keys: readonly string[] = ['items', 'data', 'list', 'results', 'rows']): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
  const body = asRecord(value);
  if (!body) return [];
  for (const key of keys) {
    if (Array.isArray(body[key])) {
      return (body[key] as unknown[]).map(asRecord).filter((item): item is Record<string, unknown> => item !== null);
    }
  }
  return [];
}

export function validMobileToken(token: unknown): token is string {
  return typeof token === 'string' && token.length <= 8192 && (jwtPattern.test(token) || opaquePattern.test(token));
}

export function mapMobileCapabilities(role: string, permissions: readonly string[]): string[] {
  const caps = new Set<string>(permissions.filter((entry) => capabilityPattern.test(entry)));
  const normalizedRole = role.trim().toLowerCase();
  const normalizedPerms = new Set(permissions.map((entry) => entry.trim().toLowerCase()));
  const hasPerm = (...names: string[]) => names.some((name) => normalizedPerms.has(name));

  // Map backend sidebar/module permissions and roles into native tab & action capabilities.
  const hasPms = normalizedPerms.size === 0 || hasPerm('home', 'pms', 'projects', 'tasks', 'dashboard', 'requirement_documents', 'kickoff');
  if (hasPms) {
    for (const cap of [
      'projects.read', 'projects.create', 'projects.requirement-author', 'projects.understanding-author',
      'projects.kickoff-register', 'projects.kickoff-schedule',
      'tasks.assigned-by-me', 'tasks.create', 'tasks.create-standalone', 'tasks.dates.request-revision',
    ]) caps.add(cap);
  }
  if (normalizedRole === 'md' || normalizedRole === 'admin' || hasPerm('requirement_documents', 'md', 'admin')) {
    caps.add('projects.requirement-review');
    caps.add('projects.understanding-review');
  }
  if (normalizedRole === 'head_projects' || normalizedRole === 'head projects' || normalizedRole === 'project_head') {
    caps.add('projects.understanding-review');
  }
  if (normalizedRole === 'sales_initiator' || normalizedRole === 'sales initiator' || normalizedRole === 'sales') {
    caps.add('projects.requirements-submitted');
  }
  if (normalizedPerms.size === 0 || hasPerm('home', 'helpdesk', 'tickets', 'support', 'service')) {
    caps.add(helpdeskAccess.incidents);
    caps.add(helpdeskAccess.create);
    if (normalizedRole !== 'requester' && normalizedRole !== 'client' && normalizedRole !== 'customer') {
      caps.add(helpdeskAccess.staff);
    }
  }
  return [...caps];
}

export function decodeMobileIdentity(item: Record<string, unknown>): Identity {
  const source = asRecord(item.user) ?? asRecord(item.identity) ?? item;
  const rawPerms = Array.isArray(source.permissions) ? source.permissions
    : Array.isArray(source.capabilities) ? source.capabilities
      : Array.isArray(item.permissions) ? item.permissions : [];
  const permissions = rawPerms.filter((entry): entry is string => typeof entry === 'string' && entry.trim().length > 0);
  const username = firstStr(source, ['username', 'userId', 'loginId'], firstStr(item, ['username']));
  const displayName = firstStr(source, ['fullname', 'fullName', 'displayName', 'name'], username);
  const companyCode = firstStr(source, ['companyCode', 'company_code'], firstStr(item, ['companyCode']));
  const companyName = firstStr(source, ['company', 'companyName', 'company_name'], companyCode || 'SCM');
  const role = firstStr(source, ['role', 'userRole'], 'User');
  const designation = firstStr(source, ['designation', 'title'], '');
  if (!username || !companyCode) throw new AuthError('bad-response');
  return {
    username,
    displayName: displayName || username,
    companyCode,
    companyName,
    role,
    designation,
    capabilities: mapMobileCapabilities(role, permissions),
  };
}

export function decodeMobileProfile(item: Record<string, unknown>): Profile {
  const source = asRecord(item.user) ?? asRecord(item.profile) ?? item;
  const branch = firstStr(source, ['branch', 'branchName']);
  return {
    email: firstStr(source, ['email', 'emailId', 'workEmail']),
    phone: firstStr(source, ['phone', 'mobile', 'mobileNo', 'contactNo']),
    location: firstStr(source, ['location']),
    site: firstStr(source, ['site']),
    department: firstStr(source, ['department', 'dept']),
    subdepartment: firstStr(source, ['subdepartment', 'subDepartment', 'subDept']),
    ...(branch ? { branch } : {}),
  };
}

export function createMobileRequester(baseUrl: URL, send: MobileRequester, timeoutMs = 9000) {
  return async function mobileRequest(
    path: string,
    options: { method?: 'GET' | 'POST'; body?: object; query?: Record<string, string | number | undefined>; signal?: AbortSignal; token?: string } = {},
  ): Promise<{ status: number; data: unknown }> {
    const cleanPath = path.replace(/^\/+/, '');
    const url = new URL(cleanPath, baseUrl);
    if (options.query) {
      for (const [key, value] of Object.entries(options.query)) {
        if (value !== undefined && String(value).length > 0) url.searchParams.set(key, String(value));
      }
    }
    const method = options.method ?? (options.body === undefined ? 'GET' : 'POST');
    const abort = new AbortController();
    const cancel = () => abort.abort();
    options.signal?.addEventListener('abort', cancel, { once: true });
    if (options.signal?.aborted) cancel();
    const timer = setTimeout(cancel, timeoutMs);
    try {
      const response = await send(url.href, {
        method,
        redirect: 'error',
        credentials: 'omit',
        signal: abort.signal,
        headers: {
          Accept: 'application/json',
          'Cache-Control': 'no-store',
          ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(options.token === undefined ? {} : { Authorization: `Bearer ${options.token}` }),
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
      });
      if (response.url !== url.href) throw new AuthError('bad-response');
      if (options.token && response.status === 401) throw new AuthError('expired');
      if (response.status === 204) return { status: 204, data: null };
      if (response.status >= 500) throw new AuthError('unavailable');
      if (response.status === 403 && options.token && !cleanPath.endsWith('/logout')) throw new AuthError('forbidden');
      if (response.status === 429) throw new AuthError('rate-limited');
      const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
      if (!contentType.includes('application/json')) {
        if (response.ok) return { status: response.status, data: null };
        throw new AuthError(response.status === 404 ? 'not-found' : 'bad-response');
      }
      const data = await response.json().catch(() => { throw new AuthError('bad-response'); });
      return { status: response.status, data };
    } catch (error) {
      throw error instanceof AuthError ? error : new AuthError('transport');
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', cancel);
    }
  };
}

export function createMobileAuthHandlers(baseUrl: URL, send: MobileRequester, timeoutMs = 9000) {
  const mobileRequest = createMobileRequester(baseUrl, send, timeoutMs);

  function parseAuthenticated(data: unknown, expectedAccount?: { companyCode: string; username: string }): MobileAuthResult {
    const item = asRecord(data);
    if (!item) throw new AuthError('bad-response');
    if (item.kind === 'rejected') {
      const reason = str(item.reason);
      if (reason === 'invalid-credentials' || reason === 'invalid-code' || reason === 'expired'
        || reason === 'rate-limited' || reason === 'account-unavailable' || reason === 'password-policy') {
        return { kind: 'rejected', reason };
      }
      return { kind: 'rejected', reason: 'invalid-credentials' };
    }
    const challengeToken = firstStr(item, ['challengeToken']);
    if (item.mfaRequired === true || (challengeToken && !item.token)) {
      if (!challengeToken) throw new AuthError('bad-response');
      const expiresIn = typeof item.expiresIn === 'number' && Number.isSafeInteger(item.expiresIn) && item.expiresIn > 0
        ? Math.min(item.expiresIn, 15 * 60_000) : 10 * 60_000;
      const maskedDestination = firstStr(item, ['maskedDestination', 'destination']);
      const method = str(item.method).toLowerCase() === 'sms' ? 'sms' : 'totp';
      return {
        kind: 'challenge',
        challengeId: challengeToken,
        expiresAt: Date.now() + expiresIn,
        method,
        canResend: false,
        ...(maskedDestination && method === 'sms' ? { maskedDestination } : {}),
      };
    }
    const token = item.token ?? item.accessToken ?? item.sessionToken;
    const tokenType = str(item.tokenType, 'Bearer');
    if (!validMobileToken(token) || tokenType.toLowerCase() !== 'bearer') throw new AuthError('bad-response');
    const expiresIn = typeof item.expiresIn === 'number' && Number.isSafeInteger(item.expiresIn) && item.expiresIn > 0
      ? item.expiresIn : 24 * 60 * 60_000;
    const expiresAt = Date.now() + expiresIn;
    const identity = decodeMobileIdentity(item);
    if (expectedAccount && (identity.username.toLowerCase() !== expectedAccount.username.toLowerCase()
      || identity.companyCode.toLowerCase() !== expectedAccount.companyCode.toLowerCase())) {
      throw new AuthError('bad-response');
    }
    return {
      kind: 'authenticated',
      session: { kind: 'authenticated', expiresAt, identity },
      grant: { sessionToken: token, expiresAt },
    };
  }

  return {
    signIn: async (details: { companyCode: string; username: string; password: string }, signal?: AbortSignal): Promise<MobileAuthResult> => {
      const account = { companyCode: details.companyCode.trim().toLowerCase(), username: details.username.trim(), password: details.password };
      const { status, data } = await mobileRequest('auth/login', { method: 'POST', body: account, signal });
      if (status === 401) return { kind: 'rejected', reason: 'invalid-credentials' };
      if (status === 403) return { kind: 'rejected', reason: 'account-unavailable' };
      if (status === 400 || status === 404) return { kind: 'rejected', reason: 'invalid-credentials' };
      return parseAuthenticated(data, account);
    },
    verifyOtp: async (challengeToken: string, otp: string, signal?: AbortSignal): Promise<MobileAuthResult> => {
      const { status, data } = await mobileRequest('auth/verify-otp', { method: 'POST', body: { challengeToken, otp }, signal });
      if (status === 401) {
        const msg = str(asRecord(data)?.message).toLowerCase();
        return { kind: 'rejected', reason: msg.includes('expir') ? 'expired' : 'invalid-code' };
      }
      if (status === 400) return { kind: 'rejected', reason: 'invalid-code' };
      return parseAuthenticated(data);
    },
    session: async (grant: MobileGrant, signal?: AbortSignal): Promise<Extract<AuthStep, { kind: 'authenticated' }>> => {
      if (grant.expiresAt <= Date.now() || !validMobileToken(grant.sessionToken)) throw new AuthError('expired');
      const { status, data } = await mobileRequest('auth/me', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError(status === 404 ? 'unavailable' : 'bad-response');
      const item = asRecord(data);
      if (!item) throw new AuthError('bad-response');
      return { kind: 'authenticated', expiresAt: grant.expiresAt, identity: decodeMobileIdentity(item) };
    },
    profile: async (grant: MobileGrant, signal?: AbortSignal): Promise<Profile> => {
      if (grant.expiresAt <= Date.now() || !validMobileToken(grant.sessionToken)) throw new AuthError('expired');
      const { status, data } = await mobileRequest('auth/me', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError(status === 404 ? 'unavailable' : 'bad-response');
      const item = asRecord(data);
      if (!item) throw new AuthError('bad-response');
      return decodeMobileProfile(item);
    },
    logout: async (grant: MobileGrant, signal?: AbortSignal): Promise<void> => {
      const { status } = await mobileRequest('auth/logout', { method: 'POST', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('bad-response');
    },
    changePassword: async (
      grant: MobileGrant,
      details: { oldPassword: string; newPassword: string; confirmPassword: string },
      signal?: AbortSignal,
    ): Promise<void> => {
      const { status, data } = await mobileRequest('auth/change-password', {
        method: 'POST', body: details, signal, token: grant.sessionToken,
      });
      if (status === 400 || status === 401 || status === 409) {
        const message = str(asRecord(data)?.message).toLowerCase();
        if (message.includes('old') || message.includes('current') || message.includes('invalid') || message.includes('incorrect')) {
          throw new AuthError('invalid-contact');
        }
        throw new AuthError('invalid-admin');
      }
      if (status >= 400) throw new AuthError('unavailable');
    },
    forgotPasswordRequest: async (details: { companyCode: string; username: string }, signal?: AbortSignal): Promise<MobileRecoveryResult> => {
      const body = { companyCode: details.companyCode.trim().toLowerCase(), username: details.username.trim() };
      const { status } = await mobileRequest('auth/forgot-password/request', { method: 'POST', body, signal });
      if (status === 404 || status === 400) return { kind: 'rejected', reason: 'account-unavailable' };
      if (status >= 400) throw new AuthError('unavailable');
      return { kind: 'recovery-sent', challengeId: 'mobile-otp', expiresAt: Date.now() + 10 * 60_000 };
    },
    forgotPasswordReset: async (
      details: { companyCode: string; username: string; otp: string; newPassword: string; confirmPassword: string },
      signal?: AbortSignal,
    ): Promise<MobileRecoveryResult> => {
      const body = {
        companyCode: details.companyCode.trim().toLowerCase(),
        username: details.username.trim(),
        otp: details.otp,
        newPassword: details.newPassword,
        confirmPassword: details.confirmPassword,
      };
      const { status, data } = await mobileRequest('auth/forgot-password/reset', { method: 'POST', body, signal });
      if (status === 400 || status === 401) {
        const msg = str(asRecord(data)?.message).toLowerCase();
        if (msg.includes('expir')) return { kind: 'rejected', reason: 'expired' };
        if (msg.includes('password')) return { kind: 'rejected', reason: 'password-policy' };
        return { kind: 'rejected', reason: 'invalid-code' };
      }
      if (status >= 400) throw new AuthError('unavailable');
      return { kind: 'password-changed' };
    },
  };
}
