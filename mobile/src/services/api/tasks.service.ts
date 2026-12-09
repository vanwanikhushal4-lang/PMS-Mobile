import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { asList, asRecord, firstStr, posInt, todayLegacy, toIsoDay, toLegacyDate } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { Project } from '../../domain/projects/projects-contract.ts';
import type {
  AssignedTask, AssignedTaskPage, DateApproval, DateProposal, DateQueue,
  StandaloneTask, TaskAssignee, TaskAssignees, TaskContext, TaskDates, TaskDraft, TaskTransfer, WorkLog, WorkLogEntry,
} from '../../domain/tasks/tasks-contract.ts';
import type { HttpClient } from './axios-client.ts';

type ProjectDeps = {
  ensureProject: (grant: Grant, id: number, signal?: AbortSignal) => Promise<Project>;
  readPmsOptions: (grant: Grant, productSuit?: string, signal?: AbortSignal) => Promise<{
    contexts: TaskContext[];
    functions: string[];
    responsibilities: string[];
  }>;
};

export function createTasksService(http: HttpClient, deps: ProjectDeps) {
  const assigneeCache = new Map<string, TaskAssignee>();

  function mapTask(row: Record<string, unknown>, idx = 0): AssignedTask {
    const id = posInt(row.id ?? row.taskId ?? row.srNo) ?? (idx + 1);
    const status = firstStr(row, ['status', 'taskStatus'], 'Pending');
    const pendingReview = row.dateReview ? asRecord(row.dateReview) : null;
    const dateApproval = firstStr(row, ['dateApproval', 'dateStatus', 'updateDateStatus']);
    const isPendingDate = /pending/i.test(dateApproval) || Boolean(pendingReview);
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
      due: firstStr(row, ['due', 'endDate', 'dueDate']),
      workLog: typeof row.workLog === 'boolean' ? row.workLog : true,
      dateAccess: typeof row.dateAccess === 'boolean' ? row.dateAccess : !/completed|closed/i.test(status),
      dateApproval,
      reassignable: typeof row.reassignable === 'boolean' ? row.reassignable : !/completed|closed/i.test(status),
      reference: firstStr(row, ['reference', 'taskCode'], `T-${id}`),
      priority: firstStr(row, ['priority']),
      weight: firstStr(row, ['weight', 'weightage']),
      function: firstStr(row, ['function', 'functionName']),
      responsibility: firstStr(row, ['responsibility']),
      dateReview: isPendingDate ? {
        revision: 'mobile-api-date-review',
        start: revStart || firstStr(row, ['start', 'startDate']),
        due: revDue || firstStr(row, ['due', 'endDate', 'dueDate']),
        reason: revReason,
        canApprove,
      } : null,
      assignedAt: firstStr(row, ['assignedAt', 'createdAt']),
      ...(firstStr(row, ['manager']) ? { manager: firstStr(row, ['manager']) } : {}),
      ...(firstStr(row, ['remark']) ? { remark: firstStr(row, ['remark']) } : {}),
    };
  }

  function pageTasks(rows: Record<string, unknown>[], query?: string, before?: number): AssignedTaskPage {
    const q = (query ?? '').trim().toLowerCase();
    let items = rows.map(mapTask).filter((item) => !q || [item.reference, item.module, item.description, item.developer, item.status].join(' ').toLowerCase().includes(q));
    items.sort((a, b) => b.id - a.id);
    if (before !== undefined) items = items.filter((item) => item.id < before);
    const page = items.slice(0, 30);
    return { items: page, next: items.length > 30 ? page.at(-1)!.id : null };
  }

  async function readAssignOptions(grant: Grant, query?: string, signal?: AbortSignal, after?: string, revision: string | null = null) {
    const { status, data } = await http.request(ENDPOINTS.tasks.assignOptions, {
      method: 'GET',
      query: { q: query || undefined },
      signal,
      token: grant.sessionToken,
    });
    if (status >= 400) throw new AuthError('unavailable');
    const body = asRecord(data) ?? {};
    const rows = Array.isArray(data) ? data : asList(body, ['assignees', 'users', 'items', 'options', 'data']);
    const mapped: TaskAssignee[] = [];
    for (const entry of rows) {
      if (typeof entry === 'string') {
        const name = entry.trim();
        if (!name) continue;
        const person = { key: name, name, role: '', lead: '', manager: '' };
        assigneeCache.set(person.key, person);
        mapped.push(person);
        continue;
      }
      const row = asRecord(entry);
      if (!row) continue;
      const name = firstStr(row, ['name', 'fullname', 'fullName', 'assignedTo', 'label', 'username']);
      if (!name) continue;
      const key = firstStr(row, ['key', 'username', 'id'], name);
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

  return {
    async projectTasks(grant: Grant, id: number, { query, before }: { query?: string; before?: number }, signal?: AbortSignal) {
      const project = await deps.ensureProject(grant, id, signal);
      const { status, data } = await http.request(ENDPOINTS.projects.tasks, {
        method: 'GET',
        query: { customer: project.customer, productSuit: project.suite, productTool: project.tool },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), query, before);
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
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    async assignmentQueue(grant: Grant, before?: number, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.tasks.assignedByMe, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    async assignees(grant: Grant, id: number, project: boolean, query?: string, signal?: AbortSignal, after?: string): Promise<TaskAssignees> {
      const result = await readAssignOptions(grant, query, signal, after, project ? null : 'mobile-api-reassign');
      return { id, ...result, context: null };
    },

    async standaloneAssignees(grant: Grant, context: TaskContext, query?: string, signal?: AbortSignal, after?: string): Promise<TaskAssignees> {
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
      const person = assigneeCache.get(draft.candidate);
      let customer = '';
      let productSuit = '';
      let productTool = '';
      let functionName = 'DEVELOPMENT';
      let responsibility = 'Developer';
      if (typeof target === 'number') {
        const project = await deps.ensureProject(grant, target, signal);
        customer = project.customer;
        productSuit = project.suite;
        productTool = project.tool;
        functionName = project.function || functionName;
        responsibility = project.responsibility || responsibility;
      } else {
        customer = target.context.customer;
        productSuit = target.context.suite;
        productTool = target.context.tool;
        functionName = target.function;
        responsibility = target.responsibility;
      }
      const payload = {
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
        assignedTo: person?.name ?? draft.candidate,
        teamLeader: person?.lead ?? '',
        manager: person?.manager ?? '',
        tester: '',
        startDate: toIsoDay(draft.start),
        endDate: toIsoDay(draft.due),
        remark: '',
      };
      const { status, data } = await http.request(ENDPOINTS.tasks.root, {
        method: 'POST',
        body: payload,
        signal,
        token: grant.sessionToken,
      });
      if (status === 400) throw new AuthError('invalid-task-draft');
      if (status === 409) throw new AuthError('task-assignment-conflict');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const taskRow = asRecord(body.task) ?? body;
      return posInt(taskRow.taskId ?? taskRow.id ?? taskRow.srNo) ?? Math.floor(Date.now() % 1_000_000) + 1000;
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
      const completed = /completed|closed/i.test(taskStatus);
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

    async completeTask(grant: Grant, id: number, signal?: AbortSignal): Promise<void> {
      const { status } = await http.request(ENDPOINTS.tasks.complete(id), {
        method: 'POST',
        body: {},
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 409) throw new AuthError('task-closed', id);
      if (status >= 400) throw new AuthError('unavailable');
    },

    async reassignTask(grant: Grant, id: number, _revision: string, candidate: string, signal?: AbortSignal): Promise<void> {
      const person = assigneeCache.get(candidate);
      const { status } = await http.request(ENDPOINTS.tasks.reassign(id), {
        method: 'POST',
        body: { assignedTo: person?.name ?? candidate },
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
        const person = assigneeCache.get(item.candidate);
        const { status } = await http.request(ENDPOINTS.tasks.reassign(item.id), {
          method: 'POST',
          body: { assignedTo: person?.name ?? item.candidate },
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
        ['approval', 'dateApproval', 'dateStatus', 'updateDateStatus', 'status'],
        firstStr(detail, ['dateApproval', 'dateStatus', 'updateDateStatus']),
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
        due: firstStr(body, ['due', 'endDate', 'dueDate'], firstStr(detail, ['due', 'endDate', 'dueDate'])),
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
        startDate: toIsoDay(start ?? due),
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
