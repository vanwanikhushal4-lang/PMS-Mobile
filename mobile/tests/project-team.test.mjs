import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { employeeChoiceScope, readProjectStaffing, readStaffingOptions, readTeamPage } from '../src/domain/projects/team-contract.ts';
import { formatTaskAlertMessage } from '../src/domain/tasks/task-alerts.ts';
import { workQueues } from '../src/domain/tasks/work-queues.ts';
import { createApiClient } from '../src/services/api/client.ts';

const grant = { sessionToken: 'fixture-session-for-project-team', expiresAt: Date.now() + 60_000 };
const employee = (id, parentId, role) => ({ id, parentId, role, name: 'Employee ' + id, department: 'Marketing' });
const manager = employee(17, null, 'Project Manager');
const lead = employee(21, 17, 'Team Lead');
const member = employee(42, 21, 'Analyst');
const counts = { open: 2, completed: 1, overdue: 1 };
const signedCursor = 'v1.MzA.fixture-signature_123';
const projectPage = {
  scope: 'project', projectId: 84, total: 2, nextCursor: null,
  ancestors: [manager], items: [{ ...member, tasks: counts }, { ...lead, tasks: { open: 0, completed: 0, overdue: 0 } }],
};
const directory = (scope) => ({
  scope, total: 1, nextCursor: null, ancestors: [manager, lead], items: [member],
});

function client(handler) {
  const config = resolveApiConfig('https://team-fixture.example', false);
  const instance = createAxios({ adapter: async (request) => {
    assert.equal(request.headers.get('Authorization'), 'Bearer ' + grant.sessionToken);
    const result = await handler(new URL(request.url), request);
    return {
      config: request, request: { responseURL: request.url },
      status: result.status ?? 200, data: result.data, headers: { 'content-type': 'application/json' },
    };
  } });
  return createApiClient(config, instance);
}

test('project hierarchy preserves a partial branch and zero-task members, rejects broken or off-scope pages', () => {
  const decoded = readTeamPage(projectPage, { projectId: 84 });
  assert.deepEqual(decoded.rows.map(({ member, depth, context }) => [member.id, depth, context]),
    [[17, 0, true], [21, 1, false], [42, 2, false]]);
  assert.equal(decoded.rows[1].member.tasks.open, 0);
  assert.deepEqual(decoded.rows[2].member.tasks.previews, []);
  assert.throws(() => readTeamPage(projectPage, { projectId: 85 }), { code: 'bad-response' });
  assert.throws(() => readTeamPage({ ...projectPage, ancestors: [] }, { projectId: 84 }), { code: 'bad-response' });
  assert.throws(() => readTeamPage({ ...projectPage, ancestors: [{ ...manager, parentId: member.id }] }, { projectId: 84 }),
    { code: 'bad-response' });
  assert.throws(() => readTeamPage({ ...projectPage, nextCursor: 'c1' }, { projectId: 84 }, 'c1'), { code: 'bad-response' });
  assert.equal(readTeamPage({ ...projectPage, nextCursor: signedCursor }, { projectId: 84 }).next, signedCursor);
});

test('the project glance displays task titles and status only under their verified assignee', async () => {
  const preview = { id: 71, projectId: 84, assigneeId: 42, title: 'Review launch plan', status: 'In progress' };
  const page = { ...projectPage, items: [{ ...member, tasks: { ...counts, previews: [preview] } }, projectPage.items[1]] };
  const api = client((url) => {
    assert.equal(url.pathname, '/api/mobile/projects/84/team');
    return { data: page };
  });
  const load = () => api.team(grant, { projectId: 84 });
  const view = await load();
  assert.deepEqual(view.rows.map(({ member }) => member.tasks?.previews), [undefined, [],
    [{ id: 71, title: 'Review launch plan', status: 'In progress' }]]);

  for (const previews of [[{ ...preview, projectId: 85 }], [{ ...preview, assigneeId: 21 }], [preview, preview],
    [preview, { ...preview, id: 72 }, { ...preview, id: 73 }]]) {
    page.items[0].tasks.previews = previews;
    await assert.rejects(load(), { code: 'bad-response' });
  }
  const directoryWithTask = directory('team');
  directoryWithTask.items = [{ ...member, tasks: { ...counts, previews: [preview] } }];
  assert.throws(() => readTeamPage(directoryWithTask, { isMd: false }), { code: 'bad-response' });
});

