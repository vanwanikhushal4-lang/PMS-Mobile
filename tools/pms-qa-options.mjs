const combinations = [
  { customer: 'Northwind', suite: 'Security', tool: 'VPN' },
  { customer: 'Northwind', suite: 'Security', tool: 'Endpoint Protection' },
  { customer: 'Fabrikam', suite: 'Identity', tool: 'Access Manager' },
];

const categories = [
  { category: 'IT Support', subCategory1: 'Network', subCategory2: 'VPN', priority: 'High', severity: 'High' },
  { category: 'IT Support', subCategory1: 'Network', subCategory2: 'Connectivity', priority: 'Medium', severity: 'Medium' },
  { category: 'Access', subCategory1: 'Account', subCategory2: 'Login', priority: 'Low', severity: 'Low' },
];

// Synthetic choices served by local QA processes only.
export function pmsQaOptions(path, params, employees) {
  switch (path) {
    case '/masters/pms-options': {
      const suite = params.get('productSuit');
      return {
        contexts: suite ? combinations.filter((item) => item.suite === suite) : combinations,
        functions: ['DEVELOPMENT', 'IMPLEMENTATION', 'TESTING'],
        responsibilities: ['Developer', 'Team Lead', 'Tester'],
      };
    }
    case '/masters/helpdesk-options':
      return {
        categories: [...new Set(categories.map(({ category }) => category))],
        categoryMappings: categories,
        priorities: ['High', 'Medium', 'Low'],
        severities: ['High', 'Medium', 'Low'],
        subjects: ['VPN connectivity', 'Sign-in access'],
        requesters: employees,
        assets: [{ id: 'QA-PC-042', name: 'QA workstation', category: 'Hardware', location: 'Northwind' }],
      };
    case '/tasks/assign-options':
    case '/tickets/assignees': {
      const query = (params.get('q') ?? '').trim().toLowerCase();
      return { items: employees.filter(({ name, id }) => `${name} ${id}`.toLowerCase().includes(query)) };
    }
    default:
      return undefined;
  }
}
