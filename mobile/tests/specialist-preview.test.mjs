import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';

async function setup() {
  const preview = createFrontendPreview();
  const url = new URL('https://frontend-preview.invalid/mobile/v1/auth/');
  const client = createAuthClient({ url, fixture: true }, preview.request);
  const { grant } = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  const call = async (path, body, role = 'manager') => {
    const response = await preview.request(new URL('specialist/' + path, url).href, {
      method: 'POST', headers: { Authorization: 'Bearer ' + grant.sessionToken }, body: JSON.stringify({ ...body, previewRole: role }),
    });
    return { status: response.status, body: await response.json() };
  };
  return { call, client, grant, preview };
}

test('specialist customization requires the current owner, supports a failed test and retains audit history on retest', async () => {
  const { call } = await setup();
  const page = await call('list', { kind: 'customization', queue: 'all' });
  assert.equal(page.status, 200);
  const id = page.body.items[0].id;
  const detail = (role) => call('detail', { kind: 'customization', id }, role).then(({ body }) => body);
  const apply = async (role, action, details = {}, snapshot) => {
    const item = snapshot ?? await detail(role);
    return call('apply', { kind: 'customization', id, revision: item.revision, action, requestKey: role + '-' + action + '-' + item.revision, ...details }, role);
  };
  const initial = await detail('manager');
  assert.equal((await apply('developer', 'assign', { candidateId: 13 }, initial)).status, 404);
  assert.equal((await apply('manager', 'assign', { candidateId: 13 }, initial)).body.status, 'Assigned');
  assert.equal((await apply('manager', 'assign', { candidateId: 13 }, initial)).body.status, 'Assigned');
  assert.equal((await apply('manager', 'assign', { candidateId: 15 }, initial)).status, 409);
  assert.equal((await apply('developer', 'submit-testing', { candidateId: 14, note: 'Build ready' })).body.status, 'Developed');
  assert.equal((await apply('tester', 'return-test', { note: 'Missing case' })).body.status, 'Returned for development');
  await apply('developer', 'submit-testing', { candidateId: 14, note: 'Case added' });
  assert.equal((await apply('tester', 'pass-test')).body.status, 'Tested');
  await apply('manager', 'mark-ready');
  await apply('manager', 'deliver', { note: 'Sent to customer' });
  const closed = await apply('manager', 'close');
  assert.equal(closed.body.status, 'Close');
  assert.ok(closed.body.history.some(({ action, note }) => action === 'return-test' && note === 'Missing case'));
  assert.equal((await call('detail', { kind: 'rfp', id }, 'manager')).status, 404);
});

test('RFP date review, compliance removal and client follow-up keep separate histories', async () => {
  const { call } = await setup();
  const page = async (kind) => (await call('list', { kind, queue: 'all' })).body.items[0];
  const apply = async (kind, id, role, action, details = {}) => {
    const { body } = await call('detail', { kind, id }, role);
    return call('apply', { kind, id, action, revision: body.revision, requestKey: action + '-' + body.revision, ...details }, role);
  };
  const rfp = await page('rfp');
  await apply('rfp', rfp.id, 'manager', 'assign-lead', { candidateId: 12 });
  await apply('rfp', rfp.id, 'team-lead', 'assign', { candidateId: 16 });
  assert.equal((await call('detail', { kind: 'rfp', id: rfp.id }, 'developer')).status, 404);
  const revised = await apply('rfp', rfp.id, 'alternate-developer', 'request-date', { due: '2026-12-02', note: 'Awaiting matrix' });
  assert.equal(revised.body.due, '2026-11-27');
  assert.equal((await apply('rfp', rfp.id, 'alternate-developer', 'approve-date')).status, 403);
  assert.equal((await apply('rfp', rfp.id, 'manager', 'approve-date')).body.due, '2026-12-02');
  assert.equal((await apply('rfp', rfp.id, 'alternate-developer', 'submit-testing', { candidateId: 14 })).body.status, 'Developed');
  assert.equal((await apply('rfp', rfp.id, 'tester', 'return-test', { note: 'Correct the matrix' })).body.owner, 'Ishan Mehta');
  await apply('rfp', rfp.id, 'alternate-developer', 'submit-testing', { candidateId: 14 });
  await apply('rfp', rfp.id, 'tester', 'pass-test');
  await apply('rfp', rfp.id, 'team-lead', 'mark-ready');
  await apply('rfp', rfp.id, 'team-lead', 'deliver', { note: 'Approved matrix sent' });
  assert.equal((await apply('rfp', rfp.id, 'team-lead', 'close')).body.status, 'Close');
  const compliance = await page('compliance');
  assert.equal((await apply('compliance', compliance.id, 'manager', 'submit-compliance')).status, 400);
  assert.equal((await apply('compliance', compliance.id, 'manager', 'remove-compliance', { note: 'Duplicate item' })).body.status, 'Removed');
  const feedback = await page('client-feedback');
  await apply('client-feedback', feedback.id, 'manager', 'assign', { candidateId: 13 });
  await apply('client-feedback', feedback.id, 'developer', 'follow-up', { note: 'Client requested another check', due: '2026-12-01' });
  const sent = await apply('client-feedback', feedback.id, 'developer', 'submit-review', { note: 'Client response recorded' });
  assert.equal(sent.body.status, 'Ready for review');
  assert.equal((await apply('client-feedback', feedback.id, 'manager', 'return-review', { note: 'Attach outcome' })).body.status, 'In follow-up');
});

