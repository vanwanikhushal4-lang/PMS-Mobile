import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';
import { decodeService } from '../src/scm/service-contract.ts';

const attachment = (name) => ({ uri: 'file:///' + name, name, mimeType: 'application/pdf' });
const payload = (kind, values, catalogId = kind) => ({
  kind, catalogId, title: 'Operational access request', description: 'This is required for the project handoff.', values,
});
const remote = { service: 'vpn', assetId: 'lt-081', duration: 'ongoing' };

async function setup() {
  const preview = createFrontendPreview();
  const client = createAuthClient({ url: new URL('https://frontend-preview.invalid/mobile/v1/auth/'), fixture: true }, preview.request);
  const { grant } = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  let next = 0;
  const target = ({ kind, id }) => ({ kind, id });
  const create = (draft, role = 'requester', file) => client.serviceSave(grant, { ...draft, requestKey: 'new-' + ++next }, role, undefined, file);
  const detail = (item, role) => client.serviceDetail(grant, target(item), role);
  const change = (item, action, role, values = {}, file) => client.serviceSave(grant, {
    ...target(item), revision: item.revision, action, requestKey: 'change-' + ++next, ...values,
  }, role, undefined, file);
  const finish = async (item, role) => {
    const assignment = await change(item, 'assign', 'coordinator', { candidateId: role });
    assert.equal(assignment.state, 'queued');
    const ready = await change(assignment, 'start', role);
    assert.equal(ready.state, 'working');
    return change(ready, 'fulfill', role, { note: 'The requested change was completed.' });
  };
  const list = (lane, queue, role) => client.serviceList(grant, lane, queue, { previewRole: role });
  return { preview, client, grant, target, create, detail, change, finish, list };
}

test('catalog requests enforce requester and asset scope, return, retry, approval and fulfillment', async () => {
  const { preview, client, grant, create, detail, change, finish, list, target } = await setup();
  assert.equal((await client.serviceCatalog(grant, { query: 'remote' }))[0].id, 'remote-access');
  const draft = payload('catalog', remote, 'remote-access');
  await assert.rejects(client.serviceForm(grant, 'remote-access', { requesterId: 'peer', previewRole: 'requester' }), { code: 'forbidden' });
  await assert.rejects(create({ ...draft, requesterId: 'peer' }), { code: 'forbidden' });
  await assert.rejects(create({ ...draft, requesterId: 'peer' }, 'coordinator'), { code: 'invalid-service' });
  const onBehalf = await create({ ...draft, requesterId: 'peer', values: { ...remote, assetId: 'lt-082' } }, 'coordinator');
  assert.equal((await detail(onBehalf, 'peer')).requester, 'Samira Roy');
  await assert.rejects(detail(onBehalf, 'requester'), { code: 'not-found' });
  await assert.rejects(detail(onBehalf, 'manager'), { code: 'not-found' });
  assert.equal((await list('approvals', 'approval', 'receiving-manager')).items[0].id, onBehalf.id);
  await assert.rejects(create({ ...draft, values: { ...remote, endOn: '2026-12-01' } }), { code: 'invalid-service' });
  const request = await create(draft, 'requester', attachment('access.pdf'));
  assert.equal(request.state, 'approval');
  const snapshot = { ...request, type: 'service-detail' };
  assert.equal(decodeService(snapshot, { kind: 'catalog', catalogId: 'shared-folder' }), null);
  assert.equal((await list('approvals', 'approval', 'manager')).items[0].id, request.id);
  await assert.rejects(change(request, 'approve', 'requester'), { code: 'forbidden' });
  await assert.rejects(change(request, 'return', 'manager'), { code: 'invalid-service' });
  const returned = await change(request, 'return', 'manager', { note: 'Explain the business need' });
  assert.equal((await detail(returned, 'manager')).state, 'returned');
  const { title, description } = draft;
  const revised = await change(returned, 'resubmit', 'requester', { title, description, values: { ...remote, duration: 'temporary', endOn: '2026-12-01' } });
  await assert.rejects(change(returned, 'resubmit', 'requester', { title, description, values: remote }), { code: 'service-conflict' });
  const opts = { ...target(revised), revision: revised.revision, action: 'approve', requestKey: 'stable-approval' };
  const approved = await client.serviceSave(grant, opts, 'manager');
  assert.equal(approved.state, 'queued');
  assert.deepEqual(await client.serviceSave(grant, opts, 'manager'), approved);
  await assert.rejects(client.serviceSave(grant, { ...opts, note: 'Changed body' }, 'manager'), { code: 'service-conflict' });
  await assert.rejects(detail(approved, 'support'), { code: 'not-found' });
  const assigned = await change(approved, 'assign', 'coordinator', { candidateId: 'support' });
  const started = await change(assigned, 'start', 'support');
  const updated = await change(started, 'update', 'support', { note: 'Internal note' }, attachment('internal.pdf'));
  const staffFile = updated.files.find(({ channel }) => channel === 'staff');
  assert.equal(preview.serviceAttachment(target(updated), staffFile.id, 'requester'), undefined);
  assert.equal(preview.serviceAttachment(target(updated), staffFile.id, 'support').name, 'internal.pdf');
  assert.ok(!(await client.serviceEvents(grant, target(updated), undefined, 'requester')).items.some(({ note }) => note === 'Internal note'));
  const done = await change(updated, 'fulfill', 'support', { note: 'Access certificate delivered' });
  const closed = await change(done, 'close', 'requester');
  assert.equal(closed.state, 'closed');
  const reopened = await change(closed, 'reopen', 'requester', { note: 'Certificate does not open' });
  assert.equal(reopened.state, 'queued');
  assert.equal((await finish(reopened, 'support')).state, 'fulfilled');
});

