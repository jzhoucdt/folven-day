import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import type { Task } from '../types/domain';
import { currentDate, toIso } from '../features/tasks/taskData';
import { useI18nStore } from '../i18n';
import { toTaskView } from '../utils/viewData';
import { TasksView } from './TasksView';

const A11Y_CONTRACT_RULES = [
  'nested-interactive',
  'aria-allowed-attr',
  'aria-required-children',
  'aria-prohibited-attr',
];

function makeTask(id: string, title: string, overrides: Partial<Task> = {}): Task {
  return {
    id,
    userId: 'user',
    version: 1,
    createdAt: '2026-01-01',
    updatedAt: '2026-01-01',
    deletedAt: null,
    title,
    projectId: null,
    content: null,
    priority: 2,
    status: 'todo',
    isAllDay: false,
    startAt: null,
    endAt: null,
    dueAt: toIso(`${currentDate()}T10:00`),
    completedAt: null,
    timezone: null,
    rrule: null,
    tagIds: [],
    reminderOffsets: [],
    sortOrder: 0,
    ...overrides,
  };
}

describe('TasksView accessibility contracts', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
    vi.restoreAllMocks();
  });

  it('has zero nested-interactive or ARIA contract violations on active, overdue, completed, and abandoned rows', async () => {
    const now = new Date();
    const tasks = [
      toTaskView(
        makeTask('t-today', 'Prepare sprint demo', {
          priority: 3,
          content: 'Verify accessibility gates',
          rrule: { freq: 'DAILY' },
          reminderOffsets: [0, 5],
        }),
        [],
        [
          {
            id: 'sub-1',
            taskId: 't-today',
            userId: 'user',
            version: 1,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
            deletedAt: null,
            title: 'Run axe checks',
            isCompleted: true,
            sortOrder: 0,
          },
          {
            id: 'sub-2',
            taskId: 't-today',
            userId: 'user',
            version: 1,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
            deletedAt: null,
            title: 'Capture screenshots',
            isCompleted: false,
            sortOrder: 1,
          },
        ],
        [],
        [],
        now,
      ),
      toTaskView(
        makeTask('t-overdue', 'Overdue follow-up', {
          dueAt: toIso(`${currentDate(-2)}T09:00`),
        }),
        [],
        [],
        [],
        [],
        now,
      ),
      toTaskView(
        makeTask('t-done', 'Shipped release', {
          status: 'completed',
          completedAt: now.toISOString(),
        }),
        [],
        [],
        [],
        [],
        now,
      ),
      toTaskView(
        makeTask('t-abandoned', 'Dropped experiment', {
          status: 'abandoned',
        }),
        [],
        [],
        [],
        [],
        now,
      ),
    ];

    const { container } = render(
      <TasksView
        tasks={tasks}
        activeList="today"
        selectedTaskId="t-today"
        onSelectTask={() => {}}
        onAddTask={() => {}}
        onToggleTask={() => {}}
      />,
    );

    const results = await axe(container, {
      runOnly: { type: 'rule', values: A11Y_CONTRACT_RULES },
    });
    expect(results.violations).toEqual([]);
  });

  it('uses sibling primary and checkbox buttons without nesting while preserving selection and completion clicks', () => {
    const onSelectTask = vi.fn();
    const onToggleTask = vi.fn();
    const tasks = [
      toTaskView(makeTask('t-1', 'Review ARIA contracts'), [], [], [], [], new Date()),
    ];

    const { container } = render(
      <TasksView
        tasks={tasks}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={onSelectTask}
        onAddTask={() => {}}
        onToggleTask={onToggleTask}
      />,
    );

    const row = container.querySelector('.interactive-row-surface');
    expect(row).not.toBeNull();
    expect(row?.getAttribute('role')).toBeNull();
    expect(row?.getAttribute('tabindex')).toBeNull();

    const checkbox = screen.getByRole('button', { name: 'Complete Review ARIA contracts' });
    const primary = screen.getByRole('button', { name: 'Review ARIA contracts' });
    expect(primary.contains(checkbox)).toBe(false);
    expect(checkbox.contains(primary)).toBe(false);

    fireEvent.click(checkbox);
    expect(onToggleTask).toHaveBeenCalledExactlyOnceWith('t-1', true);
    expect(onSelectTask).not.toHaveBeenCalled();

    fireEvent.click(primary);
    expect(onSelectTask).toHaveBeenCalledExactlyOnceWith('t-1');
  });
});
