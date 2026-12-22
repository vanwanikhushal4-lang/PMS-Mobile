import assert from 'node:assert/strict';
import { test } from 'node:test';
import { create as createAxios } from 'axios';
import { pmsQaOptions } from '../../tools/pms-qa-options.mjs';
import { createApiClient } from '../src/services/api/client.ts';
import { resolveApiConfig } from '../src/config/env.ts';

const grant = { sessionToken: 'sample.session.token', expiresAt: Date.now() + 60_000 };
const config = resolveApiConfig('http://127.0.0.1:8125', false, true);

function clientWith(response) {
  const instance = createAxios({ adapter: async (req) => {
    const [status, data] = response(new URL(req.url), req);
    return { status, data, headers: { 'content-type': 'application/json' }, config: req, request: { responseURL: req.url } };
  } });
  return createApiClient(config, instance);
}

test('QA project, task, helpdesk and assignee choices load from the same fixture routes', async () => {
  const employees = [{ id: 'employee-1', name: 'Fixture Developer', role: 'Developer' }];
  const client = clientWith((url) => {
    const data = pmsQaOptions(url.pathname.replace(/^\/api\/mobile/, ''), url.searchParams, employees);
    return data ? [200, data] : [404, {}];
  });
  const project = await client.projectCreateOptions(grant, {});
  const task = await client.taskContexts(grant);
  assert.deepEqual(task.items, project.contexts);
  assert.ok(project.functions.length && project.responsibilities.length);
  const people = await client.assignees(grant, 84, true, 'developer');
  assert.deepEqual(people.items.map(({ key }) => key), ['employee-1']);
  const helpdesk = await client.deskOptions(grant, {});
  const access = helpdesk.categories.find(({ id }) => id === 'Access');
  assert.deepEqual(access.subcategories.map(({ id, children }) => [id, children.map((child) => child.id)]), [['Account', ['Login']]]);
  assert.deepEqual(helpdesk.priorities.find(({ id }) => id === 'High').children.map(({ id }) => id), ['High']);
});

test('legacy PMS masters use suite-filtered tools and reuse the loaded catalog during paging', async () => {
  const reads = [];
  const client = clientWith((url) => {
    assert.equal(url.pathname, '/api/mobile/masters/pms-options');
    const suite = url.searchParams.get('productSuit');
    reads.push(suite);
    const body = {
      customers: ['Northwind'], productSuites: ['Security', 'Identity'],
      productTools: suite === 'Security' ? ['VPN'] : suite === 'Identity' ? ['Access Manager'] : ['VPN', 'Access Manager'],
      functions: ['DEVELOPMENT'], responsibilities: ['Developer'],
    };
    return [200, { status: 'success', data: body }];
  });
  const project = await client.projectCreateOptions(grant, {});
  assert.deepEqual(project.contexts.map(({ suite, tool }) => [suite, tool]), [['Security', 'VPN'], ['Identity', 'Access Manager']]);
  assert.deepEqual((await client.taskContexts(grant, 'access')).items, [project.contexts[1]]);
  assert.deepEqual(reads, [null, 'Security', 'Identity']);
});

test('project wizard loads suite, tool and customer choices independently', async () => {
  const reads = [];
  const customers = Array.from({ length: 31 }, (_, index) => 'Customer ' + (index + 1));
  const client = clientWith((url) => {
    assert.equal(url.pathname, '/api/mobile/masters/pms-options');
    const suite = url.searchParams.get('productSuit');
    reads.push(suite);
    return [200, {
      ...(suite ? {} : { customers: [...customers, customers[0]] }),
      productSuites: ['Security', 'Identity'],
      productTools: suite === 'Security' ? ['VPN'] : suite === 'Identity' ? [] : ['VPN', 'Unscoped tool'],
      functions: ['DEVELOPMENT'], responsibilities: ['Developer'],
    }];
  });
  const list = (field, filters) => client.projectCreateChoices(grant, { field, ...filters });
  assert.deepEqual((await list('suites')).items, ['Security', 'Identity']);
  assert.deepEqual((await list('tools', { suite: 'Security' })).items, ['VPN']);
  const first = await list('customers', { suite: 'Security' });
  assert.deepEqual(first.items, customers.slice(0, 30));
  assert.equal(first.next, '30');
  assert.deepEqual((await list('customers', { after: first.next })).items, ['Customer 31']);
  assert.deepEqual((await list('customers', { query: ' CUSTOMER 31 ' })).items, ['Customer 31']);
  assert.deepEqual((await list('tools', { suite: 'Identity' })).items, []);
  assert.deepEqual((await list('functions')).items, ['DEVELOPMENT']);
  assert.deepEqual((await list('responsibilities')).items, ['Developer']);
  assert.deepEqual(reads, [null, 'Security', 'Identity']);
});

test('older context-based catalogs keep tools scoped to their suite', async () => {
  const contexts = [
    { customer: 'Northwind', suite: 'Security', tool: 'VPN' },
    { customer: 'Fabrikam', suite: 'Identity', tool: 'Access Manager' },
  ];
  const client = clientWith(() => [200, { contexts }]);
  assert.deepEqual((await client.projectCreateChoices(grant, { field: 'suites' })).items, ['Security', 'Identity']);
  assert.deepEqual((await client.projectCreateChoices(grant, { field: 'tools', suite: 'Identity' })).items, ['Access Manager']);
  assert.deepEqual((await client.projectCreateChoices(grant, { field: 'customers' })).items, ['Northwind', 'Fabrikam']);
});

