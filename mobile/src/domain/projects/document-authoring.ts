import type { AttachmentKind } from './attachments-contract.ts';
import type { DocumentReviewScope } from './projects-contract.ts';
import { taskDay } from './project-schedule.ts';

export const documentFields = {
  requirement: [['requirementNote', 'Requirement note']],
  understanding: [['projectDescription', 'Project description'], ['objectives', 'Objectives'], ['projectScope', 'Project scope'],
    ['functional', 'Functional requirements'], ['nonfunctional', 'Nonfunctional requirements'], ['technical', 'Technical requirements'],
    ['start', 'Start date'], ['end', 'End date'], ['understandingNote', 'Understanding note']],
} as const;
export const documentFiles = {
  requirement: [['requirement-file', 'Requirement document'], ['scope-of-work', 'Scope of work'], ['rfp', 'RFP'], ['other', 'Other file']],
  understanding: [['understanding-file', 'Understanding document'], ['other-understanding', 'Other file']],
} as const satisfies Record<DocumentReviewScope, readonly (readonly [AttachmentKind, string])[]>;

export type DocumentLink = {
  id: number; reference: string; orderId: number; purchaseOrder: string; suite: string; tool: string; productManager: string; function: string;
};
type Person = { id: number; label: string };
export type DocumentSubmissionMeta = {
  purchaseOrder?: string;
  suite?: string;
  tool?: string;
  productManager?: string;
  functionName?: string;
  requirementReference?: string;
  teamLeader?: string;
  developers?: string;
};
export type DocumentDraft = {
  id: number; scope: DocumentReviewScope; orderId: number; requirementId?: number;
  recordId?: number; revision?: string; fields: Record<string, string>; leadId: number | null; developerIds: number[]; requestKey: string;
  meta?: DocumentSubmissionMeta;
  scopedPeople?: boolean;
};
export type DocumentOptions = {
  links: DocumentLink[]; next: number | null; leads: Person[]; developers: Person[];
  peopleNext?: string | null;
  edit?: Omit<Pick<DocumentDraft, 'fields' | 'leadId' | 'developerIds' | 'revision'>, 'revision'> &
    { revision: string; linkId: number; files: Partial<Record<AttachmentKind, string>> };
};

export const documentCapability = (scope: DocumentReviewScope) => 'projects.' + scope + '-author';
const isId = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 2_147_483_647;
const label = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 500;
const object = (value: unknown): Record<string, unknown> | null => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string, unknown> : null;
const revision = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value);

export function validDocumentFields(scope: DocumentReviewScope, fields: Record<string, string>) {
  if (Object.entries(fields).some(([key, value]) => !documentFields[scope].some(([field]) => key === field)
    || typeof value !== 'string' || value.length > 16_384)) return false;
  if (scope === 'requirement') return true;
  const start = taskDay(fields.start ?? ''), end = taskDay(fields.end ?? '');
  return start !== null && end !== null && end >= start && !!fields.projectDescription?.trim();
}

function people(value: unknown): Person[] | null {
  if (!Array.isArray(value) || value.length > 100) return null;
  const list: Person[] = [];
  for (const item of value) {
    const person = object(item);
    if (!person || !isId(person.id) || !label(person.label) || list.some(({ id }) => id === person.id)) return null;
    list.push({ id: person.id, label: person.label });
  }
  return list;
}

export function decodeDocumentOptions(value: unknown, projectId: number, scope: DocumentReviewScope, recordId?: number, before?: number): DocumentOptions | null {
  const body = object(value);
  if (body?.kind !== 'document-options' || body.projectId !== projectId || body.scope !== scope
    || body.recordId !== (recordId ?? null) || !Array.isArray(body.links) || body.links.length > 30) return null;
  const leads = people(body.leads), developers = people(body.developers);
  if (!leads || !developers) return null;
  const links: DocumentLink[] = [];
  let bound = before ?? 2_147_483_648;
  for (const item of body.links) {
    const row = object(item);
    if (!row) return null;
    const { id, reference, orderId, purchaseOrder, suite, tool, productManager, function: work } = row;
    if (!isId(id) || id >= bound || !isId(orderId) || (scope === 'requirement' && id !== orderId)
      || !label(reference) || !label(purchaseOrder) || !label(suite) || !label(tool) || !label(productManager) || !label(work)) return null;
    links.push({ id, reference, orderId, purchaseOrder, suite, tool, productManager, function: work });
    bound = id;
  }
  const { next } = body;
  if (next !== null && (!isId(next) || links.length !== 30 || next !== bound)) return null;
  if (!recordId) return body.edit === undefined ? { links, next, leads, developers } : null;
  const edit = object(body.edit);
  const fields = object(edit?.fields), files = object(edit?.files);
  if (!edit || !fields || !files || !revision(edit.revision) || !isId(edit.linkId) || links.length !== 1 || links[0].id !== edit.linkId || next !== null
    || (edit.leadId !== null && !isId(edit.leadId)) || !Array.isArray(edit.developerIds) || edit.developerIds.length > 30
    || !edit.developerIds.every(isId) || new Set(edit.developerIds).size !== edit.developerIds.length
    || Object.entries(fields).some(([key, text]) => typeof text !== 'string' || text.length > 16_384 || !documentFields[scope].some(([part]) => part === key))
    || Object.entries(files).some(([key, name]) => !label(name) || !documentFiles[scope].some(([part]) => part === key))) return null;
  return { links, next, leads, developers, edit: {
    revision: edit.revision, linkId: edit.linkId, fields: fields as Record<string, string>,
    files: files as Partial<Record<AttachmentKind, string>>, leadId: edit.leadId, developerIds: edit.developerIds,
  } };
}

export function decodeDocumentReceipt(value: unknown, target: Pick<DocumentDraft, 'id' | 'scope' | 'recordId'>) {
  const body = object(value);
  return body?.kind === 'project-document-saved' && body.projectId === target.id && body.scope === target.scope
    && isId(body.recordId) && (target.recordId === undefined || target.recordId === body.recordId) ? body.recordId : null;
}
