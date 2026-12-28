import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { LiveAnnouncer, announce, resetLiveAnnouncer } from './LiveAnnouncer';
import { ReminderToastCard } from './ReminderToastCard';

beforeEach(() => {
  resetLiveAnnouncer();
  useI18nStore.getState().setLanguage('en-US');
});

afterEach(() => {
  cleanup();
  resetLiveAnnouncer();
  vi.useRealTimers();
  useI18nStore.getState().setLanguage('system');
});

describe('LiveAnnouncer', () => {
  it('mounts polite and assertive live regions and routes announcements to each', () => {
    render(<LiveAnnouncer />);
    const polite = screen.getByRole('status');
    const assertive = screen.getByRole('alert');
    expect(polite.getAttribute('aria-live')).toBe('polite');

    act(() => announce('Folven Cloud synced', 'polite'));
    expect(polite.textContent).toBe('Folven Cloud synced');
    expect(assertive.textContent).toBe('');

    act(() => announce('Task reminder: Standup', 'assertive'));
    expect(assertive.textContent).toBe('Task reminder: Standup');
  });

  it('deduplicates rapid identical messages and re-announces via alternating slots after the dedupe window', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-21T09:00:00Z'));
    render(<LiveAnnouncer />);
    const polite = screen.getByRole('status');
    const [slot0, slot1] = Array.from(polite.querySelectorAll('span'));

    act(() => announce('Syncing Folven Cloud…', 'polite'));
    const activeAfterFirst = slot0?.textContent ? 0 : 1;
    expect(activeAfterFirst === 0 ? slot1?.textContent : slot0?.textContent).toBe('');
    expect(polite.textContent).toBe('Syncing Folven Cloud…');

    // Duplicate within 1000ms window is ignored (slot does not toggle).
    vi.advanceTimersByTime(500);
    act(() => announce('Syncing Folven Cloud…', 'polite'));
    expect(slot0?.textContent ? 0 : 1).toBe(activeAfterFirst);

    // After the dedupe window passes, slot alternates to force re-announcement.
    vi.advanceTimersByTime(600);
    act(() => announce('Syncing Folven Cloud…', 'polite'));
    const activeAfterRepeat = slot0?.textContent ? 0 : 1;
    expect(activeAfterRepeat).not.toBe(activeAfterFirst);
    expect(polite.textContent).toBe('Syncing Folven Cloud…');
  });

  it('announces ReminderToastCard via LiveAnnouncer as a non-modal region without stealing focus', () => {
    const content = (showReminder: boolean) => (
      <>
        <LiveAnnouncer />
        <input aria-label="Task input" />
        {showReminder && <ReminderToastCard
          card={{ key: 'r-1', taskId: 't-1', title: 'Submit quarterly report', body: 'Before 5pm', at: Date.now(), persistent: false }}
          info={{ repeats: false }}
          queued={0}
          onFocus={() => {}}
          onComplete={() => {}}
          onSnooze={() => {}}
          onClose={() => {}}
        />}
      </>
    );

    const view = render(content(false));
    const input = screen.getByLabelText('Task input');
    input.focus();
    view.rerender(content(true));

    const card = screen.getByRole('region', { name: 'Task reminder: Submit quarterly report' });
    expect(card).toBeTruthy();
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe('Task reminder: Submit quarterly report. Before 5pm');
    expect(document.activeElement).toBe(input);
  });
});
