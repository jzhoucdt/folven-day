import { act } from 'react';
import { fireEvent } from '@testing-library/react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ManualLogModal } from './ManualLogModal';
import { useI18nStore } from '../../i18n';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe('ManualLogModal default times', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useI18nStore.getState().setLanguage('system');
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  it('should default to [now - 25 min, now] when current time is after 00:25', async () => {
    // Mock current time to 10:30
    const mockNow = new Date('2026-12-07T10:30:00');
    vi.setSystemTime(mockNow);

    await act(async () => {
      root.render(
        <ManualLogModal
          tasks={[]}
          habits={[]}
          initialTarget={null}
          onClose={() => {}}
          onSubmit={async () => true}
        />
      );
    });

    const timeInputs = container.querySelectorAll<HTMLInputElement>('input[type="time"]');
    expect(timeInputs.length).toBe(2);

    const [startInput, endInput] = Array.from(timeInputs);
    expect(startInput?.value).toBe('10:05'); // 10:30 - 25 min
    expect(endInput?.value).toBe('10:30');   // current time

    vi.useRealTimers();
  });

  it('should clamp start time to 00:00 when before 00:25', async () => {
    // Mock current time to 00:20
    const mockNow = new Date('2026-12-07T00:20:00');
    vi.setSystemTime(mockNow);

    await act(async () => {
      root.render(
        <ManualLogModal
          tasks={[]}
          habits={[]}
          initialTarget={null}
          onClose={() => {}}
          onSubmit={async () => true}
        />
      );
    });

    const timeInputs = container.querySelectorAll<HTMLInputElement>('input[type="time"]');
    const [startInput, endInput] = Array.from(timeInputs);

    expect(startInput?.value).toBe('00:00'); // Clamped to start of day
    expect(endInput?.value).toBe('00:20');   // current time

    vi.useRealTimers();
  });

  it('should not use hardcoded 09:00-09:25 times', async () => {
    // Mock current time to 08:45 (before 9 AM)
    const mockNow = new Date('2026-12-07T08:45:00');
    vi.setSystemTime(mockNow);

    await act(async () => {
      root.render(
        <ManualLogModal
          tasks={[]}
          habits={[]}
          initialTarget={null}
          onClose={() => {}}
          onSubmit={async () => true}
        />
      );
    });

    const timeInputs = container.querySelectorAll<HTMLInputElement>('input[type="time"]');
    const [startInput, endInput] = Array.from(timeInputs);

    // Should NOT be 09:00-09:25 (the old hardcoded values)
    expect(startInput?.value).not.toBe('09:00');
    expect(endInput?.value).not.toBe('09:25');

    // Should be [08:20, 08:45]
    expect(startInput?.value).toBe('08:20');
    expect(endInput?.value).toBe('08:45');

    vi.useRealTimers();
  });

  it('uses up-event backdrop dismissal with pointer cancellation', async () => {
    const onClose = vi.fn();
    await act(async () => {
      root.render(
        <ManualLogModal
          tasks={[]}
          habits={[]}
          initialTarget={null}
          onClose={onClose}
          onSubmit={async () => true}
        />,
      );
    });

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    const backdrop = dialog?.parentElement;
    expect(dialog).toBeTruthy();
    expect(backdrop).toBeTruthy();
    if (!dialog || !backdrop) return;

    // Down-event only must not dismiss
    await act(async () => {
      fireEvent.mouseDown(backdrop);
      fireEvent.pointerDown(backdrop);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Pointer cancel aborts dismissal
    await act(async () => {
      fireEvent.pointerCancel(backdrop);
      fireEvent.click(backdrop);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Dragging from backdrop into dialog panel aborts dismissal
    await act(async () => {
      fireEvent.pointerDown(backdrop);
      fireEvent.click(dialog);
    });
    expect(onClose).not.toHaveBeenCalled();

    // Full pointerDown + click on backdrop dismisses once
    await act(async () => {
      fireEvent.pointerDown(backdrop);
      fireEvent.click(backdrop);
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('should clamp dialog height with internal vertical scrolling and keep target picker usable', async () => {
    await act(async () => {
      root.render(
        <ManualLogModal
          tasks={[]}
          habits={[]}
          initialTarget={null}
          onClose={() => {}}
          onSubmit={async () => true}
        />
      );
    });

    const dialog = container.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).toBeTruthy();
    expect(dialog?.getAttribute('aria-modal')).toBe('true');
    expect(dialog?.className).toContain('max-h-[calc(100dvh-2rem)]');
    expect(dialog?.className).toContain('overflow-y-auto');

    const pickerTrigger = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('关联任务') || btn.textContent?.includes('Link')
    );
    expect(pickerTrigger).toBeTruthy();

    await act(async () => {
      pickerTrigger?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const nestedDialogs = container.querySelectorAll<HTMLElement>('[role="dialog"]');
    expect(nestedDialogs.length).toBe(2);
    expect(dialog?.contains(nestedDialogs[1] ?? null)).toBe(true);
    expect(nestedDialogs[1]?.className).toContain('max-w-full');
  });
});
