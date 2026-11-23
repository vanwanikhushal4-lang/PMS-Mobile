import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createAuthClient } from '../src/scm/auth-api.ts';
import { createFrontendPreview } from '../src/scm/frontend-preview.ts';
import { previewWorkbook } from '../src/scm/order-preview-export.ts';
import { createReportsPreview } from '../src/scm/reports-preview.ts';

const query = (report, group = 'status', extra = {}) => ({
  report, group, from: '', to: '', timezone: 'Asia/Kolkata', filters: {}, ...extra,
});
async function setup() {
  const preview = createFrontendPreview();
  const client = createAuthClient({ url: new URL('https://frontend-preview.invalid/mobile/v1/auth/'), fixture: true }, preview.request);
  const { grant } = await client.signIn({ companyCode: 'PREVIEW', username: 'preview', password: 'preview' });
  return { preview, client, grant };
}
test('reports apply role scope before options, counts, rows and export creation', async () => {
  const { client, grant } = await setup();
  const catalog = await client.reportCatalog(grant, 'hr');
  assert.ok(catalog.some(({ id }) => id === 'employment'));
  assert.ok(!catalog.some(({ id }) => id === 'incidents'));
  await assert.rejects(client.reportPage(grant, query('employment'), {}, 'executive'), { code: 'forbidden' });
  const all = await client.reportPage(grant, query('incidents'), {}, 'service-lead');
  const own = await client.reportPage(grant, query('incidents'), {}, 'engineer');
  assert.ok(all.total > own.total);
  assert.ok(own.rows.every(({ values }) => values.engineer === 'Dev Singh'));
  assert.ok(own.facets.engineer.every(({ value }) => value === 'Dev Singh'));
  await assert.rejects(client.reportPage(grant, query('incidents'), { snapshot: all.snapshot }, 'engineer'), { code: 'not-found' });
  await assert.rejects(client.startReportExport(grant, query('incidents'), all.snapshot, 'stolen-key', 'engineer'), { code: 'not-found' });
  assert.deepEqual(await client.reportCatalog(grant, 'other-company'), []);
});

test('group drilldowns reconcile with rows and stable exports, and report a changed snapshot', async () => {
  const { preview, client, grant } = await setup();
  const input = query('incidents');
  const before = await client.reportPage(grant, input, {}, 'service-lead');
  assert.equal(before.groups.reduce((count, bucket) => count + bucket.count, 0), before.total);
  const bucket = before.groups[0];
  const narrow = query('incidents', 'status', { filters: { status: bucket.value } });
  const drill = await client.reportPage(grant, narrow, {}, 'service-lead');
  assert.equal(drill.total, bucket.count);
  const job = await client.startReportExport(grant, narrow, drill.snapshot, 'report-export', 'service-lead');
  assert.equal(job.state, 'ready');
  assert.equal(job.rows, drill.total);
  assert.deepEqual(await client.startReportExport(grant, narrow, drill.snapshot, 'report-export', 'service-lead'), job);
  await assert.rejects(client.reportExportStatus(grant, job.id, 'engineer'), { code: 'not-found' });
  const rows = preview.reportExport(job.id, 'service-lead');
  assert.equal(rows.length - 1, drill.total);
  assert.ok(rows[0].includes('Reference'));
  const created = await client.deskCreate(grant, { kind: 'incident', subject: 'Report contract fixture', description: 'For report totals.',
    categoryId: 'network', priorityId: 'standard', severityId: 'single', requestKey: 'report-incident' });
  assert.ok(created.id);
  await assert.rejects(client.reportPage(grant, input, { snapshot: before.snapshot }, 'service-lead'), { code: 'report-stale' });
  assert.equal((await client.reportPage(grant, input, {}, 'service-lead')).total, before.total + 1);
});

test('report date windows use the requested time zone and guard malformed filters', async () => {
  const { client, grant } = await setup();
  const input = query('incidents', 'status', { from: '2026-11-20', to: '2026-11-20', timezone: 'Pacific/Honolulu' });
  const data = await client.reportPage(grant, input, {}, 'service-lead');
  assert.equal(data.total, 0);
  const utc = await client.reportPage(grant, { ...input, timezone: 'UTC' }, {}, 'service-lead');
  assert.ok(utc.total > 0);
  await assert.rejects(client.reportPage(grant, { ...input, from: '2026-02-30' }, {}, 'service-lead'), { code: 'invalid-report' });
  await assert.rejects(client.reportPage(grant, { ...input, filters: { department: 'Finance' } }, {}, 'service-lead'), { code: 'invalid-report' });
  const sla = await client.reportPage(grant, query('sla-response', 'result'), {}, 'service-lead');
  assert.equal(sla.groups.reduce((count, item) => count + item.count, 0), sla.total);
  assert.ok(sla.metrics.some(({ id }) => id === 'eligible'));
});

