import { openGeneratedFile, openMemoryAttachment } from './attachment-transfer';
import { AuthError, type Grant } from './auth-api';
import { frontendPreview } from './auth-config';
import { preview } from './frontend-preview';
import { previewWorkbook } from './order-preview-export';
import type { ReportJob, ReportRole } from './reports-contract';

export function openReportExport(grant: Grant, job: ReportJob, role: ReportRole | undefined, signal: AbortSignal,
                                 progress: (value: number | null) => void, ready: () => void) {
  if (job.state !== 'ready') throw new AuthError('unavailable');
  const asset = { name: job.name, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
  if (frontendPreview && role) {
    const rows = preview.reportExport(job.id, role);
    if (!rows) throw new AuthError('report-stale');
    return openMemoryAttachment(previewWorkbook(rows, 'Report'), asset, signal, progress, ready);
  }
  return openGeneratedFile('reports/exports/download', { id: job.id, snapshot: job.snapshot }, asset, grant, signal, progress, ready);
}
