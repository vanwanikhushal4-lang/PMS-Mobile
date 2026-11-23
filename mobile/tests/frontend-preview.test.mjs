import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';
import { validKickoffTime } from '../src/scm/kickoff-contract.ts';

async function setup() {
  const preview = createFrontendPreview();
  const client = createAuthClient({ url: new URL('https://frontend-preview.invalid/mobile/v1/auth/'), fixture: true }, preview.request);
  const auth = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  assert.equal(auth.kind, 'authenticated');
  return { preview, client, grant: auth.grant };
}

test('main tasks are separate from day-wise work and a batch saves atomically with one retry receipt', async () => {
  const { client, grant } = await setup();
  const project = await client.project(grant, 44);
  const classification = { function: project.function, responsibility: project.responsibility };
  const candidate = (await client.mainTaskAssignees(grant, 44, classification)).items[0].key;
  const common = { description: 'Check before the pilot', candidate, start: '18.11.2026', due: '23.11.2026' };
  const main = await client.createMainTask(grant, 44, { ...common, ...classification, module: 'Release coordination', remark: 'Confirm timing', requestKey: 'main-step02' });
  assert.equal((await client.projectMainTasks(grant, 44)).items[0].taskId, main);
  assert.equal((await client.projectTasks(grant, 44, {})).items.length, 3);
  const items = [{ ...common, module: 'Batch one', priority: 'Normal', weight: '10' }, { ...common, module: 'Batch two', priority: 'High', weight: '10' }];
  await assert.rejects(() => client.createDaywiseBatch(grant, 44, [items[0], { ...items[1], weight: '95' }], 'batch-step02'), { code: 'task-weight-limit' });
  assert.equal((await client.projectTasks(grant, 44, {})).items.length, 3);
  const ids = await client.createDaywiseBatch(grant, 44, items, 'batch-step02');
  assert.deepEqual(await client.createDaywiseBatch(grant, 44, items, 'batch-step02'), ids);
  await assert.rejects(() => client.createDaywiseBatch(grant, 44, items.toReversed(), 'batch-step02'), { code: 'task-assignment-conflict' });
  assert.deepEqual((await client.projectTasks(grant, 44, { query: 'batch' })).items.map(({ id }) => id), ids.toReversed());
});

test('progress paging, work-log edits, approval history and archive preserve the task audit', async () => {
  const { client, grant } = await setup();
  const first = await client.workLog(grant, 206);
  assert.equal(first.items.length, 20);
  assert.equal((await client.workLog(grant, 206, undefined, first.next)).items.length, 1);
  const datePage = await client.taskDates(grant, 206);
  assert.equal((await client.taskDates(grant, 206, undefined, datePage.historyNext)).history.length, 1);
  const status = (await client.projectTasks(grant, 44, {})).items[0].status;
  await client.logProgress(grant, 206, 'First note');
  await assert.rejects(() => client.logProgress(grant, 206, 'Duplicate note'), { code: 'progress-already-logged' });
  assert.equal((await client.projectTasks(grant, 44, {})).items[0].status, status);
  const entry = (await client.workLog(grant, 206)).items[0];
  const edit = { entryId: entry.id, revision: entry.actions.revision, note: 'Corrected note', requestKey: 'note-step02' };
  await client.changeWorkLog(grant, 206, edit);
  await client.changeWorkLog(grant, 206, edit);
  await assert.rejects(() => client.changeWorkLog(grant, 206, { ...edit, requestKey: 'stale-step02' }), { code: 'task-activity-conflict' });
  const edited = (await client.workLog(grant, 206)).items[0];
  assert.equal(edited.note, edit.note);
  await client.changeWorkLog(grant, 206, { entryId: edited.id, revision: edited.actions.revision, requestKey: 'delete-note-step02' });
  const activity = (await client.taskActivity(grant, 'today')).items.find(({ taskId }) => taskId === 206);
  const archived = [{ id: 206, revision: activity.archiveRevision }];
  await client.archiveTaskActivity(grant, archived, 'archive-step02');
  await client.archiveTaskActivity(grant, archived, 'archive-step02');
  assert.equal((await client.projectTasks(grant, 44, {})).items.some(({ id }) => id === 206), false);
  assert.deepEqual((await client.taskActivity(grant, 'deleted')).items.map(({ status }) => status),
    ['Task removed', 'Progress entry removed']);
});