test('only the MD view can accept a company directory response', async () => {
  let scope = 'company';
  const api = client((url) => {
    assert.equal(url.pathname, '/api/mobile/users/me/team');
    assert.equal(url.search, '?after=next');
    return { data: directory(scope) };
  });
  assert.equal((await api.team(grant, { isMd: true }, 'next')).total, 1);
  await assert.rejects(api.team(grant, { isMd: false }, 'next'), { code: 'bad-response' });
  for (scope of ['managed', 'team']) {
    assert.equal((await api.team(grant, { isMd: false }, 'next')).rows.at(-1).member.id, 42);
  }
});

test('project pickers require project scope and only the MD can use legacy company choices', () => {
  for (const role of ['MD', 'Admin', 'Project Manager', 'Team Lead', 'User']) {
    assert.equal(employeeChoiceScope({ role, capabilities: ['tasks.create'] }, true), null);
    assert.equal(employeeChoiceScope({ role, capabilities: [] }), role === 'MD' ? 'company' : null);
    assert.equal(employeeChoiceScope({ role, capabilities: ['users.team.read'] }), 'team');
    assert.equal(employeeChoiceScope({ role, capabilities: ['projects.team.read'] }, true), 'project');
  }
});

test('standalone task and document choosers reject company-wide and mismatched employee results', async () => {
  const context = { customer: 'Acme', suite: 'Service', tool: 'PMS' };
  const team = { scope: 'team', nextCursor: null, items: [{ id: 42, name: 'Casey' }] };
  let rosterScope = 'team';
  let documentProject = 84;
  let documentScope = 'project';
  const api = client((url, request) => {
    switch (url.pathname) {
      case '/api/mobile/projects/84': return { data: { id: 84, projectName: 'Acme' } };
      case '/api/mobile/documents/understandings/50': return { data: {} };
      case '/api/mobile/documents/kickoffs/people-options':
        assert.equal(url.searchParams.get('q'), 'Casey');
        return { data: { scope: rosterScope, items: team.items } };
      case '/api/mobile/documents/kickoffs': {
        const body = JSON.parse(request.data);
        assert.equal(body.projectHead, '42');
        assert.equal(body.personInMeeting, '42, 43, 44');
        return { status: 201, data: { id: 99 } };
      }
      case '/api/mobile/documents/people-options': {
        assert.equal(url.searchParams.get('projectId'), '84');
        const purpose = url.searchParams.get('purpose');
        assert.equal(url.searchParams.get('recordId'), purpose === 'understanding' ? '50' : null);
        if (purpose === 'understanding') {
          assert.equal(url.searchParams.get('q'), 'Casey');
          assert.equal(url.searchParams.get('after'), 'previous-document-page');
        }
        return { data: { ...team, scope: documentScope, purpose, projectId: documentProject,
          ...(purpose === 'understanding' ? { recordId: 50 } : {}) } };
      }
      case '/api/mobile/documents/understandings': {
        const body = JSON.parse(request.data);
        assert.equal(body.projectId, 84);
        assert.equal(body.teamLeadId, '21');
        assert.deepEqual(body.developerIds, ['44']);
        assert.equal(body.developers, undefined);
        return { status: 201, data: { data: { id: 50, projectId: 84, teamLeadId: 21, developerIds: [44] } } };
      }
      case '/api/mobile/tasks/assign-options': {
        assert.equal(url.searchParams.get('scope'), 'team');
        if (url.searchParams.has('taskId')) {
          assert.equal(url.searchParams.get('taskId'), '71');
          return { data: { ...team, scope: rosterScope, taskId: 71, revision: '7' } };
        }
        assert.equal(url.searchParams.get('customer'), 'Acme');
        assert.equal(url.searchParams.get('productSuit'), 'Service');
        assert.equal(url.searchParams.get('productTool'), 'PMS');
        return { data: { ...team, scope: rosterScope } };
      }
      case '/api/mobile/tasks/71/reassign':
        assert.deepEqual(JSON.parse(request.data), { assigneeId: '42', revision: '7' });
        return { data: {} };
      default: throw new Error('Unexpected route ' + url.pathname);
    }
  });
  const loadStandalone = (isMd = false) => api.standaloneAssignees(grant, context, undefined, undefined, undefined, { isMd });
  const loadDocument = () => api.documentOptions(grant, 84, 'requirement', { teamChoices: true });
  const loadKickoff = (isMd = false) => api.kickoffOptions(grant, { id: 84, recordId: 50, teamChoices: true, isMd }, 'Casey');
  assert.equal((await loadStandalone()).items[0].key, '42');
  assert.equal((await loadDocument()).leads[0].id, 42);
  assert.equal((await api.documentPeople(grant, { projectId: 84, purpose: 'understanding', recordId: 50 },
    { q: 'Casey', after: 'previous-document-page' })).items[0].id, 42);
  assert.equal(await api.createProjectDocument(grant, {
    id: 84, scope: 'understanding', orderId: 11, leadId: 21, developerIds: [44], requestKey: 'document-qa',
    fields: {}, scopedPeople: true, meta: { developers: 'Duplicate Name' },
  }), 50);
  assert.equal((await loadKickoff()).roster.heads.choices[0].id, 42);
  assert.equal(await api.scheduleKickoffJson(grant, { id: 84, recordId: 50, time: '2026-12-20T12:30',
    heads: [42], sales: [43], managers: [44], mode: 'Physical Mode', rooms: ['Conference'], requestKey: 'kickoff-qa',
  }, 'PO-84', 'UD-50', undefined, true), 99);
  const choices = await api.assignees(grant, 71, false, undefined, undefined, undefined, { isMd: false });
  await api.reassignTask(grant, 71, choices.revision, choices.items[0].key);
  documentProject = 85;
  await assert.rejects(loadDocument(), { code: 'bad-response' });
  rosterScope = 'managed';
  assert.equal((await loadKickoff()).roster.heads.choices[0].id, 42);
  assert.equal((await loadStandalone()).items[0].key, '42');
  rosterScope = 'company';
  documentProject = 84;
  documentScope = 'company';
  for (const load of [loadStandalone, loadDocument, loadKickoff]) await assert.rejects(load(), { code: 'bad-response' });
  assert.equal((await loadStandalone(true)).items[0].key, '42');
  assert.equal((await loadKickoff(true)).roster.heads.choices[0].id, 42);
});

