import { decodeAuthStep, type AuthStep } from './auth-contract.ts';
import { decodeAccountActivity, decodeContactChallenge, decodeLoginHistory, type AccountFilter, type ActivationTarget, type ContactChannel } from './account-contract.ts';
import { decodeAttachments, type AttachmentTarget } from './attachments-contract.ts';
import { decodeKickoffOptions, type KickoffTarget } from './kickoff-contract.ts';
import { decodeDocumentOptions } from './document-authoring.ts';
import { decodeWorkspace } from './workspace-contract.ts';
import { decodeCreatedProject, decodeDocumentReviewQueue, decodeProfile, decodeProject, decodeProjectCreateOptions,
  decodeKickoffRegister, decodeProjectRecordDetail, decodeProjectRecordPage, decodeProjectRecords, decodeProjects,
  type DocumentQueueMode, type DocumentReviewDecision, type DocumentReviewScope,
  type ProjectDraft, type ProjectRecordScope, type ProjectRecordTarget } from './projects-contract.ts';
import { decodePublishTree, decodePurchaseOrder, decodePurchaseOrders, type PublishCustomer, type PublishPath } from './publishing-contract.ts';
import { decodeAssignedTasks, decodeTaskAssignees, decodeTaskContexts, decodeTaskDates, decodeWorkLog,
  type DateApproval, type DateProposal, type DateQueue, type DaywiseDraft, type MainTaskDraft, type StandaloneTask, type TaskContext, type TaskDraft, type TaskTransfer } from './tasks-contract.ts';
import { decodeTaskRegister, type ActivityFilter, type TaskArchiveTarget } from './task-register.ts';
import { decodeSpecialistDetail, decodeSpecialistList, decodeSpecialistOptions,
  type SpecialistChange, type SpecialistCreate, type SpecialistKind, type SpecialistQueue, type SpecialistRole } from './specialist-contract.ts';
import { decodeSalesDetail, decodeSalesList, decodeSalesOptions, decodeSalesTotals, type SalesDraft, type SalesFileMap,
  type SalesInputs, type SalesKey, type SalesKind, type SalesQueue, type SalesRole, type SalesWrite } from './sales-contract.ts';
import { decodeOrderDetail, decodeOrderList, decodeOrderOptions, type OrderQueue, type OrderRole, type OrderUploads,
  type OrderWrite } from './orders-contract.ts';
import { decodeDeskAssets, decodeDeskChannels, decodeDeskInbox, decodeDeskOptions, decodeKnowledgeArticle, decodeKnowledgeList, decodeTicket,
  decodeTicketEvents, decodeTickets, type DeskPickedFile, type HelpdeskRole, type TicketCreate, type TicketKind, type TicketLane,
  type TicketQueue, type TicketTarget, type TicketWrite } from './helpdesk-contract.ts';
import { decodeService, decodeServiceCatalog, decodeServiceEvents, decodeServiceForm, decodeServiceInbox, decodeServices,
  type ServiceFilePick, type ServiceLane, type ServiceQueue, type ServiceRole, type ServiceSubmission, type ServiceTarget, type ServiceWrite } from './service-contract.ts';
import { decodeAdminDetail, decodeAdminDiagnostic, decodeAdminFields, decodeAdminImport, decodeAdminList, decodeAdminResources,
  decodeAdminSimulation, type AdminRole, type AdminSimulation, type AdminWrite } from './admin-contract.ts';
import { decodeReportCatalog, decodeReportJob, decodeReportPage, type ReportQuery, type ReportRole } from './reports-contract.ts';
import { AuthError } from './auth-error.ts';
import { createMobileAuthHandlers } from './mobile-api.ts';
import { createMobileDomainHandlers } from './mobile-api-domain.ts';
import { createMobileDocsHelpdeskHandlers } from './mobile-api-docs-helpdesk.ts';
import { createMobileProjectsTasksHandlers } from './mobile-api-projects-tasks.ts';

export { AuthError };
export type AuthConfig = { url: URL; fixture: boolean; sharedSignIn?: boolean; iosAuthUrl?: URL; mobileApiUrl?: URL; lanHttp?: boolean };
export type Grant = { sessionToken: string; expiresAt: number };
type AuthResult = Exclude<AuthStep, { kind: 'authenticated' }> | { kind: 'authenticated'; grant: Grant; session: Extract<AuthStep, { kind: 'authenticated' }> };
export type RecoveryResult =
  | { kind: 'recovery-sent'; challengeId: string; expiresAt: number }
  | { kind: 'recovery-verified'; resetGrant: string; expiresAt: number }
  | { kind: 'password-changed' }
  | Extract<AuthStep, { kind: 'rejected' }>;

const opaque = /^[A-Za-z0-9_-]{22,256}$/;
const local = new Set(['127.0.0.1', 'localhost', '10.0.2.2', '[::1]']);
const privateIpv4 = /^(?:10(?:\.\d{1,3}){3}|(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2})$/;
const iosAuthPath = '/api/mobile/auth/';
const isJwt = (value: string) => value.length <= 8192 && /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value);

function resolveAuthUrl(value: string | undefined, allowFixture: boolean, path: string, allowLanHttp = false) {
  if (!value?.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (!url.hostname || url.username || url.password || url.search || url.hash) return null;
    const fixture = allowFixture && url.protocol === 'http:' && local.has(url.hostname);
    const lanHttp = allowLanHttp && url.protocol === 'http:' && privateIpv4.test(url.hostname) && !fixture;
    if (url.protocol !== 'https:' && !fixture && !lanHttp) return null;
    url.pathname = url.pathname.replace(/\/+$/, '') + '/';
    return url.pathname.endsWith(path) ? { url, fixture, ...(lanHttp ? { lanHttp: true } : {}) } : null;
  } catch { return null; }
}

export function resolveAuthConfig(value: string | undefined, allowFixture = false, sharedSignIn = false): AuthConfig | null {
  const config = resolveAuthUrl(value, allowFixture, '/mobile/v1/auth/');
  return config && sharedSignIn && !config.fixture ? { ...config, sharedSignIn: true } : config;
}

export function resolveIosAuthConfig(value: string | undefined, allowFixture = false, allowLanHttp = false): AuthConfig | null {
  const config = resolveAuthUrl(value, allowFixture, iosAuthPath, allowLanHttp);
  if (!config) return null;
  return { ...config, url: new URL('../../../mobile/v1/auth/', config.url), iosAuthUrl: config.url };
}

export function resolveMobileApiConfig(value: string | undefined, allowFixture = false, allowLanHttp = false): AuthConfig | null {
  const config = resolveAuthUrl(value, allowFixture, iosAuthPath, allowLanHttp);
  if (!config) return null;
  return { ...config, url: new URL('../../../mobile/v1/auth/', config.url), mobileApiUrl: new URL('../', config.url) };
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new AuthError('bad-response');
  return value as Record<string, unknown>;
}

function decodeResult(value: unknown): AuthResult {
  const step = decodeAuthStep(value);
  if (!step) throw new AuthError('bad-response');
  if (step.kind !== 'authenticated') return step;
  const token = jsonObject(value).sessionToken;
  if (typeof token !== 'string' || !opaque.test(token)) throw new AuthError('bad-response');
  return { kind: 'authenticated', session: step, grant: { sessionToken: token, expiresAt: step.expiresAt } };
}

