import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { restoreGrant } from '../src/domain/auth/auth.contract.ts';
import { createApiClient } from '../src/services/api/client.ts';

function axiosOk(config, data, status = 200) {
  return {
    data,
    status,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    config,
    request: { responseURL: config.url },
  };
}

test('resolveApiConfig enforces HTTPS by default and permits LAN HTTP when opted in', () => {
  assert.equal(resolveApiConfig('http://192.168.0.175:8080', false, false), null);
  const lan = resolveApiConfig('http://192.168.0.175:8080', true, false);
  assert.equal(lan.lanHttp, true);
  assert.equal(lan.baseUrl.href, 'http://192.168.0.175:8080/');
  assert.equal(lan.mobileApiUrl.href, 'http://192.168.0.175:8080/api/mobile/');
  assert.equal(lan.authUrl.href, 'http://192.168.0.175:8080/api/mobile/auth/');
});

test('Axios mobile API auth covers login, MFA verify-otp, profile, change-password, forgot-password, and logout', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const jwt = 'hdr.payload.sig';
  const calls = [];
  const instance = createAxios({
    adapter: async (req) => {
      calls.push({
        url: req.url,
        method: req.method.toUpperCase(),
        body: req.data ? JSON.parse(req.data) : undefined,
        auth: req.headers?.Authorization,
      });
      if (req.url.endsWith('/api/mobile/auth/login')) {
        return axiosOk(req, { mfaRequired: true, challengeToken: 'chal.token.123', method: 'totp' });
      }
      if (req.url.endsWith('/api/mobile/auth/verify-otp')) {
        return axiosOk(req, {
          token: jwt,
          tokenType: 'Bearer',
          expiresIn: 86_400_000,
          username: '10473',
          fullname: 'Test Dev',
          companyCode: 'vspl',
          company: 'Velox',
          role: 'MD',
          permissions: ['Home', 'PMS'],
        });
      }
      if (req.url.endsWith('/api/mobile/auth/profile')) {
        return axiosOk(req, {
          username: '10473',
          fullname: 'Test Dev',
          companyCode: 'vspl',
          company: 'Velox',
          role: 'MD',
          branch: 'Vashi',
          department: 'SOFTWARE DEVELOPMENT',
          email: 'dev@velox.test',
          permissions: ['Home', 'PMS'],
        });
      }
      if (req.url.endsWith('/api/mobile/auth/change-password') || req.url.endsWith('/api/mobile/auth/logout')
        || req.url.endsWith('/api/mobile/auth/forgot-password/request') || req.url.endsWith('/api/mobile/auth/forgot-password/reset')) {
        return axiosOk(req, { ok: true });
      }
      return axiosOk(req, {}, 404);
    },
  });
  const client = createApiClient(config, instance);

  const challenge = await client.signIn({ companyCode: 'VSPL', username: '10473', password: 'Fixture-only-password-32' });
  assert.equal(challenge.kind, 'challenge');
  assert.equal(challenge.challengeId, 'chal.token.123');
  assert.deepEqual(calls[0].body, { companyCode: 'vspl', username: '10473', password: 'Fixture-only-password-32' });

  const authed = await client.verify(challenge.challengeId, '123456');
  assert.equal(authed.kind, 'authenticated');
  assert.equal(authed.session.identity.capabilities.includes('projects.read'), true);
  assert.equal(authed.session.identity.capabilities.includes('projects.requirement-review'), true);
  assert.deepEqual(calls[1].body, { challengeToken: 'chal.token.123', otp: '123456' });

  const stored = JSON.stringify({ endpoint: config.authUrl.href, ...authed.grant });
  assert.deepEqual(restoreGrant(stored, config.authUrl.href), authed.grant);

  const profile = await client.profile(authed.grant);
  assert.equal(profile.branch, 'Vashi');
  assert.equal(profile.email, 'dev@velox.test');
  assert.equal(calls[2].url, 'http://192.168.0.175:8080/api/mobile/auth/profile');
  assert.equal(calls[2].auth, `Bearer ${jwt}`);

  await client.changePassword(authed.grant, { oldPassword: 'Fixture-only-password-32', newPassword: 'Velox@456', confirmPassword: 'Velox@456' });
  assert.equal(calls[3].url, 'http://192.168.0.175:8080/api/mobile/auth/change-password');

  const sent = await client.startRecovery({ companyCode: 'VSPL', username: '10473', channel: 'email' });
  assert.equal(sent.kind, 'recovery-sent');
  const reset = await client.resetMobilePassword({
    companyCode: 'VSPL',
    username: '10473',
    otp: '123456',
    newPassword: 'Velox@456',
    confirmPassword: 'Velox@456',
  });
  assert.equal(reset.kind, 'password-changed');

  await client.signOut(authed.grant);
  assert.equal(calls.at(-1).url, 'http://192.168.0.175:8080/api/mobile/auth/logout');
  assert.equal(calls.at(-1).method, 'POST');
});