test('employees can open their own work and team when auth also returns legacy permissions', async () => {
  const capabilities = ['tasks.assigned-to-me', 'users.team.read'];
  for (const department of ['Accounts', 'Marketing', 'Sales', 'Development']) {
    const api = client((url) => {
      assert.equal(url.pathname, '/api/mobile/auth/me');
      return { data: { user: { username: '42', companyCode: 'fixture', role: 'User', department, permissions: ['Profile'] }, capabilities } };
    });
    const session = await api.session(grant);
    assert.deepEqual(workQueues(session.identity.capabilities, session.identity.capabilities.includes('users.team.read')), ['To me', 'Completed', 'Team']);
  }
  assert.deepEqual(workQueues(['tasks.assigned-by-me'], true), ['To me', 'By me', 'Completed', 'Dates', 'Team']);
});

test('backend hierarchy grants open the Projects tab and allow the MD to enter project staffing', async () => {
  for (const role of ['User', 'Team Lead', 'MD']) {
    const api = client(() => ({ data: {
      username: '42', companyCode: 'fixture', role,
      permissions: ['projects.team.read', ...(role === 'MD' ? ['projects.staffing.manage'] : [])],
    } }));
    const { identity } = await api.session(grant);
    assert.ok(identity.capabilities.includes('projects.read'));
    assert.equal(identity.capabilities.includes('projects.create'), role === 'MD');
  }
});