test('contact edits require proof for the current draft and retry the same receipt', async () => {
  const { client, grant } = await setup();
  const profile = await client.profile(grant);
  const first = { channel: 'email', value: 'first@example.test', revision: profile.contactAccess.revision, requestKey: 'contact-start-1' };
  const second = { ...first, value: 'second@example.test', requestKey: 'contact-start-2' };
  const prior = await client.startContactChange(grant, first);
  const challenge = await client.startContactChange(grant, second);
  assert.deepEqual(await client.startContactChange(grant, second), challenge);
  const proof = { challengeId: challenge.challengeId, code: '246810', requestKey: 'contact-verify-1' };
  await assert.rejects(() => client.verifyContactChange(grant, { ...proof, challengeId: prior.challengeId }), { code: 'challenge-expired' });
  await assert.rejects(() => client.verifyContactChange(grant, { ...proof, code: '123456' }), { code: 'invalid-code' });
  assert.equal((await client.profile(grant)).email, profile.email);
  const updated = await client.verifyContactChange(grant, proof);
  assert.equal(updated.email, second.value);
  assert.deepEqual(await client.verifyContactChange(grant, proof), updated);
  await assert.rejects(() => client.verifyContactChange(grant, { ...proof, requestKey: 'contact-verify-2' }), { code: 'challenge-expired' });
  await assert.rejects(() => client.startContactChange(grant, { ...first, requestKey: 'contact-start-3' }), { code: 'contact-conflict' });
});

test('login history selects the exact account and reactivation is atomic and repeatable', async () => {
  const { client, grant } = await setup();
  const inactive = await client.accountActivity(grant, 'inactive');
  assert.equal(inactive.items.length, 2);
  assert.equal((await client.loginHistory(grant)).items.length, 2);
  assert.equal((await client.loginHistory(grant, inactive.items[0].id)).items.length, 2);
  await assert.rejects(() => client.loginHistory(grant, 999), { code: 'not-found' });
  const batch = inactive.items.map(({ id, activationRevision }) => ({ id, revision: activationRevision }));
  await assert.rejects(() => client.reactivateAccounts(grant, [batch[0], { ...batch[1], revision: 'x'.repeat(43) }], 'reactivate-stale'), { code: 'activation-conflict' });
  assert.deepEqual(await client.accountActivity(grant, 'inactive'), inactive);
  await client.reactivateAccounts(grant, batch, 'reactivate-confirmed');
  await client.reactivateAccounts(grant, batch, 'reactivate-confirmed');
  assert.deepEqual((await client.accountActivity(grant, 'inactive')).items, []);
  assert.equal((await client.accountActivity(grant, 'active')).items.length, 3);
  await client.signOut(grant);
  await assert.rejects(() => client.accountActivity(grant, 'all'), { code: 'expired' });
});

test('the offline preview supports browsing, search, bookmarks, and project creation through the real client decoders', async () => {
  const { client, grant } = await setup();
  const page = await client.projects(grant, {});
  assert.equal(page.items.length, 2);
  assert.equal((await client.projects(grant, { query: 'Harbor' })).items.length, 1);
  await client.setProjectFavorite(grant, 43, true);
  assert.equal((await client.projects(grant, { saved: true })).items.length, 2);
  const options = await client.projectCreateOptions(grant, {});
  const project = await client.createProject(grant, { name: 'Pilot rollout', context: options.contexts[0], function: options.functions[0],
    responsibility: options.responsibilities[0], requestKey: 'project-test-request-001' });
  assert.equal((await client.project(grant, project.id)).name, 'Pilot rollout');
  assert.equal((await client.projectRecords(grant, project.id)).understanding.items.length, 0);
  assert.equal((await client.profile(grant)).department, 'Projects');
  assert.equal((await client.workspace(grant)).total, 9);
});

