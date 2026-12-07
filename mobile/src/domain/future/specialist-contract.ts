import { taskDay } from '../projects/project-schedule.ts';

export const specialistKinds = ['operational', 'customization', 'rfp', 'compliance', 'internal-feedback', 'client-feedback'] as const;
export type SpecialistKind = typeof specialistKinds[number];
export const specialistLabels: Record<SpecialistKind, string> = {
  operational: 'Operations', customization: 'Customization', rfp: 'RFP tasks', compliance: 'Compliance',
  'internal-feedback': 'Internal feedback', 'client-feedback': 'Client feedback',
};
export const specialistQueues = ['inbox', 'mine', 'closed', 'all'] as const;
export type SpecialistQueue = typeof specialistQueues[number];
export const specialistQueueLabels = ['Needs action', 'My records', 'Closed', 'All'];
export const specialistRoles = ['manager', 'team-lead', 'developer', 'alternate-developer', 'tester', 'reviewer'] as const;
export type SpecialistRole = typeof specialistRoles[number];
export const specialistRoleLabels = ['Manager', 'Team lead', 'Developer · Dev', 'Developer · Ishan', 'Tester', 'Reviewer'];

export const specialistActions = {
  assign: 'Assign', 'assign-lead': 'Assign team lead', reassign: 'Reassign', progress: 'Log progress',
  'request-date': 'Request revised dates', 'approve-date': 'Approve dates', 'return-date': 'Return date request',
  'submit-testing': 'Send to testing', 'return-test': 'Return to developer', 'pass-test': 'Pass testing',
  'mark-ready': 'Mark ready to deliver', deliver: 'Record delivery', close: 'Close', reopen: 'Reopen',
  'upload-sheet': 'Upload compliance sheet', 'submit-compliance': 'Submit compliance', 'return-compliance': 'Return compliance',
  'remove-compliance': 'Remove compliance entry', 'add-evidence': 'Add evidence',
  'follow-up': 'Record follow-up', 'submit-review': 'Send for review', 'return-review': 'Return for follow-up',
} as const;
export type SpecialistAction = keyof typeof specialistActions;
export type SpecialistContext = { id: number; projectId: number; taskId: number | null; project: string; customer: string; suite: string; tool: string };
export type SpecialistPerson = { id: number; label: string; role: string };
export type SpecialistAsset = { id: number; name: string; mimeType: string };
export type SpecialistRow = { id: number; kind: SpecialistKind; title: string; status: string; owner: string;
  reference: string; due: string; context: SpecialistContext };
export type SpecialistHistory = { id: number; action: SpecialistAction | 'create'; status: string; actor: string; at: string; note: string };
export type SpecialistActionOption = { action: SpecialistAction; note: 'none' | 'optional' | 'required'; dates: boolean; file: boolean; candidates: SpecialistPerson[] };
export type SpecialistDetail = SpecialistRow & {
  description: string; revision: string; fields: Record<string, string>; history: SpecialistHistory[];
  files: SpecialistAsset[]; actions: SpecialistActionOption[];
  proposed: { start: string; due: string; reason: string; by: string } | null;
};
export type SpecialistCreate = { kind: SpecialistKind; contextId: number; title: string; description: string;
  due?: string; fields: Record<string, string>; subjectId?: number; requestKey: string };
export type SpecialistChange = { kind: SpecialistKind; id: number; revision: string; action: SpecialistAction; requestKey: string;
  note?: string; candidateId?: number; start?: string; due?: string };
export const specialistFields = {
  operational: [['function', 'Function'], ['priority', 'Priority']],
  customization: [['module', 'Module'], ['priority', 'Priority']],
  rfp: [['rfpReference', 'RFP reference'], ['module', 'Module'], ['priority', 'Priority']],
  compliance: [['rfpReference', 'RFP reference'], ['requirement', 'Compliance requirement'], ['response', 'Compliance response']],
  'internal-feedback': [['rating', 'Performance rating'], ['suggestions', 'Suggestions']],
  'client-feedback': [['feedbackDate', 'Feedback date'], ['feedbackType', 'Feedback type'], ['impact', 'Impact assessment'],
    ['resolution', 'Resolution description'], ['clientResponse', 'Client response']],
} as const;

export const specialistCapability = (kind: SpecialistKind, action: 'read' | 'create') => `specialist.${kind}.${action}`;
export const canOpenSpecialist = (grants: readonly string[]) => specialistKinds.some((kind) => grants.includes(specialistCapability(kind, 'read')));
export const isSpecialistId = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
const label = (value: unknown, max = 500): value is string => typeof value === 'string' && value.length <= max;
const title = (value: unknown): value is string => label(value) && value.trim() !== '';
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const isAction = (value: unknown): value is SpecialistAction => typeof value === 'string' && Object.hasOwn(specialistActions, value);
export const validSpecialistDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && taskDay(value) !== null;
export const validComplianceFilename = (name: string) => /\.xlsx$/i.test(name);

function context(value: unknown): SpecialistContext | null {
  const { id, projectId, taskId, project, customer, suite, tool } = object(value) ?? {};
  return isSpecialistId(id) && isSpecialistId(projectId) && (taskId === null || isSpecialistId(taskId))
    && title(project) && title(customer) && title(suite) && title(tool) ? { id, projectId, taskId, project, customer, suite, tool } : null;
}

