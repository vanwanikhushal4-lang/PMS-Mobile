import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createFixture } from '../../tools/scm_auth_fixture.mjs';
import { AuthError, createAuthClient, resolveAuthConfig, resolveIosAuthConfig, restoreGrant } from '../src/scm/auth-api.ts';

const credentials = (username) => ({ companyCode: 'QA-OPS', username, password: 'SCM-qa-only-2026' });
async function fixture(t, options) {
  const server = createFixture(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }));
  const config = resolveAuthConfig(`http://127.0.0.1:${server.address().port}/mobile/v1/auth/`, true);
  return { client: createAuthClient(config), config };
}

test('isolates loopback fixtures from production and rejects ambiguous endpoints', () => {
  for (const url of ['http://127.0.0.1:8084/mobile/v1/auth/', 'https://scm.test/', 'https://u:p@scm.test/mobile/v1/auth/', 'https://scm.test/mobile/v1/auth/?x=3']) assert.equal(resolveAuthConfig(url), null);
  assert.equal(resolveAuthConfig('http://192.168.0.3/mobile/v1/auth/', true), null);
  assert.equal(resolveAuthConfig('https://scm.test/SCM/mobile/v1/auth').url.href, 'https://scm.test/SCM/mobile/v1/auth/');
});

test('shared iPhone sign-in uses the web URL and the native JSON session contract', async () => {
  const config = resolveAuthConfig('https://scm.test/SCM/mobile/v1/auth/', false, true);
  const expiresAt = Date.now() + 90_000;
  const auth = { kind: 'authenticated', expiresAt, sessionToken: 'test_session_token_only_fixture', identity: {
    username: 'test-developer', displayName: 'Test Developer', companyCode: 'QA-OPS', companyName: 'SCM Test',
    role: 'Developer', designation: '', capabilities: ['tasks.assigned-to-me'],
  } };
  const calls = [];
  const client = createAuthClient(config, async (url, init) => {
    calls.push({ url, init });
    return { url, ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => auth };
  });
  const account = credentials('test-developer');
  const result = await client.signIn(account);
  assert.equal(result.kind, 'authenticated');
  assert.equal(calls[0].url, 'https://scm.test/SCM/login/loginNew');
  assert.equal(calls[0].init.method, 'POST');
  assert.equal(calls[0].init.redirect, 'error');
  assert.equal(calls[0].init.credentials, 'omit');
  assert.deepEqual(JSON.parse(calls[0].init.body), account);
  await client.session(result.grant);
  assert.equal(calls[1].url, 'https://scm.test/SCM/mobile/v1/auth/session');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer ' + auth.sessionToken);

  const legacy = createAuthClient(config, async (url) => ({ url, ok: true, status: 200,
    headers: new Headers({ 'content-type': 'application/json' }), json: async () => [{ DB_VERIFICATION: 'success' }] }));
  await assert.rejects(() => legacy.signIn(account), { code: 'bad-response' });
  assert.equal(resolveAuthConfig('http://192.168.0.175:8080/mobile/v1/auth/', false, true), null);
  assert.equal(resolveAuthConfig('http://127.0.0.1:8080/mobile/v1/auth/', true, true).sharedSignIn, undefined);
});