test('project create replays the original receipt and search pages keep strict cursor order', async () => {
  const { client, grant } = await setup();
  const options = await client.projectCreateOptions(grant, {});
  const seed = { name: 'Page sample 1', context: options.contexts[0], function: options.functions[0],
    responsibility: options.responsibilities[0], requestKey: 'project-page-1' };
  const first = await client.createProject(grant, seed);
  await client.setProjectFavorite(grant, first.id, true);
  assert.deepEqual(await client.createProject(grant, seed), first);
  await assert.rejects(client.createProject(grant, { ...seed, name: 'Changed retry' }), { code: 'project-request-conflict' });
  for (let index = 2; index <= 31; index++) {
    await client.createProject(grant, { ...seed, name: 'Page sample ' + index, requestKey: 'project-page-' + index });
  }
  const page = await client.projects(grant, { query: 'Page sample' });
  assert.equal(page.items.length, 30);
  assert.equal(page.next, page.items.at(-1).id);
  assert.deepEqual((await client.projects(grant, { query: 'Page sample', before: page.next })).items.map(({ id }) => id), [first.id]);
});

test('review decisions persist into document detail and the correct queue in frontend preview', async () => {
  const { client, grant } = await setup();
  const queue = await client.documentReviewQueue(grant, 'understanding');
  const target = { id: 44, scope: 'understanding', recordId: queue.items[0].id };
  const before = await client.projectRecordDetail(grant, target);
  await client.reviewProjectRecord(grant, target, { decision: 'reject', revision: before.review.revision, reason: 'Clarify the pilot scope' });
  const after = await client.projectRecordDetail(grant, target);
  assert.equal(after.fields.rejectionReason, 'Clarify the pilot scope');
  assert.equal(after.review, null);
  assert.equal((await client.documentReviewQueue(grant, 'understanding')).items.length, 0);
  assert.equal((await client.documentReviewQueue(grant, 'understanding', undefined, undefined, 'rejected')).items.length, 1);
});

test('a preview kickoff can be opened from Records with its participant names and selected agenda, and retries reuse the meeting', async () => {
  const { client, preview, grant } = await setup();
  const signal = new AbortController().signal;
  const target = { id: 44, recordId: 71 };
  const options = await client.kickoffOptions(grant, target, undefined, signal);
  assert.equal(options.timeZone, 'Asia/Kolkata');
  const draft = { ...target, requestKey: 'meeting-test-request-001', mode: 'Virtual Mode', provider: 'teams', connection: 'https://teams.example.com/pilot',
    time: '2026-11-25T10:30', heads: [11], sales: [12], managers: [13] };
  const agenda = { name: 'Pilot agenda.pdf', uri: 'file:///preview/agenda.pdf', mimeType: 'application/pdf' };
  const meetingId = preview.schedule(draft, agenda, null);
  assert.equal(preview.schedule(draft, agenda, null), meetingId);
  const meetingTarget = { id: 44, scope: 'kickoff', recordId: meetingId };
  const meeting = await client.projectRecordDetail(grant, meetingTarget);
  assert.equal(meeting.fields.projectHead, 'Aditi Shah');
  assert.equal(meeting.fields.meetingLink, draft.connection);
  assert.equal((await client.projectRecords(grant, 44)).kickoff.items.length, 1);
  const attachments = await client.projectAttachments(grant, meetingTarget);
  assert.equal(attachments[0].name, agenda.name);
  assert.equal(preview.attachment(meetingTarget, attachments[0].kind).uri, agenda.uri);
  assert.equal((await client.kickoffOptions(grant, target)).kickoffStatus, 'Meeting Scheduled');
});

