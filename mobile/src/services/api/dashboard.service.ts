import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { decodeMobileProfile } from '../../domain/auth/capabilities.ts';
import { asList, asRecord, firstStr, posInt, str } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { ReportPage } from '../../domain/future/reports-contract.ts';
import type { DeskNotice, HelpdeskRole } from '../../domain/helpdesk/helpdesk-contract.ts';
import type { IncidentActivity, IncidentStatus, Workspace } from '../../domain/helpdesk/workspace-contract.ts';
import type { HomeReadout, readMdHome } from '../../domain/projects/md-home.ts';
import type { HttpClient } from './axios-client.ts';
import { overdueStage, taskAlertDate } from '../../domain/tasks/task-alerts.ts';

function isoLocalDate(value: string): string | null {
  if (!value) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(value)) return value;
  const parsed = new Date(value);
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString().slice(0, 19) : null;
}

function countFrom(source: Record<string, unknown>, keys: readonly string[]): number | null {
  for (const key of keys) {
    const val = source[key];
    if (typeof val === 'number' && Number.isSafeInteger(val) && val >= 0) return val;
    if (typeof val === 'string' && /^\d+$/.test(val.trim())) return Number(val.trim());
  }
  return null;
}

export function createDashboardService(http: HttpClient) {
  return {
    async directReports(grant: Grant, after?: string, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.directReports, {
        method: 'GET', query: { after, cursor: after }, signal, token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      const body = asRecord(data);
      const count = body && countFrom(body, ['directReportCount']);
      const rows = body?.employees ?? body?.items;
      if (!Number.isSafeInteger(count) || !Array.isArray(rows)) throw new AuthError('bad-response');
      const seen = new Set<string>();
      const items = asList(rows).flatMap((person) => {
        const id = firstStr(person, ['id', 'employeeId']);
        const name = firstStr(person, ['name']);
        if (!id || !name || seen.has(id)) return [];
        seen.add(id);
        return [{ id, name, designation: firstStr(person, ['designation']), department: firstStr(person, ['department']) }];
      });
      if (items.length !== rows.length || Number(count) < items.length) throw new AuthError('bad-response');
      const next = str(body?.nextCursor);
      return { count: Number(count), items, next: next && next !== after ? next : null };
    },

    async taskAlerts(grant: Grant, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.notifications, {
        method: 'GET', query: { limit: 50 }, signal, token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
      const seen = new Set<string>();
      return asList(data, ['notifications', 'items', 'data']).flatMap((row) => {
        const type = firstStr(row, ['type']).toUpperCase();
        if (type !== 'TASK_OVERDUE' && type !== 'TASK_OVERDUE_ESCALATION') return [];
        const id = firstStr(row, ['eventId', 'id']);
        const taskId = posInt(row.taskId) ?? posInt(asRecord(row.target)?.taskId) ?? posInt(asRecord(row.target)?.id);
        if (!id || taskId === null || seen.has(id)) return [];
        seen.add(id);
        return [{
          id, taskId, at: taskAlertDate(row),
          title: firstStr(row, ['title'], 'Task overdue'),
          message: firstStr(row, ['message']),
          stage: overdueStage(row.stage),
        }];
      });
    },

    async dashboard(grant: Grant, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.dashboard, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return asRecord(data) ?? {};
    },

    async mdDashboard(grant: Grant, capabilities: readonly string[], signal?: AbortSignal): Promise<Awaited<ReturnType<typeof readMdHome>>> {
      const { status, data } = await http.request(ENDPOINTS.dashboard, {
        method: 'GET',
        signal,
        token: grant.sessionToken,
        debugFeature: 'Dashboard',
      });
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const counts = asRecord(body.counts) ?? asRecord(body.summary) ?? body;
      const toCount = (keys: readonly string[]): HomeReadout<{ count: number; more: boolean }> => {
        const value = countFrom(counts, keys);
        return value === null ? { kind: 'unavailable' } : { kind: 'ready', data: { count: value, more: false } };
      };
      const projects = capabilities.includes('projects.read')
        ? toCount(['projectsCount', 'projects', 'totalProjects', 'activeProjects']) : { kind: 'no-access' as const };
      const requirements = capabilities.includes('projects.requirement-review')
        ? toCount(['pendingRequirements', 'requirementsPending', 'rdPending', 'requirements']) : { kind: 'no-access' as const };
      const understanding = capabilities.includes('projects.understanding-review')
        ? toCount(['pendingUnderstandings', 'understandingsPending', 'udPending', 'understandings']) : { kind: 'no-access' as const };
      const ticketCount = countFrom(counts, ['openTickets', 'tickets', 'incidents', 'totalTickets']);
      const support: HomeReadout<ReportPage> = ticketCount === null
        ? { kind: 'no-access' }
        : {
          kind: 'ready',
          data: {
            rows: [],
            next: null,
            total: ticketCount,
            groups: [{ value: 'open', label: 'Tickets', count: ticketCount }],
            facets: {},
            metrics: [],
            snapshot: 'dashboard',
            asOf: new Date().toISOString().slice(0, 19) + 'Z',
          },
        };
      return {
        projects,
        requirements,
        understanding,
        sales: { kind: 'no-access' as const },
        finance: { kind: 'no-access' as const },
        people: { kind: 'no-access' as const },
        support,
      };
    },

    async notifications(grant: Grant, limit = 20, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.notifications, {
        method: 'GET',
        query: { limit },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError('unavailable');
      return asList(data, ['notifications', 'items', 'outages', 'data']);
    },

    async workspace(grant: Grant, signal?: AbortSignal): Promise<Workspace> {
      const [dashRes, notifRes] = await Promise.all([
        http.request(ENDPOINTS.dashboard, { method: 'GET', signal, token: grant.sessionToken }),
        http.request(ENDPOINTS.notifications, { method: 'GET', query: { limit: 20 }, signal, token: grant.sessionToken })
          .catch(() => ({ status: 200, headers: {}, data: [] })),
      ]);
      if (dashRes.status >= 400) throw new AuthError('unavailable');
      const dash = asRecord(dashRes.data) ?? {};
      const statusList = asList(dash.ticketStatuses ?? dash.statuses, ['statuses', 'ticketStatuses', 'items']);
      const statuses: IncidentStatus[] = [];
      let total = 0;
      for (const row of statusList) {
        const count = countFrom(row, ['count', 'total']);
        if (count && count > 0) {
          const label = firstStr(row, ['status', 'name', 'label'], 'Open');
          statuses.push({ status: label, count });
          total += count;
        }
      }
      if (!statuses.length) {
        const openCount = countFrom(dash, ['openTickets', 'tickets', 'incidents', 'assignedToMe', 'myTasks']);
        if (openCount && openCount > 0) {
          statuses.push({ status: 'Open', count: openCount });
          total = openCount;
        }
      }
      const rows = asList(notifRes.data, ['notifications', 'items', 'outages', 'data']).slice(0, 20);
      const activity: IncidentActivity[] = [];
      const seen = new Set<string>();
      for (let index = 0; index < rows.length; index++) {
        const row = rows[index];
        const incidentId = firstStr(row, ['reference', 'ticketId', 'incidentId', 'id'], `N-${index + 1}`);
        if (seen.has(incidentId)) continue;
        seen.add(incidentId);
        activity.push({
          incidentId,
          status: firstStr(row, ['status', 'type', 'category']) || null,
          message: firstStr(row, ['message', 'title', 'description', 'summary']) || null,
          date: isoLocalDate(firstStr(row, ['date', 'createdAt', 'at', 'timestamp'])),
        });
      }
      return { statuses, activity, total };
    },

    async deskInbox(grant: Grant, _before?: number, _previewRole?: HelpdeskRole, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.notifications, {
        method: 'GET',
        query: { limit: 20 },
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError('unavailable');
      const rows = asList(data, ['notifications', 'items', 'outages', 'data']);
      const items: DeskNotice[] = rows.slice(0, 30).map((row, index) => {
        const id = posInt(row.id ?? row.ticketId) ?? (rows.length - index);
        const ticketId = posInt(row.ticketId ?? row.id) ?? id;
        const reference = firstStr(row, ['reference', 'ticketNo', 'code'], `T-${ticketId}`);
        return {
          id,
          at: firstStr(row, ['at', 'createdAt', 'date', 'timestamp'], new Date().toISOString()),
          title: firstStr(row, ['title', 'subject', 'type'], 'Notification'),
          message: firstStr(row, ['message', 'description', 'summary', 'body']),
          read: row.read === true,
          target: {
            id: ticketId,
            kind: str(row.kind).toLowerCase() === 'problem' ? 'problem' : 'incident',
            reference,
            subject: firstStr(row, ['subject', 'title'], reference),
            status: firstStr(row, ['status'], 'Open'),
          },
        };
      });
      return { items, next: null, unread: items.filter((item) => !item.read).length };
    },

    async cachedProfile(grant: Grant, signal?: AbortSignal) {
      const { status, data } = await http.request(ENDPOINTS.auth.me, { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) return { branch: '', department: '' };
      const profile = decodeMobileProfile(asRecord(data) ?? {});
      return { branch: profile.branch ?? '', department: profile.department };
    },
  };
}