function row(value: unknown, kind: SpecialistKind): SpecialistRow | null {
  const entry = object(value);
  if (!entry) return null;
  const { id, title: name, status, owner, reference, due } = entry;
  const link = context(entry.context);
  return entry.kind === kind && isSpecialistId(id) && title(name) && title(status) && label(owner) && title(reference)
    && label(due, 10) && (!due || validSpecialistDate(due)) && link ? { id, kind, title: name, status, owner, reference, due, context: link } : null;
}

function decodeRows<T extends { id: number }>(value: unknown, limit: number, decode: (raw: unknown) => T | null) {
  if (!Array.isArray(value) || value.length > limit) return null;
  const entries: T[] = [];
  const seen = new Set<number>();
  for (const raw of value) {
    const entry = decode(raw);
    if (!entry || seen.has(entry.id)) return null;
    entries.push(entry);
    seen.add(entry.id);
  }
  return entries;
}

function person(value: unknown): SpecialistPerson | null {
  const { id, label, role } = object(value) ?? {};
  return isSpecialistId(id) && title(label) && title(role) ? { id, label, role } : null;
}

function asset(value: unknown): SpecialistAsset | null {
  const { id, name, mimeType } = object(value) ?? {};
  return isSpecialistId(id) && label(name, 160) && name === name.trim() && name !== '.' && name !== '..' && name.length > 0
    && !/[\\/:*?"<>|\x00-\x1f\x7f-\x9f]/.test(name) && label(mimeType, 100) && /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mimeType)
    ? { id, name, mimeType } : null;
}

export function decodeSpecialistList(value: unknown, kind: SpecialistKind, queue: SpecialistQueue, before?: number) {
  const body = object(value);
  if (body?.type !== 'specialist-list' || body.kind !== kind || body.queue !== queue) return null;
  const items = decodeRows(body.items, 30, (raw) => row(raw, kind));
  if (!items || items.some((item, index) => item.id >= (items[index - 1]?.id ?? before ?? 2_147_483_648))) return null;
  if (body.next !== null && (!isSpecialistId(body.next) || items.length !== 30 || body.next !== items.at(-1)?.id)) return null;
  const counts = object(body.counts);
  if (!counts || specialistQueues.some((key) => typeof counts[key] !== 'number' || !Number.isSafeInteger(counts[key]) || (counts[key] as number) < 0)) return null;
  return { items, next: body.next, counts: counts as Record<SpecialistQueue, number> };
}

export function decodeSpecialistOptions(value: unknown, kind: SpecialistKind) {
  const body = object(value);
  if (body?.type !== 'specialist-options' || body.kind !== kind) return null;
  const contexts = decodeRows(body.contexts, 30, context);
  const subjects = decodeRows(body.subjects, 100, person);
  return contexts && subjects ? { contexts, subjects } : null;
}

export function decodeSpecialistDetail(value: unknown, kind: SpecialistKind, id?: number): SpecialistDetail | null {
  const body = object(value);
  const item = row(body, kind);
  if (!body || body.type !== 'specialist-detail' || !item || (id !== undefined && item.id !== id)) return null;
  const { description, revision } = body;
  const fields = object(body.fields);
  if (!label(description, 16_384) || !label(revision) || !/^[A-Za-z0-9_-]{43}$/.test(revision)
    || !fields || Object.keys(fields).length > 24 || Object.entries(fields).some(([key, value]) => !title(key) || !label(value, 16_384))) return null;
  const files = decodeRows(body.files, 30, asset);
  const history = decodeRows<SpecialistHistory>(body.history, 30, (raw) => {
    const { id, action, actor, status, at, note } = object(raw) ?? {};
    return isSpecialistId(id) && (action === 'create' || isAction(action)) && title(actor) && title(status) && title(at) && label(note, 4096)
      ? { id, action, actor, status, at, note } : null;
  });
  if (!files || !history || !Array.isArray(body.actions) || body.actions.length > 20) return null;
  const actions: SpecialistActionOption[] = [];
  for (const raw of body.actions) {
    const { action, note, dates, file, candidates: rawCandidates } = object(raw) ?? {};
    const candidates = decodeRows(rawCandidates, 100, person);
    if (!isAction(action) || (note !== 'none' && note !== 'optional' && note !== 'required') || typeof dates !== 'boolean'
      || typeof file !== 'boolean' || !candidates || actions.some((option) => option.action === action)) return null;
    actions.push({ action, note, dates, file, candidates });
  }
  let proposed: SpecialistDetail['proposed'] = null;
  if (body.proposed !== null) {
    const { start, due, reason, by } = object(body.proposed) ?? {};
    if (!label(start, 10) || (!!start && !validSpecialistDate(start)) || !label(due, 10) || !validSpecialistDate(due)
      || !label(reason, 4096) || !reason.trim() || !title(by)) return null;
    proposed = { start, due, reason, by };
  }
  return { ...item, description, revision, fields: fields as Record<string, string>, history, files, actions, proposed };
}
