import type { Grant } from '../../domain/auth/auth.contract.ts';
import { asRecord, posInt } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import {
  decodeAccountActivity, decodeContactChallenge, decodeLoginHistory,
  type AccountFilter, type ActivationTarget, type ContactChannel,
} from '../../domain/future/account-contract.ts';
import {
  decodeAdminDetail, decodeAdminDiagnostic, decodeAdminFields, decodeAdminImport, decodeAdminList,
  decodeAdminResources, decodeAdminSimulation, type AdminRole, type AdminSimulation, type AdminWrite,
} from '../../domain/future/admin-contract.ts';
import {
  decodeOrderDetail, decodeOrderList, decodeOrderOptions, type OrderQueue, type OrderRole, type OrderUploads, type OrderWrite,
} from '../../domain/future/orders-contract.ts';
import {
  decodeReportCatalog, decodeReportJob, decodeReportPage, type ReportQuery, type ReportRole,
} from '../../domain/future/reports-contract.ts';
import {
  decodeSalesDetail, decodeSalesList, decodeSalesOptions, decodeSalesTotals,
  type SalesDraft, type SalesFileMap, type SalesInputs, type SalesKey, type SalesKind, type SalesQueue, type SalesRole, type SalesWrite,
} from '../../domain/future/sales-contract.ts';
import {
  decodeService, decodeServiceCatalog, decodeServiceEvents, decodeServiceForm, decodeServiceInbox, decodeServices,
  type ServiceFilePick, type ServiceLane, type ServiceQueue, type ServiceRole, type ServiceSubmission, type ServiceTarget, type ServiceWrite,
} from '../../domain/future/service-contract.ts';
import {
  decodeSpecialistDetail, decodeSpecialistList, decodeSpecialistOptions,
  type SpecialistChange, type SpecialistCreate, type SpecialistKind, type SpecialistQueue, type SpecialistRole,
} from '../../domain/future/specialist-contract.ts';
import {
  decodeDeskAssets, decodeDeskChannels, decodeKnowledgeArticle, decodeKnowledgeList, type HelpdeskRole,
} from '../../domain/helpdesk/helpdesk-contract.ts';
import { decodeProfile, decodeProjectRecordPage, type ProjectRecordScope } from '../../domain/projects/projects-contract.ts';
import { decodePublishTree, decodePurchaseOrder, decodePurchaseOrders, type PublishCustomer, type PublishPath } from '../../domain/projects/publishing-contract.ts';
import { decodeTaskRegister, type ActivityFilter, type TaskArchiveTarget } from '../../domain/tasks/task-register.ts';
import { decodeAssignedTasks, type DaywiseDraft, type MainTaskDraft } from '../../domain/tasks/tasks-contract.ts';
import type { HttpClient } from './axios-client.ts';
import { readOptionPayload } from './option-reader.ts';

function jsonObject(value: unknown): Record<string, unknown> {
  const rec = asRecord(value);
  if (!rec) throw new AuthError('bad-response');
  return rec;
}

function validId(value: unknown): value is number {
  return posInt(value) !== null;
}

function confirmedBatch(result: unknown, kind: string, items: readonly { id: number }[]) {
  const data = jsonObject(result);
  const expected = items.map((item) => item.id).sort((a, b) => a - b);
  const ids = data.taskIds;
  if (data.kind !== kind || !Array.isArray(ids) || ids.length !== expected.length
    || expected.some((id, index) => ids[index] !== id)) throw new AuthError('bad-response');
}

function accountResponse(value: unknown) {
  const body = jsonObject(value);
  if (body.kind === 'rejected') {
    const { reason } = body;
    if (reason === 'invalid-contact' || reason === 'contact-conflict' || reason === 'invalid-code'
      || reason === 'challenge-expired' || reason === 'rate-limited' || reason === 'activation-conflict') {
      throw new AuthError(reason);
    }
    throw new AuthError('bad-response');
  }
  return body;
}

/**
 * API client methods for modules kept behind server capabilities while awaiting remote backend routes.
 * All requests execute via Axios through the shared HttpClient.
 */