test('iPhone auth accepts the new JWT response and validates later reads with /me', async () => {
  const config = resolveIosAuthConfig('https://scm.test/SCM/api/mobile/auth');
  const token = 'fixtureHeader.fixturePayload.fixtureSignature';
  const me = { username: 'demo-developer', fullname: 'Demo Developer', companyCode: 'vspl', company: 'Demo Company',
    role: 'Developer', designation: 'Software Developer', department: 'Product', branch: 'Mumbai', permissions: ['Home'] };
  const calls = [];
  const client = createAuthClient(config, async (url, init) => {
    calls.push({ url, init });
    const login = url.endsWith('/login');
    const data = login ? { ...me, token, tokenType: 'Bearer', expiresIn: 86_400_000, mfaRequired: false } : me;
    return { url, ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json' }), json: async () => data };
  });
  const account = { ...credentials('demo-developer'), companyCode: 'VSPL' };
  const result = await client.signIn(account);
  assert.equal(result.kind, 'authenticated');
  assert.equal(result.session.identity.role, 'Developer');
  assert.deepEqual(result.session.identity.capabilities, []);
  assert.equal(calls[0].url, 'https://scm.test/SCM/api/mobile/auth/login');
  assert.deepEqual(JSON.parse(calls[0].init.body), { ...account, companyCode: 'vspl' });
  assert.equal(calls[0].init.credentials, 'omit');
  assert.equal(calls[0].init.redirect, 'error');
  const endpoint = config.iosAuthUrl.href;
  const stored = JSON.stringify({ endpoint, ...result.grant });
  assert.deepEqual(restoreGrant(stored, endpoint), result.grant);
  assert.equal(restoreGrant(stored, config.url.href), null);
  assert.equal(restoreGrant(stored, endpoint, result.grant.expiresAt), null);
  assert.deepEqual(await client.session(result.grant), result.session);
  assert.equal(calls[1].url, 'https://scm.test/SCM/api/mobile/auth/me');
  assert.equal(calls[1].init.headers.Authorization, 'Bearer ' + token);
  assert.equal((await client.profile(result.grant)).branch, 'Mumbai');
  assert.equal(calls[2].url, calls[1].url);
  await client.signOut(result.grant);
  assert.equal(calls.length, 3);
});

test('iPhone login rejects a pending proof, wrong identity, invalid JWT and LAN HTTP', async () => {
  assert.equal(resolveIosAuthConfig('http://192.168.0.175:8080/api/mobile/auth/', true), null);
  assert.equal(resolveIosAuthConfig('http://127.0.0.1:8080/api/mobile/auth/', true).fixture, true);
  const config = resolveIosAuthConfig('https://scm.test/api/mobile/auth/');
  const account = { ...credentials('dev'), companyCode: 'VSPL' };
  const valid = { token: 'fixtureHeader.fixturePayload.fixtureSignature', username: 'dev', fullname: 'Demo Developer', companyCode: 'vspl',
    company: 'Demo Company', role: 'Developer', permissions: ['Home'], tokenType: 'Bearer', expiresIn: 86_400_000, mfaRequired: false };
  const client = (payload, status = 200) => createAuthClient(config, async (url) => ({ url, ok: status === 200, status,
    headers: new Headers({ 'content-type': 'application/json' }), json: async () => payload }));
  assert.deepEqual(await client({ message: 'Invalid credentials' }, 401).signIn(account), { kind: 'rejected', reason: 'invalid-credentials' });
  assert.deepEqual(await client({ ...valid, mfaRequired: true }).signIn(account), { kind: 'rejected', reason: 'account-unavailable' });
  await assert.rejects(() => client({ ...valid, companyCode: 'other' }).signIn(account), { code: 'bad-response' });
  await assert.rejects(() => client({ ...valid, token: 'invalid' }).signIn(account), { code: 'bad-response' });
  await assert.rejects(() => client({}, 401).session({ sessionToken: valid.token, expiresAt: Date.now() + 10_000 }), { code: 'expired' });
});

test('LAN login requires an explicit opt-in and a private IP for the new iPhone API', () => {
  const endpoint = 'http://192.168.0.175:8080/api/mobile/auth/';
  assert.equal(resolveIosAuthConfig(endpoint), null);
  assert.equal(resolveIosAuthConfig(endpoint, true), null);
  const config = resolveIosAuthConfig(endpoint, false, true);
  assert.equal(config.iosAuthUrl.href, endpoint);
  assert.equal(config.lanHttp, true);
  assert.equal(config.fixture, false);
  for (const url of ['http://scm.example.com/api/mobile/auth/', 'http://8.8.8.8/api/mobile/auth/',
    'http://192.168.0.175:8080/api/mobile/auth/?key=value', 'http://192.168.0.175:8080/login/']) {
    assert.equal(resolveIosAuthConfig(url, false, true), null);
  }
  assert.equal(resolveAuthConfig('http://192.168.0.175:8080/mobile/v1/auth/', true), null);
});

test('sign-in, server validation and logout require the same live grant', async (t) => {
  const { client, config } = await fixture(t);
  assert.equal((await client.signIn({ ...credentials('local'), password: 'wrong' })).reason, 'invalid-credentials');
  const result = await client.signIn(credentials('local'));
  assert.equal(result.kind, 'authenticated');
  const stored = JSON.stringify({ endpoint: config.url.href, ...result.grant });
  assert.deepEqual(restoreGrant(stored, config.url.href), result.grant);
  assert.equal(restoreGrant(stored, 'https://other.invalid/'), null);
  assert.equal((await client.session(result.grant)).identity.role, 'Sales Manager');
  await client.signOut(result.grant);
  await assert.rejects(() => client.session(result.grant), { code: 'expired' });
});

test('an SMS resend retires the previous challenge and a verified code cannot replay', async (t) => {
  const { client } = await fixture(t);
  const first = await client.signIn(credentials('sms'));
  assert.equal(first.kind, 'challenge');
  await assert.rejects(() => client.session({ sessionToken: first.challengeId, expiresAt: first.expiresAt }), { code: 'expired' });
  const next = await client.resend(first.challengeId);
  assert.equal(next.kind, 'challenge');
  assert.notEqual(next.challengeId, first.challengeId);
  assert.equal((await client.verify(first.challengeId, '246810')).reason, 'expired');
  assert.equal((await client.verify(next.challengeId, '111111')).reason, 'invalid-code');
  assert.equal((await client.verify(next.challengeId, '246810')).kind, 'authenticated');
  assert.equal((await client.verify(next.challengeId, '246810')).reason, 'expired');
});

test('enrollment returns no session, then becomes a returning authenticator flow', async (t) => {
  const { client } = await fixture(t);
  const setup = await client.signIn(credentials('enroll'));
  assert.equal(setup.kind, 'enrollment');
  assert.match(setup.setupUri, /^otpauth:\/\/totp\//);
  assert.equal((await client.verify(setup.challengeId, '246810')).kind, 'authenticated');
  const next = await client.signIn(credentials('enroll'));
  assert.equal(next.kind, 'challenge');
  assert.equal(next.method, 'totp');
  assert.equal(next.canResend, false);
});

test('email recovery requires a verified account-bound grant and revokes old sessions', async (t) => {
  const { client } = await fixture(t);
  const active = await client.signIn(credentials('local'));
  const request = { companyCode: 'QA-OPS', channel: 'email' };
  const fake = await client.startRecovery({ ...request, username: 'unknown' });
  const real = await client.startRecovery({ ...request, username: 'local' });
  assert.equal(fake.kind, real.kind);
  assert.equal((await client.verifyRecovery(fake.challengeId, '246810')).reason, 'invalid-code');
  assert.equal((await client.completeRecovery(real.challengeId, 'New-password')).reason, 'expired');
  const verified = await client.verifyRecovery(real.challengeId, '246810');
  assert.equal(verified.kind, 'recovery-verified');
  assert.equal((await client.completeRecovery(verified.resetGrant, 'Too-short')).reason, 'password-policy');
  assert.equal((await client.completeRecovery(verified.resetGrant, 'New-password')).kind, 'password-changed');
  assert.equal((await client.completeRecovery(verified.resetGrant, 'Other-password')).reason, 'expired');
  await assert.rejects(() => client.session(active.grant), { code: 'expired' });
  assert.equal((await client.signIn(credentials('local'))).reason, 'invalid-credentials');
  assert.equal((await client.signIn({ ...credentials('local'), password: 'New-password' })).kind, 'authenticated');
});

test('expired challenges fail on the service and redirect protection is required', async (t) => {
  let now = Date.now();
  const { client, config } = await fixture(t, { clock: () => now });
  const first = await client.signIn(credentials('totp'));
  now += 181_000;
  assert.equal((await client.verify(first.challengeId, '246810')).reason, 'expired');
  let init;
  const redirected = createAuthClient(config, async (_, options) => {
    init = options;
    return { url: 'https://other.invalid/', ok: true, status: 200, headers: new Headers(), json: async () => ({}) };
  });
  await assert.rejects(() => redirected.signIn(credentials('local')), (error) => error instanceof AuthError && error.code === 'bad-response');
  assert.equal(init.redirect, 'error');
  assert.equal(init.credentials, 'omit');
});

test('an unsuccessful sign-out is never reported as confirmed revocation', async (t) => {
  const { client, config } = await fixture(t);
  const active = await client.signIn(credentials('local'));
  const refusal = createAuthClient(config, async (url) => ({ url, ok: false, status: 403,
    headers: new Headers({ 'content-type': 'application/json' }), json: async () => ({ kind: 'rejected', reason: 'account-unavailable' }) }));
  await assert.rejects(() => refusal.signOut(active.grant), { code: 'bad-response' });
  assert.equal((await client.session(active.grant)).kind, 'authenticated');
});