test('work logs, completion, publishing, and logout use the same frontend transport without a server', async () => {
  const { client, grant } = await setup();
  assert.deepEqual((await client.myTasks(grant)).items.map(({ id }) => id), [206]);
  assert.deepEqual((await client.assignedTasks(grant)).items.map(({ id }) => id), [206]);
  assert.deepEqual((await client.assignmentQueue(grant)).items.map(({ id }) => id), [206, 205]);
  await client.logProgress(grant, 206, 'Pilot users verified');
  assert.equal((await client.workLog(grant, 206)).items[0].note, 'Pilot users verified');
  await client.completeTask(grant, 206);
  assert.equal((await client.completedTasks(grant)).items.length, 2);
  const tasks = await client.projectTasks(grant, 44, {});
  assert.equal(tasks.items[0].status, 'Completed');
  assert.equal((await client.taskDates(grant, 205)).requestMode, 'schedule');
  assert.equal((await client.publishTree(grant, {})).items[0].label, 'Development');
  assert.equal((await client.publishOrder(grant, 910)).item.projectId, 44);
  await client.signOut(grant);
  await assert.rejects(client.session(grant), { code: 'expired' });
});

test('kickoff times reject impossible calendar dates and invalid clocks', () => {
  assert.equal(validKickoffTime('2028-02-29T14:30'), true);
  for (const value of ['2026-02-29T14:30', '2026-11-31T10:00', '2026-11-25T24:00', '2026-11-25T10:60', '25/11/2026 10:00']) {
    assert.equal(validKickoffTime(value), false, value);
  }
});

test('the frontend preview carries date proposals through approval and reflects bulk reassignment in task rows', async () => {
  const { client, grant } = await setup();
  const proposals = await Promise.all([206, 205].map(async (id) => ({ id, revision: (await client.taskDates(grant, id)).scheduleRevision,
    start: '2026-11-19', due: '2026-11-27', reason: 'Pilot window moved' })));
  await client.requestTaskDatesBatch(grant, proposals);
  const pending = await client.dateQueue(grant, 'review');
  assert.equal(pending.items.length, 2);
  await client.approveTaskDatesBatch(grant, pending.items.map((item) => ({ id: item.id, revision: item.dateReview.revision })));
  assert.equal((await client.dateQueue(grant, 'review')).items.length, 0);
  const approved = await client.taskDates(grant, 206);
  assert.equal(approved.due, '2026-11-27');
  assert.equal(approved.history[0].reason, 'Pilot window moved');
  const assignees = await client.assignees(grant, 206, false);
  await client.reassignTasks(grant, [206, 205].map((id) => ({ id, revision: assignees.revision, candidate: assignees.items[1].key })));
  assert.equal((await client.assignedTasks(grant)).items[0].developer, 'Dev Singh');
});

test('a submitted requirement uses the exact linked order and can be retried safely', async () => {
  const { client, preview, grant } = await setup();
  const details = { id: 44, scope: 'requirement', orderId: 910, fields: { requirementNote: 'Verify the pilot' },
    leadId: null, developerIds: [], requestKey: 'rd-create-03' };
  const file = { name: 'requirements.pdf', uri: 'file:///requirements.pdf', mimeType: 'application/pdf' };
  const submit = async (draft) => {
    const response = await preview.request('https://frontend-preview.invalid/mobile/v1/auth/projects/documents/submit',
      { method: 'POST', headers: { Authorization: `Bearer ${grant.sessionToken}` }, body: JSON.stringify({ details: draft, files: { 'requirement-file': file } }) });
    return response.json();
  };
  assert.equal((await submit({ ...details, id: 43 })).reason, 'project-not-found');
  const saved = await submit(details);
  assert.equal(saved.kind, 'project-document-saved');
  assert.deepEqual(await submit(details), saved);
  const target = { id: 44, scope: 'requirement', recordId: saved.recordId };
  const record = await client.projectRecordDetail(grant, target);
  assert.equal(record.item.status, 'RD Pending For Approval');
  assert.equal(record.fields.purchaseOrder, 'PO-910');
  assert.equal(record.fields.requirementNote, 'Verify the pilot');
  assert.deepEqual((await client.projectAttachments(grant, target)).map(({ name }) => name), ['requirements.pdf']);
  await client.reviewProjectRecord(grant, target, { decision: 'approve', revision: record.review.revision });
  await assert.rejects(() => client.reviewProjectRecord(grant, target, { decision: 'approve', revision: record.review.revision }), { code: 'project-review-conflict' });
});

