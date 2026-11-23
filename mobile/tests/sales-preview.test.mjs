import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';

const author = 'author';
const empty = { fields: {}, choices: {}, lines: [], directors: [] };
const sampleFile = (name) => ({ name, uri: 'file:///' + name, mimeType: 'application/pdf' });
const key = ({ id, kind }) => ({ id, kind });

async function setup() {
  const preview = createFrontendPreview();
  const client = createAuthClient({ url: new URL('https://frontend-preview.invalid/mobile/v1/auth/'), fixture: true }, preview.request);
  const { grant } = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  let writes = 0;
  async function decide(target, role, action = 'approve', note) {
    const snapshot = await client.salesDetail(grant, target, role);
    return client.salesDecision(grant, { target: key(target), revision: snapshot.revision, requestKey: 'decision-' + ++writes, action, note }, role);
  }
  async function price(draft) {
    const totals = await client.salesPrice(grant, draft.kind, draft, author);
    return { ...draft, pricingToken: totals.pricingToken };
  }
  return { client, grant, preview, decide, price };
}

test('registration approval unlocks the customer, and returned records retain files and their reference', async () => {
  const { client, grant, preview, decide } = await setup();
  const quick = await client.salesSubmit(grant, { ...empty, kind: 'registration', operation: 'create', requestKey: 'quick-1',
    fields: { name: 'Quick Harbor', category: 'quick', address: 'Harbor Way', city: 'Mumbai', officeEmail: 'quick@example.test' } }, author);
  assert.equal(quick.status, 'Quick customer');
  const full = { ...empty, kind: 'registration', operation: 'create', requestKey: 'reg-1',
    choices: { reviewer1: 'collections' }, directors: [{ name: 'Priya', designation: 'Director', identification: 'D1', email: 'director@example.test' }],
    fields: { name: 'Northshore Partners', category: 'partner', address: 'Harbor Way', city: 'Mumbai',
      officeEmail: 'north@example.test', registrationNumber: 'N-20', msmed: 'yes' } };
  const upload = { incorporation: sampleFile('incorporation.pdf'), cheque: sampleFile('cheque.pdf') };
  const registration = await client.salesSubmit(grant, full, author, undefined, upload);
  assert.equal(registration.status, 'Awaiting finance review');
  assert.equal(registration.inputs.directors[0].name, 'Priya');
  assert.deepEqual((await client.salesSubmit(grant, full, author, undefined, upload)).files, registration.files);
  assert.equal((await client.salesOptions(grant, 'standard', 'Northshore', author)).groups.find(({ key }) => key === 'customer').options.length, 0);
  await assert.rejects(decide(registration, 'sales-manager'), { code: 'forbidden' });
  const rejected = await decide(registration, 'collections', 'reject', 'Update the cheque');
  const repair = { ...full, target: key(registration), operation: 'repair', revision: rejected.revision, requestKey: 'reg-2', removeFiles: ['cheque'] };
  const saved = await client.salesSubmit(grant, repair, author);
  assert.equal(saved.reference, registration.reference);
  assert.equal(saved.files.find(({ slot }) => slot === 'incorporation').active, true);
  const cheque = saved.files.find(({ slot }) => slot === 'cheque');
  assert.equal(cheque.active, false);
  assert.equal(preview.salesAttachment(key(saved), cheque.id, 'collections').name, 'cheque.pdf');
  assert.equal(preview.salesAttachment(key(saved), cheque.id, 'business-head'), undefined);
  await decide(registration, 'collections');
  const findCustomer = async (query) => (await client.salesOptions(grant, 'standard', query, author)).groups.find(({ key }) => key === 'customer').options;
  assert.deepEqual(await findCustomer('Northshore'), []);
  assert.equal((await findCustomer('Quick Harbor'))[0].id, String(quick.id));
  await assert.rejects(client.salesSubmit(grant, { ...full, requestKey: 'dup-1' }, author), { code: 'sales-duplicate' });
});

test('sample pricing covers all quote types with fixed-point arithmetic', async () => {
  const { client, grant } = await setup();
  for (const quoteType of ['annual-maintenance', 'fixed', 'resource', 'subscription', 'perpetual', 'combined']) {
    const fields = { title: 'Pilot', quoteType, term: '12 months', deployment: '0.05', taxRate: '18' };
    const lines = [{ description: 'Unit A', quantity: '1.025', rate: '10.20', section: 'primary' }];
    if (quoteType === 'combined') lines.push({ description: 'Unit B', quantity: '1', rate: '0.5', section: 'secondary' });
    const totals = await client.salesPrice(grant, 'standard', { ...empty, fields, lines }, author);
    assert.equal(totals.net, quoteType === 'combined' ? '11.01' : '10.51');
    assert.equal(totals.tax, quoteType === 'combined' ? '1.98' : '1.89');
    assert.equal(totals.total, quoteType === 'combined' ? '12.99' : '12.40');
  }
});

