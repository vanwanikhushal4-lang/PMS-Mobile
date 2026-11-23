import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';
import { orderPreviewExport } from '../src/scm/order-preview-export.ts';
import { requiredMilestones } from '../src/scm/orders-contract.ts';

const file = (name) => ({ uri: 'file:///' + name, name, mimeType: 'application/pdf' });
const original = { 'original-po': file('purchase-order.pdf'), 'masked-po': file('masked.pdf') };
const proposal = { kind: 'manual', id: 703 };
const draft = (number, overrides = {}) => ({
  kind: 'standard', orderType: 'product', proposal, projectId: 44, salesId: 'sales-manager', collectionsId: 'collections',
  removeFiles: [], lines: [], fields: { number, date: '2026-11-20', suite: 'Service Operations', tool: 'VPN Access', currency: 'INR', amount: '14160' },
  ...overrides,
});
const assignments = [{ product: 'VPN Access', quantity: '10', implementorId: 'implementor', implementor: 'Dev Singh' }];
const ab = {
  fields: { projectName: 'Riverside rollout', paymentTerms: 'At kickoff', start: '2026-11-20', due: '2026-12-01' },
  parties: [{ role: 'end-customer', organization: 'Riverside Works', name: 'Nina Rao', phone: '', email: 'nina@example.test' }],
  assignments, schedule: [{ label: 'Kickoff', due: '2026-11-25', amount: '14160' }],
};
const c = { fields: { projectName: 'Riverside rollout' }, assignments, milestones: requiredMilestones.map((name) =>
  ({ name, description: 'Prepare access', responsibility: 'Customer', start: '2026-11-20', due: '2026-11-24' })) };

async function setup() {
  const preview = createFrontendPreview();
  const url = new URL('https://frontend-preview.invalid/mobile/v1/auth/');
  const client = createAuthClient({ url, fixture: true }, preview.request);
  const { grant } = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  let sequence = 0;
  const create = (payload, files = original) => client.orderWrite(grant, {
    operation: 'create', requestKey: 'create-' + ++sequence, payload,
  }, 'author', undefined, files);
  const change = (order, role, operation, payload = {}, files) => client.orderWrite(grant, {
    operation, requestKey: 'order-' + ++sequence, id: order.id, revision: order.revision, payload,
  }, role, undefined, files);
  const raw = async (path, body) => {
    const response = await preview.request(new URL(path, url).href, { method: 'POST',
      headers: { Authorization: 'Bearer ' + grant.sessionToken }, body: JSON.stringify(body) });
    assert.equal(response.status, 200);
    return response.json();
  };
  return { client, grant, preview, create, change, raw };
}

test('order intake selects the live approved quote and preserves attachments through the sales return', async () => {
  const { client, grant, preview, create, change } = await setup();
  const pending = { kind: 'standard', id: 702 };
  assert.deepEqual((await client.orderOptions(grant, 'VP-702', 'author')).proposals, []);
  await assert.rejects(create(draft('INT-1', { proposal: pending })), { code: 'order-conflict' });
  for (const role of ['sales-manager', 'md']) {
    const current = await client.salesDetail(grant, pending, role);
    await client.salesDecision(grant, { target: pending, revision: current.revision, action: 'approve', requestKey: 'quote-' + role }, role);
  }
  assert.deepEqual((await client.orderOptions(grant, 'VP-702', 'author')).proposals.map(({ id }) => id), [702]);
  await assert.rejects(create(draft('INT-1', { proposal: pending, projectId: 43 })), { code: 'order-conflict' });
  await assert.rejects(create(draft('INT-1', { proposal: pending })), { code: 'invalid-order' });
  const withVariance = { ...draft('INT-1', { proposal: pending }), fields: { ...draft('INT-1').fields, varianceReason: 'Approved partial order' } };
  await assert.rejects(create(withVariance, {}), { code: 'invalid-order' });
  const order = await create(withVariance);
  assert.equal(order.proposal.reference, 'VP-702');
  assert.ok(order.history.some(({ note }) => note.includes('Proposal variance: Approved partial order')));
  await assert.rejects(create(draft('int-1')), { code: 'order-duplicate' });
  await assert.rejects(change(order, 'collections', 'approve-order'), { code: 'forbidden' });
  const returned = await change(order, 'sales-manager', 'reject-sales', { note: 'Correct the description' });
  assert.equal(returned.status, 'Returned by sales');
  const repair = { operation: 'repair-sales', id: order.id, revision: returned.revision, requestKey: 'same-repair',
    payload: withVariance };
  const resent = await client.orderWrite(grant, repair, 'author');
  assert.deepEqual(resent.files, order.files);
  assert.deepEqual(await client.orderWrite(grant, repair, 'author'), resent);
  await assert.rejects(client.orderWrite(grant, { ...repair, payload: draft('INT-2') }, 'author'), { code: 'order-conflict' });
  assert.equal(preview.orderAttachment(order.id, resent.files.find(({ slot }) => slot === 'original-po').id, 'implementor'), undefined);
});

