import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { apiClient } from './lib/apiClient';
import { setTauriEventListener, type ReminderAction } from './native/tauriBridge';
import { startNativeWorkspace } from './runtime';
import { getDb, type DailyOSDB } from './storage/db';
import { toDateKey } from './features/habits/habitSchedule';
import type { Habit, HabitCheckin } from './types/domain';

type TauriWindow = Window & {
  __TAURI_INTERNALS__?: { invoke?: (command: string, args?: Record<string, unknown>) => Promise<unknown> };
};

function makeHabit(overrides: Partial<Habit> = {}): Habit {
  const now = '2026-12-28T08:00:00.000Z';
  return {
    id: 'habit-1',
    userId: 'user-1',
    name: 'Morning Run',
    icon: null,
    colorHex: null,
    frequency: { type: 'daily' },
    targetCount: 2,
    reminderTime: '08:30',
    archivedAt: null,
    sortOrder: 0,
    version: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeCheckin(overrides: Partial<HabitCheckin> = {}): HabitCheckin {
  const now = '2026-12-28T08:00:00.000Z';
  return {
    id: 'checkin-1',
    userId: 'user-1',
    habitId: 'habit-1',
    checkinDate: toDateKey(new Date()),
    timezone: 'UTC',
    count: 1,
    note: null,
    version: 1,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

describe('startNativeWorkspace desktop habit reminder actions (real Dexie schema)', () => {
  let testCounter = 0;
  let database: DailyOSDB;
  let invokeMock: ReturnType<typeof vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>>;
  let actionHandler: ((payload: ReminderAction) => void) | undefined;
  let stopWorkspace: (() => void) | undefined;

  beforeEach(() => {
    testCounter += 1;
    apiClient.setBaseUrl(`https://dailyos-habit-action-${testCounter}.example.test`);
    apiClient.setTokens({ accessToken: 'test-token', refreshToken: 'test-refresh', userId: 'user-1' });
    database = getDb();

    invokeMock = vi.fn<(command: string, args?: Record<string, unknown>) => Promise<unknown>>().mockResolvedValue(undefined);
    (window as TauriWindow).__TAURI_INTERNALS__ = { invoke: invokeMock };
    actionHandler = undefined;
    setTauriEventListener(async (event, handler) => {
      if (event === 'dailyos://task-reminder-action') {
        actionHandler = (payload) => handler({ event, id: 1, payload: payload as never });
      }
      return () => {
        if (event === 'dailyos://task-reminder-action') actionHandler = undefined;
      };
    });
  });

  afterEach(async () => {
    stopWorkspace?.();
    stopWorkspace = undefined;
    setTauriEventListener(undefined);
    delete (window as TauriWindow).__TAURI_INTERNALS__;
    apiClient.setTokens(null);
    apiClient.setBaseUrl('');
    database.close();
    await database.delete();
  });

  it('completes a desktop habit reminder without throwing SchemaError and increments today check-in', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const today = toDateKey(new Date());
      await database.habits.put(makeHabit({ id: 'habit-1', userId: 'user-1', targetCount: 2 }));
      await database.habitCheckins.put(makeCheckin({
        id: 'other-user-checkin',
        userId: 'user-2',
        habitId: 'habit-1',
        checkinDate: today,
        count: 99,
      }));
      await database.habitCheckins.put(makeCheckin({
        id: 'deleted-checkin',
        userId: 'user-1',
        habitId: 'habit-1',
        checkinDate: today,
        count: 99,
        deletedAt: '2026-12-28T08:10:00.000Z',
      }));

      stopWorkspace = startNativeWorkspace('user-1');
      await vi.waitFor(() => {
        expect(actionHandler).toBeDefined();
      });

      actionHandler?.({ taskId: 'habit-1', entityType: 'habit', entityId: 'habit-1', action: 'complete' });

      let savedId = '';
      await vi.waitFor(async () => {
        const savedCheckins = (await database.habitCheckins.toArray()).filter(
          (entry) => entry.userId === 'user-1' && !entry.deletedAt && entry.habitId === 'habit-1' && entry.checkinDate === today,
        );
        expect(savedCheckins).toHaveLength(1);
        expect(savedCheckins[0]?.count).toBe(1);
        savedId = savedCheckins[0]?.id ?? '';
      });
      expect(errorSpy).not.toHaveBeenCalled();

      // A second completion increments the existing check-in from 1 to 2.
      actionHandler?.({ taskId: 'habit-1', entityType: 'habit', entityId: 'habit-1', action: 'complete' });
      await vi.waitFor(async () => {
        const updated = await database.habitCheckins.get(savedId);
        expect(updated?.count).toBe(2);
      });
      expect(errorSpy).not.toHaveBeenCalled();

      // A third completion is ignored because targetCount (2) is already reached.
      actionHandler?.({ taskId: 'habit-1', entityType: 'habit', entityId: 'habit-1', action: 'complete' });
      await new Promise((resolve) => setTimeout(resolve, 30));

      const unchanged = await database.habitCheckins.get(savedId);
      expect(unchanged?.count).toBe(2);
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it('snoozes a desktop habit reminder and re-notifies after the snooze interval when still incomplete', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const realSetTimeout = globalThis.setTimeout;
    let snoozeCallback: (() => void) | undefined;
    let snoozeDelayMs: number | undefined;
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (typeof fn === 'function' && delay === 10 * 60_000) {
        snoozeCallback = () => fn(...args);
        snoozeDelayMs = delay;
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn as (...a: unknown[]) => void, delay, ...args);
    }) as unknown as typeof setTimeout);

    try {
      await database.habits.put(makeHabit({ id: 'habit-2', userId: 'user-1', name: 'Read 20 pages', targetCount: 1 }));

      stopWorkspace = startNativeWorkspace('user-1');
      await vi.waitFor(() => {
        expect(actionHandler).toBeDefined();
      });

      actionHandler?.({ taskId: 'habit-2', entityType: 'habit', entityId: 'habit-2', action: 'snooze', minutes: 10 });
      expect(snoozeDelayMs).toBe(10 * 60_000);
      expect(snoozeCallback).toBeDefined();
      expect(invokeMock).not.toHaveBeenCalledWith('show_task_reminder', expect.anything());

      snoozeCallback?.();

      await vi.waitFor(() => {
        expect(invokeMock).toHaveBeenCalledWith('show_task_reminder', expect.objectContaining({
          taskId: 'habit-2',
          entityType: 'habit',
          entityId: 'habit-2',
          title: 'Read 20 pages',
        }));
      });
      expect(errorSpy).not.toHaveBeenCalled();
    } finally {
      setTimeoutSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });

  it('skips snooze re-notification if the habit was completed before the snooze timer fired', async () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const realSetTimeout = globalThis.setTimeout;
    let snoozeCallback: (() => void) | undefined;
    const setTimeoutSpy = vi.spyOn(globalThis, 'setTimeout').mockImplementation(((
      fn: TimerHandler,
      delay?: number,
      ...args: unknown[]
    ) => {
      if (typeof fn === 'function' && delay === 5 * 60_000) {
        snoozeCallback = () => fn(...args);
        return 0 as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(fn as (...a: unknown[]) => void, delay, ...args);
    }) as unknown as typeof setTimeout);

    try {
      const today = toDateKey(new Date());
      await database.habits.put(makeHabit({ id: 'habit-3', userId: 'user-1', name: 'Meditate', targetCount: 1 }));

      stopWorkspace = startNativeWorkspace('user-1');
      await vi.waitFor(() => {
        expect(actionHandler).toBeDefined();
      });

      actionHandler?.({ taskId: 'habit-3', entityType: 'habit', entityId: 'habit-3', action: 'snooze', minutes: 5 });
      expect(snoozeCallback).toBeDefined();

      await database.habitCheckins.put(makeCheckin({
        id: 'completed-checkin',
        userId: 'user-1',
        habitId: 'habit-3',
        checkinDate: today,
        count: 1,
      }));

      snoozeCallback?.();
      await new Promise((resolve) => realSetTimeout(resolve, 30));

      expect(errorSpy).not.toHaveBeenCalled();
      expect(invokeMock).not.toHaveBeenCalledWith('show_task_reminder', expect.anything());
    } finally {
      setTimeoutSpy.mockRestore();
      errorSpy.mockRestore();
    }
  });
});
