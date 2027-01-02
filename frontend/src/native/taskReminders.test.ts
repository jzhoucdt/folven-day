import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import type { Habit, HabitCheckin, Task } from '../types/domain';
import { deliverReminder, habitReminders, reconcileAndroidReminders, scheduleForegroundReminders, taskReminders } from './taskReminders';
import { END_REMINDER } from '../features/tasks/reminderMeta';
import { clearReminderCardsForEntity, clearReminderCardsForTask, dismissReminderCard, getReminderCards, snoozeReminderCard } from './reminderBus';
import { getReminderDiagnostic, setReminderDiagnostic } from './reminderDiagnostics';
import { formatReminderTime } from './reminderTiming';

beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
afterEach(() => useI18nStore.getState().setLanguage('system'));

const now = Date.parse('2026-11-30T09:00:00Z');
const dueAt = '2026-11-30T10:00:00Z';
const task = { id: 'task', title: 'Submit', status: 'todo', dueAt, version: 2, reminderOffsets: [] } as unknown as Task;

const startAt = '2026-11-30T21:15:00';
const endAt = '2026-11-30T22:05:00';
const workday = new Date('2026-11-30T21:00:00');
const range = { ...task, startAt, dueAt: endAt, reminderOffsets: [0, 5] };
const reminder = { ...taskReminders([range], workday.getTime())[1]!, body: 'Do it' };
const cardKey = `${reminder.id}:${reminder.at}`;

describe('task reminders', () => {
  it('uses the due time by default and deduplicates explicit offsets', () => {
    expect(taskReminders([task], now)).toMatchObject([{ id: 'task:0', at: Date.parse(dueAt), version: 2 }]);
    const dueOnly = taskReminders([{ ...range, startAt: null }], workday.getTime());
    expect(dueOnly.map(({ at }) => at)).toEqual([Date.parse(endAt), Date.parse('2026-11-30T22:00:00')]);
    expect(formatReminderTime(dueOnly[0]!.timing, workday)).toBe('今天, 22:05');
    expect(taskReminders([{ ...task, reminderOffsets: [15, 15, 90] }], now))
      .toMatchObject([{ id: 'task:15', at: Date.parse('2026-11-30T09:45:00Z') }]);
  });

  it('omits default all-day and completed reminders', () => {
    expect(taskReminders([{ ...task, isAllDay: true }, { ...task, status: 'completed' }], now)).toEqual([]);
  });

  it('anchors range offsets to 21:15 and gives both notifications the task range', () => {
    const reminders = taskReminders([range], workday.getTime());
    expect(reminders.map(({ id, at }) => [id, at])).toEqual([
      ['task:0', Date.parse(startAt)],
      ['task:5', Date.parse('2026-11-30T21:10:00')],
    ]);
    expect(reminders.map(({ timing }) => formatReminderTime(timing, workday))).toEqual([
      '今天, 21:15 - 22:05', '今天, 21:15 - 22:05',
    ]);
  });

  it('supports a start-only task and keeps an explicit end alarm on the end', () => {
    const startsOnly = taskReminders([{ ...range, dueAt: null }], workday.getTime());
    expect(startsOnly).toMatchObject([
      { id: 'task:0', at: Date.parse(startAt) },
      { id: 'task:5', at: Date.parse('2026-11-30T21:10:00') },
    ]);
    expect(formatReminderTime(startsOnly[0]!.timing, workday)).toBe('今天, 21:15');
    expect(taskReminders([{ ...range, reminderOffsets: [END_REMINDER] }], workday.getTime()))
      .toMatchObject([{ id: 'task:end', at: Date.parse(endAt) }]);
  });

  it('uses the entered all-day start midnight for single- and multi-day tasks', () => {
    const midnight = '2026-11-30T00:00:00+08:00';
    const allDay = { ...task, startAt: midnight, isAllDay: true, timezone: 'Asia/Shanghai', reminderOffsets: [0, 5] };
    const single = taskReminders([{ ...allDay, dueAt: midnight }], Date.parse(midnight) - 3600_000);
    const multi = taskReminders([{ ...allDay, dueAt: '2026-12-02T00:00:00+08:00' }], Date.parse(midnight) - 3600_000);
    expect(multi.map(({ at }) => at)).toEqual([Date.parse(midnight), Date.parse(midnight) - 300_000]);
    expect(single.map(({ at }) => at)).toEqual(multi.map(({ at }) => at));
    expect(formatReminderTime(multi[0]!.timing, new Date(midnight))).toBe('今天, 全天');
    expect(formatReminderTime(multi[1]!.timing, new Date(single[1]!.at))).toBe('明天, 全天');
  });
});

