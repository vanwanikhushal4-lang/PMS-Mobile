import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { restoreGrant } from '../src/domain/auth/auth.contract.ts';
import { createApiClient } from '../src/services/api/client.ts';

test('isolates LAN HTTP unless opted in and rejects credential-bearing or query URLs', () => {
  for (const url of [
    'http://192.168.0.175:8080',
    'https://u:p@scm.test/',
    'https://scm.test/?x=3',
    'http://8.8.8.8:8080',
  ]) {
    assert.equal(resolveApiConfig(url, false, false), null);
  }
  const lan = resolveApiConfig('http://192.168.0.175:8080', true, false);
  assert.equal(lan.lanHttp, true);
  assert.equal(lan.authUrl.href, 'http://192.168.0.175:8080/api/mobile/auth/');
  assert.equal(resolveApiConfig('https://scm.test/SCM').authUrl.href, 'https://scm.test/SCM/api/mobile/auth/');
});

test('sign-in validates JWT/identity, persists scoped grants, and handles HTTP auth failures via Axios', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const validPayload = {
    token: 'hdr.payload.sig',
    tokenType: 'Bearer',
    expiresIn: 86_400_000,
    username: '10473',
    fullname: 'Demo Developer',
    companyCode: 'vspl',
    company: 'Velox',
    role: 'Developer',
    permissions: ['Home'],
  };
  const account = { companyCode: 'VSPL', username: '10473', password: 'Fixture-only-password-32' };

  const makeClient = (status, data, responseURL) => createApiClient(config, createAxios({
    adapter: async (req) => ({
      data,
      status,
      statusText: String(status),
      headers: { 'content-type': 'application/json' },
      config: req,
      request: { responseURL: responseURL ?? req.url },
    }),
  }));

  const okClient = makeClient(200, validPayload);
  const result = await okClient.signIn(account);
  assert.equal(result.kind, 'authenticated');
  assert.equal(result.session.identity.role, 'Developer');

  const stored = JSON.stringify({ endpoint: config.authUrl.href, ...result.grant });
  assert.deepEqual(restoreGrant(stored, config.authUrl.href), result.grant);
  assert.equal(restoreGrant(stored, 'https://other.example/api/mobile/auth/'), null);
  assert.equal(restoreGrant(stored, config.authUrl.href, result.grant.expiresAt), null);

  assert.deepEqual(await makeClient(401, { message: 'Invalid' }).signIn(account), { kind: 'rejected', reason: 'invalid-credentials' });
  assert.deepEqual(await makeClient(403, { message: 'Disabled' }).signIn(account), { kind: 'rejected', reason: 'account-unavailable' });
  await assert.rejects(() => makeClient(200, { ...validPayload, companyCode: 'other' }).signIn(account), { code: 'bad-response' });
  await assert.rejects(() => makeClient(200, { ...validPayload, token: 'invalid' }).signIn(account), { code: 'bad-response' });
  await assert.rejects(() => makeClient(200, validPayload, 'https://evil.example/api/mobile/auth/login').signIn(account), { code: 'bad-response' });

  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  await assert.rejects(() => makeClient(401, {}).session(grant), { code: 'expired' });
  await assert.rejects(() => makeClient(403, {}).profile(grant), { code: 'forbidden' });
  await assert.rejects(() => makeClient(429, {}).profile(grant), { code: 'rate-limited' });
  await assert.rejects(() => makeClient(503, {}).profile(grant), { code: 'unavailable' });
  await assert.rejects(() => makeClient(500, {}).signOut(grant), { code: 'unavailable' });
});
