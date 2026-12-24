import { useLayoutEffect, useRef, type RefObject } from 'react';
import { applyInertFallback } from '../lib/domCompat';

const selector = 'button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';
const IGNORED_TAGS = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE']);
const inertCounts = new WeakMap<HTMLElement, { count: number; hadInert: boolean; restoreFallback?: () => void }>();

function markInert(el: HTMLElement) {
  const existing = inertCounts.get(el);
  if (existing) {
    existing.count += 1;
    return;
  }
  const hadInert = el.hasAttribute('inert');
  let restoreFallback: (() => void) | undefined;
  if (!hadInert) {
    el.setAttribute('inert', '');
    el.inert = true;
    restoreFallback = applyInertFallback(el, true);
  }
  inertCounts.set(el, { count: 1, hadInert, restoreFallback });
}

function unmarkInert(el: HTMLElement) {
  const existing = inertCounts.get(el);
  if (!existing) return;
  existing.count -= 1;
  if (existing.count > 0) return;
  inertCounts.delete(el);
  if (!existing.hadInert) {
    el.removeAttribute('inert');
    el.inert = false;
    existing.restoreFallback?.();
  }
}

function isolateSiblings(overlay: HTMLElement): HTMLElement[] {
  const marked: HTMLElement[] = [];
  let current: HTMLElement | null = overlay;
  while (current && current !== document.body) {
    const parent: HTMLElement | null = current.parentElement;
    if (!parent) break;
    for (const child of Array.from(parent.children)) {
      if (child === current || !(child instanceof HTMLElement) || IGNORED_TAGS.has(child.tagName)) continue;
      markInert(child);
      marked.push(child);
    }
    current = parent;
  }
  return marked;
}

function isVisible(item: HTMLElement, hasLayout: boolean): boolean {
  if (item.closest('[inert],[hidden],[aria-hidden="true"]')) return false;
  if (hasLayout) return item.getClientRects().length > 0;
  const style = window.getComputedStyle(item);
  return style.display !== 'none' && style.visibility !== 'hidden';
}

export function useSheetFocus(
  panel: RefObject<HTMLElement | null>,
  active: boolean,
  onDismiss: () => void,
  autofocus = true,
  inertOverlay?: RefObject<HTMLElement | null>,
) {
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;
  const pendingRestore = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const node = panel.current;
    if (!active || !node) {
      const target = pendingRestore.current;
      pendingRestore.current = null;
      if (target?.isConnected && target !== document.body) {
        const current = document.activeElement;
        if (!current || current === document.body || (node && node.contains(current))) {
          target.focus({ preventScroll: true });
        }
      }
      return;
    }
    pendingRestore.current = null;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const marked = inertOverlay?.current ? isolateSiblings(inertOverlay.current) : [];
    const top = () => {
      const dialogs = Array.from(document.querySelectorAll<HTMLElement>('[data-sheet-dialog]'))
        .filter((item) => !item.closest('[inert],[aria-hidden="true"]'))
        .sort((a, b) => Number(a.dataset.sheetDialog) - Number(b.dataset.sheetDialog));
      return dialogs[dialogs.length - 1] === node;
    };
    if (autofocus && !node.contains(previous)) {
      (node.querySelector<HTMLElement>('[data-sheet-autofocus]') ?? node).focus({ preventScroll: true });
    }
    const keydown = (e: KeyboardEvent) => {
      if (!top() || e.defaultPrevented) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        dismiss.current();
        return;
      }
      if (e.key !== 'Tab') return;
      const hasLayout = node.getClientRects().length > 0;
      const items = Array.from(node.querySelectorAll<HTMLElement>(selector))
        .filter((item) => item.tabIndex >= 0 && isVisible(item, hasLayout));
      const first = items[0] ?? node;
      const last = items[items.length - 1] ?? node;
      const current = document.activeElement;
      if (!node.contains(current) || current === node || current === (e.shiftKey ? first : last)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', keydown);
    return () => {
      document.removeEventListener('keydown', keydown);
      for (const el of marked) unmarkInert(el);
      const current = document.activeElement;
      if ((node.contains(current) || current === document.body || current === null) && previous?.isConnected && previous !== document.body) {
        pendingRestore.current = previous;
        previous.focus({ preventScroll: true });
      }
    };
  }, [active, autofocus, panel, inertOverlay]);
}
