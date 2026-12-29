import 'fake-indexeddb/auto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearDatabaseNotice,
  DailyOSDB,
  getDatabaseNotice,
  isQuotaExceededError,
  subscribeDatabaseNotice,
} from '../db';

const createdDbs: DailyOSDB[] = [];

function createTestDb(suffix: string): DailyOSDB {
  const db = new DailyOSDB(`DailyOSDB:recovery-test:${suffix}:${Date.now()}`);
  createdDbs.push(db);
  return db;
}

afterEach(async () => {
  clearDatabaseNotice();
  vi.restoreAllMocks();
  while (createdDbs.length > 0) {
    const db = createdDbs.pop();
    if (!db) continue;
    db.close();
    await db.delete();
  }
});

describe('DailyOSDB recovery handlers', () => {
  it('preserves schema version 3 without altering existing migrations', async () => {
    const db = createTestDb('schema');
    await db.open();
    expect(db.verno).toBe(3);
    expect(db.tables.map((table) => table.name)).toEqual(expect.arrayContaining([
      'userProfiles',
      'userPreferences',
      'tasks',
      'taskAttachmentUploads',
      'focusSessions',
      'outbox',
      'syncMeta',
    ]));
  });

  it('publishes an actionable notice when a blocked event fires on DailyOSDB', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const db = createTestDb('blocked');
    const listener = vi.fn();
    const unsubscribe = subscribeDatabaseNotice(listener);

    try {
      db.on.blocked.fire({} as Event);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(getDatabaseNotice()).toEqual({ kind: 'blocked', databaseName: db.name });
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('upgrade blocked'));
    } finally {
      unsubscribe();
    }
  });

  it('recognizes direct, numeric-code, Firefox, and Dexie-wrapped QuotaExceededError values', () => {
    expect(isQuotaExceededError(new DOMException('Quota exceeded', 'QuotaExceededError'))).toBe(true);
    expect(isQuotaExceededError({ name: 'NS_ERROR_DOM_QUOTA_REACHED' })).toBe(true);
    expect(isQuotaExceededError({ code: 22 })).toBe(true);
    expect(isQuotaExceededError({ code: 1014 })).toBe(true);
    expect(isQuotaExceededError({
      name: 'DatabaseClosedError',
      inner: new DOMException('Quota exceeded', 'QuotaExceededError'),
    })).toBe(true);
    expect(isQuotaExceededError(new Error('Network offline'))).toBe(false);
    expect(isQuotaExceededError(null)).toBe(false);
  });

  it('reports QuotaExceededError from reportStorageError and failed dbcore mutations', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const db = createTestDb('quota');

    expect(db.reportStorageError(new Error('Other error'))).toBe(false);
    expect(getDatabaseNotice()).toBeNull();

    expect(db.reportStorageError(new DOMException('Disk full', 'QuotaExceededError'))).toBe(true);
    expect(getDatabaseNotice()).toEqual({ kind: 'quota', databaseName: db.name });

    clearDatabaseNotice();
    const quotaError = new DOMException('Disk full', 'QuotaExceededError');
    db.use({
      stack: 'dbcore',
      name: 'TestQuotaFailure',
      level: 0,
      create: (downlevelDatabase) => ({
        ...downlevelDatabase,
        table: (tableName) => {
          const table = downlevelDatabase.table(tableName);
          return {
            ...table,
            mutate: () => Promise.reject(quotaError),
          };
        },
      }),
    });
    await db.open();

    await expect(db.syncMeta.put({ id: 'sync', lastSeq: 1 })).rejects.toThrow('Disk full');
    expect(getDatabaseNotice()).toEqual({ kind: 'quota', databaseName: db.name });
  });
});