test('push device registration and removal send the authenticated token and platform', async () => {
  const config = resolveApiConfig('https://scm.test');
  const calls = [];
  const client = createApiClient(config, createAxios({
    adapter: async (req) => {
      assert.equal(req.url, 'https://scm.test/api/mobile/devices');
      assert.equal(req.headers.get('Authorization'), 'Bearer session-token');
      calls.push([req.method, JSON.parse(req.data)]);
      return axiosOk(req, { ok: true });
    },
  }));
  const grant = { sessionToken: 'session-token', expiresAt: Date.now() + 60_000 };
  await client.setPushDevice(grant, 'ExpoPushToken[ios]', 'IOS', true);
  await client.setPushDevice(grant, 'ExpoPushToken[android]', 'ANDROID', true);
  await client.setPushDevice(grant, 'ExpoPushToken[ios]', 'IOS', false);
  assert.deepEqual(calls, [
    ['post', { token: 'ExpoPushToken[ios]', platform: 'IOS' }],
    ['post', { token: 'ExpoPushToken[android]', platform: 'ANDROID' }],
    ['delete', { token: 'ExpoPushToken[ios]', platform: 'IOS' }],
  ]);
});

test('Axios mobile API domain, projects, tasks, documents, kickoffs, and helpdesk route to Postman paths', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  const visited = [];
  const project = { id: 5, projectName: 'PMS Mobile App', customerName: 'Example Company', productSuit: 'SecureIT', productTool: 'PMS', functionName: 'DEVELOPMENT', responsibility: 'Developer' };
  const task = {
    id: 16357, taskId: 'TSK-16357', title: 'Auth', status: 'OPEN', dateRequestStatus: 'PENDING',
    project: { id: 5, name: 'PMS Mobile App' }, dueAt: '2026-12-06T12:30:00Z',
  };
  const instance = createAxios({
    adapter: async (req) => {
      const parsed = new URL(req.url);
      const method = req.method.toUpperCase();
      visited.push(`${method} ${parsed.pathname}${parsed.search}`);
      if (parsed.pathname === '/api/mobile/dashboard') {
        return axiosOk(req, { projectsCount: 3, pendingRequirements: 2, pendingUnderstandings: 1, openTickets: 4 });
      }
      if (parsed.pathname === '/api/mobile/notifications') {
        return axiosOk(req, parsed.searchParams.get('limit') === '50'
          ? [{ id: 10, type: 'TASK', taskId: 12 }, { eventId: 'overdue-1', type: 'TASK_OVERDUE', taskId: 16357 }]
          : [{ id: 10, title: 'Outage notice', message: 'Planned maintenance', ticketId: 2 }]);
      }
      if (parsed.pathname === '/api/mobile/users/me/direct-reports') {
        return axiosOk(req, { directReportCount: 3, items: [{ id: 'emp-217', name: 'Example Developer' }], nextCursor: 'report-page-2' });
      }
      if (parsed.pathname === '/api/mobile/masters/pms-options') {
        return axiosOk(req, {
          contexts: [{ customer: 'Velox Solutions', productSuit: 'SecureIT', productTool: 'PMS' }],
          functions: ['DEVELOPMENT'],
        });
      }
      if (parsed.pathname === '/api/mobile/masters/helpdesk-options') {
        return axiosOk(req, { categories: ['IT Support'], subCategories1: ['Network'], priorities: ['High'], severities: ['Medium'] });
      }
      if (parsed.pathname === '/api/mobile/projects' && method === 'GET') {
        return axiosOk(req, [project, { ...project, id: 4, projectName: 'Another Project' }, { ...project, id: null }]);
      }
      if (parsed.pathname === '/api/mobile/projects' && method === 'POST') {
        return axiosOk(req, { id: 6, projectName: 'New Proj' });
      }
      if (parsed.pathname === '/api/mobile/projects/5') {
        return axiosOk(req, {
          status: 'success',
          data: { ...project, progress: { total: 3, open: 2, completed: 1, overdue: 1, blocked: 0 } },
        });
      }
      if (parsed.pathname === '/api/mobile/projects/5/tasks') {
        return axiosOk(req, { items: [task], nextCursor: 'task-page-2' });
      }
      if (parsed.pathname === '/api/mobile/projects/4/tasks') {
        return axiosOk(req, { items: [task] });
      }
      if (parsed.pathname === '/api/mobile/projects/3/tasks') {
        return axiosOk(req, {}, 404);
      }
      if (parsed.pathname === '/api/mobile/tasks/assigned-to-me') {
        return axiosOk(req, [task, { ...task, id: 16356, dateRequestStatus: 'REJECTED' }]);
      }
      if (parsed.pathname === '/api/mobile/tasks/assign-options') {
        assert.equal(parsed.searchParams.get('projectId'), '5');
        return axiosOk(req, { items: [{ employeeId: 'emp-217', name: 'Example Developer' }] });
      }
      if (parsed.pathname === '/api/mobile/tasks' && method === 'POST') {
        const body = JSON.parse(req.data);
        assert.equal(body.startDate, '2026-12-04');
        assert.equal(body.endDate, '2026-12-06');
        assert.equal(body.projectId, 5);
        assert.equal(body.assigneeId, 'emp-217');
        assert.equal(body.title, 'Auth');
        assert.equal(body.dueAt, '2026-12-06T12:30:00Z');
        assert.equal(req.headers.get('Idempotency-Key'), 'k2');
        return axiosOk(req, { id: 16358, taskId: 'TSK-16358', project: task.project });
      }
      if (parsed.pathname === '/api/mobile/tasks/16357' && method === 'GET') {
        return axiosOk(req, { task: { id: 16357, status: 'In Progress', startDate: '2026-12-04', endDate: '2026-12-06' }, workLogs: [] });
      }
      if (parsed.pathname === '/api/mobile/tasks/16357/date-history') {
        return axiosOk(req, { startDate: '2026-12-04', endDate: '2026-12-06', history: [] });
      }
      if (parsed.pathname === '/api/mobile/tasks/16357/date-request') {
        const body = JSON.parse(req.data);
        if (body.endDate === '2026-12-12') {
          assert.deepEqual(body, { endDate: '2026-12-12', reason: 'Due date only' });
        } else {
          assert.equal(body.startDate, '2026-12-05');
        }
        return axiosOk(req, { status: 'success' });
      }
      if (parsed.pathname === '/api/mobile/documents/requirements') {
        return axiosOk(req, [{ id: 1, rdNumber: 'RD-1', status: 'RD Pending For Approval', projectId: 5 }]);
      }
      if (parsed.pathname === '/api/mobile/documents/requirements/1') {
        return axiosOk(req, { id: 1, rdNumber: 'RD-1', status: 'RD Pending For Approval', rdUpload: 'req.pdf' });
      }
      if (parsed.pathname === '/api/mobile/documents/kickoffs' && method === 'POST') {
        return axiosOk(req, { id: 9 });
      }
      if (parsed.pathname === '/api/mobile/tickets' && method === 'GET') {
        return axiosOk(req, [{ id: 2, subject: 'VPN login error', status: 'New', priority: 'High' }]);
      }
      if (parsed.pathname === '/api/mobile/tickets/2') {
        return axiosOk(req, { id: 2, subject: 'VPN login error', status: 'New', priority: 'High', severity: 'Medium', tracking: [] });
      }
      if (parsed.pathname === '/api/mobile/tickets/2/sla') {
        return axiosOk(req, { policy: 'Gold SLA', state: 'On Track' });
      }
      if (parsed.pathname === '/api/mobile/tickets/assignees') {
        return axiosOk(req, [{ username: '10473', fullname: 'Dev Engineer' }]);
      }
      return axiosOk(req, {});
    },
  });
  const client = createApiClient(config, instance);

  const md = await client.mdDashboard(grant, ['projects.read', 'projects.requirement-review', 'projects.understanding-review']);
  assert.equal(md.projects.kind, 'ready');
  assert.equal(md.projects.data.count, 3);

  const inbox = await client.deskInbox(grant);
  assert.equal(inbox.items.length, 1);

  const createOpts = await client.projectCreateOptions(grant, {});
  assert.equal(createOpts.contexts[0].suite, 'SecureIT');

  const deskOpts = await client.deskOptions(grant, {});
  assert.equal(deskOpts.categories[0].id, 'IT Support');

  const projects = await client.projects(grant, {});
  assert.deepEqual(projects.items.map(({ id }) => id), [5, 4]);
  assert.equal((await client.project(grant, 5)).progress.completed, 1);
  const pTasks = await client.projectTasks(grant, 5, {});
  assert.equal(pTasks.items[0].id, 16357);
  assert.equal(pTasks.next, 'task-page-2');
  assert.equal((await client.projectTasks(grant, 5, { after: pTasks.next })).next, null);
  await assert.rejects(() => client.projectTasks(grant, 4, {}), { code: 'bad-response' });
  await assert.rejects(() => client.projectTasks(grant, 3, {}), { code: 'not-found' });
  assert.deepEqual((await client.myTasks(grant)).items.map(({ project, status, dueAt, dateApproval }) =>
    [project.id, status, dueAt, dateApproval]), [
    [5, 'OPEN', task.dueAt, 'PENDING'],
    [5, 'OPEN', task.dueAt, 'REJECTED'],
  ]);
  const roster = await client.directReports(grant);
  assert.equal(roster.count, 3);
  assert.deepEqual(roster.items.map(({ id }) => id), ['emp-217']);
  assert.equal(roster.next, 'report-page-2');
  assert.deepEqual((await client.taskAlerts(grant)).map(({ taskId }) => taskId), [16357]);

  const createdProj = await client.createProject(grant, {
    name: 'New Proj',
    function: 'DEVELOPMENT',
    responsibility: 'Developer',
    context: { customer: 'Velox Solutions', suite: 'SecureIT', tool: 'PMS' },
    requestKey: 'k1',
  });
  assert.equal(createdProj.id, 6);

  const assignees = await client.assignees(grant, 5, true);
  const createdTaskId = await client.createTask(grant, 5, {
    module: 'Auth',
    description: 'OTP',
    start: '04.12.2026',
    due: '06.12.2026',
    dueAt: '2026-12-06T12:30:00Z',
    priority: 'Medium',
    weight: '5',
    candidate: assignees.items[0].key,
    requestKey: 'k2',
  });
  assert.equal(createdTaskId, 16358);

  await client.logProgress(grant, 16357, 'Checked API');
  await client.requestTaskDates(grant, 16357, { start: '05.12.2026', due: '10.12.2026', reason: 'Testing' });
  await client.requestTaskDates(grant, 16357, { due: '12.12.2026', reason: 'Due date only' });
  await client.approveTaskDates(grant, 16357, 'rev');

  const rdDetail = await client.projectRecordDetail(grant, { scope: 'requirement', id: 5, recordId: 1 });
  assert.equal(rdDetail.item.reference, 'RD-1');
  const attachments = await client.projectAttachments(grant, { scope: 'requirement', id: 5, recordId: 1 });
  assert.equal(attachments[0].name, 'req.pdf');

  const meetingId = await client.scheduleKickoffJson(grant, {
    id: 5,
    recordId: 1,
    time: '2026-12-05T11:00',
    requestKey: 'k3',
    heads: [1],
    sales: [1],
    managers: [1],
    mode: 'Virtual Mode',
    provider: 'GMeet',
    connection: 'https://meet.example.com/kickoff',
  }, 'PO-4', 'UD-2');
  assert.equal(meetingId, 9);

  const tickets = await client.deskTickets(grant, 'personal', 'all', {});
  assert.equal(tickets.items[0].id, 2);
  const ticket = await client.deskTicket(grant, { kind: 'incident', id: 2 });
  assert.equal(ticket.sla.policy, 'Gold SLA');

  assert.ok(visited.includes('GET /api/mobile/projects/5/tasks?after=task-page-2&cursor=task-page-2'));
  assert.ok(!visited.some((route) => route.startsWith('GET /api/mobile/projects/tasks')));
  assert.ok(visited.includes('POST /api/mobile/tasks/16357/progress'));
  assert.ok(visited.includes('POST /api/mobile/tasks/16357/date-request'));
  assert.ok(visited.includes('POST /api/mobile/tasks/16357/date-approve'));
  assert.ok(visited.includes('POST /api/mobile/documents/kickoffs'));
  assert.ok(visited.includes('GET /api/mobile/tickets/2/sla'));
});