test('the scheduled meeting register is scoped and searchable', async () => {
  const { preview, client, grant } = await setup();
  const id = preview.schedule({ id: 44, recordId: 71, mode: 'Virtual Mode', provider: 'teams', connection: 'https://example.test/kickoff',
    time: '2026-11-24T10:00', requestKey: 'register-03', heads: [11], sales: [12], managers: [13] },
    { name: 'agenda.pdf', uri: 'file:///agenda.pdf', mimeType: 'application/pdf' }, null);
  assert.equal((await client.kickoffMeetings(grant, 'missing')).items.length, 0);
  const page = await client.kickoffMeetings(grant, 'Riverside');
  assert.deepEqual(page.items.map((row) => [row.id, row.projectId, row.purchaseOrder]), [[id, 44, 'PO-910']]);
});

test('a rejected understanding document is revised with its original file and decision history', async () => {
  const { client, preview, grant } = await setup();
  const send = async (details, files) => {
    const response = await preview.request('https://frontend-preview.invalid/mobile/v1/auth/projects/documents/submit',
      { method: 'POST', headers: { Authorization: `Bearer ${grant.sessionToken}` }, body: JSON.stringify({ details, files }) });
    return response.json();
  };
  const requirementFile = { name: 'requirements.pdf', uri: 'file:///requirements.pdf', mimeType: 'application/pdf' };
  const rd = await send({ id: 44, scope: 'requirement', orderId: 910, fields: { requirementNote: 'Pilot scope' },
    leadId: null, developerIds: [], requestKey: 'chain-03-rd' }, { 'requirement-file': requirementFile });
  const rdTarget = { id: 44, scope: 'requirement', recordId: rd.recordId };
  const pending = await client.projectRecordDetail(grant, rdTarget);
  await client.reviewProjectRecord(grant, rdTarget, { decision: 'approve', revision: pending.review.revision });
  const options = await client.documentOptions(grant, 44, 'understanding', {});
  assert.deepEqual(options.links.map(({ id, orderId }) => [id, orderId]), [[rd.recordId, 910], [61, 910]]);
  const entry = { id: 44, scope: 'understanding', orderId: 910, requirementId: rd.recordId,
    fields: { projectDescription: 'Validate the launch', start: '2026-11-25', end: '2026-11-28' },
    leadId: 13, developerIds: [14], requestKey: 'ud-03-create' };
  const saved = await send(entry, { 'understanding-file': { name: 'understanding.pdf', uri: 'file:///understanding.pdf', mimeType: 'application/pdf' } });
  const target = { id: 44, recordId: saved.recordId, scope: 'understanding' };
  const received = await client.projectRecordDetail(grant, target);
  assert.equal(received.fields.requirementReference, 'RD-' + rd.recordId);
  assert.equal(received.fields.developers, 'Dev Singh');
  const rejection = await client.reviewProjectRecord(grant, target, { decision: 'reject', reason: 'Clarify scope.', revision: received.review.revision });
  assert.equal(rejection.reviewHistory[0].status, 'UD Rejected By MD');
  const revision = (await client.documentOptions(grant, 44, 'understanding', { recordId: target.recordId })).edit.revision;
  assert.notEqual(revision, received.review.revision);
  const update = { ...entry, recordId: target.recordId, revision, fields: { ...entry.fields, projectScope: 'Pilot users' }, requestKey: 'ud-03-resubmit' };
  assert.equal((await send(update, {})).recordId, target.recordId);
  const revised = await client.projectRecordDetail(grant, target);
  assert.equal(revised.fields.projectScope, 'Pilot users');
  assert.equal(revised.reviewHistory[0].reason, 'Clarify scope.');
  assert.deepEqual((await client.projectAttachments(grant, target)).map(({ name }) => name), ['understanding.pdf', 'requirements.pdf']);
  await assert.rejects(() => client.reviewProjectRecord(grant, target, { decision: 'approve', revision: received.review.revision }), { code: 'project-review-conflict' });
  const approved = await client.reviewProjectRecord(grant, target, { decision: 'approve', revision: revised.review.revision });
  assert.equal(approved.item.status, 'UD Approved By MD');
  assert.equal(approved.reviewHistory.length, 2);
  const meeting = preview.schedule({ id: 44, recordId: target.recordId, mode: 'Virtual Mode', provider: 'teams',
    connection: 'https://example.test/kickoff', time: '2026-11-27T11:00', requestKey: 'ud-03-kickoff',
    heads: [11], sales: [12], managers: [13] }, { name: 'agenda.pdf', uri: 'file:///agenda.pdf', mimeType: 'application/pdf' }, null);
  const rows = (await client.kickoffMeetings(grant, 'Riverside')).items;
  assert.ok(rows.some((row) => row.id === meeting && row.understanding === 'UD-' + target.recordId));
});

