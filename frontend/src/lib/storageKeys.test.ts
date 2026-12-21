import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDualKeyStateStorage,
  matchesStorageKeyPair,
  readStorageItem,
  removeStorageItem,
  storageKeyPair,
  writeStorageItem,
} from './storageKeys';

describe('storageKeys dual-read and migrate-on-write helper', () => {
  const pair = storageKeyPair('folven-day-sample', 'dailyos-sample');

  beforeEach(() => {
    localStorage.clear();
  });

  it('returns null when neither current nor legacy key exists', () => {
    expect(readStorageItem(pair)).toBeNull();
  });

  it('falls back to the legacy dailyos-* key when the new folven-day-* key is absent', () => {
    localStorage.setItem(pair.legacy, 'legacy-value');
    expect(readStorageItem(pair)).toBe('legacy-value');
  });

  it('prefers the new folven-day-* key when both keys are present', () => {
    localStorage.setItem(pair.legacy, 'legacy-value');
    localStorage.setItem(pair.current, 'new-value');
    expect(readStorageItem(pair)).toBe('new-value');
  });

  it('preserves empty string values on the new key instead of falling back to legacy', () => {
    localStorage.setItem(pair.legacy, 'legacy-value');
    localStorage.setItem(pair.current, '');
    expect(readStorageItem(pair)).toBe('');
  });

  it('migrates on write by writing to the new key and removing the legacy key', () => {
    localStorage.setItem(pair.legacy, 'legacy-value');
    writeStorageItem(pair, 'migrated-value');

    expect(localStorage.getItem(pair.current)).toBe('migrated-value');
    expect(localStorage.getItem(pair.legacy)).toBeNull();
    expect(readStorageItem(pair)).toBe('migrated-value');
  });

  it('removes both current and legacy keys so legacy data cannot resurrect', () => {
    localStorage.setItem(pair.legacy, 'legacy-value');
    localStorage.setItem(pair.current, 'new-value');
    removeStorageItem(pair);

    expect(localStorage.getItem(pair.current)).toBeNull();
    expect(localStorage.getItem(pair.legacy)).toBeNull();
    expect(readStorageItem(pair)).toBeNull();
  });

  it('handles unavailable or throwing storage safely without crashing', () => {
    const brokenStorage = {
      getItem: vi.fn(() => { throw new Error('SecurityError'); }),
      setItem: vi.fn(() => { throw new Error('QuotaExceededError'); }),
      removeItem: vi.fn(() => { throw new Error('SecurityError'); }),
    };

    expect(readStorageItem(pair, brokenStorage)).toBeNull();
    expect(() => writeStorageItem(pair, 'x', brokenStorage)).not.toThrow();
    expect(() => removeStorageItem(pair, brokenStorage)).not.toThrow();
    expect(readStorageItem(pair, null)).toBeNull();
  });

  it('matches both current and legacy keys in StorageEvent helpers', () => {
    expect(matchesStorageKeyPair('folven-day-sample', pair)).toBe(true);
    expect(matchesStorageKeyPair('dailyos-sample', pair)).toBe(true);
    expect(matchesStorageKeyPair('other-key', pair)).toBe(false);
    expect(matchesStorageKeyPair(null, pair)).toBe(false);
  });

  it('supports Zustand StateStorage dual-read and migrate-on-write', () => {
    const adapter = createDualKeyStateStorage(pair.legacy);
    localStorage.setItem(pair.legacy, JSON.stringify({ state: { theme: 'dark' } }));

    expect(adapter.getItem(pair.current)).toBe(JSON.stringify({ state: { theme: 'dark' } }));

    adapter.setItem(pair.current, JSON.stringify({ state: { theme: 'light' } }));
    expect(localStorage.getItem(pair.current)).toBe(JSON.stringify({ state: { theme: 'light' } }));
    expect(localStorage.getItem(pair.legacy)).toBeNull();

    adapter.removeItem(pair.current);
    expect(localStorage.getItem(pair.current)).toBeNull();
  });
});
