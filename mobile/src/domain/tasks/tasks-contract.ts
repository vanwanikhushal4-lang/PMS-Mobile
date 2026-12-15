import { isCatalogCursor } from '../common/parsers.ts';
import type { TaskCompletion } from './completion-contract';

export type AssignedTask = {
  id: number; module: string; status: string; customer: string; suite: string; tool: string;
  description: string; lead: string; developer: string; assigner: string; start: string; due: string;
  workLog: boolean; dateAccess: boolean; dateApproval: string; reassignable: boolean;
  reference: string; priority: string; weight: string; function: string; responsibility: string;
  dateReview: DateReview | null; assignedAt: string; manager?: string; remark?: string;
  project?: { id: number; name: string };
  dueAt?: string;
  completion?: TaskCompletion;
};
export type AssignedTaskPage = { items: AssignedTask[]; next: number | null };
export type WorkLog = {
  taskId: number; items: WorkLogEntry[];
  hasMore: boolean; date: string; completed: boolean; loggedToday: boolean; next?: number | null;
  reviewPending?: boolean;
};
export type WorkLogEntry = { id: number; date: string; note: string; status: string; author: string;
  actions?: { revision: string; edit: boolean; remove: boolean } };
export type DateQueue = 'mine' | 'team' | 'review';
export type DateApproval = { id: number; revision: string };
export type DateProposal = DateApproval & { start: string; due: string; reason: string };
type DateReview = { revision: string; start: string; due: string; reason: string; canApprove: boolean };
export type TaskAssignee = { key: string; name: string; role: string; lead: string; manager: string };
export type TaskContext = { customer: string; suite: string; tool: string };
export type TaskAssignees = { id: number | null; revision: string | null; items: TaskAssignee[]; hasMore: boolean; context: TaskContext | null; next?: string };
export type StandaloneTask = { context: TaskContext; function: string; responsibility: string };
export type TaskTransfer = { id: number; revision: string; candidate: string; projectId?: number };
export type TaskDraft = {
  module: string; description: string; start: string; due: string; priority: string; weight: string; candidate: string; requestKey: string;
  dueAt?: string;
};
export type DaywiseDraft = Omit<TaskDraft, 'requestKey'>;
export type MainTaskDraft = Omit<DaywiseDraft, 'priority' | 'weight'> & { remark: string; requestKey: string };
export type TaskDates = {
  taskId: number; start: string; due: string; approval: string; requestedStart: string; requestedDue: string; reason: string;
  revision: string | null; scheduleRevision: string | null; requestMode: 'due' | 'schedule' | 'none'; canApprove: boolean; hasMore: boolean;
  history: { id: number; start: string; due: string; revisedStart: string; revisedDue: string; approvedAt: string; by: string; reason: string;
    requestedBy?: string; requestedAt?: string }[];
  historyNext?: number | null;
};

export function canReadDirectReports(role: string, capabilities: readonly string[]) {
  const normalized = role.trim().toLowerCase().replace(/[_-]+/g, ' ');
  return capabilities.includes('users.direct-reports.read') || [
    'md', 'admin', 'project manager', 'project head', 'head projects', 'reporting manager',
    'manager', 'team lead', 'team leader',
  ].includes(normalized);
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function id(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}
function label(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 500;
}
function revisionToken(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);
}
function decodeDateReview(value: unknown): DateReview | null {
  const row = object(value);
  if (!row) return null;
  const { start, due, reason, revision, canApprove } = row;
  return label(start) && label(due) && label(reason) && revisionToken(revision) && typeof canApprove === 'boolean'
    ? { start, due, reason, revision, canApprove } : null;
}