describe('Android reminder reconciliation', () => {
  const ledgerKey = 'dailyos-android-reminders';
  const schedule = vi.fn<(payload: { id: string }) => Promise<void>>();
  const cancel = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(workday);
    localStorage.removeItem(ledgerKey);
    schedule.mockReset().mockResolvedValue(undefined);
    cancel.mockReset().mockResolvedValue(undefined);
    vi.stubGlobal('Capacitor', { getPlatform: () => 'android', Plugins: { DailyNotification: {
      scheduleTaskNotification: schedule,
      cancelTaskNotification: cancel,
    } } });
  });

  afterEach(() => {
    localStorage.removeItem(ledgerKey);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('replaces old due-time alarms under the same IDs, then ignores unchanged payloads', async () => {
    localStorage.setItem(ledgerKey, JSON.stringify({
      'task:0': JSON.stringify({ id: 'task:0', at: Date.parse(endAt) }),
      'task:5': JSON.stringify({ id: 'task:5', at: Date.parse('2026-11-30T22:00:00') }),
    }));
    const reminders = taskReminders([range], -Infinity);
    await reconcileAndroidReminders(reminders);
    await reconcileAndroidReminders(reminders);
    expect(schedule).toHaveBeenCalledTimes(2);
    expect(schedule).toHaveBeenCalledWith(expect.objectContaining({
      id: 'task:0', at: Date.parse(startAt), displayAt: Date.parse(startAt), isAllDay: false,
    }));
    expect(schedule).toHaveBeenCalledWith(expect.objectContaining({
      id: 'task:5', at: Date.parse('2026-11-30T21:10:00'), displayAt: Date.parse(startAt), isAllDay: false,
    }));
    expect(cancel).not.toHaveBeenCalled();
  });

  it('cancels stale end-anchored alarms when the corrected trigger has already passed', async () => {
    vi.setSystemTime(new Date('2026-11-30T21:20:00'));
    localStorage.setItem(ledgerKey, JSON.stringify({ 'task:0': 'old', 'task:5': 'old' }));
    await reconcileAndroidReminders(taskReminders([range], -Infinity));
    expect(cancel.mock.calls).toEqual([[{ id: 'task:0' }], [{ id: 'task:5' }]]);
    expect(schedule).not.toHaveBeenCalled();
  });

  it('passes the all-day start and its timezone separately from the early trigger', async () => {
    const midnight = '2026-12-02T00:00:00+08:00';
    await reconcileAndroidReminders(taskReminders([{
      ...range, startAt: midnight, dueAt: '2026-12-04T00:00:00+08:00', isAllDay: true,
      timezone: 'Asia/Shanghai', reminderOffsets: [5],
    }], -Infinity));
    expect(schedule).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      id: 'task:5', at: Date.parse(midnight) - 300_000, displayAt: Date.parse(midnight),
      isAllDay: true, displayTimezone: 'Asia/Shanghai',
    }));
  });

  it('records successful scheduling even if a later bridge operation fails', async () => {
    schedule.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('bridge failed'));
    await expect(reconcileAndroidReminders(taskReminders([range], -Infinity))).rejects.toThrow('bridge failed');
    await reconcileAndroidReminders([]);
    expect(cancel).toHaveBeenCalledExactlyOnceWith({ id: 'task:0' });
  });

  it('falls back to an empty ledger when localStorage.getItem throws SecurityError', async () => {
    const getItemSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('Access denied', 'SecurityError');
    });
    try {
      await expect(reconcileAndroidReminders(taskReminders([range], -Infinity))).resolves.toBeUndefined();
      expect(schedule).toHaveBeenCalledTimes(2);
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      getItemSpy.mockRestore();
    }
  });

  it('falls back to an empty ledger when stored reminder JSON is corrupt or not a plain object', async () => {
    for (const raw of ['{corrupt-json', 'null', '["not-a-map"]', '"scalar"']) {
      schedule.mockClear();
      localStorage.setItem(ledgerKey, raw);
      await expect(reconcileAndroidReminders(taskReminders([range], -Infinity))).resolves.toBeUndefined();
      expect(schedule).toHaveBeenCalledTimes(2);
    }
  });

  it('completes scheduling even when localStorage.setItem throws QuotaExceededError', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('Quota exceeded', 'QuotaExceededError');
    });
    try {
      await expect(reconcileAndroidReminders(taskReminders([range], -Infinity))).resolves.toBeUndefined();
      expect(schedule).toHaveBeenCalledTimes(2);
    } finally {
      setItemSpy.mockRestore();
    }
  });
});

