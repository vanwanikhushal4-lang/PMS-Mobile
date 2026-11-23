import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';

async function setup() {
  const preview = createFrontendPreview();
  const client = createAuthClient({ url: new URL('https://frontend-preview.invalid/mobile/v1/auth/'), fixture: true }, preview.request);
  const { grant } = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  let sequence = 0;
  const read = (resource, id, role = 'admin') => client.adminDetail(grant, resource, id, role);
  const list = (resource, role = 'admin') => client.adminList(grant, resource, { previewRole: role });
  const write = (resource, operation, fields = {}, role = 'admin') => client.adminWrite(grant, {
    resource, operation, requestKey: 'admin-' + ++sequence, ...fields,
  }, role);
  return { client, grant, preview, read, list, write };
}

test('admin masters protect references and propagate enabled project, roster and incident options', async () => {
  const { client, grant, list, read, write } = await setup();
  await assert.rejects(list('users', 'viewer'), { code: 'forbidden' });
  const category = await read('incident-categories', 120);
  await assert.rejects(write('incident-categories', 'delete', { id: category.id, revision: category.revision }, 'catalog'),
    { code: 'admin-in-use' });
  await assert.rejects(write('incident-categories', 'update', { id: category.id, revision: category.revision, fields: { name: 'Core network' } }, 'auditor'),
    { code: 'forbidden' });
  const saved = await write('incident-categories', 'update', { id: category.id, revision: category.revision, fields: { name: 'Core network' } }, 'catalog');
  assert.equal((await client.deskOptions(grant, {})).categories.find(({ id }) => id === 'network').label, 'Core network');
  await assert.rejects(write('incident-categories', 'update', { id: category.id, revision: category.revision, fields: { name: 'Old revision' } }, 'catalog'),
    { code: 'admin-conflict' });
  const used = await write('incident-categories', 'create', { code: 'platform', fields: { name: 'Platform engineering' } }, 'catalog');
  await client.deskCreate(grant, { kind: 'incident', subject: 'Platform request', description: 'Connectivity failed.',
    categoryId: 'platform', priorityId: 'standard', severityId: 'single', requestKey: 'platform-incident' });
  await assert.rejects(write('incident-categories', 'delete', { id: used.id, revision: used.revision }, 'catalog'), { code: 'admin-in-use' });
  const created = await write('functions', 'create', { code: 'consulting', fields: { name: 'Consulting' } }, 'catalog');
  assert.ok((await client.projectCreateOptions(grant, {})).functions.includes('Consulting'));
  await write('functions', 'disable', { id: created.id, revision: created.revision }, 'catalog');
  assert.ok(!(await client.projectCreateOptions(grant, {})).functions.includes('Consulting'));
  const person = await read('users', 100);
  await write('users', 'disable', { id: person.id, revision: person.revision });
  assert.ok(!(await client.kickoffOptions(grant, { id: 44, recordId: 71 })).roster.heads.choices.some(({ name }) => name === 'Aditi Shah'));
  assert.equal(saved.references > 0, true);
});

test('service catalog configuration is visible to requester and the SLA calculator skips nonworking hours', async () => {
  const { client, grant, read, write } = await setup();
  const catalog = await read('service-catalog', 125);
  await write('service-catalog', 'disable', { id: catalog.id, revision: catalog.revision }, 'catalog');
  assert.ok(!(await client.serviceCatalog(grant, {})).some(({ id }) => id === 'remote-access'));
  for (const code of ['Password-reset', 'outage']) {
    await assert.rejects(write('service-catalog', 'create', { code, fields: { name: 'Password reset', form: 'catalog' } }, 'catalog'),
      { code: 'invalid-admin' });
  }
  const calculated = await client.adminSimulate(grant, { resource: 'sla-policies', id: 130, start: '2026-11-20T16:30:00Z',
    holdUntil: '2026-11-20T16:45:00Z' }, 'policy');
  assert.equal(calculated.responseAt, '2026-11-23T09:45:00.000Z');
  assert.deepEqual(calculated.actions, []);
  await assert.rejects(client.adminSimulate(grant, { resource: 'sla-policies', id: 130, start: '2026-11-20T16:30:00Z' }, 'viewer'),
    { code: 'forbidden' });
});