test('completion follows Team Lead approval and adds Reporting Manager approval for Admin escalations', async () => {
  const config = resolveApiConfig('http://127.0.0.1:8123', true, true);
  const grant = (role) => ({ sessionToken: `fixture.${role}.token`, expiresAt: Date.now() + 60_000 });
  const at = '2026-12-10T11:30:00Z';
  const event = (by, note) => ({ by, at, ...(note ? { note } : {}) });
  const makeTask = (id, managerRequired) => ({
    id, title: 'Review the deployment', reference: `TSK-${id}`, developer: 'Fixture Developer', status: 'OPEN',
    project: { id: 84, name: 'Project A' }, completion: { stage: 'OPEN', revision: '1', managerRequired },
  });
  const tasks = [makeTask(9012, false), makeTask(9013, true)];
  const instance = createAxios({ adapter: async (req) => {
    const url = new URL(req.url);
    const role = req.headers.get('Authorization').split('.')[1];
    const write = req.method === 'post';
    const visible = (task) => ({
      ...task,
      completion: {
        ...task.completion,
        canSubmit: role === 'developer' && ['OPEN', 'CHANGES_REQUESTED'].includes(task.completion.stage),
        canReview: (role === 'lead' && task.completion.stage === 'LEAD_REVIEW')
          || (role === 'manager' && task.completion.stage === 'MANAGER_REVIEW'),
      },
    });
    if (url.pathname.endsWith('/team-activity')) return axiosOk(req, {
      date: url.searchParams.get('date') ?? '2026-12-10',
      items: tasks.map((task) => ({ task: visible(task), notes: [{ note: 'Ran the smoke test' }] })),
      nextCursor: null,
    });
    if (url.pathname.endsWith('/completed')) return axiosOk(req, tasks.map(visible));
    if (url.pathname.endsWith('/completion-reviews')) return axiosOk(req, { items: tasks.map(visible), nextCursor: null });
    const match = /\/tasks\/(\d+)(?:\/completion\/(submit|decision))?$/.exec(url.pathname);
    const task = tasks.find(({ id }) => id === Number(match?.[1]));
    if (!task) return axiosOk(req, {}, 404);
    if (!write) return axiosOk(req, { task: visible(task) });
    const input = JSON.parse(req.data);
    const review = task.completion;
    assert.ok(req.headers.get('Idempotency-Key'));
    if (review.revision !== input.revision) return axiosOk(req, {}, 409);
    if (match[2] === 'submit') {
      if (!visible(task).completion.canSubmit) return axiosOk(req, {}, 403);
      Object.assign(review, { stage: 'LEAD_REVIEW', submitted: event('Fixture Developer'), leadApproval: null });
    } else {
      if (!visible(task).completion.canReview) return axiosOk(req, {}, 403);
      if (input.decision === 'return') {
        Object.assign(review, { stage: 'CHANGES_REQUESTED', returned: event('Fixture Lead', input.note) });
      } else if (role === 'lead') {
        Object.assign(review, { stage: review.managerRequired ? 'MANAGER_REVIEW' : 'COMPLETED', leadApproval: event('Fixture Lead') });
      } else {
        Object.assign(review, { stage: 'COMPLETED', managerApproval: event('Fixture Manager') });
      }
    }
    review.revision = String(Number(review.revision) + 1);
    return axiosOk(req, { completion: visible(task).completion });
  } });
  const client = createApiClient(config, instance);
  const developer = grant('developer'), lead = grant('lead'), manager = grant('manager');
  const regular = await client.submitCompletion(developer, 9012, '1', 'submit-regular');
  assert.equal(regular.stage, 'LEAD_REVIEW');
  assert.equal((await client.completedTasks(developer)).items.length, 0);
  const closed = await client.decideCompletion(lead, 9012, regular.revision, 'approve', '', 'approve-regular');
  assert.equal(closed.stage, 'COMPLETED');
  assert.equal(closed.leadApproval.by, 'Fixture Lead');

  const escalated = await client.submitCompletion(developer, 9013, '1', 'submit-escalated');
  assert.deepEqual((await client.completionReviews(lead)).items.map(({ id }) => id), [9013]);
  await assert.rejects(() => client.decideCompletion(manager, 9013, escalated.revision, 'approve', '', 'early-manager'), { code: 'forbidden' });
  const returned = await client.decideCompletion(lead, 9013, escalated.revision, 'return', 'Attach review evidence.', 'return');
  assert.equal(returned.returned.note, 'Attach review evidence.');
  const resubmitted = await client.submitCompletion(developer, 9013, returned.revision, 'resubmit');
  assert.equal(resubmitted.managerRequired, true);
  const waiting = await client.decideCompletion(lead, 9013, resubmitted.revision, 'approve', '', 'approve-escalated');
  assert.equal(waiting.stage, 'MANAGER_REVIEW');
  assert.deepEqual((await client.completedTasks(developer)).items.map(({ id }) => id), [9012]);
  assert.deepEqual((await client.completionReviews(manager)).items.map(({ id }) => id), [9013]);
  const day = await client.teamActivity(manager, '2026-12-10');
  assert.equal(day.date, '2026-12-10');
  assert.equal(day.items[1].task.completion.leadApproval.by, 'Fixture Lead');
  assert.deepEqual(day.items[1].notes, ['Ran the smoke test']);
  await assert.rejects(() => client.decideCompletion(manager, 9013, resubmitted.revision, 'approve', '', 'stale'), { code: 'task-completion-conflict' });
  const final = await client.decideCompletion(manager, 9013, waiting.revision, 'approve', '', 'approve-final');
  assert.equal(final.stage, 'COMPLETED');
  assert.equal(final.managerApproval.by, 'Fixture Manager');
  assert.deepEqual((await client.completedTasks(developer)).items.map(({ id }) => id), [9013, 9012]);
});