describe('reminder delivery channel', () => {
  const invoke = vi.fn();

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(workday);
    invoke.mockReset();
    setReminderDiagnostic(null);
    getReminderCards().forEach((card) => dismissReminderCard(card.key));
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('opens the self-drawn desktop card even when the main window is focused', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'show_desktop_reminder_card') return { fallback: false };
      return undefined;
    });
    await deliverReminder(reminder, true, 'card');
    expect(invoke).toHaveBeenCalledWith('show_desktop_reminder_card',
      expect.objectContaining({ payload: expect.objectContaining({
        taskId: 'task', title: 'Submit', dueAt: new Date(reminder.at).toISOString(),
        timing: expect.objectContaining({ startAt, endAt }),
      }) }));
    expect(invoke).not.toHaveBeenCalledWith('show_task_reminder', expect.anything());
    expect(getReminderCards()).toEqual([]);
    expect(getReminderDiagnostic()).toBeNull();
  });

  it('opens the self-drawn desktop card when the window is minimized', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'get_main_window_state') return { minimized: true, focused: false, visible: true };
      if (command === 'show_desktop_reminder_card') return { fallback: false };
      return undefined;
    });
    await deliverReminder(reminder, true, 'card');
    expect(invoke).toHaveBeenCalledWith('show_desktop_reminder_card',
      expect.objectContaining({ payload: expect.objectContaining({ taskId: 'task', title: 'Submit' }) }));
    expect(invoke).not.toHaveBeenCalledWith('show_task_reminder', expect.anything());
    expect(getReminderCards()).toEqual([]);
  });

  it('records a diagnostic and lets the native retry show one formatted fallback toast', async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === 'show_desktop_reminder_card') return { fallback: true, reason: 'no webview' };
      return undefined;
    });
    await deliverReminder(reminder, true, 'card');
    expect(invoke).not.toHaveBeenCalledWith('show_task_reminder', expect.anything());
    expect(invoke.mock.calls.filter(([call]) => call === 'show_desktop_reminder_card')).toHaveLength(2);
    expect(invoke.mock.calls[0]?.[1].fallbackBody).toBeUndefined();
    expect(invoke.mock.calls[1]?.[1].fallbackBody).toBe('今天, 21:15 - 22:05\nDo it');
    expect(getReminderDiagnostic()?.reason).toContain('no webview');
  });

  it('goes straight to the OS toast for the toast preference without querying window state', async () => {
    invoke.mockResolvedValue(undefined);
    await deliverReminder(reminder, true, 'toast');
    expect(invoke.mock.calls.map((call) => call[0])).not.toContain('get_main_window_state');
    expect(invoke).toHaveBeenCalledWith('show_task_reminder', { taskId: 'task', title: 'Submit', body: '今天, 21:15 - 22:05\nDo it' });
  });

  it('keeps the in-app card on web while the page is visible', async () => {
    invoke.mockResolvedValue(undefined);
    await deliverReminder(reminder, false, 'card');
    expect(invoke).not.toHaveBeenCalled();
    expect(getReminderCards().map((card) => card.key)).toEqual([cardKey]);
  });

  it('sends a reminder body with task start and end to background web notifications', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const notification = vi.fn(function () { return {}; });
    vi.stubGlobal('Notification', Object.assign(notification, { permission: 'granted' }));
    try {
      await deliverReminder(reminder, false, 'card');
      expect(notification).toHaveBeenCalledWith('Submit', {
        tag: `dailyos-task-${cardKey}`, body: '今天, 21:15 - 22:05\nDo it',
      });
    } finally {
      visibility.mockRestore();
    }
  });

  it('fires both foreground timers at their corrected timestamps', async () => {
    const stop = scheduleForegroundReminders(taskReminders([range], Date.now()), false);
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(getReminderCards()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(getReminderCards()).toMatchObject([{ at: Date.parse('2026-11-30T21:10:00') }]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(getReminderCards()).toMatchObject([
      { at: Date.parse('2026-11-30T21:10:00') }, { at: Date.parse(startAt) },
    ]);
    stop();
  });

  it('clears a task snooze while its reminder card is hidden', async () => {
    await deliverReminder(reminder, false, 'card');
    snoozeReminderCard(getReminderCards()[0]!, 5);
    clearReminderCardsForTask('task');
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(getReminderCards()).toEqual([]);
  });

  it('delivers habit reminders with entityType and entityId to app cards and desktop cards', async () => {
    const habit = {
      id: 'h1',
      userId: 'u1',
      name: 'Plan the day',
      icon: 'sparkles',
      colorHex: '#4F78C8',
      frequency: { type: 'daily', schedule: 'daily' },
      targetCount: 1,
      reminderTime: '21:30',
      sortOrder: 0,
      archivedAt: null,
      version: 1,
      createdAt: '2026-11-01T00:00:00Z',
      updatedAt: '2026-11-01T00:00:00Z',
      deletedAt: null,
    } as Habit;
    const [slot] = habitReminders([habit], [], workday.getTime(), 1);
    expect(slot).toBeDefined();

    await deliverReminder(slot!, false, 'card');
    expect(getReminderCards()).toMatchObject([{
      entityType: 'habit',
      entityId: 'h1',
      taskId: 'h1',
      title: 'Plan the day',
    }]);
    clearReminderCardsForEntity('habit', 'h1');
    expect(getReminderCards()).toEqual([]);

    invoke.mockImplementation(async (command: string) => (
      command === 'show_desktop_reminder_card' ? { fallback: false } : undefined
    ));
    await deliverReminder(slot!, true, 'card');
    expect(invoke).toHaveBeenCalledWith('show_desktop_reminder_card', expect.objectContaining({
      payload: expect.objectContaining({
        entityType: 'habit',
        entityId: 'h1',
        taskId: 'h1',
        title: 'Plan the day',
      }),
    }));

    invoke.mockClear();
    await deliverReminder(slot!, true, 'toast');
    expect(invoke).toHaveBeenCalledWith('show_task_reminder', expect.objectContaining({
      entityType: 'habit',
      entityId: 'h1',
      taskId: 'h1',
      title: 'Plan the day',
    }));
  });
});

