// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from './i18n';
import type { Habit, Task } from './types/domain';
import { useWorkspaceData } from './useWorkspaceData';

const storeFixtures = vi.hoisted(() => ({
  tasks: [] as Task[],
  habits: [] as Habit[],
  workspaceKey: '',
  taskById: new Map<string, Task>(),
  bulkPut: vi.fn(async () => undefined),
  refreshSnapshot: vi.fn(async () => undefined),
  syncNow: vi.fn(),
}));

vi.mock('./runtime', () => ({
  apiClient: {
    getWorkspaceKey: () => storeFixtures.workspaceKey,
    requestBlob: async () => new Blob(),
  },
  getDb: () => ({
    tasks: {
      get: async (id: string) => storeFixtures.taskById.get(id),
      toArray: async () => [],
    },
    tags: { toArray: async () => [] },
    taskAttachmentUploads: { bulkPut: storeFixtures.bulkPut },
  }),
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  getSyncEngine: () => ({
    enqueueMutation: async () => undefined,
    refreshSnapshot: storeFixtures.refreshSnapshot,
    syncNow: storeFixtures.syncNow,
  }),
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
  storeFixtures.workspaceKey = '';
  storeFixtures.taskById.clear();
  storeFixtures.bulkPut.mockClear();
  storeFixtures.refreshSnapshot.mockClear();
  storeFixtures.syncNow.mockClear();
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

describe('useWorkspaceData uploadAttachments', () => {
  const baseTask: Task = {
    id: 'task-1',
    userId: 'test-user',
    version: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    deletedAt: null,
    title: 'Task with attachments',
    projectId: null,
    content: null,
    priority: 1,
    status: 'todo',
    isAllDay: true,
    startAt: null,
    endAt: null,
    dueAt: null,
    completedAt: null,
    timezone: null,
    rrule: null,
    tagIds: [],
    reminderOffsets: [],
    sortOrder: 0,
  };

  it('queues files without calling refreshSnapshot or syncNow when the parent task already has a server version', async () => {
    storeFixtures.workspaceKey = 'workspace-1';
    storeFixtures.taskById.set(baseTask.id, baseTask);
    const { result } = renderHook(() => useWorkspaceData(new Date('2026-12-21T10:00:00Z')));
    const files = [
      new File(['a'], 'a.txt', { type: 'text/plain' }),
      new File(['b'], 'b.txt', { type: 'text/plain' }),
    ];

    await result.current.uploadAttachments(baseTask.id, files);

    expect(storeFixtures.bulkPut).toHaveBeenCalledTimes(1);
    expect(storeFixtures.bulkPut).toHaveBeenCalledWith([
      expect.objectContaining({ userId: 'test-user', taskId: 'task-1', filename: 'a.txt' }),
      expect.objectContaining({ userId: 'test-user', taskId: 'task-1', filename: 'b.txt' }),
    ]);
    expect(storeFixtures.refreshSnapshot).not.toHaveBeenCalled();
    expect(storeFixtures.syncNow).not.toHaveBeenCalled();
  });

  it('schedules syncNow without calling refreshSnapshot when the parent task is newly created locally (version 0)', async () => {
    storeFixtures.workspaceKey = 'workspace-1';
    storeFixtures.taskById.set('task-local', { ...baseTask, id: 'task-local', version: 0 });
    const { result } = renderHook(() => useWorkspaceData(new Date('2026-12-21T10:00:00Z')));
    const files = [new File(['hello'], 'hello.txt', { type: 'text/plain' })];

    await result.current.uploadAttachments('task-local', files);

    expect(storeFixtures.bulkPut).toHaveBeenCalledTimes(1);
    expect(storeFixtures.refreshSnapshot).not.toHaveBeenCalled();
    expect(storeFixtures.syncNow).toHaveBeenCalledTimes(1);
  });
});