test('kickoff preview refuses other-project documents, pending documents and changed retries', async () => {
  const { client, preview, grant } = await setup();
  await assert.rejects(() => client.kickoffOptions(grant, { id: 43, recordId: 71 }), { code: 'not-found' });
  await assert.rejects(() => client.kickoffOptions(grant, { id: 44, recordId: 72 }), { code: 'not-found' });
  const draft = { id: 44, recordId: 71, mode: 'Virtual Mode', provider: 'teams', connection: 'https://example.test/kickoff',
    time: '2026-11-24T11:00', requestKey: 'retry-03', heads: [11], sales: [12], managers: [13] };
  const agenda = { name: 'agenda.pdf', uri: 'file:///agenda.pdf', mimeType: 'application/pdf' };
  assert.throws(() => preview.schedule({ ...draft, id: 43 }, agenda, null), { code: 'not-found' });
  preview.schedule(draft, agenda, null);
  assert.throws(() => preview.schedule({ ...draft, time: '2026-11-24T12:00' }, agenda, null), { code: 'kickoff-conflict' });
});

test('older project records retain their category and exclusive cursor', async () => {
  const { client, preview, grant } = await setup();
  for (let index = 0; index < 21; index++) {
    const response = await preview.request('https://frontend-preview.invalid/mobile/v1/auth/projects/documents/submit', {
      method: 'POST', headers: { Authorization: `Bearer ${grant.sessionToken}` }, body: JSON.stringify({
        details: { id: 44, scope: 'requirement', orderId: 910, fields: { requirementNote: 'Older records fixture' },
          leadId: null, developerIds: [], requestKey: 'rd-page-' + index },
        files: { 'requirement-file': { name: 'requirements.pdf', uri: 'file:///requirements.pdf', mimeType: 'application/pdf' } },
      }),
    });
    assert.equal((await response.json()).kind, 'project-document-saved');
  }
  const first = (await client.projectRecords(grant, 44)).requirements;
  assert.equal(first.items.length, 20);
  assert.equal(first.hasMore, true);
  const older = await client.projectRecordPage(grant, 44, 'requirement', first.next);
  assert.deepEqual(older.items.map(({ id }) => id), [301, 61]);
  assert.equal(older.next, null);
  assert.deepEqual((await client.projectRecordPage(grant, 44, 'kickoff', first.next)).items, []);
});
