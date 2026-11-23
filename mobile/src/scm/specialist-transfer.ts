import type { DocumentPickerAsset } from 'expo-document-picker';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { openGeneratedFile, openPickedFile } from './attachment-transfer';
import { AuthError, type Grant } from './auth-api';
import { authClient, authConfig, frontendPreview } from './auth-config';
import { preview } from './frontend-preview';
import { selectedFile } from './kickoff-upload';
import { decodeSpecialistDetail, validComplianceFilename, type SpecialistAsset, type SpecialistChange, type SpecialistKind, type SpecialistRole } from './specialist-contract';

export async function uploadSpecialistFile(grant: Grant, draft: SpecialistChange, asset: DocumentPickerAsset,
                                          role: SpecialistRole | undefined, signal: AbortSignal) {
  if (!authConfig || !authClient) throw new AuthError('unavailable');
  const file = selectedFile(asset);
  if (draft.action === 'upload-sheet' && !validComplianceFilename(asset.name)) throw new AuthError('invalid-specialist');
  if (frontendPreview) {
    return authClient.applySpecialist(grant, draft, role, signal, {
      uri: asset.uri, name: asset.name,
      mimeType: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(file.type) ? file.type : 'application/octet-stream',
    });
  }
  const endpoint = new URL('specialist/apply', authConfig.url);
  const body = new FormData();
  body.append('details', JSON.stringify(draft));
  body.append('file', file, asset.name);
  const request = new AbortController();
  const stop = () => request.abort();
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const timer = setTimeout(stop, 90_000);
  try {
    const response = await fetch(endpoint.href, {
      method: 'POST', body, credentials: 'omit', redirect: 'error', signal: request.signal,
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + grant.sessionToken,
        ...(Platform.OS !== 'web' ? { 'X-SCM-Filename-Encoding': 'percent' } : {}) },
    });
    if (response.url !== endpoint.href) throw new AuthError('bad-response');
    if (response.status === 401) throw new AuthError('expired');
    if (response.status === 403) throw new AuthError('forbidden');
    if (response.status === 404) throw new AuthError('not-found');
    if (response.status === 409) throw new AuthError('specialist-conflict');
    if (response.status === 429) throw new AuthError('rate-limited');
    if (response.status === 400 || response.status === 413 || response.status === 415) throw new AuthError('invalid-specialist');
    if (!response.ok) throw new AuthError('unavailable');
    const detail = decodeSpecialistDetail(await response.json(), draft.kind, draft.id);
    if (!detail) throw new AuthError('bad-response');
    return detail;
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError(request.signal.aborted ? 'transport' : 'unavailable');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', stop);
  }
}

export function openSpecialistFile(grant: Grant, role: SpecialistRole | undefined, kind: SpecialistKind, id: number,
                                   asset: SpecialistAsset, signal: AbortSignal, onProgress: (percent: number | null) => void, onReady: () => void) {
  if (frontendPreview && role) {
    const file = preview.specialistAttachment(kind, id, asset.id, role);
    if (!file) throw new AuthError('not-found');
    return openPickedFile(file, asset, signal, onProgress, onReady);
  }
  return openGeneratedFile('specialist/files/download', { kind, id, fileId: asset.id }, asset, grant, signal, onProgress, onReady);
}

export function openComplianceTemplate(grant: Grant, signal: AbortSignal, onProgress: (percent: number | null) => void, onReady: () => void) {
  return openGeneratedFile('specialist/compliance/template', {}, {
    name: 'ComplianceSheet.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }, grant, signal, onProgress, onReady);
}