export function decodeAssignedTasks(value: unknown): AssignedTaskPage | null {
  const body = object(value);
  if (body?.kind !== 'assigned-tasks' || !Array.isArray(body.items) || body.items.length > 30) return null;
  const items: AssignedTask[] = [];
  for (const raw of body.items as unknown[]) {
    const row = object(raw);
    if (!row) return null;
    const { id: number, module, status, customer, suite, tool, description, lead, developer, assigner, start, due,
      workLog = false, dateAccess = false, dateApproval = '', reassignable = false, reference = '', priority = '', weight = '',
      function: functionName = '', responsibility = '', assignedAt = '', manager, remark } = row;
    const previous = items.at(-1);
    if (!id(number) || (previous && number >= previous.id) || !label(module) || !label(status) || !label(customer)
      || !label(suite) || !label(tool) || typeof description !== 'string' || description.length > 16_384
      || !label(lead) || !label(developer) || !label(assigner) || !label(start) || !label(due) || typeof workLog !== 'boolean'
      || typeof dateAccess !== 'boolean' || !label(dateApproval) || typeof reassignable !== 'boolean'
      || !label(reference) || !label(priority) || !label(weight) || !label(functionName) || !label(responsibility) || !label(assignedAt)
      || (manager !== undefined && !label(manager)) || (remark !== undefined && (typeof remark !== 'string' || remark.length > 16_384))) return null;
    const dateReview = decodeDateReview(row.dateReview);
    if (row.dateReview !== undefined && row.dateReview !== null && (!dateReview || !dateAccess)) return null;
    items.push({ id: number, module, status, customer, suite, tool, description, lead, developer, assigner, start, due,
      workLog, dateAccess, dateApproval, reassignable, reference, priority, weight, function: functionName, responsibility, dateReview, assignedAt,
      ...(manager === undefined ? {} : { manager }), ...(remark === undefined ? {} : { remark }) });
  }
  const next = body.next;
  if (next !== null && (!id(next) || items.length !== 30 || items.at(-1)?.id !== next)) return null;
  return { items, next };
}

export function decodeTaskAssignees(value: unknown, after?: string) {
  const body = object(value);
  if (body?.kind !== 'task-assignees' || (body.id !== null && !id(body.id)) || typeof body.hasMore !== 'boolean'
    || !Array.isArray(body.items) || body.items.length > 30 || (body.hasMore && body.items.length !== 30)
    || (body.revision !== null && !revisionToken(body.revision)) || !isCatalogCursor(body.next, body.hasMore, after)) return null;
  const items: TaskAssignee[] = [];
  const keys = new Set<string>();
  for (const raw of body.items as unknown[]) {
    const row = object(raw);
    if (!row) return null;
    const { key, name, role, lead, manager } = row;
    if (typeof key !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(key) || keys.has(key)
      || !label(name) || !name || !label(role) || !label(lead) || !label(manager)) return null;
    keys.add(key);
    items.push({ key, name, role, lead, manager });
  }
  return { id: body.id, revision: body.revision, items, hasMore: body.hasMore, context: decodeTaskContext(body.context),
    ...(body.next !== undefined ? { next: body.next } : {}) };
}

export function decodeTaskContext(value: unknown): TaskContext | null {
  const row = object(value);
  const { customer, suite, tool } = row ?? {};
  if (!label(customer) || !customer || customer.length > 240 || !label(suite) || !suite || suite.length > 240
      || !label(tool) || !tool || tool.length > 240) return null;
  return { customer, suite, tool };
}

function choiceList(value: unknown): string[] | null {
  if (!Array.isArray(value) || !value.length || value.length > 30) return null;
  const items: string[] = [];
  for (const item of value as unknown[]) {
    if (!label(item) || !item || items.includes(item)) return null;
    items.push(item);
  }
  return items;
}

export function decodeTaskContexts(value: unknown, after?: string) {
  const body = object(value);
  if (body?.kind !== 'task-contexts' || typeof body.hasMore !== 'boolean' || !Array.isArray(body.items)
      || body.items.length > 30 || (body.hasMore && body.items.length !== 30)
      || !isCatalogCursor(body.next, body.hasMore, after)) return null;
  const functions = choiceList(body.functions);
  const responsibilities = choiceList(body.responsibilities);
  if (!functions || !responsibilities) return null;
  const items: TaskContext[] = [];
  for (const raw of body.items as unknown[]) {
    const context = decodeTaskContext(raw);
    if (!context) return null;
    items.push(context);
  }
  return { items, hasMore: body.hasMore, functions, responsibilities, ...(body.next !== undefined ? { next: body.next } : {}) };
}

function validHistoryCursor(cursor: unknown, last: number | undefined, hasMore: boolean) {
  return cursor === undefined || (hasMore ? id(cursor) && cursor === last : cursor === null);
}

