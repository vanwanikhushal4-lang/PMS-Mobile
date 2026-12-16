import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { asList, asRecord, firstStr, isCatalogCursor, posInt, str, todayLegacy, toIsoDay, toLegacyDate } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { Project } from '../../domain/projects/projects-contract.ts';
import { completionLabel, readTaskCompletion, type CompletionDecision } from '../../domain/tasks/completion-contract.ts';
import type {
  AssignedTask, AssignedTaskPage, DateApproval, DateProposal, DateQueue,
  StandaloneTask, TaskAssignee, TaskAssignees, TaskContext, TaskDates, TaskDraft, TaskTransfer, WorkLog, WorkLogEntry,
} from '../../domain/tasks/tasks-contract.ts';
import type { HttpClient } from './axios-client.ts';
import { readOptionPayload, unwrapEnvelope } from './option-reader.ts';

type ProjectDeps = {
  ensureProject: (grant: Grant, id: number, signal?: AbortSignal) => Promise<Project>;
  readPmsOptions: (grant: Grant, productSuit?: string, signal?: AbortSignal) => Promise<{
    contexts: TaskContext[];
    functions: string[];
    responsibilities: string[];
  }>;
};

type AssigneeScope = { kind: 'project'; projectId: number; taskId?: number }
  | { kind: 'team'; taskId: number; isMd: boolean }
  | { kind: 'team'; context: TaskContext; isMd: boolean };

type AssigneeFilters = { query?: string; after?: string };

function taskId(row: Record<string, unknown>) {
  return posInt(row.id) ?? posInt(row.srNo) ?? posInt(row.taskId);
}

function taskProjectId(row: Record<string, unknown>) {
  return posInt(asRecord(row.project)?.id) ?? posInt(row.projectId);
}

