import {
  useLayoutEffect,
  useRef,
  type CSSProperties,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { AnimatePresence, motion, useIsPresent, useReducedMotion } from 'motion/react';
import { useInertFallback } from '../lib/domCompat';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';

const MENU_ITEM_SELECTOR = [
  '[role="menuitem"]:not([disabled]):not([aria-disabled="true"])',
  '[role="menuitemradio"]:not([disabled]):not([aria-disabled="true"])',
  '[role="menuitemcheckbox"]:not([disabled]):not([aria-disabled="true"])',
].join(',');

const MENU_EASE = [0.22, 1, 0.36, 1] as const;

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

export function ActionMenu({ open, ...props }: ActionMenuProps) {
  return (
    <AnimatePresence>
      {open && <ActionMenuOverlay key="action-menu" {...props} />}
    </AnimatePresence>
  );
}

function ActionMenuOverlay({
  onClose,
  ariaLabel,
  className = '',
  style,
  triggerRef,
  backdrop,
  children,
}: Omit<ActionMenuProps, 'open'>) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const menuRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const pendingRestore = useRef<(() => void) | null>(null);
  const hasBackdrop = Boolean(backdrop);
  useCloseTopOverlay(present, onClose);
  useInertFallback(menuRef, !present);
  const backdropHandlers = useBackdropDismiss(present && hasBackdrop, onClose);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!present || !menu) {
      pendingRestore.current?.();
      pendingRestore.current = null;
      return;
    }
    pendingRestore.current = null;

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
      if (!outsidePointer) {
        pendingRestore.current = restoreFocus;
        restoreFocus();
      }
      // A nonfocusable pointer target can blur the menu during the browser's default action.
      else if (outsidePointer === 'surface') window.setTimeout(restoreFocus, 0);
    };
  }, [present, triggerRef, hasBackdrop]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (!present || event.defaultPrevented || event.nativeEvent.isComposing) return;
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

  return (
    <div className="contents" aria-hidden={!present || undefined}>
      {backdrop && (
        <motion.div
          className={`${backdrop.className}${present ? '' : ' pointer-events-none'}`}
          aria-hidden="true"
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.14 }}
          {...backdropHandlers}
          onContextMenu={present ? backdrop.onContextMenu : undefined}
        />
      )}
      <motion.div
        ref={menuRef}
        role="menu"
        aria-label={ariaLabel}
        aria-hidden={!present || undefined}
        inert={!present || undefined}
        tabIndex={-1}
        className={`${className}${present ? '' : ' pointer-events-none'}`}
        style={style}
        initial={reduced ? false : { opacity: 0, scale: 0.96, y: -4 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: -4 }}
        transition={{ duration: reduced ? 0 : 0.14, ease: MENU_EASE }}
        onKeyDown={onKeyDown}
        onBlur={(event) => {
          if (!present) return;
          const next = event.relatedTarget;
          if (next && !event.currentTarget.contains(next) && !triggerRef?.current?.contains(next)) onClose();
        }}
      >
        {children}
      </motion.div>
    </div>
  );
}
