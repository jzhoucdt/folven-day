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

vi.mock('../lib/haptics', () => ({ haptics: { fire: vi.fn() } }));

let reducedMotionMatches = false;
const reducedMotionListeners = new Set<() => void>();
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  writable: true,
  value: vi.fn().mockImplementation((query: string) => {
    const isReducedQuery = query.includes('prefers-reduced-motion');
    const mql = {
      get matches() { return isReducedQuery ? reducedMotionMatches : false; },
      media: query,
      onchange: null,
      addListener: (cb: () => void) => { if (isReducedQuery) reducedMotionListeners.add(cb); },
      removeListener: (cb: () => void) => { if (isReducedQuery) reducedMotionListeners.delete(cb); },
      addEventListener: (_type: string, cb: () => void) => { if (isReducedQuery) reducedMotionListeners.add(cb); },
      removeEventListener: (_type: string, cb: () => void) => { if (isReducedQuery) reducedMotionListeners.delete(cb); },
      dispatchEvent: vi.fn(),
    };
    return mql;
  }),
});

function setReducedMotion(matches: boolean) {
  reducedMotionMatches = matches;
  reducedMotionListeners.forEach((cb) => cb());
}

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

describe('welcome card CTA, starter chips, and mobile empty state', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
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
  });

  it('focuses and highlights the desktop quick-add input when clicking Add a task on the welcome card', async () => {
    await act(async () => root.render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={() => {}}
        onToggleTask={() => {}}
        showWelcome
      />,
    ));

    const addBtn = within(container).getByRole('button', { name: 'Add a task' });
    const quickInput = within(container).getByRole('textbox', { name: /Add a task to/i }) as HTMLInputElement;
    const quickForm = quickInput.closest('form');
    expect(quickForm).toBeTruthy();

    await act(async () => { addBtn.click(); });

    expect(document.activeElement).toBe(quickInput);
    expect(quickForm?.getAttribute('data-welcome-focused')).toBe('true');
    expect(document.querySelector('[role="dialog"]')).toBeNull();

    await act(async () => { quickInput.blur(); });
    expect(quickForm?.getAttribute('data-welcome-focused')).toBeNull();
  });

  it('opens the mobile HalfSheet quick-add drawer when clicking Add a task on mobile', async () => {
    await act(async () => root.render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={() => {}}
        onToggleTask={() => {}}
        isMobile
        showWelcome
      />,
    ));

    const addBtn = within(container).getByRole('button', { name: 'Add a task' });
    await act(async () => { addBtn.click(); });

    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.textContent).toContain('New task');
  });

  it('renders starter chips instead of Sync & AI MCP discovery and guards against rapid double-clicks', async () => {
    const added: { title: string; dueDate: string; listId: string }[] = [];
    let releaseFirst!: () => void;
    const onAddTask = vi.fn((newTask: { title: string; dueDate: string; listId: string }) => {
      added.push({ title: newTask.title, dueDate: newTask.dueDate, listId: newTask.listId });
      return new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
    });

    await act(async () => root.render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={onAddTask}
        onToggleTask={() => {}}
        syncMode="local"
        onOpenSync={() => {}}
        showWelcome
      />,
    ));

    expect(container.textContent).not.toContain('Set up sync & AI');
    expect(container.textContent).not.toContain('Claude / ChatGPT MCP');
    expect(container.textContent).toContain("it's up to you.");
    expect(container.textContent).not.toContain('it\u2019s');

    const chip1 = within(container).getByRole('button', { name: "Plan today's top 3 priorities" });
    const chip2 = within(container).getByRole('button', { name: 'Review inbox for 10 min' });
    const chip3 = within(container).getByRole('button', { name: 'Take a 15-min walk' });
    const sampleBtn = within(container).getByRole('button', { name: 'Try a sample day →' });
    expect(chip1).toBeTruthy();
    expect(chip2).toBeTruthy();
    expect(chip3).toBeTruthy();
    expect(sampleBtn).toBeTruthy();

    await act(async () => {
      chip1.click();
      chip1.click();
    });
    expect(onAddTask).toHaveBeenCalledTimes(1);
    expect(chip1.hasAttribute('disabled')).toBe(true);
    expect(sampleBtn.hasAttribute('disabled')).toBe(true);
    expect(added[0]).toEqual({
      title: "Plan today's top 3 priorities",
      dueDate: currentDate(),
      listId: 'inbox',
    });

    await act(async () => {
      releaseFirst();
      await Promise.resolve();
    });
    expect(chip1.hasAttribute('disabled')).toBe(false);
  });

  it('creates all three starter tasks once when clicking Try a sample day', async () => {
    const addedTitles: string[] = [];
    const resolvers: (() => void)[] = [];
    const onAddTask = vi.fn((newTask: { title: string }) => {
      addedTitles.push(newTask.title);
      return new Promise<void>((resolve) => {
        resolvers.push(resolve);
      });
    });

    await act(async () => root.render(
      <TasksView
        tasks={[]}
        activeList="inbox"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={onAddTask}
        onToggleTask={() => {}}
        showWelcome
      />,
    ));

    const sampleBtn = within(container).getByRole('button', { name: 'Try a sample day →' });
    await act(async () => {
      sampleBtn.click();
      sampleBtn.click();
    });

    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        resolvers.shift()?.();
        await Promise.resolve();
      });
    }

    expect(addedTitles).toEqual([
      "Plan today's top 3 priorities",
      'Review inbox for 10 min',
      'Take a 15-min walk',
    ]);
  });

  it('renders mobile empty-state copy on mobile and desktop copy on desktop', async () => {
    await act(async () => root.render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={() => {}}
        onToggleTask={() => {}}
        isMobile
        showWelcome={false}
      />,
    ));
    expect(container.textContent).toContain('Tap + below to add a task.');
    expect(container.textContent).not.toContain('Use the field above to add a task.');

    await act(async () => root.render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={() => {}}
        onAddTask={() => {}}
        onToggleTask={() => {}}
        isMobile={false}
        showWelcome={false}
      />,
    ));
    expect(container.textContent).toContain('Use the field above to add a task.');
    expect(container.textContent).not.toContain('Tap + below to add a task.');
  });

  it('uses ASCII apostrophes in English welcome variants', async () => {
    for (const syncMode of ['local', 'cloud', 'self-hosted'] as const) {
      await act(async () => root.render(
        <TasksView
          tasks={[]}
          activeList="today"
          selectedTaskId={null}
          onSelectTask={() => {}}
          onAddTask={() => {}}
          onToggleTask={() => {}}
          syncMode={syncMode}
          showWelcome
        />,
      ));
      expect(container.textContent).toContain("it's up to you.");
      expect(container.textContent).not.toContain('\u2019');
      if (syncMode === 'self-hosted') {
        expect(container.textContent).toContain("You're connected");
      }
    }
  });
});