test('project creation follows backend roles unless another role has the explicit permission', async () => {
  for (const [role, expected] of [
    ['Admin', true], ['MD', true], ['Head_Projects', true], ['Project Manager', true], ['Project_Manager', true],
    ['User', false], ['Team Lead', false], ['Developer', false],
  ]) {
    const api = client(() => ({
      data: { username: '42', companyCode: 'fixture', role, permissions: ['projects.read'] },
    }));
    const { identity } = await api.session(grant);
    assert.equal(identity.capabilities.includes('projects.create'), expected, role);
  }

  const delegated = client(() => ({
    data: { username: '42', companyCode: 'fixture', role: 'Developer', permissions: ['projects.create'] },
  }));
  const { identity } = await delegated.session(grant);
  assert.ok(identity.capabilities.includes('projects.create'));
});

test('the shipped backend staffing contract uses numeric revisions and permits legacy projects without managers', async () => {
  const vacant = { projectManager: null, teamLead: null, revision: 1, canSetTeamLead: false, canAssignTasks: false };
  const saved = { ...vacant, projectManager: { id: 17, name: 'Manager', department: 'Marketing' },
    teamLead: { id: 21, name: 'Lead', department: 'Marketing' }, revision: 2, canSetTeamLead: true };
  const api = client((url, request) => {
    if (url.pathname === '/api/mobile/projects/84') {
      return { data: { success: true, data: { id: 84, projectName: 'Campaign', staffing: vacant } } };
    }
    assert.equal(url.pathname, '/api/mobile/projects/84/staffing');
    assert.deepEqual(JSON.parse(request.data), { teamLeadId: '21', revision: 1 });
    return { data: { id: 84, staffing: saved } };
  });
  assert.deepEqual((await api.project(grant, 84)).staffing, vacant);
  assert.deepEqual(await api.setTeamLead(grant, 84, 21, 1, 'staff-retry'), saved);
  for (const revision of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => readProjectStaffing({ ...vacant, revision }), { code: 'bad-response' });
  }
});

test('project employee drill-down rejects unfiltered and unrelated task payloads', async () => {
  const page = { assigneeId: 42, nextCursor: null, items: [{ id: 71, projectId: 84, assigneeId: '42' }] };
  const api = client((url) => {
    assert.equal(url.pathname, '/api/mobile/projects/84/tasks');
    assert.equal(url.searchParams.get('assigneeId'), '42');
    assert.equal(url.searchParams.get('cursor'), 'older');
    return { data: page };
  });
  const load = () => api.projectTasks(grant, 84, { assigneeId: 42, after: 'older' });
  assert.equal((await load()).items[0].id, 71);
  page.items[0].assigneeId = '45';
  await assert.rejects(load(), { code: 'bad-response' });
  delete page.assigneeId;
  page.items = [];
  await assert.rejects(load(), { code: 'bad-response' });
});

test('assignment choices verify project and task context and save by stable employee ID', async () => {
  const after = 'cursor-project-84';
  const page = { scope: 'project', projectId: 84, nextCursor: null, items: [{ id: 42, name: 'Alex' }, { id: 43, name: 'Alex' }] };
  const reassignPage = { ...page, taskId: 71, revision: '6' };
  const createdTask = { id: 71, projectId: 84, assigneeId: 42 };
  let createResult = page;
  const api = client((url, request) => {
    switch (url.pathname) {
      case '/api/mobile/tasks/assign-options':
        assert.equal(url.searchParams.get('scope'), 'project');
        assert.equal(url.searchParams.get('projectId'), '84');
        if (url.searchParams.has('taskId')) {
          assert.equal(url.searchParams.get('taskId'), '71');
          return { data: reassignPage };
        }
        assert.equal(url.searchParams.get('after'), after);
        return { data: createResult };
      case '/api/mobile/projects/84':
        return { data: { id: 84, projectName: 'Campaign', customerName: 'Example', productSuit: 'Service', productTool: 'PMS', functionName: 'Marketing' } };
      case '/api/mobile/tasks': {
        const body = JSON.parse(request.data);
        assert.equal(body.assigneeId, '42');
        assert.equal(body.projectId, 84);
        assert.equal(body.functionName, 'Marketing');
        assert.equal(body.responsibility, 'NA');
        assert.equal(body.assignedTo, undefined);
        return { status: 201, data: createdTask };
      }
      case '/api/mobile/tasks/71/reassign':
        assert.deepEqual(JSON.parse(request.data), { assigneeId: '43', revision: '6' });
        return { data: { id: 71 } };
      default: throw new Error('Unexpected route ' + url.pathname);
    }
  });
  const load = () => api.projectAssignees(grant, 84, { after });
  const choices = await load();
  assert.deepEqual(choices.items.map(({ key }) => key), ['42', '43']);
  for (const invalid of [{ items: page.items }, { ...page, projectId: 85 }, { ...page, nextCursor: after }, { ...page, items: [page.items[0], page.items[0]] }]) {
    createResult = invalid;
    await assert.rejects(load(), { code: 'bad-response' });
  }
  const assign = () => api.createTask(grant, 84, {
    candidate: choices.items[0].key, module: 'Campaign plan', description: 'Review the draft', priority: 'Normal', weight: '10',
    start: '2026-12-14', due: '2026-12-15', dueAt: '2026-12-15T09:30:00Z', requestKey: 'marketing-task',
  });
  assert.equal(await assign(), 71);
  createdTask.assigneeId = 43;
  await assert.rejects(assign(), { code: 'bad-response' });
  const options = await api.projectAssignees(grant, 84, { taskId: 71 });
  await api.reassignTask(grant, 71, options.revision, options.items[1].key, undefined, 84);
  reassignPage.taskId = 72;
  await assert.rejects(api.projectAssignees(grant, 84, { taskId: 71 }), { code: 'bad-response' });
});