test('price confirmation is bound to the draft, and formal revisions retain the original quote', async () => {
  const { client, grant, preview, decide, price } = await setup();
  const initial = await client.salesDetail(grant, { kind: 'standard', id: 702 }, author);
  assert.equal(initial.money.total, '30680.00');
  const base = { ...initial.inputs, kind: 'standard', operation: 'create', requestKey: 'price-binding', removeFiles: [] };
  const priced = await price(base);
  await assert.rejects(client.salesSubmit(grant, { ...priced, fields: { ...priced.fields, taxRate: '20' } }, author), { code: 'sales-price-expired' });
  const sentToMd = await decide(initial, 'sales-manager');
  assert.equal(sentToMd.status, 'Awaiting MD review');
  const rejected = await decide(initial, 'md', 'reject', 'Clarify the term');
  const repair = await price({ ...base, fields: { ...base.fields, term: '12 monthly installments' }, operation: 'repair',
    target: key(initial), revision: rejected.revision, requestKey: 'quote-repair' });
  const fixed = await client.salesSubmit(grant, repair, author);
  assert.equal(fixed.status, 'Awaiting MD review');
  assert.equal(fixed.reference, initial.reference);
  assert.equal(fixed.files.find(({ id }) => id === initial.files[0].id).active, false);
  assert.ok(preview.salesAttachment(key(initial), initial.files[0].id, 'md').pages.length);
  const approved = await decide(initial, 'md');
  assert.equal(approved.eligibleForOrder, true);
  const revision = await price({ ...approved.inputs, kind: 'revision', operation: 'revise', revision: approved.revision,
    source: key(approved), requestKey: 'formal-revision', removeFiles: [] });
  const revised = await client.salesSubmit(grant, revision, author);
  assert.equal(revised.reference, 'VP-702.1');
  assert.deepEqual(key(revised.source), key(approved));
  assert.equal(revised.eligibleForOrder, false);
  assert.equal((await client.salesDetail(grant, key(approved), author)).versions[0].reference, revised.reference);
});

test('manual quotes and manual revisions require a PDF and follow both approvals', async () => {
  const { client, grant, decide, price } = await setup();
  const priced = await price({ ...empty, kind: 'manual', operation: 'create', requestKey: 'manual-1', removeFiles: [],
    fields: { title: 'Onsite visit', quoteType: 'resource', term: 'Two days', manualNet: '1234.55', manualTax: '20.25' },
    choices: { customer: '44', reviewer1: 'sales-manager', reviewer2: 'md' } });
  await assert.rejects(client.salesSubmit(grant, priced, author), { code: 'invalid-sales' });
  const manual = await client.salesSubmit(grant, priced, author, undefined, { proposal: sampleFile('manual.pdf') });
  assert.equal(manual.money.total, '1254.80');
  await decide(manual, 'sales-manager');
  const approved = await decide(manual, 'md');
  const revision = await price({ ...approved.inputs, kind: 'manual-revision', operation: 'revise', source: key(approved),
    revision: approved.revision, requestKey: 'manual-2', removeFiles: [] });
  const child = await client.salesSubmit(grant, revision, author, undefined, { proposal: sampleFile('manual-v2.pdf') });
  await decide(child, 'sales-manager');
  const returned = await decide(child, 'md', 'reject', 'Provide clearer scope');
  const repair = await price({ ...child.inputs, kind: child.kind, operation: 'repair', target: key(child),
    revision: returned.revision, requestKey: 'manual-3', removeFiles: [] });
  const repaired = await client.salesSubmit(grant, repair, author);
  assert.equal(repaired.files[0].id, child.files[0].id);
  const complete = await decide(child, 'md');
  assert.equal(complete.eligibleForOrder, true);
  assert.equal(complete.reference, approved.reference + '.1');
  assert.equal((await client.salesDetail(grant, key(approved), author)).files[0].name, 'manual.pdf');
});

test('licenses require an approved source and use role-scoped delivery with retry receipts', async () => {
  const { client, grant, decide } = await setup();
  const source = { kind: 'standard', id: 702 };
  const draft = { ...empty, kind: 'license', operation: 'create', source, requestKey: 'license-1', removeFiles: [],
    fields: { title: 'Pilot license', environmentKey: 'PILOT', licenseMode: 'upload', endCustomerEmail: 'pilot@example.test' },
    choices: { reviewer1: 'sales-manager', reviewer2: 'business-head' } };
  const file = { 'license-document': sampleFile('pilot.pdf') };
  await assert.rejects(client.salesSubmit(grant, draft, author, undefined, file), { code: 'sales-conflict' });
  await decide(source, 'sales-manager');
  await decide(source, 'md');
  assert.equal((await client.salesOptions(grant, 'license', 'VP-702', author)).sources[0].id, source.id);
  const license = await client.salesSubmit(grant, draft, author, undefined, file);
  await assert.rejects(decide(license, 'collections', 'deliver'), { code: 'forbidden' });
  assert.equal((await decide(license, 'sales-manager')).status, 'Awaiting business head review');
  assert.equal((await decide(license, 'business-head')).status, 'Approved for delivery');
  assert.equal((await decide(license, 'collections', 'deliver')).eligibleForOrder, true);

  const fixture = { kind: 'license', id: 704 };
  const failed = await decide(fixture, 'collections', 'deliver');
  assert.equal(failed.deliveries[0].state, 'failed');
  const retry = { target: fixture, revision: failed.revision, requestKey: 'retry-sample', action: 'retry-delivery' };
  const sent = await client.salesDecision(grant, retry, 'collections');
  assert.deepEqual((await client.salesDecision(grant, retry, 'collections')).deliveries, sent.deliveries);
  assert.deepEqual(sent.deliveries.map(({ state }) => state), ['sent', 'failed']);
  assert.equal(sent.status, 'License sent');
});
