import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { decodeProjectCreateOptions, decodeProjectRecords, decodeProjects } from '../src/domain/projects/projects-contract.ts';
import { decodeAssignedTasks, decodeTaskAssignees, decodeTaskContexts } from '../src/domain/tasks/tasks-contract.ts';
import { createApiClient } from '../src/services/api/client.ts';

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

test('the form client can browse all context, function and assignee pages beyond the first 30 via Axios', async () => {
  const contexts = Array.from({ length: 85 }, (_, index) => ({ customer: 'Fixture customer', suite: 'Fixture suite', tool: `Tool ${index}` }));
  const functions = Array.from({ length: 31 }, (_, index) => `Function ${index}`);
  const assignees = Array.from({ length: 77 }, (_, index) => ({
    key: `fixture${index}`.padEnd(43, 'k'),
    name: `Assignee ${index}`,
    role: 'Developer',
    lead: '',
    manager: '',
  }));
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const instance = createAxios({
    adapter: async (req) => {
      const parsed = new URL(req.url);
      let data = {};
      if (parsed.pathname.endsWith('/masters/pms-options')) {
        data = { contexts, functions, responsibilities: ['Velox Solution'] };
      } else if (parsed.pathname.endsWith('/tasks/assign-options')) {
        data = assignees;
      }
      return {
        data,
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
        config: req,
        request: { responseURL: req.url },
      };
    },
  });
  const client = createApiClient(config, instance);

  const first = await client.projectCreateOptions(grant, { query: 'Fixture', functionQuery: 'Function' });
  const second = await client.projectCreateOptions(grant, {
    query: 'Fixture',
    functionQuery: 'Function',
    afterContext: first.nextContext,
    afterFunction: first.nextFunction,
  });
  const third = await client.projectCreateOptions(grant, { query: 'Fixture', afterContext: second.nextContext });
  assert.deepEqual([...first.contexts, ...second.contexts, ...third.contexts], contexts);
  assert.deepEqual([...first.functions, ...second.functions], functions);
  assert.equal(third.nextContext, undefined);
  assert.equal(second.nextFunction, undefined);

  const allPages = async (read) => {
    const p1 = await read();
    const p2 = await read(p1.next);
    const p3 = await read(p2.next);
    assert.equal(p3.next, undefined);
    return [...p1.items, ...p2.items, ...p3.items];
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
  const task = {
    id: 42, module: 'Review access', status: 'Pending', customer: 'Customer', suite: 'Suite', tool: 'Tool',
    description: 'Verify the pilot.', lead: 'Lead', developer: 'Assignee', assigner: 'Assigner', start: '01.12.2026', due: '02.12.2026',
  };
  const page = (row) => ({ kind: 'assigned-tasks', items: [row], next: null });
  const legacy = decodeAssignedTasks(page(task)).items[0];
  assert.equal(legacy.manager, undefined);
  assert.equal(legacy.remark, undefined);
  const latest = decodeAssignedTasks(page({ ...task, manager: 'Manager', remark: 'First line\nSecond line' })).items[0];
  assert.equal(latest.manager, 'Manager');
  assert.equal(latest.remark, 'First line\nSecond line');
  assert.equal(decodeAssignedTasks(page({ ...task, remark: { raw: 'Unexpected' } })), null);
});