export function createFutureModulesService(http: HttpClient) {
  async function postFuture(path: string, body: object, token: string, signal?: AbortSignal) {
    const { status, data } = await http.request(path, { method: 'POST', body, signal, token });
    if (status === 404) throw new AuthError('not-found');
    if (status === 400 || status === 409) {
      const rec = asRecord(data);
      if (rec?.kind === 'rejected' && typeof rec.reason === 'string') {
        const reason = rec.reason as AuthError['code'];
        const taskId = validId(rec.taskId) ? Number(rec.taskId) : undefined;
        throw new AuthError(reason, taskId);
      }
      throw new AuthError('unavailable');
    }
    if (status >= 400) throw new AuthError('unavailable');
    return data;
  }

  return {
    // Reports
    async reportCatalog(grant: Grant, previewRole?: ReportRole, signal?: AbortSignal) {
      const data = decodeReportCatalog(await postFuture('reports/catalog', { previewRole }, grant.sessionToken, signal));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async reportPage(grant: Grant, query: ReportQuery, page: { snapshot?: string; before?: number }, previewRole?: ReportRole, signal?: AbortSignal) {
      const data = decodeReportPage(await postFuture('reports/query', { query, ...page, previewRole }, grant.sessionToken, signal), query, page);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async startReportExport(grant: Grant, query: ReportQuery, snapshot: string, requestKey: string, previewRole?: ReportRole, signal?: AbortSignal) {
      const data = decodeReportJob(await postFuture('reports/exports/start', { query, snapshot, requestKey, previewRole }, grant.sessionToken, signal),
        { report: query.report, snapshot });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async reportExportStatus(grant: Grant, id: number, previewRole?: ReportRole, signal?: AbortSignal) {
      const data = decodeReportJob(await postFuture('reports/exports/status', { id, previewRole }, grant.sessionToken, signal), { id });
      if (!data) throw new AuthError('bad-response');
      return data;
    },

    // Admin
    async adminResources(grant: Grant, previewRole?: AdminRole, signal?: AbortSignal) {
      const data = decodeAdminResources(await postFuture('admin/resources', { previewRole }, grant.sessionToken, signal));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async adminList(grant: Grant, resource: string, params: { query?: string; state?: 'all' | 'enabled' | 'disabled'; before?: number; previewRole?: AdminRole }, signal?: AbortSignal) {
      const data = decodeAdminList(await postFuture('admin/list', { ...params, resource }, grant.sessionToken, signal), resource, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async adminFields(grant: Grant, resource: string, id?: number, previewRole?: AdminRole, signal?: AbortSignal, query?: string) {
      const data = decodeAdminFields(await postFuture('admin/fields', { resource, id, previewRole, query }, grant.sessionToken, signal), resource);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async adminDetail(grant: Grant, resource: string, id: number, previewRole?: AdminRole, signal?: AbortSignal) {
      const data = decodeAdminDetail(await postFuture('admin/detail', { resource, id, previewRole }, grant.sessionToken, signal), resource, id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async adminWrite(grant: Grant, draft: AdminWrite, previewRole?: AdminRole, signal?: AbortSignal) {
      const data = decodeAdminDetail(await postFuture('admin/write', { ...draft, previewRole }, grant.sessionToken, signal), draft.resource, draft.id);
      if (!data || (draft.operation === 'create' && data.code !== draft.code)) throw new AuthError('bad-response');
      return data;
    },
    async adminSimulate(grant: Grant, draft: AdminSimulation, previewRole?: AdminRole, signal?: AbortSignal) {
      const data = decodeAdminSimulation(await postFuture('admin/simulate', { ...draft, previewRole }, grant.sessionToken, signal), draft);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async adminIntegrationTest(grant: Grant, id: number, revision: string, requestKey: string, previewRole?: AdminRole, signal?: AbortSignal) {
      const data = decodeAdminDiagnostic(await postFuture('admin/integrations/test',
        { resource: 'integrations', id, revision, requestKey, previewRole, mode: 'staging' }, grant.sessionToken, signal), id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async adminValidateImport(grant: Grant, resource: string, name: string, requestKey: string, previewRole?: AdminRole, signal?: AbortSignal, text?: string) {
      const data = decodeAdminImport(await postFuture('admin/imports/validate', { resource, name, requestKey, previewRole, text }, grant.sessionToken, signal), { resource });
      if (!data || data.name !== name) throw new AuthError('bad-response');
      return data;
    },
    async adminCommitImport(grant: Grant, id: number, revision: string, requestKey: string, previewRole?: AdminRole, signal?: AbortSignal) {
      const data = decodeAdminImport(await postFuture('admin/imports/commit', { id, revision, requestKey, previewRole }, grant.sessionToken, signal), { id });
      if (!data?.committed) throw new AuthError('bad-response');
      return data;
    },

    // Services
    async serviceCatalog(grant: Grant, params: { query?: string; previewRole?: ServiceRole }, signal?: AbortSignal) {
      const data = decodeServiceCatalog(await readOptionPayload(http, 'services/catalog', {
        method: 'POST', body: params, token: grant.sessionToken, signal,
      }));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async serviceForm(grant: Grant, catalogId: string, params: { requesterId?: string; query?: string; previewRole?: ServiceRole }, signal?: AbortSignal) {
      const data = decodeServiceForm(await readOptionPayload(http, 'services/form', {
        method: 'POST', body: { ...params, catalogId }, token: grant.sessionToken, signal,
      }), catalogId);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async serviceList(grant: Grant, lane: ServiceLane, queue: ServiceQueue, params: { before?: number; query?: string; previewRole?: ServiceRole }, signal?: AbortSignal) {
      const data = decodeServices(await postFuture('services/list', { lane, queue, ...params }, grant.sessionToken, signal), lane, queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async serviceDetail(grant: Grant, target: ServiceTarget, previewRole?: ServiceRole, signal?: AbortSignal) {
      const data = decodeService(await postFuture('services/detail', { ...target, previewRole }, grant.sessionToken, signal), target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async serviceSave(grant: Grant, draft: ServiceSubmission | ServiceWrite, previewRole?: ServiceRole, signal?: AbortSignal, file?: ServiceFilePick) {
      if (file) throw new AuthError('invalid-service');
      const write = 'action' in draft;
      const data = decodeService(await postFuture(write ? 'services/write' : 'services/create', { ...draft, previewRole }, grant.sessionToken, signal),
        write ? { kind: draft.kind, id: draft.id } : { kind: draft.kind, catalogId: draft.catalogId });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async serviceEvents(grant: Grant, target: ServiceTarget, before?: number, previewRole?: ServiceRole, signal?: AbortSignal) {
      const data = decodeServiceEvents(await postFuture('services/events', { ...target, before, previewRole }, grant.sessionToken, signal), target, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async serviceInbox(grant: Grant, before?: number, previewRole?: ServiceRole, signal?: AbortSignal) {
      const data = decodeServiceInbox(await postFuture('services/inbox', { before, previewRole }, grant.sessionToken, signal), before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async markServiceNotice(grant: Grant, id: number, read: boolean, previewRole?: ServiceRole, signal?: AbortSignal) {
      const data = jsonObject(await postFuture('services/inbox/read', { id, read, previewRole }, grant.sessionToken, signal));
      if (data.type !== 'service-notice-read' || data.id !== id || data.read !== read || !Number.isSafeInteger(data.unread) || Number(data.unread) < 0) {
        throw new AuthError('bad-response');
      }
      return Number(data.unread);
    },

    // Helpdesk extras
    async deskNoticeRead(grant: Grant, id: number, read: boolean, previewRole?: HelpdeskRole, signal?: AbortSignal) {
      const data = jsonObject(await postFuture('helpdesk/inbox/read', { id, read, previewRole }, grant.sessionToken, signal));
      if (data.type !== 'desk-notice-read' || data.id !== id || data.read !== read || !Number.isSafeInteger(data.unread) || Number(data.unread) < 0) {
        throw new AuthError('bad-response');
      }
      return Number(data.unread);
    },
    async deskChannels(grant: Grant, previewRole?: HelpdeskRole, signal?: AbortSignal) {
      const data = decodeDeskChannels(await postFuture('helpdesk/channels', { previewRole }, grant.sessionToken, signal));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async saveDeskChannels(grant: Grant, channels: { email: boolean; push: boolean }, previewRole?: HelpdeskRole, signal?: AbortSignal) {
      const data = decodeDeskChannels(await postFuture('helpdesk/channels/save', { ...channels, previewRole }, grant.sessionToken, signal));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async deskKnowledge(grant: Grant, query?: string, before?: number, previewRole?: HelpdeskRole, signal?: AbortSignal) {
      const data = decodeKnowledgeList(await postFuture('helpdesk/knowledge/list', { query, before, previewRole }, grant.sessionToken, signal), before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async deskArticle(grant: Grant, id: number, previewRole?: HelpdeskRole, signal?: AbortSignal) {
      const data = decodeKnowledgeArticle(await postFuture('helpdesk/knowledge/detail', { id, previewRole }, grant.sessionToken, signal), id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async deskAssets(grant: Grant, query?: string, previewRole?: HelpdeskRole, signal?: AbortSignal) {
      const data = decodeDeskAssets(await postFuture('helpdesk/assets/list', { query, previewRole }, grant.sessionToken, signal));
      if (!data) throw new AuthError('bad-response');
      return data;
    },

    // Orders
    async orderList(grant: Grant, queue: OrderQueue, params: { query?: string; before?: number; previewRole?: OrderRole }, signal?: AbortSignal) {
      const data = decodeOrderList(await postFuture('orders/list', { queue, ...params }, grant.sessionToken, signal), queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async orderOptions(grant: Grant, query?: string, previewRole?: OrderRole, signal?: AbortSignal) {
      const data = decodeOrderOptions(await readOptionPayload(http, 'orders/options', { method: 'POST', body: { query, previewRole }, token: grant.sessionToken, signal }));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async orderDetail(grant: Grant, id: number, previewRole?: OrderRole, signal?: AbortSignal) {
      const data = decodeOrderDetail(await postFuture('orders/detail', { id, previewRole }, grant.sessionToken, signal), id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async orderWrite(grant: Grant, draft: OrderWrite, previewRole?: OrderRole, signal?: AbortSignal, files?: OrderUploads) {
      if (files) throw new AuthError('invalid-order');
      const data = decodeOrderDetail(await postFuture('orders/write', { ...draft, previewRole }, grant.sessionToken, signal), draft.id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },

    // Sales
    async salesList(grant: Grant, kind: SalesKind, queue: SalesQueue, params: { query?: string; before?: number; previewRole?: SalesRole }, signal?: AbortSignal) {
      const data = decodeSalesList(await postFuture('sales/list', { kind, queue, ...params }, grant.sessionToken, signal), kind, queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async salesOptions(grant: Grant, kind: SalesKind, query?: string, previewRole?: SalesRole, signal?: AbortSignal) {
      const data = decodeSalesOptions(await readOptionPayload(http, 'sales/options', { method: 'POST', body: { kind, query, previewRole }, token: grant.sessionToken, signal }), kind);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async salesDetail(grant: Grant, target: SalesKey, previewRole?: SalesRole, signal?: AbortSignal) {
      const data = decodeSalesDetail(await postFuture('sales/detail', { target, previewRole }, grant.sessionToken, signal), target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async salesPrice(grant: Grant, kind: SalesKind, draft: SalesInputs, previewRole?: SalesRole, signal?: AbortSignal) {
      const data = decodeSalesTotals(await postFuture('sales/price', { kind, ...draft, previewRole }, grant.sessionToken, signal));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async salesSubmit(grant: Grant, draft: SalesDraft, previewRole?: SalesRole, signal?: AbortSignal, files?: SalesFileMap) {
      if (files) throw new AuthError('invalid-sales');
      const data = decodeSalesDetail(await postFuture('sales/submit', { ...draft, previewRole }, grant.sessionToken, signal),
        { kind: draft.kind, id: draft.target?.id });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async salesDecision(grant: Grant, write: SalesWrite, previewRole?: SalesRole, signal?: AbortSignal) {
      const data = decodeSalesDetail(await postFuture('sales/decision', { ...write, previewRole }, grant.sessionToken, signal), write.target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },

    // Specialist
    async specialistList(grant: Grant, kind: SpecialistKind, queue: SpecialistQueue, params: { query?: string; before?: number; previewRole?: SpecialistRole }, signal?: AbortSignal) {
      const data = decodeSpecialistList(await postFuture('specialist/list', { kind, queue, ...params }, grant.sessionToken, signal), kind, queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async specialistOptions(grant: Grant, kind: SpecialistKind, params: { query?: string; previewRole?: SpecialistRole }, signal?: AbortSignal) {
      const data = decodeSpecialistOptions(await readOptionPayload(http, 'specialist/options', { method: 'POST', body: { kind, ...params }, token: grant.sessionToken, signal }), kind);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async specialistDetail(grant: Grant, kind: SpecialistKind, id: number, previewRole?: SpecialistRole, signal?: AbortSignal) {
      const data = decodeSpecialistDetail(await postFuture('specialist/detail', { kind, id, previewRole }, grant.sessionToken, signal), kind, id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async createSpecialist(grant: Grant, draft: SpecialistCreate, previewRole?: SpecialistRole, signal?: AbortSignal) {
      const data = decodeSpecialistDetail(await postFuture('specialist/create', { ...draft, previewRole }, grant.sessionToken, signal), draft.kind);
      if (!data || data.context.id !== draft.contextId) throw new AuthError('bad-response');
      return data;
    },
    async applySpecialist(grant: Grant, draft: SpecialistChange, previewRole?: SpecialistRole, signal?: AbortSignal,
                          previewFile?: { uri: string; name: string; mimeType: string }) {
      if (previewFile) throw new AuthError('invalid-specialist');
      const data = decodeSpecialistDetail(await postFuture('specialist/apply', { ...draft, previewRole }, grant.sessionToken, signal), draft.kind, draft.id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },

    // Account activity & contact verification
    async startContactChange(grant: Grant, details: { channel: ContactChannel; value: string; revision: string; requestKey: string }, signal?: AbortSignal) {
      const challenge = decodeContactChallenge(accountResponse(await postFuture('profile/contact/start', details, grant.sessionToken, signal)));
      if (!challenge) throw new AuthError('bad-response');
      return challenge;
    },
    async verifyContactChange(grant: Grant, details: { challengeId: string; code: string; requestKey: string }, signal?: AbortSignal) {
      const body = accountResponse(await postFuture('profile/contact/verify', details, grant.sessionToken, signal));
      const profile = decodeProfile(body.profile);
      if (body.kind !== 'contact-updated' || !profile) throw new AuthError('bad-response');
      return profile;
    },
    async accountActivity(grant: Grant, filter: AccountFilter, before?: number, signal?: AbortSignal) {
      const data = decodeAccountActivity(accountResponse(await postFuture('account/activity/list', { filter, before }, grant.sessionToken, signal)), filter, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async loginHistory(grant: Grant, accountId?: number, before?: number, signal?: AbortSignal) {
      const path = accountId === undefined ? 'profile/login-history' : 'account/activity/history';
      const data = decodeLoginHistory(accountResponse(await postFuture(path, { accountId, before }, grant.sessionToken, signal)), accountId, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async reactivateAccounts(grant: Grant, items: readonly ActivationTarget[], requestKey: string, signal?: AbortSignal) {
      const body = accountResponse(await postFuture('account/activity/reactivate', { items, requestKey }, grant.sessionToken, signal));
      const expected = items.map(({ id }) => id).sort((a, b) => a - b);
      const { accountIds } = body;
      if (body.kind !== 'accounts-reactivated' || !Array.isArray(accountIds) || accountIds.length !== expected.length
        || expected.some((id, index) => accountIds[index] !== id)) throw new AuthError('bad-response');
    },

    // Publishing & future project/task sub-endpoints
    async projectRecordPage(grant: Grant, id: number, scope: ProjectRecordScope, before: number, signal?: AbortSignal) {
      const data = decodeProjectRecordPage(await postFuture('projects/records/page', { id, scope, before }, grant.sessionToken, signal), id, scope, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async changeWorkLog(grant: Grant, id: number, entry: { entryId: number; revision: string; requestKey: string; note?: string }, signal?: AbortSignal) {
      const remove = entry.note === undefined;
      const data = jsonObject(await postFuture(remove ? 'tasks/work-log/delete' : 'tasks/work-log/edit', { id, ...entry }, grant.sessionToken, signal));
      if (data.kind !== (remove ? 'work-log-deleted' : 'work-log-edited') || data.taskId !== id || data.entryId !== entry.entryId) throw new AuthError('bad-response');
    },
    async taskActivity(grant: Grant, filter: ActivityFilter, before?: number, signal?: AbortSignal) {
      const data = decodeTaskRegister(await postFuture('tasks/activity/list', { filter, before }, grant.sessionToken, signal), { filter }, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async archiveTaskActivity(grant: Grant, items: readonly TaskArchiveTarget[], requestKey: string, signal?: AbortSignal) {
      confirmedBatch(await postFuture('tasks/activity/archive', { items, requestKey }, grant.sessionToken, signal), 'task-activity-archived', items);
    },
    async projectMainTasks(grant: Grant, projectId: number, before?: number, signal?: AbortSignal) {
      const data = decodeTaskRegister(await postFuture('projects/main-tasks', { id: projectId, before }, grant.sessionToken, signal), { projectId }, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async createMainTask(grant: Grant, id: number, draft: MainTaskDraft & { function: string; responsibility: string }, signal?: AbortSignal) {
      const data = jsonObject(await postFuture('tasks/assignments/create-main', { id, ...draft }, grant.sessionToken, signal));
      if (data.kind !== 'main-task-created' || data.projectId !== id || !validId(data.taskId)) throw new AuthError('bad-response');
      return data.taskId as number;
    },
    async createDaywiseBatch(grant: Grant, id: number, items: readonly DaywiseDraft[], requestKey: string, signal?: AbortSignal) {
      const data = jsonObject(await postFuture('tasks/assignments/create-daywise-batch', { id, items, requestKey }, grant.sessionToken, signal));
      const { taskIds } = data;
      if (data.kind !== 'daywise-tasks-created' || data.projectId !== id || !Array.isArray(taskIds) || taskIds.length !== items.length
        || !taskIds.every(validId) || new Set(taskIds).size !== taskIds.length) throw new AuthError('bad-response');
      return taskIds as number[];
    },
    async publishTree(grant: Grant, path: PublishPath, query?: string, after?: string, signal?: AbortSignal) {
      const data = decodePublishTree(await postFuture('projects/publishing/tree', { ...path, query, after }, grant.sessionToken, signal), path.tool !== undefined);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    async publishOrders(grant: Grant, path: PublishCustomer, before?: number, signal?: AbortSignal) {
      const data = decodePurchaseOrders(await postFuture('projects/publishing/orders', { ...path, before }, grant.sessionToken, signal));
      if (!data || (before !== undefined && data.items.some((item) => item.id >= before))) throw new AuthError('bad-response');
      const matches = (value: string, selected: string) => value.trim().toLowerCase() === selected.trim().toLowerCase();
      return {
        ...data,
        items: data.items.filter((item) => matches(item.customer, path.customer) && matches(item.suite, path.suite) && matches(item.tool, path.tool)),
      };
    },
    async publishOrder(grant: Grant, id: number, signal?: AbortSignal) {
      const data = decodePurchaseOrder(await postFuture('projects/publishing/order', { id }, grant.sessionToken, signal));
      if (!data || data.item.id !== id) throw new AuthError('bad-response');
      return data;
    },
    async publishOrderTasks(grant: Grant, id: number, before?: number, signal?: AbortSignal) {
      const body = jsonObject(await postFuture('projects/publishing/tasks', { id, before }, grant.sessionToken, signal));
      const data = decodeAssignedTasks(body);
      if (body.orderId !== id || !data || (before !== undefined && data.items.some((item) => item.id >= before))) throw new AuthError('bad-response');
      return data;
    },
  };
}
