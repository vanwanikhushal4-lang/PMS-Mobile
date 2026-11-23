export type ActivityFilter = 'today' | 'revised' | 'deleted';
export type TaskArchiveTarget = { id: number; revision: string };
export const taskActivityRead = 'tasks.activity.read';
export type TaskRegisterItem = {
  id: number; taskId: number; title: string; status: string; actor: string; date: string; detail: string;
  archiveRevision: string | null;
};

export function decodeTaskRegister(value: unknown, scope: { projectId: number } | { filter: ActivityFilter }, before?: number) {
  if (!value || typeof value !== 'object') return null;
  const body = value as Record<string, unknown>;
  if ('projectId' in scope
    ? body.kind !== 'project-main-tasks' || body.projectId !== scope.projectId
    : body.kind !== 'task-activity' || body.filter !== scope.filter) return null;
  if (!Array.isArray(body.items) || body.items.length > 30) return null;
  const isId = (number: unknown): number is number => typeof number === 'number' && Number.isInteger(number) && number > 0 && number <= 2_147_483_647;
  const text = (entry: unknown): entry is string => typeof entry === 'string' && entry.length <= 500;
  const items: TaskRegisterItem[] = [];
  let bound = before ?? 2_147_483_648;
  for (const raw of body.items as unknown[]) {
    if (!raw || typeof raw !== 'object') return null;
    const { id, taskId, title, status, actor, date, detail, archiveRevision } = raw as Record<string, unknown>;
    if (!isId(id) || id >= bound || !isId(taskId) || !text(title) || !title.trim() || !text(status) || !text(actor) || !text(date)
      || typeof detail !== 'string' || detail.length > 16_384
      || (archiveRevision !== null && (!('filter' in scope) || scope.filter !== 'today' || typeof archiveRevision !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(archiveRevision)))) return null;
    items.push({ id, taskId, title, status, actor, date, detail, archiveRevision });
    bound = id;
  }
  if (body.next !== null && (!isId(body.next) || items.length !== 30 || body.next !== bound)) return null;
  return { items, next: body.next };
}
