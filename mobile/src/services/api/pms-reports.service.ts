import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { isAdminRole, pmsReportScope } from '../../domain/auth/capabilities.ts';
import { AuthError } from '../../domain/errors.ts';
import { decodePmsReport, type PmsReportData, type PmsReportViewer } from '../../domain/reports/pms-reports-contract.ts';
import { decodeTaskChart } from '../../domain/reports/task-chart.ts';
import type { HttpClient } from './axios-client.ts';

export function createPmsReportsService(http: HttpClient) {
  async function fetchReport(
    path: string,
    expectedType: 'today' | 'date-range',
    grant: Grant,
    viewer: PmsReportViewer,
    query: Record<string, string | undefined>,
    signal?: AbortSignal,
  ): Promise<PmsReportData> {
    const scope = pmsReportScope(viewer);
    if (!scope) throw new AuthError('forbidden');
    const { status, data } = await http.request(path, {
      method: 'GET',
      query,
      signal,
      token: grant.sessionToken,
    });
    if (status === 403) throw new AuthError('forbidden');
    if (status === 404) throw new AuthError('not-found');
    if (status === 400) throw new AuthError('bad-response');
    if (status >= 400) throw new AuthError('unavailable');
    const decoded = decodePmsReport(data, expectedType);
    if (!decoded) throw new AuthError('bad-response');
    // The server enforces role access (returning 403 for blocked/inactive accounts).
    // When scope metadata is included, still verify it matches this managed viewer.
    if (scope === 'managed' && decoded.scope && (decoded.scope.kind !== 'managed'
      || decoded.scope.viewerUsername.toLowerCase() !== viewer.username.toLowerCase()
      || decoded.scope.companyCode.toLowerCase() !== viewer.companyCode.toLowerCase())) {
      throw new AuthError('forbidden');
    }
    return decoded;
  }

  return {
    async pmsTaskChart(grant: Grant, viewer: Pick<PmsReportViewer, 'role' | 'username' | 'companyCode'>, signal?: AbortSignal) {
      if (!isAdminRole(viewer.role)) throw new AuthError('forbidden');
      const { status, data } = await http.request(ENDPOINTS.pmsReports.taskChart, {
        method: 'GET', signal, token: grant.sessionToken,
      });
      if (status === 403) throw new AuthError('forbidden');
      if (status === 404) throw new AuthError('not-found');
      if (status >= 400) throw new AuthError('unavailable');
      return decodeTaskChart(data, viewer);
    },
    pmsTodayReport(grant: Grant, viewer: PmsReportViewer, dateBy = 'assignDate', signal?: AbortSignal) {
      return fetchReport(ENDPOINTS.pmsReports.today, 'today', grant, viewer, { dateBy }, signal);
    },
    pmsDateRangeReport(grant: Grant, viewer: PmsReportViewer, { from, to, dateBy = 'assignDate' }: { from: string; to: string; dateBy?: string }, signal?: AbortSignal) {
      return fetchReport(ENDPOINTS.pmsReports.dateRange, 'date-range', grant, viewer, { from, to, dateBy }, signal);
    },
  };
}
