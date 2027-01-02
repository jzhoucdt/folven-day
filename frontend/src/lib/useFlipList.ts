import { useCallback, useLayoutEffect, useRef } from 'react';
import { useReducedMotion } from './useReducedMotion';

const timing = { duration: 220, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };

/** Snapshot row positions before reordering, then animate surviving rows from those positions. */
export function useFlipList(orderKey: string) {
  const reducedMotion = useReducedMotion();
  const nodes = useRef(new Map<string, HTMLElement>());
  const refs = useRef(new Map<string, (element: HTMLElement | null) => void>());
  const animations = useRef(new Map<HTMLElement, Animation>());
  const before = useRef<Map<string, DOMRect> | null>(null);

  const stopAnimations = useCallback(() => {
    animations.current.forEach((animation) => animation.cancel());
    animations.current.clear();
  }, []);

  const ref = useCallback((id: string) => {
    let callback = refs.current.get(id);
    if (!callback) {
      let attached: HTMLElement | null = null;
      callback = (element) => {
        if (element) {
          nodes.current.set(id, element);
        } else if (attached) {
          animations.current.get(attached)?.cancel();
          animations.current.delete(attached);
          if (nodes.current.get(id) === attached) nodes.current.delete(id);
        }
        attached = element;
      };
      refs.current.set(id, callback);
    }
    return callback;
  }, []);

  const snapshot = useCallback(() => {
    if (reducedMotion) return;
    before.current = new Map(Array.from(nodes.current, ([id, element]) => [id, element.getBoundingClientRect()]));
  }, [reducedMotion]);

  useLayoutEffect(() => stopAnimations, [stopAnimations]);

  useLayoutEffect(() => {
    if (reducedMotion) stopAnimations();
    for (const id of refs.current.keys()) {
      if (!nodes.current.has(id)) refs.current.delete(id);
    }
    const positions = before.current;
    before.current = null;
    if (!positions || reducedMotion) return;

    stopAnimations();
    const moves = Array.from(nodes.current, ([id, element]) => {
      const first = positions.get(id);
      if (!first || typeof element.animate !== 'function') return null;
      const last = element.getBoundingClientRect();
      const x = first.left - last.left;
      const y = first.top - last.top;
      return Math.abs(x) >= 1 || Math.abs(y) >= 1 ? { element, x, y } : null;
    });
    for (const move of moves) {
      if (!move) continue;
      const { element, x, y } = move;
      const animation = element.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: 'none' }], timing);
      animations.current.set(element, animation);
      animation.onfinish = () => {
        if (animations.current.get(element) === animation) animations.current.delete(element);
      };
    }
  }, [orderKey, reducedMotion, stopAnimations]);

  return { ref, snapshot };
}
