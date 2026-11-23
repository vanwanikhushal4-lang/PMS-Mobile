import { deskId } from './helpdesk-contract.ts';
import { salesRecord as record } from './sales-contract.ts';
import {
  isReportRole, reportDateProblem, type ReportBucket, type ReportDefinition, type ReportJob, type ReportMetric, type ReportQuery,
  type ReportRole, type ReportRow, type ReportSection,
} from './reports-contract.ts';

type Source = 'projects' | 'tasks' | 'employees' | 'activity' | 'incidents' | 'problems' | 'requests';
export type ReportFact = ReportRow & {
  owner?: string; requester?: string; projectId?: number; startAt?: string; responseAt?: string; resolvedAt?: string;
  respondBy?: string; resolveBy?: string; endedAt?: string;
};
type Spec = Omit<ReportDefinition, 'canExport'> & { source: Source; rule?: 'response' | 'resolution'; roles: ReportRole[] };
const names: Record<string, string> = {
  status: 'Status', function: 'Function', suite: 'Product suite', tool: 'Tool', customer: 'Customer', project: 'Project', person: 'Assignee',
  team: 'Team', role: 'Role', department: 'Department', gender: 'Gender', activity: 'Activity', category: 'Category', priority: 'Priority', group: 'Support group',
  engineer: 'Engineer', requester: 'Requester', aging: 'Age', 'close-mode': 'Closure route', vendor: 'Vendor', result: 'Target outcome',
  policy: 'SLA policy', due: 'Due date', delivered: 'Completed work', 'impacted-service': 'Service', 'record-type': 'Record type',
};
const columns = (keys: string[]) => keys.map((id) => ({ id, label: names[id] ?? id }));
const delivery: ReportRole[] = ['executive', 'project-lead', 'developer'];
const service: ReportRole[] = ['service-lead', 'engineer', 'requester'];
const sla: ReportRole[] = ['service-lead', 'engineer'];
const definition = (section: ReportSection, id: string, source: Source, title: string, summary: string, dateLabel: string, keys: string[],
                    roles: ReportRole[], rule?: Spec['rule']): Spec => ({
  section, id, source, title, summary, dateLabel, groupings: columns(keys.slice(0, 8)), filters: columns(keys), columns: columns(keys), roles, rule,
});
const ops = ['status', 'category', 'priority', 'group', 'engineer', 'requester', 'aging', 'close-mode'];
const specs: Spec[] = [
  definition('delivery', 'portfolio', 'projects', 'Executive overview', 'Delivery status across visible projects and customers.', 'Project activity date',
    ['status', 'function', 'suite', 'tool', 'customer'], ['executive']),
  definition('delivery', 'projects', 'projects', 'Project performance', 'Project delivery status and completed work.', 'Project activity date',
    ['status', 'customer', 'function', 'suite', 'tool', 'delivered'], ['executive', 'project-lead']),
  definition('delivery', 'team', 'tasks', 'Team workload', 'Work by assignee, team, project and delivery status.', 'Assignment date',
    ['status', 'person', 'team', 'project', 'function', 'customer', 'due'], delivery),
  definition('people', 'employment', 'employees', 'Employment and roles', 'Active staff, role distribution and recorded hires.', 'Hire date',
    ['status', 'role', 'department', 'gender'], ['hr']),
  definition('people', 'people-activity', 'activity', 'Account activity', 'Account activity and last successful sign-in.', 'Last sign-in date',
    ['status', 'role', 'activity'], ['hr']),
  definition('people', 'people-contributions', 'tasks', 'Recorded contributions', 'Completed task records by assignee. Performance criteria are defined separately.',
    'Assignment date', ['status', 'person', 'team', 'project'], ['hr']),
  definition('service', 'incidents', 'incidents', 'Incident report', 'Intake, ownership, aging and closure across visible incidents.', 'Reported date', ops, service),
  definition('service', 'problems', 'problems', 'Problem report', 'Problem investigation, work and closure.', 'Reported date', ops, sla),
  definition('service', 'requests', 'requests', 'Service request report', 'Catalog and E-form approval, fulfillment and aging.', 'Requested date',
    [...ops, 'impacted-service'], service),
  definition('sla', 'sla-response', 'incidents', 'Response targets', 'First accepted response against the stored response target.', 'Reported date',
    ['result', 'priority', 'policy', 'engineer', 'status'], sla, 'response'),
  definition('sla', 'sla-resolution', 'incidents', 'Incident resolution targets', 'Incident resolution against the stored resolution target.', 'Reported date',
    ['result', 'priority', 'policy', 'engineer', 'status'], sla, 'resolution'),
  definition('sla', 'sla-problems', 'problems', 'Problem resolution targets', 'Recorded resolution targets on problems.', 'Reported date',
    ['result', 'engineer', 'category', 'status'], sla, 'resolution'),
  definition('sla', 'sla-requests', 'requests', 'Request resolution targets', 'Service request fulfillment against its recorded target.', 'Requested date',
    ['result', 'impacted-service', 'policy', 'engineer', 'status'], sla, 'resolution'),
  definition('sla', 'sla-vendors', 'incidents', 'Vendor service levels', 'Resolution outcomes for recorded vendors.', 'Reported date',
    ['vendor', 'result', 'policy', 'status'], ['service-lead'], 'resolution'),
  definition('sla', 'sla-engineers', 'incidents', 'Engineer service levels', 'Resolution outcomes per currently visible engineer.', 'Reported date',
    ['engineer', 'result', 'policy', 'priority'], sla, 'resolution'),
];
const missing = 'Not recorded';
const otherValues = 'other-values';
const TTL = 20 * 60_000;
const MAX_RESULTS = 64;
const asOf = '2026-11-21T09:00:00.000Z';
type Snapshot = {
  role: ReportRole; query: ReportQuery; queryKey: string; rowKey: string; token: string; rows: ReportRow[];
  groups: ReportBucket[]; facets: Record<string, ReportBucket[]>; metrics: ReportMetric[]; expires: number;
};
type Job = ReportJob & { role: ReportRole; requestKey: string; actorKey: string; table: string[][]; expires: number; queuedUntil: number };

