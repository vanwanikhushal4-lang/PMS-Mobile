import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { resolveApiConfig } from '../src/config/env.ts';
import { decodeMobileIdentity, isAdminRole, pmsReportScope } from '../src/domain/auth/capabilities.ts';
import { decodePmsReport, isReportItemOverdue, pmsReportDateProblem } from '../src/domain/reports/pms-reports-contract.ts';
import { createApiClient } from '../src/services/api/client.ts';

test('Reports are available to Admin and managed reporting roles, with existing explicit permissions respected', () => {
  assert.equal(isAdminRole('Admin'), true);
  assert.equal(isAdminRole('ADMIN'), true);
  assert.equal(isAdminRole('Developer'), false);
  assert.equal(isAdminRole('MD'), false);

  const admin = decodeMobileIdentity({ username: 'admin1', companyCode: 'vspl', role: 'Admin', permissions: ['Home', 'PMS'] });
  assert.equal(admin.capabilities.includes('pms.reports.read'), true);

  const dev = decodeMobileIdentity({ username: 'dev1', companyCode: 'vspl', role: 'Developer', permissions: ['Home', 'PMS'] });
  assert.equal(dev.capabilities.includes('pms.reports.read'), false);
  assert.equal(pmsReportScope(admin), 'company');
  assert.equal(pmsReportScope({ ...dev, role: 'MD' }), 'company');
  for (const role of ['Managing Director', 'Head_Projects', 'Head Projects', 'Project Manager', 'project_manager', 'Team Lead', 'Team_Lead', 'Team_Leader', 'TeamLead']) {
    assert.equal(pmsReportScope({ ...dev, role }), 'managed', role);
  }
  for (const role of ['Developer', 'Tester', 'Support', 'Sales', 'Accounts', 'User']) {
    assert.equal(pmsReportScope({ ...dev, role }), null, role);
  }
  for (const designation of ['MD', 'Managing Director', 'Project Manager', 'Team Lead', 'Team Leader', 'Jr. Team Leader', 'Sr Team Leader', 'Sr. Team Lead']) {
    assert.equal(pmsReportScope({ ...dev, designation }), 'managed', designation);
  }
  for (const designation of ['Admin', 'Assistant to Project Manager', 'Support Manager']) {
    assert.equal(pmsReportScope({ ...dev, designation }), null, designation);
  }
  assert.equal(pmsReportScope({ ...dev, role: 'User', capabilities: ['pms.reports.read'] }), 'managed');
});

test('decodePmsReport parses today and date-range payloads and validates date ranges', () => {
  const today = decodePmsReport({
    status: 'success',
    data: {
      reportType: 'today',
      company: 'Velox Solutions Pvt. Ltd.',
      dateBy: 'assignDate',
      from: '2026-12-18',
      to: '2026-12-18',
      total: 41,
      summary: { total: 41, pending: 20, completed: 21, onHold: 0, overdue: 11 },
      items: [
        {
          id: 18164,
          taskId: 'UCO Bank-382',
          customer: 'UCO Bank',
          productSuit: 'ScanPlus',
          productTool: 'Application Whitelisting',
          functionName: 'Development',
          module: 'Policy Management',
          status: 'Pending',
          assignedTo: 'Test Developer',
        },
      ],
    },
  }, 'today');

  assert.equal(today?.reportType, 'today');
  assert.equal(today?.summary.pending, 20);
  assert.equal(today?.summary.completed, 21);
  assert.equal(today?.summary.overdue, 11);
  assert.equal(today?.items[0].reference, 'UCO Bank-382');
  assert.equal(today?.items[0].suite, 'ScanPlus');

  assert.equal(decodePmsReport({ status: 'error', data: null }, 'today'), null);
  assert.equal(decodePmsReport({ status: 'success', data: { reportType: 'today', items: [] } }, 'date-range'), null);

  assert.equal(pmsReportDateProblem('2026-12-01', '2026-12-17'), '');
  assert.equal(pmsReportDateProblem('2026-12-18', '2026-12-17'), 'End date must be on or after start date.');
  assert.equal(pmsReportDateProblem('2026-02-30', '2026-12-17'), 'Choose valid start and end dates.');

  const decoded = decodePmsReport({
    status: 'success',
    data: {
      reportType: 'today',
      items: [
        { id: 1, status: 'Pending', endDate: '17.12.2026' },
        { id: 2, status: 'Pending', endDate: '18-12-2026 11:00' },
        { id: 3, status: 'Pending', endDate: '2026-12-19', overdue: true },
        { id: 4, status: 'Completed', endDate: '17.12.2026', overdue: true },
      ],
    },
  }, 'today');
  assert.equal(isReportItemOverdue(decoded.items[0], '2026-12-18', Date.parse('2026-12-18T11:30:00Z')), true);
  assert.equal(isReportItemOverdue(decoded.items[1], '2026-12-18', new Date(2026, 11, 18, 16, 0).getTime()), true);
  assert.equal(isReportItemOverdue(decoded.items[2], '2026-12-18', Date.parse('2026-12-18T11:30:00Z')), true);
  assert.equal(isReportItemOverdue(decoded.items[3], '2026-12-18', Date.parse('2026-12-18T11:30:00Z')), false);
});

