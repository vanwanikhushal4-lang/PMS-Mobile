import { AuthError } from './auth-error.ts';
import {
  asList, asRecord, createMobileRequester, decodeMobileProfile, firstStr, posInt, str,
  type MobileGrant, type MobileRequester,
} from './mobile-api.ts';
import type { DeskChoice, DeskNotice, DeskOptions, HelpdeskRole, TicketKind } from './helpdesk-contract.ts';
import type { HomeReadout, readMdHome } from './md-home.ts';
import type { ReportPage } from './reports-contract.ts';
import type { TaskContext } from './tasks-contract.ts';
import type { IncidentActivity, IncidentStatus, Workspace } from './workspace-contract.ts';

function stringArray(value: unknown, keys: readonly string[]): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => typeof entry === 'string' ? entry.trim() : firstStr(asRecord(entry) ?? {}, keys))
    .filter((entry): entry is string => entry.length > 0);
}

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

export function createMobileDomainHandlers(baseUrl: URL, send: MobileRequester, timeoutMs = 9000) {
  const mobileRequest = createMobileRequester(baseUrl, send, timeoutMs);
  const defaultResponsibilities = ['Developer', 'Team Leader', 'Manager', 'Tester', 'Internal'];

  async function readPmsOptions(grant: MobileGrant, productSuit?: string, signal?: AbortSignal) {
    const { status, data } = await mobileRequest('masters/pms-options', {
      method: 'GET',
      query: { productSuit },
      signal,
      token: grant.sessionToken,
    });
    if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
    const body = asRecord(data) ?? {};
    const rawContexts = asList(body.contexts ?? body.combinations ?? body.products ?? body.items ?? data, ['contexts', 'combinations', 'products', 'items', 'data']);
    const contexts: TaskContext[] = [];
    const seenContexts = new Set<string>();
    for (const row of rawContexts) {
      const customer = firstStr(row, ['customer', 'customerName', 'client']);
      const suite = firstStr(row, ['suite', 'productSuit', 'productSuite', 'suit']);
      const tool = firstStr(row, ['tool', 'productTool']);
      if (!customer || !suite || !tool) continue;
      const key = `${customer}\0${suite}\0${tool}`;
      if (!seenContexts.has(key)) {
        seenContexts.add(key);
        contexts.push({ customer, suite, tool });
      }
    }
    if (!contexts.length) {
      const customers = stringArray(body.customers, ['name', 'customerName', 'label']);
      const suites = stringArray(body.productSuits ?? body.productSuites ?? body.suites, ['name', 'productSuit', 'label']);
      const effectiveSuites = suites.length ? suites : productSuit ? [productSuit] : ['Default'];
      const tools = stringArray(body.productTools ?? body.tools, ['name', 'productTool', 'label']);
      const effectiveTools = tools.length ? tools : ['Default'];
      for (const customer of customers) {
        for (const suite of effectiveSuites) {
          for (const tool of effectiveTools) {
            const key = `${customer}\0${suite}\0${tool}`;
            if (!seenContexts.has(key)) {
              seenContexts.add(key);
              contexts.push({ customer, suite, tool });
            }
          }
        }
      }
    }
    const rawFunctions = stringArray(body.functions ?? body.functionNames, ['name', 'functionName', 'label']);
    const rawResponsibilities = stringArray(body.responsibilities, ['name', 'label']);
    return {
      contexts,
      functions: [...new Set(rawFunctions.length ? rawFunctions : ['DEVELOPMENT'])],
      responsibilities: [...new Set(rawResponsibilities.length ? rawResponsibilities : defaultResponsibilities)],
    };
  }

  function stringOptions(value: unknown, keys: readonly string[]): DeskChoice[] {
    if (!Array.isArray(value)) return [];
    const out: DeskChoice[] = [];
    const seen = new Set<string>();
    for (const entry of value) {
      const text = typeof entry === 'string' ? entry.trim() : firstStr(asRecord(entry) ?? {}, keys);
      if (text && !seen.has(text)) {
        seen.add(text);
        out.push({ id: text, label: text });
      }
    }
    return out;
  }

  return {
    dashboard: async (grant: MobileGrant, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('dashboard', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return asRecord(data) ?? {};
    },

    mdDashboard: async (grant: MobileGrant, capabilities: readonly string[], signal?: AbortSignal): Promise<Awaited<ReturnType<typeof readMdHome>>> => {
      const { status, data } = await mobileRequest('dashboard', { method: 'GET', signal, token: grant.sessionToken });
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

    notifications: async (grant: MobileGrant, limit = 20, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('notifications', { method: 'GET', query: { limit }, signal, token: grant.sessionToken });
      if (status >= 400) throw new AuthError('unavailable');
      return asList(data, ['notifications', 'items', 'outages', 'data']);
    },

    workspace: async (grant: MobileGrant, signal?: AbortSignal): Promise<Workspace> => {
      const [dashRes, notifRes] = await Promise.all([
        mobileRequest('dashboard', { method: 'GET', signal, token: grant.sessionToken }),
        mobileRequest('notifications', { method: 'GET', query: { limit: 20 }, signal, token: grant.sessionToken }).catch(() => ({ status: 200, data: [] })),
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

    deskInbox: async (grant: MobileGrant, _before?: number, _previewRole?: HelpdeskRole, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('notifications', { method: 'GET', query: { limit: 20 }, signal, token: grant.sessionToken });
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

    projectCreateOptions: async (
      grant: MobileGrant,
      filters: { query?: string; functionQuery?: string; afterContext?: string; afterFunction?: string },
      signal?: AbortSignal,
    ) => {
      const options = await readPmsOptions(grant, undefined, signal);
      const q = (filters.query ?? '').trim().toLowerCase();
      const fq = (filters.functionQuery ?? '').trim().toLowerCase();
      const filteredContexts = q
        ? options.contexts.filter((item) => `${item.customer} ${item.suite} ${item.tool}`.toLowerCase().includes(q))
        : options.contexts;
      const filteredFunctions = fq
        ? options.functions.filter((item) => item.toLowerCase().includes(fq))
        : options.functions;
      const ctxStart = filters.afterContext && /^\d+$/.test(filters.afterContext) ? Number(filters.afterContext) : 0;
      const fnStart = filters.afterFunction && /^\d+$/.test(filters.afterFunction) ? Number(filters.afterFunction) : 0;
      const contexts = filteredContexts.slice(ctxStart, ctxStart + 30);
      const functions = filteredFunctions.slice(fnStart, fnStart + 30);
      const moreContexts = ctxStart + 30 < filteredContexts.length;
      const moreFunctions = fnStart + 30 < filteredFunctions.length;
      return {
        contexts,
        functions,
        responsibilities: options.responsibilities.slice(0, 30),
        moreContexts,
        moreFunctions,
        ...(moreContexts ? { nextContext: String(ctxStart + 30) } : {}),
        ...(moreFunctions ? { nextFunction: String(fnStart + 30) } : {}),
      };
    },

    taskContexts: async (grant: MobileGrant, query?: string, signal?: AbortSignal, after?: string) => {
      const options = await readPmsOptions(grant, undefined, signal);
      const q = (query ?? '').trim().toLowerCase();
      const filtered = q
        ? options.contexts.filter((item) => `${item.customer} ${item.suite} ${item.tool}`.toLowerCase().includes(q))
        : options.contexts;
      const start = after && /^\d+$/.test(after) ? Number(after) : 0;
      const items = filtered.slice(start, start + 30);
      const hasMore = start + 30 < filtered.length;
      return {
        items,
        hasMore,
        functions: options.functions.slice(0, 30),
        responsibilities: options.responsibilities.slice(0, 30),
        ...(hasMore ? { next: String(start + 30) } : {}),
      };
    },

    deskOptions: async (
      grant: MobileGrant,
      params: { requesterId?: string; query?: string; previewRole?: HelpdeskRole; kind?: TicketKind },
      signal?: AbortSignal,
    ): Promise<DeskOptions> => {
      const { status, data } = await mobileRequest('masters/helpdesk-options', {
        method: 'GET',
        signal,
        token: grant.sessionToken,
      });
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const severities = stringOptions(body.severities ?? body.severity, ['name', 'severity', 'label']);
      const fallbackSeverities = severities.length ? severities : [{ id: 'Medium', label: 'Medium' }, { id: 'High', label: 'High' }, { id: 'Low', label: 'Low' }];
      const priorityList = stringOptions(body.priorities ?? body.priority, ['name', 'priority', 'label']);
      const priorities = (priorityList.length ? priorityList : [{ id: 'High', label: 'High' }, { id: 'Medium', label: 'Medium' }, { id: 'Low', label: 'Low' }])
        .map((priority) => ({ ...priority, children: fallbackSeverities }));

      const rawCategories = Array.isArray(body.categories) ? body.categories : [];
      const sub1Default = stringOptions(body.subCategories1 ?? body.subcategories1 ?? body.subCategories, ['name', 'subCategory1', 'label']);
      const sub2Default = stringOptions(body.subCategories2 ?? body.subcategories2, ['name', 'subCategory2', 'label']);
      const categories = rawCategories.map((entry) => {
        if (typeof entry === 'string') {
          return {
            id: entry.trim(),
            label: entry.trim(),
            subcategories: sub1Default.map((sub) => ({ ...sub, children: sub2Default })),
          };
        }
        const row = asRecord(entry) ?? {};
        const name = firstStr(row, ['name', 'category', 'label', 'id']);
        const subList = row.subcategories ?? row.subCategories ?? row.children;
        const nestedSubs = Array.isArray(subList)
          ? (subList as unknown[]).map((sub) => {
            if (typeof sub === 'string') return { id: sub.trim(), label: sub.trim(), children: sub2Default };
            const sRow = asRecord(sub) ?? {};
            const sName = firstStr(sRow, ['name', 'subCategory1', 'label', 'id']);
            const children = stringOptions(sRow.children ?? sRow.subCategories2, ['name', 'subCategory2', 'label']);
            return { id: sName, label: sName, children: children.length ? children : sub2Default };
          }).filter((s: { id: string }) => Boolean(s.id))
          : sub1Default.map((sub) => ({ ...sub, children: sub2Default }));
        return { id: name, label: name, subcategories: nestedSubs };
      }).filter((c) => c.id);

      const subjects = stringOptions(body.subjects, ['name', 'subject', 'label']);
      const rawAssets = asList(body.assets, ['assets', 'items']);
      const assets = rawAssets.map((row, idx) => ({
        id: firstStr(row, ['id', 'code'], String(idx + 1)),
        label: firstStr(row, ['label', 'name'], 'Asset'),
        code: firstStr(row, ['code', 'assetTag', 'id'], `A-${idx + 1}`),
        category: firstStr(row, ['category'], 'Hardware'),
        location: firstStr(row, ['location'], ''),
        status: firstStr(row, ['status'], 'Active'),
      }));
      const q = (params.query ?? '').trim().toLowerCase();
      return {
        subjects,
        categories: categories.length ? categories : [{ id: 'IT Support', label: 'IT Support', subcategories: [{ id: 'Network', label: 'Network', children: [{ id: 'VPN', label: 'VPN' }] }] }],
        priorities,
        requesters: stringOptions(body.requesters, ['name', 'username', 'label']),
        assets: q ? assets.filter((a) => `${a.code} ${a.label} ${a.location}`.toLowerCase().includes(q)) : assets,
      };
    },

    cachedProfile: async (grant: MobileGrant, signal?: AbortSignal) => {
      const { status, data } = await mobileRequest('auth/me', { method: 'GET', signal, token: grant.sessionToken });
      if (status >= 400) return { branch: '', department: '' };
      const profile = decodeMobileProfile(asRecord(data) ?? {});
      return { branch: profile.branch ?? '', department: profile.department };
    },
  };
}