function decodeIosSession(item: Record<string, unknown>, expiresAt: number) {
  const permissions = item.permissions;
  if (!Array.isArray(permissions) || permissions.length > 400 || permissions.some((entry) => typeof entry !== 'string')) {
    throw new AuthError('bad-response');
  }
  const session = decodeAuthStep({ kind: 'authenticated', expiresAt, identity: {
    username: item.username, displayName: item.fullname, companyCode: item.companyCode, companyName: item.company,
    role: item.role, designation: item.designation ?? '',
    capabilities: permissions.filter((permission) => /^[a-z][a-z0-9_.:-]{0,95}$/.test(permission)),
  } });
  if (session?.kind !== 'authenticated') throw new AuthError('bad-response');
  return session;
}

function decodeRecovery(value: unknown): RecoveryResult {
  const item = jsonObject(value);
  if (item.kind === 'password-changed') return { kind: item.kind };
  const rejected = decodeAuthStep(value);
  if (rejected?.kind === 'rejected') return rejected;
  const expiresAt = item.expiresAt;
  const now = Date.now();
  if (typeof expiresAt !== 'number' || !Number.isSafeInteger(expiresAt) || expiresAt <= now || expiresAt - now > 15 * 60_000) throw new AuthError('bad-response');
  if (item.kind === 'recovery-sent' && typeof item.challengeId === 'string' && opaque.test(item.challengeId)) return { kind: item.kind, challengeId: item.challengeId, expiresAt };
  if (item.kind === 'recovery-verified' && typeof item.resetGrant === 'string' && opaque.test(item.resetGrant)) return { kind: item.kind, resetGrant: item.resetGrant, expiresAt };
  throw new AuthError('bad-response');
}

export function restoreGrant(value: string, endpoint: string, now = Date.now()): Grant | null {
  try {
    const record = jsonObject(JSON.parse(value));
    const validToken = endpoint.endsWith(iosAuthPath) ? isJwt : (token: string) => opaque.test(token);
    if (record.endpoint !== endpoint || typeof record.sessionToken !== 'string' || !validToken(record.sessionToken)
        || typeof record.expiresAt !== 'number' || !Number.isSafeInteger(record.expiresAt) || record.expiresAt <= now) return null;
    return { sessionToken: record.sessionToken, expiresAt: record.expiresAt };
  } catch { return null; }
}

type Requester = (url: string, init: RequestInit) => Promise<Pick<Response, 'ok' | 'status' | 'url' | 'headers' | 'json'>>;
function validTaskId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 && value <= 2_147_483_647;
}

export function submissionKey() {
  const nonce = () => Math.random().toString(36).slice(2).padEnd(11, '0');
  return [Date.now().toString(36), nonce(), nonce()].join('-');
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
        || reason === 'challenge-expired' || reason === 'rate-limited' || reason === 'activation-conflict') throw new AuthError(reason);
    throw new AuthError('bad-response');
  }
  return body;
}

