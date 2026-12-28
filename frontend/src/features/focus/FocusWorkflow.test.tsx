import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { FocusDial } from './FocusDial';
import { FocusStage } from './FocusStage';
import { FocusTargetPicker } from './FocusTargetPicker';

describe('Focus workflow bridges', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('shows Link a task or habit on FocusStage when no target is selected', () => {
    render(
      <FocusStage
        mode="pomodoro"
        onChangeMode={vi.fn()}
        seconds={1500}
        plannedMinutes={25}
        onChangeMinutes={vi.fn()}
        hasSession={false}
        running={false}
        tasks={[]}
        habits={[]}
        target={null}
        onPickTarget={vi.fn()}
        onToggleRun={vi.fn()}
        onFinish={vi.fn()}
        onAbandon={vi.fn()}
        onAddManual={vi.fn()}
      />,
    );

    const trigger = screen.getByRole('button', { name: /Link a task or habit/i });
    expect(trigger).toBeTruthy();
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
  });

  it('creates and links a task inline from FocusTargetPicker when the list is empty', async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const onCreateTask = vi.fn().mockResolvedValue('task-new-1');

    render(
      <FocusTargetPicker
        tasks={[]}
        habits={[]}
        target={null}
        onPick={onPick}
        onClose={onClose}
        onCreateTask={onCreateTask}
      />,
    );

    expect(screen.getByText('No tasks yet')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Create a task/i }));

    const input = screen.getByPlaceholderText('Enter task title…');
    fireEvent.change(input, { target: { value: 'Draft architecture spec' } });
    fireEvent.submit(input.closest('form') as HTMLFormElement);

    await waitFor(() => expect(onCreateTask).toHaveBeenCalledWith('Draft architecture spec'));
    expect(onPick).toHaveBeenCalledWith({ kind: 'task', id: 'task-new-1' });
    expect(onClose).toHaveBeenCalled();
  });

  it('offers one-click creation when a FocusTargetPicker search query has no matches', async () => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    const onCreateTask = vi.fn().mockResolvedValue('task-search-1');

    render(
      <FocusTargetPicker
        tasks={[]}
        habits={[]}
        target={null}
        onPick={onPick}
        onClose={onClose}
        onCreateTask={onCreateTask}
      />,
    );

    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Deep work' } });
    fireEvent.click(screen.getByRole('button', { name: /Create task “Deep work”/i }));

    await waitFor(() => expect(onCreateTask).toHaveBeenCalledWith('Deep work'));
    expect(onPick).toHaveBeenCalledWith({ kind: 'task', id: 'task-search-1' });
    expect(onClose).toHaveBeenCalled();
  });

  it('renders a visible duration edit cue on FocusDial when idle in Pomodoro mode and opens custom duration input', () => {
    const onChangeMinutes = vi.fn();
    render(
      <FocusDial
        mode="pomodoro"
        seconds={1500}
        plannedMinutes={25}
        active={false}
        paused={false}
        onChangeMinutes={onChangeMinutes}
        busy={false}
      />,
    );

    expect(screen.getByTestId('dial-edit-cue')).toBeTruthy();
    const readoutButton = screen.getByRole('button', { name: /25:00/ });
    fireEvent.click(readoutButton);

    const input = screen.getByRole('textbox', { name: /Custom focus duration \(minutes\)/i });
    fireEvent.change(input, { target: { value: '45' } });
    fireEvent.keyDown(input, { key: 'Enter' });

    expect(onChangeMinutes).toHaveBeenCalledWith(45);
  });
});
