// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from './i18n';
import { describeError, getDb, usePreferences } from './runtime';
import { clearDatabaseNotice, getDatabaseNotice } from './storage/db';

afterEach(() => {
  cleanup();
  clearDatabaseNotice();
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
});

describe('runtime preference and storage error recovery', () => {
  it('preserves default preferences without unhandled rejections when userPreferences.get rejects', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => { unhandled.push(reason); };
    process.on('unhandledRejection', onUnhandled);

    const database = getDb();
    const getSpy = vi.spyOn(database.userPreferences, 'get').mockRejectedValue(
      new DOMException('IndexedDB blocked', 'SecurityError'),
    );

    try {
      const { result } = renderHook(() => usePreferences());

      await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(getSpy).toHaveBeenCalled();
      expect(result.current).toMatchObject({
        theme: 'system',
        sleepModeEnabled: false,
        defaultPomodoroMin: 25,
        reminderStyle: 'card',
      });

      await act(async () => {
        globalThis.dispatchEvent(new Event('dailyos:preferences-updated'));
        await Promise.resolve();
        await Promise.resolve();
      });

      expect(getSpy.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(unhandled).toEqual([]);
      expect(result.current.defaultPomodoroMin).toBe(25);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });

  it('formats QuotaExceededError into a localized message and publishes a quota notice', () => {
    useI18nStore.getState().setLanguage('en-US');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    const message = describeError(new DOMException('Quota exceeded', 'QuotaExceededError'));
    expect(message).toContain('Local storage is full');
    expect(getDatabaseNotice()).toEqual({ kind: 'quota', databaseName: getDb().name });
  });
});
