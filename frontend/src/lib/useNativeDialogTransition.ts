import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useInertFallback } from './domCompat';
import './native-dialog-transition.css';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.(REDUCED_MOTION_QUERY).matches);
}

function parseMaxDurationMs(raw: string): number {
  if (!raw) return 0;
  let maxMs = 0;
  for (const token of raw.split(',')) {
    const trimmed = token.trim().toLowerCase();
    if (!trimmed) continue;
    const ms = trimmed.endsWith('ms')
      ? Number.parseFloat(trimmed.slice(0, -2))
      : trimmed.endsWith('s')
        ? Number.parseFloat(trimmed.slice(0, -1)) * 1000
        : Number.NaN;
    if (Number.isFinite(ms) && ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

function getExitAnimationDurationMs(element: HTMLElement): number {
  if (typeof window === 'undefined' || typeof window.getComputedStyle !== 'function') return 0;
  const style = window.getComputedStyle(element);
  const name = (style.animationName || '').trim();
  if (!name || name === 'none') return 0;
  return parseMaxDurationMs(style.animationDuration || '');
}

function closeDialogElement(element: HTMLDialogElement | null): void {
  if (!element) return;
  if (element.open && typeof element.close === 'function') {
    try {
      element.close();
      return;
    } catch {
      // Fall through to attribute/property cleanup when dialog is not modal or unsupported.
    }
  }
  if (element.hasAttribute('open')) element.removeAttribute('open');
  if (element.open) {
    try {
      element.open = false;
    } catch {
      // Ignore read-only open property on legacy elements.
    }
  }
}

export interface NativeDialogTransitionOptions {
  /** Whether the dialog is currently mounted/active (resets closing state when reopened). */
  active?: boolean;
  /** Default callback invoked after the exit animation completes and the dialog closes. */
  onClose?: () => void;
  /** Optional external backdrop element (e.g. AuthView's `.auth-backdrop`) to animate alongside the dialog. */
  backdropRef?: RefObject<HTMLElement | null>;
}

export interface NativeDialogTransitionResult {
  closing: boolean;
  requestClose: (callback?: () => void) => void;
  dialogProps: {
    'data-native-dialog-transition': 'true';
    'data-closing': 'true' | undefined;
    inert: true | undefined;
    'aria-hidden': true | undefined;
  };
  backdropProps: {
    'data-native-dialog-backdrop': 'true';
    'data-closing': 'true' | undefined;
  };
}

/**
 * Coordinates GPU-composited enter/exit CSS animations for native `<dialog>` modals.
 * Delays `element.close()` and `onClose()` until `animationend` fires, with immediate close
 * when reduced motion is active or no CSS exit animation is running (e.g. jsdom / fallback).
 */
export function useNativeDialogTransition(
  dialogRef: RefObject<HTMLDialogElement | null>,
  options: NativeDialogTransitionOptions = {},
): NativeDialogTransitionResult {
  const { active = true, onClose, backdropRef } = options;
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const cleanupRef = useRef<(() => void) | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useInertFallback(dialogRef, closing);

  useEffect(() => {
    if (!active) {
      cleanupRef.current?.();
      cleanupRef.current = null;
      closingRef.current = false;
      setClosing(false);
    }
  }, [active]);

  useEffect(() => () => {
    cleanupRef.current?.();
    cleanupRef.current = null;
  }, []);

  const requestClose = useCallback((callback?: () => void) => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);

    const element = dialogRef.current;
    const backdrop = backdropRef?.current ?? null;
    if (element) {
      element.dataset.closing = 'true';
      element.setAttribute('aria-hidden', 'true');
      element.setAttribute('inert', '');
    }
    if (backdrop) {
      backdrop.dataset.closing = 'true';
    }

    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      cleanupRef.current?.();
      cleanupRef.current = null;
      closeDialogElement(element);
      (callback ?? onCloseRef.current)?.();
    };

    if (!element || prefersReducedMotion()) {
      finish();
      return;
    }

    const durationMs = getExitAnimationDurationMs(element);
    if (durationMs <= 0) {
      finish();
      return;
    }

    const onAnimationEnd = (event: AnimationEvent) => {
      if (event.target === element) finish();
    };
    element.addEventListener('animationend', onAnimationEnd);
    const timer = window.setTimeout(finish, durationMs + 50);

    cleanupRef.current = () => {
      element.removeEventListener('animationend', onAnimationEnd);
      window.clearTimeout(timer);
    };
  }, [dialogRef, backdropRef]);

  return {
    closing,
    requestClose,
    dialogProps: {
      'data-native-dialog-transition': 'true',
      'data-closing': closing ? 'true' : undefined,
      inert: closing ? true : undefined,
      'aria-hidden': closing ? true : undefined,
    },
    backdropProps: {
      'data-native-dialog-backdrop': 'true',
      'data-closing': closing ? 'true' : undefined,
    },
  };
}
