import { validKickoffFilename } from '../projects/kickoff-contract.ts';
import { salesRecord } from '../future/sales-contract.ts';

export const helpdeskAccess = {
  incidents: 'helpdesk.incidents.read', create: 'helpdesk.incidents.create', behalf: 'helpdesk.incidents.on-behalf',
  staff: 'helpdesk.staff', vip: 'helpdesk.vip', problems: 'helpdesk.problems.read', problemCreate: 'helpdesk.problems.create',
  inbox: 'helpdesk.inbox', knowledge: 'helpdesk.knowledge', assets: 'helpdesk.assets',
} as const;
export const deskSectionCapabilities = {
  personal: helpdeskAccess.incidents, staff: helpdeskAccess.staff, vip: helpdeskAccess.vip, problems: helpdeskAccess.problems,
  inbox: helpdeskAccess.inbox, knowledge: helpdeskAccess.knowledge, assets: helpdeskAccess.assets,
} as const;
export type DeskSection = keyof typeof deskSectionCapabilities;
export const deskSectionLabels: Record<DeskSection, string> = {
  personal: 'My tickets', staff: 'Staff queues', vip: 'VIP', problems: 'Problems', inbox: 'Inbox', knowledge: 'Self-help', assets: 'Assets',
};
export const canOpenHelpdesk = (caps: readonly string[]) => Object.values(deskSectionCapabilities).some((cap) => caps.includes(cap));

export function parseDeskTimestamp(value: string): Date | null {
  const local = /^(\d{2})-(\d{2})-(\d{4})(?:[ T](\d{2}):(\d{2}):(\d{2}))?$/.exec(value.trim());
  if (local) {
    const [, dayText, monthText, yearText, hourText = '0', minuteText = '0', secondText = '0'] = local;
    const day = Number(dayText);
    const month = Number(monthText);
    const year = Number(yearText);
    const hour = Number(hourText);
    const minute = Number(minuteText);
    const second = Number(secondText);
    const date = new Date(0);
    date.setFullYear(year, month - 1, day);
    date.setHours(hour, minute, second, 0);
    return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
      && date.getHours() === hour && date.getMinutes() === minute && date.getSeconds() === second ? date : null;
  }
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? date : null;
}