test('project assignees retain the server’s signed cursor when loading more choices', async () => {
  const person = (id) => ({ id, name: 'Employee ' + id });
  const firstPage = { scope: 'project', projectId: 84, items: Array.from({ length: 30 }, (_, index) => person(index + 1)),
    nextCursor: signedCursor };
  let nextCursor = signedCursor;
  const api = client((url) => {
    assert.equal(url.pathname, '/api/mobile/tasks/assign-options');
    assert.equal(url.searchParams.get('scope'), 'project');
    assert.equal(url.searchParams.get('projectId'), '84');
    const after = url.searchParams.get('after');
    if (after === null) return { data: { ...firstPage, nextCursor } };
    assert.equal(after, signedCursor);
    return { data: { ...firstPage, items: [person(31)], nextCursor: null } };
  });
  const first = await api.projectAssignees(grant, 84, {});
  assert.equal(first.items.length, 30);
  assert.equal(first.next, signedCursor);
  const second = await api.projectAssignees(grant, 84, { after: first.next });
  assert.deepEqual(second.items.map(({ key }) => key), ['31']);
  assert.equal(second.hasMore, false);
  nextCursor = 'v1.MzA.invalid/cursor';
  await assert.rejects(api.projectAssignees(grant, 84, {}), { code: 'bad-response' });
});

test('the Project Manager picker forwards the server’s signed cursor when loading more choices', async () => {
  const person = (id) => ({ id, name: 'Employee ' + id, department: 'Marketing' });
  const firstPage = { role: 'manager', items: Array.from({ length: 30 }, (_, index) => person(index + 1)), nextCursor: signedCursor };
  const api = client((url) => {
    assert.equal(url.pathname, '/api/mobile/projects/staffing-options');
    assert.equal(url.searchParams.get('role'), 'manager');
    const after = url.searchParams.get('after');
    if (after === null) return { data: firstPage };
    assert.equal(after, signedCursor);
    return { data: { role: 'manager', items: [person(31)], nextCursor: null } };
  });
  const first = await api.staffingOptions(grant, 'manager', {});
  assert.equal(first.items.length, 30);
  assert.equal(first.next, signedCursor);
  assert.deepEqual(await api.staffingOptions(grant, 'manager', { after: first.next }), { items: [person(31)], next: null });
  assert.throws(() => readStaffingOptions(firstPage, 'manager', signedCursor), { code: 'bad-response' });
  assert.throws(() => readStaffingOptions({ ...firstPage, nextCursor: 'invalid/cursor' }, 'manager'), { code: 'bad-response' });
});

