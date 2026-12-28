import { useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useInertFallback } from '../lib/domCompat';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';
import { useSheetFocus } from './sheetFocus';

export interface ModalDialogProps {
  open?: boolean;
  onClose: () => void;
  label?: string;
  labelledBy?: string;
  layer?: number;
  autofocus?: boolean;
  as?: 'div' | 'aside' | 'section';
  overlayClassName?: string;
  backdropClassName?: string;
  dismissOnBackdrop?: boolean;
  portal?: boolean;
  panelClassName?: string;
  children: ReactNode;
}

export function ModalDialog({
  open = true,
  onClose,
  label,
  labelledBy,
  layer = 50,
  autofocus = true,
  as = 'div',
  overlayClassName = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/50',
  backdropClassName,
  dismissOnBackdrop = true,
  portal = false,
  panelClassName = '',
  children,
}: ModalDialogProps) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useCloseTopOverlay(open, onClose);
  useInertFallback(overlayRef, !open);
  useSheetFocus(panelRef, open, onClose, autofocus, overlayRef);

  const backdrop = useBackdropDismiss(open && dismissOnBackdrop, onClose);
  const Panel = as;

  if (typeof document === 'undefined') return null;
  const dialog = (
    <div
      ref={overlayRef}
      className={overlayClassName}
      inert={!open || undefined}
      aria-hidden={!open || undefined}
      {...(!backdropClassName && dismissOnBackdrop ? backdrop : {})}
    >
      {backdropClassName && (
        <div
          aria-hidden="true"
          className={backdropClassName}
          {...(dismissOnBackdrop ? backdrop : {})}
        />
      )}
      <Panel
        ref={panelRef as RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        data-sheet-dialog={String(layer)}
        tabIndex={-1}
        className={panelClassName}
      >
        {children}
      </Panel>
    </div>
  );
  return portal ? createPortal(dialog, document.body) : dialog;
}
