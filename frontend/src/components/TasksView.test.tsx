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
