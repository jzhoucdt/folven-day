import { useLayoutEffect, useRef, type RefObject } from 'react';
import { applyInertFallback } from '../lib/domCompat';

const FOCUSABLE = 'button:not([disabled]),input:not([disabled]),textarea:not([disabled]),select:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])';
const HIDDEN = '[inert],[hidden],[aria-hidden="true"]';
const ISOLATION_EXEMPT = 'script,style,link,meta,template,[data-live-announcer]';

interface Sheet {
  panel: HTMLElement;
  isolationRoot?: HTMLElement | null;
  previous: Element | null;
}

const sheets = new Set<Sheet>();
const isolated = new Map<HTMLElement, () => void>();

function topSheet() {
  let top: Sheet | undefined;
  for (const sheet of sheets) {
    if (!sheet.panel.isConnected) continue;
    const layer = Number(sheet.panel.dataset.sheetDialog) - Number(top?.panel.dataset.sheetDialog);
    if (!top || layer > 0 || (layer === 0 && (top.panel.compareDocumentPosition(sheet.panel) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)) {
      top = sheet;
    }
  }
  return top;
}

export function getTopSheetDialog() {
  return topSheet()?.panel;
}

function updateIsolation(top: Sheet | undefined) {
  const siblings = new Set<HTMLElement>();
  // Keep existing sheets isolated when they are stacked above a modal dialog.
  if (top && Array.from(sheets).some((sheet) => sheet.isolationRoot)) {
    for (let root = top.isolationRoot ?? top.panel.parentElement; root && root !== document.body; root = root.parentElement) {
      for (const child of Array.from(root.parentElement?.children ?? [])) {
        if (child !== root && child instanceof HTMLElement && !child.matches(ISOLATION_EXEMPT)) siblings.add(child);
      }
    }
  }

  for (const [element, restore] of isolated) {
    if (siblings.has(element)) continue;
    isolated.delete(element);
    restore();
    // An overlay can independently become inert while it is closing.
    if (element.getAttribute('aria-hidden') !== 'true') element.removeAttribute('inert');
  }
  for (const element of siblings) {
    if (element.hasAttribute('inert')) continue;
    element.setAttribute('inert', '');
    isolated.set(element, applyInertFallback(element, true));
  }
}

function focusPanel(panel: HTMLElement) {
  (panel.querySelector<HTMLElement>('[data-sheet-autofocus]') ?? panel).focus({ preventScroll: true });
}

function isVisible(item: HTMLElement, hasLayout: boolean): boolean {
  if (item.closest(HIDDEN)) return false;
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
  const pendingRestore = useRef<(() => void) | null>(null);

  useLayoutEffect(() => {
    const node = panel.current;
    if (!active || !node) {
      pendingRestore.current?.();
      pendingRestore.current = null;
      return;
    }
    pendingRestore.current = null;

    const currentTop = topSheet();
    const focused = document.activeElement;
    const previous = currentTop && node.contains(currentTop.panel) && node.contains(focused) ? currentTop.previous : focused;
    const sheet = { panel: node, isolationRoot: inertOverlay?.current, previous };
    sheets.add(sheet);
    const top = topSheet();
    updateIsolation(top);
    if (top === sheet && autofocus && !node.contains(focused)) focusPanel(node);

    const keydown = (event: KeyboardEvent) => {
      if (topSheet() !== sheet || event.defaultPrevented || event.isComposing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        dismiss.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const hasLayout = node.getClientRects().length > 0;
      const items = Array.from(node.querySelectorAll<HTMLElement>(FOCUSABLE))
        .filter((item) => item.tabIndex >= 0 && isVisible(item, hasLayout));
      const first = items[0] ?? node;
      const last = items[items.length - 1] ?? node;
      const current = document.activeElement;
      if (!node.contains(current) || current === node || current === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener('keydown', keydown);

    return () => {
      document.removeEventListener('keydown', keydown);
      sheets.delete(sheet);
      updateIsolation(topSheet());
      const restoreFocus = () => {
        const current = document.activeElement;
        if (current && current !== document.body && !node.contains(current)) return;
        const next = topSheet()?.panel;
        if (previous instanceof HTMLElement && previous.isConnected && previous !== document.body
          && !node.contains(previous) && !previous.closest(HIDDEN) && (!next || next.contains(previous))) {
          previous.focus({ preventScroll: true });
        } else if (next && !node.contains(next)) {
          focusPanel(next);
        }
      };
      // A mounted overlay can lose focus again when React commits its hidden state.
      pendingRestore.current = restoreFocus;
      restoreFocus();
    };
  }, [active, autofocus, panel, inertOverlay]);
}
