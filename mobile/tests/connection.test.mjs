import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios, AxiosError } from 'axios';
import { parseInsecureHttpHosts, resolveApiConfig, resolveConnection } from '../src/config/env.ts';
import { probeServerHealth } from '../src/services/api/health.service.ts';

test('normalizes the base path and rejects credential-bearing or insecure release URLs', () => {
  assert.equal(resolveConnection('https://scm.example.com/SCM', false).url.href, 'https://scm.example.com/SCM/');
  for (const value of ['http://127.0.0.1/SCM/', 'http://192.168.0.175:8080', 'https://name:pass@scm.example.com/', 'https://scm.example.com/?token=secret', 'file:///tmp/SCM']) {
    assert.deepEqual(resolveConnection(value, false), { kind: 'invalid' });
  }
  assert.deepEqual(resolveConnection('http://192.168.0.175:8080', false, true), {
    kind: 'configured',
    url: new URL('http://192.168.0.175:8080/'),
  });
  assert.deepEqual(resolveConnection('http://127.0.0.1:8099', false, true), {
    kind: 'configured',
    url: new URL('http://127.0.0.1:8099/'),
  });
  assert.deepEqual(resolveConnection(undefined, false), { kind: 'unconfigured' });
  assert.equal(resolveConnection('http://10.0.2.2:8080/SCM/', true).kind, 'configured');
  assert.deepEqual(resolveConnection('http://192.168.0.175:8080', true), { kind: 'invalid' });
  assert.equal(resolveConnection('http://192.168.0.175:8080', true, true).url.href, 'http://192.168.0.175:8080/');
  assert.deepEqual(resolveConnection('http://8.8.8.8:8080', true, true), { kind: 'invalid' });
});

test('accepts only the configured iOS QA HTTP origin, including its port', () => {
  const origin = 'http://45.118.160.203:8081';
  assert.equal(resolveApiConfig(origin, false, false, origin)?.authUrl.href, origin + '/api/mobile/auth/');
  assert.equal(resolveConnection(origin, false, false, origin).kind, 'configured');
  assert.equal(resolveConnection(origin, false, true).kind, 'invalid');
  assert.equal(resolveConnection('http://45.118.160.203:8080', false, false, origin).kind, 'invalid');
  assert.equal(resolveConnection(origin + '/?token=secret', false, false, origin).kind, 'invalid');
});

test('accepts explicit insecure HTTP hosts when LAN HTTP is opted in', () => {
  const allowedHosts = parseInsecureHttpHosts(' 45.118.160.203 , QA.Example.COM ');
  assert.deepEqual([...allowedHosts], ['45.118.160.203', 'qa.example.com']);
  assert.equal(resolveApiConfig('http://45.118.160.203:8081', true, false, undefined, allowedHosts)?.authUrl.href, 'http://45.118.160.203:8081/api/mobile/auth/');
  assert.equal(resolveConnection('http://qa.example.com:8081', false, true, undefined, allowedHosts).kind, 'configured');
  assert.equal(resolveConnection('http://45.118.160.203:8081', false, false, undefined, allowedHosts).kind, 'invalid');
  assert.equal(resolveConnection('http://8.8.8.8:8081', true, true, undefined, allowedHosts).kind, 'invalid');
});

test('checks the public /health path via Axios GET and rejects HTML or unhealthy payloads', async () => {
  const seen = [];
  const http = createAxios({
    adapter: async (config) => {
      seen.push({ url: config.url, method: config.method.toUpperCase(), withCredentials: config.withCredentials });
      if (config.url.endsWith('/denied/health')) {
        return { data: { status: 'FORBIDDEN' }, status: 403, statusText: 'Forbidden', headers: { 'content-type': 'application/json' }, config };
      }
      if (config.url.endsWith('/other/health')) {
        return { data: '<title>Other app</title>', status: 200, statusText: 'OK', headers: { 'content-type': 'text/html; charset=utf-8' }, config };
      }
      if (config.url.endsWith('/down/health')) {
        return { data: { status: 'DOWN' }, status: 200, statusText: 'OK', headers: { 'content-type': 'application/json' }, config };
      }
      return { data: { status: 'UP' }, status: 200, statusText: 'OK', headers: { 'content-type': 'application/json; charset=utf-8' }, config };
    },
  });

  assert.deepEqual(await probeServerHealth(new URL('http://192.168.0.175:8080/'), { http }), { kind: 'reachable' });
  assert.deepEqual(seen[0], { url: 'http://192.168.0.175:8080/health', method: 'GET', withCredentials: false });
  assert.deepEqual(await probeServerHealth(new URL('http://192.168.0.175:8080/other/'), { http }), { kind: 'not-scm' });
  assert.deepEqual(await probeServerHealth(new URL('http://192.168.0.175:8080/down/'), { http }), { kind: 'not-scm' });
  assert.deepEqual(await probeServerHealth(new URL('http://192.168.0.175:8080/denied/'), { http }), { kind: 'http', status: 403 });
});

test('handles a hung request and caller cancellation separately', async () => {
  const hangHttp = createAxios({
    adapter: (config) => new Promise((_resolve, reject) => {
      config.signal?.addEventListener('abort', () => {
        reject(new AxiosError('aborted', 'ERR_CANCELED', config));
      }, { once: true });
    }),
  });
  assert.deepEqual(await probeServerHealth(new URL('http://192.168.0.175:8080/'), { timeoutMs: 20, http: hangHttp }), { kind: 'timeout' });

  const controller = new AbortController();
  const probe = probeServerHealth(new URL('http://192.168.0.175:8080/'), { signal: controller.signal, http: hangHttp });
  controller.abort();
  assert.deepEqual(await probe, { kind: 'cancelled' });
});

test('rejects reports from another origin even when status is ok', async () => {
  const http = createAxios({
    adapter: async (config) => ({
      data: { status: 'UP' },
      status: 200,
      statusText: 'OK',
      headers: { 'content-type': 'application/json' },
      config,
      request: { responseURL: 'https://another.example/health' },
    }),
  });
  assert.deepEqual(await probeServerHealth(new URL('http://192.168.0.175:8080/'), { http }), { kind: 'not-scm' });
});
