import { deskId, deskReference, type DeskChoice, type DeskFile } from '../helpdesk/helpdesk-contract.ts';
import { validKickoffFilename } from '../projects/kickoff-contract.ts';
import { salesRecord as record } from './sales-contract.ts';

export const serviceAccess = {
  catalog: 'service.catalog.read', personal: 'service.requests.read', create: 'service.requests.create',
  behalf: 'service.requests.on-behalf', approve: 'service.approvals.read', fulfill: 'service.fulfillment.read',
  outages: 'service.outages.read', manageOutages: 'service.outages.manage', inbox: 'service.inbox.read',
} as const;

export const serviceSections = {
  catalog: ['Request catalog', serviceAccess.catalog], personal: ['My requests', serviceAccess.personal],
  approvals: ['Approvals', serviceAccess.approve], fulfillment: ['Fulfillment', serviceAccess.fulfill],
  outages: ['Outages', serviceAccess.outages], inbox: ['Service updates', serviceAccess.inbox],
} as const;
export type ServiceSection = keyof typeof serviceSections;
export const canOpenServices = (caps: readonly string[]) => Object.values(serviceSections).some(([, grant]) => caps.includes(grant));

export const formKinds = ['catalog', 'software-access', 'software-release', 'transfer', 'business-id', 'smtp'] as const;
export type FormKind = typeof formKinds[number];
export type ServiceKind = FormKind | 'outage';
export const isFormKind = (value: unknown): value is FormKind => formKinds.includes(value as FormKind);
const isKind = (value: unknown): value is ServiceKind => value === 'outage' || isFormKind(value);

export const serviceRoles = {
  requester: 'Requester', manager: 'Manager', 'receiving-manager': 'Receiving manager', compliance: 'IT compliance',
  coordinator: 'Coordinator', support: 'Remote support', 'nt-admin': 'NT admin', 'mail-admin': 'Mail admin', gal: 'GAL team',
  peer: 'Unrelated requester',
} as const;
export type ServiceRole = keyof typeof serviceRoles;

export const serviceQueues = {
  all: 'All', approval: 'Awaiting approval', queued: 'Ready for work', working: 'In progress', returned: 'Needs changes',
  rejected: 'Rejected', fulfilled: 'Ready to confirm', closed: 'Closed', scheduled: 'Scheduled', active: 'Active', resolved: 'Resolved',
} as const;
export type ServiceQueue = keyof typeof serviceQueues;
export type ServiceState = Exclude<ServiceQueue, 'all'>;
export type ServiceLane = 'personal' | 'approvals' | 'fulfillment' | 'outages';
export const serviceLanes: ServiceLane[] = ['personal', 'approvals', 'fulfillment', 'outages'];

export const serviceActions = {
  approve: 'Approve', return: 'Return for changes', reject: 'Reject', resubmit: 'Edit and resubmit',
  assign: 'Assign', start: 'Start work', update: 'Post update', fulfill: 'Complete work',
  close: 'Confirm and close', reopen: 'Reopen', revise: 'Edit outage', activate: 'Mark active', resolve: 'Resolve outage',
} as const;
export type ServiceAction = keyof typeof serviceActions;
export type ServiceTarget = { kind: ServiceKind; id: number };