export const helpdeskRoles = ['requester', 'coordinator', 'engineer', 'vip-engineer', 'other-requester'] as const;
export const helpdeskRoleLabels = ['Requester', 'Coordinator', 'Engineer', 'VIP engineer', 'Another requester'];
export type HelpdeskRole = typeof helpdeskRoles[number];
export const helpdeskKinds = ['incident', 'problem'] as const;
export type TicketKind = typeof helpdeskKinds[number];
export const helpdeskLanes = ['personal', 'staff', 'vip', 'problems'] as const;
export type TicketLane = typeof helpdeskLanes[number];
export const helpdeskQueues = [
  'all', 'open', 'intake', 'assigned', 'working', 'hold', 'transfer', 'escalated', 'resolved', 'closed', 'unassigned-closed', 'rejected',
] as const;
export type TicketQueue = typeof helpdeskQueues[number];
export const queueLabels: Record<TicketQueue, string> = {
  all: 'All', open: 'Open', intake: 'Intake', assigned: 'Assigned', working: 'In progress', hold: 'On hold',
  transfer: 'Reassignment', escalated: 'Escalated', resolved: 'Resolved', closed: 'Closed', 'unassigned-closed': 'Closed at intake', rejected: 'Rejected',
};
export const ticketActions = {
  reply: 'Reply', assign: 'Assign', reassign: 'Reassign', accept: 'Accept assignment', 'work-note': 'Add work note',
  hold: 'Place on hold', resume: 'Resume work', 'request-reassignment': 'Request reassignment', escalate: 'Escalate',
  resolve: 'Resolve incident', 'confirm-close': 'Confirm resolution', close: 'Close ticket', reopen: 'Reopen',
  'close-unassigned': 'Close without assignment', reject: 'Reject intake',
  'record-rca': 'Record root cause', 'record-fix': 'Record fix and workaround', 'resolve-problem': 'Resolve problem',
  'link-incident': 'Link incident', 'unlink-incident': 'Unlink incident',
} as const;
export type TicketAction = keyof typeof ticketActions;
export const ticketStates = [
  'new', 'assigned', 'working', 'hold', 'transfer', 'resolved', 'closed', 'reopened', 'unassigned-closed', 'rejected',
  'rca', 'fix',
] as const;
export type TicketState = typeof ticketStates[number];
export const stateLabels: Record<TicketState, string> = {
  new: 'New', assigned: 'Assigned', working: 'In progress', hold: 'On hold', transfer: 'Awaiting reassignment', resolved: 'Resolved',
  closed: 'Closed', reopened: 'Reopened', 'unassigned-closed': 'Closed without assignment', rejected: 'Rejected',
  rca: 'Root cause analysis', fix: 'Fix in progress',
};
export type TicketTarget = { kind: TicketKind; id: number } | { kind: TicketKind; reference: string };
export type DeskChoice = { id: string; label: string };
export type DeskGroup = { id: string; label: string; children: DeskChoice[] };
export type DeskCategory = DeskChoice & { subcategories: DeskGroup[] };
export type DeskAsset = DeskChoice & { code: string; category: string; location: string; status: string };
export type DeskOptions = {
  subjects: DeskChoice[]; categories: DeskCategory[]; priorities: DeskGroup[];
  requesters: DeskChoice[]; assets: DeskAsset[];
};
export type TicketCreate = {
  kind: TicketKind; subject: string; description: string; subjectId?: string; categoryId: string; subcategoryId?: string;
  classificationId?: string; priorityId: string; severityId: string; requesterId?: string; assetId?: string; requestKey: string;
};
export type TicketWrite = {
  kind: TicketKind; id: number; revision: string; action: TicketAction; requestKey: string; note?: string;
  candidateId?: string; incidentId?: number; workaround?: string;
};
export type DeskFile = { id: number; name: string; mimeType: string; channel: 'public' | 'staff' };
export type DeskPickedFile = { uri: string; name: string; mimeType: string };
export type TicketRow = {
  id: number; kind: TicketKind; reference: string; subject: string; status: string; state: TicketState;
  requester: string; assignedTo: string; priority: string; vip: boolean; escalated: boolean; updatedAt: string;
};
export type TicketLink = Pick<TicketRow, 'id' | 'kind' | 'reference' | 'subject' | 'status'>;
export type DeskAction = {
  action: TicketAction; note: 'none' | 'required' | 'optional'; file: boolean;
  people: DeskChoice[]; incidents: TicketLink[];
};
export const slaFields = [
  ['createdAt', 'Raised'], ['assignedAt', 'Assigned'], ['acceptedAt', 'Accepted'], ['respondBy', 'Respond by'],
  ['resolveBy', 'Resolve by'], ['holdSince', 'Held since'], ['escalatedAt', 'Escalated'], ['resolvedAt', 'Resolved'], ['closedAt', 'Closed'],
] as const;
export type DeskSla = { policy: string; state: string; times: Record<typeof slaFields[number][0], string> };
export type TicketDetail = TicketRow & {
  revision: string; description: string; category: string; subcategory: string; classification: string; severity: string;
  reportedBy: string; asset: DeskAsset | null; actions: DeskAction[]; files: DeskFile[]; linked: TicketLink[];
  sla: DeskSla | null; cause: string; fix: string; workaround: string; resolution: string;
};
export type TicketEvent = {
  id: number; action: string; at: string; actor: string; note: string; status: string; channel: 'public' | 'staff';
};
export type DeskNotice = {
  id: number; at: string; title: string; message: string; read: boolean; target: TicketLink;
};
export type DeskChannels = { email: boolean; push: boolean; available: { email: boolean; push: boolean } };
export type KnowledgeRow = { id: number; title: string; summary: string; category: string };
export type KnowledgeArticle = KnowledgeRow & { steps: string[]; files: DeskFile[] };

export function deskId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}
export const deskReference = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-z0-9][a-z0-9_./-]{0,79}$/i.test(value);
export const deskKind = (value: unknown): value is TicketKind => helpdeskKinds.includes(value as TicketKind);
export const deskAction = (value: unknown): value is TicketAction => typeof value === 'string' && Object.hasOwn(ticketActions, value);
const label = (value: unknown, cap = 500): value is string => typeof value === 'string' && value.length <= cap;
const named = (value: unknown): value is string => label(value) && !!value.trim();
const revision = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_-]{43}$/i.test(value);
const publicOrStaff = (value: unknown): value is DeskFile['channel'] => value === 'public' || value === 'staff';

