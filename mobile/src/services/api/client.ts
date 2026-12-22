import type { AxiosInstance } from 'axios';
import { apiConfig, type ApiConfig } from '../../config/env.ts';
import { createAuthService } from './auth.service.ts';
import { createAxiosInstance, createHttpClient } from './axios-client.ts';
import { createDashboardService } from './dashboard.service.ts';
import { createDocumentsService } from './documents.service.ts';
import { createFutureModulesService } from './future.service.ts';
import { createHelpdeskService } from './helpdesk.service.ts';
import { createMastersAndProjectsService } from './projects.service.ts';
import { createPmsReportsService } from './pms-reports.service.ts';
import { createTasksService } from './tasks.service.ts';
import { createUsersService } from './users.service.ts';
import { readProjectStaffing, readStaffingOptions, readTeamPage, type StaffingRole } from '../../domain/projects/team-contract.ts';
import { asRecord, posInt } from '../../domain/common/parsers.ts';
import { ENDPOINTS } from '../../config/endpoints.ts';
import { AuthError } from '../../domain/errors.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';

export function createApiClient(
  config: ApiConfig,
  instance: AxiosInstance = createAxiosInstance(),
  timeoutMs = 9000,
) {
  const http = createHttpClient(config.mobileApiUrl, instance, timeoutMs);
  const auth = createAuthService(http);
  const dashboard = createDashboardService(http);
  const projects = createMastersAndProjectsService(http);
  const tasks = createTasksService(http, {
    ensureProject: projects.ensureProject,
    readPmsOptions: projects.readPmsOptions,
  });
  const documents = createDocumentsService(http, { ensureProject: projects.ensureProject });
  const helpdesk = createHelpdeskService(http);
  const future = createFutureModulesService(http);
  const pmsReports = createPmsReportsService(http);
  const users = createUsersService(http);

  return {
    http,
    async setPushDevice(grant: Grant, token: string, platform: 'IOS' | 'ANDROID', registered: boolean) {
      const { status } = await http.request(ENDPOINTS.devices, {
        method: registered ? 'POST' : 'DELETE',
        body: { token, platform },
        token: grant.sessionToken,
        timeoutMs: 4000,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
    },
    async team(grant: Grant, scope: { projectId: number } | { isMd: boolean }, after?: string, signal?: AbortSignal) {
      const endpoint = 'projectId' in scope ? ENDPOINTS.projects.team(scope.projectId) : ENDPOINTS.myTeam;
      const { status, data } = await http.request(endpoint, {
        method: 'GET', query: { after }, signal, token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      return readTeamPage(data, scope, after);
    },
    async staffingOptions(grant: Grant, role: StaffingRole, query: {
      q?: string; after?: string; projectManagerId?: number; projectId?: number;
    }, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.projects.staffingOptions, {
        method: 'GET', query: { ...query, role }, token: grant.sessionToken, signal,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      return readStaffingOptions(data, role, query.after);
    },
    async setTeamLead(grant: Grant, id: number, teamLeadId: number, revision: string | number, requestKey: string, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.projects.staffing(id), {
        method: 'PATCH', body: { teamLeadId: typeof revision === 'number' ? String(teamLeadId) : teamLeadId, revision },
        idempotencyKey: requestKey, token: grant.sessionToken, signal,
      });
      if (status === 404) throw new AuthError('not-found');
      if (status === 409) throw new AuthError('project-staffing-conflict');
      if (status === 400) throw new AuthError('candidate-unavailable');
      if (status >= 400) throw new AuthError('unavailable');
      const row = asRecord(data);
      if (posInt(row?.id) !== id) throw new AuthError('bad-response');
      const staffing = readProjectStaffing(row?.staffing);
      if (staffing.teamLead?.id !== teamLeadId) throw new AuthError('bad-response');
      return staffing;
    },
    ...auth,
    ...dashboard,
    ...projects,
    ...tasks,
    ...documents,
    ...helpdesk,
    ...future,
    ...pmsReports,
    ...users,
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

export const apiHttpClient = apiConfig ? createHttpClient(apiConfig.mobileApiUrl) : null;
export const apiClient: ApiClient | null = apiConfig ? createApiClient(apiConfig) : null;
