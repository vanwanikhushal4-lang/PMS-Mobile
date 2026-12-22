import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clock24, clockLabel, isoTaskDay, scheduleLabel, taskDateLabel, taskDay, taskDeadline, taskDueLabel, taskSchedule, todayTaskDay, validateAssignmentDates } from '../src/domain/projects/project-schedule.ts';

test('the timeline sorts legacy and ISO dates while keeping partial ranges visible', () => {
  const tasks = [
    { id: 3, start: '', due: '2026-11-21' },
    { id: 2, start: '16.11.2026', due: '20-11-2026' },
    { id: 1, start: '13/11/2026', due: '' },
  ];
  const schedule = taskSchedule(tasks);
  assert.deepEqual(schedule.rows.map(({ task }) => task.id), [1, 2, 3]);
  assert.equal(schedule.last - schedule.first, 8);
  assert.deepEqual(schedule.rows.map(({ last, first }) => last - first), [0, 4, 0]);
  assert.deepEqual(schedule.unscheduled, []);
});

test('impossible dates and reversed ranges do not render misleading timeline bars', () => {
  const tasks = [
    { id: 2, start: '29.02.2025', due: '31.11.2026' },
    { id: 1, start: '16.11.2026', due: '13.11.2026' },
  ];
  const schedule = taskSchedule(tasks);
  assert.deepEqual(schedule.rows, []);
  assert.deepEqual(schedule.unscheduled, tasks);
});

test('12-hour picker times distinguish midnight, noon, and afternoon in the saved deadline', () => {
  const day = taskDay('2026-12-15');
  for (const [hour, minute, period, expectedHour, expectedLabel] of [
    [12, 0, 'AM', 0, '12:00 AM'],
    [12, 0, 'PM', 12, '12:00 PM'],
    [3, 7, 'PM', 15, '3:07 PM'],
  ]) {
    const time = { hour, minute, period };
    assert.equal(clockLabel(time), expectedLabel);
    const dueAt = taskDeadline(day, clock24(time));
    assert.equal(dueAt, new Date(2026, 11, 15, expectedHour, minute).toISOString());
    const dayPeriod = new Intl.DateTimeFormat(undefined, { hour: 'numeric', hour12: true })
      .formatToParts(new Date(dueAt)).find(({ type }) => type === 'dayPeriod');
    assert.ok(dayPeriod && taskDueLabel({ dueAt }).includes(dayPeriod.value));
  }
});

test('task date labels format timestamps and preserve date-only days without displaying placeholders', () => {
  const timestamp = '2026-12-14T04:00:00Z';
  const expectedTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', hour12: true })
    .format(new Date(timestamp));
  const expectedDay = scheduleLabel(taskDay('2026-12-14'), true);

  assert.equal(taskDateLabel(timestamp), expectedTime);
  assert.equal(taskDateLabel('2026-12-14'), expectedDay);
  assert.equal(taskDateLabel('14.12.2026'), expectedDay);
  assert.equal(taskDateLabel('NA'), '');
  assert.equal(taskDateLabel(''), '');
});

test('task assignment date validation allows today and upcoming dates and rejects past or reversed dates', () => {
  const now = new Date(2026, 11, 21, 16, 30);
  const today = isoTaskDay(todayTaskDay(now));
  assert.equal(today, '2026-12-21');
  assert.equal(validateAssignmentDates('2026-12-21', '2026-12-21', now), 'valid');
  assert.equal(validateAssignmentDates('2026-12-21', '2026-12-25', now), 'valid');
  assert.equal(validateAssignmentDates('2026-12-22', '2026-12-25', now), 'valid');
  assert.equal(validateAssignmentDates('2026-12-20', '2026-12-25', now), 'past');
  assert.equal(validateAssignmentDates('2026-12-20', '2026-12-20', now), 'past');
  assert.equal(validateAssignmentDates('2026-12-25', '2026-12-22', now), 'order');
  assert.equal(validateAssignmentDates('', '2026-12-22', now), 'order');
});
