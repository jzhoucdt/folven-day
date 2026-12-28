import { useLayoutEffect, type RefObject } from 'react';

export const COMPAT_DIALOG_FALLBACK_CLASS = 'compat-dialog-fallback';

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button',
  'input',
  'select',
  'textarea',
  'iframe',
  'summary',
  '[tabindex]',
  '[contenteditable]:not([contenteditable="false"])',
].join(',');

/**
 * Subscribe to MediaQueryList changes with legacy Safari 13 / older WebView
 * fallback (`addListener` / `removeListener`) when `addEventListener` is absent.
 */
export function subscribeMediaQuery(
  media: MediaQueryList | null | undefined,
  listener: (event: MediaQueryListEvent) => void,
): () => void {
  if (!media) return () => {};
  if (typeof media.addEventListener === 'function') {
    media.addEventListener('change', listener);
    return () => {
      if (typeof media.removeEventListener === 'function') {
        media.removeEventListener('change', listener);
      }
    };
  }
  if (typeof media.addListener === 'function') {
    media.addListener(listener);
    return () => {
      if (typeof media.removeListener === 'function') {
        media.removeListener(listener);
      }
    };
  }
  return () => {};
}

export interface CompatDialogOptions {
  /** Called when Escape is pressed in fallback mode (when `showModal` is unavailable). */
  onEscape?: () => void;
  /** CSS class added in fallback mode to provide backdrop and z-index styling. */
  fallbackClass?: string;
}

/**
 * Opens a `<dialog>` using native `showModal()` when supported, or falls back to
 * setting `open`, adding a modal fallback class, and binding an Escape key handler.
 * Returns an idempotent cleanup callback safe to call even if the dialog is already closed.
 */
export function openCompatDialog(dialog: HTMLDialogElement, options?: CompatDialogOptions): () => void {
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
    let cleaned = false;
    return () => {
      if (cleaned) return;
      cleaned = true;
      if (dialog.open && typeof dialog.close === 'function') {
        dialog.close();
      }
    };
  }

  const fallbackClass = options?.fallbackClass ?? COMPAT_DIALOG_FALLBACK_CLASS;
  dialog.setAttribute('open', '');
  try {
    dialog.open = true;
  } catch {
    // Ignore if `open` is not a writable property on legacy HTMLUnknownElement.
  }
  dialog.classList.add(fallbackClass);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    if (options?.onEscape) {
      options.onEscape();
      return;
    }
    const cancelEvent = new Event('cancel', { cancelable: true });
    if (dialog.dispatchEvent(cancelEvent)) {
      cleanup();
    }
  };

  document.addEventListener('keydown', onKeyDown);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    document.removeEventListener('keydown', onKeyDown);
    dialog.classList.remove(fallbackClass);
    if (dialog.hasAttribute('open')) dialog.removeAttribute('open');
    if (dialog.open) {
      try {
        dialog.open = false;
      } catch {
        // Ignore read-only `open` property.
      }
    }
  };

  return cleanup;
}

/** Returns whether the runtime supports the native `HTMLElement.prototype.inert` property. */
export function supportsInert(): boolean {
  return typeof HTMLElement !== 'undefined' && 'inert' in HTMLElement.prototype;
}

const savedTabIndices = new WeakMap<HTMLElement, Map<HTMLElement, string | null>>();

function restoreSavedTabIndices(container: HTMLElement): void {
  const saved = savedTabIndices.get(container);
  if (!saved) return;
  saved.forEach((original, element) => {
    if (original === null) {
      element.removeAttribute('tabindex');
    } else {
      element.setAttribute('tabindex', original);
    }
  });
  saved.clear();
  savedTabIndices.delete(container);
}

/**
 * Fallback focus-suppression helper for runtimes lacking native `HTMLElement.prototype.inert`.
 * When `inert` is true, sets `tabIndex = -1` on focusable descendants and records their original
 * `tabindex` attributes; calling the returned cleanup (or calling with `inert = false`) restores
 * each element's original `tabindex` value.
 */
export function applyInertFallback(container: HTMLElement, inert: boolean): () => void {
  if (supportsInert()) return () => {};
  if (!inert) {
    restoreSavedTabIndices(container);
    return () => {};
  }

  let saved = savedTabIndices.get(container);
  if (!saved) {
    saved = new Map<HTMLElement, string | null>();
    savedTabIndices.set(container, saved);
  }

  const descendants = container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR);
  descendants.forEach((element) => {
    if (!saved!.has(element)) {
      saved!.set(element, element.getAttribute('tabindex'));
    }
    element.tabIndex = -1;
  });

  if (document.activeElement instanceof HTMLElement && container.contains(document.activeElement)) {
    document.activeElement.blur();
  }

  return () => restoreSavedTabIndices(container);
}

/** React hook that wires `applyInertFallback` to a container ref when `inert` is true. */
export function useInertFallback(ref: RefObject<HTMLElement | null>, inert: boolean): void {
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    return applyInertFallback(node, inert);
  }, [ref, inert]);
}