test('Dashboard API logs sanitized request and error details', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  const instance = createAxios({
    adapter: async (req) => axiosOk(req, {
      projectsCount: 3,
      ownerName: 'Private Name',
      email: 'person@example.test',
      phone: '+1 (415) 555-0134',
      token: 'secret-token',
      message: 'Contact person@example.test',
    }, 400),
  });
  const client = createApiClient(config, instance);
  const logs = [];
  const errors = [];
  const originalLog = console.log;
  const originalError = console.error;
  try {
    console.log = (...args) => logs.push(args);
    console.error = (...args) => errors.push(args);
    await assert.rejects(client.mdDashboard(grant, []));
  } finally {
    console.log = originalLog;
    console.error = originalError;
  }

  const request = JSON.parse(logs.find(([label]) => label === '[API][Dashboard] REQUEST')[1]);
  assert.equal(request.method, 'GET');
  assert.equal(request.url, 'http://192.168.0.175:8080/api/mobile/dashboard');
  assert.deepEqual(request.query, {});
  assert.deepEqual(request.headers, {
    Accept: 'application/json',
    'Cache-Control': 'no-store',
    Authorization: '[REDACTED]',
  });
  assert.equal(request.body, null);

  const response = JSON.parse(logs.find(([label]) => label === '[API][Dashboard] RESPONSE')[1]);
  const error = JSON.parse(errors.find(([label]) => label === '[API][Dashboard] ERROR')[1]);
  for (const payload of [response, error]) {
    assert.equal(payload.status, 400);
    assert.equal(typeof payload.durationMs, 'number');
    assert.equal(payload.body.projectsCount, 3);
    const serialized = JSON.stringify(payload.body);
    assert.doesNotMatch(serialized, /Private Name|person@example\.test|415|secret-token/);
  }
});