test('createApiClient requests pms/reports/today and pms/reports/date-range with query params and handles 403', async () => {
  const seen = [];
  const config = resolveApiConfig('https://scm.test');
  const http = createAxios({
    adapter: async (req) => {
      seen.push({ url: req.url, auth: req.headers?.Authorization });
      if (req.headers?.Authorization === 'Bearer denied-token') {
        return { data: { message: 'Forbidden' }, status: 403, statusText: 'Forbidden', headers: { 'content-type': 'application/json' }, config: req };
      }
      const isToday = req.url.includes('/pms/reports/today');
      return {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
        config: req,
        data: {
          status: 'success',
          data: {
            reportType: isToday ? 'today' : 'date-range',
            company: 'Velox Solutions Pvt. Ltd.',
            dateBy: 'assignDate',
            from: isToday ? '2026-12-18' : '2026-12-01',
            to: isToday ? '2026-12-18' : '2026-12-17',
            total: 1,
            summary: { total: 1, pending: 1, completed: 0, onHold: 0, overdue: 0 },
            items: [{ id: 18123, taskId: 'psb-64', customer: 'psb', productSuit: 'ScanPlus', productTool: 'AM Ticket', module: 'Dashboard' }],
          },
        },
      };
    },
  });

  const client = createApiClient(config, http);
  const grant = { sessionToken: 'admin-token', expiresAt: Date.now() + 60_000 };
  const viewer = decodeMobileIdentity({ username: 'admin1', companyCode: 'vspl', role: 'Admin' });

  const today = await client.pmsTodayReport(grant, viewer, 'assignDate');
  assert.equal(today.reportType, 'today');
  assert.equal(seen[0].url, 'https://scm.test/api/mobile/pms/reports/today?dateBy=assignDate');
  assert.equal(seen[0].auth, 'Bearer admin-token');

  const range = await client.pmsDateRangeReport(grant, viewer, { from: '2026-12-01', to: '2026-12-17', dateBy: 'assignDate' });
  assert.equal(range.reportType, 'date-range');
  assert.equal(range.items[0].reference, 'psb-64');
  assert.equal(seen[1].url, 'https://scm.test/api/mobile/pms/reports/date-range?from=2026-12-01&to=2026-12-17&dateBy=assignDate');

  await assert.rejects(() => client.pmsTodayReport({ sessionToken: 'denied-token', expiresAt: grant.expiresAt }, viewer), { code: 'forbidden' });
});

test('managed report viewers accept unscoped server responses and reject mismatched scope metadata', async () => {
  let responseScope;
  let designation = '';
  const seen = [];
  const client = createApiClient(resolveApiConfig('https://scm.test'), createAxios({
    adapter: async (request) => {
      if (new URL(request.url).pathname === '/api/mobile/auth/me') {
        return {
          status: 200,
          statusText: 'OK',
          headers: { 'content-type': 'application/json' },
          config: request,
          data: { user: { username: 'viewer1', companyCode: 'vspl', role: 'Developer', designation } },
        };
      }
      seen.push(request.url);
      const reportType = request.url.includes('/pms/reports/today') ? 'today' : 'date-range';
      return {
        status: 200,
        statusText: 'OK',
        headers: { 'content-type': 'application/json' },
        config: request,
        data: {
          data: {
            reportType,
            ...(responseScope ? { scope: responseScope } : {}),
            items: [{ id: 1, assignedTo: 'Reportee' }],
            summary: { total: 1, pending: 1 },
          },
        },
      };
    },
  }));
  const grant = { sessionToken: 'managed-report-test-token', expiresAt: Date.now() + 60_000 };
  const query = { from: '2026-12-01', to: '2026-12-21' };
  const beforePromotion = await client.session(grant);
  assert.equal(pmsReportScope(beforePromotion.identity), null);
  designation = 'Jr. Team Leader';
  const afterPromotion = await client.session(grant);
  assert.equal(afterPromotion.identity.role, beforePromotion.identity.role);
  assert.equal(pmsReportScope(afterPromotion.identity), 'managed');

  const md = decodeMobileIdentity({ username: 'md1', companyCode: 'vspl', role: 'MD' });
  responseScope = undefined;
  const [mdToday, mdRange] = await Promise.all([
    client.pmsTodayReport(grant, md),
    client.pmsDateRangeReport(grant, md, query),
  ]);
  assert.equal(mdToday.items.length, 1);
  assert.equal(mdRange.items.length, 1);

  const viewers = ['Head_Projects', 'Project Manager', 'Team Lead', 'TeamLead']
    .map((role) => decodeMobileIdentity({ username: 'viewer1', companyCode: 'vspl', role }));
  for (const viewer of [...viewers, afterPromotion.identity]) {
    const expectedScope = { kind: 'managed', viewerUsername: 'viewer1', companyCode: 'VSPL' };
    responseScope = undefined;
    const unscopedToday = await client.pmsTodayReport(grant, viewer);
    assert.equal(unscopedToday.items.length, 1);
    assert.equal(unscopedToday.scope, null);
    for (const invalidScope of [
      { ...expectedScope, kind: 'company' },
      { ...expectedScope, viewerUsername: 'other-manager' },
      { ...expectedScope, companyCode: 'other-company' },
    ]) {
      responseScope = invalidScope;
      await assert.rejects(() => client.pmsDateRangeReport(grant, viewer, query), { code: 'forbidden' });
    }
    responseScope = expectedScope;
    const [today, range] = await Promise.all([
      client.pmsTodayReport(grant, viewer),
      client.pmsDateRangeReport(grant, viewer, query),
    ]);
    assert.equal(today.scope?.kind, 'managed');
    assert.equal(range.items.length, 1);
  }
  const before = seen.length;
  designation = '';
  const afterRemoval = await client.session(grant);
  await assert.rejects(() => client.pmsTodayReport(grant, afterRemoval.identity), { code: 'forbidden' });
  assert.equal(seen.length, before);
  assert.ok(seen.every((url) => !url.includes('scope=') && !url.includes('username=')));
});
