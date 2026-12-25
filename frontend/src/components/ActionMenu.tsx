import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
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

const TEXT_INPUT_TAGS = new Set(['INPUT', 'TEXTAREA', 'SELECT']);

export interface UseMenuKeyboardOptions {
  triggerRef?: RefObject<HTMLElement | null>;
  containerRef?: RefObject<HTMLElement | null>;
}

export function useMenuKeyboard(
  menuRef: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  options?: UseMenuKeyboardOptions,
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const triggerRef = options?.triggerRef;
  const containerRef = options?.containerRef;

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!open || !menu) return;

    const previous = triggerRef?.current ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
    let suppressRestore = false;

    const getItems = () => Array.from(menu.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR));
    const initialTarget =
      menu.querySelector<HTMLElement>('[role="menuitemradio"][aria-checked="true"]:not([disabled]),[role="menuitemcheckbox"][aria-checked="true"]:not([disabled]),[data-menu-active="true"]:not([disabled])')
      ?? getItems()[0]
      ?? menu;
    initialTarget.focus({ preventScroll: true });

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        closeRef.current();
        return;
      }

      const target = event.target as HTMLElement | null;
      if (target && TEXT_INPUT_TAGS.has(target.tagName)) return;

      if (event.key === 'ArrowDown' || event.key === 'ArrowUp' || event.key === 'Home' || event.key === 'End') {
        const items = getItems();
        if (items.length === 0) return;
        event.preventDefault();
        const current = items.indexOf(document.activeElement as HTMLElement);
        let next: number;
        if (event.key === 'Home') next = 0;
        else if (event.key === 'End') next = items.length - 1;
        else if (event.key === 'ArrowDown') next = current < 0 ? 0 : (current + 1) % items.length;
        else next = current < 0 ? items.length - 1 : (current - 1 + items.length) % items.length;
        items[next]?.focus();
      }
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (menu.contains(target)) return;
      if (triggerRef?.current?.contains(target)) return;
      if (containerRef?.current?.contains(target)) return;
      if (target instanceof HTMLElement && target.closest('button,input,textarea,select,a[href],[tabindex]:not([tabindex="-1"])')) {
        suppressRestore = true;
      }
      closeRef.current();
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);

    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
      if (suppressRestore) return;
      const active = document.activeElement;
      if ((menu.contains(active) || active === document.body || active === null) && previous?.isConnected && previous !== document.body) {
        previous.focus({ preventScroll: true });
      }
    };
  }, [open, menuRef, triggerRef, containerRef]);
}

export interface ActionMenuBackdrop {
  className: string;
  onContextMenu?: (event: MouseEvent<HTMLDivElement>) => void;
}

export interface ActionMenuProps {
  open: boolean;
  onClose: () => void;
  ariaLabel?: string;
  className?: string;
  style?: CSSProperties;
  triggerRef?: RefObject<HTMLElement | null>;
  containerRef?: RefObject<HTMLElement | null>;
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
  containerRef,
  backdrop,
  children,
}: ActionMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null);
  useCloseTopOverlay(open, onClose);
  useMenuKeyboard(menuRef, open, onClose, { triggerRef, containerRef });
  const backdropHandlers = useBackdropDismiss(open && Boolean(backdrop), onClose);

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
      >
        {children}
      </div>
    </>
  );
}
