import { describe, expect, it } from 'vitest';
import type { JsonObject, Task } from '../../types/domain';
import { nextTaskOccurrence } from './taskRecurrence';

const taskId = '123e4567-e89b-42d3-a456-426614174000';
const stamp = '2026-03-01T10:00:00.000Z';

function task(rrule: JsonObject, dueAt: string | null, timezone = 'UTC'): Task {
  return {
    id: taskId, userId: 'owner', title: 'Review', content: 'Notes', projectId: 'list',
    priority: 2, status: 'todo', isPinned: true, isAllDay: false, startAt: null, endAt: null, dueAt,
    completedAt: null, timezone, rrule, tagIds: ['tag'], reminderOffsets: [5], sortOrder: 3,
    version: 1, deletedAt: null, createdAt: stamp, updatedAt: stamp,
  };
}

describe('offline task recurrence', () => {
  // IDs computed by Python uuid5(task_id, next_at.isoformat()) with the backend recurrence engine.
  it.each([
    [{ freq: 'yearly', bymonth: 12, bymonthday: 1 }, '2026-11-30T16:00:00Z', 'Asia/Shanghai', '2027-11-30T16:00:00.000Z', '945b1cd0-2461-55d3-9660-3e69d21a5dad'],
    [{ freq: 'daily' }, '2026-03-28T01:30:00.123Z', 'Europe/Paris', '2026-03-29T01:30:00.123Z', '36b67899-7073-54c3-9c29-ab6ca456b485'],
    [{ freq: 'workday' }, '2026-02-13T10:00:00', 'UTC', '2026-02-14T10:00:00.000Z', 'a120da11-d45a-541f-94a4-239d7d94d506'],
    [{ freq: 'holiday' }, '2026-02-13T10:00:00Z', 'UTC', '2026-02-15T10:00:00.000Z', 'b5bce53a-32cf-59bb-b613-186aade8781a'],
    [{ freq: 'monthly', calendar: 'lunar', lunar_day: 1 }, '2025-07-24T10:00:00Z', 'UTC', '2025-07-25T10:00:00.000Z', '4ed8052b-01a2-5c2b-b35c-c8900586249a'],
    [{ freq: 'yearly', calendar: 'lunar', lunar_month: 1, lunar_day: 1 }, '2026-02-17T10:00:00Z', 'UTC', '2027-02-06T10:00:00.000Z', 'cc044d64-c685-543d-a30d-daeb0f2be989'],
    [{ freq: 'weekly', interval: 2, byweekday: [0] }, '2026-12-01T10:00:00Z', 'UTC', '2026-12-07T10:00:00.000Z', '75b9c571-b875-508a-85e9-ed23db3add5b'],
  ] satisfies [JsonObject, string, string, string, string][])('matches the server for %j', (rule, dueAt, zone, expected, id) => {
    expect(nextTaskOccurrence(task(rule, dueAt, zone), stamp)).toMatchObject({
      id, payload: { dueAt: expected, rrule: rule, isPinned: true },
    });
  });

  it('keeps explicit selectors through a shorter month and a non-leap year', () => {
    const monthly = { freq: 'monthly', bymonthday: 31 };
    const february = nextTaskOccurrence(task(monthly, '2026-01-31T10:00:00Z'), stamp)!;
    expect(february.payload).toMatchObject({ dueAt: '2026-02-28T10:00:00.000Z', rrule: monthly });
    expect(nextTaskOccurrence(task(monthly, february.payload.dueAt), stamp)?.payload.dueAt)
      .toBe('2026-03-31T10:00:00.000Z');
    const yearly = { freq: 'yearly', bymonth: [2], bymonthday: [29] };
    const nonLeap = nextTaskOccurrence(task(yearly, '2026-02-28T10:00:00Z'), stamp)!;
    expect(nonLeap.payload).toMatchObject({ dueAt: '2027-02-28T10:00:00.000Z', rrule: yearly });
    expect(nextTaskOccurrence(task(yearly, nonLeap.payload.dueAt), stamp)?.payload.dueAt)
      .toBe('2028-02-29T10:00:00.000Z');
  });

  it('shifts all scheduled fields by the local wall-clock delta and derives a legacy due-based ID', () => {
    const origin = {
      ...task({ freq: 'daily' }, '2026-03-28T05:30:00.456789Z', 'Europe/Paris'),
      startAt: '2026-03-28T04:30:00.456789Z', endAt: '2026-03-28T06:30:00.456789Z',
    };
    const next = nextTaskOccurrence(origin, stamp)!;
    expect(next.payload).toMatchObject({
      startAt: '2026-03-29T03:30:00.456789Z', dueAt: '2026-03-29T04:30:00.456789Z', endAt: '2026-03-29T05:30:00.456789Z',
    });
    expect(next.legacyId).toBe(nextTaskOccurrence({ ...origin, startAt: null }, stamp)?.id);
  });

  it('uses completion when unscheduled and honors Ebbinghaus steps, count, and until', () => {
    const rule = { freq: 'ebbinghaus', ebbinghaus_step: 2, count: 2, until: '2026-03-05' };
    const next = nextTaskOccurrence(task(rule, null), stamp);
    expect(next?.payload).toMatchObject({
      dueAt: '2026-03-05T10:00:00.000Z', startAt: null, endAt: null, rrule: { ...rule, count: 1, ebbinghaus_step: 3 },
    });
    const otherCompletion = nextTaskOccurrence(task(rule, null), '2026-03-01T10:02:05Z');
    expect(otherCompletion?.id).toBe(next?.id);
    expect(otherCompletion?.payload.dueAt).toBe('2026-03-05T10:02:05.000Z');
    expect(nextTaskOccurrence(task({ ...rule, count: 1 }, null), stamp)).toBeNull();
    expect(nextTaskOccurrence(task({ ...rule, until: '2026-03-04' }, null), stamp)).toBeNull();
    expect(nextTaskOccurrence(task({ ...rule, ebbinghaus_step: 6 }, null), stamp)).toBeNull();
  });
});
