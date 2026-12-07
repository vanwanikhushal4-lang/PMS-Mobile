import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AuthError } from '../src/domain/errors.ts';
import { isManagingDirector, readMdHome } from '../src/domain/projects/md-home.ts';

const grant = { sessionToken: 'fixture', expiresAt: 1 };
const signal = new AbortController().signal;

test('MD Home is reserved for the verified MD role', () => {
  assert.equal(isManagingDirector('MD'), true);
  assert.equal(isManagingDirector(' md '), true);
  for (const role of ['Developer', 'Sales Manager', 'Admin', 'Head_Projects', 'Support', 'MD Assistant']) {
    assert.equal(isManagingDirector(role), false, role);
  }
});

test('MD Home preserves pagination bounds and distinguishes missing access from unavailable figures', async () => {
  const calls = [];
  const client = {
    async projects() {
      calls.push('projects');
      return { items: Array.from({ length: 30 }), next: 12 };
    },
    async documentReviewQueue(_grant, scope) {
      calls.push(scope);
      throw new AuthError(scope === 'requirement' ? 'forbidden' : 'transport');
    },
  };
  const result = await readMdHome(client, grant, ['projects.read', 'projects.requirement-review', 'projects.understanding-review'], signal);
  assert.deepEqual(calls, ['projects', 'requirement', 'understanding']);
  assert.deepEqual(result.projects, { kind: 'ready', data: { count: 30, more: true } });
  assert.deepEqual(result.requirements, { kind: 'no-access' });
  assert.deepEqual(result.understanding, { kind: 'unavailable' });
  assert.deepEqual(result.people, { kind: 'no-access' });
});

test('MD Home uses scoped queue totals and authorized report definitions', async () => {
  let catalogReads = 0;
  const queries = [];
  const client = {
    async salesList(_grant, kind, queue) {
      assert.equal(kind, 'standard');
      assert.equal(queue, 'review');
      return { items: [], counts: { review: 0, approved: 42 } };
    },
    async orderList(_grant, queue) {
      assert.equal(queue, 'collections');
      return { items: [], counts: { review: 0, collections: 35 } };
    },
    async reportCatalog() {
      catalogReads += 1;
      return [{ id: 'employment', section: 'people', groupings: [{ id: 'department' }] },
        { id: 'incidents', section: 'service', groupings: [{ id: 'status' }] }];
    },
    async reportPage(_grant, query, _page, role) {
      assert.equal(role, undefined);
      queries.push([query.report, query.group]);
      return { total: query.report === 'employment' ? 20 : 9 };
    },
  };
  const result = await readMdHome(client, grant, ['sales.standard.read', 'orders.read', 'reports.people', 'reports.service'], signal);
  assert.equal(catalogReads, 1);
  assert.deepEqual(queries, [['employment', 'department'], ['incidents', 'status']]);
  assert.equal(result.sales.data.approved, 42);
  assert.equal(result.finance.data.collections, 35);
  assert.equal(result.people.data.total, 20);
  assert.equal(result.support.data.total, 9);
});

test('MD Home hands expired sessions back to the session guard', async () => {
  const client = { async projects() { throw new AuthError('expired'); } };
  await assert.rejects(readMdHome(client, grant, ['projects.read'], signal), { code: 'expired' });
});
