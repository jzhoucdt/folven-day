import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusBreakView } from './FocusBreakView';
import { useI18nStore } from '../../i18n';

describe('FocusBreakView timer scheduling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T10:00:00.000Z'));
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    useI18nStore.getState().setLanguage('system');
  });

  it('schedules a 1000ms interval and syncs immediately on visibilitychange', () => {
    const setIntervalSpy = vi.spyOn(window, 'setInterval');
    const startedAt = Date.now();

    render(
      <FocusBreakView
        startedAt={startedAt}
        plannedMinutes={5}
        paused={false}
        pausedAt={null}
        totalPausedMs={0}
        onTogglePause={vi.fn()}
        onSkip={vi.fn()}
      />,
    );

    expect(setIntervalSpy).toHaveBeenCalledWith(expect.any(Function), 1000);
    expect(screen.getByText('05:00')).toBeTruthy();

    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.getByText('04:59')).toBeTruthy();

    // Simulate returning from a backgrounded tab after 12 seconds without waiting for the next interval tick.
    vi.setSystemTime(startedAt + 13_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(screen.getByText('04:47')).toBeTruthy();
  });
});