test('integration diagnostics are staged and admin history excludes credentials', async () => {
  const { client, grant, read, write } = await setup();
  const item = await read('integrations', 140, 'policy');
  assert.equal(item.fields.secret, undefined);
  assert.match(item.fields.credentialAlias, /^stage-/);
  await assert.rejects(write('integrations', 'update', { id: item.id, revision: item.revision,
    fields: { ...item.fields, secret: 'preview-only' } }, 'policy'), { code: 'invalid-admin' });
  const status = await client.adminIntegrationTest(grant, item.id, item.revision, 'test-preview', 'policy');
  assert.equal(status.outcome, 'failed');
  assert.deepEqual(await client.adminIntegrationTest(grant, item.id, item.revision, 'test-preview', 'policy'), status);
  await assert.rejects(client.adminIntegrationTest(grant, item.id, item.revision, 'test-viewer', 'auditor'), { code: 'forbidden' });
});

test('bulk validation is read-only, commits eligible rows once, and supplies a scoped failures report', async () => {
  const { client, grant, preview, list } = await setup();
  const text = 'code,name\r\nplatform,Platform engineering\r\nplatform,Duplicate\r\nmissing,';
  const draft = await client.adminValidateImport(grant, 'incident-categories', 'categories.csv', 'validate-1', 'catalog', undefined, text);
  assert.deepEqual(draft.counts, { ready: 1, failed: 2, applied: 0 });
  assert.ok(!(await list('incident-categories', 'catalog')).items.some(({ code }) => code === 'platform'));
  const applied = await client.adminCommitImport(grant, draft.id, draft.revision, 'commit-1', 'catalog');
  assert.equal(applied.counts.applied, 1);
  assert.equal(applied.counts.failed, 2);
  assert.deepEqual(await client.adminCommitImport(grant, draft.id, draft.revision, 'commit-1', 'catalog'), applied);
  assert.deepEqual(await client.adminValidateImport(grant, 'incident-categories', 'categories.csv', 'validate-1', 'catalog', undefined, text), draft);
  assert.ok((await list('incident-categories', 'catalog')).items.some(({ code }) => code === 'platform'));
  assert.match(preview.adminDownload('failures', 'incident-categories', applied.id, 'catalog'), /Duplicate/);
  assert.equal(preview.adminDownload('failures', 'incident-categories', applied.id, 'viewer'), undefined);
});

test('the task import validates concrete assignees and applies an eligible row to the project', async () => {
  const { client, grant } = await setup();
  const text = 'code,name,project,assignee,start,due\r\nready-task,Verify imported asset,riverside-access,noor,2026-11-21,2026-11-28\r\nother-task,Denied assignment,riverside-access,aditi,2026-11-21,2026-11-28';
  const draft = await client.adminValidateImport(grant, 'tasks', 'tasks.csv', 'validate-task', 'catalog', undefined, text);
  assert.deepEqual(draft.counts, { ready: 1, failed: 1, applied: 0 });
  const saved = await client.adminCommitImport(grant, draft.id, draft.revision, 'commit-task', 'catalog');
  assert.equal(saved.counts.applied, 1);
  assert.ok((await client.projectTasks(grant, 44, {})).items.some(({ module }) => module === 'Verify imported asset'));
});

test('a large user import keeps team reference options searchable and bounded', async () => {
  const { client, grant } = await setup();
  const csv = ['code,name,username,role', ...Array.from({ length: 101 }, (_, index) =>
    'staff-' + index + ',Operations Staff ' + index + ',staff' + index + ',manager')].join('\n');
  const draft = await client.adminValidateImport(grant, 'users', 'people.csv', 'people-preview', 'admin', undefined, csv);
  assert.equal((await client.adminCommitImport(grant, draft.id, draft.revision, 'people-apply', 'admin')).counts.applied, 101);
  const choices = await client.adminFields(grant, 'delivery-teams', 170, 'admin', undefined, 'Operations Staff 0');
  const manager = choices.find(({ key }) => key === 'manager');
  assert.deepEqual(manager.options.map(({ id }) => id).sort(), ['aditi', 'staff-0']);
});

