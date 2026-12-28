import { useSyncExternalStore } from 'react';
import { demoLocalKey } from '../../demo/demoMode';
import { getLocale, useI18n, type ResolvedLocale } from '../../i18n';

const key = demoLocalKey('dailyos:calendar-show-lunar');
const eventName = 'dailyos:calendar-show-lunar-pref';

type StoredOverride = 'true' | 'false' | null;
let memoryOverride: StoredOverride = null;

function readOverride(): StoredOverride {
  try {
    const value = localStorage.getItem(key);
    if (value === 'true' || value === 'false') return value;
    return null;
  } catch {
    return memoryOverride;
  }
}

function subscribe(fn: () => void) {
  window.addEventListener(eventName, fn);
  window.addEventListener('storage', fn);
  return () => {
    window.removeEventListener(eventName, fn);
    window.removeEventListener('storage', fn);
  };
}

export function getShowChineseCalendar(locale: ResolvedLocale = getLocale()): boolean {
  const override = readOverride();
  return override === null ? locale === 'zh-CN' : override === 'true';
}

export function useShowChineseCalendar(): boolean {
  const { locale } = useI18n();
  const override = useSyncExternalStore(subscribe, readOverride, () => null);
  return override === null ? locale === 'zh-CN' : override === 'true';
}

export function setShowChineseCalendar(enabled: boolean): void {
  memoryOverride = enabled ? 'true' : 'false';
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, memoryOverride);
  } catch { /* Keep the in-memory setting. */ }
  window.dispatchEvent(new Event(eventName));
}

export function clearShowChineseCalendarOverride(): void {
  memoryOverride = null;
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch { /* Storage is optional. */ }
  window.dispatchEvent(new Event(eventName));
}
