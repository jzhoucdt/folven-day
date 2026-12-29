// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { UNDO_SNACKBAR_DURATION_MS, UndoSnackbar } from './UndoSnackbar';

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

describe('UndoSnackbar', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    useI18nStore.getState().setLanguage('system');
  });

  it('auto-dismisses after 5 seconds and exposes accessible status semantics', async () => {
    const onDismiss = vi.fn();
    render(
      <UndoSnackbar
        notice={{ id: 'n1', label: 'Task deleted', undo: vi.fn(async () => undefined) }}
        onDismiss={onDismiss}
      />,
    );

    const status = screen.getByRole('status');
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toContain('Task deleted');
    expect(screen.getByRole('button', { name: 'Task deleted. Undo' })).toBeTruthy();

    await act(async () => {
      vi.advanceTimersByTime(UNDO_SNACKBAR_DURATION_MS - 100);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(100);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('pauses dismissal on hover and resumes remaining countdown on mouse leave', async () => {
    const onDismiss = vi.fn();
    render(
      <UndoSnackbar
        notice={{ id: 'n2', label: 'Subtask deleted', undo: vi.fn(async () => undefined) }}
        onDismiss={onDismiss}
      />,
    );

    const status = screen.getByRole('status');
    await act(async () => {
      vi.advanceTimersByTime(2000);
    });
    fireEvent.mouseEnter(status);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.mouseLeave(status);
    await act(async () => {
      vi.advanceTimersByTime(2900);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('pauses dismissal on keyboard focus and invokes undo on click', async () => {
    const onDismiss = vi.fn();
    const undo = vi.fn(async () => undefined);
    render(
      <UndoSnackbar
        notice={{ id: 'n3', label: 'Focus session deleted', undo }}
        onDismiss={onDismiss}
      />,
    );

    const undoButton = screen.getByRole('button', { name: 'Focus session deleted. Undo' });
    fireEvent.focus(undoButton);

    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(onDismiss).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(undoButton);
      await Promise.resolve();
    });
    expect(undo).toHaveBeenCalledTimes(1);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});