function list<T>(input: unknown, cap: number, map: (value: unknown) => T | null): T[] | null {
  if (!Array.isArray(input) || input.length > cap) return null;
  const items: T[] = [];
  for (const raw of input) {
    const entry = map(raw);
    if (!entry) return null;
    items.push(entry);
  }
  return items;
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
  const { id, label } = salesRecord(value) ?? {};
  return named(id) && named(label) ? { id, label } : null;
}
function group(value: unknown): DeskGroup | null {
  const base = choice(value);
  const children = list(salesRecord(value)?.children, 50, choice);
  return base && children && unique(children, ({ id }) => id) ? { ...base, children } : null;
}
function asset(value: unknown): DeskAsset | null {
  const base = choice(value);
  const { code, category, location, status } = salesRecord(value) ?? {};
  return base && named(code) && named(category) && label(location) && named(status) ? { ...base, code, category, location, status } : null;
}
function link(value: unknown): TicketLink | null {
  const { id, kind, reference, subject, status } = salesRecord(value) ?? {};
  return deskId(id) && deskKind(kind) && deskReference(reference) && named(subject) && named(status) ? { id, kind, reference, subject, status } : null;
}
function row(value: unknown): TicketRow | null {
  const base = link(value);
  const { requester, assignedTo, priority, vip, escalated, updatedAt, state } = salesRecord(value) ?? {};
  return base && named(requester) && label(assignedTo) && named(priority) && named(updatedAt) && typeof vip === 'boolean'
    && typeof escalated === 'boolean' && ticketStates.includes(state as TicketState)
    ? { ...base, requester, assignedTo, priority, vip, escalated, updatedAt, state: state as TicketState } : null;
}
function file(value: unknown): DeskFile | null {
  const { id, name, mimeType, channel } = salesRecord(value) ?? {};
  return deskId(id) && label(name, 160) && validKickoffFilename(name) && label(mimeType, 100)
    && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType) && publicOrStaff(channel) ? { id, name, mimeType, channel } : null;
}

