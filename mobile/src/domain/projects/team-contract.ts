import { asRecord, posInt } from '../common/parsers.ts';
import { AuthError } from '../errors.ts';

export const teamAccess = {
  directory: 'users.team.read',
  project: 'projects.team.read',
  staffing: 'projects.staffing.manage',
} as const;

type TaskCounts = { open: number; completed: number; overdue: number };
export type TeamMember = {
  id: number;
  parentId: number | null;
  name: string;
  role: string;
  department: string;
  tasks: TaskCounts | null;
};
type Scope = 'company' | 'managed' | 'team' | 'project';
export type TeamPage = {
  total: number;
  next: string | null;
  rows: { member: TeamMember; depth: number; context: boolean }[];
};
export type StaffingRole = 'manager' | 'lead';
export type StaffOption = { id: number; name: string; department: string };
export type ProjectStaffing = {
  projectManager: StaffOption; teamLead: StaffOption | null; revision: string;
  canSetTeamLead: boolean; canAssignTasks: boolean;
};

function staffOption(value: unknown): StaffOption {
  const row = asRecord(value);
  const id = posInt(row?.id);
  if (!id || !label(row?.name) || !row.name.trim() || !label(row.department)) invalid();
  return { id, name: row.name.trim(), department: row.department.trim() };
}

export function readProjectStaffing(value: unknown): ProjectStaffing {
  const row = asRecord(value);
  if (!row || typeof row.revision !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(row.revision)
    || typeof row.canSetTeamLead !== 'boolean' || typeof row.canAssignTasks !== 'boolean') invalid();
  return {
    projectManager: staffOption(row.projectManager), teamLead: row.teamLead === null ? null : staffOption(row.teamLead),
    revision: row.revision, canSetTeamLead: row.canSetTeamLead, canAssignTasks: row.canAssignTasks,
  };
}

export function readStaffingOptions(value: unknown, role: StaffingRole, after?: string) {
  const body = asRecord(value);
  if (body?.role !== role || !Array.isArray(body.items) || body.items.length > 30 ||
    (body.nextCursor !== null && (typeof body.nextCursor !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.nextCursor)
      || body.nextCursor === after || body.items.length === 0))) invalid();
  const seen = new Set<number>();
  const items = body.items.map((value) => {
    const staff = staffOption(value);
    if (seen.has(staff.id)) invalid();
    seen.add(staff.id);
    return staff;
  });
  return { items, next: body.nextCursor as string | null };
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function label(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 500;
}

function invalid(): never {
  throw new AuthError('bad-response');
}

function person(value: unknown, project: boolean, context: boolean): TeamMember {
  const row = asRecord(value);
  const id = posInt(row?.id);
  const parentId = row?.parentId === null ? null : posInt(row?.parentId);
  if (!row || !id || (parentId === null && row.parentId !== null) || parentId === id ||
    !label(row.name) || !row.name.trim() || !label(row.role) || !label(row.department)) invalid();
  let tasks: TaskCounts | null = null;
  if (project && !context) {
    const counts = asRecord(row.tasks);
    if (!counts || !count(counts.open) || !count(counts.completed) || !count(counts.overdue) || counts.overdue > counts.open) invalid();
    tasks = { open: counts.open, completed: counts.completed, overdue: counts.overdue };
  }
  return { id, parentId, name: row.name.trim(), role: row.role.trim(), department: row.department.trim(), tasks };
}

export function readTeamPage(value: unknown, expected: { projectId: number } | { isMd: boolean }, after?: string): TeamPage {
  const body = asRecord(value);
  const scope = body?.scope as Scope | undefined;
  const project = 'projectId' in expected;
  const scopeMatches = project
    ? scope === 'project' && posInt(body?.projectId) === expected.projectId
    : body?.projectId === undefined && (expected.isMd ? scope === 'company' : scope === 'managed' || scope === 'team');
  if (!body || !scopeMatches || !count(body.total) || !Array.isArray(body.items) || !Array.isArray(body.ancestors) ||
    body.items.length > 30 || body.ancestors.length > 90 || body.total < body.items.length ||
    (body.nextCursor !== null && (typeof body.nextCursor !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(body.nextCursor)
      || body.nextCursor === after || body.items.length === 0))) invalid();

  const people = new Map<number, { member: TeamMember; context: boolean }>();
  for (const [entries, context] of [[body.ancestors, true], [body.items, false]] as const) {
    for (const raw of entries) {
      const member = person(raw, project, context);
      if (people.has(member.id)) invalid();
      people.set(member.id, { member, context });
    }
  }
  const rows: TeamPage['rows'] = [];
  const depths = new Map<number, number>();
  const visiting = new Set<number>();
  function append(id: number): number {
    const prior = depths.get(id);
    if (prior !== undefined) return prior;
    const row = people.get(id);
    if (!row || visiting.has(id)) invalid();
    visiting.add(id);
    const depth = row.member.parentId === null ? 0 : append(row.member.parentId) + 1;
    visiting.delete(id);
    depths.set(id, depth);
    rows.push({ ...row, depth });
    return depth;
  }
  for (const row of people.values()) if (!row.context) append(row.member.id);
  if (rows.length !== people.size) invalid();
  return { total: body.total, next: body.nextCursor as string | null, rows };
}
