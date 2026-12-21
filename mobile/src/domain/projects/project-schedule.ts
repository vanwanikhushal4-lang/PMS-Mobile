import type { AssignedTask } from '../tasks/tasks-contract.ts';

const dayMs = 86_400_000;
const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
const fullDateLabel = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dueDateTimeLabel = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', hour12: true });

export type PickerTime = { hour: number; minute: number; period: 'AM' | 'PM' };

export function clock24({ hour, minute, period }: PickerTime) {
  const hours = hour % 12 + (period === 'PM' ? 12 : 0);
  return `${String(hours).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function clockLabel({ hour, minute, period }: PickerTime) {
  return `${hour}:${String(minute).padStart(2, '0')} ${period}`;
}

export function taskDay(value: string) {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(value.trim());
  const legacy = /^(\d{1,2})([./-])(\d{1,2})\2(\d{4})$/.exec(value.trim());
  if (!iso && !legacy) return null;
  const year = Number(iso?.[1] ?? legacy?.[4]);
  const month = Number(iso?.[2] ?? legacy?.[3]);
  const day = Number(iso?.[3] ?? legacy?.[1]);
  if (year < 1000 || year > 9999) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.valueOf() / dayMs;
}

export function todayTaskDay(now = new Date()) {
  return Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / dayMs;
}

export function isoTaskDay(day: number) {
  return new Date(day * dayMs).toISOString().slice(0, 10);
}

export function validateAssignmentDates(start: string, due: string, now = new Date()) {
  const first = taskDay(start);
  const last = taskDay(due);
  const today = todayTaskDay(now);
  if (first === null || last === null || last < first) return 'order' as const;
  if (first < today || last < today) return 'past' as const;
  return 'valid' as const;
}

export function taskSchedule(tasks: readonly AssignedTask[]) {
  const rows = [];
  const unscheduled = [];
  for (const task of tasks) {
    const start = taskDay(task.start);
    const due = taskDay(task.due);
    const first = start ?? due;
    const last = due ?? start;
    if (first === null || last === null || last < first) unscheduled.push(task);
    else rows.push({ task, first, last, start, due });
  }
  rows.sort((a, b) => a.first - b.first || a.last - b.last || b.task.id - a.task.id);
  return {
    rows, unscheduled,
    first: rows[0]?.first ?? 0,
    last: rows.reduce((last, row) => Math.max(last, row.last), rows[0]?.first ?? 0),
  };
}

export function scheduleLabel(day: number, includeYear = false) {
  return (includeYear ? fullDateLabel : dateLabel).format(day * dayMs);
}

export function taskDateLabel(value: string) {
  const normalized = value.trim();
  if (!normalized || /^(?:n\/?a|unset)$/i.test(normalized)) return '';
  const day = taskDay(normalized);
  if (day !== null) return scheduleLabel(day, true);
  const date = new Date(normalized);
  return Number.isFinite(date.getTime()) ? dueDateTimeLabel.format(date) : normalized;
}

export function taskDeadline(day: number, clock: string) {
  const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(clock.trim());
  if (!time) return null;
  const date = new Date(day * dayMs);
  const hour = Number(time[1]);
  const minute = Number(time[2]);
  const local = new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), hour, minute);
  return local.getHours() === hour && local.getMinutes() === minute ? local.toISOString() : null;
}

export function taskDueLabel(task: Pick<AssignedTask, 'due' | 'dueAt'>) {
  if (task.dueAt) {
    const time = new Date(task.dueAt);
    if (Number.isFinite(time.getTime())) {
      return dueDateTimeLabel.format(time);
    }
  }
  const day = taskDay(task.due);
  return day === null ? '' : scheduleLabel(day, true);
}
