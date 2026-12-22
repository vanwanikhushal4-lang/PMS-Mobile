import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { asList, asRecord, firstStr, posInt } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { Project, ProjectDraft, ProjectPage, ProjectProgress } from '../../domain/projects/projects-contract.ts';
import { readProjectStaffing } from '../../domain/projects/team-contract.ts';
import type { TaskContext } from '../../domain/tasks/tasks-contract.ts';
import type { HttpClient } from './axios-client.ts';
import { readOptionPayload } from './option-reader.ts';

function stringArray(value: unknown, keys: readonly string[]): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value
    .map((entry) => typeof entry === 'string' ? entry.trim() : firstStr(asRecord(entry) ?? {}, keys))
    .filter((entry) => entry.length > 0 && entry.toLowerCase() !== 'na'))];
}

type PmsCatalog = { contexts: TaskContext[]; functions: string[]; responsibilities: string[]; source: 'masters' | 'projects' };
type PmsChoices = Pick<PmsCatalog, 'functions' | 'responsibilities'> & {
  suites: string[];
  tools: string[];
  customers: string[];
};
type PmsLists = PmsChoices & Pick<PmsCatalog, 'source'> & { contexts: TaskContext[] | null };

function catalogContexts(rows: Record<string, unknown>[]) {
  const contexts = new Map<string, TaskContext>();
  for (const row of rows) {
    const customer = firstStr(row, ['customer', 'customerName', 'client']);
    const suite = firstStr(row, ['suite', 'productSuit', 'productSuite', 'suit']);
    const tool = firstStr(row, ['tool', 'productTool', 'securitySolution']);
    if ([customer, suite, tool].every((value) => value && value.toLowerCase() !== 'na')) {
      contexts.set(JSON.stringify([customer, suite, tool]), { customer, suite, tool });
    }
  }
  return [...contexts.values()];
}

function readProgress(value: unknown): ProjectProgress | undefined {
  const row = asRecord(value);
  if (!row) return;
  const { total, open, completed, overdue, blocked } = row;
  const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  if (count(total) && count(open) && count(completed) && count(overdue) && count(blocked)
    && completed + open === total && overdue <= open && blocked <= open) {
    return { total, open, completed, overdue, blocked };
  }
}

