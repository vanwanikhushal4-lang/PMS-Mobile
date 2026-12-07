import { deskId, type DeskChoice } from '../helpdesk/helpdesk-contract.ts';
import { salesRecord as record } from './sales-contract.ts';

export const adminGroups = {
  people: ['People and organization', 'admin.people'],
  reference: ['Business references', 'admin.reference'],
  service: ['Service catalog and tickets', 'admin.service'],
  policy: ['Service policies', 'admin.policy'],
  integrations: ['Integrations and templates', 'admin.integrations'],
  imports: ['Bulk imports', 'admin.imports'],
} as const;
export type AdminGroup = keyof typeof adminGroups;
export const canOpenAdmin = (caps: readonly string[]) => Object.values(adminGroups).some(([, grant]) => caps.includes(grant));
export const adminRoles = { admin: 'Administrator', catalog: 'Catalog operator', policy: 'Policy operator', auditor: 'Auditor', viewer: 'Standard user' } as const;
export type AdminRole = keyof typeof adminRoles;
export const adminActions = { create: 'Create', update: 'Edit', enable: 'Enable', disable: 'Disable', delete: 'Delete' } as const;
export type AdminAction = keyof typeof adminActions;
export const isAdminKey = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value)
  && !Object.hasOwn(Object.prototype, value);
export const isAdminRole = (value: unknown): value is AdminRole => typeof value === 'string' && Object.hasOwn(adminRoles, value);
export const isAdminAction = (value: unknown): value is AdminAction => typeof value === 'string' && Object.hasOwn(adminActions, value);
const isGroup = (value: unknown): value is AdminGroup => typeof value === 'string' && Object.hasOwn(adminGroups, value);
const isRevision = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_-]{43}$/i.test(value);
const text = (value: unknown, max = 4096): value is string => typeof value === 'string' && value.length <= max;
const named = (value: unknown): value is string => text(value, 160) && !!value.trim();
const count = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const stamp = (value: unknown): value is string => text(value, 40) && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
export const isAdminFieldKey = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/i.test(value)
  && !Object.hasOwn(Object.prototype, value) && !/^(?:password|secret|token|privateKey|accessKey|credentialValue|authorization)$/i.test(value);

export type AdminResource = {
  key: string; group: Exclude<AdminGroup, 'imports'>; label: string; summary: string; canCreate: boolean; canImport: boolean;
  operation: 'none' | 'simulate' | 'diagnose';
};
export type AdminField = {
  key: string; label: string; type: 'text' | 'long' | 'number' | 'choice'; required: boolean; options: DeskChoice[];
};
export type AdminValues = Record<string, string>;
export type AdminRow = {
  id: number; code: string; name: string; enabled: boolean; references: number; updatedAt: string;
};
export type AdminDetail = AdminRow & {
  resource: string; revision: string; fields: AdminValues; actions: Exclude<AdminAction, 'create'>[];
  history: { id: number; at: string; by: string; action: string }[];
};
export type AdminWrite = {
  resource: string; operation: AdminAction; requestKey: string; code?: string; id?: number; revision?: string; fields?: AdminValues; reason?: string;
};
export type AdminSimulation = {
  resource: string; id: number; start: string; holdUntil?: string; asOf?: string; resolvedAt?: string;
};
export type AdminSimulationResult = {
  resource: string; id: number; responseAt: string | null; resolutionAt: string | null;
  actions: string[]; policy: string;
};
export type AdminDiagnostic = { id: number; outcome: 'passed' | 'failed'; summary: string; at: string };
export type AdminImportRow = { line: number; code: string; label: string; status: 'ready' | 'failed' | 'applied'; message: string };
export type AdminImport = {
  id: number; resource: string; revision: string; name: string; committed: boolean;
  counts: Record<AdminImportRow['status'], number>; rows: AdminImportRow[];
};
export type AdminImportDownload = { kind: 'template' | 'failures'; resource: string; id?: number };

