import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../../i18n';
import type { FocusSession } from '../../types/domain';
import { FloatingFocusPill } from './FloatingFocusPill';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const session: FocusSession = {
  id: 'focus-1',
  userId: 'user-1',
  version: 1,
  taskId: null,
  mode: 'pomodoro',
  status: 'running',
  plannedMinutes: 25,
  actualSeconds: 0,
  note: null,
  startedAt: new Date().toISOString(),
  endedAt: null,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  deletedAt: null,
};

describe('FloatingFocusPill pointer capture resilience', () => {
  it('completes drag and allows subsequent tap when setPointerCapture throws DOMException', () => {
    const onReturn = vi.fn();
    render(<FloatingFocusPill session={session} onReturn={onReturn} />);

    const button = screen.getByRole('button', { name: t('views.focus.returnToTimer') });
    const setPointerCapture = vi.fn(() => {
      throw new DOMException('Pointer capture failed', 'InvalidStateError');
    });
    button.setPointerCapture = setPointerCapture;

    expect(() => {
      fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 1, clientX: 20, clientY: 20 });
      fireEvent.pointerMove(button, { pointerId: 1, clientX: 60, clientY: 20 });
      fireEvent.pointerUp(button, { pointerId: 1, clientX: 60, clientY: 20 });
    }).not.toThrow();
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(1);

    // Dragged gesture suppresses click, while a subsequent clean tap triggers onReturn.
    fireEvent.click(button, { detail: 1 });
    expect(onReturn).not.toHaveBeenCalled();

    fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 2, clientX: 60, clientY: 20 });
    fireEvent.pointerUp(button, { pointerId: 2, clientX: 60, clientY: 20 });
    fireEvent.click(button, { detail: 1 });
    expect(onReturn).toHaveBeenCalledTimes(1);
  });

  it('cleans up gesture state on pointercancel and lostpointercapture even when capture throws', () => {
    const onReturn = vi.fn();
    render(<FloatingFocusPill session={session} onReturn={onReturn} />);

    const button = screen.getByRole('button', { name: t('views.focus.returnToTimer') });
    button.setPointerCapture = vi.fn(() => {
      throw new DOMException('Canceled by scroll', 'NotFoundError');
    });

    fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 3, clientX: 10, clientY: 10 });
    fireEvent.pointerCancel(button, { pointerId: 3, clientX: 10, clientY: 10 });
    fireEvent.lostPointerCapture(button, { pointerId: 3 });

    // A subsequent clean tap should work without stale gesture state.
    fireEvent.pointerDown(button, { button: 0, isPrimary: true, pointerId: 4, clientX: 10, clientY: 10 });
    fireEvent.pointerUp(button, { pointerId: 4, clientX: 10, clientY: 10 });
    fireEvent.click(button, { detail: 1 });
    expect(onReturn).toHaveBeenCalledTimes(1);
  });
});