export function createAuthClient(config: AuthConfig, send: Requester = fetch, timeoutMs = 9000) {
  async function request(path: string, body: object | undefined, signal?: AbortSignal, token?: string) {
    const useSharedSignIn = path === 'sign-in' && config.sharedSignIn && !config.fixture && config.url.protocol === 'https:';
    const iosRoute = config.iosAuthUrl ? (path === 'sign-in' ? 'login' : path === 'session' ? 'me' : null) : null;
    const url = iosRoute ? new URL(iosRoute, config.iosAuthUrl) : new URL(useSharedSignIn ? '../../../login/loginNew' : path, config.url);
    const missingReason = ['projects/detail', 'projects/records', 'projects/records/detail', 'projects/records/review', 'projects/records/page',
      'projects/documents/options', 'projects/kickoff/options', 'projects/tasks', 'projects/favorite',
      'tasks/assignments/project-options', 'tasks/assignments/create', 'tasks/assignments/create-daywise-batch',
      'tasks/assignments/main-options', 'tasks/assignments/create-main', 'projects/main-tasks'].includes(path) ? 'project-not-found'
      : ['tasks/work-log', 'tasks/progress', 'tasks/complete', 'tasks/dates/detail', 'tasks/dates/request', 'tasks/dates/approve',
        'tasks/dates/request-batch', 'tasks/dates/approve-batch',
        'tasks/assignments/options', 'tasks/assignments/reassign', 'tasks/assignments/reassign-bulk',
        'tasks/work-log/edit', 'tasks/work-log/delete', 'tasks/activity/archive'].includes(path) ? 'task-not-found'
        : path.startsWith('tasks/assignments/standalone-') ? 'context-not-found'
          : path === 'projects/attachments/list' ? 'attachment-not-found'
          : path.startsWith('projects/publishing/') ? 'publishing-not-found'
            : path === 'account/activity/history' ? 'account-not-found'
              : path.startsWith('specialist/') ? 'specialist-not-found'
                : path.startsWith('sales/') ? 'sales-not-found' : path.startsWith('orders/') ? 'order-not-found'
                  : path.startsWith('helpdesk/') ? 'ticket-not-found' : path.startsWith('services/') ? 'service-not-found'
                    : path.startsWith('admin/') ? 'admin-not-found' : path.startsWith('reports/') ? 'report-not-found' : null;
    const abort = new AbortController();
    const cancel = () => abort.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const timer = setTimeout(cancel, timeoutMs);
    try {
      const response = await send(url.href, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'error', credentials: 'omit',
        signal: abort.signal, headers: {
          Accept: 'application/json', 'Cache-Control': 'no-store',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
        }, ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      });
      if (response.url !== url.href) throw new AuthError('bad-response');
      if (token && response.status === 401) throw new AuthError('expired');
      if (iosRoute === 'login' && response.status === 401) return { kind: 'rejected', reason: 'invalid-credentials' };
      if (response.status >= 500 || (response.status === 404 && !missingReason)) throw new AuthError('unavailable');
      if (response.status === 403 && token && path !== 'sign-out') throw new AuthError('forbidden');
      if (path === 'sign-out') {
        if (response.status !== 204) throw new AuthError('bad-response');
        return null;
      }
      if (response.status === 429) {
        if (path.startsWith('specialist/') || path.startsWith('sales/') || path.startsWith('orders/') || path.startsWith('helpdesk/')
          || path.startsWith('services/') || path.startsWith('admin/') || path.startsWith('reports/')) throw new AuthError('rate-limited');
        return { kind: 'rejected', reason: 'rate-limited' };
      }
      if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/json')) throw new AuthError('bad-response');
      const data = await response.json().catch(() => { throw new AuthError('bad-response'); });
      if (path.startsWith('specialist/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-specialist' || reason === 'specialist-conflict')) throw new AuthError(reason);
      }
      if (path.startsWith('sales/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-sales' || reason === 'sales-conflict' || reason === 'sales-duplicate'
          || reason === 'sales-price-expired')) throw new AuthError(reason);
      }
      if (path.startsWith('orders/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-order' || reason === 'order-conflict' || reason === 'order-duplicate')) throw new AuthError(reason);
      }
      if (path.startsWith('helpdesk/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-ticket' || reason === 'ticket-conflict')) throw new AuthError(reason);
      }
      if (path.startsWith('services/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-service' || reason === 'service-conflict')) throw new AuthError(reason);
      }
      if (path.startsWith('admin/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-admin' || reason === 'admin-conflict' || reason === 'admin-in-use')) throw new AuthError(reason);
      }
      if (path.startsWith('reports/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-report' || reason === 'report-stale')) throw new AuthError(reason);
      }
      if (path === 'projects/records/review' && response.status === 409) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && reason === 'project-review-conflict') throw new AuthError(reason);
      }
      if (path === 'projects/create' && (response.status === 400 || response.status === 409)) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-project-draft' || reason === 'project-context-unavailable'
          || reason === 'project-function-unavailable' || reason === 'project-request-conflict' || reason === 'project-duplicate')) {
          throw new AuthError(reason);
        }
      }
      if (path === 'tasks/progress' && response.status === 409) {
        const { kind, reason } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'progress-already-logged' || reason === 'task-closed')) throw new AuthError(reason);
      }
      if ((path.startsWith('tasks/work-log/') || path === 'tasks/activity/archive') && (response.status === 409 || response.status === 400)) {
        const { kind, reason, taskId } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'task-activity-conflict' || reason === 'invalid-work-log')) {
          throw new AuthError(reason, validTaskId(taskId) ? taskId : undefined);
        }
      }
      if (path.startsWith('tasks/dates/') && (response.status === 409 || response.status === 400)) {
        const { kind, reason, taskId } = jsonObject(data);
        if (kind === 'rejected' && (((reason === 'date-range' || reason === 'date-reason-length') && response.status === 400)
            || ((reason === 'date-change-conflict' || reason === 'date-no-reviewer') && response.status === 409))) {
          throw new AuthError(reason, validTaskId(taskId) ? taskId : undefined);
        }
      }
      if (path.startsWith('tasks/assignments/') && (response.status === 400 || response.status === 409)) {
        const { kind, reason, taskId } = jsonObject(data);
        if (kind === 'rejected' && (reason === 'invalid-task-draft' || reason === 'task-weight-limit'
            || reason === 'task-assignment-conflict' || reason === 'candidate-unavailable')) {
          throw new AuthError(reason, validTaskId(taskId) ? taskId : undefined);
        }
      }
      if (missingReason && response.status === 404 && jsonObject(data).reason === missingReason) {
        const { taskId } = jsonObject(data);
        throw new AuthError('not-found', validTaskId(taskId) ? taskId : undefined);
      }
      if (!response.ok && jsonObject(data).kind !== 'rejected') throw new AuthError('bad-response');
      return data;
    } catch (error) {
      throw error instanceof AuthError ? error : new AuthError('transport');
    } finally { clearTimeout(timer); signal?.removeEventListener('abort', cancel); }
  }
  const mobileAuth = config.mobileApiUrl ? createMobileAuthHandlers(config.mobileApiUrl, send, timeoutMs) : null;
  const mobileDomain = config.mobileApiUrl ? createMobileDomainHandlers(config.mobileApiUrl, send, timeoutMs) : null;
  const mobileWork = config.mobileApiUrl ? createMobileProjectsTasksHandlers(config.mobileApiUrl, send, timeoutMs) : null;
  const mobileDocsHelpdesk = config.mobileApiUrl ? createMobileDocsHelpdeskHandlers(config.mobileApiUrl, send, timeoutMs) : null;
  async function iosProfile(grant: Grant, signal?: AbortSignal) {
    if (grant.expiresAt <= Date.now() || !isJwt(grant.sessionToken)) throw new AuthError('expired');
    return jsonObject(await request('session', undefined, signal, grant.sessionToken));
  }
  return {
    reportCatalog: async (grant: Grant, previewRole?: ReportRole, signal?: AbortSignal) => {
      const data = decodeReportCatalog(await request('reports/catalog', { previewRole }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    reportPage: async (grant: Grant, query: ReportQuery, page: { snapshot?: string; before?: number }, previewRole?: ReportRole, signal?: AbortSignal) => {
      const data = decodeReportPage(await request('reports/query', { query, ...page, previewRole }, signal, grant.sessionToken), query, page);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    startReportExport: async (grant: Grant, query: ReportQuery, snapshot: string, requestKey: string, previewRole?: ReportRole, signal?: AbortSignal) => {
      const data = decodeReportJob(await request('reports/exports/start', { query, snapshot, requestKey, previewRole }, signal, grant.sessionToken),
        { report: query.report, snapshot });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    reportExportStatus: async (grant: Grant, id: number, previewRole?: ReportRole, signal?: AbortSignal) => {
      const data = decodeReportJob(await request('reports/exports/status', { id, previewRole }, signal, grant.sessionToken), { id });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    adminResources: async (grant: Grant, previewRole?: AdminRole, signal?: AbortSignal) => {
      const data = decodeAdminResources(await request('admin/resources', { previewRole }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    adminList: async (grant: Grant, resource: string, params: {
      query?: string; state?: 'all' | 'enabled' | 'disabled'; before?: number; previewRole?: AdminRole;
    }, signal?: AbortSignal) => {
      const data = decodeAdminList(await request('admin/list', { ...params, resource }, signal, grant.sessionToken), resource, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    adminFields: async (grant: Grant, resource: string, id?: number, previewRole?: AdminRole, signal?: AbortSignal, query?: string) => {
      const data = decodeAdminFields(await request('admin/fields', { resource, id, previewRole, query }, signal, grant.sessionToken), resource);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    adminDetail: async (grant: Grant, resource: string, id: number, previewRole?: AdminRole, signal?: AbortSignal) => {
      const data = decodeAdminDetail(await request('admin/detail', { resource, id, previewRole }, signal, grant.sessionToken), resource, id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    adminWrite: async (grant: Grant, draft: AdminWrite, previewRole?: AdminRole, signal?: AbortSignal) => {
      const data = decodeAdminDetail(await request('admin/write', { ...draft, previewRole }, signal, grant.sessionToken), draft.resource, draft.id);
      if (!data || (draft.operation === 'create' && data.code !== draft.code)) throw new AuthError('bad-response');
      return data;
    },
    adminSimulate: async (grant: Grant, draft: AdminSimulation, previewRole?: AdminRole, signal?: AbortSignal) => {
      const data = decodeAdminSimulation(await request('admin/simulate', { ...draft, previewRole }, signal, grant.sessionToken), draft);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    adminIntegrationTest: async (grant: Grant, id: number, revision: string, requestKey: string, previewRole?: AdminRole, signal?: AbortSignal) => {
      const data = decodeAdminDiagnostic(await request('admin/integrations/test',
        { resource: 'integrations', id, revision, requestKey, previewRole, mode: 'staging' }, signal, grant.sessionToken), id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    adminValidateImport: async (grant: Grant, resource: string, name: string, requestKey: string,
                                previewRole?: AdminRole, signal?: AbortSignal, text?: string) => {
      if (config.url.hostname !== 'frontend-preview.invalid') throw new AuthError('invalid-admin');
      const data = decodeAdminImport(await request('admin/imports/validate', { resource, name, requestKey, previewRole, text }, signal,
        grant.sessionToken), { resource });
      if (!data || data.name !== name) throw new AuthError('bad-response');
      return data;
    },
    adminCommitImport: async (grant: Grant, id: number, revision: string, requestKey: string, previewRole?: AdminRole, signal?: AbortSignal) => {
      const data = decodeAdminImport(await request('admin/imports/commit', { id, revision, requestKey, previewRole }, signal, grant.sessionToken), { id });
      if (!data?.committed) throw new AuthError('bad-response');
      return data;
    },
    serviceCatalog: async (grant: Grant, params: { query?: string; previewRole?: ServiceRole }, signal?: AbortSignal) => {
      const data = decodeServiceCatalog(await request('services/catalog', params, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    serviceForm: async (grant: Grant, catalogId: string, params: { requesterId?: string; query?: string; previewRole?: ServiceRole }, signal?: AbortSignal) => {
      const data = decodeServiceForm(await request('services/form', { ...params, catalogId }, signal, grant.sessionToken), catalogId);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    serviceList: async (grant: Grant, lane: ServiceLane, queue: ServiceQueue,
                        params: { before?: number; query?: string; previewRole?: ServiceRole }, signal?: AbortSignal) => {
      const data = decodeServices(await request('services/list', { lane, queue, ...params }, signal, grant.sessionToken), lane, queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    serviceDetail: async (grant: Grant, target: ServiceTarget, previewRole?: ServiceRole, signal?: AbortSignal) => {
      const data = decodeService(await request('services/detail', { ...target, previewRole }, signal, grant.sessionToken), target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    serviceSave: async (grant: Grant, draft: ServiceSubmission | ServiceWrite, previewRole?: ServiceRole, signal?: AbortSignal, file?: ServiceFilePick) => {
      if (file && config.url.hostname !== 'frontend-preview.invalid') throw new AuthError('invalid-service');
      const write = 'action' in draft;
      const data = decodeService(await request(write ? 'services/write' : 'services/create', { ...draft, previewRole, file }, signal, grant.sessionToken),
        write ? { kind: draft.kind, id: draft.id } : { kind: draft.kind, catalogId: draft.catalogId });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    serviceEvents: async (grant: Grant, target: ServiceTarget, before?: number, previewRole?: ServiceRole, signal?: AbortSignal) => {
      const data = decodeServiceEvents(await request('services/events', { ...target, before, previewRole }, signal, grant.sessionToken), target, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    serviceInbox: async (grant: Grant, before?: number, previewRole?: ServiceRole, signal?: AbortSignal) => {
      const data = decodeServiceInbox(await request('services/inbox', { before, previewRole }, signal, grant.sessionToken), before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    markServiceNotice: async (grant: Grant, id: number, read: boolean, previewRole?: ServiceRole, signal?: AbortSignal) => {
      const data = jsonObject(await request('services/inbox/read', { id, read, previewRole }, signal, grant.sessionToken));
      if (data.type !== 'service-notice-read' || data.id !== id || data.read !== read || !Number.isSafeInteger(data.unread) || Number(data.unread) < 0) {
        throw new AuthError('bad-response');
      }
      return Number(data.unread);
    },
    deskOptions: async (grant: Grant, params: { requesterId?: string; query?: string; previewRole?: HelpdeskRole; kind?: TicketKind }, signal?: AbortSignal) => {
      if (mobileDomain) return mobileDomain.deskOptions(grant, params, signal);
      const data = decodeDeskOptions(await request('helpdesk/options', params, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskTickets: async (grant: Grant, lane: TicketLane, queue: TicketQueue,
                       params: { before?: number; query?: string; previewRole?: HelpdeskRole }, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.deskTickets(grant, lane, queue, params, signal);
      const data = decodeTickets(await request('helpdesk/tickets/list', { lane, queue, ...params }, signal, grant.sessionToken), lane, queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskTicket: async (grant: Grant, target: TicketTarget, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.deskTicket(grant, target, previewRole, signal);
      const data = decodeTicket(await request('helpdesk/tickets/detail', { ...target, previewRole }, signal, grant.sessionToken), target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskCreate: async (grant: Grant, draft: TicketCreate, previewRole?: HelpdeskRole, signal?: AbortSignal, file?: DeskPickedFile) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.deskCreate(grant, draft, previewRole, signal);
      if (file && config.url.hostname !== 'frontend-preview.invalid') throw new AuthError('invalid-ticket');
      const data = decodeTicket(await request('helpdesk/tickets/create', { ...draft, previewRole, file }, signal, grant.sessionToken), { kind: draft.kind });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskWrite: async (grant: Grant, draft: TicketWrite, previewRole?: HelpdeskRole, signal?: AbortSignal, file?: DeskPickedFile) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.deskWrite(grant, draft, previewRole, signal);
      if (file && config.url.hostname !== 'frontend-preview.invalid') throw new AuthError('invalid-ticket');
      const data = decodeTicket(await request('helpdesk/tickets/write', { ...draft, previewRole, file }, signal, grant.sessionToken),
        { kind: draft.kind, id: draft.id });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskEvents: async (grant: Grant, kind: TicketKind, id: number, feed: 'conversation' | 'history', before?: number,
                      previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.deskEvents(grant, kind, id, feed, before, previewRole, signal);
      const data = decodeTicketEvents(await request('helpdesk/tickets/events', { kind, id, feed, before, previewRole }, signal, grant.sessionToken),
        id, kind, feed, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskInbox: async (grant: Grant, before?: number, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      if (mobileDomain) return mobileDomain.deskInbox(grant, before, previewRole, signal);
      const data = decodeDeskInbox(await request('helpdesk/inbox', { before, previewRole }, signal, grant.sessionToken), before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskNoticeRead: async (grant: Grant, id: number, read: boolean, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      const data = jsonObject(await request('helpdesk/inbox/read', { id, read, previewRole }, signal, grant.sessionToken));
      if (data.type !== 'desk-notice-read' || data.id !== id || data.read !== read || !Number.isSafeInteger(data.unread) || Number(data.unread) < 0) {
        throw new AuthError('bad-response');
      }
      return Number(data.unread);
    },
    deskChannels: async (grant: Grant, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      const data = decodeDeskChannels(await request('helpdesk/channels', { previewRole }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    saveDeskChannels: async (grant: Grant, channels: { email: boolean; push: boolean }, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      const data = decodeDeskChannels(await request('helpdesk/channels/save', { ...channels, previewRole }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskKnowledge: async (grant: Grant, query?: string, before?: number, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      const data = decodeKnowledgeList(await request('helpdesk/knowledge/list', { query, before, previewRole }, signal, grant.sessionToken), before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskArticle: async (grant: Grant, id: number, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      const data = decodeKnowledgeArticle(await request('helpdesk/knowledge/detail', { id, previewRole }, signal, grant.sessionToken), id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    deskAssets: async (grant: Grant, query?: string, previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      const data = decodeDeskAssets(await request('helpdesk/assets/list', { query, previewRole }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    orderList: async (grant: Grant, queue: OrderQueue, params: { query?: string; before?: number; previewRole?: OrderRole }, signal?: AbortSignal) => {
      const data = decodeOrderList(await request('orders/list', { queue, ...params }, signal, grant.sessionToken), queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    orderOptions: async (grant: Grant, query?: string, previewRole?: OrderRole, signal?: AbortSignal) => {
      const data = decodeOrderOptions(await request('orders/options', { query, previewRole }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    orderDetail: async (grant: Grant, id: number, previewRole?: OrderRole, signal?: AbortSignal) => {
      const data = decodeOrderDetail(await request('orders/detail', { id, previewRole }, signal, grant.sessionToken), id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    orderWrite: async (grant: Grant, draft: OrderWrite, previewRole?: OrderRole, signal?: AbortSignal, files?: OrderUploads) => {
      if (files && config.url.hostname !== 'frontend-preview.invalid') throw new AuthError('invalid-order');
      const data = decodeOrderDetail(await request('orders/write', { ...draft, previewRole, files }, signal, grant.sessionToken), draft.id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    salesList: async (grant: Grant, kind: SalesKind, queue: SalesQueue,
                      params: { query?: string; before?: number; previewRole?: SalesRole }, signal?: AbortSignal) => {
      const data = decodeSalesList(await request('sales/list', { kind, queue, ...params }, signal, grant.sessionToken), kind, queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    salesOptions: async (grant: Grant, kind: SalesKind, query?: string, previewRole?: SalesRole, signal?: AbortSignal) => {
      const data = decodeSalesOptions(await request('sales/options', { kind, query, previewRole }, signal, grant.sessionToken), kind);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    salesDetail: async (grant: Grant, target: SalesKey, previewRole?: SalesRole, signal?: AbortSignal) => {
      const data = decodeSalesDetail(await request('sales/detail', { target, previewRole }, signal, grant.sessionToken), target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    salesPrice: async (grant: Grant, kind: SalesKind, draft: SalesInputs, previewRole?: SalesRole, signal?: AbortSignal) => {
      const data = decodeSalesTotals(await request('sales/price', { kind, ...draft, previewRole }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    salesSubmit: async (grant: Grant, draft: SalesDraft, previewRole?: SalesRole, signal?: AbortSignal, files?: SalesFileMap) => {
      if (files && config.url.hostname !== 'frontend-preview.invalid') throw new AuthError('invalid-sales');
      const data = decodeSalesDetail(await request('sales/submit', { ...draft, previewRole, files }, signal, grant.sessionToken),
        { kind: draft.kind, id: draft.target?.id });
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    salesDecision: async (grant: Grant, write: SalesWrite, previewRole?: SalesRole, signal?: AbortSignal) => {
      const data = decodeSalesDetail(await request('sales/decision', { ...write, previewRole }, signal, grant.sessionToken), write.target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    specialistList: async (grant: Grant, kind: SpecialistKind, queue: SpecialistQueue, params: { query?: string; before?: number; previewRole?: SpecialistRole }, signal?: AbortSignal) => {
      const data = decodeSpecialistList(await request('specialist/list', { kind, queue, ...params }, signal, grant.sessionToken), kind, queue, params.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    specialistOptions: async (grant: Grant, kind: SpecialistKind, params: { query?: string; previewRole?: SpecialistRole }, signal?: AbortSignal) => {
      const data = decodeSpecialistOptions(await request('specialist/options', { kind, ...params }, signal, grant.sessionToken), kind);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    specialistDetail: async (grant: Grant, kind: SpecialistKind, id: number, previewRole?: SpecialistRole, signal?: AbortSignal) => {
      const data = decodeSpecialistDetail(await request('specialist/detail', { kind, id, previewRole }, signal, grant.sessionToken), kind, id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    createSpecialist: async (grant: Grant, draft: SpecialistCreate, previewRole?: SpecialistRole, signal?: AbortSignal) => {
      const data = decodeSpecialistDetail(await request('specialist/create', { ...draft, previewRole }, signal, grant.sessionToken), draft.kind);
      if (!data || data.context.id !== draft.contextId) throw new AuthError('bad-response');
      return data;
    },
    applySpecialist: async (grant: Grant, draft: SpecialistChange, previewRole?: SpecialistRole, signal?: AbortSignal,
                           previewFile?: { uri: string; name: string; mimeType: string }) => {
      if (previewFile && (!previewRole || config.url.hostname !== 'frontend-preview.invalid')) throw new AuthError('invalid-specialist');
      const data = decodeSpecialistDetail(await request('specialist/apply', { ...draft, previewRole, file: previewFile }, signal, grant.sessionToken), draft.kind, draft.id);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    signIn: async (details: { companyCode: string; username: string; password: string }, signal?: AbortSignal): Promise<AuthResult> => {
      if (mobileAuth) return mobileAuth.signIn(details, signal);
      if (!config.iosAuthUrl) return decodeResult(await request('sign-in', details, signal));
      const account = { ...details, companyCode: details.companyCode.trim().toLowerCase() };
      const item = jsonObject(await request('sign-in', account, signal));
      if (item.kind === 'rejected') return decodeResult(item);
      if (item.mfaRequired === true) return { kind: 'rejected', reason: 'account-unavailable' };
      const { token, tokenType, expiresIn } = item;
      if (item.mfaRequired !== false || tokenType !== 'Bearer' || typeof token !== 'string' || !isJwt(token)
        || typeof expiresIn !== 'number' || !Number.isSafeInteger(expiresIn) || expiresIn <= 0) throw new AuthError('bad-response');
      const expiresAt = Date.now() + expiresIn;
      const session = decodeIosSession(item, expiresAt);
      if (session.identity.username.toLowerCase() !== account.username.toLowerCase()
        || session.identity.companyCode.toLowerCase() !== account.companyCode) throw new AuthError('bad-response');
      return { kind: 'authenticated', session, grant: { sessionToken: token, expiresAt } };
    },
    verify: async (challengeId: string, code: string, signal?: AbortSignal) => mobileAuth
      ? mobileAuth.verifyOtp(challengeId, code, signal)
      : decodeResult(await request('challenge/verify', { challengeId, code }, signal)),
    resend: async (challengeId: string, signal?: AbortSignal) => decodeResult(await request('challenge/resend', { challengeId }, signal)),
    session: async (grant: Grant, signal?: AbortSignal) => {
      if (mobileAuth) return mobileAuth.session(grant, signal);
      if (config.iosAuthUrl) return decodeIosSession(await iosProfile(grant, signal), grant.expiresAt);
      const step = decodeAuthStep(await request('session', undefined, signal, grant.sessionToken));
      if (step?.kind !== 'authenticated') throw new AuthError('bad-response');
      return step;
    },
    workspace: async (grant: Grant, signal?: AbortSignal) => {
      if (mobileDomain) return mobileDomain.workspace(grant, signal);
      const data = decodeWorkspace(await request('workspace', undefined, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    dashboard: async (grant: Grant, signal?: AbortSignal) => {
      if (!mobileDomain) throw new AuthError('unavailable');
      return mobileDomain.dashboard(grant, signal);
    },
    mdDashboard: async (grant: Grant, capabilities: readonly string[], signal?: AbortSignal) => {
      if (!mobileDomain) throw new AuthError('unavailable');
      return mobileDomain.mdDashboard(grant, capabilities, signal);
    },
    notifications: async (grant: Grant, limit?: number, signal?: AbortSignal) => {
      if (!mobileDomain) throw new AuthError('unavailable');
      return mobileDomain.notifications(grant, limit, signal);
    },
    profile: async (grant: Grant, signal?: AbortSignal) => {
      if (mobileAuth) return mobileAuth.profile(grant, signal);
      if (config.iosAuthUrl) {
        const item = await iosProfile(grant, signal);
        const data = decodeProfile({ kind: 'profile', branch: item.branch ?? '', department: item.department ?? '',
          email: '', phone: '', location: '', site: '', subdepartment: '' });
        if (!data) throw new AuthError('bad-response');
        return data;
      }
      const data = decodeProfile(await request('profile', undefined, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    startContactChange: async (grant: Grant, details: { channel: ContactChannel; value: string; revision: string; requestKey: string }, signal?: AbortSignal) => {
      const challenge = decodeContactChallenge(accountResponse(await request('profile/contact/start', details, signal, grant.sessionToken)));
      if (!challenge) throw new AuthError('bad-response');
      return challenge;
    },
    verifyContactChange: async (grant: Grant, details: { challengeId: string; code: string; requestKey: string }, signal?: AbortSignal) => {
      const body = accountResponse(await request('profile/contact/verify', details, signal, grant.sessionToken));
      const profile = decodeProfile(body.profile);
      if (body.kind !== 'contact-updated' || !profile) throw new AuthError('bad-response');
      return profile;
    },
    accountActivity: async (grant: Grant, filter: AccountFilter, before?: number, signal?: AbortSignal) => {
      const data = decodeAccountActivity(accountResponse(await request('account/activity/list', { filter, before }, signal, grant.sessionToken)), filter, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    loginHistory: async (grant: Grant, accountId?: number, before?: number, signal?: AbortSignal) => {
      const path = accountId === undefined ? 'profile/login-history' : 'account/activity/history';
      const data = decodeLoginHistory(accountResponse(await request(path, { accountId, before }, signal, grant.sessionToken)), accountId, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    reactivateAccounts: async (grant: Grant, items: readonly ActivationTarget[], requestKey: string, signal?: AbortSignal) => {
      const body = accountResponse(await request('account/activity/reactivate', { items, requestKey }, signal, grant.sessionToken));
      const expected = items.map(({ id }) => id).sort((a, b) => a - b);
      const { accountIds } = body;
      if (body.kind !== 'accounts-reactivated' || !Array.isArray(accountIds) || accountIds.length !== expected.length
          || expected.some((id, index) => accountIds[index] !== id)) throw new AuthError('bad-response');
    },
    projects: async (grant: Grant, filter: { query?: string; before?: number; saved?: boolean }, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.projects(grant, filter, signal);
      const data = decodeProjects(await request('projects/list', filter, signal, grant.sessionToken));
      if (!data || (filter.saved && data.items.some((project) => !project.favorite))) throw new AuthError('bad-response');
      return data;
    },
    project: async (grant: Grant, id: number, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.project(grant, id, signal);
      const data = decodeProject(await request('projects/detail', { id }, signal, grant.sessionToken));
      if (!data || data.id !== id) throw new AuthError('bad-response');
      return data;
    },
    projectRecords: async (grant: Grant, id: number, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.projectRecords(grant, id, signal);
      const data = decodeProjectRecords(await request('projects/records', { id }, signal, grant.sessionToken));
      if (!data || data.projectId !== id) throw new AuthError('bad-response');
      return data;
    },
    projectRecordPage: async (grant: Grant, id: number, scope: ProjectRecordScope, before: number, signal?: AbortSignal) => {
      const data = decodeProjectRecordPage(await request('projects/records/page', { id, scope, before }, signal, grant.sessionToken), id, scope, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    documentOptions: async (grant: Grant, id: number, scope: DocumentReviewScope, options: { recordId?: number; query?: string; before?: number }, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.documentOptions(grant, id, scope, options, signal);
      const data = decodeDocumentOptions(await request('projects/documents/options', { id, scope, ...options }, signal, grant.sessionToken), id, scope, options.recordId, options.before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    kickoffMeetings: async (grant: Grant, query?: string, before?: number, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.kickoffMeetings(grant, query, before, signal);
      const data = decodeKickoffRegister(await request('projects/kickoff/register', { query, before }, signal, grant.sessionToken), before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    projectRecordDetail: async (grant: Grant, target: ProjectRecordTarget, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.projectRecordDetail(grant, target, signal);
      const data = decodeProjectRecordDetail(await request('projects/records/detail', target, signal, grant.sessionToken), target);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    kickoffOptions: async (grant: Grant, target: KickoffTarget, query?: string, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.kickoffOptions(grant, target, query, signal);
      const response = await request('projects/kickoff/options', { ...target, query }, signal, grant.sessionToken);
      const options = decodeKickoffOptions(response, target);
      if (!options) throw new AuthError('bad-response');
      return options;
    },
    scheduleKickoffJson: async (grant: Grant, draft: Parameters<NonNullable<typeof mobileDocsHelpdesk>['scheduleKickoffJson']>[1], poNumber: string, udNumber: string, signal?: AbortSignal) => {
      if (!mobileDocsHelpdesk) throw new AuthError('unavailable');
      return mobileDocsHelpdesk.scheduleKickoffJson(grant, draft, poNumber, udNumber, signal);
    },
    documentReviewQueue: async (grant: Grant, scope: DocumentReviewScope, before?: number, signal?: AbortSignal,
      mode: DocumentQueueMode = 'pending') => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.documentReviewQueue(grant, scope, before, signal, mode);
      const filter = { scope, before, mode: mode === 'pending' ? undefined : mode };
      const data = decodeDocumentReviewQueue(await request('projects/records/review-queue', filter, signal, grant.sessionToken), scope, before, mode);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    reviewProjectRecord: async (grant: Grant, target: ProjectRecordTarget, decision: DocumentReviewDecision, signal?: AbortSignal, approvedStatus?: 'UD Approved By SI') => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.reviewProjectRecord(grant, target, decision, signal);
      const data = decodeProjectRecordDetail(await request('projects/records/review', { ...target, ...decision }, signal, grant.sessionToken), target);
      const status = target.scope === 'requirement' ? 'RD Approved' : decision.decision === 'approve' ? approvedStatus ?? 'UD Approved By MD' : 'UD Rejected By MD';
      if (!data || data.review || data.item.status !== status) throw new AuthError('bad-response');
      return data;
    },
    projectTasks: async (grant: Grant, id: number, { query, before }: { query?: string; before?: number }, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.projectTasks(grant, id, { query, before }, signal);
      const response = await request('projects/tasks', { id, query, before }, signal, grant.sessionToken);
      const data = decodeAssignedTasks(response);
      if (!data || jsonObject(response).projectId !== id || (before !== undefined
        && data.items.some((task) => task.id >= before))) throw new AuthError('bad-response');
      return data;
    },
    setProjectFavorite: async (grant: Grant, id: number, favorite: boolean, signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.setProjectFavorite(grant, id, favorite); return; }
      const response = jsonObject(await request('projects/favorite', { id, favorite }, signal, grant.sessionToken));
      if (response.kind !== 'project-favorite' || response.projectId !== id || response.favorite !== favorite) throw new AuthError('bad-response');
    },
    assignedTasks: async (grant: Grant, before?: number, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.assignedTasks(grant, before, signal);
      const data = decodeAssignedTasks(await request('tasks/assigned-by-me', { before }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    myTasks: async (grant: Grant, before?: number, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.myTasks(grant, before, signal);
      const data = decodeAssignedTasks(await request('tasks/assigned-to-me', { before }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    completedTasks: async (grant: Grant, before?: number, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.completedTasks(grant, before, signal);
      const data = decodeAssignedTasks(await request('tasks/completed', { before }, signal, grant.sessionToken));
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    workLog: async (grant: Grant, id: number, signal?: AbortSignal, before?: number) => {
      if (mobileWork) return mobileWork.workLog(grant, id, signal, before);
      const data = decodeWorkLog(await request('tasks/work-log', { id, before }, signal, grant.sessionToken), before);
      if (!data || data.taskId !== id) throw new AuthError('bad-response');
      return data;
    },
    changeWorkLog: async (grant: Grant, id: number, entry: { entryId: number; revision: string; requestKey: string; note?: string }, signal?: AbortSignal) => {
      const remove = entry.note === undefined;
      const data = jsonObject(await request(remove ? 'tasks/work-log/delete' : 'tasks/work-log/edit', { id, ...entry }, signal, grant.sessionToken));
      if (data.kind !== (remove ? 'work-log-deleted' : 'work-log-edited') || data.taskId !== id || data.entryId !== entry.entryId) throw new AuthError('bad-response');
    },
    taskActivity: async (grant: Grant, filter: ActivityFilter, before?: number, signal?: AbortSignal) => {
      const data = decodeTaskRegister(await request('tasks/activity/list', { filter, before }, signal, grant.sessionToken), { filter }, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    archiveTaskActivity: async (grant: Grant, items: readonly TaskArchiveTarget[], requestKey: string, signal?: AbortSignal) => {
      confirmedBatch(await request('tasks/activity/archive', { items, requestKey }, signal, grant.sessionToken), 'task-activity-archived', items);
    },
    logProgress: async (grant: Grant, id: number, note: string, signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.logProgress(grant, id, note, signal); return; }
      const data = jsonObject(await request('tasks/progress', { id, note }, signal, grant.sessionToken));
      if (data.kind !== 'task-progress-saved' || data.taskId !== id) throw new AuthError('bad-response');
    },
    completeTask: async (grant: Grant, id: number, signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.completeTask(grant, id, signal); return; }
      const data = jsonObject(await request('tasks/complete', { id }, signal, grant.sessionToken));
      if (data.kind !== 'task-completed' || data.taskId !== id) throw new AuthError('bad-response');
    },
    dateQueue: async (grant: Grant, queue: DateQueue, before?: number, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.dateQueue(grant, queue, before, signal);
      const data = decodeAssignedTasks(await request('tasks/dates/list', { queue, before }, signal, grant.sessionToken));
      if (!data || (before !== undefined && data.items.some((task) => task.id >= before))) throw new AuthError('bad-response');
      return data;
    },
    taskDates: async (grant: Grant, id: number, signal?: AbortSignal, historyBefore?: number) => {
      if (mobileWork) return mobileWork.taskDates(grant, id, signal, historyBefore);
      const data = decodeTaskDates(await request('tasks/dates/detail', { id, historyBefore }, signal, grant.sessionToken), historyBefore);
      if (!data || data.taskId !== id) throw new AuthError('bad-response');
      return data;
    },
    requestTaskDates: async (grant: Grant, id: number, { start, due, reason, revision }: { start?: string; due: string; reason: string; revision?: string }, signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.requestTaskDates(grant, id, { start, due, reason, revision }, signal); return; }
      const data = jsonObject(await request('tasks/dates/request', { id, start, due, reason, revision }, signal, grant.sessionToken));
      if (data.kind !== 'task-dates-requested' || data.taskId !== id) throw new AuthError('bad-response');
    },
    approveTaskDates: async (grant: Grant, id: number, revision: string, signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.approveTaskDates(grant, id, revision, signal); return; }
      const data = jsonObject(await request('tasks/dates/approve', { id, revision }, signal, grant.sessionToken));
      if (data.kind !== 'task-dates-approved' || data.taskId !== id) throw new AuthError('bad-response');
    },
    requestTaskDatesBatch: async (grant: Grant, items: readonly DateProposal[], signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.requestTaskDatesBatch(grant, items, signal); return; }
      const data = await request('tasks/dates/request-batch', { items }, signal, grant.sessionToken);
      confirmedBatch(data, 'task-date-batch-requested', items);
    },
    approveTaskDatesBatch: async (grant: Grant, items: readonly DateApproval[], signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.approveTaskDatesBatch(grant, items, signal); return; }
      const data = await request('tasks/dates/approve-batch', { items }, signal, grant.sessionToken);
      confirmedBatch(data, 'task-date-batch-approved', items);
    },
    assignmentQueue: async (grant: Grant, before?: number, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.assignmentQueue(grant, before, signal);
      const data = decodeAssignedTasks(await request('tasks/assignments/list', { before }, signal, grant.sessionToken));
      if (!data || (before !== undefined && data.items.some((task) => task.id >= before))) throw new AuthError('bad-response');
      return data;
    },
    assignees: async (grant: Grant, id: number, project: boolean, query?: string, signal?: AbortSignal, after?: string) => {
      if (mobileWork) return mobileWork.assignees(grant, id, project, query, signal, after);
      const path = project ? 'tasks/assignments/project-options' : 'tasks/assignments/options';
      const data = decodeTaskAssignees(await request(path, { id, query, after }, signal, grant.sessionToken), after);
      if (!data || data.id !== id || (data.revision === null) !== project) throw new AuthError('bad-response');
      return data;
    },
    taskContexts: async (grant: Grant, query?: string, signal?: AbortSignal, after?: string) => {
      if (mobileDomain) return mobileDomain.taskContexts(grant, query, signal, after);
      const data = decodeTaskContexts(await request('tasks/assignments/contexts', { query, after }, signal, grant.sessionToken), after);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    standaloneAssignees: async (grant: Grant, context: TaskContext, query?: string, signal?: AbortSignal, after?: string) => {
      if (mobileWork) return mobileWork.standaloneAssignees(grant, context, query, signal, after);
      const data = decodeTaskAssignees(await request('tasks/assignments/standalone-options', { context, query, after }, signal, grant.sessionToken), after);
      if (!data || data.id !== null || data.revision !== null || data.context?.customer !== context.customer
          || data.context.suite !== context.suite || data.context.tool !== context.tool) throw new AuthError('bad-response');
      return data;
    },
    createTask: async (grant: Grant, target: number | StandaloneTask, draft: TaskDraft, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.createTask(grant, target, draft, signal);
      const project = typeof target === 'number';
      const path = project ? 'tasks/assignments/create' : 'tasks/assignments/standalone-create';
      const data = jsonObject(await request(path, { ...draft, ...(project ? { id: target } : target) }, signal, grant.sessionToken));
      const { taskId } = data;
      if (data.kind !== 'task-created' || data.projectId !== (project ? target : null) || !validTaskId(taskId)) throw new AuthError('bad-response');
      return taskId;
    },
    mainTaskAssignees: async (grant: Grant, id: number, classification: { function: string; responsibility: string }, query?: string, signal?: AbortSignal, after?: string) => {
      if (mobileWork) return mobileWork.mainTaskAssignees(grant, id, classification, query, signal, after);
      const data = decodeTaskAssignees(await request('tasks/assignments/main-options', { id, ...classification, query, after }, signal, grant.sessionToken), after);
      if (!data || data.id !== id || data.revision !== null) throw new AuthError('bad-response');
      return data;
    },
    projectMainTasks: async (grant: Grant, projectId: number, before?: number, signal?: AbortSignal) => {
      const data = decodeTaskRegister(await request('projects/main-tasks', { id: projectId, before }, signal, grant.sessionToken), { projectId }, before);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    createMainTask: async (grant: Grant, id: number, draft: MainTaskDraft & { function: string; responsibility: string }, signal?: AbortSignal) => {
      const data = jsonObject(await request('tasks/assignments/create-main', { id, ...draft }, signal, grant.sessionToken));
      if (data.kind !== 'main-task-created' || data.projectId !== id || !validTaskId(data.taskId)) throw new AuthError('bad-response');
      return data.taskId;
    },
    createDaywiseBatch: async (grant: Grant, id: number, items: readonly DaywiseDraft[], requestKey: string, signal?: AbortSignal) => {
      const data = jsonObject(await request('tasks/assignments/create-daywise-batch', { id, items, requestKey }, signal, grant.sessionToken));
      const { taskIds } = data;
      if (data.kind !== 'daywise-tasks-created' || data.projectId !== id || !Array.isArray(taskIds) || taskIds.length !== items.length
        || !taskIds.every(validTaskId) || new Set(taskIds).size !== taskIds.length) throw new AuthError('bad-response');
      return taskIds as number[];
    },
    reassignTask: async (grant: Grant, id: number, revision: string, candidate: string, signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.reassignTask(grant, id, revision, candidate, signal); return; }
      const data = jsonObject(await request('tasks/assignments/reassign', { id, revision, candidate }, signal, grant.sessionToken));
      if (data.kind !== 'task-reassigned' || data.taskId !== id) throw new AuthError('bad-response');
    },
    reassignTasks: async (grant: Grant, items: readonly TaskTransfer[], signal?: AbortSignal) => {
      if (mobileWork) { await mobileWork.reassignTasks(grant, items, signal); return; }
      const data = await request('tasks/assignments/reassign-bulk', { items }, signal, grant.sessionToken);
      confirmedBatch(data, 'tasks-reassigned', items);
    },
    publishTree: async (grant: Grant, path: PublishPath, query?: string, after?: string, signal?: AbortSignal) => {
      const data = decodePublishTree(await request('projects/publishing/tree', { ...path, query, after }, signal, grant.sessionToken),
        path.tool !== undefined);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    publishOrders: async (grant: Grant, path: PublishCustomer, before?: number, signal?: AbortSignal) => {
      const data = decodePurchaseOrders(await request('projects/publishing/orders', { ...path, before }, signal, grant.sessionToken));
      if (!data || (before !== undefined && data.items.some((item) => item.id >= before))) throw new AuthError('bad-response');
      const matches = (value: string, selected: string) => value.trim().toLowerCase() === selected.trim().toLowerCase();
      return { ...data, items: data.items.filter((item) => matches(item.customer, path.customer) && matches(item.suite, path.suite)
        && matches(item.tool, path.tool)) };
    },
    publishOrder: async (grant: Grant, id: number, signal?: AbortSignal) => {
      const data = decodePurchaseOrder(await request('projects/publishing/order', { id }, signal, grant.sessionToken));
      if (!data || data.item.id !== id) throw new AuthError('bad-response');
      return data;
    },
    publishOrderTasks: async (grant: Grant, id: number, before?: number, signal?: AbortSignal) => {
      const body = jsonObject(await request('projects/publishing/tasks', { id, before }, signal, grant.sessionToken));
      const data = decodeAssignedTasks(body);
      if (body.orderId !== id || !data || (before !== undefined && data.items.some((item) => item.id >= before))) throw new AuthError('bad-response');
      return data;
    },
    projectAttachments: async (grant: Grant, target: AttachmentTarget, signal?: AbortSignal) => {
      if (mobileDocsHelpdesk) return mobileDocsHelpdesk.projectAttachments(grant, target, signal);
      const attachments = decodeAttachments(await request('projects/attachments/list', target, signal, grant.sessionToken), target);
      if (!attachments) throw new AuthError('bad-response');
      return attachments;
    },
    signOut: async (grant: Grant, signal?: AbortSignal) => {
      if (mobileAuth) { await mobileAuth.logout(grant, signal); return; }
      // The iPhone auth API currently supports device sign-out by discarding the token.
      if (!config.iosAuthUrl) await request('sign-out', {}, signal, grant.sessionToken);
    },
    changePassword: async (grant: Grant, details: { oldPassword: string; newPassword: string; confirmPassword: string }, signal?: AbortSignal) => {
      if (!mobileAuth) throw new AuthError('unavailable');
      await mobileAuth.changePassword(grant, details, signal);
    },
    projectCreateOptions: async (grant: Grant, filters: { query?: string; functionQuery?: string; afterContext?: string; afterFunction?: string }, signal?: AbortSignal) => {
      if (mobileDomain) return mobileDomain.projectCreateOptions(grant, filters, signal);
      const data = decodeProjectCreateOptions(await request('projects/create-options', filters, signal, grant.sessionToken), filters);
      if (!data) throw new AuthError('bad-response');
      return data;
    },
    createProject: async (grant: Grant, draft: ProjectDraft, signal?: AbortSignal) => {
      if (mobileWork) return mobileWork.createProject(grant, draft, signal);
      const data = decodeCreatedProject(await request('projects/create', draft, signal, grant.sessionToken));
      if (!data || data.name !== draft.name.trim() || data.customer !== draft.context.customer || data.tool !== draft.context.tool
          || data.suite !== draft.context.suite || data.function !== draft.function || data.responsibility !== draft.responsibility) {
        throw new AuthError('bad-response');
      }
      return data;
    },
    startRecovery: async (details: { companyCode: string; username: string; channel: 'email' | 'sms' }, signal?: AbortSignal) => mobileAuth
      ? mobileAuth.forgotPasswordRequest(details, signal)
      : decodeRecovery(await request('recovery/start', details, signal)),
    verifyRecovery: async (challengeId: string, code: string, signal?: AbortSignal) => decodeRecovery(await request('recovery/verify', { challengeId, code }, signal)),
    completeRecovery: async (resetGrant: string, password: string, signal?: AbortSignal) => decodeRecovery(await request('recovery/complete', { resetGrant, password }, signal)),
    resetMobilePassword: async (
      details: { companyCode: string; username: string; otp: string; newPassword: string; confirmPassword: string },
      signal?: AbortSignal,
    ) => {
      if (!mobileAuth) throw new AuthError('unavailable');
      return mobileAuth.forgotPasswordReset(details, signal);
    },
  };
}
