import type { DocumentPickerAsset } from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { asRecord, submissionKey } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import { decodeAdminImport, type AdminImportDownload, type AdminRole } from '../../domain/future/admin-contract.ts';
import { decodeOrderDetail, orderExportFile, type OrderAsset, type OrderExportSpec, type OrderFileSlot, type OrderRole, type OrderWrite } from '../../domain/future/orders-contract.ts';
import type { ReportJob, ReportRole } from '../../domain/future/reports-contract.ts';
import { decodeSalesDetail, validSalesFilename, type SalesAsset, type SalesDraft, type SalesKey, type SalesRole } from '../../domain/future/sales-contract.ts';
import { decodeService, type ServiceRole, type ServiceSubmission, type ServiceTarget, type ServiceWrite } from '../../domain/future/service-contract.ts';
import { decodeSpecialistDetail, validComplianceFilename, type SpecialistAsset, type SpecialistChange, type SpecialistKind, type SpecialistRole } from '../../domain/future/specialist-contract.ts';
import { type DeskFile, type HelpdeskRole, type TicketCreate, type TicketKind, type TicketWrite } from '../../domain/helpdesk/helpdesk-contract.ts';
import type { Attachment, AttachmentKind, AttachmentTarget } from '../../domain/projects/attachments-contract.ts';
import { validDocumentFields, type DocumentDraft } from '../../domain/projects/document-authoring.ts';
import { kickoffMaxFile, validKickoffFilename, type KickoffDraft } from '../../domain/projects/kickoff-contract.ts';
import { apiClient, apiHttpClient } from '../api/client.ts';
import { mobileDocumentSlot } from '../api/documents.service.ts';
import { appendUploadFile, toNativeFormDataFile, type SelectedUploadFile } from './multipart-part.ts';

const RETENTION_MS = 86_400_000;

export type DocumentUploads = Partial<Record<AttachmentKind, DocumentPickerAsset>>;
export type OrderPickedFiles = Partial<Record<OrderFileSlot, DocumentPickerAsset>>;
export type SalesUploads = Record<string, DocumentPickerAsset>;
type FilePresentation = Pick<Attachment, 'name' | 'mimeType'>;

export function selectedFile(asset: DocumentPickerAsset): SelectedUploadFile {
  if (!validKickoffFilename(asset.name)) throw new AuthError('invalid-kickoff-file');
  try {
    if (Platform.OS === 'web') {
      if (!asset.file || asset.file.size < 1 || asset.file.size > kickoffMaxFile) throw new Error();
      return asset.file;
    }
    const source = new File(asset.uri);
    if (source.size < 1 || source.size > kickoffMaxFile) throw new Error();
    return toNativeFormDataFile(asset, source.uri, source.type);
  } catch {
    throw new AuthError('invalid-kickoff-file');
  }
}

function getCacheRoot(): Directory {
  const cache = new Directory(Paths.cache, 'scm-attachments');
  cache.create({ intermediates: true, idempotent: true });
  const now = Date.now();
  for (const entry of cache.list()) {
    if (entry instanceof Directory && now - Number.parseInt(entry.name.split('-')[0], 36) >= RETENTION_MS) {
      try { entry.delete(); } catch { /* ignore stale cleanup error */ }
    }
  }
  return cache;
}

