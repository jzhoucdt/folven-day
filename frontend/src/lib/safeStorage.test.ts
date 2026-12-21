import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSafeStorage, safeLocalStorage, safeSessionStorage } from './safeStorage';
import { useAppearanceStore } from '../theme/appearanceStore';
import { reconcileAndroidReminders } from '../native/taskReminders';

describe('safeStorage', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    safeLocalStorage.clear();
    safeSessionStorage.clear();
  });

  it('passes through to native storage when available', () => {
    const backing = new Map<string, string>();
    const native = {
      getItem: vi.fn((k: string) => backing.get(k) ?? null),
      setItem: vi.fn((k: string, v: string) => { backing.set(k, v); }),
      removeItem: vi.fn((k: string) => { backing.delete(k); }),
      clear: vi.fn(() => { backing.clear(); }),
      key: vi.fn((i: number) => Array.from(backing.keys())[i] ?? null),
      get length() { return backing.size; },
    } as unknown as Storage;

    const storage = createSafeStorage(() => native);
    storage.setItem('alpha', '1');
    expect(storage.getItem('alpha')).toBe('1');
    expect(storage.length).toBe(1);
    expect(storage.key(0)).toBe('alpha');
    storage.removeItem('alpha');
    expect(storage.getItem('alpha')).toBeNull();
    expect(native.setItem).toHaveBeenCalledWith('alpha', '1');
    expect(native.removeItem).toHaveBeenCalledWith('alpha');
  });

  it('falls back to in-memory Map when accessing storage throws SecurityError', () => {
    const storage = createSafeStorage(() => {
      throw new DOMException('Access is denied', 'SecurityError');
    });

    expect(storage.getItem('k')).toBeNull();
    storage.setItem('k', 'value');
    expect(storage.getItem('k')).toBe('value');
    expect(storage.length).toBe(1);
    expect(storage.key(0)).toBe('k');

    storage.removeItem('k');
    expect(storage.getItem('k')).toBeNull();
    expect(storage.length).toBe(0);

    storage.setItem('a', '1');
    storage.setItem('b', '2');
    storage.clear();
    expect(storage.length).toBe(0);
    expect(storage.getItem('a')).toBeNull();
  });

  it('falls back to in-memory Map when setItem throws QuotaExceededError', () => {
    const backing = new Map<string, string>();
    const native = {
      getItem: (k: string) => backing.get(k) ?? null,
      setItem: () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); },
      removeItem: (k: string) => { backing.delete(k); },
      clear: () => { backing.clear(); },
      key: (i: number) => Array.from(backing.keys())[i] ?? null,
      get length() { return backing.size; },
    } as unknown as Storage;

    const storage = createSafeStorage(() => native);
    storage.setItem('welcome', '1');
    expect(storage.getItem('welcome')).toBe('1');
    storage.removeItem('welcome');
    expect(storage.getItem('welcome')).toBeNull();
  });

  it('allows appearanceStore updates and Android reminder reconciliation when localStorage throws SecurityError', async () => {
    const securityError = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
    vi.spyOn(globalThis, 'localStorage', 'get').mockImplementation(securityError);
    vi.spyOn(globalThis, 'sessionStorage', 'get').mockImplementation(securityError);

    expect(() => {
      useAppearanceStore.getState().applyAppearancePreferences({ theme: 'dark', sleepModeEnabled: true });
    }).not.toThrow();
    expect(useAppearanceStore.getState().theme).toBe('dark');
    expect(useAppearanceStore.getState().sleepModeEnabled).toBe(true);

    // Reset back to defaults
    useAppearanceStore.getState().applyAppearancePreferences({ theme: 'system', sleepModeEnabled: false });

    const schedule = vi.fn().mockResolvedValue(undefined);
    const cancel = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('Capacitor', {
      getPlatform: () => 'android',
      Plugins: { DailyNotification: { scheduleTaskNotification: schedule, cancelTaskNotification: cancel } },
    });

    const future = Date.now() + 60_000;
    await expect(reconcileAndroidReminders([{
      id: 't1:0',
      taskId: 't1',
      title: 'Reminder',
      body: '',
      at: future,
      version: 1,
      persistent: false,
      timing: { startAt: new Date(future).toISOString(), endAt: null, isAllDay: false, timezone: null },
    }])).resolves.toBeUndefined();
    expect(schedule).toHaveBeenCalledTimes(1);
  });
});
