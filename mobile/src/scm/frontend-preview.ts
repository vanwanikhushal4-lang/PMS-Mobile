import { createOrdersPreview } from './orders-preview.ts';
import { orderCreate, orderExport, orderRead } from './orders-contract.ts';
import { helpdeskAccess } from './helpdesk-contract.ts';
import { createHelpdeskPreview } from './helpdesk-preview.ts';
import { serviceAccess } from './service-contract.ts';
import { createServicePreview } from './service-preview.ts';
import { adminGroups, type AdminValues } from './admin-contract.ts';
import { createAdminPreview } from './admin-preview.ts';
import { reportAccess } from './reports-contract.ts';
import { createReportsPreview, type ReportFact } from './reports-preview.ts';
import { createAccountPreview } from './account-preview.ts';
import type { AttachmentKind, AttachmentTarget } from './attachments-contract.ts';
import { AuthError } from './auth-api.ts';
import { documentFiles, validDocumentFields, type DocumentDraft, type DocumentLink } from './document-authoring.ts';
import { validKickoffTime, type KickoffDraft } from './kickoff-contract.ts';
import type { DocumentDecision, Project, ProjectRecord, ProjectRecordScope } from './projects-contract.ts';
import { taskDay } from './project-schedule.ts';
import type { TaskRegisterItem } from './task-register.ts';
import type { AssignedTask, DaywiseDraft, TaskContext, TaskDates, WorkLogEntry } from './tasks-contract.ts';
import { specialistCapability, specialistKinds } from './specialist-contract.ts';
import { createSpecialistPreview } from './specialist-preview.ts';
import { salesCapability, salesKinds } from './sales-contract.ts';
import { createSalesPreview } from './sales-preview.ts';

// A client-only design preview. No requests leave this transport and all changes reset on reload.
type PreviewFile = { name: string; uri: string; mimeType?: string };
const token = 'frontend_preview_session_000000000000000';
const revision = 'p'.repeat(43);
const context: TaskContext = { customer: 'Riverside Works', suite: 'Service Operations', tool: 'VPN Access' };
const identity = { username: 'preview', displayName: 'Aditi Shah', companyCode: 'PREVIEW', companyName: 'Velox preview',
  role: 'MD', designation: 'Project director', capabilities: ['projects.read', 'projects.create', 'projects.publish',
    'projects.requirement-review', 'projects.understanding-review', 'projects.kickoff-schedule', 'tasks.assigned-by-me', 'tasks.create-standalone',
    'account.history.self', 'account.activity.read', 'account.reactivate', 'tasks.create', 'tasks.create-batch', 'tasks.main.read', 'tasks.main.create',
    'tasks.activity.read', 'tasks.activity.archive', 'tasks.dates.request-revision', 'projects.requirement-author', 'projects.understanding-author', 'projects.kickoff-register',
    ...specialistKinds.flatMap((kind) => [specialistCapability(kind, 'read'), specialistCapability(kind, 'create')]),
    ...salesKinds.flatMap((kind) => [salesCapability(kind, 'read'), salesCapability(kind, 'create')]), orderRead, orderCreate, orderExport,
    ...Object.values(helpdeskAccess), ...Object.values(serviceAccess), ...Object.values(reportAccess),
    ...Object.values(adminGroups).map(([, capability]) => capability)] };
const participants = { heads: [{ id: 11, name: 'Aditi Shah' }], sales: [{ id: 12, name: 'Rohan Mehta' }],
  managers: [{ id: 13, name: 'Noor Paul' }, { id: 14, name: 'Dev Singh' }] };
const rooms = ['SecureIT - 901', 'ScanPlus - 906', 'AssetGrid - 908', 'Conference - 1st Floor'];

function catalogPage<T>(rows: T[], after: unknown) {
  const match = typeof after === 'string' ? /^preview_catalog_(\d+)$/.exec(after) : null;
  const offset = match ? Number(match[1]) : 0;
  const end = offset + 30;
  const hasMore = end < rows.length;
  return { items: rows.slice(offset, end), hasMore, next: hasMore ? `preview_catalog_${end}` : null };
}

