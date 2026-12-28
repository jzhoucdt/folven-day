import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useNativeDialogTransition } from './useNativeDialogTransition';

function DialogHarness({ onClose }: { onClose: () => void }) {
  const [open, setOpen] = useState(true);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const { requestClose, dialogProps, backdropProps } = useNativeDialogTransition(dialogRef, {
    active: open,
    onClose: () => {
      setOpen(false);
      onClose();
    },
    backdropRef,
  });

  if (!open) return <div data-testid="closed">Closed</div>;

  return (
    <div ref={backdropRef} data-testid="backdrop" {...backdropProps}>
      <dialog ref={dialogRef} open aria-label="Native modal" {...dialogProps}>
        <button type="button" onClick={() => requestClose()}>Dismiss</button>
      </dialog>
    </div>
  );
}

function mockExitAnimation(duration: string) {
  const realGetComputedStyle = window.getComputedStyle.bind(window);
  vi.spyOn(window, 'getComputedStyle').mockImplementation((element, pseudoElt) => {
    const computed = realGetComputedStyle(element, pseudoElt);
    if (element instanceof HTMLElement && element.dataset.closing === 'true') {
      return new Proxy(computed, {
        get(target, prop, receiver) {
          if (prop === 'animationName') return 'fv-native-dialog-centered-exit';
          if (prop === 'animationDuration') return duration;
          const value = Reflect.get(target, prop, receiver);
          return typeof value === 'function' ? value.bind(target) : value;
        },
      });
    }
    return computed;
  });
}

describe('useNativeDialogTransition', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: originalMatchMedia,
    });
  });

  it('closes immediately when no CSS exit animation is active', () => {
    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Native modal' }) as HTMLDialogElement;
    const closeSpy = vi.fn(() => { dialog.open = false; });
    dialog.close = closeSpy;

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(closeSpy).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
    expect(screen.getByTestId('closed')).toBeTruthy();
  });

  it('delays close until animationend and marks dialog inert/closing during exit', () => {
    mockExitAnimation('150ms');

    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Native modal' }) as HTMLDialogElement;
    const backdrop = screen.getByTestId('backdrop');
    const closeSpy = vi.fn(() => { dialog.open = false; });
    dialog.close = closeSpy;

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(dialog.dataset.closing).toBe('true');
    expect(backdrop.dataset.closing).toBe('true');
    expect(dialog.getAttribute('aria-hidden')).toBe('true');
    expect(dialog.hasAttribute('inert')).toBe(true);
    expect(closeSpy).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      dialog.dispatchEvent(new Event('animationend'));
    });

    expect(closeSpy).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('falls back to a timer if animationend never fires', () => {
    vi.useFakeTimers();
    mockExitAnimation('0.15s');

    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Native modal' }) as HTMLDialogElement;
    const closeSpy = vi.fn(() => { dialog.open = false; });
    dialog.close = closeSpy;

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(onClose).not.toHaveBeenCalled();

    act(() => {
      vi.advanceTimersByTime(210);
    });

    expect(closeSpy).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('closes immediately when prefers-reduced-motion is active', () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(prefers-reduced-motion: reduce)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    mockExitAnimation('150ms');

    const onClose = vi.fn();
    render(<DialogHarness onClose={onClose} />);
    const dialog = screen.getByRole('dialog', { name: 'Native modal' }) as HTMLDialogElement;
    const closeSpy = vi.fn(() => { dialog.open = false; });
    dialog.close = closeSpy;

    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));

    expect(closeSpy).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });
});
