import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { restoreGrant } from '../src/domain/auth/auth.contract.ts';
import { parseDeskTimestamp } from '../src/domain/helpdesk/helpdesk-contract.ts';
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

test('Helpdesk timestamps parse local day-first API values and preserve ISO timestamps', () => {
  const local = parseDeskTimestamp('09-12-2026 14:39:01');
  assert.ok(local);
  assert.deepEqual([local.getFullYear(), local.getMonth(), local.getDate(), local.getHours(), local.getMinutes(), local.getSeconds()],
    [2026, 11, 9, 14, 39, 1]);
  assert.equal(parseDeskTimestamp('31-02-2026 14:39:01'), null);
  assert.equal(parseDeskTimestamp('2026-12-09T14:39:01.000Z')?.toISOString(), '2026-12-09T14:39:01.000Z');
});

test('Axios mobile API auth covers login, MFA verify-otp, /me, change-password, forgot-password, and logout', async () => {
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
      if (req.url.endsWith('/api/mobile/auth/me')) {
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

  const challenge = await client.signIn({ companyCode: 'VSPL', username: '10473', password: 'Velox@123' });
  assert.equal(challenge.kind, 'challenge');
  assert.equal(challenge.challengeId, 'chal.token.123');
  assert.deepEqual(calls[0].body, { companyCode: 'vspl', username: '10473', password: 'Velox@123' });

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
  assert.equal(calls[2].auth, `Bearer ${jwt}`);

  await client.changePassword(authed.grant, { oldPassword: 'Velox@123', newPassword: 'Velox@456', confirmPassword: 'Velox@456' });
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

test('Axios mobile API domain, projects, tasks, documents, kickoffs, and helpdesk route to Postman paths', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  const visited = [];
  const instance = createAxios({
    adapter: async (req) => {
      const parsed = new URL(req.url);
      const method = req.method.toUpperCase();
      visited.push(`${method} ${parsed.pathname}${parsed.search}`);
      if (parsed.pathname === '/api/mobile/dashboard') {
        return axiosOk(req, { projectsCount: 3, pendingRequirements: 2, pendingUnderstandings: 1, openTickets: 4 });
      }
      if (parsed.pathname === '/api/mobile/notifications') {
        return axiosOk(req, [{ id: 10, title: 'Outage notice', message: 'Planned maintenance', ticketId: 2 }]);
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
        return axiosOk(req, [{ id: 5, projectName: 'PMS Mobile App', customerName: 'Velox Solutions', productSuit: 'SecureIT', productTool: 'PMS', functionName: 'DEVELOPMENT', responsibility: 'Developer' }]);
      }
      if (parsed.pathname === '/api/mobile/projects' && method === 'POST') {
        return axiosOk(req, { id: 6, projectName: 'New Proj' });
      }
      if (parsed.pathname === '/api/mobile/projects/tasks') {
        return axiosOk(req, [{ id: 16357, module: 'Auth', status: 'Pending', startDate: '2026-12-04', endDate: '2026-12-06' }]);
      }
      if (parsed.pathname === '/api/mobile/tasks/assign-options') {
        return axiosOk(req, [{ username: 'khushal', fullname: 'Khushal Vanwani', teamLeader: 'Manish Khedekar' }]);
      }
      if (parsed.pathname === '/api/mobile/tasks' && method === 'POST') {
        const body = JSON.parse(req.data);
        assert.equal(body.startDate, '2026-12-04');
        assert.equal(body.endDate, '2026-12-06');
        return axiosOk(req, { id: 16358 });
      }
      if (parsed.pathname === '/api/mobile/tasks/16357' && method === 'GET') {
        return axiosOk(req, { task: { id: 16357, status: 'In Progress', startDate: '2026-12-04', endDate: '2026-12-06' }, workLogs: [] });
      }
      if (parsed.pathname === '/api/mobile/tasks/16357/date-history') {
        return axiosOk(req, { startDate: '2026-12-04', endDate: '2026-12-06', history: [] });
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
  assert.equal(projects.items[0].id, 5);
  const pTasks = await client.projectTasks(grant, 5, {});
  assert.equal(pTasks.items[0].id, 16357);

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
    priority: 'Medium',
    weight: '5',
    candidate: assignees.items[0].key,
    requestKey: 'k2',
  });
  assert.equal(createdTaskId, 16358);

  await client.logProgress(grant, 16357, 'Checked API');
  await client.requestTaskDates(grant, 16357, { start: '05.12.2026', due: '10.12.2026', reason: 'Testing' });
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

  assert.ok(visited.includes('GET /api/mobile/projects/tasks?customer=Velox+Solutions&productSuit=SecureIT&productTool=PMS'));
  assert.ok(visited.includes('POST /api/mobile/tasks/16357/progress'));
  assert.ok(visited.includes('POST /api/mobile/tasks/16357/date-request'));
  assert.ok(visited.includes('POST /api/mobile/tasks/16357/date-approve'));
  assert.ok(visited.includes('POST /api/mobile/documents/kickoffs'));
  assert.ok(visited.includes('GET /api/mobile/tickets/2/sla'));
});

test('Helpdesk ticket details map nested assignment names and fall back to engineer usernames', async () => {
  const config = resolveApiConfig('http://192.168.0.175:8080', true, true);
  const grant = { sessionToken: 'hdr.payload.sig', expiresAt: Date.now() + 60_000 };
  let ticket = {
    id: 3, ticketId: 'INC-3', subject: 'test cricket', description: 'Fast bowlers', status: 'Re-Assigned',
    priority: 'Medium', severity: 'High', category: 'IT Support', subCategory1: 'NA', subCategory2: 'NA',
    requester: '10545', assignedTo: '10496',
    assignment: { assignToType: 'Engineer', engineerUsername: '10496', engineerName: 'Animesh Suryawanshi' },
  };
  const instance = createAxios({
    adapter: async (req) => {
      const path = new URL(req.url).pathname;
      if (path === '/api/mobile/tickets/3') return axiosOk(req, ticket);
      if (path === '/api/mobile/tickets/3/sla' || path === '/api/mobile/tickets/assignees') return axiosOk(req, {}, 404);
      return axiosOk(req, {}, 404);
    },
  });
  const client = createApiClient(config, instance);

  const named = await client.deskTicket(grant, { kind: 'incident', id: 3 });
  assert.equal(named.assignedTo, 'Animesh Suryawanshi');

  ticket = { ...ticket, assignedTo: '', assignment: { assignToType: 'Engineer', engineerUsername: '10496' } };
  const usernameFallback = await client.deskTicket(grant, { kind: 'incident', id: 3 });
  assert.equal(usernameFallback.assignedTo, '10496');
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

test('Projects API produces unique IDs across duplicate rows, zero srNo, and missing IDs', async () => {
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
  const ids = page.items.map((item) => item.id);
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(ids.sort((a, b) => a - b), [1, 2, 3, 42]);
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
      if (parsed.pathname === '/api/mobile/projects' && method === 'GET') {
        return axiosOk(req, [{
          id: 7,
          projectName: 'IAM Project',
          customerName: 'Acme',
          productSuit: 'IAM Suite',
          productTool: 'PAM',
          functionName: 'Implementation',
        }]);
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
