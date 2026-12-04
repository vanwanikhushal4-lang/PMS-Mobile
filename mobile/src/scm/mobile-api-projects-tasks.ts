import { AuthError } from './auth-error.ts';
import { asList, asRecord, createMobileRequester, firstStr, posInt, type MobileGrant, type MobileRequester } from './mobile-api.ts';
import type { Project, ProjectDraft, ProjectPage } from './projects-contract.ts';
import type {
  AssignedTask, AssignedTaskPage, DateApproval, DateProposal, DateQueue,
  StandaloneTask, TaskAssignee, TaskContext, TaskDates, TaskDraft, TaskTransfer, WorkLog, WorkLogEntry,
} from './tasks-contract.ts';

function toIsoDay(value: string): string {
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const legacy = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(trimmed);
  if (!legacy) return trimmed;
  return `${legacy[4]}-${legacy[3].padStart(2, '0')}-${legacy[1].padStart(2, '0')}`;
}

function toLegacyDate(value: string): string {
  const trimmed = value.trim();
  if (/^\d{2}\.\d{2}\.\d{4}$/.test(trimmed)) return trimmed;
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
}

function todayLegacy(): string {
  const now = new Date();
  return `${String(now.getDate()).padStart(2, '0')}.${String(now.getMonth() + 1).padStart(2, '0')}.${now.getFullYear()}`;
}

