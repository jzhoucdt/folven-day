import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';

const MENU_ITEM_SELECTOR = [
  '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])',
  '[role="menuitemradio"]:not([disabled]):not([aria-disabled="true"])',
  '[role="menuitemcheckbox"]:not([disabled]):not([aria-disabled="true"])',
].join(',');

function menuItems(menu: HTMLElement) {
  return Array.from(menu.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR))
    .filter((item) => item.closest('[role="menu"]') === menu && !item.closest('[hidden],[inert],[aria-hidden="true"]'));
}

interface ActionMenuBackdrop {
  className: string;
  onContextMenu?: (event: MouseEvent<HTMLDivElement>) => void;
}

interface ActionMenuProps {
  open: boolean;
  onClose: () => void;
  ariaLabel: string;
  className?: string;
  style?: CSSProperties;
  triggerRef?: RefObject<HTMLElement | null>;
  backdrop?: ActionMenuBackdrop;
  children: ReactNode;
}

export function ActionMenu({
  open,
  onClose,
  ariaLabel,
  className = '',
  style,
  triggerRef,
  backdrop,
  children,
}: ActionMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const hasBackdrop = Boolean(backdrop);
  useCloseTopOverlay(open, onClose);
  const backdropHandlers = useBackdropDismiss(open && hasBackdrop, onClose);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu) return;

    const previous = triggerRef?.current ?? document.activeElement;
    let outsidePointer: 'focusable' | 'surface' | undefined;
    const items = menuItems(menu);
    const initialTarget = items.find((item) => item.matches('[aria-checked="true"],[data-menu-active="true"]')) ?? items[0] ?? menu;
    initialTarget.focus({ preventScroll: true });

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Node) || menu.contains(target) || triggerRef?.current?.contains(target)) return;
      const focusable = target instanceof Element && target.closest('button,input,textarea,select,a[href],[tabindex]:not([tabindex="-1"])');
      outsidePointer = focusable ? 'focusable' : 'surface';
      closeRef.current();
    };
    const restoreFocus = () => {
      const active = document.activeElement;
      if ((menu.contains(active) || active === document.body || active === null)
        && previous instanceof HTMLElement && previous.isConnected && previous !== document.body) {
        previous.focus({ preventScroll: true });
      }
    };

    if (!hasBackdrop) document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      if (!hasBackdrop) document.removeEventListener('pointerdown', onPointerDown, true);
      if (!outsidePointer) restoreFocus();
      // A nonfocusable pointer target can blur the menu during the browser's default action.
      else if (outsidePointer === 'surface') window.setTimeout(restoreFocus, 0);
    };
  }, [open, triggerRef, hasBackdrop]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.defaultPrevented || event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
    const menu = event.currentTarget;
    const items = menuItems(menu);
    if (items.length === 0) return;
    const current = items.findIndex((item) => item === document.activeElement);
    if (current < 0 && event.target !== menu) return;

    event.preventDefault();
    let next: number;
    if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = items.length - 1;
    else if (event.key === 'ArrowDown') next = (current + 1) % items.length;
    else next = current <= 0 ? items.length - 1 : current - 1;
    items[next]?.focus();
  }

  if (!open) return null;

  return (
    <>
      {backdrop && (
        <div
          className={backdrop.className}
          aria-hidden="true"
          {...backdropHandlers}
          onContextMenu={backdrop.onContextMenu}
        />
      )}
      <div
        ref={menuRef}
        role="menu"
        aria-label={ariaLabel}
        tabIndex={-1}
        className={className}
        style={style}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          const next = event.relatedTarget;
          if (next && !event.currentTarget.contains(next) && !triggerRef?.current?.contains(next)) onClose();
        }}
      >
        {children}
      </div>
    </>
  );
}
