import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types/domain';
import { currentDate, taskDay, toIso } from '../features/tasks/taskData';
import { rescheduleTaskDay } from '../features/tasks/taskTiming';
import { toTaskView } from '../utils/viewData';
import { TasksView } from './TasksView';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { useI18nStore } from '../i18n';

beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
afterEach(() => useI18nStore.getState().setLanguage('system'));

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function task(id: string, dueAt: string | null, scheduling: Partial<Task> = {}): Task {
  return {
    id, userId: 'user', title: id, status: 'todo', dueAt, priority: 0, createdAt: '2026-01-01',
    sortOrder: 0, tagIds: [], reminderOffsets: [], ...scheduling,
  } as Task;
}

describe('Today task groups', () => {
  let container: HTMLElement;
  let root: Root;
  let original: Task;
  let observedTasks: Task[];

  const onSelectTask = vi.fn();

  async function render(tasks: Task[], activeList = 'today') {
    function Harness() {
      const [items, setItems] = useState(tasks);
      observedTasks = items;
      return <TasksView
        tasks={items.map((item) => toTaskView(item, [], [], [], [], new Date()))}
        activeList={activeList}
        selectedTaskId={null}
        onSelectTask={onSelectTask}
        onAddTask={() => {}}
        onSetTaskPinned={(id, isPinned) => {
          setItems((current) => current.map((item) => item.id === id ? { ...item, isPinned } : item));
        }}
        onToggleTask={(id, completed) => {
          setItems((current) => current.map((item) => item.id === id
            ? { ...item, status: completed ? 'completed' : 'todo' } : item));
        }}
        onRescheduleTask={async (ids) => {
          const moved = items.filter((item) => ids.includes(item.id));
          setItems((current) => current.map((item) => ids.includes(item.id)
            ? { ...item, ...rescheduleTaskDay(item, currentDate()) } : item));
          return {
            count: moved.length,
            undo: async () => {
              setItems((current) => current.map((item) => moved.find(({ id }) => id === item.id) ?? item));
            },
          };
        }}
      />;
    }
    await act(async () => root.render(<Harness />));
  }

  beforeEach(() => {
    onSelectTask.mockClear();
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    original = task('Overdue task', toIso(`${currentDate(-2)}T10:00`), {
      startAt: toIso(`${currentDate(-2)}T10:00`),
      endAt: toIso(`${currentDate(-2)}T11:00`),
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  function button(label: string): HTMLButtonElement {
    const match = [...container.querySelectorAll('button')].find((candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim().startsWith(label));
    expect(match).toBeDefined();
    return match!;
  }

  async function click(target: HTMLButtonElement) {
    await act(async () => target.click());
  }

  function taskOrder() {
    return [...container.querySelectorAll<HTMLButtonElement>('button[aria-label]')].flatMap((element) => {
      const label = element.getAttribute('aria-label') ?? '';
      const title = label.match(/^(?:完成|撤销完成) (.+?)(?: · .+)?$/)?.[1];
      return title ? [title] : [];
    });
  }

  it('pins Today tasks above overdue rows and keeps completed pins in the closed group', async () => {
    const today = toIso(currentDate());
    await render([
      original,
      task('Open today', today),
      task('Closed pin', today, { status: 'completed', isPinned: true }),
      task('Pinned today', today, { isPinned: true }),
    ]);
    expect(taskOrder()).toEqual(['Pinned today', 'Overdue task', 'Open today', 'Closed pin']);

    const row = button('完成 Pinned today · 无优先级').closest('div.group');
    const unpin = row?.querySelector<HTMLButtonElement>('button[aria-label="取消置顶"]');
    expect(unpin).toBeTruthy();
    expect(unpin?.querySelector('svg')?.classList.contains('fill-current')).toBe(true);
    await click(unpin!);
    expect(taskOrder()).toEqual(['Overdue task', 'Open today', 'Pinned today', 'Closed pin']);
    expect(onSelectTask).not.toHaveBeenCalled();

    const openRow = button('完成 Open today · 无优先级').closest('div.group');
    const pin = openRow?.querySelector<HTMLButtonElement>('button[aria-label="置顶"]');
    expect(pin).toBeTruthy();
    await click(pin!);
    expect(taskOrder()).toEqual(['Open today', 'Overdue task', 'Pinned today', 'Closed pin']);
  });

  it('keeps overdue pins visible when the overdue group is collapsed and includes them in rollover', async () => {
    await render([original, { ...original, id: 'Pinned late', title: 'Pinned late', isPinned: true }]);
    const overdueGroup = button('已过期');
    await click(overdueGroup);
    expect(button('完成 Pinned late · 无优先级').closest('[inert]')).toBeNull();
    expect(button('完成 Overdue task · 无优先级').closest('[inert]')).not.toBeNull();
    await click(button('顺延'));
    expect(observedTasks.map(taskDay)).toEqual([currentDate(), currentDate()]);
  });

  it.each(['inbox', 'next7', 'filter', 'project-1'])('preserves task order inside pinned and regular groups in %s', async (activeList) => {
    const base = { projectId: activeList === 'project-1' ? activeList : null };
    const today = toIso(currentDate());
    await render([
      task('First regular', today, base),
      task('First pin', today, { ...base, isPinned: true }),
      task('Second regular', today, { ...base, isPinned: false }),
      task('Second pin', today, { ...base, isPinned: true }),
    ], activeList);
    expect(taskOrder()).toEqual(['First pin', 'Second pin', 'First regular', 'Second regular']);
  });

  it('keeps pins first when searching the list', async () => {
    await render([
      task('Rent current', null),
      task('Unrelated pin', null, { isPinned: true }),
      task('Rent reminder', null, { isPinned: true }),
    ], 'inbox');
    const search = within(container).getByRole('textbox', { name: '搜索任务或 #标签...' });
    expect(search).toBeTruthy();
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      setValue?.call(search, 'rent');
      search?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(taskOrder()).toEqual(['Rent reminder', 'Rent current']);
  });

  it('separates overdue and today tasks and restores the original times within five seconds', async () => {
    await render([original, task('Today task', toIso(currentDate())), task('Future task', toIso(currentDate(1)))]);
    const section = button('已过期').closest('section');
    expect(section?.textContent).toContain('Overdue task');
    expect(section?.textContent).not.toContain('Today task');
    expect(container.textContent).toContain('Today task');
    expect(container.textContent).not.toContain('Future task');

    const toggle = button('已过期');
    await click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(document.getElementById(toggle.getAttribute('aria-controls')!)?.hasAttribute('inert')).toBe(true);

    await click(button('顺延'));
    expect(observedTasks[0]?.dueAt).toBe(toIso(`${currentDate()}T10:00`));
    expect(container.querySelector('[role="status"]')?.textContent).toContain('已顺延 1 项');
    await act(async () => vi.advanceTimersByTimeAsync(4900));
    await click(button('已顺延 1 项，撤销'));
    expect(observedTasks[0]).toMatchObject({
      dueAt: original.dueAt, startAt: original.startAt, endAt: original.endAt,
    });
  });

  it('expires rollover undo after five seconds', async () => {
    await render([original]);
    await click(button('顺延'));
    await act(async () => vi.advanceTimersByTimeAsync(5000));
    const undo = container.querySelector<HTMLButtonElement>('[role="status"] button');
    if (undo) await click(undo);
    expect(observedTasks[0]?.dueAt).toBe(toIso(`${currentDate()}T10:00`));
  });

  it('moves an all-day task to today in the task timezone', async () => {
    const dueAt = `${currentDate(-2)}T00:00:00+14:00`;
    await render([task('Overseas task', dueAt, { isAllDay: true, timezone: 'Pacific/Kiritimati' })]);
    await click(button('顺延'));
    expect(taskDay(observedTasks[0]!)).toBe(currentDate());
    await click(button('已顺延 1 项，撤销'));
    expect(observedTasks[0]?.dueAt).toBe(dueAt);
  });

  it('allows completion to be undone for three seconds', async () => {
    await render([task('Today task', toIso(currentDate()))]);
    await click(button('完成 Today task · 无优先级'));
    expect(observedTasks[0]?.status).toBe('completed');
    await act(async () => vi.advanceTimersByTimeAsync(2900));
    await click(button('已完成 1 项，撤销'));
    expect(observedTasks[0]?.status).toBe('todo');

    await click(button('完成 Today task · 无优先级'));
    await act(async () => vi.advanceTimersByTimeAsync(3000));
    const undo = container.querySelector<HTMLButtonElement>('[role="status"] button');
    if (undo) await click(undo);
    expect(observedTasks[0]?.status).toBe('completed');
  });

  it('keeps abandoned tasks out of overdue and lets them be restored', async () => {
    await render([
      task('Dropped overdue', toIso(`${currentDate(-2)}T10:00`), { status: 'abandoned' }),
      task('Dropped today', toIso(currentDate()), { status: 'abandoned' }),
      task('Open today', toIso(currentDate())),
    ]);
    expect(container.textContent).not.toContain('已过期');
    expect(container.textContent).not.toContain('Dropped overdue');
    expect(button('已放弃').textContent).toContain('已放弃 (1)');
    expect(container.textContent).toContain('Dropped today');

    await click(button('恢复任务 Dropped today · 无优先级'));
    expect(observedTasks.find(({ id }) => id === 'Dropped today')?.status).toBe('todo');
    expect(container.querySelector('[role="status"]')).toBeNull();
  });

  it('renders active, overdue, completed, and abandoned rows with sibling native buttons and no nested interactive controls', async () => {
    const selected: string[] = [];
    const items = [
      original,
      task('Active task', toIso(currentDate()), { priority: 3 }),
      task('Done task', toIso(currentDate()), { status: 'completed' }),
      task('Abandoned task', toIso(currentDate()), { status: 'abandoned' }),
    ];
    await act(async () => root.render(
      <TasksView
        tasks={items.map((item) => toTaskView(item, [], [], [], [], new Date()))}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={(id) => selected.push(id)}
        onAddTask={() => {}}
        onToggleTask={() => {}}
        onSetTaskPinned={() => {}}
        onRescheduleTask={async () => ({ count: 0, undo: async () => {} })}
      />,
    ));

    for (const interactive of container.querySelectorAll('button, [role="button"]')) {
      expect(interactive.querySelector('button, [role="button"], a[href], input, select, textarea')).toBeNull();
    }

    for (const [title, label] of [
      ['Overdue task', 'Overdue task'],
      ['Active task', 'Active task'],
      ['Done task', 'Done task'],
      ['Abandoned task', '已放弃Abandoned task'],
    ] as const) {
      const select = button(label);
      expect(select.textContent).toContain(title);
      expect(select.classList.contains('fv-focus-ring')).toBe(true);
      await click(select);
    }
    expect(selected).toEqual(['Overdue task', 'Active task', 'Done task', 'Abandoned task']);
  });

  it('renders Today Habits rows with HabitCheckCircle motion indicator and no nested buttons', async () => {
    const toggled: string[] = [];
    const habits = [
      {
        id: 'habit-1',
        name: 'Drink water',
        category: 'health' as const,
        targetLabel: 'Daily',
        color: '#2DBE60',
        streak: 2,
        bestStreak: 4,
        completedToday: false,
        weekHistory: [false, false, false, false, false, true, false],
        archived: false,
        note: '',
      },
      {
        id: 'habit-2',
        name: 'Read book',
        category: 'other' as const,
        targetLabel: 'Daily',
        color: '#5A4FD8',
        streak: 5,
        bestStreak: 5,
        completedToday: true,
        weekHistory: [false, false, false, false, false, true, true],
        archived: false,
        note: '',
      },
    ];

    await act(async () => root.render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={() => {}}
        onToggleTask={() => {}}
        onRescheduleTask={async () => ({ count: 0, undo: async () => {} })}
        todayHabits={habits}
        onToggleHabit={(id) => toggled.push(id)}
      />,
    ));

    const habitButtons = [...container.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].filter((el) =>
      el.textContent?.includes('Drink water') || el.textContent?.includes('Read book'));
    expect(habitButtons).toHaveLength(2);
    for (const row of habitButtons) {
      expect(row.querySelector('button, [role="button"], a[href], input, select, textarea')).toBeNull();
    }

    const uncheckedRow = habitButtons[0];
    const checkedRow = habitButtons[1];
    expect(uncheckedRow?.getAttribute('aria-pressed')).toBe('false');
    expect(uncheckedRow?.querySelector('svg')).toBeNull();
    expect(checkedRow?.getAttribute('aria-pressed')).toBe('true');
    expect(checkedRow?.querySelector('svg path')).not.toBeNull();
    expect(checkedRow?.querySelector('span')?.style.backgroundColor).toBe('rgb(90, 79, 216)');

    if (uncheckedRow) await click(uncheckedRow);
    expect(toggled).toEqual(['habit-1']);
  });
});

describe('quick-add reminder defaults', () => {
  let container: HTMLElement;
  let root: Root;
  let captured: { task: unknown; schedule?: DateTimeRangeValue }[];

  async function render(activeList: 'today' | 'inbox') {
    captured = [];
    function Harness() {
      return <TasksView
        tasks={[]}
        activeList={activeList}
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={(task, schedule) => { captured.push({ task, schedule }); }}
        onToggleTask={() => {}}
        onRescheduleTask={async () => ({ count: 0, undo: async () => {} })}
      />;
    }
    await act(async () => root.render(<Harness />));
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  async function submitQuickAdd(title: string) {
    const input = container.querySelector('input[placeholder*="添加任务"]') as HTMLInputElement;
    expect(input).toBeDefined();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, title);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const submit = [...container.querySelectorAll<HTMLButtonElement>('button[type="submit"]')].find((button) => button.textContent?.includes('添加'));
    expect(submit).toBeDefined();
    await act(async () => { submit!.click(); });
  }

  it('seeds on-time and five-minute reminders when the quick-add list already has a date anchor', async () => {
    await render('today');
    await submitQuickAdd('买牛奶');
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([0, 5]);
  });

  it('submits an explicit empty reminder array when there is no date anchor', async () => {
    await render('inbox');
    await submitQuickAdd('随手记');
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([]);
  });
});
