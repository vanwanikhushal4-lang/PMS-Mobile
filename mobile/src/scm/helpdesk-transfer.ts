import type { DocumentPickerAsset } from 'expo-document-picker';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { openGeneratedFile, openMemoryAttachment, openPickedFile } from './attachment-transfer';
import { AuthError, type Grant } from './auth-api';
import { authClient, authConfig, frontendPreview } from './auth-config';
import { preview } from './frontend-preview';
import { decodeTicket, type DeskFile, type HelpdeskRole, type TicketCreate, type TicketKind, type TicketWrite } from './helpdesk-contract';
import { selectedFile } from './kickoff-upload';

export async function saveDeskTicket(grant: Grant, draft: TicketCreate | TicketWrite, asset: DocumentPickerAsset | undefined,
                                     role: HelpdeskRole | undefined, signal: AbortSignal) {
  if (!authClient || !authConfig) throw new AuthError('unavailable');
  let assetData: ReturnType<typeof selectedFile> | undefined;
  try {
    if (asset) assetData = selectedFile(asset);
  } catch {
    throw new AuthError('invalid-ticket');
  }
  const saved = asset && assetData ? {
    uri: asset.uri, name: asset.name, mimeType: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(assetData.type) ? assetData.type : 'application/octet-stream',
  } : undefined;
  if (!asset || !assetData || frontendPreview || authConfig.mobileApiUrl) {
    const picked = frontendPreview ? saved : undefined;
    return 'action' in draft ? authClient.deskWrite(grant, draft, role, signal, picked) : authClient.deskCreate(grant, draft, role, signal, picked);
  }
  const endpoint = new URL('action' in draft ? 'helpdesk/tickets/write' : 'helpdesk/tickets/create', authConfig.url);
  const form = new FormData();
  form.append('details', JSON.stringify(draft));
  form.append('file', assetData, asset.name);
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
    const reasons = { 400: 'invalid-ticket', 401: 'expired', 403: 'forbidden', 404: 'not-found', 409: 'ticket-conflict',
      413: 'invalid-ticket', 415: 'invalid-ticket', 429: 'rate-limited' } as const;
    const reason = reasons[response.status as keyof typeof reasons];
    if (reason) throw new AuthError(reason);
    if (!response.ok) throw new AuthError('unavailable');
    const data = decodeTicket(await response.json(), 'action' in draft ? { kind: draft.kind, id: draft.id } : { kind: draft.kind });
    if (!data) throw new AuthError('bad-response');
    return data;
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError(controller.signal.aborted ? 'transport' : 'unavailable');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}

export function openDeskFile(grant: Grant, kind: TicketKind | 'knowledge', id: number, asset: DeskFile, role: HelpdeskRole | undefined,
                             signal: AbortSignal, progress: (percent: number | null) => void, ready: () => void) {
  if (frontendPreview && role) {
    const data = preview.deskAttachment(kind, id, asset.id, role);
    if (!data) throw new AuthError('not-found');
    return 'text' in data ? openMemoryAttachment(data.text, asset, signal, progress, ready) : openPickedFile(data, asset, signal, progress, ready);
  }
  return openGeneratedFile('helpdesk/files/download', { kind, id, fileId: asset.id }, asset, grant, signal, progress, ready);
}
