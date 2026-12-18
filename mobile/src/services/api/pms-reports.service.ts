import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { AuthError } from '../../domain/errors.ts';
import { decodePmsReport, type PmsReportData } from '../../domain/reports/pms-reports-contract.ts';
import type { HttpClient } from './axios-client.ts';

export function createPmsReportsService(http: HttpClient) {
  async function fetchReport(
    path: string,
    expectedType: 'today' | 'date-range',
    grant: Grant,
    query: Record<string, string | undefined>,
    signal?: AbortSignal,
  ): Promise<PmsReportData> {
    const { status, data } = await http.request(path, {
      method: 'GET',
      query,
      signal,
      token: grant.sessionToken,
    });
    if (status === 404) throw new AuthError('not-found');
    if (status === 400) throw new AuthError('bad-response');
    if (status >= 400) throw new AuthError('unavailable');
    const decoded = decodePmsReport(data, expectedType);
    if (!decoded) throw new AuthError('bad-response');
    return decoded;
  }

  return {
    pmsTodayReport(grant: Grant, dateBy = 'assignDate', signal?: AbortSignal) {
      return fetchReport(ENDPOINTS.pmsReports.today, 'today', grant, { dateBy }, signal);
    },
    pmsDateRangeReport(grant: Grant, { from, to, dateBy = 'assignDate' }: { from: string; to: string; dateBy?: string }, signal?: AbortSignal) {
      return fetchReport(ENDPOINTS.pmsReports.dateRange, 'date-range', grant, { from, to, dateBy }, signal);
    },
  };
}
