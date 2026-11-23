import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';

const file = (name) => ({ name, uri: 'file:///' + name, mimeType: 'application/pdf' });
const initial = { kind: 'incident', id: 1042 };
const inputs = {
  kind: 'incident', subject: 'VPN sign-in stalls', description: 'The error appears during sign-in.',
  categoryId: 'network', subcategoryId: 'vpn', classificationId: 'connection', subjectId: 'connectivity',
  priorityId: 'standard', severityId: 'single',
};
const key = ({ id, kind }) => ({ id, kind });

async function setup() {
  const preview = createFrontendPreview();
  const client = createAuthClient({ url: new URL('https://frontend-preview.invalid/mobile/v1/auth/'), fixture: true }, preview.request);
  const { grant } = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  let seq = 0;
  const create = (role, draft, attachment) => client.deskCreate(grant, { ...draft, requestKey: 'create-' + ++seq }, role, undefined, attachment);
  const write = (item, role, action, input = {}, attachment) => client.deskWrite(grant, {
    ...key(item), action, revision: item.revision, requestKey: 'step-' + ++seq, ...input,
  }, role, undefined, attachment);
  const read = (item, role) => client.deskTicket(grant, key(item), role);
  const events = (item, role, feed = 'history', before) => client.deskEvents(grant, item.kind, item.id, feed, before, role);
  const tickets = (role, lane, queue = 'all') => client.deskTickets(grant, lane, queue, { previewRole: role });
  return { preview, client, grant, create, write, read, events, tickets };
}

test('requester intake and engineer work enforce grants, private evidence and revision-safe handoffs', async () => {
  const { preview, client, grant, create, write, read, events, tickets } = await setup();
  const initialTotal = (await client.workspace(grant)).total;
  assert.equal(initialTotal, (await tickets('requester', 'personal')).counts.all);
  await assert.rejects(read(initial, 'other-requester'), { code: 'not-found' });
  await assert.rejects(create('requester', { ...inputs, requesterId: '1002' }), { code: 'forbidden' });
  await assert.rejects(create('requester', { ...inputs, assetId: 'asset-82' }), { code: 'invalid-ticket' });
  await assert.rejects(create('requester', { ...inputs, severityId: 'critical' }), { code: 'invalid-ticket' });
  const ticket = await create('requester', { ...inputs, assetId: 'asset-81' }, file('request.pdf'));
  assert.equal(ticket.state, 'new');
  assert.equal(ticket.asset.code, 'LT-081');
  assert.equal((await client.workspace(grant)).total, initialTotal + 1);
  assert.equal((await tickets('coordinator', 'staff', 'intake')).items[0].id, ticket.id);
  const assignment = { ...key(ticket), revision: ticket.revision, action: 'assign', candidateId: '31', requestKey: 'first-assignment' };
  const assigned = await client.deskWrite(grant, assignment, 'coordinator');
  assert.equal(assigned.state, 'assigned');
  const assignmentNotice = (await client.deskInbox(grant, undefined, 'engineer')).items.find(({ target }) => target.id === ticket.id);
  assert.ok(assignmentNotice);
  assert.deepEqual(await client.deskWrite(grant, assignment, 'coordinator'), assigned);
  await assert.rejects(client.deskWrite(grant, { ...assignment, candidateId: '32' }, 'coordinator'), { code: 'ticket-conflict' });
  await assert.rejects(write(ticket, 'coordinator', 'reject', { note: 'Stale changes' }), { code: 'ticket-conflict' });
  const working = await write(assigned, 'engineer', 'accept');
  assert.equal(working.state, 'working');
  assert.ok(working.sla.times.acceptedAt);
  const note = { ...key(working), action: 'work-note', revision: working.revision, requestKey: 'first-staff-note', note: 'Staff workaround notes' };
  const withNote = await client.deskWrite(grant, note, 'engineer', undefined, file('staff.pdf'));
  const staffFile = withNote.files.find(({ channel }) => channel === 'staff');
  assert.equal(preview.deskAttachment('incident', ticket.id, staffFile.id, 'engineer').name, 'staff.pdf');
  assert.equal(preview.deskAttachment('incident', ticket.id, staffFile.id, 'requester'), undefined);
  assert.equal(preview.deskAttachment('incident', initial.id, staffFile.id, 'coordinator'), undefined);
  assert.ok(!(await events(ticket, 'requester')).items.some(({ note }) => note === 'Staff workaround notes'));
  assert.ok((await events(ticket, 'engineer')).items.some(({ note }) => note === 'Staff workaround notes'));
  const held = await write(withNote, 'engineer', 'hold', { note: 'Waiting for a test window' });
  assert.equal(held.sla.state, 'Paused');
  assert.ok(held.sla.times.holdSince);
  const resumed = await write(held, 'engineer', 'resume');
  assert.equal(resumed.state, 'working');
  const transfer = await write(resumed, 'engineer', 'request-reassignment', { note: 'Send to the afternoon shift' });
  const reassigned = await write(transfer, 'coordinator', 'reassign', { candidateId: '32' });
  await assert.rejects(read(ticket, 'engineer'), { code: 'not-found' });
  await assert.rejects(client.deskWrite(grant, note, 'engineer', undefined, file('staff.pdf')), { code: 'not-found' });
  assert.ok(!(await client.deskInbox(grant, undefined, 'engineer')).items.some(({ id }) => id === assignmentNotice.id));
  await assert.rejects(client.deskNoticeRead(grant, assignmentNotice.id, true, 'engineer'), { code: 'not-found' });
  const accepted = await write(reassigned, 'vip-engineer', 'accept');
  const resolved = await write(accepted, 'vip-engineer', 'resolve', { note: 'The connection is stable again.' });
  assert.equal(resolved.resolution, 'The connection is stable again.');
  const closed = await write(resolved, 'requester', 'confirm-close');
  assert.equal(closed.state, 'closed');
  const reopened = await write(closed, 'requester', 'reopen', { note: 'The fault returned after sign-in' });
  assert.equal(reopened.state, 'reopened');
  assert.equal(reopened.assignedTo, '');
  assert.ok((await tickets('coordinator', 'staff', 'intake')).items.some(({ id }) => id === ticket.id));
});