test('specialist client intake, role queues and compliance file history stay scoped to linked records', async () => {
  const { client, grant, preview } = await setup();
  const kind = 'operational';
  const { contexts } = await client.specialistOptions(grant, kind, { query: '206' });
  assert.equal(contexts.length, 1);
  const draft = {
    kind, title: 'Investigate intermittent access', description: 'Reproduce under the pilot account.', contextId: contexts[0].id,
    fields: { function: 'VPN', priority: 'High' }, requestKey: 'op-intake-sample',
  };
  const record = await client.createSpecialist(grant, draft);
  assert.equal(record.context.taskId, 206);
  assert.equal(record.history[0].action, 'create');
  assert.equal((await client.createSpecialist(grant, draft)).id, record.id);
  await assert.rejects(client.createSpecialist(grant, { ...draft, title: 'Different title' }), { code: 'specialist-conflict' });
  const assign = { kind, id: record.id, revision: record.revision, action: 'assign', candidateId: 13, requestKey: 'op-assign-sample' };
  await client.applySpecialist(grant, assign);
  await assert.rejects(client.applySpecialist(grant, { ...assign, requestKey: 'op-new-key' }), { code: 'specialist-conflict' });
  const developer = await client.specialistList(grant, kind, 'mine', { query: 'Intermittent', previewRole: 'developer' });
  assert.equal(developer.counts.mine, 1);
  assert.equal(developer.items[0].id, record.id);
  const operational = await client.specialistDetail(grant, kind, record.id, 'developer');
  const progressed = await client.applySpecialist(grant, {
    kind, id: record.id, revision: operational.revision, action: 'progress', note: 'Recorded VPN state', requestKey: 'op-progress',
  }, 'developer');
  assert.equal(progressed.status, 'Assigned');
  assert.equal(progressed.history[0].note, 'Recorded VPN state');

  const feedback = await client.createSpecialist(grant, {
    kind: 'internal-feedback', title: 'Pilot review', description: 'The team met the launch date.', contextId: contexts[0].id,
    fields: { rating: '5', suggestions: 'Record the next checkpoint.' }, subjectId: 13, requestKey: 'internal-create',
  });
  assert.equal(feedback.fields.subject, 'Dev Singh');
  assert.equal(feedback.fields.rating, '5');

  const compliance = await client.specialistDetail(grant, 'compliance', 623, 'manager');
  const upload = { kind: 'compliance', id: 623, revision: compliance.revision, action: 'upload-sheet', requestKey: 'compliance-upload' };
  const file = { name: 'controls.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', uri: 'file:///controls.xlsx' };
  await assert.rejects(client.applySpecialist(grant, upload, 'manager', undefined, { ...file, name: 'controls.pdf' }), { code: 'invalid-specialist' });
  const withFile = await client.applySpecialist(grant, upload, 'manager', undefined, file);
  assert.equal(withFile.files[0].name, file.name);
  assert.deepEqual(preview.specialistAttachment('compliance', 623, withFile.files[0].id, 'reviewer'), file);
  assert.equal(preview.specialistAttachment('compliance', 623, withFile.files[0].id, 'tester'), undefined);
  assert.equal(preview.specialistAttachment('rfp', 623, withFile.files[0].id, 'manager'), undefined);
  const submitted = await client.applySpecialist(grant, {
    kind: 'compliance', id: 623, revision: withFile.revision, action: 'submit-compliance', requestKey: 'compliance-submit',
  }, 'reviewer');
  assert.equal(submitted.status, 'Submitted');
  const returned = await client.applySpecialist(grant, {
    kind: 'compliance', id: 623, revision: submitted.revision, action: 'return-compliance', requestKey: 'compliance-return', note: 'Missing scope',
  }, 'reviewer');
  assert.equal(returned.status, 'Draft');
  assert.equal(returned.files[0].id, withFile.files[0].id);
});
