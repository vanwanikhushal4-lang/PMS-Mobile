import { decodeContactAccess, type ContactAccess } from '../future/account-contract.ts';
import { isCatalogCursor } from '../common/parsers.ts';
import { decodeTaskContext, type TaskContext } from '../tasks/tasks-contract.ts';
import type { ProjectStaffing } from './team-contract.ts';

export type Project = {
  id: number;
  name: string;
  customer: string;
  function: string;
  responsibility: string;
  suite: string;
  tool: string;
  reference: string;
  favorite: boolean;
  progress?: ProjectProgress;
  staffing?: ProjectStaffing;
};
export type ProjectProgress = {
  total: number; open: number; completed: number; overdue: number; blocked: number;
};
export type ProjectPage = { items: Project[]; next: number | null };
export type ProjectDraft = {
  name: string; function: string; responsibility: string; context: TaskContext; requestKey: string;
  projectManagerId?: number; teamLeadId?: number;
};
export type Profile = { email: string; phone: string; location: string; site: string; department: string; subdepartment: string; branch?: string; contactAccess?: ContactAccess };
export type ProjectRecord = { id: number; reference: string; date: string; status: string; format: string };
export type ProjectRecordGroup = { items: ProjectRecord[]; hasMore: boolean; next?: number | null };
export type ProjectRecords = { projectId: number; requirements: ProjectRecordGroup; understanding: ProjectRecordGroup; kickoff: ProjectRecordGroup };
export type ProjectRecordScope = 'requirement' | 'understanding' | 'kickoff';
export type ProjectRecordTarget = { scope: ProjectRecordScope; id: number; recordId: number };
export type DocumentReviewScope = Exclude<ProjectRecordScope, 'kickoff'>;
export type DocumentQueueMode = 'pending' | 'approved' | 'rejected' | 'submitted';
export type DocumentReviewDecision = { decision: 'approve'; revision: string } | { decision: 'reject'; revision: string; reason: string };
export type DocumentDecision = { id: number; status: string; actor: string; at: string; reason: string };
export type ProjectRecordDetail = { item: ProjectRecord; fields: Record<string, string>;
  review: { revision: string; canReject: boolean; approvedStatus?: 'UD Approved By SI' } | null; canEdit?: boolean; reviewHistory?: DocumentDecision[] };
export type DocumentReviewItem = ProjectRecord & { projectId: number; projectName: string; projectReference: string; decisionDate: string };
export type DocumentReviewPage = { items: DocumentReviewItem[]; next: number | null };

export const projectRecordTitles: Record<ProjectRecordScope, string> = {
  requirement: 'Requirement document', understanding: 'Understanding document', kickoff: 'Kickoff meeting',
};