test('Projects API lists distinct stored project IDs and skips unlinked legacy summaries', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  const instance = createAxios({
    adapter: async (req) => axiosOk(req, [
      { id: 0, srNo: 0, projectId: 42, projectName: 'Alpha' },
      { projectId: 42, srNo: 2, projectName: 'Alpha duplicate' },
      { srNo: 1, projectName: 'Beta' },
      { srNo: 1, projectName: 'Gamma' },
      { projectName: 'Delta' },
    ]),
  });
  const client = createApiClient(config, instance);
  const page = await client.projects(grant, {});
  assert.deepEqual(page.items.map((item) => item.id), [42]);
  assert.equal(page.items[0].name, 'Alpha');
});

test('Documents API extracts nested files from understanding detail and refreshes after updates', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  let callCount = 0;
  const instance = createAxios({
    adapter: async (req) => {
      callCount += 1;
      if (callCount === 1) {
        return axiosOk(req, {
          id: 2,
          udId: 'UD-2',
          status: 'UD Approved By MD',
          files: {
            udFile: '',
            rdFile: '',
            maskedPO: '',
            scopeWork: '',
            rfp: '',
            other: '',
            otherUd: '',
          },
        });
      }
      return axiosOk(req, {
        id: 2,
        udId: 'UD-2',
        status: 'UD Approved By MD',
        files: {
          udFile: 'ud-2_Screenshot_20261208-170827_Expo_20Go.jpg',
          rdFile: 'Copy_of_Saraswat_Bank_Pending_points1.xlsx',
          maskedPO: 'Hitachi-_IDBI-Server_Upgradation_Masked__PO-4500012643_BUGFIX_4.pdf',
          scopeWork: '',
          rfp: '',
          other: '',
          otherUd: 'ud-2_IMG-20261208-WA0013.jpg',
        },
      });
    },
  });
  const client = createApiClient(config, instance);

  const initial = await client.projectAttachments(grant, { scope: 'understanding', id: 4, recordId: 2 });
  assert.deepEqual(initial, []);

  const updated = await client.projectAttachments(grant, { scope: 'understanding', id: 4, recordId: 2 });
  assert.deepEqual(updated, [
    { kind: 'understanding-file', name: 'ud-2_Screenshot_20261208-170827_Expo_20Go.jpg', mimeType: 'image/jpeg' },
    { kind: 'other-understanding', name: 'ud-2_IMG-20261208-WA0013.jpg', mimeType: 'image/jpeg' },
    {
      kind: 'requirement-file',
      name: 'Copy_of_Saraswat_Bank_Pending_points1.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
    {
      kind: 'masked-po',
      name: 'Hitachi-_IDBI-Server_Upgradation_Masked__PO-4500012643_BUGFIX_4.pdf',
      mimeType: 'application/pdf',
    },
  ]);
});

