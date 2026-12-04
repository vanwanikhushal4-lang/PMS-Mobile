import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { decodeProjectCreateOptions, decodeProjectRecords, decodeProjects } from '../src/scm/projects-contract.ts';
import { decodeAssignedTasks, decodeTaskAssignees, decodeTaskContexts } from '../src/scm/tasks-contract.ts';

const item = (id) => ({ id, name: 'Project', customer: '', function: '', responsibility: '', suite: '', tool: '', reference: '', favorite: false });

test('project pages require a descending, unique list with a consistent cursor', () => {
  const items = Array.from({ length: 30 }, (_, index) => item(100 - index));
  assert.deepEqual(decodeProjects({ kind: 'projects', items, next: 71 }), { items, next: 71 });
  assert.equal(decodeProjects({ kind: 'projects', items, next: 70 }), null);
  assert.equal(decodeProjects({ kind: 'projects', items: [item(2), item(2)], next: null }), null);
  assert.equal(decodeProjects({ kind: 'projects', items: [item(1), item(2)], next: null }), null);
});

test('a linked project record has one bounded group per document or meeting category', () => {
  const empty = { items: [], hasMore: false };
  const record = { id: 61, reference: 'RD-61', date: '2026-11-12', status: 'Approved', format: '' };
  const body = { kind: 'project-records', projectId: 44, requirements: { items: [record], hasMore: false }, understanding: empty, kickoff: empty };
  assert.equal(decodeProjectRecords(body).requirements.items[0].reference, 'RD-61');
  assert.equal(decodeProjectRecords({ ...body, projectId: '44' }), null);
  assert.equal(decodeProjectRecords({ ...body, kickoff: { ...empty, hasMore: true } }), null);
});

test('the form client can browse all context, function and assignee pages beyond the first 30', async () => {
  const contexts = Array.from({ length: 85 }, (_, index) => ({ customer: 'Fixture customer', suite: 'Fixture suite', tool: `Tool ${index}` }));
  const functions = Array.from({ length: 31 }, (_, index) => `Function ${index}`);
  const assignees = Array.from({ length: 77 }, (_, index) => ({ key: `fixture${index}`.padEnd(43, 'k'), name: `Assignee ${index}`, role: 'Developer', lead: '', manager: '' }));
  const page = (rows, after) => {
    const offset = after ? Number(after.split('_').at(-1)) : 0;
    const end = offset + 30;
    return { items: rows.slice(offset, end), hasMore: end < rows.length, next: end < rows.length ? `fixture_page_${end}` : null };
  };
  const grant = { sessionToken: 'test-session', expiresAt: Date.now() + 60_000 };
  const calls = [];
  const client = createAuthClient({ url: new URL('https://fixture.invalid/mobile/v1/auth/'), fixture: false }, async (url, request) => {
    const input = JSON.parse(request.body);
    calls.push(input);
    let data;
    if (url.endsWith('projects/create-options')) {
      const products = page(contexts, input.afterContext);
      const work = page(functions, input.afterFunction);
      data = { kind: 'project-create-options', contexts: products.items, functions: work.items, responsibilities: ['Velox Solution'],
        moreContexts: products.hasMore, moreFunctions: work.hasMore, nextContext: products.next, nextFunction: work.next };
    } else if (url.endsWith('assignments/contexts')) {
      data = { kind: 'task-contexts', ...page(contexts, input.after), functions: ['Testing'], responsibilities: ['Velox Solution'] };
    } else {
      data = { kind: 'task-assignees', id: input.id ?? null, revision: url.endsWith('assignments/options') ? 'r'.repeat(43) : null,
        context: input.context, ...page(assignees, input.after) };
    }
    return { url, ok: true, status: 200, headers: new Headers({ 'Content-Type': 'application/json' }), json: async () => data };
  });

  const first = await client.projectCreateOptions(grant, { query: 'Fixture', functionQuery: 'Function' });
  const second = await client.projectCreateOptions(grant, { query: 'Fixture', functionQuery: 'Function', afterContext: first.nextContext, afterFunction: first.nextFunction });
  const third = await client.projectCreateOptions(grant, { query: 'Fixture', afterContext: second.nextContext });
  assert.deepEqual([...first.contexts, ...second.contexts, ...third.contexts], contexts);
  assert.deepEqual([...first.functions, ...second.functions], functions);
  assert.equal(third.nextContext, null);
  assert.equal(second.nextFunction, null);
  assert.deepEqual(calls[1], { query: 'Fixture', functionQuery: 'Function', afterContext: 'fixture_page_30', afterFunction: 'fixture_page_30' });

  const allPages = async (read) => {
    const first = await read();
    const second = await read(first.next);
    const third = await read(second.next);
    assert.equal(third.next, null);
    return [...first.items, ...second.items, ...third.items];
  };
  assert.deepEqual(await allPages((after) => client.taskContexts(grant, 'Fixture', undefined, after)), contexts);
  assert.deepEqual(await allPages((after) => client.standaloneAssignees(grant, contexts[0], 'Assignee', undefined, after)), assignees);
  assert.deepEqual(await allPages((after) => client.assignees(grant, 44, true, 'Assignee', undefined, after)), assignees);
  assert.deepEqual(await allPages((after) => client.assignees(grant, 44, false, 'Assignee', undefined, after)), assignees);
  assert.deepEqual(await allPages((after) => client.mainTaskAssignees(grant, 44, { function: 'Testing', responsibility: 'Velox Solution' },
    'Assignee', undefined, after)), assignees);
});

