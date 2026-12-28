import { useEffect, useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useIsPresent, usePresence, useReducedMotion } from 'motion/react';
import { useInertFallback } from '../lib/domCompat';
import { useBackdropDismiss } from '../lib/useBackdropDismiss';
import { useCloseTopOverlay } from '../lib/useCloseTopOverlay';
import { useSheetFocus } from './sheetFocus';

const MODAL_EASE = [0.22, 1, 0.36, 1] as const;

const MOTION_PANELS = {
  div: motion.div,
  aside: motion.aside,
  section: motion.section,
} as const;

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
  animated?: boolean;
  panelClassName?: string;
  children: ReactNode;
}

export function ModalDialog(props: ModalDialogProps) {
  const { open = true, portal = false, animated = true } = props;
  const [parentPresent, safeToRemove] = usePresence();

  const show = open && parentPresent;

  useEffect(() => {
    if (!parentPresent && (!animated || !open)) {
      safeToRemove?.();
    }
  }, [animated, parentPresent, open, safeToRemove]);

  if (typeof document === 'undefined') return null;

  if (!animated) {
    const dialog = <StaticModalDialogContent {...props} open={open} />;
    return portal ? createPortal(dialog, document.body) : dialog;
  }

  const dialog = (
    <AnimatePresence onExitComplete={() => { if (!parentPresent) safeToRemove?.(); }}>
      {show && <AnimatedModalDialogContent key="modal-dialog" {...props} />}
    </AnimatePresence>
  );
  return portal ? createPortal(dialog, document.body) : dialog;
}

function StaticModalDialogContent({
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

  return (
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
}

function AnimatedModalDialogContent({
  onClose,
  label,
  labelledBy,
  layer = 50,
  autofocus = true,
  as = 'div',
  overlayClassName = 'fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/50',
  backdropClassName,
  dismissOnBackdrop = true,
  panelClassName = '',
  children,
}: ModalDialogProps) {
  const present = useIsPresent();
  const reduced = useReducedMotion();
  const overlayRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLElement>(null);

  useCloseTopOverlay(present, onClose);
  useInertFallback(overlayRef, !present);
  useSheetFocus(panelRef, present, onClose, autofocus, overlayRef);

  const backdrop = useBackdropDismiss(present && dismissOnBackdrop, onClose);
  const MotionPanel = MOTION_PANELS[as];

  return (
    <motion.div
      ref={overlayRef}
      className={`${overlayClassName}${present ? '' : ' pointer-events-none'}`}
      inert={!present || undefined}
      aria-hidden={!present || undefined}
      initial={reduced ? false : { opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: reduced ? 0 : 0.16 }}
      {...(!backdropClassName && dismissOnBackdrop ? backdrop : {})}
    >
      {backdropClassName && (
        <motion.div
          aria-hidden="true"
          className={`${backdropClassName}${present ? '' : ' pointer-events-none'}`}
          initial={reduced ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0 : 0.16 }}
          {...(dismissOnBackdrop ? backdrop : {})}
        />
      )}
      <MotionPanel
        ref={panelRef as RefObject<HTMLDivElement>}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={labelledBy}
        data-sheet-dialog={String(layer)}
        tabIndex={-1}
        className={panelClassName}
        initial={reduced ? false : { opacity: 0, scale: 0.96, y: 8 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        exit={reduced ? { opacity: 0 } : { opacity: 0, scale: 0.96, y: 8 }}
        transition={{ duration: reduced ? 0 : 0.16, ease: MODAL_EASE }}
      >
        {children}
      </MotionPanel>
    </motion.div>
  );
}
