import { useRef, useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { dispatchCloseTopOverlay } from './useCloseTopOverlay';
import { usePopoverDismiss } from './usePopoverDismiss';

afterEach(() => {
  cleanup();
});

function PopoverHarness({
  withContainer = true,
  onCloseSpy,
}: {
  withContainer?: boolean;
  onCloseSpy?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(
    open,
    () => {
      setOpen(false);
      onCloseSpy?.();
    },
    withContainer ? containerRef : undefined,
  );

  return (
    <div>
      <button type="button">Outside target</button>
      <div ref={containerRef}>
        <button type="button" onClick={() => setOpen((v) => !v)}>
          Toggle popover
        </button>
        {open && (
          <div role="dialog" aria-label="Sample popover">
            <button type="button">Inside action</button>
          </div>
        )}
      </div>
    </div>
  );
}

describe('usePopoverDismiss', () => {
  it('closes on Escape in capture phase, stops propagation, and prevents parent bubble listeners from firing', () => {
    const parentBubble = vi.fn();
    document.addEventListener('keydown', parentBubble);
    try {
      render(<PopoverHarness />);
      fireEvent.click(screen.getByRole('button', { name: 'Toggle popover' }));
      expect(screen.getByRole('dialog', { name: 'Sample popover' })).toBeTruthy();

      const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
      const stopSpy = vi.spyOn(event, 'stopPropagation');
      act(() => {
        document.body.dispatchEvent(event);
      });

      expect(screen.queryByRole('dialog', { name: 'Sample popover' })).toBeNull();
      expect(event.defaultPrevented).toBe(true);
      expect(stopSpy).toHaveBeenCalled();
      expect(parentBubble).not.toHaveBeenCalled();
    } finally {
      document.removeEventListener('keydown', parentBubble);
    }
  });

  it('ignores Escape while closed or composing', () => {
    const onCloseSpy = vi.fn();
    render(<PopoverHarness onCloseSpy={onCloseSpy} />);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onCloseSpy).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Toggle popover' }));
    const composing = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, isComposing: true });
    document.dispatchEvent(composing);
    expect(screen.getByRole('dialog', { name: 'Sample popover' })).toBeTruthy();
    expect(onCloseSpy).not.toHaveBeenCalled();
  });

  it('closes on outside mousedown when containerRef is provided and ignores inside mousedown', () => {
    render(<PopoverHarness withContainer />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle popover' }));
    expect(screen.getByRole('dialog', { name: 'Sample popover' })).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Inside action' }));
    expect(screen.getByRole('dialog', { name: 'Sample popover' })).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside target' }));
    expect(screen.queryByRole('dialog', { name: 'Sample popover' })).toBeNull();
  });

  it('does not close on outside mousedown when containerRef is omitted', () => {
    render(<PopoverHarness withContainer={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle popover' }));
    expect(screen.getByRole('dialog', { name: 'Sample popover' })).toBeTruthy();

    fireEvent.mouseDown(screen.getByRole('button', { name: 'Outside target' }));
    expect(screen.getByRole('dialog', { name: 'Sample popover' })).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Sample popover' })).toBeNull();
  });

  it('registers with useCloseTopOverlay and closes on Android Back dispatch', () => {
    render(<PopoverHarness />);
    fireEvent.click(screen.getByRole('button', { name: 'Toggle popover' }));
    expect(screen.getByRole('dialog', { name: 'Sample popover' })).toBeTruthy();

    let handled = false;
    act(() => {
      handled = dispatchCloseTopOverlay();
    });
    expect(handled).toBe(true);
    expect(screen.queryByRole('dialog', { name: 'Sample popover' })).toBeNull();
  });
});