export function decodeTaskDates(value: unknown, before?: number): TaskDates | null {
  const body = object(value);
  if (body?.kind !== 'task-dates' || !id(body.taskId) || typeof body.canApprove !== 'boolean' || typeof body.hasMore !== 'boolean'
    || !Array.isArray(body.history) || body.history.length > 20 || (body.hasMore && body.history.length !== 20)) return null;
  const { start, due, approval, requestedStart, requestedDue, reason, revision, scheduleRevision = null, requestMode } = body;
  if (!label(start) || !label(due) || !label(approval) || !label(requestedStart) || !label(requestedDue) || !label(reason)
    || (revision !== null && !revisionToken(revision)) || (scheduleRevision !== null && !revisionToken(scheduleRevision))
    || (revision !== null && scheduleRevision !== null && scheduleRevision !== revision)
    || (body.canApprove && revision === null) || (revision !== null && requestMode !== 'none')
    || (requestMode !== 'none' && requestMode !== 'due' && requestMode !== 'schedule')) return null;
  const history: TaskDates['history'] = [];
  for (const raw of body.history as unknown[]) {
    const row = object(raw);
    if (!row) return null;
    const { id: number, start, due, revisedStart, revisedDue, approvedAt, by, reason, requestedBy, requestedAt } = row;
    const previous = history.at(-1);
    if (!id(number) || (before !== undefined && number >= before) || (previous && number >= previous.id) || !label(start) || !label(due) || !label(revisedStart)
      || !label(revisedDue) || !label(approvedAt) || !label(by) || !label(reason)) return null;
    if ((requestedBy !== undefined && !label(requestedBy)) || (requestedAt !== undefined && !label(requestedAt))) return null;
    history.push({ id: number, start, due, revisedStart, revisedDue, approvedAt, by, reason,
      ...(requestedBy === undefined ? {} : { requestedBy }), ...(requestedAt === undefined ? {} : { requestedAt }) });
  }
  const { historyNext } = body;
  if (!validHistoryCursor(historyNext, history.at(-1)?.id, body.hasMore) || (before !== undefined && historyNext === undefined)) return null;
  return { taskId: body.taskId, start, due, approval, requestedStart, requestedDue, reason,
    revision, scheduleRevision, requestMode, canApprove: body.canApprove, history, hasMore: body.hasMore, ...(historyNext === undefined ? {} : { historyNext: historyNext as number | null }) };
}

export function decodeWorkLog(value: unknown, before?: number): WorkLog | null {
  const body = object(value);
  if (body?.kind !== 'task-work-log' || !id(body.taskId) || typeof body.hasMore !== 'boolean'
    || typeof body.date !== 'string' || !/^\d{2}\.\d{2}\.\d{4}$/.test(body.date)
    || typeof body.completed !== 'boolean' || typeof body.loggedToday !== 'boolean' || (body.completed && body.loggedToday)
    || !Array.isArray(body.items) || body.items.length > 20 || (body.hasMore && body.items.length !== 20)) return null;
  const items: WorkLog['items'] = [];
  for (const raw of body.items as unknown[]) {
    const row = object(raw);
    if (!row) return null;
    const { id: number, date, note, status, author } = row;
    const previous = items.at(-1);
    if (!id(number) || (before !== undefined && number >= before) || (previous && number >= previous.id) || !label(date) || !label(status) || !label(author)
      || typeof note !== 'string' || note.length > 16_384) return null;
    if (row.actions === undefined) { items.push({ id: number, date, note, status, author }); continue; }
    const actions = object(row.actions);
    if (!actions || !revisionToken(actions.revision) || typeof actions.edit !== 'boolean' || typeof actions.remove !== 'boolean') return null;
    items.push({ id: number, date, note, status, author, actions: { revision: actions.revision, edit: actions.edit, remove: actions.remove } });
  }
  const { next } = body;
  if (!validHistoryCursor(next, items.at(-1)?.id, body.hasMore) || (before !== undefined && next === undefined)) return null;
  return { taskId: body.taskId, items, hasMore: body.hasMore, date: body.date, completed: body.completed, loggedToday: body.loggedToday,
    ...(next === undefined ? {} : { next: next as number | null }) };
}