test('Tasks API maps updateDateStatus and proposedStartDate/proposedEndDate for date approvals', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  const taskPayload = {
    id: 17744,
    taskId: 'AceMoney-17744',
    module: 'PMS Testing and development for React Native Application.',
    status: 'Pending',
    assignedBy: 'Khushal Vanwani',
    assignedTo: 'Animesh Suryawanshi',
    teamLeader: 'Khushal Vanwani',
    startDate: '2026-12-08',
    endDate: '2026-12-15',
    updateDateStatus: 'Pending for approval',
    proposedStartDate: '2026-12-10',
    proposedEndDate: '2026-12-20',
  };
  const instance = createAxios({
    adapter: async (req) => {
      const parsed = new URL(req.url);
      if (parsed.pathname === '/api/mobile/tasks/date-requests' && parsed.searchParams.get('scope') === 'review') {
        return axiosOk(req, [taskPayload]);
      }
      if (parsed.pathname === '/api/mobile/tasks/17744/date-history') {
        return axiosOk(req, { startDate: '2026-12-08', endDate: '2026-12-15', history: [] });
      }
      if (parsed.pathname === '/api/mobile/tasks/17744') {
        return axiosOk(req, taskPayload);
      }
      return axiosOk(req, {});
    },
  });
  const client = createApiClient(config, instance);

  const reviewQueue = await client.dateQueue(grant, 'review');
  assert.equal(reviewQueue.items.length, 1);
  assert.equal(reviewQueue.items[0].dateApproval, 'Pending for approval');
  assert.equal(reviewQueue.items[0].dateReview?.canApprove, true);
  assert.equal(reviewQueue.items[0].dateReview?.start, '2026-12-10');
  assert.equal(reviewQueue.items[0].dateReview?.due, '2026-12-20');

  const dates = await client.taskDates(grant, 17744);
  assert.equal(dates.approval, 'Pending for approval');
  assert.equal(dates.start, '2026-12-08');
  assert.equal(dates.due, '2026-12-15');
  assert.equal(dates.requestedStart, '2026-12-10');
  assert.equal(dates.requestedDue, '2026-12-20');
  assert.equal(dates.requestMode, 'none');
  assert.equal(dates.canApprove, true);
  assert.equal(dates.revision, 'mobile-api-date-pending');
});

