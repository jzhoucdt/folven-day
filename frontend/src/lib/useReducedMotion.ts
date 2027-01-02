import { useSyncExternalStore } from 'react';
import { subscribeMediaQuery } from './domCompat';

const query = '(prefers-reduced-motion: reduce)';
const subscribe = (onChange: () => void) => subscribeMediaQuery(window.matchMedia?.(query), onChange);
const getSnapshot = () => window.matchMedia?.(query)?.matches ?? false;

export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, () => false);
}
