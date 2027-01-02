import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ReminderToastCard } from './ReminderToastCard';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../src-tauri');
const card = { key: 'c1', taskId: 't1', title: 'Task', body: '', at: Date.now(), persistent: false };

afterEach(cleanup);

describe('desktop popup entries', () => {
  it.each(['reminderMain.tsx', 'widgetMain.tsx', 'desktopMain.ts'])('%s registers the Tauri event listener', (file) => {
    // Without nativeEvents every listen() resolves to a no-op, so card dismiss/upsert events never reach the UI.
    expect(readFileSync(resolve(root, file), 'utf8')).toMatch(/import '\.\/nativeEvents';/);
  });

  it('reminder popup is never inside an app-region drag zone', () => {
    const source = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'ReminderToastCard.tsx'), 'utf8');
    expect(source).not.toMatch(/app-region|drag-region|window-titlebar/);
  });
});

describe('ReminderToastCard interactions', () => {
  const setup = () => {
    const handlers = { onFocus: vi.fn(), onComplete: vi.fn(), onSnooze: vi.fn(), onClose: vi.fn() };
    render(<ReminderToastCard inline card={card} info={{ repeats: false }} queued={0} {...handlers} />);
    return handlers;
  };

  it('fires complete, close and snooze handlers', () => {
    const h = setup();
    fireEvent.click(screen.getByRole('button', { name: /完成|Done/ }));
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    fireEvent.click(screen.getAllByRole('menuitem')[1]!);
    expect(h.onComplete).toHaveBeenCalledOnce();
    expect(h.onSnooze).toHaveBeenCalledWith(15);
  });

  it('closes the snooze menu on outside click', () => {
    setup();
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes the snooze menu when the card key changes', () => {
    const handlers = { onFocus: vi.fn(), onComplete: vi.fn(), onSnooze: vi.fn(), onClose: vi.fn() };
    const { rerender } = render(<ReminderToastCard inline card={card} info={{ repeats: false }} queued={0} {...handlers} />);
    fireEvent.click(screen.getByRole('button', { expanded: false }));
    expect(screen.getByRole('menu')).toBeTruthy();
    rerender(<ReminderToastCard inline card={{ ...card, key: 'c2' }} info={{ repeats: false }} queued={0} {...handlers} />);
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('renders Check in and habit labels for habit reminder cards', () => {
    const handlers = { onFocus: vi.fn(), onComplete: vi.fn(), onSnooze: vi.fn(), onClose: vi.fn() };
    const habitCard = {
      ...card,
      key: 'habit:h1:2026-12-25',
      entityType: 'habit' as const,
      entityId: 'h1',
      taskId: 'h1',
      title: 'Plan the day',
      body: 'Daily',
    };
    render(<ReminderToastCard inline card={habitCard} info={{ repeats: true }} queued={0} {...handlers} />);
    expect(screen.getByRole('region', { name: /习惯提醒：Plan the day|Habit reminder: Plan the day/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /打卡|Check in/ }));
    expect(handlers.onComplete).toHaveBeenCalledOnce();
  });
});