export function createMobileProjectsTasksHandlers(baseUrl: URL, send: MobileRequester, timeoutMs = 9000) {
  const mobileRequest = createMobileRequester(baseUrl, send, timeoutMs);
  const projectCache = new Map<number, Project>();
  const favoriteIds = new Set<number>();
  const assigneeCache = new Map<string, TaskAssignee>();

  function mapProject(row: Record<string, unknown>, idx = 0): Project {
    const id = posInt(row.id ?? row.srNo ?? row.projectId) ?? (idx + 1);
    const favorite = typeof row.favorite === 'boolean' ? row.favorite : favoriteIds.has(id);
    if (favorite) favoriteIds.add(id);
    const project: Project = {
      id,
      name: firstStr(row, ['name', 'projectName', 'title'], `Project ${id}`),
      customer: firstStr(row, ['customer', 'customerName', 'client']),
      function: firstStr(row, ['function', 'functionName']),
      responsibility: firstStr(row, ['responsibility']),
      suite: firstStr(row, ['suite', 'productSuit', 'productSuite', 'suit']),
      tool: firstStr(row, ['tool', 'productTool']),
      reference: firstStr(row, ['reference', 'projectCode', 'code'], `P-${id}`),
      favorite,
    };
    projectCache.set(id, project);
    return project;
  }

  function mapTask(row: Record<string, unknown>, idx = 0): AssignedTask {
    const id = posInt(row.id ?? row.taskId ?? row.srNo) ?? (idx + 1);
    const status = firstStr(row, ['status', 'taskStatus'], 'Pending');
    const pendingReview = row.dateReview ? asRecord(row.dateReview) : null;
    const dateApproval = firstStr(row, ['dateApproval', 'dateStatus']);
    const isPendingDate = /pending/i.test(dateApproval) || Boolean(pendingReview);
    const revStart = firstStr(pendingReview ?? row, ['requestedStart', 'revisedStart', 'newStartDate']);
    const revDue = firstStr(pendingReview ?? row, ['requestedDue', 'revisedDue', 'newEndDate']);
    const revReason = firstStr(pendingReview ?? row, ['reason', 'dateReason']);
    const canApprove = typeof pendingReview?.canApprove === 'boolean' ? pendingReview.canApprove : isPendingDate;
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

  async function listAllProjects(grant: MobileGrant, query?: string, signal?: AbortSignal): Promise<Project[]> {
    const { status, data } = await mobileRequest('projects', { method: 'GET', query: { q: query || undefined }, signal, token: grant.sessionToken });
    if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
    return asList(data, ['projects', 'items', 'data']).map(mapProject);
  }

  async function ensureProject(grant: MobileGrant, id: number, signal?: AbortSignal): Promise<Project> {
    const cached = projectCache.get(id);
    if (cached) return cached;
    const list = await listAllProjects(grant, undefined, signal);
    const found = list.find((item) => item.id === id);
    if (!found) throw new AuthError('not-found');
    return found;
  }

  async function readAssignOptions(grant: MobileGrant, query?: string, signal?: AbortSignal, after?: string, revision: string | null = null) {
    const { status, data } = await mobileRequest('tasks/assign-options', {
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
    projects: async (grant: MobileGrant, filter: { query?: string; before?: number; saved?: boolean }, signal?: AbortSignal): Promise<ProjectPage> => {
      let items = await listAllProjects(grant, filter.query, signal);
      if (filter.saved) items = items.filter((item) => item.favorite);
      items.sort((a, b) => b.id - a.id);
      if (filter.before !== undefined) items = items.filter((item) => item.id < filter.before!);
      const page = items.slice(0, 30);
      return { items: page, next: items.length > 30 ? page.at(-1)!.id : null };
    },

    project: async (grant: MobileGrant, id: number, signal?: AbortSignal): Promise<Project> => ensureProject(grant, id, signal),

    setProjectFavorite: async (_grant: MobileGrant, id: number, favorite: boolean): Promise<void> => {
      if (favorite) favoriteIds.add(id);
      else favoriteIds.delete(id);
      const cached = projectCache.get(id);
      if (cached) projectCache.set(id, { ...cached, favorite });
    },

    createProject: async (grant: MobileGrant, draft: ProjectDraft, signal?: AbortSignal): Promise<Project> => {
      const payload = {
        projectName: draft.name.trim(),
        customerName: draft.context.customer,
        functionName: draft.function,
        responsibility: draft.responsibility,
        productSuit: draft.context.suite,
        productTool: draft.context.tool,
      };
      const { status, data } = await mobileRequest('projects', { method: 'POST', body: payload, signal, token: grant.sessionToken });
      if (status === 400) throw new AuthError('invalid-project-draft');
      if (status === 409) throw new AuthError('project-duplicate');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const row = asRecord(body.project ?? body.item ?? body) ?? {};
      return mapProject({
        id: row.id ?? row.srNo ?? row.projectId ?? Math.floor(Date.now() % 1_000_000) + 1000,
        name: firstStr(row, ['name', 'projectName'], draft.name.trim()),
        customer: firstStr(row, ['customer', 'customerName'], draft.context.customer),
        function: firstStr(row, ['function', 'functionName'], draft.function),
        responsibility: firstStr(row, ['responsibility'], draft.responsibility),
        suite: firstStr(row, ['suite', 'productSuit'], draft.context.suite),
        tool: firstStr(row, ['tool', 'productTool'], draft.context.tool),
        reference: firstStr(row, ['reference', 'projectCode']),
      });
    },

    projectTasks: async (grant: MobileGrant, id: number, { query, before }: { query?: string; before?: number }, signal?: AbortSignal) => {
      const project = await ensureProject(grant, id, signal);
      const { status, data } = await mobileRequest('projects/tasks', {
        method: 'GET',
        query: { customer: project.customer, productSuit: project.suite, productTool: project.tool },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), query, before);
    },

    assignedTasks: async (grant: MobileGrant, before?: number, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('tasks/assigned-by-me', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    myTasks: async (grant: MobileGrant, before?: number, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('tasks/assigned-to-me', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    completedTasks: async (grant: MobileGrant, before?: number, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('tasks/completed', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    assignmentQueue: async (grant: MobileGrant, before?: number, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('tasks/assigned-by-me', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['tasks', 'items', 'data']), undefined, before);
    },

    assignees: async (grant: MobileGrant, id: number, project: boolean, query?: string, signal?: AbortSignal, after?: string) => {
      const result = await readAssignOptions(grant, query, signal, after, project ? null : 'mobile-api-reassign');
      return { id, ...result, context: null };
    },

    standaloneAssignees: async (grant: MobileGrant, context: TaskContext, query?: string, signal?: AbortSignal, after?: string) => {
      const result = await readAssignOptions(grant, query, signal, after, null);
      return { id: null, ...result, context };
    },

    mainTaskAssignees: async (grant: MobileGrant, id: number, _classification: { function: string; responsibility: string }, query?: string, signal?: AbortSignal, after?: string) => {
      const result = await readAssignOptions(grant, query, signal, after, null);
      return { id, ...result, context: null };
    },

    createTask: async (grant: MobileGrant, target: number | StandaloneTask, draft: TaskDraft, signal?: AbortSignal): Promise<number> => {
      const person = assigneeCache.get(draft.candidate);
      let customer = '';
      let productSuit = '';
      let productTool = '';
      let functionName = 'DEVELOPMENT';
      let responsibility = 'Developer';
      if (typeof target === 'number') {
        const project = await ensureProject(grant, target, signal);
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
      const { status, data } = await mobileRequest('tasks', { method: 'POST', body: payload, signal, token: grant.sessionToken });
      if (status === 400) throw new AuthError('invalid-task-draft');
      if (status === 409) throw new AuthError('task-assignment-conflict');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const taskRow = asRecord(body.task) ?? body;
      return posInt(taskRow.taskId ?? taskRow.id ?? taskRow.srNo) ?? Math.floor(Date.now() % 1_000_000) + 1000;
    },

    workLog: async (grant: MobileGrant, id: number, signal?: AbortSignal, before?: number): Promise<WorkLog> => {
      const { status, data } = await mobileRequest(`tasks/${id}`, { method: 'GET', signal, token: grant.sessionToken });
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

    logProgress: async (grant: MobileGrant, id: number, note: string, signal?: AbortSignal): Promise<void> => {
      const { status } = await mobileRequest(`tasks/${id}/progress`, {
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

    completeTask: async (grant: MobileGrant, id: number, signal?: AbortSignal): Promise<void> => {
      const { status } = await mobileRequest(`tasks/${id}/complete`, {
        method: 'POST',
        body: {},
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 409) throw new AuthError('task-closed', id);
      if (status >= 400) throw new AuthError('unavailable');
    },

    reassignTask: async (grant: MobileGrant, id: number, _revision: string, candidate: string, signal?: AbortSignal): Promise<void> => {
      const person = assigneeCache.get(candidate);
      const { status } = await mobileRequest(`tasks/${id}/reassign`, {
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

    reassignTasks: async (grant: MobileGrant, items: readonly TaskTransfer[], signal?: AbortSignal): Promise<void> => {
      for (const item of items) {
        const person = assigneeCache.get(item.candidate);
        const { status } = await mobileRequest(`tasks/${item.id}/reassign`, {
          method: 'POST',
          body: { assignedTo: person?.name ?? item.candidate },
          signal,
          token: grant.sessionToken,
        });
        if (status >= 400) throw new AuthError('task-assignment-conflict', item.id);
      }
    },

    dateQueue: async (grant: MobileGrant, queue: DateQueue, before?: number, signal?: AbortSignal) => {
      const scope = queue === 'mine' ? 'mine' : queue === 'review' ? 'review' : 'all';
      const { status, data } = await mobileRequest('tasks/date-requests', {
        method: 'GET',
        query: { scope },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError('unavailable');
      return pageTasks(asList(data, ['requests', 'tasks', 'items', 'data']), undefined, before);
    },

    taskDates: async (grant: MobileGrant, id: number, signal?: AbortSignal, historyBefore?: number): Promise<TaskDates> => {
      const [historyRes, detailRes] = await Promise.all([
        mobileRequest(`tasks/${id}/date-history`, { method: 'GET', signal, token: grant.sessionToken }),
        mobileRequest(`tasks/${id}`, { method: 'GET', signal, token: grant.sessionToken }).catch(() => ({ status: 200, data: {} })),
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
      const approval = firstStr(body, ['approval', 'dateApproval', 'status'], firstStr(detail, ['dateApproval']));
      const hasPending = Boolean(pending) || /pending/i.test(approval);
      const canApprove = typeof body.canApprove === 'boolean' ? body.canApprove : hasPending;
      return {
        taskId: id,
        start: firstStr(body, ['start', 'startDate'], firstStr(detail, ['start', 'startDate'])),
        due: firstStr(body, ['due', 'endDate', 'dueDate'], firstStr(detail, ['due', 'endDate', 'dueDate'])),
        approval,
        requestedStart: firstStr(pending ?? body, ['requestedStart', 'startDate', 'newStartDate']),
        requestedDue: firstStr(pending ?? body, ['requestedDue', 'endDate', 'newEndDate']),
        reason: firstStr(pending ?? body, ['reason']),
        revision: hasPending ? 'mobile-api-date-pending' : null,
        scheduleRevision: hasPending ? null : 'mobile-api-date-schedule',
        requestMode: hasPending ? 'none' : 'schedule',
        canApprove,
        history: page,
        hasMore,
        historyNext: hasMore ? page.at(-1)!.id : null,
      };
    },

    requestTaskDates: async (grant: MobileGrant, id: number, { start, due, reason }: { start?: string; due: string; reason: string; revision?: string }, signal?: AbortSignal) => {
      const payload = {
        startDate: toIsoDay(start ?? due),
        endDate: toIsoDay(due),
        reason,
      };
      const { status } = await mobileRequest(`tasks/${id}/date-request`, {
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

    approveTaskDates: async (grant: MobileGrant, id: number, _revision: string, signal?: AbortSignal) => {
      const { status } = await mobileRequest(`tasks/${id}/date-approve`, {
        method: 'POST',
        body: { decision: 'approve', reason: 'Approved' },
        signal,
        token: grant.sessionToken,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 409) throw new AuthError('date-change-conflict', id);
      if (status >= 400) throw new AuthError('unavailable');
    },

    requestTaskDatesBatch: async (grant: MobileGrant, items: readonly DateProposal[], signal?: AbortSignal) => {
      for (const item of items) {
        const { status } = await mobileRequest(`tasks/${item.id}/date-request`, {
          method: 'POST',
          body: { startDate: toIsoDay(item.start), endDate: toIsoDay(item.due), reason: item.reason },
          signal,
          token: grant.sessionToken,
        });
        if (status >= 400) throw new AuthError('date-change-conflict', item.id);
      }
    },

    approveTaskDatesBatch: async (grant: MobileGrant, items: readonly DateApproval[], signal?: AbortSignal) => {
      for (const item of items) {
        const { status } = await mobileRequest(`tasks/${item.id}/date-approve`, {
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
