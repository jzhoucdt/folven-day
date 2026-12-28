import 'fake-indexeddb/auto';
import { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { ActionMenu } from './ActionMenu';
import { HabitListPane } from '../features/habits/HabitListPane';
import { StatsView } from './StatsView';
import { ReminderToastCard } from './ReminderToastCard';
import { CalendarView } from './CalendarView';
import { TasksView } from './TasksView';

beforeEach(() => {
  useI18nStore.getState().setLanguage('en-US');
});

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
});

function BasicMenuHarness({ checkedIndex }: { checkedIndex?: number }) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <div>
      <button ref={triggerRef} type="button" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        Open menu
      </button>
      <button type="button">Outside button</button>
      <ActionMenu open={open} onClose={() => setOpen(false)} triggerRef={triggerRef} ariaLabel="Sample menu">
        {checkedIndex !== undefined ? (
          <>
            <button type="button" role="menuitemradio" aria-checked={checkedIndex === 0}>Item 1</button>
            <button type="button" role="menuitemradio" aria-checked={checkedIndex === 1}>Item 2</button>
            <button type="button" role="menuitemradio" aria-checked={checkedIndex === 2}>Item 3</button>
          </>
        ) : (
          <>
            <button type="button" role="menuitem">Item 1</button>
            <button type="button" role="menuitem" disabled>Disabled item</button>
            <button type="button" role="menuitem">Item 2</button>
            <button type="button" role="menuitem">Item 3</button>
          </>
        )}
      </ActionMenu>
    </div>
  );
}

describe('ActionMenu / useMenuKeyboard', () => {
  it('focuses first enabled item, supports ArrowDown/ArrowUp/Home/End wrapping, and restores focus on Escape', () => {
    render(<BasicMenuHarness />);
    const trigger = screen.getByRole('button', { name: 'Open menu' });
    trigger.focus();
    fireEvent.click(trigger);

    const item1 = screen.getByRole('menuitem', { name: 'Item 1' });
    const item2 = screen.getByRole('menuitem', { name: 'Item 2' });
    const item3 = screen.getByRole('menuitem', { name: 'Item 3' });

    expect(document.activeElement).toBe(item1);

    // ArrowDown skips disabled item
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item2);

    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(item3);

    // Wraps from last to first
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(item1);

    // Wraps from first to last
    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(item3);

    fireEvent.keyDown(document.activeElement!, { key: 'Home' });
    expect(document.activeElement).toBe(item1);

    // Escape closes and restores focus to trigger
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('focuses the checked radio item on open and closes on outside pointerdown', () => {
    render(<BasicMenuHarness checkedIndex={1} />);
    const trigger = screen.getByRole('button', { name: 'Open menu' });
    fireEvent.click(trigger);

    const item2 = screen.getByRole('menuitemradio', { name: 'Item 2' });
    expect(document.activeElement).toBe(item2);

    fireEvent.pointerDown(screen.getByRole('button', { name: 'Outside button' }));
    expect(screen.queryByRole('menu')).toBeNull();
  });
});

describe('Migrated role="menu" popovers', () => {
  it('HabitListPane focuses active radio item, navigates with arrows, and restores focus on Escape', () => {
    render(
      <HabitListPane
        habits={[]}
        days={[new Date('2026-12-21T00:00:00')]}
        checkins={[]}
        selectedId={null}
        tab="archived"
        onTab={vi.fn()}
        onSelect={vi.fn()}
        onToggleDate={vi.fn()}
        onAdd={vi.fn()}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Habits/i });
    trigger.focus();
    fireEvent.click(trigger);

    const items = screen.getAllByRole('menuitemradio');
    expect(items.length).toBe(2);
    expect(document.activeElement).toBe(items[1]);

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('StatsView add chart menu supports keyboard navigation and Escape focus restoration', () => {
    render(
      <StatsView
        tasks={[]}
        habits={[]}
        focusLogs={[]}
        customLists={[]}
        checkins={[]}
        now={new Date('2026-12-21T09:00:00')}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Add chart/i });
    trigger.focus();
    fireEvent.click(trigger);

    const items = screen.getAllByRole('menuitem');
    expect(items.length).toBeGreaterThan(1);
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('ReminderToastCard snooze menu supports keyboard navigation and Escape focus restoration', () => {
    render(
      <ReminderToastCard
        card={{ key: 'rem-1', taskId: 'task-1', title: 'Standup', body: '', at: Date.now(), persistent: false }}
        info={{ repeats: false }}
        queued={0}
        onFocus={vi.fn()}
        onComplete={vi.fn()}
        onSnooze={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Snooze/i });
    trigger.focus();
    fireEvent.click(trigger);

    const items = screen.getAllByRole('menuitem');
    expect(items.length).toBe(3);
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(document.activeElement!, { key: 'End' });
    expect(document.activeElement).toBe(items[2]);

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('ReminderToastCard closes snooze menu when card.key changes without reopening on return', () => {
    const firstCard = { key: 'rem-1', taskId: 'task-1', title: 'Standup', body: '', at: Date.now(), persistent: false };
    const secondCard = { key: 'rem-2', taskId: 'task-2', title: 'Review', body: '', at: Date.now(), persistent: false };
    const { rerender } = render(
      <ReminderToastCard
        card={firstCard}
        info={{ repeats: false }}
        queued={1}
        onFocus={vi.fn()}
        onComplete={vi.fn()}
        onSnooze={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Snooze/i }));
    expect(screen.getByRole('menu')).toBeTruthy();

    rerender(
      <ReminderToastCard
        card={secondCard}
        info={{ repeats: false }}
        queued={0}
        onFocus={vi.fn()}
        onComplete={vi.fn()}
        onSnooze={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('menu')).toBeNull();

    rerender(
      <ReminderToastCard
        card={firstCard}
        info={{ repeats: false }}
        queued={0}
        onFocus={vi.fn()}
        onComplete={vi.fn()}
        onSnooze={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('TasksView tag actions menu supports keyboard navigation and Escape focus restoration', () => {
    render(
      <TasksView
        tasks={[]}
        activeList="tag:work"
        selectedTaskId={null}
        onSelectTask={vi.fn()}
        onToggleTask={vi.fn()}
        onAddTask={vi.fn()}
        activeTagLabel="work"
        tagItems={[{ id: 'tag-1', label: 'work', color: '#4466ff', count: 0 }]}
        onEditTag={vi.fn()}
        onDeleteTag={vi.fn()}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Tag actions/i });
    trigger.focus();
    fireEvent.click(trigger);

    const items = screen.getAllByRole('menuitem');
    expect(items.length).toBe(2);
    expect(document.activeElement).toBe(items[0]);

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('CalendarView view switcher menu focuses active view radio item, navigates with arrows, and restores focus', () => {
    render(
      <CalendarView
        isDark={false}
        onCreateTask={vi.fn()}
        customLists={[]}
        onOpenTask={vi.fn()}
      />,
    );

    const trigger = screen.getByRole('button', { expanded: false, name: /Week/i });
    trigger.focus();
    fireEvent.click(trigger);

    const items = screen.getAllByRole('menuitemradio');
    expect(items.length).toBeGreaterThan(2);
    const activeItem = items.find((el) => el.getAttribute('aria-checked') === 'true');
    expect(activeItem).toBeDefined();
    expect(document.activeElement).toBe(activeItem);

    fireEvent.keyDown(document.activeElement!, { key: 'ArrowDown' });
    expect(document.activeElement).not.toBe(activeItem);

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