test('incident and request creation use current routing policy and honor the captured hold setting', async () => {
  const { client, grant, read, write } = await setup();
  const flow = await read('service-flows', 175, 'catalog');
  await write('service-flows', 'update', { id: flow.id, revision: flow.revision,
    fields: { ...flow.fields, approval: 'no', team: 'nt-admin' } }, 'catalog');
  const request = await client.serviceSave(grant, { kind: 'catalog', catalogId: 'remote-access', title: 'Remote support access',
    description: 'For the policy fixture.', values: { service: 'vpn', assetId: 'lt-081', duration: 'ongoing' }, requestKey: 'policy-service' });
  assert.equal(request.state, 'queued');
  assert.equal(request.stage, 'NT admin');
  const rule = await read('auto-assignment', 134, 'policy');
  await assert.rejects(write('auto-assignment', 'update', { id: rule.id, revision: rule.revision,
    fields: { ...rule.fields, owner: 'noor' } }, 'policy'), { code: 'invalid-admin' });
  const newRule = await write('auto-assignment', 'update', { id: rule.id, revision: rule.revision, fields: { ...rule.fields, owner: 'mira' } }, 'policy');
  await write('auto-assignment', 'enable', { id: rule.id, revision: newRule.revision }, 'policy');
  const sla = await read('sla-policies', 130, 'policy');
  await write('sla-policies', 'update', { id: sla.id, revision: sla.revision, fields: { ...sla.fields, pause: 'no' } }, 'policy');
  const ticket = await client.deskCreate(grant, { kind: 'incident', subject: 'Use current routing', description: 'Fixtures exercise the changed rule.',
    categoryId: 'network', priorityId: 'standard', severityId: 'single', requestKey: 'policy-incident' });
  assert.equal(ticket.assignedTo, 'Mira Das');
  let progress = await client.deskWrite(grant, { kind: 'incident', id: ticket.id, revision: ticket.revision,
    action: 'accept', requestKey: 'policy-accept' }, 'vip-engineer');
  const target = progress.sla.times.resolveBy;
  progress = await client.deskWrite(grant, { kind: 'incident', id: ticket.id, revision: progress.revision,
    action: 'hold', note: 'Waiting for an approved change window.', requestKey: 'policy-hold' }, 'vip-engineer');
  assert.equal(progress.sla.state, 'Active');
  progress = await client.deskWrite(grant, { kind: 'incident', id: ticket.id, revision: progress.revision,
    action: 'resume', requestKey: 'policy-resume' }, 'vip-engineer');
  assert.equal(progress.sla.times.resolveBy, target);
});

test('registration import validates without publishing and routes applied rows to commercial review', async () => {
  const { client, grant } = await setup();
  const csv = 'code,name,email,city,country\r\nnew-co,Imported Company,ops@example.test,Mumbai,India';
  const draft = await client.adminValidateImport(grant, 'registrations', 'registrations.csv', 'registration-preview', 'catalog', undefined, csv);
  const sales = () => client.salesList(grant, 'registration', 'review', { previewRole: 'collections' });
  assert.equal(draft.counts.ready, 1);
  assert.ok(!(await sales()).items.some(({ title }) => title === 'Imported Company'));
  await client.adminCommitImport(grant, draft.id, draft.revision, 'registration-apply', 'catalog');
  const imported = (await sales()).items.find(({ title }) => title === 'Imported Company');
  assert.ok(imported);
  const target = { kind: 'registration', id: imported.id };
  const pending = await client.salesDetail(grant, target, 'collections');
  const returned = await client.salesDecision(grant, { target, revision: pending.revision, requestKey: 'import-return',
    action: 'reject', note: 'Add the street address.' }, 'collections');
  const repaired = await client.salesSubmit(grant, { ...returned.inputs, kind: target.kind, target, revision: returned.revision,
    operation: 'repair', requestKey: 'import-resend', fields: { ...returned.inputs.fields, address: '5 Support Lane' } }, 'author');
  assert.equal(repaired.id, imported.id);
  assert.equal(repaired.inputs.fields.category, 'customer');
  assert.equal(repaired.status, 'Awaiting finance review');
});
