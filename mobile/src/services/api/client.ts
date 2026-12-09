import type { AxiosInstance } from 'axios';
import { apiConfig, type ApiConfig } from '../../config/env.ts';
import { createAuthService } from './auth.service.ts';
import { createAxiosInstance, createHttpClient } from './axios-client.ts';
import { createDashboardService } from './dashboard.service.ts';
import { createDocumentsService } from './documents.service.ts';
import { createFutureModulesService } from './future.service.ts';
import { createHelpdeskService } from './helpdesk.service.ts';
import { createMastersAndProjectsService } from './projects.service.ts';
import { createTasksService } from './tasks.service.ts';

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

  return {
    http,
    ...auth,
    ...dashboard,
    ...projects,
    ...tasks,
    ...documents,
    ...helpdesk,
    ...future,
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

export const apiHttpClient = apiConfig ? createHttpClient(apiConfig.mobileApiUrl) : null;
export const apiClient: ApiClient | null = apiConfig ? createApiClient(apiConfig) : null;
