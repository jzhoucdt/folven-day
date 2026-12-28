// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from './i18n';
import type { Habit, Task } from './types/domain';
import { useWorkspaceData } from './useWorkspaceData';

const storeFixtures = vi.hoisted(() => ({
  tasks: [] as Task[],
  habits: [] as Habit[],
}));

vi.mock('./lib/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('./lib/apiClient')>(),
  apiClient: {
    getWorkspaceKey: () => '',
    requestBlob: async () => new Blob(),
  },
}));
vi.mock('./storage/db', () => ({
  getDb: () => ({
    tasks: { get: async () => undefined, toArray: async () => [] },
    tags: { toArray: async () => [] },
    taskAttachmentUploads: { bulkPut: async () => undefined },
  }),
}));
vi.mock('./lib/describeError', () => ({
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));
vi.mock('./storage/syncEngine', () => ({
  getSyncEngine: () => ({
    enqueueMutation: async () => undefined,
    refreshSnapshot: async () => undefined,
  }),
}));
vi.mock('./storage/entityHooks', () => ({
  useEntities: (type: string) => {
    if (type === 'habit') return storeFixtures.habits.slice();
    return [];
  },
  useTaskEntities: () => ({ entities: storeFixtures.tasks.slice(), ready: true }),
  useUserId: () => 'test-user',
}));

afterEach(() => {
  cleanup();
  storeFixtures.tasks = [];
  storeFixtures.habits = [];
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
});

describe('useWorkspaceData malformed record resilience', () => {
  it('skips malformed task and habit records, logs console warnings, and sets a non-blocking notice', async () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    useI18nStore.getState().setLanguage('en-US');

    const validTask: Task = {
      id: 'task-valid',
      userId: 'test-user',
      version: 1,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      deletedAt: null,
      title: 'Healthy task',
      projectId: null,
      content: null,
      priority: 1,
      status: 'todo',
      isAllDay: true,
      startAt: null,
      endAt: null,
      dueAt: '2026-12-21',
      completedAt: null,
      timezone: null,
      rrule: null,
      tagIds: [],
      reminderOffsets: [],
      sortOrder: 0,
    };

    const malformedTask = {
      ...validTask,
      id: 'task-broken',
      title: 'Broken task',
      tagIds: null,
      sortOrder: 1,
    } as unknown as Task;

    const validHabit: Habit = {
      id: 'habit-valid',
      userId: 'test-user',
      version: 1,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      deletedAt: null,
      name: 'Morning walk',
      colorHex: '#2DBE60',
      icon: 'sparkles',
      frequency: { type: 'daily', category: 'Health' },
      targetCount: 1,
      reminderTime: null,
      sortOrder: 0,
      archivedAt: null,
    };

    const malformedHabit = {
      ...validHabit,
      id: 'habit-broken',
      name: 'Broken habit',
      frequency: null,
      sortOrder: 1,
    } as unknown as Habit;

    storeFixtures.tasks = [validTask, malformedTask];
    storeFixtures.habits = [validHabit, malformedHabit];

    const now = new Date('2026-12-21T10:00:00Z');
    const { result } = renderHook(() => useWorkspaceData(now));

    expect(result.current.tasks).toHaveLength(1);
    expect(result.current.tasks[0]?.id).toBe('task-valid');
    expect(result.current.habits).toHaveLength(1);
    expect(result.current.habits[0]?.id).toBe('habit-valid');
    expect(result.current.allHabits).toHaveLength(1);

    await waitFor(() => {
      expect(result.current.notice).toBe('Skipped 2 malformed local record(s); the rest of your workspace is unaffected.');
    });

    expect(warnSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy.mock.calls.some(([msg]) => String(msg).includes('habit-broken'))).toBe(true);
    expect(warnSpy.mock.calls.some(([msg]) => String(msg).includes('task-broken'))).toBe(true);
  });
});
