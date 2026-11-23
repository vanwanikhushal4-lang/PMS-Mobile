import type { DocumentPickerAsset } from 'expo-document-picker';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { openGeneratedFile, openPickedFile } from './attachment-transfer';
import { AuthError, type Grant } from './auth-api';
import { authClient, authConfig, frontendPreview } from './auth-config';
import { preview } from './frontend-preview';
import type { DeskFile } from './helpdesk-contract';
import { selectedFile } from './kickoff-upload';
import { decodeService, type ServiceRole, type ServiceSubmission, type ServiceTarget, type ServiceWrite } from './service-contract';

export async function saveService(grant: Grant, draft: ServiceSubmission | ServiceWrite, asset: DocumentPickerAsset | undefined,
                                  role: ServiceRole | undefined, signal: AbortSignal) {
  if (!authClient || !authConfig) throw new AuthError('unavailable');
  if (!asset) return authClient.serviceSave(grant, draft, role, signal);
  let file: ReturnType<typeof selectedFile>;
  try { file = selectedFile(asset); } catch { throw new AuthError('invalid-service'); }
  if (frontendPreview) {
    const mimeType = /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(file.type) ? file.type : 'application/octet-stream';
    return authClient.serviceSave(grant, draft, role, signal, { uri: asset.uri, name: asset.name, mimeType });
  }
  const write = 'action' in draft;
  const endpoint = new URL(write ? 'services/write' : 'services/create', authConfig.url);
  const form = new FormData();
  form.append('details', JSON.stringify(draft));
  form.append('file', file, asset.name);
  const controller = new AbortController();
  const stop = () => controller.abort();
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const timeout = setTimeout(stop, 90_000);
  try {
    const response = await fetch(endpoint.href, { method: 'POST', body: form, credentials: 'omit', redirect: 'error', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + grant.sessionToken, Accept: 'application/json',
        ...(Platform.OS !== 'web' ? { 'X-SCM-Filename-Encoding': 'percent' } : {}) } });
    if (response.url !== endpoint.href) throw new AuthError('bad-response');
    const reasons = { 400: 'invalid-service', 401: 'expired', 403: 'forbidden', 404: 'not-found', 409: 'service-conflict',
      413: 'invalid-service', 415: 'invalid-service', 429: 'rate-limited' } as const;
    const reason = reasons[response.status as keyof typeof reasons];
    if (reason) throw new AuthError(reason);
    if (!response.ok) throw new AuthError('unavailable');
    const data = decodeService(await response.json(),
      write ? { kind: draft.kind, id: draft.id } : { kind: draft.kind, catalogId: draft.catalogId });
    if (!data) throw new AuthError('bad-response');
    return data;
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError(controller.signal.aborted ? 'transport' : 'unavailable');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}

export function openServiceFile(grant: Grant, target: ServiceTarget, file: DeskFile, role: ServiceRole | undefined,
                                signal: AbortSignal, progress: (percent: number | null) => void, ready: () => void) {
  if (frontendPreview && role) {
    const picked = preview.serviceAttachment(target, file.id, role);
    if (!picked) throw new AuthError('not-found');
    return openPickedFile(picked, file, signal, progress, ready);
  }
  return openGeneratedFile('services/files/download', { kind: target.kind, id: target.id, fileId: file.id }, file, grant, signal, progress, ready);
}