test('closing without assignment removes an incident from the overdue count and vendor scope stays distinct', async () => {
  const { client, grant } = await setup();
  const created = await client.deskCreate(grant, { kind: 'incident', subject: 'Duplicate parking request',
    description: 'Report fixture for closing unassigned work.', categoryId: 'network', priorityId: 'standard',
    severityId: 'single', requestKey: 'close-fixture' });
  const item = await client.deskTicket(grant, { kind: 'incident', id: created.id }, 'coordinator');
  await client.deskWrite(grant, { kind: 'incident', id: item.id, revision: item.revision, action: 'close-unassigned',
    note: 'Duplicate request.', requestKey: 'close-incident' }, 'coordinator');
  const report = await client.reportPage(grant, query('sla-resolution', 'result'), {}, 'service-lead');
  assert.equal(report.rows.find(({ id }) => id === item.id).values.result, 'Ended without recorded checkpoint');
  const vendor = await client.reportPage(grant, query('sla-vendors', 'vendor'), {}, 'service-lead');
  assert.ok(vendor.total > 0 && vendor.total < report.total);
  assert.ok(vendor.rows.every(({ values }) => values.vendor !== 'Not recorded'));
});

test('a queued XLSX contains all filtered records in cursor order and excludes other scopes', (context) => {
  context.mock.timers.enable({ apis: ['Date'], now: 1_795_255_200_000 });
  const facts = Array.from({ length: 67 }, (_, index) => ({
    id: index + 1, reference: 'PROJECT-' + (index + 1), title: 'Scoped & visible ' + (index + 1), at: null,
    values: { status: 'Active' }, projectId: 44,
  }));
  facts.push({ id: 68, reference: 'PROJECT-68', title: 'Outside role scope', at: null, values: { status: 'Active' }, projectId: 42 });
  facts.push({ id: 69, reference: 'PROJECT-69', title: 'Outside status filter', at: null, values: { status: 'Archived' }, projectId: 44 });
  const reports = createReportsPreview(() => facts);
  const input = query('projects', 'status', { filters: { status: 'Active' } });
  const read = (route, params) => reports.handle(route, { ...params, previewRole: 'project-lead' }, (body) => body);
  const first = read('reports/query', { query: input });
  const second = read('reports/query', { query: input, snapshot: first.snapshot, before: first.next });
  const third = read('reports/query', { query: input, snapshot: first.snapshot, before: second.next });
  assert.equal(first.total, 67);
  assert.equal(third.next, null);
  assert.deepEqual(second.groups, first.groups);
  assert.deepEqual([...first.rows, ...second.rows, ...third.rows].map(({ id }) => id),
    facts.slice(0, 67).reverse().map(({ id }) => id));
  const job = read('reports/exports/start', { query: input, snapshot: first.snapshot, requestKey: 'queued-export' });
  assert.equal(job.state, 'queued');
  assert.equal(reports.exportRows(job.id, 'project-lead'), undefined);
  context.mock.timers.setTime(Date.now() + 801);
  assert.equal(read('reports/exports/status', { id: job.id }).state, 'ready');
  const workbookRows = reports.exportRows(job.id, 'project-lead');
  assert.deepEqual(workbookRows.slice(1).map(([reference]) => reference), [...first.rows, ...second.rows, ...third.rows].map(({ reference }) => reference));
  const workbook = new TextDecoder().decode(previewWorkbook(workbookRows, 'Report'));
  assert.ok(workbook.startsWith('PK'));
  assert.match(workbook, /xl\/worksheets\/sheet1\.xml/);
  assert.match(workbook, /Scoped &amp; visible 67/);
  assert.match(workbook, /<t>Scoped &amp; visible 1<\/t>/);
  assert.doesNotMatch(workbook, /Outside role scope|Outside status filter|<f>/);
});
