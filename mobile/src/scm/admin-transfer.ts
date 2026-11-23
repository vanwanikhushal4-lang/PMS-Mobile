import type { DocumentPickerAsset } from 'expo-document-picker';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { AuthError, type Grant } from './auth-api';
import { authClient, authConfig, frontendPreview } from './auth-config';
import { openGeneratedFile, openMemoryAttachment } from './attachment-transfer';
import { decodeAdminImport, type AdminImportDownload, type AdminRole } from './admin-contract';
import { preview } from './frontend-preview';
import { selectedFile } from './kickoff-upload';

export async function validateImportFile(grant: Grant, resource: string, asset: DocumentPickerAsset, key: string,
                                         role: AdminRole | undefined, signal: AbortSignal) {
  if (!authConfig || !authClient) throw new AuthError('unavailable');
  let file: ReturnType<typeof selectedFile>;
  try { file = selectedFile(asset); } catch { throw new AuthError('invalid-admin'); }
  if (!/\.(csv|xlsx)$/i.test(asset.name)) throw new AuthError('invalid-admin');
  if (frontendPreview) {
    if (!/\.csv$/i.test(asset.name) || file.size > 524288) throw new AuthError('invalid-admin');
    return authClient.adminValidateImport(grant, resource, asset.name, key, role, signal, await file.text());
  }
  const endpoint = new URL('admin/imports/validate', authConfig.url);
  const body = new FormData();
  body.append('details', JSON.stringify({ resource, name: asset.name, requestKey: key }));
  body.append('file', file, asset.name);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.addEventListener('abort', cancel, { once: true });
  if (signal.aborted) cancel();
  const timeout = setTimeout(cancel, 90_000);
  try {
    const response = await fetch(endpoint.href, {
      method: 'POST', body, credentials: 'omit', redirect: 'error', signal: controller.signal,
      headers: { Authorization: 'Bearer ' + grant.sessionToken, Accept: 'application/json',
        ...(Platform.OS !== 'web' ? { 'X-SCM-Filename-Encoding': 'percent' } : {}) },
    });
    if (response.url !== endpoint.href) throw new AuthError('bad-response');
    const reasons = { 400: 'invalid-admin', 401: 'expired', 403: 'forbidden', 404: 'not-found', 409: 'admin-conflict',
      413: 'invalid-admin', 415: 'invalid-admin', 429: 'rate-limited' } as const;
    const reason = reasons[response.status as keyof typeof reasons];
    if (reason) throw new AuthError(reason);
    if (!response.ok) throw new AuthError('unavailable');
    const data = decodeAdminImport(await response.json(), { resource });
    if (!data || data.name !== asset.name || data.committed) throw new AuthError('bad-response');
    return data;
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError(controller.signal.aborted ? 'transport' : 'unavailable');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}
export function downloadAdminImport(grant: Grant, target: AdminImportDownload, role: AdminRole | undefined, signal: AbortSignal,
                                    progress: (value: number | null) => void, ready: () => void) {
  const base = target.resource + '-' + target.kind;
  if (frontendPreview && role) {
    const text = preview.adminDownload(target.kind, target.resource, target.id, role);
    if (text === undefined) throw new AuthError('not-found');
    return openMemoryAttachment(text, { name: base + '.csv', mimeType: 'text/csv' }, signal, progress, ready);
  }
  return openGeneratedFile('admin/imports/download', target, {
    name: base + '.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  }, grant, signal, progress, ready);
}