test('Documents API creates requirement and understanding documents with backend field names', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  const calls = [];
  const instance = createAxios({
    adapter: async (req) => {
      const parsed = new URL(req.url);
      const method = req.method.toUpperCase();
      calls.push({
        method,
        path: parsed.pathname,
        body: req.data ? JSON.parse(req.data) : undefined,
      });
      if (parsed.pathname === '/api/mobile/projects/7' && method === 'GET') {
        return axiosOk(req, {
          id: 7,
          projectName: 'IAM Project',
          customerName: 'Acme',
          productSuit: 'IAM Suite',
          productTool: 'PAM',
          functionName: 'Implementation',
        });
      }
      if (parsed.pathname === '/api/mobile/tasks/assign-options') {
        return axiosOk(req, [{ id: 11, fullname: 'Jane Smith' }, { id: 12, fullname: 'Dev A' }]);
      }
      if (parsed.pathname === '/api/mobile/documents/requirements' && method === 'POST') {
        return axiosOk(req, { status: 'success', message: 'Requirement document created', data: { id: 15, rdId: 'RD-15' } }, 201);
      }
      if (parsed.pathname === '/api/mobile/documents/understandings' && method === 'POST') {
        return axiosOk(req, { status: 'success', message: 'Understanding document created', data: { id: 5, udId: 'UD-5' } }, 201);
      }
      return axiosOk(req, {});
    },
  });
  const client = createApiClient(config, instance);

  const reqOpts = await client.documentOptions(grant, 7, 'requirement', {});
  assert.equal(reqOpts.links[0].suite, 'IAM Suite');
  assert.equal(reqOpts.links[0].tool, 'PAM');
  assert.equal(reqOpts.links[0].function, 'Implementation');

  const reqId = await client.createProjectDocument(grant, {
    id: 7,
    scope: 'requirement',
    orderId: 7,
    fields: { requirementNote: 'Need PAM integration' },
    leadId: null,
    developerIds: [],
    requestKey: 'rk-1',
    meta: {
      purchaseOrder: 'PO-12345',
      suite: reqOpts.links[0].suite,
      tool: reqOpts.links[0].tool,
      functionName: reqOpts.links[0].function,
    },
  });
  assert.equal(reqId, 15);
  const reqPost = calls.find((entry) => entry.method === 'POST' && entry.path === '/api/mobile/documents/requirements');
  assert.deepEqual(reqPost.body, {
    poNumber: 'PO-12345',
    productSuit: 'IAM Suite',
    securityTool: 'PAM',
    functionName: 'Implementation',
    note: 'Need PAM integration',
  });

  const udId = await client.createProjectDocument(grant, {
    id: 7,
    scope: 'understanding',
    orderId: 7,
    requirementId: 15,
    fields: {
      projectDescription: 'Desc',
      objectives: 'Obj',
      projectScope: 'Scope',
      functional: 'Func',
      nonfunctional: 'NonFunc',
      technical: 'Tech',
      start: '2026-12-09',
      end: '2026-12-31',
      understandingNote: 'UD note',
    },
    leadId: 11,
    developerIds: [12],
    requestKey: 'rk-2',
    meta: {
      purchaseOrder: 'PO-12345',
      suite: 'IAM Suite',
      tool: 'PAM',
      productManager: 'John Doe',
      functionName: 'Implementation',
      requirementReference: 'RD-15',
      teamLeader: 'Jane Smith',
      developers: 'Dev A',
    },
  });
  assert.equal(udId, 5);
  const udPost = calls.find((entry) => entry.method === 'POST' && entry.path === '/api/mobile/documents/understandings');
  assert.deepEqual(udPost.body, {
    poNumber: 'PO-12345',
    productSuite: 'IAM Suite',
    securityTool: 'PAM',
    rdId: 'RD-15',
    functionName: 'Implementation',
    productManager: 'John Doe',
    teamLeader: 'Jane Smith',
    developers: 'Dev A',
    udNote: 'UD note',
    projectDesc: 'Desc',
    projectObj: 'Obj',
    projectScope: 'Scope',
    functionalRequirement: 'Func',
    nonFunctionalRequirement: 'NonFunc',
    technicalRequirement: 'Tech',
    projectStartDate: '09-12-2026',
    projectEndDate: '31-12-2026',
  });
});