test('staffing edits use authoritative employee IDs, revision and idempotency key', async () => {
  const person = ({ id, name, department }) => ({ id, name, department });
  const managerRow = person(manager);
  const leadRow = person(lead);
  const details = { projectManager: managerRow, teamLead: leadRow, revision: 'r2', canSetTeamLead: true, canAssignTasks: true };
  const api = client((url, request) => {
    switch (url.pathname) {
      case '/api/mobile/projects/staffing-options':
        assert.equal(url.searchParams.get('projectManagerId'), '17');
        assert.equal(url.searchParams.get('projectId'), '84');
        return { data: { role: 'lead', items: [leadRow], nextCursor: null } };
      case '/api/mobile/projects/84/staffing':
        assert.equal(request.method, 'patch');
        assert.equal(request.headers.get('Idempotency-Key'), 'staff-retry');
        assert.deepEqual(JSON.parse(request.data), { teamLeadId: 21, revision: 'r1' });
        return { data: { id: 84, staffing: details } };
      case '/api/mobile/projects':
        assert.equal(request.headers.get('Idempotency-Key'), 'project-1');
        assert.equal(JSON.parse(request.data).projectManagerId, '17');
        assert.equal(JSON.parse(request.data).teamLeadId, '21');
        return { status: 201, data: { id: 84, projectName: 'Campaign', staffing: details } };
      default: throw new Error('Unexpected route ' + url.pathname);
    }
  });
  assert.equal((await api.staffingOptions(grant, 'lead', { projectManagerId: 17, projectId: 84 })).items[0].id, 21);
  assert.equal((await api.setTeamLead(grant, 84, 21, 'r1', 'staff-retry')).revision, 'r2');
  assert.equal((await api.createProject(grant, {
    name: 'Campaign', context: { customer: 'Acme', suite: 'Service', tool: 'Software' },
    function: 'Marketing', responsibility: 'Delivery', requestKey: 'project-1', projectManagerId: 17, teamLeadId: 21,
  })).staffing.teamLead.id, 21);
});

test('alert feed identifies each escalation recipient and uses the server timestamp', async () => {
  const stages = ['ASSIGNEE', 'TEAM_LEAD', 'REPORTING_MANAGER', 'PROJECT_MANAGER', 'MD', 'ADMIN'];
  const api = client((url) => {
    assert.equal(url.pathname, '/api/mobile/notifications');
    return { data: stages.map((stage, id) => ({
      id: String(id), taskId: 84, type: 'TASK_OVERDUE', stage, timestamp: '2026-12-14T05:30:00',
    })) };
  });
  const alerts = await api.taskAlerts(grant);
  assert.deepEqual(alerts.map(({ stage }) => stage),
    ['Deadline passed', 'Day 1 · Team Lead', 'Day 2 · Reporting Manager', 'Day 2 · Project Manager', 'Day 3 · MD', 'Day 3 · Admin']);
  assert.equal(alerts[0].at, '2026-12-14T05:30:00Z');
});

test('alert messages show ISO deadlines in a readable local date and time format', () => {
  const firstDeadline = '2026-12-19T09:24';
  const secondDeadline = '2026-12-18T13:30:00Z';
  const format = (value) => new Intl.DateTimeFormat(undefined, {
    dateStyle: 'medium', timeStyle: 'short', hour12: true,
  }).format(new Date(value));

  const result = formatTaskAlertMessage(
    `Task A passed its deadline ${firstDeadline}. Task B passed its deadline ${secondDeadline}.`,
  );

  assert.equal(result, `Task A passed its deadline ${format(firstDeadline)}. Task B passed its deadline ${format(secondDeadline)}.`);
  assert.doesNotMatch(result, /2026-\d{2}-\d{2}T/);
  assert.equal(formatTaskAlertMessage('Task A is overdue.'), 'Task A is overdue.');
});

test('existing direct-report calls accept the backend employees envelope and cursor', async () => {
  const api = client((url) => {
    assert.equal(url.pathname, '/api/mobile/users/me/direct-reports');
    assert.equal(url.searchParams.get('cursor'), '21');
    return { data: { directReportCount: 2, employees: [{ id: 42, name: 'Ravi', department: 'Accounts' }], nextCursor: null } };
  });
  const page = await api.directReports(grant, '21');
  assert.equal(page.items[0].department, 'Accounts');
});