export function createMastersAndProjectsService(http: HttpClient) {
  const favoriteIds = new Set<number>();
  let recentCatalog: { session: string; suite?: string; until: number; data: PmsCatalog } | undefined;
  let recentLists: { session: string; entries: Map<string, { until: number; data: PmsLists }> } | undefined;

  function mapProject(row: Record<string, unknown>, id: number): Project {
    const favorite = typeof row.favorite === 'boolean' ? row.favorite : favoriteIds.has(id);
    if (favorite) favoriteIds.add(id);
    return {
      id,
      name: firstStr(row, ['name', 'projectName', 'title'], 'Unnamed project'),
      customer: firstStr(row, ['customer', 'customerName', 'client']),
      function: firstStr(row, ['function', 'functionName']),
      responsibility: firstStr(row, ['responsibility']),
      suite: firstStr(row, ['suite', 'productSuit', 'productSuite', 'suit']),
      tool: firstStr(row, ['tool', 'productTool']),
      reference: firstStr(row, ['reference', 'projectCode', 'code']),
      favorite,
      progress: readProgress(row.progress),
      ...(row.staffing == null ? {} : { staffing: readProjectStaffing(row.staffing) }),
    };
  }

  async function fetchPmsLists(grant: Grant, productSuit?: string, signal?: AbortSignal): Promise<PmsLists> {
    let data;
    try {
      data = await readOptionPayload(http, ENDPOINTS.masters.pmsOptions, {
        query: { productSuit }, signal, token: grant.sessionToken,
      });
    } catch (error) {
      if (!(error instanceof AuthError) || error.code !== 'not-found') throw error;
      const projects = await readOptionPayload(http, ENDPOINTS.projects.root, { signal, token: grant.sessionToken });
      const rows = asList(projects, ['projects', 'items', 'data']).filter((row) =>
        !productSuit || firstStr(row, ['suite', 'productSuit', 'productSuite', 'suit']) === productSuit);
      const contexts = catalogContexts(rows);
      return {
        contexts,
        suites: stringArray(contexts, ['suite']),
        tools: stringArray(contexts, ['tool']),
        customers: stringArray(contexts, ['customer']),
        functions: stringArray(rows, ['function', 'functionName']),
        responsibilities: stringArray(rows, ['responsibility']),
        source: 'projects',
      };
    }
    const body = asRecord(data) ?? {};
    const explicit = body.contexts ?? body.combinations ?? body.products ?? body.items ?? (Array.isArray(data) ? data : undefined);
    const toolChoices = body.productTools ?? body.tools;
    if (explicit === undefined && !Array.isArray(body.customers) && !(productSuit && Array.isArray(toolChoices))) {
      throw new AuthError('bad-response');
    }
    const contexts = explicit === undefined ? null
      : catalogContexts(asList(explicit)).filter((item) => !productSuit || item.suite === productSuit);
    return {
      contexts,
      suites: stringArray(body.productSuits ?? body.productSuites ?? body.suites ?? contexts, ['name', 'productSuit', 'suite', 'label']),
      tools: productSuit && contexts !== null ? stringArray(contexts, ['tool'])
        : stringArray(toolChoices ?? contexts, ['name', 'productTool', 'tool', 'label']),
      customers: stringArray(body.customers ?? contexts, ['name', 'customerName', 'customer', 'label']),
      functions: stringArray(body.functions ?? body.functionNames, ['name', 'functionName', 'label']),
      responsibilities: stringArray(body.responsibilities, ['name', 'label']),
      source: 'masters',
    };
  }

  async function readPmsLists(grant: Grant, productSuit?: string, signal?: AbortSignal) {
    if (recentLists?.session !== grant.sessionToken) recentLists = { session: grant.sessionToken, entries: new Map() };
    const { entries } = recentLists;
    const key = productSuit ?? '';
    const cached = entries.get(key);
    if (!signal?.aborted && cached && cached.until > Date.now()) return cached.data;
    const data = await fetchPmsLists(grant, productSuit, signal);
    if (!signal?.aborted) {
      entries.set(key, { until: Math.min(grant.expiresAt, Date.now() + 30_000), data });
    }
    return data;
  }

  async function fetchPmsCatalog(grant: Grant, productSuit?: string, signal?: AbortSignal): Promise<PmsCatalog> {
    const lists = await readPmsLists(grant, productSuit, signal);
    const { customers, functions, responsibilities, source } = lists;
    const contexts = lists.contexts ?? [];
    if (lists.contexts === null) {
      const suites = productSuit ? [productSuit] : lists.suites;
      for (let offset = 0; customers.length && offset < suites.length; offset += 4) {
        const group = await Promise.all(suites.slice(offset, offset + 4).map(async (suite) => {
          const scoped = productSuit ? lists : await readPmsLists(grant, suite, signal);
          if (scoped.source === 'projects') throw new AuthError('not-found');
          return customers.flatMap((customer) => scoped.tools.map((tool) => ({ customer, suite, tool })));
        }));
        for (const combinations of group) contexts.push(...combinations);
      }
    }
    return { contexts, functions, responsibilities, source };
  }

  async function readPmsOptions(grant: Grant, productSuit?: string, signal?: AbortSignal) {
    const cached = recentCatalog;
    if (!signal?.aborted && cached?.session === grant.sessionToken && cached.suite === productSuit && cached.until > Date.now()) return cached.data;
    const data = await fetchPmsCatalog(grant, productSuit, signal);
    if (!signal?.aborted) {
      recentCatalog = { session: grant.sessionToken, suite: productSuit, until: Math.min(grant.expiresAt, Date.now() + 30_000), data };
    }
    return data;
  }

  async function listAllProjects(grant: Grant, query?: string, signal?: AbortSignal): Promise<Project[]> {
    const { status, data } = await http.request(ENDPOINTS.projects.root, {
      method: 'GET',
      query: { q: query || undefined },
      signal,
      token: grant.sessionToken,
    });
    if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
    const rows = asList(data, ['projects', 'items', 'data']);
    const seenIds = new Set<number>();
    const projects: Project[] = [];

    for (const row of rows) {
      const explicitId = posInt(row.id) ?? posInt(row.projectId);
      if (explicitId === null || seenIds.has(explicitId)) continue;
      seenIds.add(explicitId);
      projects.push(mapProject(row, explicitId));
    }
    return projects;
  }

  async function ensureProject(grant: Grant, id: number, signal?: AbortSignal): Promise<Project> {
    const { status, data } = await http.request(ENDPOINTS.projects.detail(id), {
      method: 'GET', signal, token: grant.sessionToken,
    });
    if (status >= 400) throw new AuthError(status === 404 ? 'not-found' : 'unavailable');
    const body = asRecord(data);
    const row = asRecord(body?.project ?? body?.item ?? body?.data) ?? body;
    if (!row || (posInt(row.id) ?? posInt(row.projectId)) !== id) throw new AuthError('bad-response');
    return mapProject(row, id);
  }

  return {
    ensureProject,
    readPmsOptions,

    async projects(grant: Grant, filter: { query?: string; before?: number; saved?: boolean }, signal?: AbortSignal): Promise<ProjectPage> {
      let items = await listAllProjects(grant, filter.query, signal);
      if (filter.saved) items = items.filter((item) => item.favorite);
      items.sort((a, b) => b.id - a.id);
      if (filter.before !== undefined) items = items.filter((item) => item.id < filter.before!);
      const page = items.slice(0, 30);
      return { items: page, next: items.length > 30 ? page.at(-1)!.id : null };
    },

    async project(grant: Grant, id: number, signal?: AbortSignal): Promise<Project> {
      return ensureProject(grant, id, signal);
    },

    async setProjectFavorite(_grant: Grant, id: number, favorite: boolean, _signal?: AbortSignal): Promise<void> {
      if (favorite) favoriteIds.add(id);
      else favoriteIds.delete(id);
    },

    async taskClassificationChoices(grant: Grant, signal?: AbortSignal) {
      const lists = await readPmsLists(grant, undefined, signal);
      return {
        functions: lists.functions,
        responsibilities: lists.responsibilities,
        source: lists.source,
      };
    },

    async projectCreateChoices(
      grant: Grant,
      filters: { field: keyof PmsChoices; suite?: string; query?: string; after?: string },
      signal?: AbortSignal,
    ) {
      if (filters.field === 'tools' && !filters.suite) throw new AuthError('invalid-project-draft');
      const lists = await readPmsLists(grant, filters.field === 'tools' ? filters.suite : undefined, signal);
      const choices = lists[filters.field];
      const query = filters.query?.trim().toLowerCase();
      const matching = query ? choices.filter((item) => item.toLowerCase().includes(query)) : choices;
      const start = filters.after && /^\d+$/.test(filters.after) ? Number(filters.after) : 0;
      const end = start + 30;
      return {
        items: matching.slice(start, end),
        source: lists.source,
        more: end < matching.length,
        next: end < matching.length ? String(end) : null,
      };
    },

    async projectCreateOptions(
      grant: Grant,
      filters: { query?: string; functionQuery?: string; afterContext?: string; afterFunction?: string },
      signal?: AbortSignal,
    ) {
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
        source: options.source,
        moreContexts,
        moreFunctions,
        ...(moreContexts ? { nextContext: String(ctxStart + 30) } : {}),
        ...(moreFunctions ? { nextFunction: String(fnStart + 30) } : {}),
      };
    },

    async createProject(grant: Grant, draft: ProjectDraft, signal?: AbortSignal): Promise<Project> {
      const payload = {
        projectName: draft.name.trim(),
        customerName: draft.context.customer,
        functionName: draft.function,
        responsibility: draft.responsibility,
        productSuit: draft.context.suite,
        productTool: draft.context.tool,
        ...(draft.projectManagerId !== undefined ? { projectManagerId: String(draft.projectManagerId) } : {}),
        ...(draft.teamLeadId !== undefined ? { teamLeadId: String(draft.teamLeadId) } : {}),
      };
      const { status, data } = await http.request(ENDPOINTS.projects.root, {
        method: 'POST',
        body: payload,
        idempotencyKey: draft.requestKey,
        signal,
        token: grant.sessionToken,
      });
      if (status === 400) {
        recentCatalog = undefined;
        recentLists = undefined;
        throw new AuthError('invalid-project-draft');
      }
      if (status === 409) throw new AuthError('project-duplicate');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const row = asRecord(body.project ?? body.item ?? body) ?? {};
      const createdId = posInt(row.id) ?? posInt(row.projectId) ?? posInt(row.srNo);
      if (createdId === null) throw new AuthError('bad-response');
      return mapProject({
        name: firstStr(row, ['name', 'projectName'], draft.name.trim()),
        customer: firstStr(row, ['customer', 'customerName'], draft.context.customer),
        function: firstStr(row, ['function', 'functionName'], draft.function),
        responsibility: firstStr(row, ['responsibility'], draft.responsibility),
        suite: firstStr(row, ['suite', 'productSuit'], draft.context.suite),
        tool: firstStr(row, ['tool', 'productTool'], draft.context.tool),
        reference: firstStr(row, ['reference', 'projectCode']),
        staffing: row.staffing,
      }, createdId);
    },
  };
}
