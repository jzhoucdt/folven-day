import { useEffect, useRef, type RefObject } from 'react';
import { useCloseTopOverlay } from './useCloseTopOverlay';

/**
 * Dismisses an open popover or menu on Escape (capture phase so parent sheets/drawers stay open),
 * outside `mousedown` when `containerRef` is provided, and Android Back (`useCloseTopOverlay`).
 */
export function usePopoverDismiss(
  open: boolean,
  onClose: () => void,
  containerRef?: RefObject<HTMLElement | null>,
) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useCloseTopOverlay(open, onClose);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      closeRef.current();
    };

    const onMouseDown = (event: MouseEvent) => {
      const container = containerRef?.current;
      if (!container) return;
      if (event.target instanceof Node && container.contains(event.target)) return;
      closeRef.current();
    };

    document.addEventListener('keydown', onKeyDown, true);
    if (containerRef) document.addEventListener('mousedown', onMouseDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      if (containerRef) document.removeEventListener('mousedown', onMouseDown);
    };
  }, [open, containerRef]);
}