export const projectRecordSections: Record<ProjectRecordScope, readonly {
  title: string;
  rows: readonly (readonly [string, string])[];
}[]> = {
  requirement: [
    { title: 'Requirements', rows: [['description', 'Description'], ['requirementNote', 'Requirement note']] },
    { title: 'Review', rows: [['reviewedBy', 'Reviewed by'], ['reviewedAt', 'Reviewed at']] },
    { title: 'Submission', rows: [['purchaseOrder', 'Purchase order'], ['submittedBy', 'Submitted by'], ['designation', 'Designation'],
      ['productManager', 'Product manager'], ['function', 'Function'], ['suite', 'Product suite'], ['tool', 'Product tool']] },
  ],
  understanding: [
    { title: 'Project plan', rows: [['projectDescription', 'Project description'], ['objectives', 'Objectives'], ['projectScope', 'Scope'],
      ['start', 'Start date'], ['end', 'End date']] },
    { title: 'Requirements', rows: [['functional', 'Functional requirements'], ['nonfunctional', 'Nonfunctional requirements'],
      ['technical', 'Technical requirements']] },
    { title: 'Review', rows: [['reviewedBy', 'Reviewed by'], ['reviewedAt', 'Reviewed at'], ['rejectedBy', 'Rejected by'], ['rejectedDate', 'Rejection date'], ['rejectionReason', 'Rejection reason']] },
    { title: 'Document notes', rows: [['description', 'Description'], ['requirementNote', 'Requirement note'],
      ['understandingNote', 'Understanding note']] },
    { title: 'Submission', rows: [['purchaseOrder', 'Purchase order'], ['requirementReference', 'Requirement document'],
      ['submittedBy', 'Submitted by'], ['designation', 'Designation'], ['productManager', 'Product manager'], ['teamLead', 'Team lead'],
      ['developers', 'Developers'], ['function', 'Function'], ['suite', 'Product suite'], ['tool', 'Product tool']] },
  ],
  kickoff: [
    { title: 'Meeting logistics', rows: [['conference', 'Video conference'], ['meetingLink', 'Meeting link'], ['telephone', 'Telephone'],
      ['room', 'Room type'], ['roomCapacity', 'Room capacity'], ['meetingResource', 'Meeting resource'], ['resources', 'Additional resources']] },
    { title: 'Participants', rows: [['projectHead', 'Project head'], ['salesManager', 'Sales manager'], ['productManager', 'Product manager'],
      ['attendees', 'Attendees']] },
    { title: 'References', rows: [['purchaseOrder', 'Purchase order'], ['understandingReference', 'Understanding document']] },
  ],
};

export function isProjectRecordScope(value: unknown): value is ProjectRecordScope {
  return value === 'requirement' || value === 'understanding' || value === 'kickoff';
}