test('Forms A/B and versioned Form C feed exact PO publishing, documents and kickoff after collection review', async () => {
  const { client, grant, preview, create, change, raw } = await setup();
  let order = await create(draft('DOC-1'));
  order = await change(order, 'sales-manager', 'submit-ab', ab);
  assert.equal(order.status, 'Awaiting Form C');
  assert.equal(order.formAB.schedule[0].amount, '14160');
  const assigned = await client.orderDetail(grant, order.id, 'implementor');
  assert.equal(assigned.totals, null);
  assert.deepEqual(assigned.files.map(({ slot }) => slot), ['masked-po']);
  assert.deepEqual((await client.orderOptions(grant, '', 'implementor')).proposals, []);
  await assert.rejects(client.orderDetail(grant, order.id, 'support-manager'), { code: 'not-found' });
  await assert.rejects(change(order, 'collections', 'approve-order'), { code: 'forbidden' });
  await assert.rejects(change(order, 'implementor', 'submit-c', { ...c, milestones: [{ ...c.milestones[0], due: '2026-11-16' }] }), { code: 'invalid-order' });
  await assert.rejects(change(order, 'implementor', 'submit-c', { ...c, milestones: c.milestones.slice(0, 1) }), { code: 'invalid-order' });
  order = await change(order, 'implementor', 'submit-c', c);
  order = await change(order, 'implementor', 'edit-c', { ...c, fields: { projectName: 'Rollout Plan' } });
  assert.deepEqual(order.formsC.map(({ status }) => status), ['Submitted', 'Superseded']);
  const archived = await change(order, 'implementor', 'remove-c', { versionId: order.formsC[0].id, note: 'Resubmit corrected scope' });
  assert.equal(archived.status, 'Awaiting Form C');
  assert.equal(archived.formsC[0].status, 'Archived');
  const completed = await change(archived, 'implementor', 'submit-c', c);
  const returned = await change(completed, 'collections', 'reject-collections', { note: 'Clarify payment terms' });
  assert.equal(returned.status, 'Returned by collections');
  await assert.rejects(change(returned, 'author', 'repair-sales', draft('DOC-1')), { code: 'forbidden' });
  const resent = await change(returned, 'sales-manager', 'resubmit-collections', { ...ab, fields: { ...ab.fields, paymentTerms: '50% at kickoff' } });
  assert.equal(resent.status, 'Awaiting collection review');
  assert.equal(resent.formsC[0].id, completed.formsC[0].id);
  order = await change(resent, 'collections', 'approve-order', { note: 'Verified terms' });
  const published = await client.publishOrder(grant, order.id);
  assert.equal(published.item.projectId, 44);
  assert.equal(published.formC.versionId, order.formsC[0].id);
  assert.equal(published.formC.assignments[0].quantity, '10');
  assert.deepEqual((await client.publishOrderTasks(grant, order.id)).items.map(({ id }) => id), [206, 205, 204]);
  const path = { phase: 'Development', suite: order.suite, tool: order.tool, customer: order.customer };
  assert.ok((await client.publishOrders(grant, path)).items.some(({ id }) => id === order.id));
  assert.deepEqual((await client.publishOrders(grant, { ...path, tool: 'Asset Inventory' })).items, []);
  const requirements = await client.documentOptions(grant, 44, 'requirement', {});
  assert.ok(requirements.links.some(({ orderId }) => orderId === order.id));
  assert.ok(!(await client.documentOptions(grant, 43, 'requirement', {})).links.some(({ orderId }) => orderId === order.id));
  const rd = await raw('projects/documents/submit', { details: { id: 44, scope: 'requirement', orderId: order.id,
    fields: { requirementNote: 'Access rollout' }, requestKey: 'rd-order', developerIds: [] }, files: { 'requirement-file': file('requirements.pdf') } });
  const ud = await raw('projects/documents/submit', { details: { id: 44, scope: 'understanding', orderId: order.id,
    requirementId: rd.recordId, fields: { projectDescription: 'Ready to schedule', start: '2026-11-20', end: '2026-11-25' },
    requestKey: 'ud-order', developerIds: [] },
  files: { 'understanding-file': file('understanding.pdf') } });
  const currentUD = await client.projectRecordDetail(grant, { id: 44, scope: 'understanding', recordId: ud.recordId });
  await client.reviewProjectRecord(grant, { id: 44, scope: 'understanding', recordId: ud.recordId }, { revision: currentUD.review.revision, decision: 'approve', reason: '' });
  const kickoff = await client.kickoffOptions(grant, { id: 44, recordId: ud.recordId });
  assert.equal(kickoff.purchaseOrder, order.reference);
  const meeting = preview.schedule({ id: 44, recordId: ud.recordId, mode: 'Physical Mode', time: '2026-11-25T14:30',
    rooms: ['SecureIT - 901'], heads: [11], sales: [12], managers: [13], requestKey: 'kickoff-order' }, file('agenda.pdf'), null);
  const record = await client.projectRecordDetail(grant, { id: 44, recordId: meeting, scope: 'kickoff' });
  assert.equal(record.fields.purchaseOrder, order.reference);
});