describe('completion dwell, FLIP reflow, and collapsible sections', () => {
  let container: HTMLElement;
  let root: Root;
  let toggleCalls: Array<[string, boolean]>;
  let observedTasks: Task[];

  beforeEach(() => {
    toggleCalls = [];
    setReducedMotion(false);
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    setReducedMotion(false);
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

  function findButton(label: string): HTMLButtonElement | undefined {
    return [...container.querySelectorAll('button')].find((candidate) =>
      candidate.getAttribute('aria-label') === label || candidate.textContent?.trim().startsWith(label));
  }

  async function click(target: HTMLButtonElement) {
    await act(async () => target.click());
  }

  async function renderHarness(
    initialTasks: Task[],
    options: {
      activeList?: string;
      todayHabits?: Array<{ id: string; name: string; color: string; completedToday: boolean; note?: string }>;
    } = {},
  ) {
    let setListExternal: ((next: string) => void) | undefined;
    function Harness() {
      const [items, setItems] = useState(initialTasks);
      const [list, setList] = useState(options.activeList ?? 'today');
      observedTasks = items;
      setListExternal = setList;
      return (
        <TasksView
          tasks={items.map((item) => toTaskView(item, [], [], [], [], new Date()))}
          activeList={list}
          selectedTaskId={null}
          onSelectTask={() => {}}
          onAddTask={() => {}}
          onSetTaskPinned={(id, isPinned) => {
            setItems((current) => current.map((item) => (item.id === id ? { ...item, isPinned } : item)));
          }}
          onToggleTask={(id, completed) => {
            toggleCalls.push([id, completed]);
            setItems((current) => current.map((item) => (item.id === id
              ? { ...item, status: completed ? 'completed' : 'todo' } : item)));
          }}
          todayHabits={(options.todayHabits ?? []) as never}
        />
      );
    }
    await act(async () => root.render(<Harness />));
    return {
      switchList: async (next: string) => {
        await act(async () => setListExternal?.(next));
      },
    };
  }

  it('holds active and overdue tasks in place for 240ms with checked state before moving to completed', async () => {
    const today = toIso(currentDate());
    const overdue = toIso(`${currentDate(-2)}T10:00`);
    await renderHarness([
      task('Overdue item', overdue),
      task('Today item', today),
    ]);

    const todayBox = button('完成 Today item · 无优先级');
    await click(todayBox);
    // Optimistic persistence fires immediately
    expect(observedTasks.find((item) => item.id === 'Today item')?.status).toBe('completed');
    // Still dwelling in active list with checked visual state and excluded from completed section
    expect(button('完成 Today item · 无优先级').getAttribute('aria-pressed')).toBe('true');
    expect(findButton('已完成')).toBeUndefined();

    await act(async () => vi.advanceTimersByTimeAsync(200));
    expect(button('完成 Today item · 无优先级').getAttribute('aria-pressed')).toBe('true');
    expect(findButton('已完成')).toBeUndefined();

    await act(async () => vi.advanceTimersByTimeAsync(40));
    expect(findButton('已完成')).toBeDefined();
    expect(button('撤销完成 Today item · 无优先级')).toBeDefined();

    // Overdue task also dwells for 240ms before leaving the overdue section
    const overdueBox = button('完成 Overdue item · 无优先级');
    await click(overdueBox);
    expect(button('完成 Overdue item · 无优先级').getAttribute('aria-pressed')).toBe('true');
    await act(async () => vi.advanceTimersByTimeAsync(239));
    expect(button('完成 Overdue item · 无优先级').getAttribute('aria-pressed')).toBe('true');
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(findButton('已过期')).toBeUndefined();
  });

  it('bypasses the 240ms completion dwell immediately when prefers-reduced-motion is active', async () => {
    setReducedMotion(true);
    await renderHarness([task('Quick done', toIso(currentDate()))]);
    await click(button('完成 Quick done · 无优先级'));
    expect(observedTasks[0]?.status).toBe('completed');
    expect(findButton('已完成')).toBeDefined();
    expect(button('撤销完成 Quick done · 无优先级')).toBeDefined();
  });

  it('allows rapid sequential completions with independent dwell timers and no duplicate onToggleTask calls', async () => {
    const today = toIso(currentDate());
    await renderHarness([task('Task A', today), task('Task B', today)]);

    await click(button('完成 Task A · 无优先级'));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await click(button('完成 Task B · 无优先级'));

    expect(toggleCalls).toEqual([['Task A', true], ['Task B', true]]);
    // Both are dwelling at t=100ms
    expect(button('完成 Task A · 无优先级').getAttribute('aria-pressed')).toBe('true');
    expect(button('完成 Task B · 无优先级').getAttribute('aria-pressed')).toBe('true');

    // At t=240ms, Task A exits while Task B continues dwelling
    await act(async () => vi.advanceTimersByTimeAsync(140));
    expect(button('撤销完成 Task A · 无优先级')).toBeDefined();
    expect(button('完成 Task B · 无优先级').getAttribute('aria-pressed')).toBe('true');

    // At t=340ms, Task B exits cleanly too
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(button('撤销完成 Task B · 无优先级')).toBeDefined();
    expect(toggleCalls).toEqual([['Task A', true], ['Task B', true]]);
  });

  it('cancels pending dwell timers on undo, re-toggle, list switch, and unmount', async () => {
    const today = toIso(currentDate());
    const { switchList } = await renderHarness([
      task('Undo task', today),
      task('Retoggle task', today),
      task('Switch task', today),
    ]);

    // 1. Undo during dwell restores active state and cancels dwell
    await click(button('完成 Undo task · 无优先级'));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await click(button('已完成 1 项，撤销'));
    expect(observedTasks.find((item) => item.id === 'Undo task')?.status).toBe('todo');
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(button('完成 Undo task · 无优先级').getAttribute('aria-pressed')).toBe('false');
    expect(findButton('已完成')).toBeUndefined();

    // 2. Clicking a dwelling task again unchecks it and cancels dwell
    await click(button('完成 Retoggle task · 无优先级'));
    await act(async () => vi.advanceTimersByTimeAsync(100));
    await click(button('完成 Retoggle task · 无优先级'));
    expect(observedTasks.find((item) => item.id === 'Retoggle task')?.status).toBe('todo');
    await act(async () => vi.advanceTimersByTimeAsync(300));
    expect(button('完成 Retoggle task · 无优先级').getAttribute('aria-pressed')).toBe('false');

    // 3. Switching lists clears pending dwell timers
    await click(button('完成 Switch task · 无优先级'));
    await switchList('inbox');
    // Only the 3000ms undo snackbar timer may remain; no dwell timer leaks on unmount
    await act(async () => root.unmount());
    expect(vi.getTimerCount()).toBe(0);
  });

  it('applies FLIP transform glides to surviving sibling rows on reorder and skips them under reduced motion', async () => {
    const today = toIso(currentDate());
    await renderHarness([
      task('First task', today),
      task('Second task', today),
    ], { activeList: 'inbox' });

    const firstRow = button('完成 First task · 无优先级').closest('div.group') as HTMLElement;
    const secondRow = button('完成 Second task · 无优先级').closest('div.group') as HTMLElement;
    expect(firstRow).toBeTruthy();
    expect(secondRow).toBeTruthy();

    let firstCalls = 0;
    vi.spyOn(firstRow, 'getBoundingClientRect').mockImplementation(() => {
      firstCalls += 1;
      const top = firstCalls === 1 ? 0 : 60;
      return {
        top, left: 0, right: 300, bottom: top + 50, width: 300, height: 50, x: 0, y: top, toJSON: () => {},
      };
    });
    vi.spyOn(secondRow, 'getBoundingClientRect').mockImplementation(() => ({
      top: 60, left: 0, right: 300, bottom: 110, width: 300, height: 50, x: 0, y: 60, toJSON: () => {},
    }));

    const pinSecond = secondRow.querySelector<HTMLButtonElement>('button[aria-label="置顶"]')!;
    const animation = { cancel: vi.fn(), onfinish: null };
    const animate = vi.fn(() => animation);
    Object.defineProperty(firstRow, 'animate', { value: animate });

    await click(pinSecond);
    expect(animate).toHaveBeenCalledWith(
      [{ transform: 'translate(0px, -60px)' }, { transform: 'none' }],
      expect.objectContaining({ duration: 220 }),
    );
    expect(firstRow.style.transform).toBe('');

    await act(async () => setReducedMotion(true));
    expect(animation.cancel).toHaveBeenCalledOnce();
    animate.mockClear();
    await click(pinSecond);
    expect(pinSecond.getAttribute('aria-label')).toBe('置顶');
    expect(firstRow.style.transform).toBe('');
    expect(animate).not.toHaveBeenCalled();
  });

  it('toggles Today Habits and Completed sections smoothly with synchronized aria-expanded and inert', async () => {
    const today = toIso(currentDate());
    await renderHarness(
      [task('Done item', today, { status: 'completed' })],
      {
        activeList: 'today',
        todayHabits: [{ id: 'h-1', name: 'Drink water', color: '#2DBE60', completedToday: false }],
      },
    );

    const habitsToggle = button('今日习惯');
    const habitsPanel = document.getElementById(habitsToggle.getAttribute('aria-controls')!);
    expect(habitsToggle.getAttribute('aria-expanded')).toBe('true');
    expect(habitsPanel?.hasAttribute('inert')).toBe(false);

    await click(habitsToggle);
    expect(habitsToggle.getAttribute('aria-expanded')).toBe('false');
    expect(habitsPanel?.hasAttribute('inert')).toBe(true);

    const completedToggle = button('已完成');
    const completedPanel = document.getElementById(completedToggle.getAttribute('aria-controls')!);
    expect(completedToggle.getAttribute('aria-expanded')).toBe('true');
    expect(completedPanel?.hasAttribute('inert')).toBe(false);

    await click(completedToggle);
    expect(completedToggle.getAttribute('aria-expanded')).toBe('false');
    expect(completedPanel?.hasAttribute('inert')).toBe(true);
  });
});
