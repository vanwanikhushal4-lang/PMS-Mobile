import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { chartTree, clampChart, decodeTaskChart, emptyChartCounts, fitChart, layoutChart, zoomChart } from '../src/domain/reports/task-chart.ts';
import { createApiClient } from '../src/services/api/client.ts';

const viewer = { role: 'Admin', username: 'chart-admin', companyCode: 'vspl' };
const person = (id, kind, name, parentId, counts = {}) => ({ id, kind, name, parentId, counts: { ...emptyChartCounts(), ...counts } });
const chart = {
  scope: { kind: 'company', viewerUsername: 'CHART-ADMIN', companyCode: 'VSPL' },
  company: 'Example Company',
  people: [
    person(1, 'manager', 'Project Manager', null),
    person(2, 'lead', 'Team Lead', 1),
    person(3, 'employee', 'Same Name', 2, { completed: 1, delayed: 1 }),
    person(4, 'employee', 'Same Name', 2),
    person(5, 'lead', 'Unlinked Lead', null, { inProgress: 1 }),
    person(6, 'employee', 'Direct Report', 1, { other: 1 }),
  ],
  unassigned: { ...emptyChartCounts(), delayed: 1 },
};

test('chart counts roster members by stable ID, retains people with no tasks and isolates unlinked assignments', () => {
  const tree = chartTree(decodeTaskChart({ data: chart }, viewer));
  const [manager, unlinked] = tree.children;
  const lead = manager.children.find((node) => node.key === '2');
  assert.equal(manager.leads, 1);
  assert.equal(manager.employees, 3);
  assert.equal(lead.employees, 2);
  assert.deepEqual(lead.children.map((node) => node.key), ['3', '4']);
  assert.deepEqual(lead.children[1].counts, emptyChartCounts());
  assert.deepEqual(manager.counts, { completed: 1, inProgress: 0, delayed: 1, other: 1 });
  assert.deepEqual(unlinked.counts, { completed: 0, inProgress: 1, delayed: 1, other: 0 });
  assert.deepEqual(tree.counts, { completed: 1, inProgress: 1, delayed: 2, other: 1 });
});

test('Task Chart request is Admin-only and the snapshot must belong to the active account and company', async () => {
  let body = chart;
  let reads = 0;
  const client = createApiClient(resolveApiConfig('https://example.test'), createAxios({
    adapter: async (request) => {
      reads += 1;
      assert.equal(new URL(request.url).pathname, '/api/mobile/pms/reports/task-chart');
      assert.equal(request.headers.Authorization, 'Bearer chart-token');
      return { status: 200, statusText: 'OK', data: { data: body }, config: request };
    },
  }));
  const grant = { sessionToken: 'chart-token', expiresAt: Date.now() + 60_000 };
  for (const role of ['MD', 'Project Manager', 'Team Lead', 'Developer']) {
    await assert.rejects(client.pmsTaskChart(grant, { ...viewer, role }), { code: 'forbidden' });
  }
  assert.equal(reads, 0);
  assert.equal((await client.pmsTaskChart(grant, viewer)).people.length, 6);
  for (const scope of [
    { ...chart.scope, kind: 'managed' },
    { ...chart.scope, viewerUsername: 'another-admin' },
    { ...chart.scope, companyCode: 'another-company' },
  ]) {
    body = { ...chart, scope };
    await assert.rejects(client.pmsTaskChart(grant, viewer), { code: 'forbidden' });
  }
  for (const people of [
    [...chart.people, chart.people[1]],
    [person(1, 'employee', 'Missing manager', 99)],
    [person(1, 'lead', 'Recursive', 1)],
    [person(1, 'employee', 'Negative counts', null, { delayed: -1 })],
  ]) {
    assert.throws(() => decodeTaskChart({ ...chart, people }, viewer), { code: 'bad-response' });
  }
});

test('zoom keeps the gesture focal point anchored and Fit handles wide and tall trees', () => {
  const viewport = { width: 390, height: 600 };
  const wide = { width: 4500, height: 360 };
  const tall = { width: 250, height: 1800 };
  for (const scene of [wide, tall]) {
    const fit = fitChart(scene, viewport);
    assert.ok(fit.scale > 0 && fit.scale < 1);
    assert.ok(scene.width * fit.scale <= viewport.width);
    assert.ok(scene.height * fit.scale <= viewport.height);
  }
  const focal = { x: 180, y: 300 };
  const camera = { x: 0, y: 0, scale: 1 };
  const next = zoomChart(camera, 2, focal, { x: 195, y: 318 });
  assert.deepEqual(next, { x: -165, y: -282, scale: 2 });
  const clamped = clampChart({ x: -5000, y: 5000, scale: 2 }, wide, viewport);
  assert.ok(clamped.x < 0 && clamped.x >= viewport.width - wide.width * 2 - 72);
  assert.ok(clamped.y <= 72);
});

test('the expanded chart fits all three roles and separates adjacent branches', () => {
  const root = chartTree(decodeTaskChart(chart, viewer));
  const card = { width: 190, height: 110 };
  const overview = layoutChart(root, card, 1);
  const expanded = layoutChart(root, card, 3);
  assert.equal(overview.nodes.length, 3);
  assert.equal(expanded.nodes.length, 8);
  assert.equal(expanded.links.length, 4);
  const lead = expanded.nodes.find(({ node }) => node.key === '2');
  const employee = expanded.nodes.find(({ node }) => node.key === '3');
  assert.ok(employee.top > lead.top + card.height);
  for (const placed of expanded.nodes) {
    assert.ok(placed.left >= 0 && placed.left + card.width <= expanded.extent.width);
    assert.ok(placed.top >= 0 && placed.top + card.height <= expanded.extent.height);
    for (const other of expanded.nodes.filter((entry) => entry !== placed && entry.top === placed.top)) {
      assert.ok(Math.abs(other.left - placed.left) >= card.width);
    }
  }
});