function authorizedRows(source: Source, rows: ReportFact[], role: ReportRole, report: string) {
  if (report === 'people-contributions') return rows.filter(({ values }) => values.status === 'Completed')
    .map(({ target: _target, ...row }) => row);
  if (report === 'sla-vendors') return rows.filter(({ values }) => values.vendor && values.vendor !== missing);
  if (source === 'projects' || source === 'tasks') {
    if (role === 'project-lead') return rows.filter(({ projectId }) => projectId === 44);
    if (role === 'developer') return rows.filter(({ owner }) => owner === 'Noor Paul');
  }
  if (['incidents', 'problems', 'requests'].includes(source)) {
    if (role === 'engineer') return rows.filter(({ owner }) => owner === 'Dev Singh');
    if (role === 'requester') return rows.filter(({ requester }) => requester === 'Riya Patel');
  }
  return rows;
}

function lowerKeys(input: unknown, permitted: Set<string>) {
  const values = record(input);
  if (!values || Object.keys(values).length > 14 || Object.entries(values).some(([key, value]) =>
    !permitted.has(key) || typeof value !== 'string' || !value.trim() || value.length > 240 || value === otherValues)) return null;
  return Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b))) as ReportQuery['filters'];
}
function parseQuery(value: unknown, spec: Spec): ReportQuery | null {
  const raw = record(value);
  if (!raw || raw.report !== spec.id || typeof raw.group !== 'string' || !spec.groupings.some(({ id }) => id === raw.group)
    || typeof raw.from !== 'string' || typeof raw.to !== 'string' || typeof raw.timezone !== 'string') return null;
  const filters = lowerKeys(raw.filters, new Set(spec.filters.map(({ id }) => id)));
  const query = { report: spec.id, group: raw.group, from: raw.from, to: raw.to, timezone: raw.timezone, filters: filters ?? {} };
  return filters && !reportDateProblem(query) ? query : null;
}
function localDay(timezone: string) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  return (stamp: string) => {
    const parts = Object.fromEntries(format.formatToParts(new Date(stamp)).map(({ type, value }) => [type, value]));
    return [parts.year, parts.month, parts.day].join('-');
  };
}
function ranges(rows: ReportFact[], query: ReportQuery) {
  if (!query.from && !query.to) return rows;
  const date = localDay(query.timezone);
  return rows.filter(({ at }) => {
    if (!at) return false;
    const day = date(at);
    return (!query.from || day >= query.from) && (!query.to || day <= query.to);
  });
}
function bucketize(rows: ReportRow[], key: string, group = false) {
  const buckets = new Map<string, number>();
  for (const item of rows) {
    const value = item.values[key] || missing;
    buckets.set(value, (buckets.get(value) ?? 0) + 1);
  }
  const result = [...buckets].map<ReportBucket>(([value, count]) => ({ value, label: value, count }))
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label));
  if (!group) return result.slice(0, 100);
  if (result.length <= 200) return result;
  return [...result.slice(0, 199), { value: otherValues, label: 'Other values', count: result.slice(199).reduce((sum, item) => sum + item.count, 0) }];
}
function age(item: ReportFact) {
  const end = Date.parse(item.resolvedAt || item.endedAt || asOf);
  const start = Date.parse(item.startAt ?? item.at ?? '');
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return missing;
  const hours = (end - start) / 3_600_000;
  return hours < 24 ? 'Under 24 hours' : hours < 168 ? '1–6 days' : '7 days or more';
}
function resultOf(item: ReportFact, rule: Spec['rule']) {
  const due = Date.parse((rule === 'response' ? item.respondBy : item.resolveBy) ?? '');
  const checkpoint = Date.parse((rule === 'response' ? item.responseAt : item.resolvedAt) ?? '');
  if (!Number.isFinite(due)) return 'Target unavailable';
  if (Number.isFinite(checkpoint)) return checkpoint <= due ? 'Met' : 'Missed';
  if (item.endedAt) return 'Ended without recorded checkpoint';
  return Date.parse(asOf) > due ? 'Open overdue' : 'Open within target';
}
const countMetric = (id: string, label: string, value: number): ReportMetric => ({ id, label, value, unit: 'count' });
function metricsFor(rows: ReportRow[], report: Spec): ReportMetric[] {
  if (report.rule) {
    const met = rows.filter(({ values }) => values.result === 'Met').length;
    const missed = rows.filter(({ values }) => values.result === 'Missed').length;
    const overdue = rows.filter(({ values }) => values.result === 'Open overdue').length;
    return [countMetric('eligible', 'Completed with target', met + missed), countMetric('met', 'Completed within target', met),
      countMetric('overdue', 'Open overdue', overdue),
      { id: 'attainment', label: 'Completed within target', unit: 'percent', value: met + missed ? Math.round(100 * met / (met + missed)) : null }];
  }
  if (report.id === 'employment') {
    return [countMetric('active', 'Active', rows.filter(({ values }) => values.status === 'Active').length),
      countMetric('inactive', 'Inactive', rows.filter(({ values }) => values.status === 'Inactive').length),
      countMetric('recorded', 'Known hire date', rows.filter(({ at }) => !!at).length)];
  }
  const completed = rows.filter(({ values }) => ['Completed', 'Closed', 'Resolved', 'Ready to confirm'].includes(values.status)).length;
  return [countMetric('completed', 'Completed or resolved', completed), countMetric('other-states', 'Other states', rows.length - completed)];
}
function matches(row: ReportRow, filters: Record<string, string>, except?: string) {
  return Object.entries(filters).every(([key, value]) => key === except || (row.values[key] || missing) === value);
}
function formRows(rows: ReportFact[], spec: Spec) {
  return rows.map<ReportRow>((entry) => {
    const values: Record<string, string> = { ...entry.values, ...(spec.filters.some(({ id }) => id === 'aging') ? { aging: age(entry) } : {}),
      ...(spec.rule ? { result: resultOf(entry, spec.rule) } : {}) };
    return { id: entry.id, reference: entry.reference, title: entry.title, at: entry.at,
      values: Object.fromEntries(spec.columns.map(({ id }) => [id, values[id] || missing])),
      ...(entry.target && spec.id !== 'people-contributions' ? { target: entry.target } : {}) };
  });
}

