import { AuthError, type createAuthClient, type Grant } from './auth-api.ts';
import { orderRead } from './orders-contract.ts';
import { reportAccess, type ReportDefinition, type ReportSection } from './reports-contract.ts';
import { salesCapability } from './sales-contract.ts';

export function isManagingDirector(role: string) {
  return role.trim().toLowerCase() === 'md';
}

export type HomeReadout<T> = { kind: 'ready'; data: T } | { kind: 'no-access' | 'unavailable' };
type PageCount = { count: number; more: boolean };
type HomeClient = Pick<ReturnType<typeof createAuthClient>, 'projects' | 'documentReviewQueue' | 'salesList'
  | 'orderList' | 'reportCatalog' | 'reportPage'>;

function pageCount(page: { items: readonly unknown[]; next: number | null }): PageCount {
  return { count: page.items.length, more: page.next !== null };
}

async function readout<T>(allowed: boolean, load: () => Promise<T>, signal: AbortSignal): Promise<HomeReadout<T>> {
  if (!allowed) return { kind: 'no-access' };
  try {
    return { kind: 'ready', data: await load() };
  } catch (error) {
    if (signal.aborted || (error instanceof AuthError && error.code === 'expired')) throw error;
    return { kind: error instanceof AuthError && error.code === 'forbidden' ? 'no-access' : 'unavailable' };
  }
}

export async function readMdHome(client: HomeClient, grant: Grant, capabilities: readonly string[], signal: AbortSignal) {
  let catalog: Promise<ReportDefinition[]> | undefined;
  async function report(section: ReportSection, id: string, group: string) {
    catalog ??= client.reportCatalog(grant, undefined, signal);
    const definition = (await catalog).find((entry) => entry.id === id && entry.section === section);
    if (!definition?.groupings.some((entry) => entry.id === group)) throw new AuthError('unavailable');
    return client.reportPage(grant, {
      report: definition.id, group, from: '', to: '', timezone: 'Asia/Kolkata', filters: {},
    }, {}, undefined, signal);
  }

  const [projects, requirements, understanding, sales, finance, people, support] = await Promise.all([
    readout(capabilities.includes('projects.read'), async () => pageCount(await client.projects(grant, {}, signal)), signal),
    readout(capabilities.includes('projects.requirement-review'), async () =>
      pageCount(await client.documentReviewQueue(grant, 'requirement', undefined, signal)), signal),
    readout(capabilities.includes('projects.understanding-review'), async () =>
      pageCount(await client.documentReviewQueue(grant, 'understanding', undefined, signal)), signal),
    readout(capabilities.includes(salesCapability('standard', 'read')), async () =>
      (await client.salesList(grant, 'standard', 'review', {}, signal)).counts, signal),
    readout(capabilities.includes(orderRead), async () => (await client.orderList(grant, 'collections', {}, signal)).counts, signal),
    readout(capabilities.includes(reportAccess.people), () => report('people', 'employment', 'department'), signal),
    readout(capabilities.includes(reportAccess.service), () => report('service', 'incidents', 'status'), signal),
  ]);
  return { projects, requirements, understanding, sales, finance, people, support };
}
