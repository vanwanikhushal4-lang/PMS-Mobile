import { asRecord, firstStr, posInt } from '../common/parsers.ts';
import { AuthError } from '../errors.ts';
import type { PmsReportViewer } from './pms-reports-contract.ts';

export const chartStatuses = ['completed', 'inProgress', 'delayed', 'other'] as const;
export type ChartStatus = typeof chartStatuses[number];
export type ChartCounts = Record<ChartStatus, number>;
export type ChartPerson = {
  id: number;
  parentId: number | null;
  name: string;
  kind: 'manager' | 'lead' | 'employee';
  counts: ChartCounts;
};
export type TaskChart = { company: string; people: ChartPerson[]; unassigned: ChartCounts };

export function emptyChartCounts(): ChartCounts {
  return { completed: 0, inProgress: 0, delayed: 0, other: 0 };
}

function invalid(): never {
  throw new AuthError('bad-response');
}

function readCounts(raw: unknown): ChartCounts {
  const value = asRecord(raw);
  const counts = emptyChartCounts();
  for (const status of chartStatuses) {
    const count = value?.[status];
    if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0 || count > 2_147_483_647) invalid();
    counts[status] = count;
  }
  return counts;
}

export function decodeTaskChart(raw: unknown, viewer: Pick<PmsReportViewer, 'companyCode' | 'username'>): TaskChart {
  const outer = asRecord(raw);
  if (!outer || outer.status === 'error' || outer.success === false) invalid();
  const data = asRecord(outer.data) ?? outer;
  const scope = asRecord(data.scope);
  if (scope?.kind !== 'company'
    || firstStr(scope, ['companyCode']).toLowerCase() !== viewer.companyCode.toLowerCase()
    || firstStr(scope, ['viewerUsername']).toLowerCase() !== viewer.username.toLowerCase()) {
    throw new AuthError('forbidden');
  }
  if (!Array.isArray(data.people)) invalid();
  const people = new Map<number, ChartPerson>();
  for (const rawPerson of data.people) {
    const person = asRecord(rawPerson);
    const id = posInt(person?.id);
    const parentId = person?.parentId === null ? null : posInt(person?.parentId);
    const kind = person?.kind;
    const name = person ? firstStr(person, ['name']) : '';
    if (!person || !id || people.has(id) || (parentId === null && person.parentId !== null)
      || !name || name.length > 500 || (kind !== 'manager' && kind !== 'lead' && kind !== 'employee')) invalid();
    people.set(id, { id, parentId, kind, name, counts: readCounts(person.counts) });
  }
  for (const person of people.values()) {
    if (person.parentId === null) continue;
    const parent = people.get(person.parentId);
    if (!parent || person.kind === 'manager' || parent.kind === 'employee'
      || (person.kind === 'lead' && parent.kind !== 'manager')) invalid();
  }

  return { company: firstStr(data, ['company'], viewer.companyCode), people: [...people.values()], unassigned: readCounts(data.unassigned) };
}

export type ChartNode = {
  key: string;
  name: string;
  label: string;
  counts: ChartCounts;
  leads: number;
  employees: number;
  children: ChartNode[];
};

export function chartTree(data: TaskChart): ChartNode {
  const children = new Map<number | null, ChartPerson[]>();
  for (const person of data.people) {
    const siblings = children.get(person.parentId) ?? [];
    siblings.push(person);
    children.set(person.parentId, siblings);
  }
  const sort = (a: ChartPerson, b: ChartPerson) => a.name.localeCompare(b.name) || a.id - b.id;
  for (const siblings of children.values()) siblings.sort(sort);

  function node(key: string, name: string, label: string, own: ChartCounts, branch: ChartNode[], lead = 0, employee = 0): ChartNode {
    const counts = { ...own };
    for (const child of branch) {
      for (const status of chartStatuses) counts[status] += child.counts[status];
      lead += child.leads;
      employee += child.employees;
    }
    return { key, name, label, counts, leads: lead, employees: employee, children: branch };
  }

  function personNode(person: ChartPerson): ChartNode {
    const team = (children.get(person.id) ?? []).map(personNode);
    const label = person.kind === 'manager' ? 'Project manager' : person.kind === 'lead' ? 'Team lead' : 'Employee';
    return node(String(person.id), person.name, label, person.counts, team, Number(person.kind === 'lead'), Number(person.kind === 'employee'));
  }

  const roots = children.get(null) ?? [];
  const managers = roots.filter((person) => person.kind === 'manager').map(personNode);
  const unlinked = roots.filter((person) => person.kind !== 'manager').map(personNode);
  if (unlinked.length || chartStatuses.some((status) => data.unassigned[status] > 0)) {
    managers.push(node('unassigned', 'Unlinked assignments', 'No project manager linked', data.unassigned, unlinked));
  }
  return node('company', data.company, 'Project managers', emptyChartCounts(), managers);
}

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
export type Camera = Point & { scale: number };

type PositionedNode = { node: ChartNode; left: number; top: number };
type ChartLink = { parent: Point; children: Point[] };

export function layoutChart(root: ChartNode, card: Size, depthLimit: number) {
  const horizontalGap = 28;
  const verticalGap = 60;
  const inset = 22;
  const nodes: PositionedNode[] = [];
  const links: ChartLink[] = [];
  let rows = 1;

  function visit(node: ChartNode, start: number, depth: number): { width: number; center: number } {
    const top = inset + depth * (card.height + verticalGap);
    const positioned = { node, top, left: start };
    nodes.push(positioned);
    rows = Math.max(rows, depth + 1);
    const branch = depth < depthLimit ? node.children : [];
    const children: Point[] = [];
    let next = start;
    for (const child of branch) {
      const placed = visit(child, next, depth + 1);
      children.push({ x: placed.center, y: top + card.height + verticalGap });
      next += placed.width + horizontalGap;
    }
    const width = children.length ? next - start - horizontalGap : card.width;
    const center = start + width / 2;
    positioned.left = center - card.width / 2;
    if (children.length) links.push({ parent: { x: center, y: top + card.height }, children });
    return { width, center };
  }

  const placed = visit(root, inset, 0);
  return {
    nodes, links,
    extent: { width: placed.width + inset * 2, height: rows * card.height + (rows - 1) * verticalGap + inset * 2 },
  };
}

export function fitChart(scene: Size, viewport: Size): Camera {
  const scale = Math.min(1, (viewport.width - 24) / scene.width, (viewport.height - 24) / scene.height);
  const safeScale = Math.max(Number.EPSILON, scale);
  return { scale: safeScale, x: (viewport.width - scene.width * safeScale) / 2, y: (viewport.height - scene.height * safeScale) / 2 };
}

export function zoomChart(camera: Camera, scale: number, origin: Point, target: Point = origin): Camera {
  'worklet';
  const ratio = scale / camera.scale;
  return { scale, x: target.x - (origin.x - camera.x) * ratio, y: target.y - (origin.y - camera.y) * ratio };
}

export function clampChart(camera: Camera, scene: Size, viewport: Size): Camera {
  'worklet';
  function limit(position: number, extent: number, span: number) {
    const overscan = Math.min(72, span / 3);
    const center = (span - extent) / 2;
    return Math.max(Math.min(center, span - extent) - overscan, Math.min(position, Math.max(center, 0) + overscan));
  }
  return {
    ...camera,
    x: limit(camera.x, scene.width * camera.scale, viewport.width),
    y: limit(camera.y, scene.height * camera.scale, viewport.height),
  };
}
