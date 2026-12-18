import { asList, asRecord, firstStr, posInt } from '../common/parsers.ts';

export type PmsReportType = 'today' | 'date-range';

export type PmsReportSummary = {
  total: number;
  pending: number;
  completed: number;
  onHold: number;
  overdue: number;
};

export type PmsReportItem = {
  id: number;
  reference: string;
  projectId: number | null;
  projectName: string;
  customer: string;
  suite: string;
  tool: string;
  functionName: string;
  module: string;
  subModule: string;
  description: string;
  responsibility: string;
  status: string;
  lifecycleStatus: string;
  priority: string;
  weightage: string;
  assignedBy: string;
  assignedTo: string;
  teamLeader: string;
  manager: string;
  tester: string;
  assignedDate: string;
  startDate: string;
  endDate: string;
  dueAt: string;
  taskUpdateDate: string;
  remark: string;
};

export type PmsReportData = {
  reportType: PmsReportType;
  company: string;
  dateBy: string;
  from: string;
  to: string;
  total: number;
  summary: PmsReportSummary;
  items: PmsReportItem[];
};

const isoDate = /^\d{4}-\d{2}-\d{2}$/;

function validIsoDate(value: string): boolean {
  if (!isoDate.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d));
  return parsed.getUTCFullYear() === y && parsed.getUTCMonth() === m - 1 && parsed.getUTCDate() === d;
}

export function pmsReportDateProblem(from: string, to: string): string {
  const start = from.trim();
  const end = to.trim();
  if (!validIsoDate(start) || !validIsoDate(end)) return 'Choose valid start and end dates.';
  if (start > end) return 'End date must be on or after start date.';
  return '';
}

function nonNegInt(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : fallback;
}

function mapReportItem(row: Record<string, unknown>, index: number): PmsReportItem {
  const project = asRecord(row.project);
  const id = posInt(row.id) ?? posInt(row.srNo) ?? index + 1;
  const reference = firstStr(row, ['taskId', 'reference', 'taskCode'], `T-${id}`);
  const module = firstStr(row, ['module', 'title', 'taskName', 'subModule'], reference);
  return {
    id,
    reference,
    projectId: posInt(row.projectId) ?? posInt(project?.id),
    projectName: firstStr(row, ['projectName'], firstStr(project ?? {}, ['name'])),
    customer: firstStr(row, ['customer', 'customerName']),
    suite: firstStr(row, ['productSuit', 'suite', 'productSuite']),
    tool: firstStr(row, ['productTool', 'tool']),
    functionName: firstStr(row, ['functionName', 'function']),
    module,
    subModule: firstStr(row, ['subModule']),
    description: firstStr(row, ['description', 'desc']),
    responsibility: firstStr(row, ['responsibility']),
    status: firstStr(row, ['status', 'taskStatus'], 'Pending'),
    lifecycleStatus: firstStr(row, ['lifecycleStatus']),
    priority: firstStr(row, ['priority']),
    weightage: firstStr(row, ['weightage', 'weight']),
    assignedBy: firstStr(row, ['assignedBy', 'assigner', 'createdBy']),
    assignedTo: firstStr(row, ['assignedTo', 'developer', 'assignee']),
    teamLeader: firstStr(row, ['teamLeader', 'teamLead', 'lead']),
    manager: firstStr(row, ['manager']),
    tester: firstStr(row, ['tester']),
    assignedDate: firstStr(row, ['assignedDate']),
    startDate: firstStr(row, ['startDate', 'start']),
    endDate: firstStr(row, ['endDate', 'due', 'dueDate']),
    dueAt: firstStr(row, ['dueAt']),
    taskUpdateDate: firstStr(row, ['taskUpdateDate']),
    remark: firstStr(row, ['remark']),
  };
}

export function decodePmsReport(raw: unknown, expectedType?: PmsReportType): PmsReportData | null {
  const outer = asRecord(raw);
  if (!outer || outer.success === false || outer.status === 'error') return null;
  const payload = asRecord(outer.data) ?? outer;
  const reportTypeRaw = firstStr(payload, ['reportType'], expectedType ?? '');
  if (reportTypeRaw !== 'today' && reportTypeRaw !== 'date-range') return null;
  if (expectedType && reportTypeRaw !== expectedType) return null;
  if (!Array.isArray(payload.items)) return null;

  const items = asList(payload.items).map(mapReportItem);
  const total = nonNegInt(payload.total, items.length);
  const summaryRaw = asRecord(payload.summary);
  const summary: PmsReportSummary = {
    total: nonNegInt(summaryRaw?.total, total),
    pending: nonNegInt(summaryRaw?.pending, 0),
    completed: nonNegInt(summaryRaw?.completed, 0),
    onHold: nonNegInt(summaryRaw?.onHold, 0),
    overdue: nonNegInt(summaryRaw?.overdue, 0),
  };

  return {
    reportType: reportTypeRaw,
    company: firstStr(payload, ['company']),
    dateBy: firstStr(payload, ['dateBy'], 'assignDate'),
    from: firstStr(payload, ['from']),
    to: firstStr(payload, ['to']),
    total,
    summary,
    items,
  };
}