export function createReportsPreview(source: (source: Source) => ReportFact[]) {
  const snapshots = new Map<string, Snapshot>();
  const jobs = new Map<number, Job>();
  let sequence = 7000;
  const exportAllowed = (role: ReportRole) => ['executive', 'project-lead', 'hr', 'service-lead'].includes(role);
  const jobRow = (job: Job) => ({
    type: 'report-job', id: job.id, report: job.report, snapshot: job.snapshot,
    state: Date.now() < job.queuedUntil ? 'queued' : 'ready', rows: job.rows, name: job.name,
  });
  function filtered(spec: Spec, query: ReportQuery, role: ReportRole) {
    return formRows(ranges(authorizedRows(spec.source, source(spec.source), role, spec.id), query), spec)
      .sort((a, b) => b.id - a.id);
  }
  function buildSnapshot(spec: Spec, query: ReportQuery, role: ReportRole) {
    const candidates = filtered(spec, query, role);
    const rows = candidates.filter((item) => matches(item, query.filters));
    const token = ('report_snapshot_' + ++sequence).padEnd(32, '_');
    const snap: Snapshot = {
      role, query, token, queryKey: JSON.stringify(query), rowKey: JSON.stringify(candidates), rows,
      groups: bucketize(rows, query.group, true), metrics: metricsFor(rows, spec),
      facets: Object.fromEntries(spec.filters.map(({ id }) => [id, bucketize(candidates.filter((row) => matches(row, query.filters, id)), id)])),
      expires: Date.now() + TTL,
    };
    if (snapshots.size >= MAX_RESULTS) snapshots.delete(snapshots.keys().next().value!);
    snapshots.set(token, snap);
    return snap;
  }
  function usableJob(job: Job | undefined, role: ReportRole) {
    if (!job || job.role !== role || job.expires <= Date.now()) return false;
    const snap = snapshots.get(job.snapshot);
    const spec = specs.find(({ id }) => id === job.report);
    return !!snap && !!spec && JSON.stringify(filtered(spec, snap.query, role)) === snap.rowKey;
  }
  function handle<T>(path: string | undefined, input: Record<string, unknown>, respond: (body: object, status?: number) => T): T | null {
    if (!path?.startsWith('reports/')) return null;
    const reject = (status = 400, reason = 'invalid-report') => respond({ kind: 'rejected', reason }, status);
    const role = input.previewRole ?? 'executive';
    if (!isReportRole(role)) return reject(403);
    if (path === 'reports/catalog') return respond({ type: 'report-catalog', items: specs.filter((spec) => spec.roles.includes(role))
      .map(({ source: _source, roles: _roles, rule: _rule, ...spec }) => ({ ...spec, canExport: exportAllowed(role) })) });
    if (path === 'reports/exports/status') {
      const job = deskId(input.id) ? jobs.get(input.id) : undefined;
      return job && usableJob(job, role) ? respond(jobRow(job)) : reject(404, 'report-not-found');
    }
    const spec = specs.find(({ id }) => id === record(input.query)?.report);
    if (!spec || !spec.roles.includes(role)) return reject(403);
    const query = parseQuery(input.query, spec);
    if (!query) return reject();
    if (input.before !== undefined && (!deskId(input.before) || input.snapshot === undefined)) return reject();
    let snap: Snapshot | undefined;
    if (input.snapshot !== undefined) {
      if (typeof input.snapshot !== 'string') return reject();
      snap = snapshots.get(input.snapshot);
      if (!snap || snap.role !== role) return reject(404, 'report-not-found');
      if (snap.queryKey !== JSON.stringify(query)) return reject();
      if (snap.expires <= Date.now() || JSON.stringify(filtered(spec, query, role)) !== snap.rowKey) return reject(409, 'report-stale');
    }
    if (path === 'reports/query') {
      snap ??= buildSnapshot(spec, query, role);
      const selected = snap.rows.filter(({ id }) => !deskId(input.before) || id < input.before);
      const rows = selected.slice(0, 30);
      return respond({ type: 'report-page', report: spec.id, group: query.group, snapshot: snap.token, asOf,
        total: snap.rows.length, groups: snap.groups, facets: snap.facets, metrics: snap.metrics, rows, next: selected.length > rows.length ? rows.at(-1)!.id : null });
    }
    if (path !== 'reports/exports/start' || !exportAllowed(role)) return reject(403);
    if (!snap || typeof input.requestKey !== 'string' || !input.requestKey || input.requestKey.length > 128 || !snap.rows.length) return reject();
    const key = input.requestKey;
    const earlier = [...jobs.values()].find((job) => job.actorKey === role && job.requestKey === key);
    if (earlier) return earlier.snapshot === snap.token ? respond(jobRow(earlier)) : reject(409, 'report-stale');
    if (jobs.size >= MAX_RESULTS) jobs.delete(jobs.keys().next().value!);
    const day = localDay(query.timezone);
    const table = [['Reference', 'Title', spec.dateLabel + ' (' + query.timezone + ')', ...spec.columns.map(({ label }) => label)],
      ...snap.rows.map((row) => [row.reference, row.title, row.at ? day(row.at) : '', ...spec.columns.map(({ id }) => row.values[id] ?? '')])];
    const job: Job = { id: ++sequence, report: spec.id, snapshot: snap.token, state: 'ready', rows: snap.rows.length,
      name: spec.id + '-report.xlsx', table, role, actorKey: role, requestKey: key, expires: snap.expires,
      queuedUntil: snap.rows.length > 60 ? Date.now() + 800 : 0 };
    jobs.set(job.id, job);
    return respond(jobRow(job));
  }
  function exportRows(id: number, role: ReportRole) {
    const job = jobs.get(id);
    return job && exportAllowed(role) && usableJob(job, role) && Date.now() >= job.queuedUntil ? job.table : undefined;
  }
  return { handle, exportRows };
}