describe('habit reminders', () => {
  const baseHabit = (overrides: Partial<Habit> = {}): Habit => ({
    id: 'habit-1',
    userId: 'user-1',
    name: 'Plan the day',
    icon: 'sparkles',
    colorHex: '#4F78C8',
    frequency: { type: 'daily', schedule: 'daily' },
    targetCount: 1,
    reminderTime: '09:00',
    sortOrder: 0,
    archivedAt: null,
    version: 1,
    createdAt: '2026-11-01T00:00:00Z',
    updatedAt: '2026-11-01T00:00:00Z',
    deletedAt: null,
    ...overrides,
  });

  const makeCheckin = (overrides: Partial<HabitCheckin> = {}): HabitCheckin => ({
    id: 'checkin-1',
    userId: 'user-1',
    habitId: 'habit-1',
    checkinDate: '2026-11-30',
    timezone: 'UTC',
    count: 1,
    note: null,
    version: 2,
    createdAt: '2026-11-30T08:00:00Z',
    updatedAt: '2026-11-30T08:00:00Z',
    deletedAt: null,
    ...overrides,
  });

  // 2026-11-30 is a Monday (local calendar time).
  const mondayMorning = new Date(2026, 10, 30, 8, 0, 0).getTime();

  it('skips deleted, archived, missing-time, and unscheduled habits', () => {
    const slots = habitReminders([
      baseHabit({ id: 'deleted', deletedAt: '2026-11-29T00:00:00Z' }),
      baseHabit({ id: 'archived', archivedAt: '2026-11-29T00:00:00Z' }),
      baseHabit({ id: 'no-time', reminderTime: null }),
      baseHabit({ id: 'weekends-only', frequency: { type: 'daily', schedule: 'weekends' } }),
      baseHabit({ id: 'active', reminderTime: '09:00:00' }),
    ], [], mondayMorning, 1);

    expect(slots).toHaveLength(1);
    expect(slots[0]).toMatchObject({
      id: 'habit:active:2026-11-30',
      entityType: 'habit',
      entityId: 'active',
      taskId: 'active',
      title: 'Plan the day',
      at: new Date(2026, 10, 30, 9, 0, 0).getTime(),
    });
  });

  it('suppresses today when check-in count reaches targetCount without canceling future days', () => {
    const habit = baseHabit({ targetCount: 2, reminderTime: '09:00' });
    const partial = habitReminders([habit], [makeCheckin({ count: 1, version: 3 })], mondayMorning, 3);
    expect(partial.map((item) => item.id)).toEqual([
      'habit:habit-1:2026-11-30',
      'habit:habit-1:2026-12-01',
      'habit:habit-1:2026-12-02',
    ]);
    expect(partial[0]).toMatchObject({ version: 3, checkinCount: 1, targetCount: 2 });

    const doneToday = habitReminders([habit], [makeCheckin({ count: 2, version: 4 })], mondayMorning, 3);
    expect(doneToday.map((item) => item.id)).toEqual([
      'habit:habit-1:2026-12-01',
      'habit:habit-1:2026-12-02',
    ]);
  });

  it('builds a rolling 7-day window honoring weekday schedules', () => {
    const weekdays = baseHabit({
      id: 'weekday-habit',
      frequency: { type: 'daily', schedule: 'weekdays' },
      reminderTime: '09:00',
    });
    const slots = habitReminders([weekdays], [], mondayMorning, 7);
    // Mon Nov 30 through Fri Dec 4 = 5 weekday slots; Sat Dec 5 & Sun Dec 6 skipped.
    expect(slots.map((item) => item.id)).toEqual([
      'habit:weekday-habit:2026-11-30',
      'habit:weekday-habit:2026-12-01',
      'habit:weekday-habit:2026-12-02',
      'habit:weekday-habit:2026-12-03',
      'habit:weekday-habit:2026-12-04',
    ]);
  });

  it('retains the delivered habit slot for Android reconciliation until the day rolls over', () => {
    const habits = [baseHabit()];
    const elapsed = new Date(2026, 10, 30, 10).getTime();
    const nextDay = new Date(2026, 11, 1, 8).getTime();
    const android = { retainElapsed: true };

    expect(habitReminders(habits, [], elapsed)).toEqual([]);
    expect(habitReminders(habits, [], elapsed, 1, android))
      .toEqual(habitReminders(habits, [], mondayMorning));
    expect(habitReminders(habits, [], nextDay, 1, android).map(({ id }) => id))
      .toEqual(['habit:habit-1:2026-12-01']);
  });
});
