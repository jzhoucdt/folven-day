import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusSession } from '../../types/domain';
import { FloatingFocusPill } from './FloatingFocusPill';

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

const startIso = new Date(2026, 11, 7, 14, 20).toISOString();

const runningSession: FocusSession = {
  id: 'focus-pill-1',
  userId: 'user-1',
  version: 1,
  createdAt: startIso,
  updatedAt: startIso,
  deletedAt: null,
  mode: 'pomodoro',
  status: 'running',
  plannedMinutes: 25,
  actualSeconds: 0,
  taskId: null,
  note: null,
  startedAt: startIso,
  endedAt: null,
};

const originalClientWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientWidth');
const originalClientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
const originalOffsetWidth = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetWidth');
const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');

function stubBoxSizes(frame: { width: number; height: number }, button: { width: number; height: number }) {
  Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get() {
      return this.tagName === 'DIV' ? frame.width : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
    configurable: true,
    get() {
      return this.tagName === 'DIV' ? frame.height : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetWidth', {
    configurable: true,
    get() {
      return this.tagName === 'BUTTON' ? button.width : 0;
    },
  });
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      return this.tagName === 'BUTTON' ? button.height : 0;
    },
  });
}

function restoreBoxSizes() {
  if (originalClientWidth) Object.defineProperty(HTMLElement.prototype, 'clientWidth', originalClientWidth);
  else Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
  if (originalClientHeight) Object.defineProperty(HTMLElement.prototype, 'clientHeight', originalClientHeight);
  else Reflect.deleteProperty(HTMLElement.prototype, 'clientHeight');
  if (originalOffsetWidth) Object.defineProperty(HTMLElement.prototype, 'offsetWidth', originalOffsetWidth);
  else Reflect.deleteProperty(HTMLElement.prototype, 'offsetWidth');
  if (originalOffsetHeight) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', originalOffsetHeight);
  else Reflect.deleteProperty(HTMLElement.prototype, 'offsetHeight');
}

function stubViewport(width: number, withMatchMedia = true) {
  vi.stubGlobal('innerWidth', width);
  if (withMatchMedia) {
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: media === '(max-width: 767px)' && width <= 767,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
  } else {
    vi.stubGlobal('matchMedia', undefined);
  }
}

function parseTranslate(element: HTMLElement): { x: number; y: number } {
  const transform = element.style.transform;
  const xMatch = /translateX\((-?\d+(?:\.\d+)?)px\)/.exec(transform);
  const yMatch = /translateY\((-?\d+(?:\.\d+)?)px\)/.exec(transform);
  return {
    x: xMatch ? Number.parseFloat(xMatch[1] ?? '0') : 0,
    y: yMatch ? Number.parseFloat(yMatch[1] ?? '0') : 0,
  };
}

describe('FloatingFocusPill', () => {
  afterEach(() => {
    cleanup();
    restoreBoxSizes();
    vi.unstubAllGlobals();
  });

  it('defaults to the bottom-left edge on mobile viewports (< 768px)', async () => {
    stubViewport(375);
    stubBoxSizes({ width: 351, height: 515 }, { width: 100, height: 40 });

    render(<FloatingFocusPill session={runningSession} onReturn={() => undefined} />);

    const pill = screen.getByRole('button');
    const frame = pill.parentElement;
    expect(frame?.className).toContain('bottom-[calc(4.5rem+env(safe-area-inset-bottom))]');
    expect(frame?.className).toContain('z-[35]');
    await waitFor(() => expect(parseTranslate(pill)).toEqual({ x: 0, y: 475 }));
  });

  it('falls back to window.innerWidth when matchMedia is unavailable', async () => {
    stubViewport(375, false);
    stubBoxSizes({ width: 351, height: 515 }, { width: 100, height: 40 });

    render(<FloatingFocusPill session={runningSession} onReturn={() => undefined} />);

    await waitFor(() => expect(parseTranslate(screen.getByRole('button'))).toEqual({ x: 0, y: 475 }));
  });

  it('defaults to the bottom-right edge on desktop viewports (>= 768px)', async () => {
    stubViewport(1280);
    stubBoxSizes({ width: 1240, height: 700 }, { width: 100, height: 40 });

    render(<FloatingFocusPill session={runningSession} onReturn={() => undefined} />);

    await waitFor(() => expect(parseTranslate(screen.getByRole('button'))).toEqual({ x: 1140, y: 660 }));
  });

  it('preserves pointer drag, edge snapping, and ResizeObserver clamping', async () => {
    stubViewport(375);
    const frameBox = { width: 351, height: 515 };
    stubBoxSizes(frameBox, { width: 100, height: 40 });

    let resizeCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(cb: ResizeObserverCallback) {
        resizeCallback = cb;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('ResizeObserver', MockResizeObserver);

    render(<FloatingFocusPill session={runningSession} onReturn={() => undefined} />);

    const pill = screen.getByRole('button');
    pill.setPointerCapture = vi.fn();
    await waitFor(() => expect(parseTranslate(pill)).toEqual({ x: 0, y: 475 }));

    // Drag from bottom-left to the right side past midpoint (maxX = 251)
    fireEvent.pointerDown(pill, { pointerId: 1, button: 0, isPrimary: true, clientX: 20, clientY: 500 });
    fireEvent.pointerMove(pill, { pointerId: 1, clientX: 240, clientY: 420 });
    fireEvent.pointerUp(pill, { pointerId: 1 });

    await waitFor(() => expect(parseTranslate(pill)).toEqual({ x: 251, y: 395 }));

    // Shrink frame height/width and fire ResizeObserver: stays snapped to right and clamps y
    frameBox.width = 300;
    frameBox.height = 360;
    act(() => {
      resizeCallback?.([], {} as ResizeObserver);
    });

    await waitFor(() => expect(parseTranslate(pill)).toEqual({ x: 200, y: 320 }));
  });
});
