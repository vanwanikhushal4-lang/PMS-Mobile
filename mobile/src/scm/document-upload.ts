import type { DocumentPickerAsset } from 'expo-document-picker';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import type { AttachmentKind } from './attachments-contract';
import { AuthError, type Grant } from './auth-api';
import { authConfig, frontendPreview } from './auth-config';
import { decodeDocumentReceipt, documentFiles, validDocumentFields, type DocumentDraft } from './document-authoring';
import { preview } from './frontend-preview';
import { selectedFile } from './kickoff-upload';
import { mobileDocumentSlot } from './mobile-api-docs-helpdesk';

export type DocumentUploads = Partial<Record<AttachmentKind, DocumentPickerAsset>>;

export async function uploadProjectDocument(grant: Grant, details: DocumentDraft, files: DocumentUploads, signal: AbortSignal) {
  if (!authConfig) throw new AuthError('unavailable');
  if (!validDocumentFields(details.scope, details.fields)) throw new AuthError('invalid-document');
  if (authConfig.mobileApiUrl && !frontendPreview) {
    const docId = details.recordId ?? details.requirementId ?? details.orderId ?? details.id;
    const baseSegment = details.scope === 'requirement' ? 'requirements' : 'understandings';
    const endpoint = new URL(`documents/${baseSegment}/${docId}/files`, authConfig.mobileApiUrl);
    const request = new AbortController();
    const stop = () => request.abort();
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    const timeout = setTimeout(stop, 90_000);
    try {
      for (const [kind, asset] of Object.entries(files)) {
        if (!asset) continue;
        const file = selectedFile(asset);
        const body = new FormData();
        body.append('slot', mobileDocumentSlot(details.scope, kind as AttachmentKind));
        body.append('file', file, asset.name);
        const response = await fetch(endpoint.href, {
          method: 'POST',
          body,
          credentials: 'omit',
          redirect: 'error',
          signal: request.signal,
          headers: { Authorization: 'Bearer ' + grant.sessionToken, Accept: 'application/json' },
        });
        if (response.url !== endpoint.href) throw new AuthError('bad-response');
        if (response.status === 401) throw new AuthError('expired');
        if (response.status === 403) throw new AuthError('forbidden');
        if (response.status === 404) throw new AuthError('not-found');
        if (response.status === 400 || response.status === 413) throw new AuthError('invalid-document');
        if (!response.ok) throw new AuthError('unavailable');
      }
      return docId;
    } catch (error) {
      throw error instanceof AuthError ? error : new AuthError(request.signal.aborted ? 'transport' : 'unavailable');
    } finally {
      clearTimeout(timeout);
      signal.removeEventListener('abort', stop);
    }
  }
  const endpoint = new URL('projects/documents/submit', authConfig.url);
  const body = new FormData();
  body.append('details', JSON.stringify(details));
  for (const [kind, asset] of Object.entries(files)) {
    if (!asset || !documentFiles[details.scope].some(([part]) => kind === part)) throw new AuthError('invalid-document');
    try {
      const file = selectedFile(asset);
      if (!frontendPreview) body.append(kind, file, asset.name);
    } catch { throw new AuthError('invalid-document'); }
  }
  const request = new AbortController();
  const stop = () => request.abort();
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const timeout = setTimeout(stop, 90_000);
  const authorization = { Authorization: 'Bearer ' + grant.sessionToken };
  try {
    if (request.signal.aborted) throw new AuthError('transport');
    const response = frontendPreview ? await preview.request(endpoint.href, { method: 'POST', headers: authorization,
      body: JSON.stringify({ details, files }), signal: request.signal })
      : await fetch(endpoint.href, { method: 'POST', body, credentials: 'omit', redirect: 'error', signal: request.signal,
        headers: { ...authorization, Accept: 'application/json', 'Cache-Control': 'no-store',
          ...(Platform.OS !== 'web' ? { 'X-SCM-Filename-Encoding': 'percent' } : {}) } });
    if (response.url !== endpoint.href) throw new AuthError('bad-response');
    if (response.status === 401) throw new AuthError('expired');
    if (response.status === 403) throw new AuthError('forbidden');
    if (response.status === 404) throw new AuthError('not-found');
    if (response.status === 409) throw new AuthError('document-conflict');
    if (response.status === 400 || response.status === 413) throw new AuthError('invalid-document');
    if (!response.ok) throw new AuthError('unavailable');
    const recordId = decodeDocumentReceipt(await response.json(), details);
    if (!recordId) throw new AuthError('bad-response');
    return recordId;
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError(request.signal.aborted ? 'transport' : 'unavailable');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}
