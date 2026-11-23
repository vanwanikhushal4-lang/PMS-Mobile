import type { DocumentPickerAsset } from 'expo-document-picker';
import { fetch } from 'expo/fetch';
import { Platform } from 'react-native';
import { openGeneratedFile, openMemoryAttachment, openPickedFile } from './attachment-transfer';
import { AuthError, type Grant } from './auth-api';
import { authClient, authConfig, frontendPreview } from './auth-config';
import { preview } from './frontend-preview';
import { selectedFile } from './kickoff-upload';
import { decodeSalesDetail, validSalesFilename, type SalesAsset, type SalesDraft, type SalesKey, type SalesRole } from './sales-contract';

export type SalesUploads = Record<string, DocumentPickerAsset>;

export async function submitSales(grant: Grant, draft: SalesDraft, uploads: SalesUploads, role: SalesRole | undefined, signal: AbortSignal) {
  if (!authConfig || !authClient) throw new AuthError('unavailable');
  const parts = Object.entries(uploads).map(([slot, asset]) => {
    if (!validSalesFilename(slot, asset.name)) throw new AuthError('invalid-sales');
    return { slot, asset, file: selectedFile(asset) };
  });
  if (!parts.length) return authClient.salesSubmit(grant, draft, role, signal);
  if (frontendPreview) return authClient.salesSubmit(grant, draft, role, signal, Object.fromEntries(parts.map(({ slot, asset, file }) => [
    slot, { name: asset.name, uri: asset.uri, mimeType: /^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(file.type) ? file.type : 'application/octet-stream' },
  ])));
  const endpoint = new URL('sales/submit', authConfig.url);
  const body = new FormData();
  body.append('details', JSON.stringify(draft));
  for (const { slot, asset, file } of parts) body.append(slot, file, asset.name);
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
    const codes = { 401: 'expired', 403: 'forbidden', 404: 'not-found', 413: 'invalid-sales',
      415: 'invalid-sales', 429: 'rate-limited' } as const;
    const code = codes[response.status as keyof typeof codes];
    if (code) throw new AuthError(code);
    if (response.status === 409) {
      const problem = await response.json();
      const reason = problem?.reason;
      throw new AuthError(reason === 'sales-duplicate' || reason === 'sales-price-expired' ? reason : 'sales-conflict');
    }
    if (response.status === 400) throw new AuthError('invalid-sales');
    if (!response.ok) throw new AuthError('unavailable');
    const data = decodeSalesDetail(await response.json(), { kind: draft.kind, id: draft.target?.id });
    if (!data) throw new AuthError('bad-response');
    return data;
  } catch (error) {
    throw error instanceof AuthError ? error : new AuthError(request.signal.aborted ? 'transport' : 'unavailable');
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', stop);
  }
}

export async function openSalesFile(grant: Grant, role: SalesRole | undefined, target: SalesKey, asset: SalesAsset,
                                    signal: AbortSignal, onProgress: (percent: number | null) => void, onReady: () => void) {
  if (!frontendPreview || !role) {
    return openGeneratedFile('sales/files/download', { target, fileId: asset.id }, asset, grant, signal, onProgress, onReady);
  }
  const selected = preview.salesAttachment(target, asset.id, role);
  if (!selected) throw new AuthError('not-found');
  if (!('pages' in selected)) return openPickedFile(selected, asset, signal, onProgress, onReady);
  return openMemoryAttachment(renderPreviewPdf(selected.pages), asset, signal, onProgress, onReady);
}

function renderPreviewPdf(pages: string[][]) {
  const pageRefs = pages.map((_, index) => (4 + index * 2) + ' 0 R');
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [' + pageRefs.join(' ') + '] /Count ' + pages.length + ' >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  for (const [index, lines] of pages.entries()) {
    const stream = 'BT /F1 12 Tf 42 740 Td 18 TL\n' + lines.map((line) => {
      const escaped = line.slice(0, 78).replace(/[^ -~]/g, '?').replace(/[()\\]/g, '\\$&');
      return '(' + escaped + ') Tj T*';
    }).join('\n') + '\nET';
    objects.push('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents '
      + (index * 2 + 5) + ' 0 R >>', '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream');
  }
  let pdf = '%PDF-1.4\n';
  const addresses = ['0000000000 65535 f \n'];
  for (const [index, object] of objects.entries()) {
    addresses.push(String(pdf.length).padStart(10, '0') + ' 00000 n \n');
    pdf += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
  }
  return pdf + 'xref\n0 ' + addresses.length + '\n' + addresses.join('') + 'trailer\n<< /Size ' + addresses.length
    + ' /Root 1 0 R >>\nstartxref\n' + pdf.length + '\n%%EOF\n';
}
