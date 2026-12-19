import { firstStr } from '../common/parsers.ts';
import { taskDateLabel } from '../projects/project-schedule.ts';

const isoDateTime = /\b\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?\b/g;

export function overdueStage(value: unknown): string {
  switch (value) {
    case 'ASSIGNEE': return 'Deadline passed';
    case 'TEAM_LEAD': return 'Day 1 · Team Lead';
    case 'REPORTING_MANAGER': return 'Day 2 · Reporting Manager';
    case 'PROJECT_MANAGER': return 'Day 2 · Project Manager';
    case 'MD': return 'Day 3 · MD';
    case 'ADMIN': return 'Day 3 · Admin';
    case '1':
    case 1: return 'Overdue day 1';
    case '2':
    case 2: return 'Overdue day 2';
    case '3':
    case 3: return 'Overdue day 3';
    default: return '';
  }
}

export function taskAlertDate(row: Record<string, unknown>): string {
  const at = firstStr(row, ['at', 'createdAt', 'timestamp']);
  return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(at) ? at + 'Z' : at;
}

export function formatTaskAlertMessage(message: string): string {
  return message.replace(isoDateTime, (value) => taskDateLabel(value));
}
