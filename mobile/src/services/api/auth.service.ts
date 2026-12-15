import { ENDPOINTS } from '../../config/endpoints.ts';
import { validMobileToken, type AuthStep, type Grant, type AuthResult, type RecoveryResult } from '../../domain/auth/auth.contract.ts';
import { decodeMobileIdentity, decodeMobileProfile } from '../../domain/auth/capabilities.ts';
import { asRecord, firstStr, str } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { Profile } from '../../domain/projects/projects-contract.ts';
import type { HttpClient } from './axios-client.ts';

function parseAuthenticated(data: unknown, expectedAccount?: { companyCode: string; username: string }): AuthResult {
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

export function createAuthService(http: HttpClient) {
  return {
    async signIn(details: { companyCode: string; username: string; password: string }, signal?: AbortSignal): Promise<AuthResult> {
      const account = {
        companyCode: details.companyCode.trim().toLowerCase(),
        username: details.username.trim(),
        password: details.password,
      };
      try {
        const { status, data } = await http.request(ENDPOINTS.auth.login, {
          method: 'POST',
          body: account,
          signal,
          debugFeature: 'Login',
        });
        let parsed: AuthResult;
        if (status === 401) parsed = { kind: 'rejected', reason: 'invalid-credentials' };
        else if (status === 403) parsed = { kind: 'rejected', reason: 'account-unavailable' };
        else if (status === 400 || status === 404) parsed = { kind: 'rejected', reason: 'invalid-credentials' };
        else parsed = parseAuthenticated(data, account);

        console.log('[API][Login] RESULT', JSON.stringify({
          feature: 'Login',
          status,
          kind: parsed.kind,
          ...(parsed.kind === 'rejected' ? { reason: parsed.reason } : {}),
          ...(parsed.kind === 'challenge' ? { method: parsed.method } : {}),
          ...(parsed.kind === 'authenticated' ? {
            role: parsed.session.identity.role,
            companyCode: parsed.session.identity.companyCode,
            capabilities: parsed.session.identity.capabilities,
          } : {}),
        }));
        return parsed;
      } catch (error) {
        console.error('[API][Login] FAILED', JSON.stringify({
          feature: 'Login',
          errorCode: error instanceof AuthError ? error.code : null,
          message: error instanceof Error ? error.message : String(error),
        }));
        throw error;
      }
    },

    async verify(challengeToken: string, otp: string, signal?: AbortSignal): Promise<AuthResult> {
      const { status, data } = await http.request(ENDPOINTS.auth.verifyOtp, {
        method: 'POST',
        body: { challengeToken, otp },
        signal,
      });
      if (status === 401) {
        const msg = str(asRecord(data)?.message).toLowerCase();
        return { kind: 'rejected', reason: msg.includes('expir') ? 'expired' : 'invalid-code' };
      }
      if (status === 400) return { kind: 'rejected', reason: 'invalid-code' };
      return parseAuthenticated(data);
    },

    async resend(_challengeId: string, _signal?: AbortSignal): Promise<AuthResult> {
      return { kind: 'rejected', reason: 'rate-limited' };
    },

    async session(grant: Grant, signal?: AbortSignal): Promise<Extract<AuthStep, { kind: 'authenticated' }>> {
      if (grant.expiresAt <= Date.now() || !validMobileToken(grant.sessionToken)) throw new AuthError('expired');
      const { status, data } = await http.request(ENDPOINTS.auth.me, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError(status === 404 ? 'unavailable' : 'bad-response');
      const item = asRecord(data);
      if (!item) throw new AuthError('bad-response');
      return { kind: 'authenticated', expiresAt: grant.expiresAt, identity: decodeMobileIdentity(item) };
    },

    async profile(grant: Grant, signal?: AbortSignal): Promise<Profile> {
      if (grant.expiresAt <= Date.now() || !validMobileToken(grant.sessionToken)) throw new AuthError('expired');
      const options = { method: 'GET' as const, signal, token: grant.sessionToken };
      const profile = await http.request(ENDPOINTS.auth.profile, options);
      const { status, data } = profile.status === 404
        ? await http.request(ENDPOINTS.auth.me, options)
        : profile;
      if (status >= 400) throw new AuthError(status === 404 ? 'unavailable' : 'bad-response');
      const item = asRecord(data);
      if (!item) throw new AuthError('bad-response');
      return decodeMobileProfile(item);
    },

    async signOut(grant: Grant, signal?: AbortSignal): Promise<void> {
      const { status } = await http.request(ENDPOINTS.auth.logout, { method: 'POST', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('bad-response');
    },

    async changePassword(
      grant: Grant,
      details: { oldPassword: string; newPassword: string; confirmPassword: string },
      signal?: AbortSignal,
    ): Promise<void> {
      const { status, data } = await http.request(ENDPOINTS.auth.changePassword, {
        method: 'POST',
        body: details,
        signal,
        token: grant.sessionToken,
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

    async startRecovery(details: { companyCode: string; username: string; channel?: 'email' | 'sms' }, signal?: AbortSignal): Promise<RecoveryResult> {
      const body = { companyCode: details.companyCode.trim().toLowerCase(), username: details.username.trim() };
      const { status } = await http.request(ENDPOINTS.auth.forgotPasswordRequest, { method: 'POST', body, signal });
      if (status === 404 || status === 400) return { kind: 'rejected', reason: 'account-unavailable' };
      if (status >= 400) throw new AuthError('unavailable');
      return { kind: 'recovery-sent', challengeId: 'mobile-otp', expiresAt: Date.now() + 10 * 60_000 };
    },

    async resetMobilePassword(
      details: { companyCode: string; username: string; otp: string; newPassword: string; confirmPassword: string },
      signal?: AbortSignal,
    ): Promise<RecoveryResult> {
      const body = {
        companyCode: details.companyCode.trim().toLowerCase(),
        username: details.username.trim(),
        otp: details.otp,
        newPassword: details.newPassword,
        confirmPassword: details.confirmPassword,
      };
      const { status, data } = await http.request(ENDPOINTS.auth.forgotPasswordReset, { method: 'POST', body, signal });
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
