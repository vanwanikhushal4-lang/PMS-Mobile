import { deskId } from '../helpdesk/helpdesk-contract.ts';
import { validServiceDate } from './service-contract.ts';
import { salesRecord as record } from './sales-contract.ts';

export const reportSections = { delivery: 'Projects and teams', people: 'People', service: 'Service operations', sla: 'Service levels' } as const;
export type ReportSection = keyof typeof reportSections;
export const reportAccess = { delivery: 'reports.delivery', people: 'reports.people', service: 'reports.service', sla: 'reports.sla', export: 'reports.export' } as const;
export const canOpenReports = (caps: readonly string[]) => (Object.keys(reportSections) as ReportSection[]).some((section) => caps.includes(reportAccess[section]));
export const reportRoles = {
  executive: 'Executive', 'project-lead': 'Project lead', developer: 'Developer', hr: 'HR',
  'service-lead': 'Service lead', engineer: 'Engineer', requester: 'Requester', 'other-company': 'Other company',
} as const;
export type ReportRole = keyof typeof reportRoles;
export const isReportRole = (value: unknown): value is ReportRole => typeof value === 'string' && Object.hasOwn(reportRoles, value);
const reportKey = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9-]{0,63}$/.test(value)
  && !Object.hasOwn(Object.prototype, value);
const opaque = (value: unknown): value is string => typeof value === 'string' && /^[a-z0-9_-]{22,128}$/i.test(value);
const text = (value: unknown, max = 240): value is string => typeof value === 'string' && value.length <= max;
const label = (value: unknown): value is string => text(value) && !!value.trim();
const size = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
const time = (value: unknown): value is string => text(value, 40) && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));

export type ReportDimension = { id: string; label: string };
export type ReportDefinition = {
  id: string; section: ReportSection; title: string; summary: string;
  dateLabel: string; groupings: ReportDimension[]; filters: ReportDimension[]; columns: ReportDimension[]; canExport: boolean;
};
export type ReportQuery = { report: string; group: string; from: string; to: string; timezone: string; filters: Record<string, string> };
export type ReportTarget = { type: 'project' | 'incident' | 'problem' | 'service'; id: number; kind?: string };
export type ReportRow = {
  id: number; reference: string; title: string; at: string | null; values: Record<string, string>; target?: ReportTarget;
};
export type ReportMetric = { id: string; label: string; value: number | null; unit: 'count' | 'percent' | 'minutes' };
export type ReportBucket = { value: string; label: string; count: number };
export type ReportPage = {
  snapshot: string; total: number; rows: ReportRow[]; next: number | null; groups: ReportBucket[];
  facets: Record<string, ReportBucket[]>; metrics: ReportMetric[]; asOf: string;
};
export type ReportJob = { id: number; report: string; snapshot: string; state: 'queued' | 'ready' | 'failed'; rows: number; name: string };

