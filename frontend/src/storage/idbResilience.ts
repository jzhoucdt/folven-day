import { useSyncExternalStore } from 'react';

export type IndexedDbErrorKind =
  | 'version'
  | 'quota'
  | 'invalid-state'
  | 'blocked'
  | 'security'
  | 'unknown';

export interface IndexedDbErrorInfo {
  kind: IndexedDbErrorKind;
  name: string;
  message: string;
  databaseName: string | null;
  occurredAt: string;
}

export interface StorageHealthState {
  status: 'ok' | 'error' | 'ephemeral';
  error: IndexedDbErrorInfo | null;
  databaseName: string | null;
}

export interface IndexedDbDatabaseLike {
  readonly name: string;
  open(): Promise<unknown>;
  close(): void;
  delete(): Promise<void>;
}

const initialState: StorageHealthState = {
  status: 'ok',
  error: null,
  databaseName: null,
};

let healthState: StorageHealthState = initialState;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function unwrapErrorChain(error: unknown): Array<{ name: string; message: string }> {
  const chain: Array<{ name: string; message: string }> = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const record = current as { name?: unknown; message?: unknown; inner?: unknown; cause?: unknown };
    chain.push({
      name: typeof record.name === 'string' ? record.name : '',
      message: typeof record.message === 'string' ? record.message : '',
    });
    current = record.inner ?? record.cause;
  }
  if (chain.length === 0) {
    chain.push({ name: 'Error', message: typeof error === 'string' ? error : String(error ?? 'Unknown storage error') });
  }
  return chain;
}

export function classifyIndexedDbError(error: unknown): { kind: IndexedDbErrorKind; name: string; message: string } {
  const chain = unwrapErrorChain(error);
  const names = chain.map((item) => item.name);
  const messages = chain.map((item) => item.message).filter(Boolean);
  const combinedText = `${names.join(' ')} ${messages.join(' ')}`.toLowerCase();
  const primary = chain.find((item) => item.name && !['OpenFailedError', 'DatabaseClosedError', 'DexieError'].includes(item.name)) ?? chain[0]!;
  const message = messages[0] || primary.name || 'IndexedDB operation failed';

  if (
    names.includes('VersionError') ||
    combinedText.includes('versionerror') ||
    combinedText.includes('requested version') && combinedText.includes('less than the existing version')
  ) {
    return { kind: 'version', name: primary.name || 'VersionError', message };
  }

  if (
    names.includes('QuotaExceededError') ||
    combinedText.includes('quotaexceeded') ||
    combinedText.includes('quota exceeded') ||
    combinedText.includes('storage quota')
  ) {
    return { kind: 'quota', name: primary.name || 'QuotaExceededError', message };
  }

  if (
    names.includes('BlockedError') ||
    combinedText.includes('blocked') && (combinedText.includes('database') || combinedText.includes('indexeddb') || combinedText.includes('upgrade'))
  ) {
    return { kind: 'blocked', name: primary.name || 'BlockedError', message };
  }

  if (
    names.includes('SecurityError') ||
    combinedText.includes('securityerror') ||
    combinedText.includes('access to indexeddb') ||
    combinedText.includes('storage is disabled')
  ) {
    return { kind: 'security', name: primary.name || 'SecurityError', message };
  }

  if (
    names.includes('InvalidStateError') ||
    names.includes('DatabaseClosedError') ||
    names.includes('MissingAPIError') ||
    combinedText.includes('invalidstateerror') ||
    combinedText.includes('database connection is closing') ||
    combinedText.includes('indexeddb api missing')
  ) {
    return { kind: 'invalid-state', name: primary.name || 'InvalidStateError', message };
  }

  return { kind: 'unknown', name: primary.name || 'Error', message };
}

export function isIndexedDbStorageError(error: unknown): boolean {
  const { kind, name } = classifyIndexedDbError(error);
  if (kind !== 'unknown') return true;
  return [
    'OpenFailedError',
    'DatabaseClosedError',
    'UnknownError',
    'AbortError',
    'DataError',
    'NotFoundError',
    'ReadOnlyError',
    'TransactionInactiveError',
  ].includes(name);
}

export function reportStorageError(error: unknown, databaseName?: string): IndexedDbErrorInfo {
  const classified = classifyIndexedDbError(error);
  const info: IndexedDbErrorInfo = {
    ...classified,
    databaseName: databaseName ?? healthState.databaseName,
    occurredAt: new Date().toISOString(),
  };

  // If the user explicitly chose ephemeral mode, keep them in ephemeral mode while recording the latest error.
  if (healthState.status === 'ephemeral') {
    healthState = {
      status: 'ephemeral',
      error: info,
      databaseName: info.databaseName,
    };
  } else {
    healthState = {
      status: 'error',
      error: info,
      databaseName: info.databaseName,
    };
  }
  emit();
  return info;
}

export function clearStorageError(): void {
  if (healthState.status === 'ok' && healthState.error === null) return;
  healthState = initialState;
  emit();
}

export function continueInEphemeralMode(): void {
  healthState = {
    status: 'ephemeral',
    error: healthState.error,
    databaseName: healthState.databaseName,
  };
  emit();
}

export function getStorageHealth(): StorageHealthState {
  return healthState;
}

export function subscribeStorageHealth(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useStorageHealth(): StorageHealthState {
  return useSyncExternalStore(subscribeStorageHealth, getStorageHealth, () => initialState);
}

/**
 * Safely attempts to open the IndexedDB database. Never throws unhandled rejections
 * and never auto-deletes local databases on VersionError or other failures.
 */
export async function ensureDatabaseReady(database: Partial<IndexedDbDatabaseLike> | undefined): Promise<boolean> {
  if (!database || typeof database.open !== 'function') return true;
  const dbName = database.name;
  try {
    await database.open();
    if (healthState.status === 'error' && (!healthState.databaseName || healthState.databaseName === dbName)) {
      clearStorageError();
    }
    return true;
  } catch (error) {
    console.error('DailyOS IndexedDB initialization failed:', error);
    reportStorageError(error, dbName);
    return false;
  }
}

export async function retryDatabaseOpen(database: IndexedDbDatabaseLike): Promise<boolean> {
  healthState = {
    status: 'ok',
    error: null,
    databaseName: database.name,
  };
  emit();
  return ensureDatabaseReady(database);
}

/**
 * Explicitly deletes and recreates the local IndexedDB database.
 * MUST ONLY be called after explicit user confirmation in the recovery UI.
 */
export async function resetLocalDatabaseAfterConfirmation(database: IndexedDbDatabaseLike): Promise<boolean> {
  try {
    database.close();
    await database.delete();
    await database.open();
    clearStorageError();
    return true;
  } catch (error) {
    console.error('DailyOS local database reset failed:', error);
    reportStorageError(error, database.name);
    return false;
  }
}

export function resetStorageHealthForTests(): void {
  healthState = initialState;
  emit();
}
