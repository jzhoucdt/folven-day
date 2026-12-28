import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { useI18nStore } from './i18n';
import type { Attachment, Habit, HabitCheckin, Project, SmartFilter, Subtask, SyncEntities, SyncEntityType, Tag, Task, TaskComment } from './types/domain';
import { useWorkspaceData } from './useWorkspaceData';
import * as viewData from './utils/viewData';

const baseMeta = {
  userId: 'user-1',
  version: 1,
  createdAt: '2026-06-01T00:00:00Z',
  updatedAt: '2026-06-01T00:00:00Z',
  deletedAt: null,
};

const store = vi.hoisted(() => ({
  tasks: [] as readonly Task[],
  projects: [] as readonly Project[],
  tags: [] as readonly Tag[],
  subtasks: [] as readonly Subtask[],
  comments: [] as readonly TaskComment[],
  attachments: [] as readonly Attachment[],
  filters: [] as readonly SmartFilter[],
  habits: [] as readonly Habit[],
  checkins: [] as readonly HabitCheckin[],
}));

vi.mock('./lib/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('./lib/apiClient')>(),
  apiClient: {
    getAccessToken: () => undefined,
    getSessionId: () => undefined,
    getSyncMode: () => 'local',
    getUserId: () => 'user-1',
    getWorkspaceKey: () => '',
    request: async () => [],
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
    subscribeRevocation: () => () => undefined,
    subscribeSession: () => () => undefined,
  },
}));
vi.mock('./lib/describeError', () => ({
  describeError: (error: unknown) => String(error),
}));
vi.mock('./storage/db', () => ({
  getDb: () => ({
    outbox: { toArray: async () => [] },
    taskAttachmentUploads: { where: () => ({ equals: () => ({ sortBy: async () => [] }) }) },
  }),
}));
vi.mock('./storage/syncEngine', () => ({
  getSyncEngine: () => ({
    enqueueMutation: async () => 'ok',
    subscribeEvents: () => () => undefined,
  }),
  setSessionRevokedHandler: () => undefined,
}));
vi.mock('./storage/profileStore', () => ({
  refreshProfile: async () => undefined,
}));
vi.mock('./native/nativeWorkspace', () => ({
  startNativeWorkspace: () => () => undefined,
}));
vi.mock('./storage/preferencesStore', () => ({
  syncPendingPreferences: async () => undefined,
  usePreferences: () => ({}),
}));
vi.mock('./storage/entityHooks', () => ({
  useEntities: <T extends SyncEntityType>(type: T): SyncEntities[T][] => {
    switch (type) {
      case 'project': return store.projects as unknown as SyncEntities[T][];
      case 'tag': return store.tags as unknown as SyncEntities[T][];
      case 'subtask': return store.subtasks as unknown as SyncEntities[T][];
      case 'taskComment': return store.comments as unknown as SyncEntities[T][];
      case 'attachment': return store.attachments as unknown as SyncEntities[T][];
      case 'smartFilter': return store.filters as unknown as SyncEntities[T][];
      case 'habit': return store.habits as unknown as SyncEntities[T][];
      case 'habitCheckin': return store.checkins as unknown as SyncEntities[T][];
      default: return [] as SyncEntities[T][];
    }
  },
  useTaskEntities: () => ({ entities: store.tasks as Task[], ready: true }),
  useUserId: () => 'user-1',
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

function seedFrozenEntities() {
  store.projects = Object.freeze([
    { ...baseMeta, id: 'proj-b', name: 'Beta', parentId: null, colorHex: '#E5484D', icon: null, sortOrder: 2, isFolder: false },
    { ...baseMeta, id: 'proj-a', name: 'Alpha', parentId: null, colorHex: '#5E8BC7', icon: null, sortOrder: 1, isFolder: false },
  ]);
  store.tags = Object.freeze([
    { ...baseMeta, id: 'tag-1', name: 'Work', colorHex: '#5E8BC7', opacity: 1, sortOrder: 1 },
    { ...baseMeta, id: 'tag-2', name: 'Home', colorHex: '#2DBE60', opacity: 1, sortOrder: 2 },
  ]);
  store.tasks = Object.freeze([
    {
      ...baseMeta,
      id: 'task-2',
      title: 'Tomorrow task',
      projectId: 'proj-a',
      content: null,
      priority: 1,
      status: 'todo',
      isAllDay: true,
      startAt: null,
      endAt: null,
      dueAt: '2026-06-16',
      completedAt: null,
      timezone: null,
      rrule: null,
      tagIds: ['tag-1'],
      reminderOffsets: [],
      sortOrder: 2,
    },
    {
      ...baseMeta,
      id: 'task-1',
      title: 'Today urgent task',
      projectId: null,
      content: null,
      priority: 3,
      status: 'todo',
      isAllDay: true,
      startAt: null,
      endAt: null,
      dueAt: '2026-06-15',
      completedAt: null,
      timezone: null,
      rrule: null,
      tagIds: ['tag-1', 'tag-2'],
      reminderOffsets: [],
      sortOrder: 1,
    },
    {
      ...baseMeta,
      id: 'task-3',
      title: 'Abandoned task',
      projectId: 'proj-a',
      content: null,
      priority: 3,
      status: 'abandoned',
      isAllDay: true,
      startAt: null,
      endAt: null,
      dueAt: '2026-06-15',
      completedAt: null,
      timezone: null,
      rrule: null,
      tagIds: ['tag-1'],
      reminderOffsets: [],
      sortOrder: 3,
    },
  ]);
  store.subtasks = Object.freeze([]);
  store.comments = Object.freeze([]);
  store.attachments = Object.freeze([]);
  store.filters = Object.freeze([]);
  store.habits = Object.freeze([
    {
      ...baseMeta,
      id: 'habit-2',
      name: 'Archived habit',
      colorHex: '#888888',
      icon: 'sparkles',
      frequency: { type: 'daily', category: 'Health' },
      targetCount: 1,
      reminderTime: null,
      sortOrder: 2,
      archivedAt: '2026-05-01T00:00:00Z',
    },
    {
      ...baseMeta,
      id: 'habit-1',
      name: 'Morning walk',
      colorHex: '#2DBE60',
      icon: 'sparkles',
      frequency: { type: 'daily', category: 'Health' },
      targetCount: 1,
      reminderTime: null,
      sortOrder: 1,
      archivedAt: null,
    },
  ]);
  store.checkins = Object.freeze([
    { ...baseMeta, id: 'chk-1', habitId: 'habit-1', checkinDate: '2026-06-15', count: 1, timezone: 'UTC', note: null },
  ]);
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useI18nStore.getState().setLanguage('system');
  window.history.replaceState(null, '', window.location.pathname);
});

describe('useWorkspaceData memoization and invalidation', () => {
  it('does not mutate entity arrays, computes allHabits once, and skips recomputation on same-day now ticks', () => {
    useI18nStore.getState().setLanguage('en-US');
    seedFrozenEntities();

    const taskSpy = vi.spyOn(viewData, 'toTaskView');
    const habitSpy = vi.spyOn(viewData, 'habitView');

    const { result, rerender } = renderHook(({ now }) => useWorkspaceData(now), {
      initialProps: { now: new Date('2026-06-15T10:00:00') },
    });

    // Sorted copies without mutating frozen source arrays
    expect(result.current.records.map((r) => r.id)).toEqual(['task-1', 'task-2', 'task-3']);
    expect(result.current.projects.map((p) => p.id)).toEqual(['proj-a', 'proj-b']);
    expect(result.current.allHabits.map((h) => h.id)).toEqual(['habit-1', 'habit-2']);
    expect(result.current.habits.map((h) => h.id)).toEqual(['habit-1']);

    // Called once per task and once per habit (not twice per active habit)
    expect(taskSpy).toHaveBeenCalledTimes(3);
    expect(habitSpy).toHaveBeenCalledTimes(2);

    const initialTasks = result.current.tasks;
    const initialAllHabits = result.current.allHabits;
    const initialHabits = result.current.habits;
    const initialHabitDays = result.current.habitDays;
    const initialCustomLists = result.current.customLists;
    const initialTagColors = result.current.tagColors;

    taskSpy.mockClear();
    habitSpy.mockClear();

    // Same-day 30-second and multi-hour ticks must not re-run toTaskView or habitView
    rerender({ now: new Date('2026-06-15T10:00:30') });
    rerender({ now: new Date('2026-06-15T23:59:30') });

    expect(taskSpy).not.toHaveBeenCalled();
    expect(habitSpy).not.toHaveBeenCalled();
    expect(result.current.tasks).toBe(initialTasks);
    expect(result.current.allHabits).toBe(initialAllHabits);
    expect(result.current.habits).toBe(initialHabits);
    expect(result.current.habitDays).toBe(initialHabitDays);
    expect(result.current.customLists).toBe(initialCustomLists);
    expect(result.current.tagColors).toBe(initialTagColors);
  });

  it('recomputes dueLabel, lunarTag, and habitDays on midnight rollover and locale change', () => {
    useI18nStore.getState().setLanguage('en-US');
    seedFrozenEntities();

    const { result, rerender } = renderHook(({ now }) => useWorkspaceData(now), {
      initialProps: { now: new Date('2026-06-15T23:59:30') },
    });

    expect(result.current.tasks.find((t) => t.id === 'task-1')?.dueLabel).toBe('Today');
    expect(result.current.tasks.find((t) => t.id === 'task-2')?.dueLabel).not.toBe('Today');
    expect(viewData.dayKey(result.current.habitDays.at(-1)!)).toBe('2026-06-15');
    const enLunar = result.current.tasks.find((t) => t.id === 'task-2')?.lunarTag;

    // Cross midnight to 2026-06-16
    rerender({ now: new Date('2026-06-16T00:00:00') });

    expect(result.current.tasks.find((t) => t.id === 'task-1')?.dueLabel).not.toBe('Today');
    expect(result.current.tasks.find((t) => t.id === 'task-2')?.dueLabel).toBe('Today');
    expect(viewData.dayKey(result.current.habitDays.at(-1)!)).toBe('2026-06-16');

    // Switch locale to zh-CN
    act(() => {
      useI18nStore.getState().setLanguage('zh-CN');
    });

    expect(result.current.tasks.find((t) => t.id === 'task-2')?.dueLabel).toBe('今天');
    const zhLunar = result.current.tasks.find((t) => t.id === 'task-2')?.lunarTag;
    expect(zhLunar).toBeTruthy();
    expect(zhLunar).not.toBe(enLunar);
  });
});

describe('Workspace UI memoization and sidebar counts', () => {
  it('does not re-run toTaskView or habitView on unrelated UI state changes and shows accurate sidebar counts', { timeout: 15_000 }, async () => {
    useI18nStore.getState().setLanguage('en-US');
    seedFrozenEntities();
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: media === '(min-width: 768px)' || media === '(width >= 1280px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    window.history.replaceState(null, '', '#/tasks');

    const taskSpy = vi.spyOn(viewData, 'toTaskView');
    const habitSpy = vi.spyOn(viewData, 'habitView');

    render(<App />);
    await waitFor(() => expect(screen.queryByRole('main')).toBeTruthy());

    const sidebar = within(screen.getByRole('complementary', { name: 'Task list navigation' }));
    // Verify single-pass sidebar counts match seeded tasks (excluding abandoned from open counts)
    expect(sidebar.getByRole('button', { name: /Inbox/ }).textContent).toContain('1');
    expect(sidebar.getByRole('button', { name: /Filters/ }).textContent).toContain('1');
    expect(sidebar.getByRole('button', { name: /Abandoned/ }).textContent).toContain('1');
    expect(sidebar.getByRole('button', { name: /^Alpha/ }).textContent).toContain('1');
    expect(sidebar.getByRole('button', { name: /^Beta/ }).textContent).toContain('0');
    expect(sidebar.getByRole('button', { name: /^Work/ }).textContent).toContain('2');
    expect(sidebar.getByRole('button', { name: /^Home/ }).textContent).toContain('1');

    taskSpy.mockClear();
    habitSpy.mockClear();

    // Unrelated UI state changes: toggle sidebar collapse/expand, switch list
    fireEvent.click(screen.getByRole('button', { name: 'Collapse lists' }));
    fireEvent.click(screen.getByRole('button', { name: 'Expand lists' }));
    fireEvent.click(within(screen.getByRole('complementary', { name: 'Task list navigation' })).getByRole('button', { name: /Inbox/ }));

    expect(taskSpy).not.toHaveBeenCalled();
    expect(habitSpy).not.toHaveBeenCalled();
  });
});