function list<T>(input: unknown, cap: number, decode: (value: unknown) => T | null): T[] | null {
  if (!Array.isArray(input) || input.length > cap) return null;
  const entries = input.map(decode);
  return entries.every((entry): entry is T => entry !== null) ? entries : null;
}
const unique = <T>(items: T[], key: (item: T) => string | number) => new Set(items.map(key)).size === items.length;
function row(value: unknown): AdminRow | null {
  const { id, code, name, enabled, references, updatedAt } = record(value) ?? {};
  return deskId(id) && isAdminKey(code) && named(name) && typeof enabled === 'boolean' && count(references) && stamp(updatedAt)
    ? { id, code, name, enabled, references, updatedAt } : null;
}
export function decodeAdminResources(value: unknown) {
  const body = record(value);
  if (body?.type !== 'admin-resources') return null;
  const items = list<AdminResource>(body.items, 100, (input) => {
    const { key, group, label, summary, canCreate, canImport, operation } = record(input) ?? {};
    return isAdminKey(key) && isGroup(group) && group !== 'imports' && named(label) && text(summary)
      && typeof canCreate === 'boolean' && typeof canImport === 'boolean' && (operation === 'none' || operation === 'simulate' || operation === 'diagnose')
      ? { key, group, label, summary, canCreate, canImport, operation } : null;
  });
  return items && unique(items, ({ key }) => key) ? items : null;
}
export function decodeAdminFields(value: unknown, resource: string) {
  const body = record(value);
  if (body?.type !== 'admin-fields' || body.resource !== resource) return null;
  const items = list<AdminField>(body.fields, 30, (input) => {
    const { key, label, type, required, options: choices } = record(input) ?? {};
    const options = list<DeskChoice>(choices, 100, (raw) => {
      const { id, label } = record(raw) ?? {};
      return named(id) && named(label) ? { id, label } : null;
    });
    return isAdminFieldKey(key) && named(label) && (type === 'text' || type === 'long' || type === 'number' || type === 'choice')
      && typeof required === 'boolean' && options && (type === 'choice' || options.length === 0) && unique(options, ({ id }) => id)
      ? { key, label, type, required, options } : null;
  });
  return items && unique(items, ({ key }) => key) ? items : null;
}
export function decodeAdminList(value: unknown, resource: string, before?: number) {
  const body = record(value);
  if (body?.type !== 'admin-list' || body.resource !== resource) return null;
  const items = list(body.items, 30, row);
  if (!items || items.some(({ id }, index) => id >= (items[index - 1]?.id ?? before ?? 2_147_483_648))) return null;
  if (body.next !== null && (!deskId(body.next) || items.length !== 30 || items.at(-1)?.id !== body.next)) return null;
  return { items, next: body.next as number | null };
}
export function decodeAdminDetail(value: unknown, resource: string, id?: number) {
  const body = record(value);
  const item = row(value);
  if (body?.type !== 'admin-detail' || !item || body.resource !== resource || (id !== undefined && item.id !== id)
    || !isRevision(body.revision)) return null;
  const fields = record(body.fields);
  if (!fields || Object.keys(fields).length > 30 || !Object.entries(fields).every(([key, value]) => isAdminFieldKey(key) && text(value))) return null;
  const actions = list<Exclude<AdminAction, 'create'>>(body.actions, 4, (action) => isAdminAction(action) && action !== 'create' ? action : null);
  const history = list<AdminDetail['history'][number]>(body.history, 40, (raw) => {
    const { id, at, by, action } = record(raw) ?? {};
    return deskId(id) && stamp(at) && named(by) && named(action) ? { id, at, by, action } : null;
  });
  return actions && history && unique(actions, (action) => action) && unique(history, ({ id }) => id)
    ? { ...item, resource, revision: body.revision, fields: fields as AdminValues, actions, history } : null;
}
export function decodeAdminSimulation(value: unknown, expected: AdminSimulation): AdminSimulationResult | null {
  const body = record(value);
  if (body?.type !== 'admin-simulation' || body.resource !== expected.resource || body.id !== expected.id || !named(body.policy)
    || (body.responseAt !== null && !stamp(body.responseAt)) || (body.resolutionAt !== null && !stamp(body.resolutionAt))) return null;
  const actions = list(body.actions, 20, (input) => named(input) ? input : null);
  return actions ? { resource: expected.resource, id: expected.id, policy: body.policy, responseAt: body.responseAt,
    resolutionAt: body.resolutionAt, actions } : null;
}
export function decodeAdminDiagnostic(value: unknown, id: number): AdminDiagnostic | null {
  const body = record(value);
  if (body?.type !== 'admin-diagnostic' || body.id !== id || (body.outcome !== 'passed' && body.outcome !== 'failed')
    || !text(body.summary, 1000) || !stamp(body.at)) return null;
  return { id, outcome: body.outcome, summary: body.summary, at: body.at };
}
export function decodeAdminImport(value: unknown, expected: { resource?: string; id?: number }): AdminImport | null {
  const body = record(value);
  if (body?.type !== 'admin-import' || !isAdminKey(body.resource) || !deskId(body.id) || !isRevision(body.revision)
    || !named(body.name) || typeof body.committed !== 'boolean' || (expected.id !== undefined && body.id !== expected.id)
    || (expected.resource !== undefined && body.resource !== expected.resource)) return null;
  const counts = record(body.counts);
  if (!counts || !count(counts.ready) || !count(counts.failed) || !count(counts.applied)) return null;
  if (body.committed ? counts.ready > 0 : counts.applied > 0) return null;
  const rows = list<AdminImportRow>(body.rows, 100, (raw) => {
    const { line, code, label, status, message } = record(raw) ?? {};
    return deskId(line) && line >= 2 && text(code, 160) && text(label, 160) && (status === 'ready' || status === 'failed' || status === 'applied')
      && text(message, 500) ? { line, code, label, status, message } : null;
  });
  const totals = { ready: counts.ready, failed: counts.failed, applied: counts.applied };
  return rows && unique(rows, ({ line }) => line) && (Object.keys(totals) as AdminImportRow['status'][])
    .every((status) => rows.filter((row) => row.status === status).length <= totals[status])
    ? { id: body.id, name: body.name, resource: body.resource, revision: body.revision, committed: body.committed, counts: totals, rows } : null;
}
export function validateAdminFields(fields: AdminField[], values: AdminValues) {
  for (const field of fields) {
    const value = values[field.key]?.trim();
    if (!value && field.required) return 'Enter or select ' + field.label.toLowerCase() + '.';
    if (!value) continue;
    if (value.length > (field.type === 'long' ? 4096 : 160)) return field.label + ' is too long.';
    if (field.type === 'number' && !/^\d{1,8}(\.\d{1,2})?$/.test(value)) return 'Enter a valid number for ' + field.label.toLowerCase() + '.';
    if (field.type === 'choice' && !field.options.some(({ id }) => id === value)) return 'Choose an available ' + field.label.toLowerCase() + '.';
  }
  return '';
}