async function deliverBytes(
  bytes: Uint8Array<ArrayBuffer>,
  asset: FilePresentation,
  signal: AbortSignal,
  onReady: () => void,
) {
  if (signal.aborted) throw new AuthError('transport');
  if (Platform.OS === 'web') {
    onReady();
    const url = URL.createObjectURL(new Blob([bytes], { type: asset.mimeType }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = asset.name;
    document.body.appendChild(anchor);
    try { anchor.click(); } finally { anchor.remove(); setTimeout(() => URL.revokeObjectURL(url), 30_000); }
    return;
  }
  if (!await Sharing.isAvailableAsync()) throw new AuthError('unavailable');
  const folder = new Directory(getCacheRoot(), submissionKey());
  folder.create();
  let handedOff = false;
  try {
    const file = folder.createFile(asset.name, asset.mimeType);
    await file.write(bytes);
    if (signal.aborted) throw new AuthError('transport');
    onReady();
    await Sharing.shareAsync(file.uri, { mimeType: asset.mimeType, dialogTitle: asset.name });
    handedOff = true;
  } finally {
    if (!handedOff && folder.exists) folder.delete();
  }
}

export async function openPickedFile(
  file: { uri: string; name: string },
  asset: FilePresentation,
  signal: AbortSignal,
  onProgress: (percent: number | null) => void,
  onReady: () => void,
) {
  if (signal.aborted) throw new AuthError('transport');
  if (Platform.OS === 'web') {
    onReady();
    const anchor = document.createElement('a');
    anchor.href = file.uri;
    anchor.download = file.name;
    document.body.appendChild(anchor);
    try { anchor.click(); } finally { anchor.remove(); }
    return;
  }
  if (!await Sharing.isAvailableAsync()) throw new AuthError('unavailable');
  onProgress(null);
  onReady();
  await Sharing.shareAsync(file.uri, { mimeType: asset.mimeType, dialogTitle: asset.name });
}

export async function openMemoryAttachment(
  content: string | Uint8Array<ArrayBuffer>,
  asset: FilePresentation,
  signal: AbortSignal,
  onProgress: (percent: number | null) => void,
  onReady: () => void,
) {
  onProgress(100);
  const bytes = typeof content === 'string'
    ? (new TextEncoder().encode(content) as Uint8Array<ArrayBuffer>)
    : content;
  return deliverBytes(bytes, asset, signal, onReady);
}

export async function openAttachment(
  target: AttachmentTarget,
  asset: Attachment,
  grant: Grant,
  signal: AbortSignal,
  onProgress: (percent: number | null) => void,
  onReady: () => void,
) {
  if (!apiHttpClient) throw new AuthError('unavailable');
  if (target.scope !== 'requirement' && target.scope !== 'understanding') {
    throw new AuthError('not-found');
  }
  const slot = mobileDocumentSlot(target.scope, asset.kind);
  const path = target.scope === 'requirement'
    ? ENDPOINTS.documents.requirementFileSlot(target.recordId, slot)
    : ENDPOINTS.documents.understandingFileSlot(target.recordId, slot);

  onProgress(0);
  const response = await apiHttpClient.download(path, {
    method: 'GET',
    accept: '*/*',
    token: grant.sessionToken,
    signal,
    onProgress,
  });
  if (response.status === 404) throw new AuthError('not-found');
  if (response.status >= 400) throw new AuthError('unavailable');
  const bytes = new Uint8Array(response.data);
  return deliverBytes(bytes, asset, signal, onReady);
}

export async function openGeneratedFile(
  path: string,
  payload: object,
  asset: FilePresentation,
  grant: Grant,
  signal: AbortSignal,
  onProgress: (percent: number | null) => void,
  onReady: () => void,
) {
  if (!apiHttpClient) throw new AuthError('unavailable');
  onProgress(0);
  const response = await apiHttpClient.download(path, {
    method: 'POST',
    body: payload,
    accept: asset.mimeType,
    token: grant.sessionToken,
    signal,
    onProgress,
  });
  if (response.status === 404) throw new AuthError('not-found');
  if (response.status >= 400) throw new AuthError('unavailable');
  const disposition = response.headers['content-disposition'] ?? '';
  const encoded = /(?:^|;\s*)filename\*=UTF-8''([^;]+)$/i.exec(disposition)?.[1];
  const contentType = response.headers['content-type']?.split(';')[0].trim().toLowerCase();
  if (!encoded || decodeURIComponent(encoded) !== asset.name || contentType !== asset.mimeType) {
    throw new AuthError('bad-response');
  }
  const bytes = new Uint8Array(response.data);
  return deliverBytes(bytes, asset, signal, onReady);
}

export async function uploadProjectDocument(
  grant: Grant,
  details: DocumentDraft,
  files: DocumentUploads,
  signal: AbortSignal,
) {
  if (!apiClient || !apiHttpClient) throw new AuthError('unavailable');
  if (!validDocumentFields(details.scope, details.fields)) throw new AuthError('invalid-document');
  const preparedFiles = Object.entries(files)
    .filter((entry): entry is [string, NonNullable<(typeof entry)[1]>] => Boolean(entry[1]))
    .map(([kind, asset]) => ({
      slot: mobileDocumentSlot(details.scope, kind as AttachmentKind),
      asset,
      file: selectedFile(asset),
    }));
  const docId = details.recordId ?? await apiClient.createProjectDocument(grant, details, signal);
  if (!docId) throw new AuthError('invalid-document');
  const endpoint = details.scope === 'requirement'
    ? ENDPOINTS.documents.requirementFiles(docId)
    : ENDPOINTS.documents.understandingFiles(docId);

  for (const { slot, asset, file } of preparedFiles) {
    const body = new FormData();
    body.append('slot', slot);
    appendUploadFile(body, 'file', file, asset.name);
    const response = await apiHttpClient.upload(endpoint, {
      formData: body,
      token: grant.sessionToken,
      signal,
    });
    if (response.status === 404) throw new AuthError('not-found');
    if (response.status === 400 || response.status === 413) throw new AuthError('invalid-document');
    if (response.status >= 400) throw new AuthError('unavailable');
  }
  return docId;
}

export async function scheduleKickoff(
  grant: Grant,
  draft: KickoffDraft,
  _agenda: DocumentPickerAsset | null,
  _plan: DocumentPickerAsset | null,
  signal: AbortSignal,
  refs?: { purchaseOrder: string; understanding: string; useEmployeeIds?: boolean },
) {
  if (!apiClient) throw new AuthError('unavailable');
  return apiClient.scheduleKickoffJson(
    grant,
    draft,
    refs?.purchaseOrder ?? `PO-${draft.recordId}`,
    refs?.understanding ?? `UD-${draft.recordId}`,
    signal,
    refs?.useEmployeeIds,
  );
}

// --- Future / kept module transfers via Axios ---

async function uploadFutureForm(
  path: string,
  formData: FormData,
  token: string,
  signal: AbortSignal,
  errorMap: Partial<Record<number, AuthError['code']>>,
  conflictResolver: (body: Record<string, unknown> | null) => AuthError['code'],
) {
  if (!apiHttpClient) throw new AuthError('unavailable');
  const response = await apiHttpClient.upload(path, {
    formData,
    token,
    signal,
    headers: Platform.OS !== 'web' ? { 'X-SCM-Filename-Encoding': 'percent' } : undefined,
  });
  if (response.status === 404) throw new AuthError('not-found');
  if (response.status === 409) throw new AuthError(conflictResolver(asRecord(response.data)));
  const mapped = errorMap[response.status];
  if (mapped) throw new AuthError(mapped);
  if (response.status >= 400) throw new AuthError('unavailable');
  return response.data;
}

export async function writeOrder(grant: Grant, draft: OrderWrite, uploads: OrderPickedFiles, role: OrderRole | undefined, signal: AbortSignal) {
  if (!apiClient) throw new AuthError('unavailable');
  const files = Object.entries(uploads).map(([slot, asset]) => {
    try { return { slot, asset, file: selectedFile(asset) }; }
    catch { throw new AuthError('invalid-order'); }
  });
  if (!files.length) return apiClient.orderWrite(grant, draft, role, signal);
  const body = new FormData();
  body.append('details', JSON.stringify(draft));
  for (const { slot, asset, file } of files) appendUploadFile(body, slot, file, asset.name);
  const raw = await uploadFutureForm(
    'orders/write',
    body,
    grant.sessionToken,
    signal,
    { 400: 'invalid-order', 413: 'invalid-order', 415: 'invalid-order' },
    (problem) => (problem?.reason === 'order-duplicate' ? 'order-duplicate' : 'order-conflict'),
  );
  const detail = decodeOrderDetail(raw, draft.id);
  if (!detail) throw new AuthError('bad-response');
  return detail;
}

export function openOrderDocument(grant: Grant, _id: number, asset: OrderAsset, _role: OrderRole | undefined, signal: AbortSignal,
                                  progress: (percent: number | null) => void, ready: () => void) {
  return openGeneratedFile('orders/files/download', { id: _id, fileId: asset.id }, asset, grant, signal, progress, ready);
}

export function exportOrders(grant: Grant, spec: OrderExportSpec, _role: OrderRole | undefined, signal: AbortSignal,
                             progress: (percent: number | null) => void, ready: () => void) {
  return openGeneratedFile('orders/export', spec, orderExportFile(spec.format), grant, signal, progress, ready);
}

export async function submitSales(grant: Grant, draft: SalesDraft, uploads: SalesUploads, role: SalesRole | undefined, signal: AbortSignal) {
  if (!apiClient) throw new AuthError('unavailable');
  const parts = Object.entries(uploads).map(([slot, asset]) => {
    if (!validSalesFilename(slot, asset.name)) throw new AuthError('invalid-sales');
    return { slot, asset, file: selectedFile(asset) };
  });
  if (!parts.length) return apiClient.salesSubmit(grant, draft, role, signal);
  const body = new FormData();
  body.append('details', JSON.stringify(draft));
  for (const { slot, asset, file } of parts) appendUploadFile(body, slot, file, asset.name);
  const raw = await uploadFutureForm(
    'sales/submit',
    body,
    grant.sessionToken,
    signal,
    { 400: 'invalid-sales', 413: 'invalid-sales', 415: 'invalid-sales' },
    (problem) => (problem?.reason === 'sales-duplicate' || problem?.reason === 'sales-price-expired' ? problem.reason : 'sales-conflict'),
  );
  const data = decodeSalesDetail(raw, { kind: draft.kind, id: draft.target?.id });
  if (!data) throw new AuthError('bad-response');
  return data;
}

export function openSalesFile(grant: Grant, _role: SalesRole | undefined, target: SalesKey, asset: SalesAsset,
                              signal: AbortSignal, onProgress: (percent: number | null) => void, onReady: () => void) {
  return openGeneratedFile('sales/files/download', { target, fileId: asset.id }, asset, grant, signal, onProgress, onReady);
}

export async function saveService(grant: Grant, draft: ServiceSubmission | ServiceWrite, asset: DocumentPickerAsset | undefined,
                                  role: ServiceRole | undefined, signal: AbortSignal) {
  if (!apiClient) throw new AuthError('unavailable');
  if (!asset) return apiClient.serviceSave(grant, draft, role, signal);
  let file: ReturnType<typeof selectedFile>;
  try { file = selectedFile(asset); } catch { throw new AuthError('invalid-service'); }
  const write = 'action' in draft;
  const form = new FormData();
  form.append('details', JSON.stringify(draft));
  appendUploadFile(form, 'file', file, asset.name);
  const raw = await uploadFutureForm(
    write ? 'services/write' : 'services/create',
    form,
    grant.sessionToken,
    signal,
    { 400: 'invalid-service', 413: 'invalid-service', 415: 'invalid-service' },
    () => 'service-conflict',
  );
  const data = decodeService(raw, write ? { kind: draft.kind, id: draft.id } : { kind: draft.kind, catalogId: draft.catalogId });
  if (!data) throw new AuthError('bad-response');
  return data;
}

export function openServiceFile(grant: Grant, target: ServiceTarget, file: DeskFile, _role: ServiceRole | undefined,
                                signal: AbortSignal, progress: (percent: number | null) => void, ready: () => void) {
  return openGeneratedFile('services/files/download', { kind: target.kind, id: target.id, fileId: file.id }, file, grant, signal, progress, ready);
}

export async function uploadSpecialistFile(grant: Grant, draft: SpecialistChange, asset: DocumentPickerAsset,
                                           _role: SpecialistRole | undefined, signal: AbortSignal) {
  const file = selectedFile(asset);
  if (draft.action === 'upload-sheet' && !validComplianceFilename(asset.name)) throw new AuthError('invalid-specialist');
  const body = new FormData();
  body.append('details', JSON.stringify(draft));
  appendUploadFile(body, 'file', file, asset.name);
  const raw = await uploadFutureForm(
    'specialist/apply',
    body,
    grant.sessionToken,
    signal,
    { 400: 'invalid-specialist', 413: 'invalid-specialist', 415: 'invalid-specialist' },
    () => 'specialist-conflict',
  );
  const detail = decodeSpecialistDetail(raw, draft.kind, draft.id);
  if (!detail) throw new AuthError('bad-response');
  return detail;
}

export function openSpecialistFile(grant: Grant, _role: SpecialistRole | undefined, kind: SpecialistKind, id: number,
                                   asset: SpecialistAsset, signal: AbortSignal, onProgress: (percent: number | null) => void, onReady: () => void) {
  return openGeneratedFile('specialist/files/download', { kind, id, fileId: asset.id }, asset, grant, signal, onProgress, onReady);
}

export function openComplianceTemplate(grant: Grant, signal: AbortSignal, onProgress: (percent: number | null) => void, onReady: () => void) {
  return openGeneratedFile('specialist/compliance/template', {}, {
    name: 'ComplianceSheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }, grant, signal, onProgress, onReady);
}

export async function validateImportFile(grant: Grant, resource: string, asset: DocumentPickerAsset, key: string,
                                         _role: AdminRole | undefined, signal: AbortSignal) {
  let file: ReturnType<typeof selectedFile>;
  try { file = selectedFile(asset); } catch { throw new AuthError('invalid-admin'); }
  if (!/\.(csv|xlsx)$/i.test(asset.name)) throw new AuthError('invalid-admin');
  const body = new FormData();
  body.append('details', JSON.stringify({ resource, name: asset.name, requestKey: key }));
  appendUploadFile(body, 'file', file, asset.name);
  const raw = await uploadFutureForm(
    'admin/imports/validate',
    body,
    grant.sessionToken,
    signal,
    { 400: 'invalid-admin', 413: 'invalid-admin', 415: 'invalid-admin' },
    () => 'admin-conflict',
  );
  const data = decodeAdminImport(raw, { resource });
  if (!data || data.name !== asset.name || data.committed) throw new AuthError('bad-response');
  return data;
}

export function downloadAdminImport(grant: Grant, target: AdminImportDownload, _role: AdminRole | undefined, signal: AbortSignal,
                                    progress: (value: number | null) => void, ready: () => void) {
  const base = `${target.resource}-${target.kind}`;
  return openGeneratedFile('admin/imports/download', target, {
    name: `${base}.xlsx`, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }, grant, signal, progress, ready);
}

export async function saveDeskTicket(grant: Grant, draft: TicketCreate | TicketWrite, _asset: DocumentPickerAsset | undefined,
                                     role: HelpdeskRole | undefined, signal: AbortSignal) {
  if (!apiClient) throw new AuthError('unavailable');
  return 'action' in draft ? apiClient.deskWrite(grant, draft, role, signal) : apiClient.deskCreate(grant, draft, role, signal);
}

export function openDeskFile(grant: Grant, kind: TicketKind | 'knowledge', id: number, asset: DeskFile, _role: HelpdeskRole | undefined,
                             signal: AbortSignal, progress: (percent: number | null) => void, ready: () => void) {
  return openGeneratedFile('helpdesk/files/download', { kind, id, fileId: asset.id }, asset, grant, signal, progress, ready);
}

export function openReportExport(grant: Grant, job: ReportJob, _role: ReportRole | undefined, signal: AbortSignal,
                                 progress: (value: number | null) => void, ready: () => void) {
  if (job.state !== 'ready') throw new AuthError('unavailable');
  const asset = { name: job.name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  return openGeneratedFile('reports/exports/download', { id: job.id, snapshot: job.snapshot }, asset, grant, signal, progress, ready);
}
