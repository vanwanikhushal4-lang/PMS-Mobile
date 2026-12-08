import { ENDPOINTS } from '../../config/endpoints.ts';
import type { Grant } from '../../domain/auth/auth.contract.ts';
import { asList, asRecord, firstStr, posInt } from '../../domain/common/parsers.ts';
import { AuthError } from '../../domain/errors.ts';
import type { Project, ProjectDraft, ProjectPage } from '../../domain/projects/projects-contract.ts';
import type { TaskContext } from '../../domain/tasks/tasks-contract.ts';
import type { HttpClient } from './axios-client.ts';

function stringArray(value: unknown, keys: readonly string[]): string[] {
  if (!Array.isArray(value)) return [];
  return value
    .map((entry) => typeof entry === 'string' ? entry.trim() : firstStr(asRecord(entry) ?? {}, keys))
    .filter((entry): entry is string => entry.length > 0);
}

export function createMastersAndProjectsService(http: HttpClient) {
  const defaultResponsibilities = ['Developer', 'Team Leader', 'Manager', 'Tester', 'Internal'];
  const projectCache = new Map<number, Project>();
  const favoriteIds = new Set<number>();

  function mapProject(row: Record<string, unknown>, id: number): Project {
    const favorite = typeof row.favorite === 'boolean' ? row.favorite : favoriteIds.has(id);
    if (favorite) favoriteIds.add(id);
    const project: Project = {
      id,
      name: firstStr(row, ['name', 'projectName', 'title'], `Project ${id}`),
      customer: firstStr(row, ['customer', 'customerName', 'client']),
      function: firstStr(row, ['function', 'functionName']),
      responsibility: firstStr(row, ['responsibility']),
      suite: firstStr(row, ['suite', 'productSuit', 'productSuite', 'suit']),
      tool: firstStr(row, ['tool', 'productTool']),
      reference: firstStr(row, ['reference', 'projectCode', 'code'], `P-${id}`),
      favorite,
    };
    projectCache.set(id, project);
    return project;
  }

  async function readPmsOptions(grant: Grant, productSuit?: string, signal?: AbortSignal) {
    const { status, data } = await http.request(ENDPOINTS.masters.pmsOptions, {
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
    const pending: { row: Record<string, unknown>; fallbackSrNo: number | null }[] = [];
    const projects: Project[] = [];

    for (const row of rows) {
      const explicitId = posInt(row.id) ?? posInt(row.projectId);
      if (explicitId !== null) {
        if (seenIds.has(explicitId)) continue;
        seenIds.add(explicitId);
        projects.push(mapProject(row, explicitId));
      } else {
        pending.push({ row, fallbackSrNo: posInt(row.srNo) });
      }
    }

    let nextSyntheticId = 1;
    for (const { row, fallbackSrNo } of pending) {
      let id = fallbackSrNo !== null && !seenIds.has(fallbackSrNo) ? fallbackSrNo : null;
      if (id === null) {
        while (seenIds.has(nextSyntheticId)) nextSyntheticId += 1;
        id = nextSyntheticId;
        nextSyntheticId += 1;
      }
      seenIds.add(id);
      projects.push(mapProject(row, id));
    }
    return projects;
  }

  async function ensureProject(grant: Grant, id: number, signal?: AbortSignal): Promise<Project> {
    const cached = projectCache.get(id);
    if (cached) return cached;
    const list = await listAllProjects(grant, undefined, signal);
    const found = list.find((item) => item.id === id);
    if (!found) throw new AuthError('not-found');
    return found;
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
      const cached = projectCache.get(id);
      if (cached) projectCache.set(id, { ...cached, favorite });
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
      };
      const { status, data } = await http.request(ENDPOINTS.projects.root, {
        method: 'POST',
        body: payload,
        signal,
        token: grant.sessionToken,
      });
      if (status === 400) throw new AuthError('invalid-project-draft');
      if (status === 409) throw new AuthError('project-duplicate');
      if (status >= 400) throw new AuthError('unavailable');
      const body = asRecord(data) ?? {};
      const row = asRecord(body.project ?? body.item ?? body) ?? {};
      const createdId = posInt(row.id) ?? posInt(row.projectId) ?? posInt(row.srNo) ?? (Math.floor(Date.now() % 1_000_000) + 1000);
      return mapProject({
        name: firstStr(row, ['name', 'projectName'], draft.name.trim()),
        customer: firstStr(row, ['customer', 'customerName'], draft.context.customer),
        function: firstStr(row, ['function', 'functionName'], draft.function),
        responsibility: firstStr(row, ['responsibility'], draft.responsibility),
        suite: firstStr(row, ['suite', 'productSuit'], draft.context.suite),
        tool: firstStr(row, ['tool', 'productTool'], draft.context.tool),
        reference: firstStr(row, ['reference', 'projectCode']),
      }, createdId);
    },
  };
}