function object(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
function label(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 500;
}
function id(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}

export function decodeProfile(value: unknown): Profile | null {
  const record = object(value);
  if (record?.kind !== 'profile') return null;
  const { email, phone, location, site, department, subdepartment, branch } = record;
  const contactAccess = decodeContactAccess(record.contactAccess);
  if (record.contactAccess !== undefined && !contactAccess) return null;
  return label(email) && label(phone) && label(location) && label(site) && label(department) && label(subdepartment)
    && (branch === undefined || label(branch))
    ? { email, phone, location, site, department, subdepartment, ...(branch === undefined ? {} : { branch }),
      ...(contactAccess ? { contactAccess } : {}) } : null;
}

function project(value: unknown): Project | null {
  const row = object(value);
  if (!row) return null;
  const { id: number, name, customer, function: work, responsibility, suite, tool, reference, favorite = false } = row;
  return id(number) && label(name) && label(customer) && label(work) && label(responsibility) && label(suite) && label(tool) && label(reference)
    && typeof favorite === 'boolean' ? { id: number, name, customer, function: work, responsibility, suite, tool, reference, favorite } : null;
}

export function decodeProject(value: unknown): Project | null {
  const body = object(value);
  return body?.kind === 'project' ? project(body.item) : null;
}

export function decodeCreatedProject(value: unknown): Project | null {
  const body = object(value);
  return body?.kind === 'project-created' ? project(body.item) : null;
}

export function decodeProjectCreateOptions(value: unknown, filters: { afterContext?: string; afterFunction?: string } = {}) {
  const body = object(value);
  if (body?.kind !== 'project-create-options' || typeof body.moreContexts !== 'boolean' || typeof body.moreFunctions !== 'boolean'
    || !Array.isArray(body.contexts) || body.contexts.length > 30 || !Array.isArray(body.functions) || body.functions.length > 30
    || (body.moreContexts && body.contexts.length !== 30) || (body.moreFunctions && body.functions.length !== 30)
    || !Array.isArray(body.responsibilities) || !body.responsibilities.length || body.responsibilities.length > 30
    || !isCatalogCursor(body.nextContext, body.moreContexts, filters.afterContext)
    || !isCatalogCursor(body.nextFunction, body.moreFunctions, filters.afterFunction)) return null;
  const contexts: TaskContext[] = [];
  for (const raw of body.contexts as unknown[]) {
    const context = decodeTaskContext(raw);
    if (!context) return null;
    contexts.push(context);
  }
  const functions: string[] = [];
  const responsibilities: string[] = [];
  for (const [raw, choices] of [[body.functions, functions], [body.responsibilities, responsibilities]] as const) {
    for (const name of raw as unknown[]) {
      if (typeof name !== 'string' || !name || name.length > 240 || choices.includes(name)) return null;
      choices.push(name);
    }
  }
  return { contexts, functions, responsibilities, moreContexts: body.moreContexts, moreFunctions: body.moreFunctions,
    ...(body.nextContext !== undefined ? { nextContext: body.nextContext } : {}),
    ...(body.nextFunction !== undefined ? { nextFunction: body.nextFunction } : {}) };
}

export function decodeProjects(value: unknown): ProjectPage | null {
  const body = object(value);
  if (body?.kind !== 'projects' || !Array.isArray(body.items) || body.items.length > 30) return null;
  const items: Project[] = [];
  for (const value of body.items as unknown[]) {
    const item = project(value);
    const previous = items.at(-1);
    if (!item || (previous && item.id >= previous.id)) return null;
    items.push(item);
  }
  const next = body.next;
  if (next !== null && (!id(next) || items.length !== 30 || items.at(-1)?.id !== next)) return null;
  return { items, next };
}

function group(value: unknown): ProjectRecordGroup | null {
  const body = object(value);
  if (!body || typeof body.hasMore !== 'boolean' || !Array.isArray(body.items) || body.items.length > 20
    || (body.hasMore && body.items.length !== 20)) return null;
  const items: ProjectRecord[] = [];
  for (const value of body.items as unknown[]) {
    const row = record(value);
    const previous = items.at(-1);
    if (!row || (previous && row.id >= previous.id)) return null;
    items.push(row);
  }
  const { next } = body;
  if (next !== undefined && (body.hasMore ? !id(next) || next !== items.at(-1)?.id : next !== null)) return null;
  return { items, hasMore: body.hasMore, ...(next === undefined ? {} : { next: next as number | null }) };
}

function record(value: unknown): ProjectRecord | null {
  const { id: number, reference, date, status, format } = object(value) ?? {};
  return id(number) && label(reference) && label(date) && label(status) && label(format)
    ? { id: number, reference, date, status, format } : null;
}

export function decodeProjectRecordDetail(value: unknown, target: ProjectRecordTarget): ProjectRecordDetail | null {
  const body = object(value);
  if (body?.kind !== 'project-record-detail' || body.projectId !== target.id || body.scope !== target.scope) return null;
  const item = record(body.item);
  const raw = object(body.fields);
  if (!item || item.id !== target.recordId || !raw) return null;
  const fields: Record<string, string> = {};
  for (const section of projectRecordSections[target.scope]) {
    for (const [key] of section.rows) {
      const text = raw[key];
      if (text === undefined) continue;
      if (typeof text !== 'string' || !text || text.length > 65_535) return null;
      fields[key] = text;
    }
  }
  let review: ProjectRecordDetail['review'] = null;
  if (body.review !== undefined) {
    const options = object(body.review);
    if (target.scope === 'kickoff' || typeof options?.revision !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(options.revision)
      || typeof options.canReject !== 'boolean' || (options.approvedStatus !== undefined && options.approvedStatus !== 'UD Approved By SI')
      || options.canReject !== (target.scope === 'understanding' && options.approvedStatus !== 'UD Approved By SI')
      || (options.approvedStatus && target.scope !== 'understanding')) return null;
    review = { revision: options.revision, canReject: options.canReject,
      ...(options.approvedStatus ? { approvedStatus: options.approvedStatus } : {}) };
  }
  if (body.canEdit !== undefined && (target.scope === 'kickoff' || typeof body.canEdit !== 'boolean')) return null;
  let reviewHistory: DocumentDecision[] | undefined;
  if (body.reviewHistory !== undefined) {
    if (target.scope === 'kickoff' || !Array.isArray(body.reviewHistory) || body.reviewHistory.length > 30) return null;
    reviewHistory = [];
    for (const event of body.reviewHistory) {
      const { id: eventId, status, actor, at, reason } = object(event) ?? {};
      if (!id(eventId) || (reviewHistory.length && eventId >= reviewHistory.at(-1)!.id)
        || !label(status) || !status || !label(actor) || !actor || !label(at) || !at || !label(reason)) return null;
      reviewHistory.push({ id: eventId, status, actor, at, reason });
    }
  }
  return { item, fields, review, ...(typeof body.canEdit === 'boolean' ? { canEdit: body.canEdit } : {}), ...(reviewHistory ? { reviewHistory } : {}) };
}

export function decodeProjectRecordPage(value: unknown, projectId: number, scope: ProjectRecordScope, before: number) {
  const payload = object(value);
  if (payload?.kind !== 'project-record-page' || payload.projectId !== projectId || payload.scope !== scope) return null;
  const page = group(payload);
  return page && page.next !== undefined && page.items.every((row) => row.id < before) ? page : null;
}

export type KickoffRegisterRow = ProjectRecord & { projectId: number; projectName: string; purchaseOrder: string; understanding: string };

export function decodeKickoffRegister(value: unknown, before?: number) {
  const body = object(value);
  if (body?.kind !== 'kickoff-register' || !Array.isArray(body.items) || body.items.length > 30) return null;
  const items: KickoffRegisterRow[] = [];
  let bound = before ?? 2_147_483_648;
  for (const entry of body.items) {
    const item = record(entry);
    const { projectId, projectName, purchaseOrder, understanding } = object(entry) ?? {};
    if (!item || item.status !== 'Meeting Scheduled' || item.id >= bound || !id(projectId) || !label(projectName)
      || !label(purchaseOrder) || !label(understanding)) return null;
    items.push({ ...item, projectId, projectName, purchaseOrder, understanding });
    bound = item.id;
  }
  const next = body.next;
  if (next !== null && (!id(next) || next !== bound || items.length !== 30)) return null;
  return { items, next };
}

export function decodeDocumentReviewQueue(value: unknown, scope: DocumentReviewScope, before?: number,
  mode: DocumentQueueMode = 'pending'): DocumentReviewPage | null {
  const body = object(value);
  if (body?.kind !== 'project-review-queue' || body.scope !== scope || (body.mode === undefined ? mode !== 'pending' : body.mode !== mode)
    || !Array.isArray(body.items) || body.items.length > 30) return null;
  const items: DocumentReviewItem[] = [];
  for (const entry of body.items as unknown[]) {
    const summary = record(entry);
    const { projectId, projectName, projectReference, decisionDate = '' } = object(entry) ?? {};
    const limit = items.at(-1)?.id ?? before;
    if (!summary || (limit !== undefined && summary.id >= limit)
      || !id(projectId) || !label(projectName) || !label(projectReference) || !label(decisionDate)
      || (mode !== 'rejected' && decisionDate !== '')) return null;
    items.push({ ...summary, projectId, projectName, projectReference, decisionDate });
  }
  const { next } = body;
  if (next !== null && (!id(next) || items.length !== 30 || items.at(-1)?.id !== next)) return null;
  return { items, next };
}

export function decodeProjectRecords(value: unknown): ProjectRecords | null {
  const body = object(value);
  if (body?.kind !== 'project-records' || !id(body.projectId)) return null;
  const requirements = group(body.requirements);
  const understanding = group(body.understanding);
  const kickoff = group(body.kickoff);
  return requirements && understanding && kickoff ? { projectId: body.projectId, requirements, understanding, kickoff } : null;
}
