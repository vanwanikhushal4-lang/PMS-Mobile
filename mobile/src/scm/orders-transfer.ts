import type { DocumentPickerAsset } from 'expo-document-picker';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { openGeneratedFile, openMemoryAttachment, openPickedFile } from './attachment-transfer';
import { AuthError, type Grant } from './auth-api';
import { authClient, authConfig, frontendPreview } from './auth-config';
import { preview } from './frontend-preview';
import { selectedFile } from './kickoff-upload';
import { orderPreviewExport } from './order-preview-export';
import { decodeOrderDetail, orderExportFile, type OrderAsset, type OrderExportSpec, type OrderFileSlot,
  type OrderRole, type OrderWrite } from './orders-contract';

export type OrderPickedFiles = Partial<Record<OrderFileSlot, DocumentPickerAsset>>;

export async function writeOrder(grant: Grant, draft: OrderWrite, uploads: OrderPickedFiles, role: OrderRole | undefined, signal: AbortSignal) {
  if (!authConfig || !authClient) throw new AuthError('unavailable');
  const files = Object.entries(uploads).map(([slot, asset]) => {
    try { return { slot, asset, file: selectedFile(asset) }; }
    catch { throw new AuthError('invalid-order'); }
  });
  if (!files.length) return authClient.orderWrite(grant, draft, role, signal);
  if (frontendPreview) return authClient.orderWrite(grant, draft, role, signal, Object.fromEntries(files.map(({ slot, asset, file }) => [
    slot, { name: asset.name, uri: asset.uri, mimeType: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(file.type) ? file.type : 'application/octet-stream' },
  ])));
  const endpoint = new URL('orders/write', authConfig.url);
  const body = new FormData();
  body.append('details', JSON.stringify(draft));
  for (const { slot, asset, file } of files) body.append(slot, file, asset.name);
  const request = new AbortController();
  const stop = () => request.abort();
  signal.addEventListener('abort', stop, { once: true });
  if (signal.aborted) stop();
  const timeout = setTimeout(stop, 90_000);
  try {
    const response = await fetch(endpoint.href, { method: 'POST', body, credentials: 'omit', redirect: 'error', signal: request.signal,
      headers: { Authorization: 'Bearer ' + grant.sessionToken, Accept: 'application/json',
        ...(Platform.OS !== 'web' ? { 'X-SCM-Filename-Encoding': 'percent' } : {}) } });
    if (response.url !== endpoint.href) throw new AuthError('bad-response');
    const codes = { 400: 'invalid-order', 401: 'expired', 403: 'forbidden', 404: 'not-found', 413: 'invalid-order',
      415: 'invalid-order', 429: 'rate-limited' } as const;
    const code = codes[response.status as keyof typeof codes];
    if (code) throw new AuthError(code);
    if (response.status === 409) {
      const problem = await response.json();
      throw new AuthError(problem?.reason === 'order-duplicate' ? 'order-duplicate' : 'order-conflict');
    }
    if (!response.ok) throw new AuthError('unavailable');
    const detail = decodeOrderDetail(await response.json(), draft.id);
    if (!detail) throw new AuthError('bad-response');
    return detail;
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError(request.signal.aborted ? 'transport' : 'unavailable');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}

export function openOrderDocument(grant: Grant, id: number, asset: OrderAsset, role: OrderRole | undefined, signal: AbortSignal,
                                  progress: (percent: number | null) => void, ready: () => void) {
  if (frontendPreview && role) {
    const file = preview.orderAttachment(id, asset.id, role);
    if (!file) throw new AuthError('not-found');
    return openPickedFile(file, asset, signal, progress, ready);
  }
  return openGeneratedFile('orders/files/download', { id, fileId: asset.id }, asset, grant, signal, progress, ready);
}

export function exportOrders(grant: Grant, spec: OrderExportSpec, role: OrderRole | undefined, signal: AbortSignal,
                             progress: (percent: number | null) => void, ready: () => void) {
  const file = orderExportFile(spec.format);
  if (frontendPreview && role) {
    const rows = preview.orderExportRows(spec, role);
    if (!rows) throw new AuthError('forbidden');
    return openMemoryAttachment(orderPreviewExport(rows, spec.format), file, signal, progress, ready);
  }
  return openGeneratedFile('orders/export', spec, file, grant, signal, progress, ready);
}