test('missing masters use existing project combinations and partial catalogs preserve empty choices', async () => {
  const client = clientWith((url, req) => {
    if (url.pathname.endsWith('/projects')) return [200, {
      projects: [{ customer: 'Northwind', suite: 'Security', tool: 'VPN', function: 'DEVELOPMENT', responsibility: 'Developer' }],
    }];
    if (req.headers.get('Authorization') === 'Bearer other.fixture.token') return [200, { contexts: [], functions: [], responsibilities: [] }];
    return [404, {}];
  });
  assert.equal((await client.projectCreateOptions(grant, {})).source, 'projects');
  const other = await client.projectCreateOptions({ ...grant, sessionToken: 'other.fixture.token' }, {});
  assert.deepEqual([other.contexts, other.functions, other.responsibilities], [[], [], []]);
});

test('option reads retry temporary failure once and preserve access denials', async () => {
  let attempt = 0;
  const client = clientWith(() => ++attempt === 1 ? [503, {}] : [200, {
    data: { contexts: [], functions: [], responsibilities: [] },
  }]);
  await client.taskContexts(grant);
  assert.equal(attempt, 2);
  let denied = 0;
  const refused = clientWith(() => { denied++; return [403, {}]; });
  await assert.rejects(() => refused.projectCreateOptions(grant, {}), { code: 'forbidden' });
  assert.equal(denied, 1);
});

test('Sales, Orders, Specialist, and Service accept enveloped picker responses', async () => {
  const payloads = {
    'sales/options': { type: 'sales-options', kind: 'standard', groups: [], sources: [] },
    'orders/options': { type: 'order-options', proposals: [], projects: [], sales: [], collections: [], implementors: [] },
    'specialist/options': { type: 'specialist-options', kind: 'development', contexts: [], subjects: [] },
    'services/catalog': { type: 'service-catalog', items: [] },
    'services/form': { type: 'service-form', catalogId: 'outage', kind: 'outage', label: 'Outage', canAttach: false, fields: [], requesters: [] },
  };
  const client = clientWith((url, req) => {
    assert.equal(req.method, 'post');
    const data = payloads[url.pathname.replace(/^\/api\/mobile\//, '')];
    return data ? [200, { status: 'ok', data }] : [404, {}];
  });
  assert.deepEqual((await client.salesOptions(grant, 'standard')).groups, []);
  assert.deepEqual((await client.orderOptions(grant)).projects, []);
  assert.deepEqual((await client.specialistOptions(grant, 'development', {})).contexts, []);
  assert.deepEqual(await client.serviceCatalog(grant, {}), []);
  assert.deepEqual((await client.serviceForm(grant, 'outage', {})).fields, []);
});

test('kickoff assignee identity stays stable across searches with string employee IDs', async () => {
  const people = [
    { username: 'alex', fullname: 'Alex' },
    { username: 'lena', fullname: 'Lena' },
  ];
  const client = clientWith((url) => {
    if (url.pathname.endsWith('/tasks/assign-options')) {
      const query = url.searchParams.get('q');
      return [200, { assignees: query ? people.filter(({ fullname }) => fullname === query) : people }];
    }
    return [200, { udNumber: 'UD-12', poNumber: 'PO-12' }];
  });
  const target = { id: 84, recordId: 12 };
  const first = await client.kickoffOptions(grant, target);
  const search = await client.kickoffOptions(grant, target, 'Lena');
  assert.notEqual(first.roster.heads.choices[0].id, first.roster.heads.choices[1].id);
  assert.equal(search.roster.heads.choices[0].id, first.roster.heads.choices[1].id);
});

test('standalone task sequence loads classification and paged suite, tool, customer lists from pms-options', async () => {
  const customers = Array.from({ length: 35 }, (_, index) => `Customer ${index + 1}`);
  const tools = Array.from({ length: 32 }, (_, index) => `Tool ${index + 1}`);
  const client = clientWith((url) => {
    assert.equal(url.pathname, '/api/mobile/masters/pms-options');
    return [200, {
      customers,
      productSuites: ['AssetGrid', 'SecureIT'],
      productTools: tools,
      functions: ['Customization', 'Development'],
      responsibilities: ['Checker', 'Maker', 'Developer'],
    }];
  });
  const classification = await client.taskClassificationChoices(grant);
  assert.deepEqual(classification.functions, ['Customization', 'Development']);
  assert.deepEqual(classification.responsibilities, ['Checker', 'Maker', 'Developer']);
  assert.deepEqual((await client.projectCreateChoices(grant, { field: 'suites' })).items, ['AssetGrid', 'SecureIT']);
  const toolPage1 = await client.projectCreateChoices(grant, { field: 'tools', suite: 'SecureIT' });
  assert.equal(toolPage1.items.length, 30);
  assert.equal(toolPage1.more, true);
  assert.deepEqual((await client.projectCreateChoices(grant, { field: 'tools', suite: 'SecureIT', after: toolPage1.next })).items, ['Tool 31', 'Tool 32']);
  const customerPage1 = await client.projectCreateChoices(grant, { field: 'customers' });
  assert.equal(customerPage1.items.length, 30);
  assert.deepEqual((await client.projectCreateChoices(grant, { field: 'customers', query: 'customer 35' })).items, ['Customer 35']);
});