export function createFrontendPreview() {
  const accountAccess = createAccountPreview();
  const specialist = createSpecialistPreview();
  const sales = createSalesPreview();
  const admin = createAdminPreview(consumeImport);
  const helpdesk = createHelpdeskPreview(admin);
  const services = createServicePreview(admin);
  const reports = createReportsPreview(reportFacts);
  const rosterCodes: Record<number, string> = { 11: 'aditi', 12: 'rohan', 13: 'noor', 14: 'dev' };
  const roster = (group: keyof typeof participants) => participants[group].flatMap((person) => {
    const contact = admin.get('users', rosterCodes[person.id]);
    return contact ? [{ ...person, name: contact.fields.name }] : [];
  });
  const contexts = () => admin.active('solution-tree').flatMap(({ fields }) => {
    const customer = admin.get('customers', fields.customer), suite = admin.get('suites', fields.suite), tool = admin.get('tools', fields.tool);
    return customer && suite && tool ? [{ customer: customer.fields.name, suite: suite.fields.name, tool: tool.fields.name }] : [];
  });
  let signedIn = false;
  let sequence = 300;
  const projects: Project[] = [
    { id: 44, name: 'Riverside access rollout', ...context, function: 'Development', responsibility: 'Internal', reference: 'P-44', favorite: true },
    { id: 43, name: 'Harbor device rollout', customer: 'Harbor Clinic', suite: 'Endpoint Management', tool: 'Asset inventory',
      function: 'Implementation', responsibility: 'Internal', reference: 'P-43', favorite: false },
  ];
  const orders = createOrdersPreview({ proposals: sales.purchaseSources, projects: () => projects.map((project) => ({
    id: project.id, label: project.name, customer: project.customer, suite: project.suite, tool: project.tool, phase: project.function,
  })) });
  const tasks: (AssignedTask & { projectId: number | null })[] = ['Validate access policies', 'Configure VPN profiles', 'Confirm rollout checklist'].map((module, index) => ({
    id: 206 - index, projectId: 44, module, ...context, status: index === 2 ? 'Completed' : 'In Progress',
    description: ['Review role mappings and the access policy before the pilot.', 'Configure the approved profiles for the pilot group.',
      'Record the launch checklist with the project team.'][index],
    lead: 'Aditi Shah', developer: index === 1 ? 'Noor Paul' : identity.displayName,
    assigner: index === 1 ? 'Dev Singh' : identity.displayName, start: '2026-11-18', due: '2026-11-25',
    manager: 'Aditi Shah', remark: index === 0 ? 'Confirm the rollout checklist with the project team.' : '',
    workLog: true, dateAccess: true, dateApproval: '', reassignable: true, reference: `T-${206 - index}`, priority: 'High',
    weight: '25', function: 'Development', responsibility: 'Internal', dateReview: null, assignedAt: '2026-11-18',
  }));
  const records: Record<ProjectRecordScope, ProjectRecord[]> = {
    requirement: [{ id: 61, reference: 'RD-61', date: '2026-11-16', status: 'RD Pending', format: '' }],
    understanding: [{ id: 72, reference: 'UD-72', date: '2026-11-18', status: 'UD Pending', format: '' },
      { id: 71, reference: 'UD-71', date: '2026-11-17', status: 'UD Approved By MD', format: '' }],
    kickoff: [],
  };
  const meetingFields = new Map<number, Record<string, string>>();
  const reviewFields = new Map<number, Record<string, string>>();
  const decisionHistory = new Map<number, DocumentDecision[]>();
  const authored = new Map<number, { draft: DocumentDraft; files: Partial<Record<AttachmentKind, PreviewFile>>; revision: string }>();
  const documentReceipts = new Map<string, { payload: string; recordId: number }>();
  const files = new Map<number, { agenda: PreviewFile; plan: PreviewFile | null }>();
  const receipts = new Map<string, { meetingId: number; payload: string }>();
  type PreviewTask = typeof tasks[number];
  const today = '18.11.2026';
  const tokenFor = (number: number) => String(number).padEnd(43, '_');
  const logs = new Map<number, WorkLogEntry[]>([[206, Array.from({ length: 21 }, (_, index) => ({
    id: 180 - index, date: index < 17 ? `${String(17 - index).padStart(2, '0')}.11.2026` : `${48 - index}.10.2026`,
    note: ['Reviewed pilot requirements.', 'Checked the scope with the project lead.', 'Updated the validation checklist.'][index % 3],
    status: 'In-Progress', author: identity.displayName,
  }))]]);
  const mainTasks: (TaskRegisterItem & { projectId: number })[] = [];
  const audit: (TaskRegisterItem & { filter: 'revised' | 'deleted' })[] = [];
  const archived = new Set<number>();
  const projectActivity = new Map<number, string>([[44, '2026-11-18'], [43, '2026-11-19']]);
  const receiptsForTaskWrites = new Map<string, { payload: string; data: object }>();
  const taskRevisions = new Map<number, string>();
  function reportFacts(source: Parameters<Parameters<typeof createReportsPreview>[0]>[0]): ReportFact[] {
    if (source === 'employees') return admin.reportFacts();
    if (source === 'activity') return accountAccess.reportFacts();
    if (source === 'incidents' || source === 'problems') return helpdesk.reportFacts(source === 'incidents' ? 'incident' : 'problem');
    if (source === 'requests') return services.reportFacts();
    const activeTasks = tasks.filter(({ id }) => !archived.has(id));
    const reportTime = (date?: string) => date && /^\d{4}-\d\d-\d\d$/.test(date) ? date + 'T12:00:00Z' : null;
    const taskState = (task: PreviewTask) => {
      if (task.status === 'Completed') return 'Completed';
      if (/hold/i.test(task.status)) return 'On hold';
      if (task.due && task.due < '2026-11-21') return 'Delayed';
      return task.status;
    };
    if (source === 'tasks') return activeTasks.map((task) => {
      const project = projects.find(({ id }) => id === task.projectId);
      return { id: task.id, reference: task.reference ?? 'T-' + task.id, title: task.module, at: reportTime(task.assignedAt),
        owner: task.developer, projectId: task.projectId ?? undefined, ...(project ? { target: { type: 'project' as const, id: project.id } } : {}),
        values: { status: taskState(task), person: task.developer, team: task.lead, project: project?.name ?? 'Standalone',
          function: task.function ?? '', customer: task.customer, due: task.due } };
    });
    return projects.map((project) => {
      const work = activeTasks.filter(({ projectId }) => projectId === project.id);
      const done = work.filter((task) => task.status === 'Completed').length;
      const status = !work.length ? 'No assigned work' : done === work.length ? 'Completed' : work.some((task) => taskState(task) === 'Delayed')
        ? 'Delayed' : work.some((task) => taskState(task) === 'On hold') ? 'On hold' : 'On track';
      return { id: project.id, reference: project.reference, title: project.name, at: reportTime(projectActivity.get(project.id)),
        projectId: project.id, target: { type: 'project', id: project.id }, values: {
          status, function: project.function, suite: project.suite, tool: project.tool, customer: project.customer,
          delivered: done + ' of ' + work.length,
        } };
    });
  }
  const writeEvent = (task: PreviewTask, filter: 'revised' | 'deleted', status: string, detail: string) => {
    taskRevisions.set(task.id, tokenFor(++sequence));
    audit.unshift({ id: sequence, taskId: task.id, title: task.module, status, actor: identity.displayName,
      date: today, detail, archiveRevision: null, filter });
  };
  const personFor = (key: unknown) => roster('managers').find((person) => tokenFor(person.id) === key);
  function consumeImport(resource: string, code: string, fields: AdminValues, apply: boolean) {
    if (resource === 'registrations') return sales.importRegistration(code, fields, apply);
    if (resource !== 'tasks') return false;
    const source = admin.get('project-names', fields.project);
    const project = source?.id === 119 && projects.find(({ id }) => id === 44);
    const candidate = roster('managers').find(({ id }) => rosterCodes[id] === fields.assignee);
    if (!project || !candidate) return false;
    if (!apply) return true;
    const id = saveDaywise({ module: fields.name, description: fields.description || '', priority: 'Medium',
      weight: '0', start: fields.start, due: fields.due, candidate: tokenFor(candidate.id) },
      project, undefined, project.function, project.responsibility);
    return !!id;
  }
  const dates = new Map<number, TaskDates>(tasks.map((task) => [task.id, { taskId: task.id, start: task.start, due: task.due,
    approval: '', requestedStart: '', requestedDue: '', reason: '', revision: null, scheduleRevision: revision,
    requestMode: 'schedule', canApprove: false, history: [], hasMore: false }]));
  dates.get(206)?.history.push(...Array.from({ length: 21 }, (_, index) => ({
    id: 190 - index, start: '2026-11-17', revisedStart: '2026-11-18', due: '2026-11-23', revisedDue: '2026-11-25',
    approvedAt: '2026-11-17', by: identity.displayName, reason: 'Pilot schedule revised.',
  })));
  function recent<T extends { id: number }>(entries: T[], before: unknown, limit = 20) {
    const matched = entries.filter(({ id }) => before === undefined || id < Number(before));
    const items = matched.slice(0, limit);
    const hasMore = matched.length > limit;
    return { items, hasMore, next: hasMore ? items.at(-1)!.id : null };
  }
  function validDates(input: Record<string, unknown>, start: string) {
    const first = taskDay(String(input.start ?? start)), last = taskDay(String(input.due ?? ''));
    return first !== null && last !== null && last >= first;
  }
  function saveDaywise(input: DaywiseDraft, project: Project | undefined, scope?: TaskContext, functionName?: string, responsibility?: string) {
    const id = ++sequence;
    const item: PreviewTask = {
      ...(project ?? scope ?? context), id, projectId: project?.id ?? null, module: input.module, description: input.description,
      start: input.start, due: input.due, status: 'Pending', priority: input.priority, weight: input.weight, reference: `T-${id}`,
      lead: identity.displayName, assigner: identity.displayName, developer: personFor(input.candidate)?.name ?? '',
      dateAccess: true, dateApproval: '', dateReview: null, workLog: true, reassignable: true,
      assignedAt: '2026-11-18', function: project?.function ?? functionName ?? '', responsibility: project?.responsibility ?? responsibility ?? '',
    };
    tasks.unshift(item);
    dates.set(id, { taskId: id, start: item.start, due: item.due, approval: '', requestedStart: '', requestedDue: '', reason: '',
      revision: null, scheduleRevision: tokenFor(id), requestMode: 'schedule', canApprove: false, history: [], hasMore: false });
    return id;
  }
  function proposeDates(id: number, input: Record<string, unknown>) {
    const task = tasks.find((row) => row.id === id), schedule = dates.get(id);
    if (!task || !schedule) return false;
    const pendingRevision = String(++sequence).padEnd(43, '_');
    Object.assign(schedule, { requestedStart: input.start ?? task.start, requestedDue: input.due, reason: input.reason,
      approval: 'Pending', revision: pendingRevision, scheduleRevision: pendingRevision, requestMode: 'none', canApprove: true });
    task.dateApproval = 'Pending';
    task.dateReview = { revision: pendingRevision, start: schedule.requestedStart, due: schedule.requestedDue, reason: schedule.reason, canApprove: true };
    writeEvent(task, 'revised', 'Date change requested', schedule.requestedDue);
    return true;
  }
  function approveDates(id: number) {
    const task = tasks.find((row) => row.id === id), schedule = dates.get(id);
    if (!task || !schedule?.revision) return false;
    schedule.history.unshift({ id: ++sequence, start: task.start, due: task.due, revisedStart: schedule.requestedStart,
      revisedDue: schedule.requestedDue, reason: schedule.reason, by: identity.displayName, approvedAt: '2026-11-18',
      requestedBy: identity.displayName, requestedAt: '2026-11-18' });
    task.start = schedule.requestedStart;
    task.due = schedule.requestedDue;
    task.dateApproval = 'Approved';
    task.dateReview = null;
    Object.assign(schedule, { start: task.start, due: task.due, approval: 'Approved', requestedStart: '', requestedDue: '', reason: '',
      revision: null, scheduleRevision: String(sequence).padEnd(43, '_'), requestMode: 'schedule', canApprove: false });
    writeEvent(task, 'revised', 'Dates approved', `${task.start} to ${task.due}`);
    return true;
  }
  const meetingProjects = new Map<number, number>();
  const recordProject = (recordId: number) => authored.get(recordId)?.draft.id ?? meetingProjects.get(recordId) ?? 44;
  const orderForRecord = (recordId: number) => authored.get(recordId)?.draft.orderId ?? 910;
  const recordPurchaseOrder = (recordId: number) => 'PO-' + orderForRecord(recordId);
  const links = (scope: DocumentDraft['scope'], projectId: number): DocumentLink[] => {
    const eligibleOrders = orders.forDocuments(projectId);
    if (scope === 'requirement') return eligibleOrders;
    return records.requirement.filter(({ id }) => recordProject(id) === projectId).flatMap((record) => {
      const order = eligibleOrders.find(({ id }) => id === orderForRecord(record.id));
      return order ? [{ ...order, id: record.id, reference: record.reference }] : [];
    });
  };
  const documentPeople = [{ id: 13, label: 'Noor Paul' }, { id: 14, label: 'Dev Singh' }];
  const attachment = (target: AttachmentTarget, kind: AttachmentKind) => {
    if (target.scope === 'purchase-order') return kind === 'masked-po' || kind === 'product-features' ? orders.publishAttachment(target.id, kind) : undefined;
    if (recordProject(target.recordId) !== target.id || !records[target.scope].some(({ id }) => id === target.recordId)) return undefined;
    if (kind === 'masked-po' && target.scope !== 'kickoff') return orders.publishAttachment(orderForRecord(target.recordId), kind);
    if (target.scope === 'kickoff') {
      const saved = files.get(target.recordId);
      return kind === 'kickoff-agenda' ? saved?.agenda : kind === 'kickoff-plan' ? saved?.plan ?? undefined : undefined;
    }
    const detail = authored.get(target.recordId);
    const source = detail?.draft.requirementId;
    return detail?.files[kind] ?? (source && target.scope === 'understanding' ? authored.get(source)?.files[kind] : undefined);
  };
  const pendingReview = (status: string) => /\bPending(?: For Approval)?$/.test(status);
  const approvedUnderstanding = (id: number, recordId: number) => records.understanding.find((row) =>
    row.id === recordId && recordProject(row.id) === id && ['UD Approved By MD', 'UD Approved By SI'].includes(row.status)
    && orders.forDocuments(id).some((order) => order.id === orderForRecord(row.id)));
  const recordDetail = (scope: ProjectRecordScope, record: ProjectRecord) => {
    const saved = authored.get(record.id);
    const draft = saved?.draft;
    const linked = draft ? links(draft.scope, draft.id).find(({ id }) => id === (draft.requirementId ?? draft.orderId)) : undefined;
    return { kind: 'project-record-detail', projectId: recordProject(record.id), scope,
    item: record, fields: scope === 'kickoff' ? meetingFields.get(record.id) ?? {} : draft ? {
      ...Object.fromEntries(Object.entries(draft.fields).filter(([, text]) => text.trim())),
      purchaseOrder: recordPurchaseOrder(record.id), ...(draft.requirementId ? { requirementReference: linked?.reference } : {}),
      submittedBy: identity.displayName, productManager: linked?.productManager, suite: linked?.suite, tool: linked?.tool, function: linked?.function,
      ...(draft.leadId ? { teamLead: documentPeople.find(({ id }) => id === draft.leadId)?.label } : {}),
      ...(draft.developerIds.length ? { developers: documentPeople.filter(({ id }) => draft.developerIds.includes(id)).map(({ label }) => label).join(', ') } : {}),
      ...reviewFields.get(record.id),
    } : {
      purchaseOrder: recordPurchaseOrder(record.id), submittedBy: 'Rohan Mehta', designation: 'Sales initiator', productManager: 'Noor Paul',
      function: 'Development', suite: context.suite, tool: context.tool, requirementReference: 'RD-61',
      description: 'Access rollout for the Riverside pilot group.', requirementNote: 'Confirm pilot users before launch.',
      projectDescription: 'Introduce managed VPN access for the Riverside team.', objectives: 'Give the pilot group secure remote access.',
      projectScope: 'Pilot users, managed devices, access policies, and handover.', functional: 'Role-based VPN access with managed profiles.',
      nonfunctional: 'Reliable connection and auditable access.', technical: 'Integrate with the existing directory.',
      start: '2026-11-18', end: '2026-11-25', teamLead: 'Aditi Shah', developers: 'Noor Paul, Dev Singh', ...reviewFields.get(record.id),
    }, ...(pendingReview(record.status) ? { review: { revision: saved?.revision ?? revision, canReject: scope === 'understanding' } } : {}),
    ...(decisionHistory.has(record.id) ? { reviewHistory: decisionHistory.get(record.id)?.slice(0, 30) } : {}),
    ...(saved && (pendingReview(record.status) || record.status === 'UD Rejected By MD') ? { canEdit: true } : {}) };
  };

  async function request(url: string, init: RequestInit) {
    if (init.signal?.aborted) throw new Error('Preview request canceled');
    const path = new URL(url).pathname.split('/mobile/v1/auth/')[1];
    const input = typeof init.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : {};
    const response = (data: object | null, status = 200) => ({ ok: status >= 200 && status < 300, status, url,
      headers: new Headers({ 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }), json: async () => data });
    const missing = (reason: string) => response({ kind: 'rejected', reason }, 404);
    const session = () => ({ kind: 'authenticated', identity, sessionToken: token, expiresAt: Date.now() + 8 * 60 * 60_000 });
    if (path === 'sign-in') { signedIn = true; return response(session()); }
    if (!signedIn || new Headers(init.headers).get('authorization') !== `Bearer ${token}`) return response({ kind: 'rejected', reason: 'expired' }, 401);
    const accountResponse = accountAccess.handle(path, input, response);
    if (accountResponse) return accountResponse;
    const reportResponse = reports.handle(path, input, response);
    if (reportResponse) return reportResponse;
    const adminResponse = admin.handle(path, input, response);
    if (adminResponse) return adminResponse;
    const specialistResponse = specialist.handle(path, input, response);
    if (specialistResponse) return specialistResponse;
    const salesResponse = sales.handle(path, input, response);
    if (salesResponse) return salesResponse;
    const orderResponse = orders.handle(path, input, response);
    if (orderResponse) return orderResponse;
    const deskResponse = helpdesk.handle(path, input, response);
    if (deskResponse) return deskResponse;
    const serviceResponse = services.handle(path, input, response);
    if (serviceResponse) return serviceResponse;
    const id = Number(input.id);
    const project = projects.find((row) => row.id === id);
    const task = tasks.find((row) => row.id === id && !archived.has(id));
    const scope = input.scope as ProjectRecordScope;
    const record = records[scope]?.find((row) => row.id === input.recordId && recordProject(row.id) === id);
    const match = (text: string) => text.toLowerCase().includes(String(input.query ?? '').toLowerCase());
    const taskPage = (rows: AssignedTask[]) => response({ kind: 'assigned-tasks', ...recent(rows.filter(({ id }) => !archived.has(id)), input.before, 30),
      ...(path === 'projects/tasks' ? { projectId: id } : {}), ...(path === 'projects/publishing/tasks' ? { orderId: id } : {}) });
    const reject = (reason: string, status = 409, detail: object = {}) => response({ kind: 'rejected', reason, ...detail }, status);
    const writeKey = typeof input.requestKey === 'string' ? `${path}:${input.requestKey}` : '';
    const payload = writeKey ? JSON.stringify(input) : '';
    const receipt = receiptsForTaskWrites.get(writeKey);
    const confirm = (data: object) => {
      if (writeKey) receiptsForTaskWrites.set(writeKey, { payload, data });
      return response(data);
    };
    if (receipt) return receipt.payload === payload ? response(receipt.data)
      : reject(path === 'projects/create' ? 'project-request-conflict'
        : path?.startsWith('tasks/assignments/') ? 'task-assignment-conflict' : 'task-activity-conflict');
    switch (path) {
      case 'session': return response(session());
      case 'sign-out': signedIn = false; return response(null, 204);
      case 'workspace': return response(helpdesk.summary());
      case 'projects/list': return response({ kind: 'projects', ...recent(projects.filter((row) => (!input.saved || row.favorite)
        && match([row.name, row.customer, row.reference].join(' '))), input.before, 30) });
      case 'projects/detail': return project ? response({ kind: 'project', item: project }) : missing('project-not-found');
      case 'projects/favorite':
        if (!project) return missing('project-not-found');
        project.favorite = input.favorite === true;
        return response({ kind: 'project-favorite', projectId: id, favorite: project.favorite });
      case 'projects/create-options': {
        const options = catalogPage(contexts().filter((entry) => match([entry.customer, entry.suite, entry.tool].join(' '))), input.afterContext);
        const functions = catalogPage(admin.labels('functions').filter((label) => typeof input.functionQuery !== 'string'
          || label.toLowerCase().includes(input.functionQuery.toLowerCase())), input.afterFunction);
        return response({ kind: 'project-create-options', contexts: options.items, functions: functions.items,
          responsibilities: admin.labels('responsibilities').slice(0, 30), moreContexts: options.hasMore, moreFunctions: functions.hasMore,
          nextContext: options.next, nextFunction: functions.next });
      }
      case 'projects/create': {
        if (!writeKey || typeof input.name !== 'string' || !input.name.trim() || input.name.trim().length > 200) {
          return reject('invalid-project-draft', 400);
        }
        const requested = input.context as TaskContext | undefined;
        const selected = requested && contexts().find((entry) => entry.customer === requested.customer && entry.suite === requested.suite && entry.tool === requested.tool);
        if (!selected) {
          return reject('project-context-unavailable', 400);
        }
        if (!admin.labels('functions').includes(String(input.function))) return reject('project-function-unavailable', 400);
        if (!admin.labels('responsibilities').includes(String(input.responsibility))) return reject('invalid-project-draft', 400);
        if (projects.some((row) => row.name.toLowerCase() === String(input.name).trim().toLowerCase()
          && row.customer === selected.customer && row.suite === selected.suite && row.tool === selected.tool
          && row.function === input.function && row.responsibility === input.responsibility)) return reject('project-duplicate');
        const item: Project = { id: ++sequence, name: input.name.trim(), ...selected,
          function: String(input.function), responsibility: String(input.responsibility), reference: `P-${sequence}`, favorite: false };
        for (const [resource, label] of [['customers', item.customer], ['suites', item.suite], ['tools', item.tool],
          ['functions', item.function], ['responsibilities', item.responsibility]]) {
          const reference = admin.active(resource).find(({ fields }) => fields.name === label);
          if (reference) admin.retain(resource, reference.code);
        }
        projects.unshift(item);
        projectActivity.set(item.id, '2026-11-21');
        return confirm({ kind: 'project-created', item: { ...item } });
      }
      case 'projects/records': {
        if (!project) return missing('project-not-found');
        const group = (key: ProjectRecordScope) => recent(records[key].filter((item) => recordProject(item.id) === id), undefined);
        return response({ kind: 'project-records', projectId: id, requirements: group('requirement'), understanding: group('understanding'), kickoff: group('kickoff') });
      }
      case 'projects/records/page': {
        if (!project || !records[scope]) return missing('project-not-found');
        return response({ kind: 'project-record-page', projectId: id, scope, ...recent(records[scope].filter((item) => recordProject(item.id) === id), input.before) });
      }
      case 'projects/documents/options': {
        if (!project) return missing('project-not-found');
        if (scope !== 'requirement' && scope !== 'understanding') return reject('invalid-document', 400);
        const saved = input.recordId === undefined ? undefined : authored.get(Number(input.recordId));
        if (input.recordId !== undefined && (!record || saved?.draft.scope !== scope || !recordDetail(scope, record).canEdit)) return missing('project-not-found');
        const linkId = saved ? saved.draft.requirementId ?? saved.draft.orderId : null;
        const options = recent(links(scope, id).filter((item) => linkId ? item.id === linkId : match(item.reference + ' ' + item.purchaseOrder)), input.before, 30);
        return response({ kind: 'document-options', projectId: id, scope, recordId: input.recordId ?? null, links: options.items,
          next: options.next, leads: documentPeople, developers: documentPeople,
          ...(saved ? { edit: { revision: saved.revision, linkId, fields: saved.draft.fields, leadId: saved.draft.leadId,
            developerIds: saved.draft.developerIds, files: Object.fromEntries(Object.entries(saved.files).map(([category, asset]) => [category, asset.name])) } } : {}) });
      }
      case 'projects/documents/submit': {
        const draft = input.details as DocumentDraft;
        const uploads = input.files as Partial<Record<AttachmentKind, PreviewFile>>;
        if (!draft || !projects.some(({ id }) => id === draft.id)) return missing('project-not-found');
        if ((draft.scope !== 'requirement' && draft.scope !== 'understanding') || !draft.fields || !validDocumentFields(draft.scope, draft.fields)
          || !Array.isArray(draft.developerIds) || !draft.requestKey || !uploads) return reject('invalid-document', 400);
        const fingerprint = JSON.stringify(input);
        const previous = documentReceipts.get(draft.requestKey);
        const result = (recordId: number) => response({ kind: 'project-document-saved', projectId: draft.id, scope: draft.scope, recordId });
        if (previous) return previous.payload === fingerprint ? result(previous.recordId) : reject('document-conflict');
        const linked = links(draft.scope, draft.id).find(({ id }) => id === (draft.requirementId ?? draft.orderId));
        if (!linked || linked.orderId !== draft.orderId) return missing('project-not-found');
        const saved = draft.recordId ? authored.get(draft.recordId) : undefined;
        const existing = records[draft.scope].find(({ id }) => id === draft.recordId && recordProject(id) === draft.id);
        if (draft.recordId && (!existing || !saved || saved.revision !== draft.revision || !recordDetail(draft.scope, existing).canEdit
          || saved.draft.requirementId !== draft.requirementId || saved.draft.orderId !== draft.orderId)) return reject('document-conflict');
        const nextFiles = { ...saved?.files, ...uploads };
        const fileKind = documentFiles[draft.scope][0][0];
        if (!nextFiles[fileKind] || Object.keys(uploads).some((kind) => !documentFiles[draft.scope].some(([part]) => part === kind))) {
          return reject('invalid-document', 400);
        }
        const newRevision = tokenFor(++sequence);
        const recordId = existing?.id ?? sequence;
        const prefix = draft.scope === 'requirement' ? 'RD' : 'UD';
        const pending = prefix + ' Pending For Approval';
        const item = existing ?? { id: recordId, reference: prefix + '-' + recordId, date: '2026-11-18', format: '', status: pending };
        if (!existing) records[draft.scope].unshift(item);
        item.status = pending;
        reviewFields.delete(recordId);
        authored.set(recordId, { draft, files: nextFiles, revision: newRevision });
        documentReceipts.set(draft.requestKey, { payload: fingerprint, recordId });
        return result(recordId);
      }
      case 'projects/records/detail': return record ? response(recordDetail(scope, record)) : missing('project-not-found');
      case 'projects/records/review':
        if (!record) return missing('project-not-found');
        if (!pendingReview(record.status) || input.revision !== (authored.get(record.id)?.revision ?? revision)) return reject('project-review-conflict');
        record.status = scope === 'requirement' ? 'RD Approved' : input.decision === 'approve' ? 'UD Approved By MD' : 'UD Rejected By MD';
        const reason = input.decision === 'reject' ? String(input.reason) : '';
        reviewFields.set(record.id, { reviewedBy: identity.displayName, reviewedAt: '2026-11-18',
          ...(input.decision === 'reject' ? { rejectedBy: identity.displayName, rejectedDate: '2026-11-18', rejectionReason: reason } : {}) });
        const event = { id: ++sequence, status: record.status, actor: identity.displayName, at: '2026-11-18', reason };
        decisionHistory.set(record.id, [event, ...(decisionHistory.get(record.id) ?? [])]);
        const saved = authored.get(record.id);
        if (saved) saved.revision = tokenFor(sequence);
        return response(recordDetail(scope, record));
      case 'projects/records/review-queue': {
        const mode = input.mode ?? 'pending';
        const items = (records[scope] ?? []).filter((row) => mode === 'submitted' || row.status.includes(mode === 'approved' ? 'Approved' : mode === 'rejected' ? 'Rejected' : 'Pending'));
        return response({ kind: 'project-review-queue', scope, mode, ...recent(items.map((row) => {
          const project = projects.find(({ id }) => id === recordProject(row.id))!;
          return { ...row, projectId: project.id, projectName: project.name, projectReference: project.reference,
            decisionDate: mode === 'rejected' ? '2026-11-18' : '' };
        }), input.before, 30) });
      }
      case 'projects/kickoff/register': {
        const items = records.kickoff.filter((row) => row.status === 'Meeting Scheduled').map((row) => ({
          ...row, projectId: recordProject(row.id), projectName: projects.find(({ id }) => id === recordProject(row.id))!.name,
          purchaseOrder: meetingFields.get(row.id)?.purchaseOrder ?? '', understanding: meetingFields.get(row.id)?.understandingReference ?? '',
        }));
        return response({ kind: 'kickoff-register', ...recent(items.filter((row) => match([row.reference, row.projectName, row.purchaseOrder, row.understanding].join(' '))), input.before, 30) });
      }
      case 'projects/kickoff/options': {
        const understanding = approvedUnderstanding(id, Number(input.recordId));
        if (!understanding) return missing('project-not-found');
        return response({ kind: 'kickoff-options', projectId: id, recordId: input.recordId,
        purchaseOrder: recordPurchaseOrder(understanding.id), understanding: understanding.reference,
        kickoffStatus: records.kickoff.some((row) => recordProject(row.id) === id && meetingFields.get(row.id)?.understandingReference === understanding.reference) ? 'Meeting Scheduled' : '', rooms,
        timeZone: 'Asia/Kolkata', providers: ['zoom', 'teams', 'webex', 'GMeet'],
        ...Object.fromEntries((['heads', 'sales', 'managers'] as const).map((key) => [key, roster(key).filter((person) => match(person.name))])),
        headsMore: false, salesMore: false, managersMore: false });
      }
      case 'projects/attachments/list': {
        const target = input as unknown as AttachmentTarget;
        const kinds: AttachmentKind[] = target.scope === 'purchase-order' ? ['masked-po', 'product-features']
          : scope === 'kickoff' ? ['kickoff-agenda', 'kickoff-plan']
            : scope === 'requirement' ? ['requirement-file', 'masked-po', 'scope-of-work', 'rfp', 'other']
              : scope === 'understanding' ? ['understanding-file', 'other-understanding', 'requirement-file', 'masked-po', 'scope-of-work', 'rfp', 'other'] : [];
        const items = kinds.flatMap((kind) => {
          const asset = attachment(target, kind);
          return asset ? [{ kind, name: asset.name, mimeType: asset.mimeType ?? 'application/octet-stream' }] : [];
        });
        return response({ kind: 'project-attachments', ...input, items });
      }
      case 'projects/tasks': return project ? taskPage(tasks.filter((row) => row.projectId === id &&
        match([row.reference, row.module, row.description, row.developer, row.status].join(' ')))) : missing('project-not-found');
      case 'projects/main-tasks': return project ? response({ kind: 'project-main-tasks', projectId: id,
        ...recent(mainTasks.filter((row) => row.projectId === id), input.before, 30) }) : missing('project-not-found');
      case 'tasks/assigned-by-me': case 'tasks/assigned-to-me': case 'tasks/assignments/list':
        return taskPage(tasks.filter((row) => row.status !== 'Completed' && (path === 'tasks/assigned-by-me' ? row.assigner === identity.displayName
          : path === 'tasks/assigned-to-me' ? row.developer === identity.displayName : row.lead === identity.displayName)));
      case 'tasks/completed': return taskPage(tasks.filter((row) => row.status === 'Completed'));
      case 'tasks/work-log': {
        if (!task) return missing('task-not-found');
        const entries = logs.get(id) ?? [];
        return response({ kind: 'task-work-log', taskId: id, ...recent(entries, input.before), date: today,
          completed: task.status === 'Completed', loggedToday: task.status !== 'Completed' && entries.some((entry) => entry.date === today) });
      }
      case 'tasks/progress': case 'tasks/complete': {
        if (!task) return missing('task-not-found');
        const complete = path === 'tasks/complete';
        const result = { kind: complete ? 'task-completed' : 'task-progress-saved', taskId: id };
        if (task.status === 'Completed') return complete ? response(result) : reject('task-closed');
        const entries = logs.get(id) ?? [];
        if (!complete && entries.some((entry) => entry.date === today)) return reject('progress-already-logged');
        if (!complete && (typeof input.note !== 'string' || !input.note.trim())) return reject('invalid-work-log', 400);
        if (complete) task.status = 'Completed';
        const entryId = ++sequence;
        logs.set(id, [{ id: entryId, date: today, note: String(input.note ?? 'Task completed'), status: complete ? 'Completed' : 'In-Progress',
          author: identity.displayName, ...(complete ? {} : { actions: { revision: tokenFor(entryId), edit: true, remove: true } }) }, ...entries]);
        writeEvent(task, 'revised', complete ? 'Completed' : 'Progress recorded', String(input.note ?? 'Task completed'));
        return response(result);
      }
      case 'tasks/work-log/edit': case 'tasks/work-log/delete': {
        if (!task) return missing('task-not-found');
        const entries = logs.get(id) ?? [];
        const entry = entries.find((row) => row.id === input.entryId);
        const remove = path.endsWith('/delete');
        if (!writeKey || !entry?.actions || entry.actions.revision !== input.revision ||
            (remove ? !entry.actions.remove : !entry.actions.edit)) return reject('task-activity-conflict');
        if (!remove && (typeof input.note !== 'string' || !input.note.trim() || input.note.length > 255)) return reject('invalid-work-log', 400);
        const previous = entry.note;
        if (remove) logs.set(id, entries.filter((row) => row.id !== entry.id));
        else { entry.note = String(input.note); entry.actions.revision = tokenFor(++sequence); }
        writeEvent(task, remove ? 'deleted' : 'revised', remove ? 'Progress entry removed' : 'Progress entry updated',
          remove ? previous : `Previous: ${previous}\nUpdated: ${entry.note}`);
        return confirm({ kind: remove ? 'work-log-deleted' : 'work-log-edited', taskId: id, entryId: entry.id });
      }
      case 'tasks/activity/list': {
        const items = input.filter === 'today' ? tasks.filter(({ id, assignedAt }) => !archived.has(id) && assignedAt === '2026-11-18')
          .map((row) => ({ id: row.id, taskId: row.id, title: row.module, status: row.status, actor: row.assigner,
            date: row.assignedAt, detail: row.description, archiveRevision: row.status === 'Completed' ? null : taskRevisions.get(row.id) ?? revision }))
          : audit.filter((row) => row.filter === input.filter);
        return response({ kind: 'task-activity', filter: input.filter, ...recent(items, input.before, 30) });
      }
      case 'tasks/activity/archive': {
        const items = input.items as { id: number; revision: string }[];
        if (!writeKey || !Array.isArray(items) || !items.length || items.length > 30 || new Set(items.map(({ id }) => id)).size !== items.length) return reject('task-activity-conflict');
        const selected = items.map((item) => tasks.find((row) => row.id === item.id && !archived.has(row.id) && row.status !== 'Completed'
          && (taskRevisions.get(row.id) ?? revision) === item.revision));
        if (selected.some((item) => !item)) return reject('task-activity-conflict');
        for (const row of selected) if (row) { archived.add(row.id); writeEvent(row, 'deleted', 'Task removed', row.description); }
        return confirm({ kind: 'task-activity-archived', taskIds: items.map(({ id }) => id).sort((a, b) => a - b) });
      }
      case 'tasks/dates/list': return taskPage(tasks.filter((row) => row.status !== 'Completed' && (input.queue !== 'review' || row.dateReview?.canApprove)));
      case 'tasks/dates/detail': {
        const schedule = dates.get(id);
        if (!task || !schedule) return missing('task-not-found');
        const history = recent(schedule.history, input.historyBefore);
        return response({ kind: 'task-dates', ...schedule, history: history.items, hasMore: history.hasMore, historyNext: history.next });
      }
      case 'tasks/dates/request':
        if (!task) return missing('task-not-found');
        if (dates.get(id)?.revision || (input.revision !== undefined && input.revision !== dates.get(id)?.scheduleRevision))
          return reject('date-change-conflict');
        if (!validDates(input, task.start)) return reject('date-range', 400);
        return proposeDates(id, input) ? response({ kind: 'task-dates-requested', taskId: id }) : missing('task-not-found');
      case 'tasks/dates/approve':
        if (!task) return missing('task-not-found');
        return input.revision === dates.get(id)?.revision && approveDates(id)
          ? response({ kind: 'task-dates-approved', taskId: id }) : reject('date-change-conflict');
      case 'tasks/dates/request-batch': case 'tasks/dates/approve-batch': {
        const items = input.items as { id: number; [key: string]: unknown }[];
        if (items.some((item) => !dates.has(item.id) || archived.has(item.id))) return missing('task-not-found');
        const proposing = path.endsWith('request-batch');
        for (const item of items) {
          const schedule = dates.get(item.id)!;
          if (item.revision !== (proposing ? schedule.scheduleRevision : schedule.revision) || (proposing && schedule.revision)
              || new Set(items.map(({ id }) => id)).size !== items.length) return reject('date-change-conflict', 409, { taskId: item.id });
          if (proposing && !validDates(item, schedule.start)) return reject('date-range', 400, { taskId: item.id });
        }
        for (const item of items) {
          if (path.endsWith('request-batch')) proposeDates(item.id, item);
          else approveDates(item.id);
        }
        return response({ kind: path.endsWith('request-batch') ? 'task-date-batch-requested' : 'task-date-batch-approved', taskIds: items.map((item) => item.id).sort((a, b) => a - b) });
      }
      case 'tasks/assignments/contexts': {
        const items = contexts().filter((entry) => match([entry.customer, entry.suite, entry.tool].join(' ')));
        return response({ kind: 'task-contexts', ...catalogPage(items, input.after),
          functions: admin.labels('functions').slice(0, 30), responsibilities: admin.labels('responsibilities').slice(0, 30) });
      }
      case 'tasks/assignments/options': case 'tasks/assignments/project-options': case 'tasks/assignments/main-options': case 'tasks/assignments/standalone-options': return response({ kind: 'task-assignees',
        id: path.endsWith('standalone-options') ? null : id, revision: path.endsWith('/options') ? revision : null, context: input.context ?? context,
        ...catalogPage(roster('managers').filter((person) => match(person.name)).map((person) => ({ key: tokenFor(person.id), name: person.name, role: 'Implementor', lead: 'Aditi Shah', manager: 'Aditi Shah' })), input.after) });
      case 'tasks/assignments/create': case 'tasks/assignments/standalone-create': {
        const standalone = path.endsWith('standalone-create');
        if (!standalone && !project) return missing('project-not-found');
        if (!personFor(input.candidate)) return reject('candidate-unavailable', 400);
        const taskId = saveDaywise(input as DaywiseDraft, standalone ? undefined : project, input.context as TaskContext,
          String(input.function ?? ''), String(input.responsibility ?? ''));
        return confirm({ kind: 'task-created', projectId: standalone ? null : id, taskId });
      }
      case 'tasks/assignments/create-main': {
        if (!project) return missing('project-not-found');
        const person = personFor(input.candidate);
        if (!person) return reject('candidate-unavailable');
        if (!validDates(input, '') || !String(input.module ?? '').trim() ||
            input.function !== project.function || input.responsibility !== project.responsibility) return reject('invalid-task-draft', 400);
        const taskId = ++sequence;
        mainTasks.unshift({ projectId: id, id: taskId, taskId, title: String(input.module), status: 'Pending', actor: person.name, date: String(input.due),
          detail: [input.description, input.remark].filter(Boolean).join('\n'), archiveRevision: null });
        return confirm({ kind: 'main-task-created', projectId: id, taskId });
      }
      case 'tasks/assignments/create-daywise-batch': {
        if (!project) return missing('project-not-found');
        const items = input.items as DaywiseDraft[];
        if (!writeKey || !Array.isArray(items) || items.length < 2 || items.length > 20) return reject('invalid-task-draft', 400);
        for (const item of items) {
          if (!validDates(item, '') || !item.module?.trim() || !item.description?.trim() || !/^\d{1,3}(?:\.\d{1,2})?$/.test(item.weight)) return reject('invalid-task-draft', 400);
          if (!personFor(item.candidate)) return reject('candidate-unavailable');
        }
        const used = tasks.filter((row) => !archived.has(row.id) && row.customer === project.customer && row.tool === project.tool
          && row.function === project.function).reduce((sum, row) => sum + Math.round(Number(row.weight) * 100), 0);
        if (items.reduce((sum, row) => sum + Math.round(Number(row.weight) * 100), used) > 10000) return reject('task-weight-limit');
        return confirm({ kind: 'daywise-tasks-created', projectId: id, taskIds: items.map((item) => saveDaywise(item, project)) });
      }
      case 'tasks/assignments/reassign':
        if (!task) return missing('task-not-found');
        const candidate = personFor(input.candidate);
        if (!candidate) return reject('candidate-unavailable', 400);
        task.developer = candidate.name;
        writeEvent(task, 'revised', 'Reassigned', task.developer);
        return response({ kind: 'task-reassigned', taskId: id });
      case 'tasks/assignments/reassign-bulk': {
        const items = input.items as { id: number; candidate: string }[];
        if (items.some((item) => !tasks.some((row) => row.id === item.id))) return missing('task-not-found');
        if (items.some((item) => !personFor(item.candidate))) return reject('candidate-unavailable', 400);
        for (const item of items) {
          const task = tasks.find((row) => row.id === item.id)!;
          task.developer = personFor(item.candidate)!.name;
          writeEvent(task, 'revised', 'Reassigned', task.developer);
        }
        return response({ kind: 'tasks-reassigned', taskIds: items.map((item) => item.id).sort((a, b) => a - b) });
      }
      case 'projects/publishing/tree': {
        const scoped = projects.filter((row) => (!input.phase || row.function === input.phase)
          && (!input.suite || row.suite === input.suite) && (!input.tool || row.tool === input.tool));
        const labels = [...new Set(scoped.map((row) => !input.phase ? row.function : !input.suite ? row.suite : !input.tool ? row.tool : row.customer))]
          .filter((label) => match(label) && (typeof input.after !== 'string' || label > input.after)).sort();
        const items = labels.slice(0, 30).map((label) => {
          const projectIds = new Set(scoped.filter(({ customer }) => customer === label).map(({ id }) => id));
          const weight = tasks.filter((row) => row.projectId !== null && projectIds.has(row.projectId)
            && !archived.has(row.id) && row.status === 'Completed').reduce((total, row) => total + Number(row.weight || 0), 0);
          return { label, completedWeight: input.tool ? String(Math.min(weight, 100)) : null };
        });
        return response({ kind: 'publish-tree', items, next: labels.length > 30 ? items.at(-1)?.label : null });
      }
      case 'projects/publishing/orders': return response(orders.publishList(input));
      case 'projects/publishing/order': {
        const detail = orders.publishOrder(id);
        return detail ? response(detail) : missing('publishing-not-found');
      }
      case 'projects/publishing/tasks': {
        const order = orders.publishable(id);
        return order ? taskPage(tasks.filter((row) => row.projectId === order.project!.id && row.customer === order.customer
          && row.suite === order.suite && row.tool === order.tool)) : missing('publishing-not-found');
      }
      default: return response({ kind: 'rejected', reason: 'frontend-preview-unavailable' }, 501);
    }
  }
  function schedule(draft: KickoffDraft, agenda: PreviewFile, plan: PreviewFile | null) {
    if (!signedIn) throw new AuthError('expired');
    if (!approvedUnderstanding(draft.id, draft.recordId)) throw new AuthError('not-found');
    const payload = JSON.stringify([draft, agenda, plan]);
    const previous = receipts.get(draft.requestKey);
    if (previous) {
      if (previous.payload !== payload) throw new AuthError('kickoff-conflict');
      return previous.meetingId;
    }
    if (!validKickoffTime(draft.time)) throw new AuthError('invalid-kickoff');
    for (const group of ['heads', 'sales', 'managers'] as const) {
      if (!draft[group].length || draft[group].some((id) => !roster(group).some((person) => id === person.id))) {
        throw new AuthError('kickoff-participants-unavailable');
      }
    }
    const meetingId = ++sequence;
    records.kickoff.unshift({ id: meetingId, reference: `M-${meetingId}`, date: draft.time, status: 'Meeting Scheduled', format: draft.mode });
    const names = (group: keyof typeof participants) => roster(group).filter((person) => draft[group].includes(person.id)).map((person) => person.name).join(', ');
    meetingProjects.set(meetingId, draft.id);
    meetingFields.set(meetingId, { purchaseOrder: recordPurchaseOrder(draft.recordId), understandingReference: `UD-${draft.recordId}`,
      projectHead: names('heads'), salesManager: names('sales'), productManager: names('managers'),
      ...(draft.mode === 'Physical Mode' ? { room: draft.rooms.join(', ') } : { conference: draft.provider, meetingLink: draft.connection }) });
    files.set(meetingId, { agenda, plan });
    receipts.set(draft.requestKey, { meetingId, payload });
    return meetingId;
  }
  return { request, schedule, attachment, specialistAttachment: specialist.attachment, salesAttachment: sales.attachment,
    orderAttachment: orders.attachment, orderExportRows: orders.exportRows, deskAttachment: helpdesk.attachment,
    serviceAttachment: services.attachment, adminDownload: admin.download, reportExport: reports.exportRows };
}

export const preview = createFrontendPreview();