export function decodeDeskOptions(value: unknown): DeskOptions | null {
  const body = salesRecord(value);
  if (body?.type !== 'desk-options') return null;
  const subjects = list(body.subjects, 60, choice);
  const priorities = list(body.priorities, 30, group);
  const requesters = list(body.requesters, 60, choice);
  const assets = list(body.assets, 60, asset);
  const categories = list<DeskCategory>(body.categories, 60, (value) => {
    const base = choice(value);
    const subcategories = list(salesRecord(value)?.subcategories, 40, group);
    return base && subcategories && unique(subcategories, ({ id }) => id) ? { ...base, subcategories } : null;
  });
  if (!subjects || !priorities || !requesters || !assets || !categories
    || [subjects, priorities, requesters, assets, categories].some((items) => !unique(items, ({ id }) => id))) return null;
  return { subjects, priorities, requesters, assets, categories };
}
export function decodeTickets(value: unknown, lane: TicketLane, queue: TicketQueue, before?: number) {
  const body = salesRecord(value);
  if (body?.type !== 'ticket-list' || body.lane !== lane || body.queue !== queue) return null;
  const data = page(list(body.items, 30, row), body.next, before);
  const counts = salesRecord(body.counts);
  if (!data || data.items.some((item) => lane === 'problems' ? item.kind !== 'problem'
    : item.kind !== 'incident' || (lane === 'vip' && !item.vip) || (lane === 'staff' && item.vip))
    || !counts || helpdeskQueues.some((key) => !Number.isSafeInteger(counts[key]) || Number(counts[key]) < 0)) return null;
  return { ...data, counts: counts as Record<TicketQueue, number> };
}
export function decodeTicket(value: unknown, expected: Partial<TicketTarget> & { kind: TicketKind }): TicketDetail | null {
  const body = salesRecord(value);
  const item = row(value);
  if (!item || body?.type !== 'ticket-detail' || item.kind !== expected.kind ||
    ('id' in expected && expected.id !== item.id) || ('reference' in expected && expected.reference !== item.reference)) return null;
  const { revision: token, description, category, subcategory, classification, severity, reportedBy, cause, fix, workaround, resolution } = body;
  const selectedAsset = asset(body.asset);
  const files = list(body.files, 40, file);
  const linked = list(body.linked, 50, link);
  let sla: DeskSla | null = null;
  if (body.sla !== null) {
    const { policy, state, times } = salesRecord(body.sla) ?? {};
    const entries = salesRecord(times);
    if (!named(policy) || !named(state) || !entries || slaFields.some(([key]) => !label(entries[key], 40))) return null;
    sla = { policy, state, times: entries as DeskSla['times'] };
  }
  const actions = list<DeskAction>(body.actions, 24, (value) => {
    const { action, note, file, people: roster, incidents: links } = salesRecord(value) ?? {};
    const people = list(roster, 70, choice);
    const incidents = list(links, 50, link);
    return deskAction(action) && (note === 'none' || note === 'required' || note === 'optional') && typeof file === 'boolean'
      && people && incidents && unique(people, ({ id }) => id) && unique(incidents, ({ id }) => id) && incidents.every(({ kind }) => kind === 'incident')
      ? { action, note, file, people, incidents } : null;
  });
  if (!revision(token) || !label(description, 16_384) || !named(category) || !label(subcategory) || !label(classification)
    || !named(severity) || !named(reportedBy) || !label(cause, 4096) || !label(fix, 4096) || !label(workaround, 4096) || !label(resolution, 4096)
    || (body.asset !== null && !selectedAsset) || !files || !linked || !actions || !unique(files, ({ id }) => id)
    || !unique(linked, ({ id, kind }) => kind + ':' + id) || !unique(actions, ({ action }) => action)) return null;
  return { ...item, revision: token, description, category, subcategory, classification, severity, reportedBy, asset: selectedAsset,
    actions, files, linked, sla, cause, fix, workaround, resolution };
}
export function decodeTicketEvents(value: unknown, id: number, kind: TicketKind, feed: 'conversation' | 'history', before?: number) {
  const body = salesRecord(value);
  if (body?.type !== 'ticket-events' || body.id !== id || body.kind !== kind || body.feed !== feed) return null;
  return page(list<TicketEvent>(body.items, 30, (raw) => {
    const { id, action, at, actor, note, status, channel } = salesRecord(raw) ?? {};
    return deskId(id) && named(action) && named(at) && named(actor) && label(note, 4096) && named(status)
      && publicOrStaff(channel) && (feed !== 'conversation' || channel === 'public') ? { id, action, at, actor, note, status, channel } : null;
  }), body.next, before);
}
export function decodeDeskInbox(value: unknown, before?: number) {
  const body = salesRecord(value);
  if (body?.type !== 'desk-inbox' || typeof body.unread !== 'number' || !Number.isSafeInteger(body.unread) || body.unread < 0) return null;
  const data = page(list<DeskNotice>(body.items, 30, (raw) => {
    const { id, at, title, message, read, target } = salesRecord(raw) ?? {};
    const ticket = link(target);
    return deskId(id) && named(at) && named(title) && label(message, 4096) && typeof read === 'boolean' && ticket
      ? { id, at, title, message, read, target: ticket } : null;
  }), body.next, before);
  return data ? { ...data, unread: body.unread } : null;
}
export function decodeDeskChannels(value: unknown): DeskChannels | null {
  const body = salesRecord(value);
  const available = salesRecord(body?.available);
  return body?.type === 'desk-channels' && available && typeof available.email === 'boolean' && typeof available.push === 'boolean'
    && typeof body.email === 'boolean' && typeof body.push === 'boolean'
    ? { email: body.email, push: body.push, available: { email: available.email, push: available.push } } : null;
}
function knowledge(value: unknown): KnowledgeRow | null {
  const { id, title, summary, category } = salesRecord(value) ?? {};
  return deskId(id) && named(title) && label(summary, 4096) && named(category) ? { id, title, summary, category } : null;
}
export function decodeKnowledgeList(value: unknown, before?: number) {
  const body = salesRecord(value);
  return body?.type === 'desk-knowledge' ? page(list(body.items, 30, knowledge), body.next, before) : null;
}
export function decodeKnowledgeArticle(value: unknown, id: number): KnowledgeArticle | null {
  const body = salesRecord(value);
  const entry = knowledge(value);
  if (body?.type !== 'desk-article' || !entry || entry.id !== id) return null;
  const steps = list(body.steps, 30, (raw) => label(raw, 4096) && raw.trim() ? raw : null);
  const files = list(body.files, 20, file);
  return steps && files && unique(files, ({ id }) => id) ? { ...entry, steps, files } : null;
}
export function decodeDeskAssets(value: unknown) {
  const body = salesRecord(value);
  const assets = body?.type === 'desk-assets' ? list(body.items, 60, asset) : null;
  return assets && unique(assets, ({ id }) => id) ? assets : null;
}
