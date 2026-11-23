import { deskId } from './helpdesk-contract.ts';
import { salesRecord as record } from './sales-contract.ts';
import { isAdminAction, isAdminKey, isAdminRole, validateAdminFields, type AdminAction, type AdminDetail,
  type AdminField, type AdminGroup, type AdminImport, type AdminImportRow, type AdminRole, type AdminSimulationResult, type AdminValues } from './admin-contract.ts';
import { adminCsv, adminInstant, parseAdminCsv, validCalendar, workingTarget } from './admin-preview-helpers.ts';
import { adminResources, adminSeed, previewEngineerCodes, type ResourceSpec } from './admin-preview-schema.ts';
import type { ReportFact } from './reports-preview.ts';

type Entry = Omit<AdminDetail, 'actions' | 'name' | 'references'> & { baselineRefs: number };
type Import = Omit<AdminImport, 'rows' | 'counts'> & { owner: AdminRole; rows: (AdminImportRow & { values: AdminValues })[] };
type ImportConsumer = (resource: string, code: string, fields: AdminValues, apply: boolean) => boolean;
const actorNames: Record<AdminRole, string> = {
  admin: 'Aditi Shah', catalog: 'Noor Paul', policy: 'Mira Das', auditor: 'Rhea Kapoor', viewer: 'Riya Patel',
};
const known = (key: unknown) => adminResources.find((entry) => entry.key === key);
const mayWrite = (role: AdminRole, group: AdminGroup) => role === 'admin' || (role === 'catalog' && (group === 'reference' || group === 'service'))
  || (role === 'policy' && (group === 'policy' || group === 'integrations'));
const mayRead = (role: AdminRole, group: AdminGroup) => role === 'auditor' || mayWrite(role, group);
const simulationClock = (policy: AdminValues, start: string, holdUntil?: string) =>
  policy.pause === 'yes' && holdUntil && Date.parse(holdUntil) > Date.parse(start) ? holdUntil : start;
const requestKey = (value: unknown): value is string => typeof value === 'string' && value.length >= 1 && value.length <= 128;
const number = (value: string, min = 1, max = 20_000) => /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max;

