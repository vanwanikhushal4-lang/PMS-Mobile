import type { AdminValues } from './admin-contract.ts';

const minute = 60_000;
const day = minute * 1440;
const weekdays = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const clock = (value: string) => {
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value)) return NaN;
  const [hours, minutes] = value.split(':').map(Number);
  return hours * 60 + minutes;
};
export const adminInstant = (value: unknown): value is string => typeof value === 'string'
  && /^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value));
export const calendarList = (value = '') => value.split(',').map((item) => item.trim()).filter(Boolean);
export function validCalendar(values: AdminValues) {
  try { new Intl.DateTimeFormat('en', { timeZone: values.timezone }).format(); } catch { return false; }
  const days = calendarList(values.days);
  const holidays = calendarList(values.holidays);
  return !!days.length && days.every((entry) => weekdays.includes(entry)) && holidays.length <= 50
    && holidays.every((date) => /^\d{4}-\d\d-\d\d$/.test(date) && Number.isFinite(Date.parse(date))
      && new Date(date).toISOString().startsWith(date)) && clock(values.opens) < clock(values.closes);
}
function* workingWindows(start: string, calendar: AdminValues) {
  if (!adminInstant(start) || !validCalendar(calendar)) return;
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: calendar.timezone, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23',
  });
  const asLocal = (timestamp: number) => {
    const parts = Object.fromEntries(format.formatToParts(timestamp).map(({ type, value }) => [type, Number(value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute);
  };
  const toInstant = (local: number) => {
    let utc = local;
    for (let n = 0; n < 4; n++) {
      const delta = local - asLocal(utc);
      if (!delta) return utc;
      utc += delta;
    }
    return NaN;
  };
  const instant = Date.parse(start);
  const firstDay = Math.floor(asLocal(instant) / day) * day;
  const days = new Set(calendarList(calendar.days));
  const holidays = new Set(calendarList(calendar.holidays));
  for (let offset = 0; offset < 366; offset++) {
    const date = firstDay + offset * day;
    const midnight = new Date(date);
    if (!days.has(weekdays[midnight.getUTCDay()]) || holidays.has(midnight.toISOString().slice(0, 10))) continue;
    const begin = Math.max(instant, toInstant(date + clock(calendar.opens) * minute));
    const end = toInstant(date + clock(calendar.closes) * minute);
    if (Number.isFinite(begin) && Number.isFinite(end) && end > begin) yield { begin, end };
  }
}
export function workingTarget(start: string, minutes: number, calendar: AdminValues) {
  if (!Number.isFinite(minutes) || minutes < 0) return null;
  let remaining = minutes * minute;
  for (const { begin, end } of workingWindows(start, calendar)) {
    if (remaining <= end - begin) return new Date(begin + remaining).toISOString();
    remaining -= end - begin;
  }
  return null;
}
export function workingMinutes(start: string, end: string, calendar: AdminValues) {
  const stop = Date.parse(end);
  let elapsed = 0;
  if (!Number.isFinite(stop)) return elapsed;
  for (const { begin, end } of workingWindows(start, calendar)) {
    if (begin >= stop) break;
    elapsed += (Math.min(end, stop) - begin) / minute;
    if (end >= stop) break;
  }
  return elapsed;
}

export function parseAdminCsv(input: string) {
  const rows: { line: number; cells: string[] }[] = [];
  let row: string[] = [], column = '', quoted = false, closed = false, line = 1, start = 1;
  const finishCell = () => { row.push(column); column = ''; closed = false; };
  const finishRow = () => {
    finishCell();
    if (row.some((cell) => cell.trim())) rows.push({ line: start, cells: row });
    row = [];
    start = ++line;
  };
  const content = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (let position = 0; position < content.length; position++) {
    const ch = content[position];
    if (quoted) {
      if (ch === '"' && content[position + 1] === '"') { column += '"'; position++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else { column += ch; if (ch === '\n') line++; }
    } else if (ch === ',') finishCell();
    else if (ch === '\n') finishRow();
    else if (closed || (ch === '"' && column.length)) return null;
    else if (ch === '"') quoted = true;
    else column += ch;
  }
  if (quoted) return null;
  if (row.length || column || closed) finishRow();
  return rows.length >= 2 && rows.length <= 251 ? rows : null;
}

export function adminCsv(rows: string[][]) {
  const escaped = (value: string) => {
    const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  return rows.map((row) => row.map(escaped).join(',')).join('\r\n') + '\r\n';
}