test('catalog pages accept older search responses and reject missing or repeated continuation cursors', () => {
  const cursor = 'fixture_page_30';
  const items = Array.from({ length: 30 }, (_, index) => ({ customer: `Customer ${index}`, suite: 'Suite', tool: 'Tool' }));
  const catalog = { kind: 'task-contexts', items, functions: ['Testing'], responsibilities: ['Velox Solution'], hasMore: true };
  assert.equal(decodeTaskContexts(catalog).next, undefined);
  assert.equal(decodeTaskContexts({ ...catalog, next: cursor }).next, cursor);
  assert.equal(decodeTaskContexts(catalog, cursor), null);
  assert.equal(decodeTaskContexts({ ...catalog, next: cursor }, cursor), null);
  assert.equal(decodeTaskContexts({ ...catalog, next: null }), null);
  const project = { kind: 'project-create-options', contexts: items, functions: [], responsibilities: ['Velox Solution'], moreContexts: true, moreFunctions: false };
  assert.equal(decodeProjectCreateOptions(project).nextContext, undefined);
  assert.equal(decodeProjectCreateOptions({ ...project, nextContext: cursor }, { afterContext: cursor }), null);
  assert.equal(decodeTaskAssignees({ kind: 'task-assignees', id: 44, revision: null, items: [], hasMore: false, next: cursor }), null);
});

test('task records preserve the SCM manager and remark when returned', () => {
  const task = { id: 42, module: 'Review access', status: 'Pending', customer: 'Customer', suite: 'Suite', tool: 'Tool',
    description: 'Verify the pilot.', lead: 'Lead', developer: 'Assignee', assigner: 'Assigner', start: '01.12.2026', due: '02.12.2026' };
  const page = (row) => ({ kind: 'assigned-tasks', items: [row], next: null });
  const legacy = decodeAssignedTasks(page(task)).items[0];
  assert.equal(legacy.manager, undefined);
  assert.equal(legacy.remark, undefined);
  const latest = decodeAssignedTasks(page({ ...task, manager: 'Manager', remark: 'First line\nSecond line' })).items[0];
  assert.equal(latest.manager, 'Manager');
  assert.equal(latest.remark, 'First line\nSecond line');
  assert.equal(decodeAssignedTasks(page({ ...task, remark: { raw: 'Unexpected' } })), null);
});
