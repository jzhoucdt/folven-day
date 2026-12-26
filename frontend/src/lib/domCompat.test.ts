import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  COMPAT_DIALOG_FALLBACK_CLASS,
  applyInertFallback,
  openCompatDialog,
  subscribeMediaQuery,
} from './domCompat';

describe('subscribeMediaQuery', () => {
  it('uses addEventListener and removeEventListener when available', () => {
    const addEventListener = vi.fn();
    const removeEventListener = vi.fn();
    const addListener = vi.fn();
    const removeListener = vi.fn();
    const media = {
      matches: true,
      media: '(min-width: 768px)',
      addEventListener,
      removeEventListener,
      addListener,
      removeListener,
    } as unknown as MediaQueryList;
    const listener = vi.fn();

    const unsubscribe = subscribeMediaQuery(media, listener);
    expect(addEventListener).toHaveBeenCalledWith('change', listener);
    expect(addListener).not.toHaveBeenCalled();

    unsubscribe();
    expect(removeEventListener).toHaveBeenCalledWith('change', listener);
    expect(removeListener).not.toHaveBeenCalled();
  });

  it('falls back to addListener and removeListener when addEventListener is absent', () => {
    const addListener = vi.fn();
    const removeListener = vi.fn();
    const media = {
      matches: false,
      media: '(prefers-color-scheme: dark)',
      addListener,
      removeListener,
    } as unknown as MediaQueryList;
    const listener = vi.fn();

    const unsubscribe = subscribeMediaQuery(media, listener);
    expect(addListener).toHaveBeenCalledWith(listener);

    unsubscribe();
    expect(removeListener).toHaveBeenCalledWith(listener);
  });

  it('returns a safe no-op unsubscribe when media is null or undefined', () => {
    const unsubscribeNull = subscribeMediaQuery(null, vi.fn());
    const unsubscribeUndefined = subscribeMediaQuery(undefined, vi.fn());
    expect(() => unsubscribeNull()).not.toThrow();
    expect(() => unsubscribeUndefined()).not.toThrow();
  });
});

describe('openCompatDialog', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('uses native showModal when available and closes safely on cleanup', () => {
    const dialog = document.createElement('dialog');
    const showModal = vi.fn(() => { dialog.setAttribute('open', ''); });
    const close = vi.fn(() => { dialog.removeAttribute('open'); });
    dialog.showModal = showModal;
    dialog.close = close;
    document.body.appendChild(dialog);

    const cleanup = openCompatDialog(dialog);
    expect(showModal).toHaveBeenCalledTimes(1);
    expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(false);

    cleanup();
    expect(close).toHaveBeenCalledTimes(1);

    // Idempotent and safe when dialog is already closed.
    expect(() => cleanup()).not.toThrow();
    expect(close).toHaveBeenCalledTimes(1);
  });

  it('falls back when showModal is absent, handles Escape, and cleans up safely', () => {
    const dialog = document.createElement('dialog');
    Object.defineProperty(dialog, 'showModal', { value: undefined, configurable: true });
    document.body.appendChild(dialog);
    const onEscape = vi.fn();

    const cleanup = openCompatDialog(dialog, { onEscape });
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(true);

    // Non-Escape keys do not trigger onEscape.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true }));
    expect(onEscape).not.toHaveBeenCalled();

    // Escape invokes onEscape and prevents default.
    const esc = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    document.dispatchEvent(esc);
    expect(onEscape).toHaveBeenCalledTimes(1);
    expect(esc.defaultPrevented).toBe(true);

    // Cleanup removes class, open attribute, and keydown listener.
    cleanup();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(false);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(onEscape).toHaveBeenCalledTimes(1);

    // Calling cleanup again after dialog is already closed is a safe no-op.
    expect(() => cleanup()).not.toThrow();
  });

  it('dispatches cancel event on Escape when onEscape is omitted in fallback mode', () => {
    const dialog = document.createElement('dialog');
    Object.defineProperty(dialog, 'showModal', { value: undefined, configurable: true });
    document.body.appendChild(dialog);
    const onCancel = vi.fn();
    dialog.addEventListener('cancel', onCancel);

    const cleanup = openCompatDialog(dialog);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(false);

    expect(() => cleanup()).not.toThrow();
  });
});

describe('applyInertFallback', () => {
  const originalInertDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'inert');

  afterEach(() => {
    document.body.innerHTML = '';
    if (originalInertDescriptor) {
      Object.defineProperty(HTMLElement.prototype, 'inert', originalInertDescriptor);
    } else {
      delete (HTMLElement.prototype as { inert?: unknown }).inert;
    }
  });

  function removeNativeInert() {
    delete (HTMLElement.prototype as { inert?: unknown }).inert;
  }

  it('suppresses focus on descendants when native inert is absent and restores original tabIndex on reopen', () => {
    removeNativeInert();

    const container = document.createElement('div');
    const button = document.createElement('button');
    const explicitZero = document.createElement('div');
    explicitZero.setAttribute('tabindex', '0');
    const intentionallyUnfocusable = document.createElement('button');
    intentionallyUnfocusable.setAttribute('tabindex', '-1');
    container.append(button, explicitZero, intentionallyUnfocusable);
    document.body.appendChild(container);

    button.focus();
    expect(document.activeElement).toBe(button);

    const restore = applyInertFallback(container, true);
    expect(button.tabIndex).toBe(-1);
    expect(explicitZero.tabIndex).toBe(-1);
    expect(intentionallyUnfocusable.tabIndex).toBe(-1);
    expect(document.activeElement).not.toBe(button);

    // Reopen / restore preserves original attributes, keeping intentionally unfocusable elements at -1.
    restore();
    expect(button.hasAttribute('tabindex')).toBe(false);
    expect(explicitZero.getAttribute('tabindex')).toBe('0');
    expect(intentionallyUnfocusable.getAttribute('tabindex')).toBe('-1');
  });

  it('is a no-op when native inert is supported', () => {
    Object.defineProperty(HTMLElement.prototype, 'inert', {
      value: false,
      writable: true,
      configurable: true,
    });

    const container = document.createElement('div');
    const button = document.createElement('button');
    container.appendChild(button);
    document.body.appendChild(container);

    const restore = applyInertFallback(container, true);
    expect(button.hasAttribute('tabindex')).toBe(false);
    restore();
    expect(button.hasAttribute('tabindex')).toBe(false);
  });
});