test('VIP intake stays separate and restricts engineer selection, escalation and closure scope', async () => {
  const { client, grant, create, read, write, tickets } = await setup();
  const submitted = await create('engineer', { ...inputs, requesterId: '1001', assetId: 'asset-81' });
  assert.equal((await read(submitted, 'engineer')).reportedBy, 'Dev Singh');
  assert.ok((await tickets('engineer', 'personal')).items.some(({ id }) => id === submitted.id));
  assert.ok(!(await tickets('engineer', 'staff')).items.some(({ id }) => id === submitted.id));
  assert.equal((await read(submitted, 'requester')).requester, 'Riya Patel');
  const ticket = await create('coordinator', { ...inputs, requesterId: '1003', assetId: 'asset-83' });
  assert.equal(ticket.vip, true);
  assert.equal(ticket.asset.code, 'LT-083');
  assert.ok(!(await tickets('coordinator', 'staff')).items.some(({ id }) => id === ticket.id));
  assert.ok((await tickets('coordinator', 'vip', 'intake')).items.some(({ id }) => id === ticket.id));
  await assert.rejects(tickets('engineer', 'vip'), { code: 'forbidden' });
  await assert.rejects(read(ticket, 'engineer'), { code: 'not-found' });
  assert.deepEqual(ticket.actions.find(({ action }) => action === 'assign').people.map(({ id }) => id), ['32']);
  await assert.rejects(write(ticket, 'coordinator', 'assign', { candidateId: '31' }), { code: 'invalid-ticket' });
  const priority = await write(ticket, 'coordinator', 'escalate', { note: 'Executive work blocked' });
  assert.ok(priority.sla.times.escalatedAt);
  assert.equal((await tickets('coordinator', 'vip', 'escalated')).items[0].id, ticket.id);
  await assert.rejects(write(priority, 'coordinator', 'close-unassigned'), { code: 'invalid-ticket' });
  const closed = await write(priority, 'coordinator', 'close-unassigned', { note: 'Duplicate request' });
  assert.equal(closed.state, 'unassigned-closed');
  assert.ok((await tickets('coordinator', 'vip', 'unassigned-closed')).items.some(({ id }) => id === ticket.id));
  assert.equal((await client.deskOptions(grant, { requesterId: '1003', previewRole: 'coordinator' })).assets[0].id, 'asset-83');
});

