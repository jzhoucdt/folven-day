import { useI18n } from '../../i18n';
import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Timer } from 'lucide-react';
import { animate, motion, useMotionValue } from 'motion/react';
import { useReducedMotion } from '../../lib/useReducedMotion';
import type { FocusSession } from '../../types/domain';
import { safeReleasePointerCapture, safeSetPointerCapture } from '../../utils/pointerCapture';
import { displayTime, focusDisplaySeconds } from './focusClock';
import { useFocusNow } from './useFocusSession';

const UI_SCALE = 1.1;
const DESKTOP_QUERY = '(min-width: 768px)';

function getInitialEdge(): 'left' | 'right' {
  if (typeof window === 'undefined') return 'right';
  const isDesktop = window.matchMedia?.(DESKTOP_QUERY)?.matches ?? window.innerWidth >= 768;
  return isDesktop ? 'right' : 'left';
}

export function FloatingFocusPill({ session, onReturn }: { session: FocusSession; onReturn: () => void }) {
  const { t } = useI18n();
  const now = useFocusNow(session.status === 'running', session.id);
  const reduced = useReducedMotion();
  const [frame, setFrame] = useState<HTMLDivElement | null>(null);
  const [button, setButton] = useState<HTMLButtonElement | null>(null);
  const [initialEdge] = useState(getInitialEdge);
  const edge = useRef(initialEdge);
  const gesture = useRef<{ id: number; x: number; y: number; left: number; top: number } | null>(null);
  const dragged = useRef(false);
  const x = useMotionValue(0);
  const y = useMotionValue(0);
  const positioned = useRef(false);
  const snap = useRef<{ stop: () => void } | undefined>(undefined);

  useLayoutEffect(() => {
    if (!frame || !button) return;
    const resize = () => {
      snap.current?.stop();
      snap.current = undefined;
      const maxX = Math.max(0, frame.clientWidth - button.offsetWidth);
      const maxY = Math.max(0, frame.clientHeight - button.offsetHeight);
      x.set(edge.current === 'right' ? maxX : 0);
      y.set(positioned.current ? Math.min(y.get(), maxY) : maxY);
      positioned.current = true;
    };
    resize();
    if (typeof ResizeObserver === 'function') {
      const observer = new ResizeObserver(resize);
      observer.observe(frame);
      observer.observe(button);
      return () => { observer.disconnect(); snap.current?.stop(); };
    }
    window.addEventListener('resize', resize);
    return () => { window.removeEventListener('resize', resize); snap.current?.stop(); };
  }, [frame, button, x, y]);

  function move(event: PointerEvent<HTMLButtonElement>) {
    const start = gesture.current;
    if (!start || start.id !== event.pointerId) return;
    const dx = event.clientX - start.x;
    const dy = event.clientY - start.y;
    if (!dragged.current && Math.hypot(dx, dy) < 6) return;
    dragged.current = true;
    const maxX = Math.max(0, (frame?.clientWidth ?? 0) - (button?.offsetWidth ?? 0));
    const maxY = Math.max(0, (frame?.clientHeight ?? 0) - (button?.offsetHeight ?? 0));
    x.set(Math.min(maxX, Math.max(0, start.left + dx)));
    y.set(Math.min(maxY, Math.max(0, start.top + dy)));
  }

  useLayoutEffect(() => {
    if (!reduced || !snap.current) return;
    snap.current.stop();
    snap.current = undefined;
    const maxX = Math.max(0, (frame?.clientWidth ?? 0) - (button?.offsetWidth ?? 0));
    x.set(edge.current === 'right' ? maxX : 0);
  }, [reduced, frame, button, x]);

  function end(event: PointerEvent<HTMLButtonElement>) {
    if (gesture.current?.id !== event.pointerId) return;
    gesture.current = null;
    safeReleasePointerCapture(event.currentTarget, event.pointerId);
    if (!dragged.current) return;
    const maxX = Math.max(0, (frame?.clientWidth ?? 0) - (button?.offsetWidth ?? 0));
    const right = x.get() >= maxX / 2;
    edge.current = right ? 'right' : 'left';
    if (reduced) x.set(right ? maxX : 0);
    else snap.current = animate(x, right ? maxX : 0, {
      type: 'spring', stiffness: 420, damping: 32,
      onComplete: () => { snap.current = undefined; },
    });
  }

  return <motion.div ref={setFrame} className="pointer-events-none fixed inset-x-3 top-20 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-[35] md:inset-x-5 md:bottom-5" initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={reduced ? undefined : { opacity: 0 }} transition={reduced ? { duration: 0 } : undefined}>
    <motion.button ref={setButton} type="button" className="pointer-events-auto absolute left-0 top-0 flex touch-none select-none items-center gap-2 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-2.5 py-1.5 text-sm font-semibold text-[color:var(--text-primary)] shadow-[var(--card-shadow)]" style={{ x, y }} aria-label={t('views.focus.returnToTimer')}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        snap.current?.stop();
        snap.current = undefined;
        dragged.current = false;
        gesture.current = { id: event.pointerId, x: event.clientX, y: event.clientY, left: x.get(), top: y.get() };
        safeSetPointerCapture(event.currentTarget, event.pointerId);
      }} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
      onClick={(event) => { if (event.detail === 0 || !dragged.current) onReturn(); }}>
      <span className="flex size-7 items-center justify-center rounded-lg bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] text-[color:var(--accent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] dark:text-[color:var(--accent)]"><Timer size={15 * UI_SCALE} /></span>
      <span className="tabular-nums">{displayTime(focusDisplaySeconds(session, now))}</span>
    </motion.button>
  </motion.div>;
}