export function createAdminPreview(consumeImport: ImportConsumer) {
  let sequence = 5000;
  const now = () => new Date(Date.UTC(2026, 10, 20, 9, sequence - 5000)).toISOString();
  const revision = () => String(++sequence).padEnd(43, '_');
  const entries: Entry[] = adminSeed.map(({ references, ...item }) => ({ ...item, baselineRefs: references, updatedAt: now(),
    revision: revision(), history: [], fields: { ...item.fields } }));
  const drafts = new Map<number, Import>();
  const receipts = new Map<string, { payload: string; response: object }>();
  const removed = new Set<number>();
  const active = (resource: string) => entries.filter((item) => item.resource === resource && item.enabled && !removed.has(item.id));
  const get = (resource: string, code: string) => active(resource).find((entry) => entry.code === code);
  const labels = (resource: string) => [...new Set(active(resource).map(({ fields }) => fields.name))];
  function retain(resource: string, code: string) {
    const item = get(resource, code);
    if (item) item.baselineRefs++;
  }
  function refs(item: Entry) {
    const count = entries.filter((entry) => !removed.has(entry.id) && known(entry.resource)?.fields.some((field) =>
      field.resource === item.resource && entry.fields[field.key] === item.code)).length;
    return item.baselineRefs + count;
  }
  const row = (item: Entry) => ({
    id: item.id, code: item.code, enabled: item.enabled, name: item.fields.name, references: refs(item), updatedAt: item.updatedAt,
  });
  function fieldsFor(spec: ResourceSpec, item?: Entry, lookup?: string): AdminField[] {
    return spec.fields.map(({ resource, ...field }) => {
      if (!resource) return field;
      const value = item?.fields[field.key];
      const eligible = entries.filter((entry) => entry.resource === resource && !removed.has(entry.id)
        && (spec.key !== 'auto-assignment' || field.key !== 'owner' || previewEngineerCodes.some((code) => entry.code === code))
        && (entry.code === value || (entry.enabled && (lookup === undefined || (entry.code + ' ' + entry.fields.name).toLowerCase().includes(lookup)))));
      const sorted = lookup === undefined ? eligible : eligible.sort((left, right) =>
        Number(right.code === value) - Number(left.code === value) || left.fields.name.localeCompare(right.fields.name)).slice(0, 100);
      return { ...field, options: sorted.map(({ code, fields }) => ({ id: code, label: fields.name })) };
    });
  }
  function snapshot(item: Entry, role: AdminRole) {
    const spec = known(item.resource)!;
    const actions: AdminAction[] = !removed.has(item.id) && mayWrite(role, spec.group) && !spec.fixed
      ? ['update', item.enabled ? 'disable' : 'enable', ...(refs(item) ? [] : ['delete' as const])] : [];
    return { type: 'admin-detail', resource: item.resource, revision: item.revision, fields: { ...item.fields },
      history: item.history.slice(0, 40), actions, ...row(item) };
  }
  function audit(item: Entry, actor: AdminRole, action: string) {
    item.revision = revision();
    item.updatedAt = now();
    item.history.unshift({ id: sequence, at: item.updatedAt, by: actorNames[actor], action });
  }
  function add(spec: ResourceSpec, code: string, values: AdminValues, actor: AdminRole, action = 'Created') {
    const item: Entry = { id: ++sequence, resource: spec.key, code, fields: values, enabled: true, history: [], baselineRefs: 0, revision: '', updatedAt: '' };
    entries.unshift(item);
    audit(item, actor, action);
    return item;
  }
  function validate(spec: ResourceSpec, values: unknown, previous?: Entry) {
    const data = record(values);
    if (!data || Object.keys(data).some((key) => !spec.fields.some((field) => field.key === key) || typeof data[key] !== 'string')) return null;
    const fields = Object.fromEntries(Object.entries(data).map(([key, value]) => [key, (value as string).trim()]));
    if (validateAdminFields(fieldsFor(spec, previous), fields)) return null;
    if ((spec.key === 'users' || spec.key === 'registrations') && fields.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields.email)) return null;
    if (spec.key === 'users' && !/^[a-zA-Z0-9._-]+$/.test(fields.username)) return null;
    if (spec.key === 'calendars' && !validCalendar(fields)) return null;
    if (spec.key === 'sla-policies' && (!number(fields.response) || !number(fields.resolution) || Number(fields.response) > Number(fields.resolution))) return null;
    if (spec.key === 'service-flows' && (get('service-catalog', fields.catalog)?.fields.form !== 'catalog'
      || active('service-flows').some((flow) => flow.id !== previous?.id && flow.fields.catalog === fields.catalog))) return null;
    if ((spec.key === 'auto-closure' || spec.key === 'escalations') && !number(fields.minutes)) return null;
    if (spec.key === 'hold-reasons' && !number(fields.maximum)) return null;
    if (spec.key === 'integrations') {
      const connector = fields.channel === 'smtp' ? 'mail' : fields.channel;
      if (fields.tls !== 'yes' || fields.endpoint !== connector + '-sandbox' || fields.credentialAlias !== 'stage-' + connector) return null;
    }
    if (spec.key === 'tasks' && (!/^\d{4}-\d{2}-\d{2}$/.test(fields.start) || !/^\d{4}-\d{2}-\d{2}$/.test(fields.due)
      || ![fields.start, fields.due].every((date) => Number.isFinite(Date.parse(date)) && new Date(date).toISOString().startsWith(date))
      || fields.start > fields.due)) return null;
    if (spec.key === 'solution-tree' && get('tools', fields.tool)?.fields.suite !== fields.suite) return null;
    return fields;
  }
  const taken = (resource: string, code: string) => entries.some((entry) => entry.resource === resource && entry.code.toLowerCase() === code.toLowerCase());
  function importSnapshot(item: Import) {
    const counts = { ready: 0, failed: 0, applied: 0 };
    for (const entry of item.rows) counts[entry.status]++;
    return { type: 'admin-import', id: item.id, resource: item.resource, name: item.name, revision: item.revision, committed: item.committed,
      counts, rows: item.rows.slice(0, 100).map(({ line, code, label, status, message }) => ({ line, code, label, status, message })) };
  }
  const canImport = (spec: ResourceSpec, role: AdminRole) => !!spec.imports && mayWrite(role, spec.group);
  function download(kind: 'template' | 'failures', resource: string, id: number | undefined, role: AdminRole) {
    const spec = known(resource);
    if (!spec || !canImport(spec, role)) return undefined;
    if (kind === 'template') return adminCsv([['code', ...spec.fields.map(({ key }) => key)]]);
    const draft = id === undefined ? undefined : drafts.get(id);
    if (!draft || draft.owner !== role || draft.resource !== resource) return undefined;
    return adminCsv([['Row', 'Code', 'Reason'], ...draft.rows.filter(({ status }) => status === 'failed')
      .map(({ line, code, message }) => [String(line), code, message])]);
  }
  function targets(start: string, kind: 'incident' | 'vip' | 'service', holdUntil?: string, item?: Entry) {
    const policy = item ?? active('sla-policies').find(({ fields }) => fields.kind === kind);
    const calendar = policy && get('calendars', policy.fields.calendar);
    if (!policy || !calendar) return null;
    const base = simulationClock(policy.fields, start, holdUntil);
    return { policy: policy.fields.name, responseAt: workingTarget(base, Number(policy.fields.response), calendar.fields),
      resolutionAt: workingTarget(base, Number(policy.fields.resolution), calendar.fields),
      clock: { pause: policy.fields.pause === 'yes', calendar: { ...calendar.fields } } };
  }
  function simulation(item: Entry, input: Record<string, unknown>): AdminSimulationResult | null {
    const { start, holdUntil, asOf, resolvedAt } = input;
    if (!adminInstant(start) || [holdUntil, asOf, resolvedAt].some((value) => value !== undefined && !adminInstant(value))) return null;
    const date = Date.parse(start);
    if ([holdUntil, asOf, resolvedAt].some((value) => typeof value === 'string' && Date.parse(value) < date)
      || (typeof asOf === 'string' && typeof resolvedAt === 'string' && Date.parse(asOf) < Date.parse(resolvedAt))) return null;
    const data = targets(start, 'incident', typeof holdUntil === 'string' ? holdUntil : undefined, item);
    if (!data) return null;
    const actions: string[] = [];
    if (typeof asOf === 'string') {
      const now = Date.parse(asOf);
      if (!resolvedAt && data.resolutionAt) {
        for (const rule of active('escalations')) {
          if (now >= Date.parse(data.resolutionAt) + Number(rule.fields.minutes) * 60_000 && get('users', rule.fields.owner)) {
            actions.push('Escalate to ' + get('users', rule.fields.owner)!.fields.name);
          }
        }
      }
      if (typeof resolvedAt === 'string') {
        for (const rule of active('auto-closure').filter(({ fields }) => fields.kind === 'incident' && item.fields.kind !== 'service')) {
          if (now >= Date.parse(resolvedAt) + Number(rule.fields.minutes) * 60_000) actions.push('Close incident · ' + rule.fields.reason);
        }
      }
    }
    return { resource: item.resource, id: item.id, policy: data.policy, responseAt: data.responseAt, resolutionAt: data.resolutionAt, actions };
  }
  function assignedOwner(category: string) {
    const rule = active('auto-assignment').find(({ fields }) => fields.category === category);
    return rule ? get('users', rule.fields.owner)?.code : undefined;
  }

  function handle<T>(path: string | undefined, input: Record<string, unknown>, respond: (body: object, status?: number) => T): T | null {
    if (!path?.startsWith('admin/')) return null;
    const reject = (status = 400, reason = 'invalid-admin') => respond({ kind: 'rejected', reason }, status);
    const role = input.previewRole ?? 'admin';
    if (!isAdminRole(role) || role === 'viewer') return reject(403);
    if (path === 'admin/resources') {
      return respond({ type: 'admin-resources', items: adminResources.filter((item) => mayRead(role, item.group))
        .map(({ key, group, label, summary, fixed, operation, imports }) => ({ key, group, label, summary,
          operation: mayWrite(role, group) ? operation : 'none',
          canCreate: !fixed && mayWrite(role, group), canImport: !!imports && mayWrite(role, group) })) });
    }
    if (path === 'admin/imports/commit') {
      const draft = deskId(input.id) ? drafts.get(input.id) : undefined;
      if (!draft || draft.owner !== role) return reject(404, 'admin-not-found');
      const spec = known(draft.resource)!;
      if (!canImport(spec, role)) return reject(403);
      if (!requestKey(input.requestKey)) return reject();
      const key = role + ':' + path + ':' + input.requestKey;
      const payload = JSON.stringify(input);
      const receipt = receipts.get(key);
      if (receipt) return receipt.payload === payload ? respond(receipt.response) : reject(409, 'admin-conflict');
      if (draft.committed || input.revision !== draft.revision) return reject(409, 'admin-conflict');
      for (const entry of draft.rows.filter(({ status }) => status === 'ready')) {
        const values = validate(spec, entry.values);
        if (!values || taken(spec.key, entry.code) || (spec.fixed && !consumeImport(spec.key, entry.code, values, true))) {
          entry.status = 'failed'; entry.message = 'The reference or eligibility changed since validation.';
          continue;
        }
        add(spec, entry.code, values, role, 'Imported');
        entry.status = 'applied'; entry.message = '';
      }
      draft.committed = true;
      draft.revision = revision();
      const result = importSnapshot(draft);
      receipts.set(key, { payload, response: result });
      return respond(result);
    }
    const spec = known(input.resource);
    if (!spec) return reject(404, 'admin-not-found');
    if (!mayRead(role, spec.group)) return reject(403);
    const item = entries.find((entry) => entry.resource === spec.key && entry.id === input.id && !removed.has(entry.id));
    if (path === 'admin/fields') return respond({ type: 'admin-fields', resource: spec.key,
      fields: fieldsFor(spec, item, (typeof input.query === 'string' ? input.query.trim().toLowerCase() : '').slice(0, 120)) });
    if (path === 'admin/list') {
      const query = typeof input.query === 'string' ? input.query.trim().toLowerCase() : '';
      const before = deskId(input.before) ? input.before : Infinity;
      const state = input.state ?? 'all';
      if (state !== 'all' && state !== 'enabled' && state !== 'disabled') return reject();
      const options = entries.filter((entry) => entry.resource === spec.key && entry.id < before && !removed.has(entry.id)
        && (state === 'all' || entry.enabled === (state === 'enabled'))
        && (entry.code + ' ' + entry.fields.name).toLowerCase().includes(query)).sort((a, b) => b.id - a.id);
      const items = options.slice(0, 30).map(row);
      return respond({ type: 'admin-list', resource: spec.key, items, next: options.length > items.length ? items.at(-1)!.id : null });
    }
    if (path === 'admin/detail') return item ? respond(snapshot(item, role)) : reject(404, 'admin-not-found');
    if (path === 'admin/simulate') {
      if (spec.operation !== 'simulate' || !mayWrite(role, spec.group)) return reject(403);
      const data = item && simulation(item, input);
      return data ? respond({ type: 'admin-simulation', ...data }) : reject();
    }
    if (!mayWrite(role, spec.group)) return reject(403);
    if (!requestKey(input.requestKey)) return reject();
    const key = role + ':' + path + ':' + input.requestKey;
    const payload = JSON.stringify(input);
    const earlier = receipts.get(key);
    if (earlier) return earlier.payload === payload ? respond(earlier.response) : reject(409, 'admin-conflict');
    const save = (result: object) => {
      receipts.set(key, { payload, response: result });
      return respond(result);
    };
    if (path === 'admin/integrations/test') {
      if (spec.operation !== 'diagnose' || !item) return reject(404, 'admin-not-found');
      if (input.mode !== 'staging') return reject(403);
      if (item.revision !== input.revision) return reject(409, 'admin-conflict');
      if (!item.enabled) return reject(403);
      const failed = item.fields.channel === 'smtp';
      const out = { type: 'admin-diagnostic', id: item.id, outcome: failed ? 'failed' : 'passed',
        at: now(), summary: failed ? 'The sample mail sink did not answer.' : 'The sample connector responded.' };
      return save(out);
    }
    if (path === 'admin/imports/validate') {
      if (!canImport(spec, role)) return reject(403);
      if (typeof input.name !== 'string' || input.name.length > 150 || !/\.csv$/i.test(input.name)
        || typeof input.text !== 'string' || input.text.length > 524_288) return reject();
      const parsed = parseAdminCsv(input.text);
      const columns = parsed?.[0].cells.map((cell) => cell.trim());
      if (!columns || new Set(columns).size !== columns.length || !columns.includes('code') || !columns.includes('name')
        || columns.some((column) => column !== 'code' && !spec.fields.some(({ key }) => key === column))) return reject();
      const seen = new Set<string>();
      const registrationNames = new Set<string>();
      const rows: Import['rows'] = parsed!.slice(1).map(({ line, cells }) => {
        const { code = '', ...values } = Object.fromEntries(columns.map((column, index) => [column, cells[index]?.trim() ?? '']));
        const safeCode = code.toLowerCase();
        const canonicalName = (values.name ?? '').toLowerCase();
        const validated = validate(spec, values);
        const message = !isAdminKey(code) ? 'Invalid code.' : seen.has(safeCode) || taken(spec.key, code) ? 'Duplicate code.'
          : cells.length !== columns.length ? 'The number of columns does not match the template.'
            : !validated ? 'A required value or reference is invalid.'
              : spec.key === 'registrations' && registrationNames.has(canonicalName) ? 'Duplicate registration name.'
                : spec.fixed && !consumeImport(spec.key, code, validated, false) ? 'This row is unavailable for the selected workflow.' : '';
        if (isAdminKey(code)) seen.add(safeCode);
        if (!message && spec.key === 'registrations') registrationNames.add(canonicalName);
        return { line, code: code.slice(0, 160), label: (values.name ?? '').slice(0, 160), values, status: message ? 'failed' : 'ready', message };
      });
      const draft: Import = { id: ++sequence, resource: spec.key, owner: role, name: input.name, rows, committed: false, revision: revision() };
      drafts.set(draft.id, draft);
      return save(importSnapshot(draft));
    }
    if (path !== 'admin/write' || spec.fixed || !isAdminAction(input.operation)) return reject();
    if (input.operation === 'create') {
      if (!isAdminKey(input.code) || (spec.key === 'service-catalog' && input.code === 'outage')) return reject();
      if (taken(spec.key, input.code)) return reject(409, 'admin-conflict');
      const values = validate(spec, input.fields);
      if (!values) return reject();
      const created = add(spec, input.code, values, role);
      return save(snapshot(created, role));
    }
    if (!item) return reject(404, 'admin-not-found');
    if (input.revision !== item.revision) return reject(409, 'admin-conflict');
    if (spec.key === 'responsibilities' && item.enabled && active(spec.key).length === 1
      && (input.operation === 'delete' || input.operation === 'disable')) return reject(409, 'admin-in-use');
    if (input.operation === 'update') {
      const values = validate(spec, input.fields, item);
      if (!values) return reject();
      item.fields = values;
      audit(item, role, 'Edited');
    } else if (input.operation === 'delete') {
      if (refs(item)) return reject(409, 'admin-in-use');
      removed.add(item.id);
      item.enabled = false;
      audit(item, role, 'Deleted');
    } else {
      const enabled = input.operation === 'enable';
      if (item.enabled === enabled) return reject(409, 'admin-conflict');
      if (enabled && !validate(spec, item.fields)) return reject();
      item.enabled = enabled;
      audit(item, role, enabled ? 'Enabled' : 'Disabled');
    }
    return save(snapshot(item, role));
  }
  function reportFacts(): ReportFact[] {
    const people: Record<string, { hired: string; gender: string }> = {
      aditi: { hired: '2022-05-17', gender: 'Woman' }, rohan: { hired: '2024-02-13', gender: 'Man' },
      noor: { hired: '2025-02-10', gender: 'Not stated' }, dev: { hired: '2026-11-03', gender: 'Man' },
      mira: { hired: '2026-11-10', gender: 'Woman' },
    };
    return entries.filter(({ resource, id }) => resource === 'users' && !removed.has(id)).map((item) => {
      const { id, code, fields, enabled } = item;
      return { id, reference: 'EMP-' + id, title: fields.name, at: people[code] ? people[code].hired + 'T12:00:00Z' : null,
        values: { status: enabled ? 'Active' : 'Inactive', role: get('roles', fields.role)?.fields.name ?? fields.role ?? '',
          department: get('departments', fields.department)?.fields.name ?? fields.department ?? '',
          gender: people[code]?.gender ?? 'Not stated' } };
    });
  }
  return { handle, active, get, labels, retain, targets, assignedOwner, download, reportFacts };
}