export type CatalogItem = { id: string; kind: FormKind; name: string; summary: string };
export type ServiceField = {
  key: string; label: string; type: 'text' | 'multiline' | 'number' | 'date' | 'choice'; required: boolean;
  options: DeskChoice[]; when?: { key: string; value: string };
};
export type RequesterContext = { label: string; department: string; site: string; contact: string };
export type ServiceForm = {
  kind: ServiceKind; catalogId: string; label: string; requester: RequesterContext | null; requesters: DeskChoice[];
  fields: ServiceField[]; canAttach: boolean;
};
export type ServiceChoice = { action: ServiceAction; note: 'none' | 'optional' | 'required'; file: boolean; people: DeskChoice[] };
export type ServiceValues = Record<string, string>;
export type ServiceRow = ServiceTarget & {
  reference: string; title: string; status: string; state: ServiceState; stage: string;
  requester: string; assignedTo: string; updatedAt: string; affected: boolean;
};
export type ServiceEvent = { id: number; label: string; actor: string; at: string; note: string; channel: DeskFile['channel'] };
export type ServiceImpact = { id: number; reference: string; title: string; status: string };
export type ServiceDetail = ServiceRow & {
  catalogId: string; revision: string; description: string; requesterId: string; reportedBy: string;
  fields: { key: string; label: string; value: string }[]; editable: ServiceValues;
  actions: ServiceChoice[]; files: DeskFile[]; outage: ServiceImpact | null; incident: string;
  route: { label: string; state: 'complete' | 'current' | 'pending' }[];
};
export type ServiceNotice = { id: number; title: string; message: string; at: string; read: boolean; target: ServiceTarget };
export type ServiceFilePick = { uri: string; name: string; mimeType: string };
export type ServiceSubmission = {
  kind: ServiceKind; catalogId: string; title: string; description: string; requesterId?: string;
  values: ServiceValues; requestKey: string;
};
export type ServiceWrite = ServiceTarget & {
  action: ServiceAction; revision: string; requestKey: string; note?: string; candidateId?: string;
  title?: string; description?: string; values?: ServiceValues;
};

const has = (table: object, value: unknown) => typeof value === 'string' && Object.hasOwn(table, value);
export const isServiceAction = (value: unknown): value is ServiceAction => has(serviceActions, value);
export const isServiceQueue = (value: unknown): value is ServiceQueue => has(serviceQueues, value);
export const isServiceRole = (value: unknown): value is ServiceRole => has(serviceRoles, value);
export const serviceKey = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-zA-Z0-9_-]{0,63}$/.test(value);
const text = (value: unknown, size = 4096): value is string => typeof value === 'string' && value.length <= size;
const named = (value: unknown): value is string => text(value, 300) && !!value.trim();
const channel = (value: unknown): value is DeskFile['channel'] => value === 'public' || value === 'staff';
const stamp = (value: unknown): value is string => text(value, 40) && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
export const validServiceDate = (value: string) => /^\d{4}-\d\d-\d\d$/.test(value) && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString().slice(0, 10) === value;