test('problem work stages, deep-link checks, history cursors, knowledge and assets are scoped', async () => {
  const { client, grant, preview, read, write, events } = await setup();
  const problem = await read({ kind: 'problem', id: 1090 }, 'coordinator');
  const linked = await write(problem, 'coordinator', 'link-incident', { incidentId: initial.id });
  assert.equal(linked.linked[0].reference, 'INC-1042');
  await assert.rejects(read(problem, 'requester'), { code: 'not-found' });
  const started = await write(linked, 'engineer', 'accept');
  assert.equal(started.state, 'rca');
  const analysed = await write(started, 'engineer', 'record-rca', { note: 'Stale VPN settings' });
  assert.equal(analysed.state, 'fix');
  await assert.rejects(write(analysed, 'engineer', 'resolve-problem', { note: 'Close' }), { code: 'forbidden' });
  const fixed = await write(analysed, 'engineer', 'record-fix', { note: 'Reissued settings', workaround: 'Use the desktop connection' }, file('fix.pdf'));
  const done = await write(fixed, 'engineer', 'resolve-problem', { note: 'The new settings passed verification.' });
  assert.equal(done.state, 'resolved');
  assert.equal(done.workaround, 'Use the desktop connection');
  assert.equal(preview.deskAttachment('problem', done.id, fixed.files[0].id, 'requester'), undefined);
  const detached = await write(done, 'coordinator', 'unlink-incident', { incidentId: initial.id });
  assert.equal(detached.linked.length, 0);
  const closed = await write(detached, 'coordinator', 'close', { note: 'Verified the fix with the requester' });
  assert.equal(closed.state, 'closed');
  const notices = await client.deskInbox(grant, undefined, 'requester');
  assert.ok(notices.unread > 0);
  const first = notices.items[0];
  assert.equal((await client.deskTicket(grant, { kind: 'incident', reference: first.target.reference }, 'requester')).id, first.target.id);
  await assert.rejects(client.deskTicket(grant, key(first.target), 'other-requester'), { code: 'not-found' });
  await assert.rejects(client.deskNoticeRead(grant, first.id, true, 'other-requester'), { code: 'not-found' });
  assert.equal(await client.deskNoticeRead(grant, first.id, true, 'requester'), notices.unread - 1);
  assert.equal((await client.deskChannels(grant, 'requester')).available.push, false);
  assert.equal((await client.deskAssets(grant, 'LT-082', 'requester')).length, 0);
  const guide = await client.deskKnowledge(grant, 'VPN', undefined, 'requester');
  const article = await client.deskArticle(grant, guide.items[0].id, 'requester');
  assert.match(preview.deskAttachment('knowledge', article.id, article.files[0].id, 'requester').text, /VPN/);
  let conversation = await read(initial, 'requester');
  for (let index = 0; index < 33; index++) conversation = await write(conversation, 'requester', 'reply', { note: 'Update ' + index });
  const firstPage = await events(conversation, 'requester', 'conversation');
  assert.equal(firstPage.items.length, 30);
  assert.equal(firstPage.next, firstPage.items.at(-1).id);
  assert.ok((await events(conversation, 'requester', 'conversation', firstPage.next)).items.every(({ id }) => id < firstPage.next));
});