export function createTasksService(http: HttpClient, deps: ProjectDeps) {
  const assigneeCache = new Map<string, TaskAssignee>();

  function mapTask(row: Record<string, unknown>, id: number): AssignedTask {
    const completion = readTaskCompletion(row.completion);
    const status = completion && completion.stage !== 'OPEN' ? completionLabel(completion)
      : firstStr(row, ['status', 'taskStatus'], 'Pending');
    const pendingReview = asRecord(row.dateReview);
    const dateApproval = firstStr(row, ['dateRequestStatus', 'dateApproval', 'dateStatus', 'updateDateStatus']);
    const isPendingDate = dateApproval ? /pending/i.test(dateApproval) : Boolean(pendingReview);
    const projectId = taskProjectId(row);
    const projectName = firstStr(asRecord(row.project) ?? {}, ['name'], firstStr(row, ['projectName']));
    const dueAt = firstStr(row, ['dueAt']);
    const due = firstStr(row, ['due', 'endDate', 'dueDate'], dueAt.slice(0, 10));
    const revStart = firstStr(pendingReview ?? row, ['requestedStart', 'revisedStart', 'newStartDate', 'proposedStartDate']);
    const revDue = firstStr(pendingReview ?? row, ['requestedDue', 'revisedDue', 'newEndDate', 'proposedEndDate']);
    const revReason = firstStr(pendingReview ?? row, ['reason', 'dateReason', 'updateDateReason']);
    const canApprove = typeof pendingReview?.canApprove === 'boolean'
      ? pendingReview.canApprove
      : typeof row.canApprove === 'boolean' ? row.canApprove : isPendingDate;
    return {
      id,
      module: firstStr(row, ['module', 'title', 'taskName', 'subModule'], `Task ${id}`),
      status,
      customer: firstStr(row, ['customer', 'customerName']),
      suite: firstStr(row, ['suite', 'productSuit', 'productSuite']),
      tool: firstStr(row, ['tool', 'productTool']),
      description: firstStr(row, ['description', 'desc']),
      lead: firstStr(row, ['lead', 'teamLeader', 'teamLead']),
      developer: firstStr(row, ['developer', 'assignedTo', 'assignee']),
      assigner: firstStr(row, ['assigner', 'assignedBy', 'createdBy']),
      start: firstStr(row, ['start', 'startDate']),
      due,
      ...(dueAt ? { dueAt } : {}),
      ...(completion ? { completion } : {}),
      ...(projectId !== null ? { project: { id: projectId, name: projectName } } : {}),
      workLog: typeof row.workLog === 'boolean' ? row.workLog : true,
      dateAccess: typeof row.dateAccess === 'boolean' ? row.dateAccess : !/completed|closed/i.test(status),
      dateApproval,
      reassignable: typeof row.reassignable === 'boolean' ? row.reassignable : !/completed|closed/i.test(status),
      reference: firstStr(row, ['reference', 'taskCode', 'taskId'], `T-${id}`),
      priority: firstStr(row, ['priority']),
      weight: firstStr(row, ['weight', 'weightage']),
      function: firstStr(row, ['function', 'functionName']),
      responsibility: firstStr(row, ['responsibility']),
      dateReview: isPendingDate ? {
        revision: 'mobile-api-date-review',
        start: revStart || firstStr(row, ['start', 'startDate']),
        due: revDue || due,
        reason: revReason,
        canApprove,
      } : null,
      assignedAt: firstStr(row, ['assignedAt', 'createdAt']),
      ...(firstStr(row, ['manager']) ? { manager: firstStr(row, ['manager']) } : {}),
      ...(firstStr(row, ['remark']) ? { remark: firstStr(row, ['remark']) } : {}),
    };
  }

  function mapTasks(rows: Record<string, unknown>[]) {
    return rows.flatMap((row) => {
      const id = taskId(row);
      return id === null ? [] : [mapTask(row, id)];
    });
  }

  function pageTasks(rows: Record<string, unknown>[], query?: string, before?: number): AssignedTaskPage {
    const q = (query ?? '').trim().toLowerCase();
    let items = mapTasks(rows).filter((item) => !q || [item.reference, item.module, item.description, item.developer, item.status].join(' ').toLowerCase().includes(q));
    items.sort((a, b) => b.id - a.id);
    if (before !== undefined) items = items.filter((item) => item.id < before);
    const page = items.slice(0, 30);
    return { items: page, next: items.length > 30 ? page.at(-1)!.id : null };
  }

  async function writeCompletion(grant: Grant, path: string, body: object, requestKey: string, signal?: AbortSignal) {
    const { status, data } = await http.request(path, {
      method: 'POST', body, idempotencyKey: requestKey, signal, token: grant.sessionToken,
    });
    if (status === 404) throw new AuthError('not-found');
    if (status === 409) throw new AuthError('task-completion-conflict');
    if (status >= 400) throw new AuthError('unavailable');
    const result = asRecord(data);
    const completion = readTaskCompletion(result?.completion ?? asRecord(result?.task)?.completion);
    if (!completion) throw new AuthError('bad-response');
    return completion;
  }

  async function readAssignOptions(grant: Grant, query?: string, signal?: AbortSignal, after?: string, revision: string | null = null, projectId?: number) {
    const data = await readOptionPayload(http, ENDPOINTS.tasks.assignOptions, {
      query: { q: query || undefined, projectId, after: projectId === undefined ? undefined : after },
      signal,
      token: grant.sessionToken,
    });
    const body = asRecord(data) ?? {};
    const list = body.assignees ?? body.users ?? body.items ?? body.options ?? body.data ?? data;
    if (!Array.isArray(list)) throw new AuthError('bad-response');
    const rows = list;
    const mapped: TaskAssignee[] = [];
    const seen = new Set<string>();
    for (const entry of rows) {
      if (typeof entry === 'string') {
        const name = entry.trim();
        if (!name || projectId !== undefined || seen.has(name)) continue;
        seen.add(name);
        const person = { key: name, name, role: '', lead: '', manager: '' };
        assigneeCache.set(person.key, person);
        mapped.push(person);
        continue;
      }
      const row = asRecord(entry);
      if (!row) continue;
      const name = firstStr(row, ['name', 'fullname', 'fullName', 'assignedTo', 'label', 'username']);
      if (!name) continue;
      const key = projectId === undefined
        ? firstStr(row, ['key', 'employeeId', 'username', 'id'], name)
        : firstStr(row, ['employeeId', 'assigneeId', 'id', 'key']);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      const person: TaskAssignee = {
        key,
        name,
        role: firstStr(row, ['role', 'designation']),
        lead: firstStr(row, ['lead', 'teamLeader', 'teamLead']),
        manager: firstStr(row, ['manager']),
      };
      assigneeCache.set(key, person);
      mapped.push(person);
    }
    if (projectId !== undefined && ('nextCursor' in body || 'next' in body)) {
      const next = str(body.nextCursor ?? body.next);
      const hasMore = Boolean(next) && next !== after;
      return { items: mapped, hasMore, revision, ...(hasMore ? { next } : {}) };
    }
    const start = after && /^\d+$/.test(after) ? Number(after) : 0;
    const items = mapped.slice(start, start + 30);
    const hasMore = start + 30 < mapped.length;
    return {
      items,
      hasMore,
      revision,
      ...(hasMore ? { next: String(start + 30) } : {}),
    };
  }

  function validTaskRevision(revision: string) {
    return /^[1-9]\d{0,18}$/.test(revision);
  }

  async function readScopedAssignees(grant: Grant, scope: AssigneeScope, { query, after }: AssigneeFilters, signal?: AbortSignal): Promise<TaskAssignees> {
    const projectId = scope.kind === 'project' ? scope.projectId : undefined;
    const taskId = 'taskId' in scope ? scope.taskId : undefined;
    const context = 'context' in scope ? scope.context : null;
    const data = await readOptionPayload(http, ENDPOINTS.tasks.assignOptions, {
      query: { scope: scope.kind, projectId, taskId, q: query, after,
        customer: context?.customer, productSuit: context?.suite, productTool: context?.tool }, signal, token: grant.sessionToken,
    });
    const body = asRecord(data);
    const allowedScope = scope.kind === 'project' ? body?.scope === 'project'
      : body?.scope === 'team' || body?.scope === 'managed' || (scope.isMd && body?.scope === 'company');
    if (!body || !allowedScope || !Array.isArray(body.items) || body.items.length > 30
      || (projectId === undefined ? body.projectId != null : posInt(body.projectId) !== projectId)
      || (taskId === undefined ? body.taskId != null : posInt(body.taskId) !== taskId)) throw new AuthError('bad-response');
    const next = body.nextCursor;
    const hasMore = next !== null;
    if (next === undefined || !isCatalogCursor(next, hasMore, after) || (hasMore && body.items.length === 0)) throw new AuthError('bad-response');
    const revision = taskId === undefined ? null : str(body.revision);
    if (revision !== null && !validTaskRevision(revision)) throw new AuthError('bad-response');
    const seen = new Set<number>();
    const items = body.items.map((entry): TaskAssignee => {
      const row = asRecord(entry);
      const id = posInt(row?.id);
      const name = typeof row?.name === 'string' ? row.name.trim() : '';
      if (!id || !name || seen.has(id)) throw new AuthError('bad-response');
      seen.add(id);
      return { key: String(id), name, role: str(row?.role), lead: str(row?.teamLead), manager: str(row?.manager) };
    });
    return { id: taskId ?? projectId ?? null, context, revision, items, hasMore, ...(next === null ? {} : { next }) };
  }

  function reassignBody({ candidate, revision, projectId }: TaskTransfer) {
    if (projectId === undefined && revision === 'mobile-api-reassign') return { assignedTo: assigneeCache.get(candidate)?.name ?? candidate };
    if (!posInt(candidate) || !validTaskRevision(revision)) throw new AuthError('bad-response');
    return { assigneeId: candidate, revision };
  }

  return {
    async projectTasks(grant: Grant, id: number, { query, after, assigneeId }: {
      query?: string; after?: string; assigneeId?: number;
    }, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.projects.tasks(id), {
        method: 'GET',
        query: { q: query, after, cursor: after, assigneeId },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      const payload = unwrapEnvelope(data);
      const body = asRecord(payload);
      const rows = asList(payload, ['tasks', 'items', 'data']);
      if ((!Array.isArray(payload) && !Array.isArray(body?.items) && !Array.isArray(body?.tasks) && !Array.isArray(body?.data))
        || rows.some((row) => taskProjectId(row) !== id || (assigneeId !== undefined && posInt(row.assigneeId) !== assigneeId))
        || (assigneeId !== undefined && posInt(body?.assigneeId) !== assigneeId)) throw new AuthError('bad-response');
      const cursor = str(body?.nextCursor ?? body?.next);
      return { items: mapTasks(rows), next: cursor && cursor !== after ? cursor : null };
    },

    async task(grant: Grant, id: number, signal?: AbortSignal): Promise<AssignedTask> {
      const { status, data } = await http.request(ENDPOINTS.tasks.detail(id), { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      const body = asRecord(data);
      const row = asRecord(body?.task ?? body?.item) ?? body;
      if (!row || taskId(row) !== id) throw new AuthError('bad-response');
      return mapTask(row, id);
    },

    async completionReviews(grant: Grant, after?: string, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.tasks.completionReviews, {
        method: 'GET', query: { after }, signal, token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      const body = asRecord(data);
      if (!Array.isArray(body?.items)) throw new AuthError('bad-response');
      const next = str(body.nextCursor);
      return {
        items: mapTasks(asList(body.items)).filter(({ completion }) => completion?.canReview),
        next: next && next !== after ? next : null,
      };
    },

    async teamActivity(grant: Grant, date?: string, after?: string, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.tasks.teamActivity, {
        method: 'GET', query: { date, after }, signal, token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      const body = asRecord(data);
      const day = firstStr(body ?? {}, ['date']);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || (date && day !== date) || !Array.isArray(body?.items)) throw new AuthError('bad-response');
      const next = str(body.nextCursor);
      return {
        date: day,
        items: asList(body.items).flatMap((row) => {
          const task = asRecord(row.task);
          const id = task && taskId(task);
          if (!task || id === null) return [];
          const notes = asList(row.notes).map((entry) => firstStr(entry, ['note'])).filter(Boolean);
          return [{ task: mapTask(task, id), notes }];
        }),
        next: next && next !== after ? next : null,
      };
    },

    async submitCompletion(grant: Grant, id: number, revision: string, requestKey: string, signal?: AbortSignal) {
      const completion = await writeCompletion(grant, ENDPOINTS.tasks.submitCompletion(id), { revision }, requestKey, signal);
      if (completion.stage !== 'LEAD_REVIEW') throw new AuthError('bad-response');
      return completion;
    },

    async decideCompletion(grant: Grant, id: number, revision: string, decision: CompletionDecision, note: string, requestKey: string, signal?: AbortSignal) {
      const completion = await writeCompletion(grant, ENDPOINTS.tasks.decideCompletion(id),
        { revision, decision, ...(note ? { note } : {}) }, requestKey, signal);
      if (decision === 'return' ? completion.stage !== 'CHANGES_REQUESTED'
        : completion.stage !== 'MANAGER_REVIEW' && completion.stage !== 'COMPLETED') throw new AuthError('bad-response');
      return completion;
    },

    async assignedTasks(grant: Grant, before?: number, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.tasks.assignedByMe, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    async myTasks(grant: Grant, before?: number, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.tasks.assignedToMe, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    async completedTasks(grant: Grant, before?: number, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.tasks.completed, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      const rows = asList(data, ['tasks', 'items', 'data']).filter((row) =>
        row.completion == null || readTaskCompletion(row.completion)?.stage === 'COMPLETED');
      return pageTasks(rows, undefined, before);
    },

    async assignees(grant: Grant, id: number, project: boolean, query?: string, signal?: AbortSignal, after?: string, scoped?: { isMd: boolean }): Promise<TaskAssignees> {
      if (scoped) return readScopedAssignees(grant, { kind: 'team', taskId: id, isMd: scoped.isMd }, { query, after }, signal);
      const result = await readAssignOptions(grant, query, signal, after, project ? null : 'mobile-api-reassign', project ? id : undefined);
      return { id, ...result, context: null };
    },

    async projectAssignees(grant: Grant, projectId: number, options: { taskId?: number; query?: string; after?: string }, signal?: AbortSignal): Promise<TaskAssignees> {
      return readScopedAssignees(grant, { kind: 'project', projectId, taskId: options.taskId }, options, signal);
    },

    async standaloneAssignees(grant: Grant, context: TaskContext, query?: string, signal?: AbortSignal, after?: string, scoped?: { isMd: boolean }): Promise<TaskAssignees> {
      if (scoped) return readScopedAssignees(grant, { kind: 'team', context, isMd: scoped.isMd }, { query, after }, signal);
      const result = await readAssignOptions(grant, query, signal, after, null);
      return { id: null, ...result, context };
    },

    async mainTaskAssignees(grant: Grant, id: number, _classification: { function: string; responsibility: string }, query?: string, signal?: AbortSignal, after?: string): Promise<TaskAssignees> {
      const result = await readAssignOptions(grant, query, signal, after, null);
      return { id, ...result, context: null };
    },

    async taskContexts(grant: Grant, query?: string, signal?: AbortSignal, after?: string) {
      const options = await deps.readPmsOptions(grant, undefined, signal);
      const q = (query ?? '').trim().toLowerCase();
      const filtered = q
        ? options.contexts.filter((item) => `${item.customer} ${item.suite} ${item.tool}`.toLowerCase().includes(q))
        : options.contexts;
      const start = after && /^\d+$/.test(after) ? Number(after) : 0;
      const items = filtered.slice(start, start + 30);
      const hasMore = start + 30 < filtered.length;
      return {
        items,
        hasMore,
        functions: options.functions.slice(0, 30),
        responsibilities: options.responsibilities.slice(0, 30),
        ...(hasMore ? { next: String(start + 30) } : {}),
      };
    },

    async createTask(grant: Grant, target: number | StandaloneTask, draft: TaskDraft, signal?: AbortSignal): Promise<number> {
      const employeeId = posInt(draft.candidate);
      const person = employeeId === null ? assigneeCache.get(draft.candidate) : undefined;
      let customer = '';
      let productSuit = '';
      let productTool = '';
      let functionName: string;
      let responsibility: string;
      if (typeof target === 'number') {
        if (!draft.dueAt || !Number.isFinite(Date.parse(draft.dueAt))) throw new AuthError('invalid-task-draft');
        const project = await deps.ensureProject(grant, target, signal);
        customer = project.customer;
        productSuit = project.suite;
        productTool = project.tool;
        functionName = project.function;
        responsibility = project.responsibility || 'NA';
      } else {
        customer = target.context.customer;
        productSuit = target.context.suite;
        productTool = target.context.tool;
        functionName = target.function;
        responsibility = target.responsibility;
      }
      const payload = {
        ...(typeof target === 'number' ? { projectId: target, assigneeId: draft.candidate, title: draft.module, dueAt: draft.dueAt } : {}),
        ...(typeof target !== 'number' && employeeId !== null ? { assigneeId: draft.candidate } : {}),
        customer,
        productSuit,
        productTool,
        functionName,
        module: draft.module,
        subModule: '',
        description: draft.description,
        responsibility,
        priority: draft.priority,
        weightage: draft.weight,
        ...(employeeId === null ? { assignedTo: person?.name ?? draft.candidate, teamLeader: person?.lead ?? '', manager: person?.manager ?? '' } : {}),
        tester: '',
        startDate: toIsoDay(draft.start),
        endDate: toIsoDay(draft.due),
        remark: '',
      };
      const { status, data } = await http.request(ENDPOINTS.tasks.root, {
        method: 'POST',
        body: payload,
        idempotencyKey: draft.requestKey,
        signal,
        token: grant.sessionToken,
      });
      if (status === 400) throw new AuthError('invalid-task-draft');
      if (status === 409) throw new AuthError('task-assignment-conflict');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const taskRow = asRecord(body.task) ?? body;
      const id = taskId(taskRow);
      if (id === null || (typeof target === 'number' && taskProjectId(taskRow) !== target)
        || (employeeId !== null && posInt(taskRow.assigneeId) !== employeeId)) throw new AuthError('bad-response');
      return id;
    },

    async workLog(grant: Grant, id: number, signal?: AbortSignal, before?: number): Promise<WorkLog> {
      const { status, data } = await http.request(ENDPOINTS.tasks.detail(id), {
        method: 'GET',
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const task = asRecord(body.task) ?? body;
      const taskStatus = firstStr(task, ['status', 'taskStatus']);
      const completion = readTaskCompletion(task.completion);
      const completed = completion ? completion.stage === 'COMPLETED' : /completed|closed/i.test(taskStatus);
      const reviewPending = completion?.stage === 'LEAD_REVIEW' || completion?.stage === 'MANAGER_REVIEW';
      const rawLogs = asList(body.workLogs ?? body.logs ?? body.entries ?? body.history ?? data, ['workLogs', 'logs', 'entries', 'history', 'items']);
      const today = toLegacyDate(firstStr(body, ['date', 'serverDate'])) || todayLegacy();
      let mapped: WorkLogEntry[] = rawLogs.map((row, idx) => ({
        id: posInt(row.id ?? row.srNo) ?? (rawLogs.length - idx),
        date: toLegacyDate(firstStr(row, ['date', 'entryDate', 'createdAt'])),
        note: firstStr(row, ['note', 'message', 'remark', 'description']),
        status: firstStr(row, ['status'], 'In-Progress'),
        author: firstStr(row, ['author', 'createdBy', 'developer', 'username']),
      }));
      mapped.sort((a, b) => b.id - a.id);
      if (before !== undefined) mapped = mapped.filter((entry) => entry.id < before);
      const page = mapped.slice(0, 20);
      const hasMore = mapped.length > 20;
      const loggedToday = !completed && (body.loggedToday === true || page.some((entry) => entry.date === today));
      return {
        taskId: id,
        items: page,
        hasMore,
        date: today,
        completed,
        reviewPending,
        loggedToday,
        next: hasMore ? page.at(-1)!.id : null,
      };
    },

    async logProgress(grant: Grant, id: number, note: string, signal?: AbortSignal): Promise<void> {
      const { status } = await http.request(ENDPOINTS.tasks.progress(id), {
        method: 'POST',
        body: { note },
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 400) throw new AuthError('invalid-work-log', id);
      if (status === 409) throw new AuthError('progress-already-logged', id);
      if (status >= 400) throw new AuthError('unavailable');
    },

    async reassignTask(grant: Grant, id: number, revision: string, candidate: string, signal?: AbortSignal, projectId?: number): Promise<void> {
      const { status } = await http.request(ENDPOINTS.tasks.reassign(id), {
        method: 'POST',
        body: reassignBody({ id, revision, candidate, projectId }),
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 400) throw new AuthError('candidate-unavailable', id);
      if (status === 409) throw new AuthError('task-assignment-conflict', id);
      if (status >= 400) throw new AuthError('unavailable');
    },

    async reassignTasks(grant: Grant, items: readonly TaskTransfer[], signal?: AbortSignal): Promise<void> {
      for (const item of items) {
        const { status } = await http.request(ENDPOINTS.tasks.reassign(item.id), {
          method: 'POST',
          body: reassignBody(item),
          signal,
          token: grant.sessionToken,
        });
        if (status >= 400) throw new AuthError('task-assignment-conflict', item.id);
      }
    },

    async dateQueue(grant: Grant, queue: DateQueue, before?: number, signal?: AbortSignal) {
      const scope = queue === 'mine' ? 'mine' : queue === 'review' ? 'review' : 'all';
      const { status, data } = await http.request(ENDPOINTS.tasks.dateRequests, {
        method: 'GET',
        query: { scope },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['requests', 'tasks', 'items', 'data']), undefined, before);
    },

    async taskDates(grant: Grant, id: number, signal?: AbortSignal, historyBefore?: number): Promise<TaskDates> {
      const [historyRes, detailRes] = await Promise.all([
        http.request(ENDPOINTS.tasks.dateHistory(id), { method: 'GET', signal, token: grant.sessionToken }),
        http.request(ENDPOINTS.tasks.detail(id), { method: 'GET', signal, token: grant.sessionToken })
          .catch(() => ({ status: 200, headers: {}, data: {} })),
      ]);
      if (historyRes.status === 404) throw new AuthError('not-found');
      if (historyRes.status >= 400) throw new AuthError('unavailable');
      const body = asRecord(historyRes.data) ?? {};
      const detail = asRecord(asRecord(detailRes.data)?.task ?? detailRes.data) ?? {};
      const pending = asRecord(body.pendingRequest ?? body.pending ?? body.currentRequest);
      const rawHistory = asList(body.history ?? body.revisions ?? body.items ?? historyRes.data, ['history', 'revisions', 'items', 'data']);
      let history = rawHistory.map((row, idx) => ({
        id: posInt(row.id ?? row.srNo) ?? (rawHistory.length - idx),
        start: firstStr(row, ['start', 'oldStartDate', 'previousStartDate']),
        due: firstStr(row, ['due', 'oldEndDate', 'previousEndDate']),
        revisedStart: firstStr(row, ['revisedStart', 'newStartDate', 'startDate']),
        revisedDue: firstStr(row, ['revisedDue', 'newEndDate', 'endDate']),
        approvedAt: firstStr(row, ['approvedAt', 'actionDate', 'updatedAt']),
        by: firstStr(row, ['by', 'approvedBy', 'actor']),
        reason: firstStr(row, ['reason', 'remark']),
        ...(firstStr(row, ['requestedBy']) ? { requestedBy: firstStr(row, ['requestedBy']) } : {}),
        ...(firstStr(row, ['requestedAt']) ? { requestedAt: firstStr(row, ['requestedAt']) } : {}),
      }));
      history.sort((a, b) => b.id - a.id);
      if (historyBefore !== undefined) history = history.filter((entry) => entry.id < historyBefore);
      const page = history.slice(0, 20);
      const hasMore = history.length > 20;
      const approval = firstStr(
        body,
        ['dateRequestStatus', 'approval', 'dateApproval', 'dateStatus', 'updateDateStatus', 'status'],
        firstStr(detail, ['dateRequestStatus', 'dateApproval', 'dateStatus', 'updateDateStatus']),
      );
      const hasPending = Boolean(pending) || /pending/i.test(approval);
      const canApprove = typeof body.canApprove === 'boolean'
        ? body.canApprove
        : typeof detail.canApprove === 'boolean' ? detail.canApprove : hasPending;
      const requestedStart = firstStr(pending ?? {}, ['requestedStart', 'proposedStartDate', 'newStartDate', 'startDate'])
        || firstStr(body, ['requestedStart', 'proposedStartDate', 'newStartDate'])
        || firstStr(detail, ['requestedStart', 'proposedStartDate', 'newStartDate'])
        || (hasPending ? firstStr(body, ['startDate']) : '');
      const requestedDue = firstStr(pending ?? {}, ['requestedDue', 'proposedEndDate', 'newEndDate', 'endDate', 'dueDate'])
        || firstStr(body, ['requestedDue', 'proposedEndDate', 'newEndDate'])
        || firstStr(detail, ['requestedDue', 'proposedEndDate', 'newEndDate'])
        || (hasPending ? firstStr(body, ['endDate', 'dueDate']) : '');
      const reason = firstStr(pending ?? body, ['reason', 'dateReason', 'updateDateReason'])
        || firstStr(detail, ['reason', 'dateReason', 'updateDateReason']);
      return {
        taskId: id,
        start: firstStr(body, ['start', 'startDate'], firstStr(detail, ['start', 'startDate'])),
        due: firstStr(body, ['due', 'endDate', 'dueDate'], firstStr(detail, ['due', 'endDate', 'dueDate'], firstStr(detail, ['dueAt']).slice(0, 10))),
        approval,
        requestedStart,
        requestedDue,
        reason,
        revision: hasPending ? 'mobile-api-date-pending' : null,
        scheduleRevision: hasPending ? null : 'mobile-api-date-schedule',
        requestMode: hasPending ? 'none' : 'schedule',
        canApprove,
        history: page,
        hasMore,
        historyNext: hasMore ? page.at(-1)!.id : null,
      };
    },

    async requestTaskDates(
      grant: Grant,
      id: number,
      { start, due, reason }: { start?: string; due: string; reason: string; revision?: string },
      signal?: AbortSignal,
    ) {
      const payload = {
        ...(start?.trim() ? { startDate: toIsoDay(start) } : {}),
        endDate: toIsoDay(due),
        reason,
      };
      const { status } = await http.request(ENDPOINTS.tasks.dateRequest(id), {
        method: 'POST',
        body: payload,
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 400) throw new AuthError('date-range', id);
      if (status === 409) throw new AuthError('date-change-conflict', id);
      if (status >= 400) throw new AuthError('unavailable');
    },

    async approveTaskDates(grant: Grant, id: number, _revision: string, signal?: AbortSignal) {
      const { status } = await http.request(ENDPOINTS.tasks.dateApprove(id), {
        method: 'POST',
        body: { decision: 'approve', reason: 'Approved' },
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 409) throw new AuthError('date-change-conflict', id);
      if (status >= 400) throw new AuthError('unavailable');
    },

    async requestTaskDatesBatch(grant: Grant, items: readonly DateProposal[], signal?: AbortSignal) {
      for (const item of items) {
        const { status } = await http.request(ENDPOINTS.tasks.dateRequest(item.id), {
          method: 'POST',
          body: { startDate: toIsoDay(item.start), endDate: toIsoDay(item.due), reason: item.reason },
          signal,
          token: grant.sessionToken,
        });
        if (status >= 400) throw new AuthError('date-change-conflict', item.id);
      }
    },

    async approveTaskDatesBatch(grant: Grant, items: readonly DateApproval[], signal?: AbortSignal) {
      for (const item of items) {
        const { status } = await http.request(ENDPOINTS.tasks.dateApprove(item.id), {
          method: 'POST',
          body: { decision: 'approve', reason: 'Approved' },
          signal,
          token: grant.sessionToken,
        });
        if (status >= 400) throw new AuthError('date-change-conflict', item.id);
      }
    },
  };
}