function list<T>(value: unknown, limit: number, convert: (input: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const items = value.map(convert);
  return items.every((item): item is T => item !== null) ? items : null;
}
function unique<T>(items: T[], key: (item: T) => string | number) {
  return new Set(items.map(key)).size === items.length;
}
function page<T extends { id: number }>(items: T[] | null, next: unknown, before?: number) {
  if (!items || items.some(({ id }, index) => id >= (items[index - 1]?.id ?? before ?? 2_147_483_648))) return null;
  if (next !== null && (!deskId(next) || items.length !== 30 || next !== items.at(-1)?.id)) return null;
  return { items, next };
}
function choice(value: unknown): DeskChoice | null {
  const { id, label } = record(value) ?? {};
  return named(id) && named(label) ? { id, label } : null;
}
function file(value: unknown): DeskFile | null {
  const input = record(value) ?? {};
  return deskId(input.id) && text(input.name, 160) && validKickoffFilename(input.name) && text(input.mimeType, 100)
    && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(input.mimeType) && channel(input.channel)
    ? { id: input.id, name: input.name, mimeType: input.mimeType, channel: input.channel } : null;
}
function target(value: unknown): ServiceTarget | null {
  const { kind, id } = record(value) ?? {};
  return isKind(kind) && deskId(id) ? { kind, id } : null;
}
function row(value: unknown): ServiceRow | null {
  const entry = target(value);
  const { reference, title, status, state, stage, requester, assignedTo, updatedAt, affected } = record(value) ?? {};
  const outageState = state === 'scheduled' || state === 'active' || state === 'resolved';
  return entry && deskReference(reference) && named(title) && named(status) && isServiceQueue(state) && state !== 'all'
    && (entry.kind === 'outage') === outageState && named(stage) && text(requester, 300) && text(assignedTo, 300)
    && stamp(updatedAt) && typeof affected === 'boolean'
    ? { ...entry, reference, title, status, state, stage, requester, assignedTo, updatedAt, affected } : null;
}
export function decodeServiceCatalog(value: unknown) {
  const body = record(value);
  if (body?.type !== 'service-catalog') return null;
  const items = list<CatalogItem>(body.items, 80, (input) => {
    const { id, kind, name, summary } = record(input) ?? {};
    return serviceKey(id) && isFormKind(kind) && named(name) && text(summary) ? { id, kind, name, summary } : null;
  });
  return items && unique(items, ({ id }) => id) ? items : null;
}
function schemaField(value: unknown): ServiceField | null {
  const { key, label, type, required, options: rawOptions, when: rawWhen } = record(value) ?? {};
  if (!serviceKey(key) || !named(label) || typeof required !== 'boolean'
    || (type !== 'text' && type !== 'multiline' && type !== 'number' && type !== 'date' && type !== 'choice')) return null;
  const options = list(rawOptions, 60, choice);
  if (!options || (type !== 'choice' && options.length > 0) || !unique(options, ({ id }) => id)) return null;
  if (rawWhen === undefined) return { key, label, type, required, options };
  const when = record(rawWhen);
  return serviceKey(when?.key) && named(when?.value)
    ? { key, label, type, required, options, when: { key: when.key, value: when.value } } : null;
}
export function decodeServiceForm(value: unknown, catalogId: string): ServiceForm | null {
  const body = record(value);
  if (body?.type !== 'service-form' || body.catalogId !== catalogId || !isKind(body.kind) || !named(body.label) || typeof body.canAttach !== 'boolean') return null;
  const fields = list(body.fields, 30, schemaField);
  const requesters = list(body.requesters, 60, choice);
  if (!fields || !requesters || !unique(fields, ({ key }) => key) || !unique(requesters, ({ id }) => id)) return null;
  if (fields.some(({ when }, index) => when && !fields.slice(0, index).some((parent) =>
    parent.key === when.key && parent.type === 'choice' && parent.options.some(({ id }) => id === when.value)))) return null;
  const requester = record(body.requester);
  if (body.kind !== 'outage' && (!requester || !named(requester.label) || !text(requester.department, 300)
    || !text(requester.site, 300) || !text(requester.contact, 300))) return null;
  return { kind: body.kind, catalogId, label: body.label, fields, requesters, canAttach: body.canAttach,
    requester: requester ? requester as RequesterContext : null };
}
export function visibleServiceFields(fields: ServiceField[], values: ServiceValues) {
  const visible: ServiceField[] = [];
  for (const field of fields) {
    if (!field.when || (values[field.when.key] === field.when.value && visible.some(({ key }) => key === field.when!.key))) visible.push(field);
  }
  return visible;
}
export function serviceInputProblem(fields: ServiceField[], values: ServiceValues): string | null {
  for (const { key, label, required, type, options } of visibleServiceFields(fields, values)) {
    const value = values[key]?.trim();
    if (required && !value) return 'Enter or select ' + label.toLowerCase() + '.';
    if (!value) continue;
    if (value.length > (type === 'multiline' ? 4096 : 300)) return label + ' is too long.';
    if (type === 'choice' && !options.some(({ id }) => id === value)) return 'Choose an available ' + label.toLowerCase() + '.';
    if (type === 'date' && !validServiceDate(value)) return 'Enter ' + label.toLowerCase() + ' as YYYY-MM-DD.';
    if (type === 'number' && (!/^\d{1,8}$/.test(value) || Number(value) < 1)) return 'Enter a positive number for ' + label.toLowerCase() + '.';
  }
  return null;
}
export function decodeServices(value: unknown, lane: ServiceLane, queue: ServiceQueue, before?: number) {
  const body = record(value);
  if (body?.type !== 'service-list' || body.lane !== lane || body.queue !== queue) return null;
  const data = page(list(body.items, 30, row), body.next, before);
  return data && data.items.every(({ kind }) => (kind === 'outage') === (lane === 'outages')) ? data : null;
}
export function decodeService(value: unknown, expected: { kind: ServiceKind; id?: number; catalogId?: string }): ServiceDetail | null {
  const body = record(value);
  const entry = row(value);
  if (body?.type !== 'service-detail' || !entry || entry.kind !== expected.kind || (expected.id !== undefined && entry.id !== expected.id)) return null;
  const { catalogId, revision, description, requesterId, reportedBy, incident } = body;
  if (!serviceKey(catalogId) || (expected.catalogId !== undefined && catalogId !== expected.catalogId)
    || typeof revision !== 'string' || !/^[a-z0-9_-]{43}$/i.test(revision) || !text(description)
    || !text(requesterId, 120) || !named(reportedBy) || (incident !== '' && !deskReference(incident))) return null;
  const fields = list<ServiceDetail['fields'][number]>(body.fields, 30, (input) => {
    const { key, label, value } = record(input) ?? {};
    return serviceKey(key) && named(label) && text(value) ? { key, label, value } : null;
  });
  const editable = record(body.editable);
  const route = list<ServiceDetail['route'][number]>(body.route, 12, (input) => {
    const { label, state } = record(input) ?? {};
    return named(label) && (state === 'complete' || state === 'current' || state === 'pending') ? { label, state } : null;
  });
  const files = list(body.files, 40, file);
  const actions = list<ServiceChoice>(body.actions, 12, (input) => {
    const { action, note, file, people: rawPeople } = record(input) ?? {};
    const people = list(rawPeople, 60, choice);
    return isServiceAction(action) && (note === 'none' || note === 'optional' || note === 'required') && typeof file === 'boolean'
      && people && unique(people, ({ id }) => id) ? { action, note, file, people } : null;
  });
  if (!fields || !editable || Object.keys(editable).length > 30 || !Object.entries(editable).every(([key, value]) => serviceKey(key) && text(value))
    || !route || !files || !actions || !unique(fields, ({ key }) => key) || !unique(files, ({ id }) => id) || !unique(actions, ({ action }) => action)) return null;
  const linked = record(body.outage);
  const outage = linked && deskId(linked.id) && deskReference(linked.reference) && named(linked.title) && named(linked.status)
    ? { id: linked.id, reference: linked.reference, title: linked.title, status: linked.status } : null;
  if (!outage && body.outage !== null) return null;
  return { ...entry, catalogId, revision, description, requesterId, reportedBy, incident, fields, editable: editable as ServiceValues,
    route, actions, files, outage };
}
export function decodeServiceEvents(value: unknown, expected: ServiceTarget, before?: number) {
  const body = record(value);
  if (body?.type !== 'service-events' || body.kind !== expected.kind || body.id !== expected.id) return null;
  return page(list<ServiceEvent>(body.items, 30, (input) => {
    const { id, label, actor, at, note, channel: audience } = record(input) ?? {};
    return deskId(id) && named(label) && named(actor) && stamp(at) && text(note) && channel(audience)
      ? { id, label, actor, at, note, channel: audience } : null;
  }), body.next, before);
}
export function decodeServiceInbox(value: unknown, before?: number) {
  const body = record(value);
  if (body?.type !== 'service-inbox' || !Number.isSafeInteger(body.unread) || Number(body.unread) < 0) return null;
  const data = page(list<ServiceNotice>(body.items, 30, (input) => {
    const { id, title, message, at, read, target: entry } = record(input) ?? {};
    const link = target(entry);
    return deskId(id) && named(title) && text(message) && stamp(at) && typeof read === 'boolean' && link
      ? { id, title, message, at, read, target: link } : null;
  }), body.next, before);
  return data ? { ...data, unread: Number(body.unread) } : null;
}
