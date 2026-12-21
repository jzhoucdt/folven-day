import type { StateStorage } from 'zustand/middleware';
import { demoLocalKey } from '../demo/demoMode';

export interface StorageKeyPair {
  readonly current: string;
  readonly legacy: string;
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function storageKeyPair(
  current: string,
  legacy: string,
  options?: { demoScoped?: boolean },
): StorageKeyPair {
  if (options?.demoScoped) {
    return {
      current: demoLocalKey(current),
      legacy: demoLocalKey(legacy),
    };
  }
  return { current, legacy };
}

function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/**
 * Expand-Migrate dual-read: prefers the new `folven-day-*` key and falls back to the legacy `dailyos-*` key.
 * Returns `null` when both keys are absent or storage is unavailable.
 */
export function readStorageItem(
  pair: StorageKeyPair,
  storage: StorageLike | null = defaultStorage(),
): string | null {
  if (!storage) return null;
  try {
    const currentValue = storage.getItem(pair.current);
    if (currentValue !== null) return currentValue;
    return storage.getItem(pair.legacy);
  } catch {
    return null;
  }
}

/**
 * Migrate-on-write: writes to the new `folven-day-*` key and removes any legacy `dailyos-*` key
 * so future reads stay authoritative and later removals cannot resurrect stale legacy values.
 */
export function writeStorageItem(
  pair: StorageKeyPair,
  value: string,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.setItem(pair.current, value);
    if (pair.legacy !== pair.current) storage.removeItem(pair.legacy);
  } catch {
    /* Storage may be unavailable or full. */
  }
}

/** Removes both the new `folven-day-*` key and the legacy `dailyos-*` key. */
export function removeStorageItem(
  pair: StorageKeyPair,
  storage: StorageLike | null = defaultStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(pair.current);
    if (pair.legacy !== pair.current) storage.removeItem(pair.legacy);
  } catch {
    /* Storage may be unavailable. */
  }
}

/** Checks whether a StorageEvent key matches either the new or legacy key in a pair. */
export function matchesStorageKeyPair(eventKey: string | null, pair: StorageKeyPair): boolean {
  return eventKey === pair.current || eventKey === pair.legacy;
}

/**
 * Creates a Zustand `StateStorage` adapter that reads `name` (current key) first,
 * falls back to `legacyKey`, writes to `name` while clearing `legacyKey`, and removes both.
 */
export function createDualKeyStateStorage(
  legacyKey: string,
  getStorage: () => StorageLike | null = defaultStorage,
): StateStorage {
  return {
    getItem: (name) => readStorageItem({ current: name, legacy: legacyKey }, getStorage()),
    setItem: (name, value) => writeStorageItem({ current: name, legacy: legacyKey }, value, getStorage()),
    removeItem: (name) => removeStorageItem({ current: name, legacy: legacyKey }, getStorage()),
  };
}
