import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { axe } from 'vitest-axe';
import type { Task } from '../types/domain';
import { currentDate, toIso } from '../features/tasks/taskData';
import { useI18nStore } from '../i18n';

const mocks = vi.hoisted(() => ({
  tasks: [] as unknown[],
  empty: [] as unknown[],
  preferences: { weekColorMode: 'project', weekViewColor: null, weekViewOpacity: 0.85 } as Record<string, unknown>,
}));

vi.mock('../runtime', () => ({
  useEntities: (type: string) => (type === 'task' ? mocks.tasks : mocks.empty),
  usePreferences: () => mocks.preferences,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  updatePreferences: vi.fn(async () => ''),
  upsertEntity: vi.fn(async () => ''),
}));

import { CalendarView } from './CalendarView';

const A11Y_CONTRACT_RULES = [
  'nested-interactive',
  'aria-allowed-attr',
  'aria-required-children',
  'aria-prohibited-attr',
];

function timedTask(id: string, title: string, hour: number, status: Task['status'] = 'todo'): Task {
  const start = `${String(hour).padStart(2, '0')}:00`;
  const end = `${String(hour + 1).padStart(2, '0')}:00`;
  return {
    id,
    userId: 'user',
    title,
    status,
    priority: 1,
    createdAt: '2026-01-01',
    sortOrder: 0,
    tagIds: [],
    reminderOffsets: [],
    dueAt: toIso(`${currentDate()}T${start}`),
    startAt: toIso(`${currentDate()}T${start}`),
    endAt: toIso(`${currentDate()}T${end}`),
  } as unknown as Task;
}

describe('CalendarView accessibility contracts', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    mocks.tasks = [];
    useI18nStore.getState().setLanguage('system');
  });

  it('has zero nested-interactive or ARIA contract violations across todo, completed, and abandoned cards', async () => {
    mocks.tasks = [
      timedTask('cal-todo', 'Morning deep work', 9, 'todo'),
      timedTask('cal-done', 'Design sync', 11, 'completed'),
      timedTask('cal-abandoned', 'Cancelled meeting', 14, 'abandoned'),
    ];

    const { container } = render(
      <CalendarView
        isDark={false}
        isMobile={false}
        onCreateTask={() => {}}
        onOpenTask={() => {}}
        onToggleTask={async () => {}}
      />,
    );

    const results = await axe(container, {
      runOnly: { type: 'rule', values: A11Y_CONTRACT_RULES },
    });
    expect(results.violations).toEqual([]);
  });

  it('renders sibling open and completion buttons on calendar cards without nesting', () => {
    const onOpenTask = vi.fn();
    const onToggleTask = vi.fn(async () => {});
    mocks.tasks = [timedTask('cal-1', 'Afternoon sprint', 15, 'todo')];

    const { container } = render(
      <CalendarView
        isDark={false}
        isMobile={false}
        onCreateTask={() => {}}
        onOpenTask={onOpenTask}
        onToggleTask={onToggleTask}
      />,
    );

    const card = container.querySelector<HTMLElement>('[data-task-id="cal-1"]');
    expect(card).not.toBeNull();
    expect(card?.getAttribute('role')).toBeNull();
    expect(card?.getAttribute('tabindex')).toBeNull();

    const toggleButton = card!.querySelector<HTMLButtonElement>('[data-complete-toggle]');
    const primaryButton = card!.querySelector<HTMLButtonElement>('.interactive-row-primary');
    expect(toggleButton).not.toBeNull();
    expect(primaryButton).not.toBeNull();
    expect(primaryButton!.contains(toggleButton!)).toBe(false);
    expect(toggleButton!.contains(primaryButton!)).toBe(false);

    fireEvent.click(toggleButton!);
    expect(onToggleTask).toHaveBeenCalledExactlyOnceWith('cal-1', true);
    expect(onOpenTask).not.toHaveBeenCalled();

    fireEvent.click(primaryButton!);
    expect(onOpenTask).toHaveBeenCalledExactlyOnceWith('cal-1');
  });
});