test('all five E-forms pass their distinct approval, provisioning and requester confirmation paths', async () => {
  const { create, change, finish, detail, client, grant } = await setup();
  const cases = [
    ['software-access', { software: 'diagram', term: '90d', targetType: 'device', assetId: 'lt-081' }, ['manager', 'compliance'], ['support']],
    ['software-release', { allocationId: 'diagram-lt-081', effectiveOn: '2026-12-11' }, ['manager', 'compliance'], ['support']],
    ['transfer', { allocationId: 'diagram-lt-081', transferType: 'employee', toEmployee: 'peer', employeeAsset: 'lt-082',
      effectiveOn: '2026-12-11' }, ['manager', 'receiving-manager', 'compliance'], ['support']],
    ['business-id', { requestFor: 'gal', businessId: 'project-team', domain: 'corp', displayName: 'Project team', alias: 'Legacy name' },
      ['manager'], ['mail-admin', 'gal']],
    ['smtp', { serverId: 'sv-021', application: 'Workflow portal', serverLocation: 'mumbai', mailVolume: '250',
      maxMessageMb: '8', endOn: '2026-12-11' }, ['manager'], ['mail-admin']],
  ];
  for (const [kind, fields, approvers, fulfillers] of cases) {
    assert.equal((await client.serviceForm(grant, kind, { previewRole: 'requester' })).kind, kind);
    let item = await create(payload(kind, fields));
    for (const role of approvers) item = await change(item, 'approve', role);
    for (const role of fulfillers) item = await finish(item, role);
    assert.equal(item.state, 'fulfilled', kind);
    const closed = await change(item, 'close', 'requester');
    assert.ok((await detail(closed, 'requester')).route.every(({ state }) => state === 'complete'));
  }
  const serverTransfer = await create(payload('transfer', {
    allocationId: 'diagram-lt-081', transferType: 'server', serverId: 'sv-021', effectiveOn: '2026-12-11',
  }));
  let server = await change(serverTransfer, 'approve', 'manager');
  server = await change(server, 'approve', 'compliance');
  await assert.rejects(change(server, 'assign', 'coordinator', { candidateId: 'support' }), { code: 'invalid-service' });
  assert.equal((await finish(server, 'nt-admin')).state, 'fulfilled');
  const serverRelease = await create(payload('software-release', { allocationId: 'terminal-sv-023', effectiveOn: '2026-12-11' }));
  assert.ok(serverRelease.route.some(({ label }) => label === 'NT admin'));
  await assert.rejects(create(payload('software-release', {
    allocationId: 'terminal-sv-023', effectiveOn: '2026-12-11',
  }), 'peer'), { code: 'invalid-service' });
  await assert.rejects(create(payload('transfer', {
    allocationId: 'terminal-sv-023', transferType: 'server', serverId: 'sv-023', effectiveOn: '2026-12-11',
  })), { code: 'invalid-service' });
  const denied = await create(payload('software-access', { software: 'outlook', term: 'annual', targetType: 'device', assetId: 'lt-081' }));
  assert.equal((await change(denied, 'reject', 'manager', { note: 'Use the existing allocation' })).state, 'rejected');
  await assert.rejects(create(payload('software-release', {
    allocationId: 'outlook-lt-082', effectiveOn: '2026-12-11',
  })), { code: 'invalid-service' });
});

test('outage audience, date ordering, notices, and service impact follow the authorized schedule', async () => {
  const { client, grant, create, detail, target, change, list } = await setup();
  const request = { kind: 'catalog', id: 300 };
  const values = { affectedCatalog: 'remote-access', severity: 'unavailable', startsOn: '2026-11-20',
    endsOn: '2026-11-21', audience: 'group', department: 'Operations', incidentRef: 'INC-1042' };
  const draft = payload('outage', values);
  await assert.rejects(create(draft), { code: 'forbidden' });
  await assert.rejects(create({ ...draft, values: { ...values, endsOn: '2026-11-19' } }, 'coordinator'), { code: 'invalid-service' });
  const planned = await create(draft, 'coordinator');
  assert.equal(planned.state, 'scheduled');
  assert.equal((await detail(planned, 'requester')).incident, '');
  assert.equal((await detail(planned, 'coordinator')).incident, 'INC-1042');
  await assert.rejects(detail(planned, 'peer'), { code: 'not-found' });
  assert.equal((await detail(request, 'requester')).outage, null);
  const active = await change(planned, 'activate', 'coordinator');
  assert.equal((await detail(request, 'requester')).outage.id, active.id);
  assert.equal((await list('personal', 'all', 'requester')).items[0].affected, true);
  const updated = await change(active, 'update', 'coordinator', { note: 'Connectivity has partially returned' });
  const inbox = await client.serviceInbox(grant, undefined, 'requester');
  const notice = inbox.items.find(({ target }) => target.id === updated.id);
  assert.deepEqual(notice.target, target(active));
  await assert.rejects(client.markServiceNotice(grant, notice.id, true, 'peer'), { code: 'not-found' });
  assert.equal(await client.markServiceNotice(grant, notice.id, true, 'requester'), inbox.unread - 1);
  const revised = await change(updated, 'revise', 'coordinator', { title: draft.title, description: draft.description,
    values: { ...values, department: 'Finance' } });
  assert.equal((await detail(revised, 'peer')).state, 'active');
  await assert.rejects(detail(revised, 'requester'), { code: 'not-found' });
  assert.equal((await detail(request, 'requester')).affected, false);
  await assert.rejects(client.markServiceNotice(grant, notice.id, false, 'requester'), { code: 'not-found' });
  const resolved = await change(revised, 'resolve', 'coordinator', { note: 'Monitoring is clear' });
  assert.equal((await list('outages', 'resolved', 'peer')).items[0].id, resolved.id);
});