test('manual and AMC order branches support accounting and scoped XLSX and ZIP exports', async () => {
  const { client, grant, preview, create, change } = await setup();
  const lines = [{ product: 'VPN Access', quantity: '10', rate: '1416.00' }];
  const manual = await create(draft('MAN-1', { kind: 'manual', lines }));
  assert.equal(manual.formAB, null);
  assert.deepEqual(manual.lines, lines);
  assert.equal((await client.orderDetail(grant, manual.id, 'author')).actions[0], 'manual-edit');
  const amc = await create(draft('AMC-1', { orderType: 'amc' }));
  let order = await change(amc, 'sales-manager', 'submit-ab', { ...ab, assignments: [] });
  assert.equal(order.formCStatus, 'AMC exemption');
  assert.deepEqual(order.formsC, []);
  order = await change(order, 'collections', 'approve-order');
  order = await change(order, 'collections', 'change-tenure', { fields: { tenureStart: '2026-11-20', tenureEnd: '2027-11-20' }, note: 'Confirm term' });
  await assert.rejects(change(order, 'collections', 'change-tenure', { fields: { tenureEnd: '2026-11-19' }, note: 'Impossible change' }),
    { code: 'invalid-order' });
  const invoice = { number: 'INV-114', date: '2026-11-20', due: '2026-12-02', amount: '300.10', note: '' };
  await assert.rejects(change(order, 'account', 'add-invoice', invoice), { code: 'invalid-order' });
  order = await change(order, 'account', 'add-invoice', invoice, { invoice: file('invoice.pdf') });
  assert.equal(order.totals.balance, '300.10');
  const payment = { invoiceId: order.invoices[0].id, date: '2026-11-21', amount: '100.05', method: 'Bank transfer', reference: 'BANK-1', note: '' };
  await assert.rejects(change(order, 'account', 'record-payment', { ...payment, amount: '300.11' }), { code: 'invalid-order' });
  order = await change(order, 'account', 'record-payment', payment);
  assert.equal(order.totals.received, '0.00');
  order = await change(order, 'collections', 'return-payment', { paymentId: order.payments[0].id, note: 'Verify bank reference' });
  order = await change(order, 'account', 'record-payment', { ...payment, reference: 'BANK-2' }, { 'payment-proof': file('bank-proof.pdf') });
  order = await change(order, 'collections', 'approve-payment', { paymentId: order.payments[0].id });
  assert.equal(order.files.find(({ id }) => id === order.payments[0].fileId).name, 'bank-proof.pdf');
  assert.equal(order.totals.received, '100.05');
  assert.equal(order.totals.balance, '200.05');
  const rows = preview.orderExportRows({ format: 'xlsx', queue: 'collections', query: 'AMC-1', from: '2026-11-20' }, 'account');
  assert.deepEqual(rows.map(({ id }) => id), [order.id]);
  assert.equal(preview.orderExportRows({ format: 'xlsx', queue: 'collections' }, 'implementor'), null);
  for (const format of ['xlsx', 'zip']) {
    const bytes = orderPreviewExport(rows, format);
    assert.deepEqual(Array.from(bytes.slice(0, 4)), [80, 75, 3, 4]);
    assert.ok(Buffer.from(bytes).includes(Buffer.from('AMC-1')));
    assert.ok(Buffer.from(bytes).includes(Buffer.from('200.05')));
  }
});
