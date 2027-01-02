import { describe, expect, it, vi } from 'vitest';
import { safeReleasePointerCapture, safeSetPointerCapture } from './pointerCapture';

describe('safeSetPointerCapture', () => {
  it('calls setPointerCapture and returns true on success', () => {
    const target = document.createElement('button');
    const setPointerCapture = vi.fn();
    target.setPointerCapture = setPointerCapture;

    expect(safeSetPointerCapture(target, 7)).toBe(true);
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(7);
  });

  it('catches DOMException and returns false without throwing', () => {
    const target = document.createElement('button');
    target.setPointerCapture = vi.fn(() => {
      throw new DOMException('Invalid pointerId', 'NotFoundError');
    });

    expect(safeSetPointerCapture(target, 3)).toBe(false);
  });

  it('returns false when target is nullish or lacks setPointerCapture', () => {
    expect(safeSetPointerCapture(null, 1)).toBe(false);
    expect(safeSetPointerCapture(undefined, 1)).toBe(false);
    const target = document.createElement('div');
    Object.defineProperty(target, 'setPointerCapture', { value: undefined, configurable: true });
    expect(safeSetPointerCapture(target, 1)).toBe(false);
  });
});

describe('safeReleasePointerCapture', () => {
  it('releases pointer capture when active and returns true', () => {
    const target = document.createElement('button');
    const releasePointerCapture = vi.fn();
    target.hasPointerCapture = vi.fn(() => true);
    target.releasePointerCapture = releasePointerCapture;

    expect(safeReleasePointerCapture(target, 5)).toBe(true);
    expect(releasePointerCapture).toHaveBeenCalledExactlyOnceWith(5);
  });

  it('skips releasePointerCapture when hasPointerCapture returns false', () => {
    const target = document.createElement('button');
    const releasePointerCapture = vi.fn();
    target.hasPointerCapture = vi.fn(() => false);
    target.releasePointerCapture = releasePointerCapture;

    expect(safeReleasePointerCapture(target, 5)).toBe(false);
    expect(releasePointerCapture).not.toHaveBeenCalled();
  });

  it('catches DOMException and returns false without throwing', () => {
    const target = document.createElement('button');
    target.hasPointerCapture = vi.fn(() => true);
    target.releasePointerCapture = vi.fn(() => {
      throw new DOMException('Not captured', 'NotFoundError');
    });

    expect(safeReleasePointerCapture(target, 5)).toBe(false);
  });

  it('returns false when target is nullish or lacks releasePointerCapture', () => {
    expect(safeReleasePointerCapture(null, 1)).toBe(false);
    expect(safeReleasePointerCapture(undefined, 1)).toBe(false);
    const target = document.createElement('div');
    Object.defineProperty(target, 'releasePointerCapture', { value: undefined, configurable: true });
    expect(safeReleasePointerCapture(target, 1)).toBe(false);
  });
});
