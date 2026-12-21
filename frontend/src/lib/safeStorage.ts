/**
 * Safe web storage wrapper with an in-memory Map fallback for private browsing,
 * restricted WebViews, and quota-exhausted environments where accessing
 * `localStorage` or `sessionStorage` throws `SecurityError` or `QuotaExceededError`.
 */

export interface SafeStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  clear(): void;
  key(index: number): string | null;
  readonly length: number;
}

export function createSafeStorage(getNative: () => Storage | undefined): SafeStorage {
  const memory = new Map<string, string>();

  function resolveNative(): Storage | null {
    try {
      const storage = getNative();
      return storage ?? null;
    } catch {
      return null;
    }
  }

  return {
    getItem(key: string): string | null {
      const native = resolveNative();
      if (native) {
        try {
          const value = native.getItem(key);
          if (value !== null) return value;
          // If native returned null, check memory in case a prior setItem fell back (e.g. QuotaExceededError).
          return memory.has(key) ? (memory.get(key) ?? null) : null;
        } catch {
          // Fall through to in-memory Map.
        }
      }
      return memory.get(key) ?? null;
    },

    setItem(key: string, value: string): void {
      const serialized = String(value);
      const native = resolveNative();
      if (native) {
        try {
          native.setItem(key, serialized);
          memory.delete(key);
          return;
        } catch {
          // Fall back to in-memory Map.
        }
      }
      memory.set(key, serialized);
    },

    removeItem(key: string): void {
      memory.delete(key);
      const native = resolveNative();
      if (native) {
        try {
          native.removeItem(key);
        } catch {
          // In-memory entry was already removed.
        }
      }
    },

    clear(): void {
      memory.clear();
      const native = resolveNative();
      if (native) {
        try {
          native.clear();
        } catch {
          // In-memory entries were already cleared.
        }
      }
    },

    key(index: number): string | null {
      const native = resolveNative();
      if (native) {
        try {
          return native.key(index);
        } catch {
          // Fall back to in-memory Map keys.
        }
      }
      if (index < 0 || index >= memory.size) return null;
      return Array.from(memory.keys())[index] ?? null;
    },

    get length(): number {
      const native = resolveNative();
      if (native) {
        try {
          return native.length;
        } catch {
          // Fall back to in-memory Map size.
        }
      }
      return memory.size;
    },
  };
}

export const safeLocalStorage: SafeStorage = createSafeStorage(() => globalThis.localStorage);
export const safeSessionStorage: SafeStorage = createSafeStorage(() => globalThis.sessionStorage);