export function reportDateProblem({ from, to, timezone }: Pick<ReportQuery, 'from' | 'to' | 'timezone'>) {
  if ((from && !validServiceDate(from)) || (to && !validServiceDate(to))) return 'Enter dates as YYYY-MM-DD.';
  if (from && to && from > to) return 'The end date must be on or after the start date.';
  try {
    if (!timezone || timezone.length > 80) return 'Select a report time zone.';
    new Intl.DateTimeFormat('en', { timeZone: timezone });
  } catch { return 'Select a valid report time zone.'; }
  return '';
}
function list<T>(value: unknown, limit: number, parse: (entry: unknown) => T | null): T[] | null {
  if (!Array.isArray(value) || value.length > limit) return null;
  const data = value.map(parse);
  return data.every((entry): entry is T => entry !== null) ? data : null;
}
function unique<T>(items: T[], key: (entry: T) => string | number) {
  return new Set(items.map(key)).size === items.length;
}
function dimensions(value: unknown) {
  const entries = list<ReportDimension>(value, 14, (input) => {
    const { id, label: name } = record(input) ?? {};
    return reportKey(id) && label(name) ? { id, label: name } : null;
  });
  return entries && unique(entries, ({ id }) => id) ? entries : null;
}
export function decodeReportCatalog(value: unknown) {
  const body = record(value);
  if (body?.type !== 'report-catalog') return null;
  const items = list<ReportDefinition>(body.items, 50, (input) => {
    const { id, section, title, summary, dateLabel, groupings: groups, filters: dimensionsInput, columns: columnsInput, canExport } = record(input) ?? {};
    if (!reportKey(id) || typeof section !== 'string' || !Object.hasOwn(reportSections, section) || !label(title) || !text(summary, 500)
      || !label(dateLabel) || typeof canExport !== 'boolean') return null;
    const groupings = dimensions(groups), filters = dimensions(dimensionsInput), columns = dimensions(columnsInput);
    if (!groupings?.length || !filters || !columns || groupings.some((group) => !filters.some((field) => field.id === group.id))) return null;
    return { id, section: section as ReportSection, title, summary, dateLabel, groupings, filters, columns, canExport };
  });
  return items && unique(items, ({ id }) => id) ? items : null;
}
function bucket(value: unknown): ReportBucket | null {
  const { value: identifier, label: name, count } = record(value) ?? {};
  return label(identifier) && label(name) && size(count) && count > 0 ? { value: identifier, label: name, count } : null;
}
function parseRow(value: unknown): ReportRow | null {
  const { id, reference, title, at, values: input, target: destination } = record(value) ?? {};
  const values = record(input);
  if (!deskId(id) || !label(reference) || !label(title) || (at !== null && !time(at)) || !values
    || Object.keys(values).length > 20 || !Object.entries(values).every(([key, entry]) => reportKey(key) && text(entry))) return null;
  const target = record(destination);
  if (destination !== undefined && (!target || !deskId(target.id)
    || !['project', 'incident', 'problem', 'service'].includes(String(target.type))
    || (target.type === 'service' ? !reportKey(target.kind) : target.kind !== undefined))) return null;
  return { id, reference, title, at, values: values as ReportRow['values'], ...(target ? {
    target: { type: target.type, id: target.id, ...(target.kind ? { kind: target.kind } : {}) } as ReportTarget,
  } : {}) };
}
export function decodeReportPage(value: unknown, query: ReportQuery, expected: { snapshot?: string; before?: number }): ReportPage | null {
  const body = record(value);
  if (body?.type !== 'report-page' || body.report !== query.report || body.group !== query.group
    || !opaque(body.snapshot) || !size(body.total) || !time(body.asOf) || (expected.snapshot && expected.snapshot !== body.snapshot)) return null;
  const rows = list(body.rows, 30, parseRow);
  if (!rows || rows.length > body.total || rows.some(({ id }, index) => id >= (rows[index - 1]?.id ?? expected.before ?? 2_147_483_648))) return null;
  if (body.next !== null && (!deskId(body.next) || body.next !== rows.at(-1)?.id || rows.length !== 30)) return null;
  if (!expected.before && (rows.length !== Math.min(body.total, 30) || (body.next !== null) !== (body.total > rows.length))) return null;
  const groups = list(body.groups, 200, bucket);
  if (!groups || !unique(groups, ({ value }) => value) || groups.reduce((sum, entry) => sum + entry.count, 0) !== body.total) return null;
  const facets: Record<string, ReportBucket[]> = {};
  const rawFacets = record(body.facets);
  if (!rawFacets || Object.keys(rawFacets).length > 14) return null;
  for (const [key, raw] of Object.entries(rawFacets)) {
    const entries = list(raw, 100, bucket);
    if (!reportKey(key) || !entries || !unique(entries, ({ value }) => value)) return null;
    facets[key] = entries;
  }
  const metrics = list<ReportMetric>(body.metrics, 16, (raw) => {
    const { id, label: name, value, unit } = record(raw) ?? {};
    return reportKey(id) && label(name) && (value === null || size(value)) && (unit === 'count' || unit === 'percent' || unit === 'minutes')
      && (unit !== 'percent' || value === null || value <= 100) ? { id, label: name, value, unit } : null;
  });
  return metrics && unique(metrics, ({ id }) => id) ? { rows, next: body.next, total: body.total, groups, facets, metrics,
    snapshot: body.snapshot, asOf: body.asOf } : null;
}
export function decodeReportJob(value: unknown, expected: { id?: number; report?: string; snapshot?: string }): ReportJob | null {
  const body = record(value);
  if (body?.type !== 'report-job' || !deskId(body.id) || !reportKey(body.report) || !opaque(body.snapshot) || !size(body.rows)
    || (body.state !== 'queued' && body.state !== 'ready' && body.state !== 'failed') || body.name !== body.report + '-report.xlsx'
    || (expected.id !== undefined && expected.id !== body.id) || (expected.report !== undefined && expected.report !== body.report)
    || (expected.snapshot !== undefined && expected.snapshot !== body.snapshot)) return null;
  return { id: body.id, report: body.report, snapshot: body.snapshot, state: body.state, rows: body.rows, name: body.name };
}
