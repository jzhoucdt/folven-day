import { act, cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HalfSheet } from './HalfSheet';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderSheet() {
  vi.stubGlobal('innerWidth', 390);
  vi.stubGlobal('innerHeight', 800);
  const onDismiss = vi.fn();
  render(<HalfSheet open onDismiss={onDismiss}>
    <div style={{ overflowY: 'auto' }}><span>Content</span></div>
  </HalfSheet>);
  const backdrop = screen.getByRole('dialog').previousElementSibling!;
  const content = screen.getByText('Content');
  const nested = content.parentElement!;
  Object.defineProperties(nested, { scrollHeight: { value: 600 }, clientHeight: { value: 200 } });
  return { backdrop, content, nested, onDismiss };
}

const touches = (clientY: number, clientX = 50) => [{ identifier: 1, clientX, clientY }];

describe('HalfSheet backdrop', () => {
  it('ignores a delayed click from the tap that opened the sheet', () => {
    const { backdrop, onDismiss } = renderSheet();
    fireEvent.click(backdrop);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('dismisses exactly once for a pointer down followed by a click', async () => {
    const { backdrop, onDismiss } = renderSheet();
    fireEvent.pointerDown(backdrop);
    await act(async () => { fireEvent.click(backdrop); });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(backdrop);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('discards a canceled pointer down', () => {
    const { backdrop, onDismiss } = renderSheet();
    fireEvent.pointerDown(backdrop);
    fireEvent.pointerCancel(backdrop);
    fireEvent.click(backdrop);
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe('HalfSheet touch gestures', () => {
  it('keeps a nested scroll gesture even after reaching the top', () => {
    const { content, nested, onDismiss } = renderSheet();
    nested.scrollTop = 80;
    fireEvent.touchStart(content, { touches: touches(100) });
    fireEvent.touchMove(content, { touches: touches(150) });
    nested.scrollTop = 0;
    fireEvent.touchMove(content, { touches: touches(350) });
    fireEvent.touchEnd(content);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('rechecks nested scroll position before taking over a pull', () => {
    const { content, nested, onDismiss } = renderSheet();
    fireEvent.touchStart(content, { touches: touches(100) });
    nested.scrollTop = 20;
    fireEvent.touchMove(content, { touches: touches(350) });
    fireEvent.touchEnd(content);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it.each([['upward', 70, 50], ['horizontal', 101, 80]] as const)(
    'preserves native scrolling after an initial %s swipe turns down', (_, clientY, clientX) => {
      const { content, onDismiss } = renderSheet();
      fireEvent.touchStart(content, { touches: touches(100) });
      fireEvent.touchMove(content, { touches: touches(clientY, clientX) });
      const nativeMove = fireEvent.touchMove(content, { touches: touches(125) });
      fireEvent.touchEnd(content);
      expect(nativeMove).toBe(true);
      expect(onDismiss).not.toHaveBeenCalled();
    },
  );

  it('ignores a fast but short downward jitter', () => {
    const { content, onDismiss } = renderSheet();
    fireEvent.touchStart(content, { touches: touches(100) });
    for (const [position, timeStamp] of [[112, 10], [135, 20]] as const) {
      const event = createEvent.touchMove(content, { touches: touches(position) });
      Object.defineProperty(event, 'timeStamp', { value: timeStamp });
      fireEvent(content, event);
    }
    const end = createEvent.touchEnd(content);
    Object.defineProperty(end, 'timeStamp', { value: 25 });
    fireEvent(content, end);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('dismisses on a deliberate downward pull at the top', () => {
    const { content, onDismiss } = renderSheet();
    fireEvent.touchStart(content, { touches: touches(100) });
    fireEvent.touchMove(content, { touches: touches(350) });
    fireEvent.touchEnd(content);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });
});

describe('HalfSheet viewport height fallback', () => {
  it('uses vh instead of dvh for inline height when dvh is unsupported', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('CSS', { supports: () => false });
    render(<HalfSheet open onDismiss={vi.fn()}><span>Body</span></HalfSheet>);
    const dialog = screen.getByRole('dialog');
    expect(dialog.style.height).toContain('52vh');
    expect(dialog.style.height).not.toContain('dvh');
  });

  it('uses dvh for inline height when CSS.supports reports dvh support', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 800);
    vi.stubGlobal('CSS', { supports: (prop: string, val: string) => prop === 'height' && val === '100dvh' });
    render(<HalfSheet open onDismiss={vi.fn()}><span>Body</span></HalfSheet>);
    const dialog = screen.getByRole('dialog');
    expect(dialog.style.height).toContain('52dvh');
  });
});

describe('HalfSheet Windows titlebar clearance', () => {
  it('applies window-titlebar-side-sheet to desktop right-side drawers', () => {
    vi.stubGlobal('innerWidth', 1024);
    vi.stubGlobal('innerHeight', 720);
    render(<HalfSheet open onDismiss={vi.fn()}><span>Body</span></HalfSheet>);
    expect(screen.getByRole('dialog').classList.contains('window-titlebar-side-sheet')).toBe(true);
  });

  it('omits window-titlebar-side-sheet on desktop centered modals', () => {
    vi.stubGlobal('innerWidth', 1024);
    vi.stubGlobal('innerHeight', 720);
    render(<HalfSheet open placement="bottom" onDismiss={vi.fn()}><span>Body</span></HalfSheet>);
    expect(screen.getByRole('dialog').classList.contains('window-titlebar-side-sheet')).toBe(false);
  });

  it('omits window-titlebar-side-sheet on mobile bottom sheets', () => {
    vi.stubGlobal('innerWidth', 390);
    vi.stubGlobal('innerHeight', 800);
    render(<HalfSheet open onDismiss={vi.fn()}><span>Body</span></HalfSheet>);
    expect(screen.getByRole('dialog').classList.contains('window-titlebar-side-sheet')).toBe(false);
  });
});
