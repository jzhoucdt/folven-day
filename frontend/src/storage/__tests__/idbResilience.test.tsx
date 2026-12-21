import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StorageRecoveryScreen } from '../../components/StorageRecoveryScreen';
import { db, usePreferences } from '../../runtime';
import {
  classifyIndexedDbError,
  continueInEphemeralMode,
  ensureDatabaseReady,
  getStorageHealth,
  resetLocalDatabaseAfterConfirmation,
  resetStorageHealthForTests,
  retryDatabaseOpen,
  type IndexedDbDatabaseLike,
} from '../idbResilience';

function makeDomError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

describe('IndexedDB error classification and resilience', () => {
  beforeEach(() => {
    resetStorageHealthForTests();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetStorageHealthForTests();
  });

  it('classifies VersionError, QuotaExceededError, InvalidStateError, SecurityError, and blocked errors (including Dexie inner errors)', () => {
    expect(classifyIndexedDbError(makeDomError('VersionError', 'The requested version (2) is less than the existing version (3).')).kind)
      .toBe('version');

    const dexieWrappedVersion = Object.assign(makeDomError('OpenFailedError', 'Open failed'), {
      inner: makeDomError('VersionError', 'Version downgrade'),
    });
    expect(classifyIndexedDbError(dexieWrappedVersion)).toMatchObject({ kind: 'version', name: 'VersionError' });

    expect(classifyIndexedDbError(makeDomError('QuotaExceededError', 'Disk quota exceeded')).kind).toBe('quota');
    expect(classifyIndexedDbError(makeDomError('InvalidStateError', 'Database connection is closing')).kind).toBe('invalid-state');
    expect(classifyIndexedDbError(makeDomError('SecurityError', 'Access to IndexedDB is denied')).kind).toBe('security');
    expect(classifyIndexedDbError(makeDomError('BlockedError', 'Database upgrade blocked by another tab')).kind).toBe('blocked');
  });

  it('catches open failures without unhandled rejection and never auto-deletes the database', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mockDb: IndexedDbDatabaseLike = {
      name: 'DailyOSDB:test',
      open: vi.fn().mockRejectedValue(makeDomError('VersionError', 'Downgrade detected')),
      close: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    };

    const ready = await ensureDatabaseReady(mockDb);
    expect(ready).toBe(false);
    expect(mockDb.delete).not.toHaveBeenCalled();
    expect(getStorageHealth()).toMatchObject({
      status: 'error',
      databaseName: 'DailyOSDB:test',
      error: expect.objectContaining({ kind: 'version', name: 'VersionError' }),
    });

    // User can continue in temporary/ephemeral mode without deleting data
    continueInEphemeralMode();
    expect(getStorageHealth().status).toBe('ephemeral');
    expect(mockDb.delete).not.toHaveBeenCalled();

    // Explicit reset after confirmation deletes and reopens
    (mockDb.open as ReturnType<typeof vi.fn>).mockResolvedValueOnce(undefined);
    const resetOk = await resetLocalDatabaseAfterConfirmation(mockDb);
    expect(resetOk).toBe(true);
    expect(mockDb.close).toHaveBeenCalledTimes(1);
    expect(mockDb.delete).toHaveBeenCalledTimes(1);
    expect(getStorageHealth().status).toBe('ok');
  });

  it('allows retrying database open and clears error state on success', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const mockDb: IndexedDbDatabaseLike = {
      name: 'DailyOSDB:retry',
      open: vi.fn()
        .mockRejectedValueOnce(makeDomError('SecurityError', 'Blocked temporarily'))
        .mockResolvedValueOnce(undefined),
      close: vi.fn(),
      delete: vi.fn().mockResolvedValue(undefined),
    };

    expect(await ensureDatabaseReady(mockDb)).toBe(false);
    expect(getStorageHealth().status).toBe('error');

    expect(await retryDatabaseOpen(mockDb)).toBe(true);
    expect(getStorageHealth().status).toBe('ok');
  });

  it('prevents unhandled promise rejections in usePreferences when userPreferences.get rejects with VersionError', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(db.userPreferences, 'get').mockRejectedValue(makeDomError('VersionError', 'Schema downgrade'));

    function PrefsProbe() {
      const prefs = usePreferences();
      return <div data-testid="prefs-theme">{prefs.theme}</div>;
    }

    render(<PrefsProbe />);

    await waitFor(() => {
      expect(getStorageHealth().status).toBe('error');
    });
    expect(getStorageHealth().error?.kind).toBe('version');
    expect(screen.getByTestId('prefs-theme').textContent).toBe('system');
  });

  it('requires explicit confirmation before resetting local cache in StorageRecoveryScreen', async () => {
    const onRetry = vi.fn().mockResolvedValue(false);
    const onContinueEphemeral = vi.fn();
    const onResetConfirmed = vi.fn().mockResolvedValue(true);

    render(
      <StorageRecoveryScreen
        error={{
          kind: 'version',
          name: 'VersionError',
          message: 'Schema downgrade',
          databaseName: 'DailyOSDB:signed-out',
          occurredAt: new Date().toISOString(),
        }}
        onRetry={onRetry}
        onContinueEphemeral={onContinueEphemeral}
        onResetConfirmed={onResetConfirmed}
      />,
    );

    expect(screen.getByTestId('dailyos-storage-recovery').textContent).toContain('本地数据库版本不兼容');
    expect(screen.getByTestId('dailyos-storage-recovery').textContent).toContain('Local database version mismatch');

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));

    fireEvent.click(screen.getByRole('button', { name: /Continue in temporary mode/i }));
    expect(onContinueEphemeral).toHaveBeenCalledTimes(1);

    // Clicking "Reset local cache" only opens the confirmation step and does NOT reset immediately
    fireEvent.click(screen.getByRole('button', { name: /Reset local cache/i }));
    expect(onResetConfirmed).not.toHaveBeenCalled();
    expect(screen.getByTestId('dailyos-storage-reset-confirm')).toBeDefined();

    // Confirming triggers the reset callback
    fireEvent.click(screen.getByRole('button', { name: /Confirm reset/i }));
    await waitFor(() => expect(onResetConfirmed).toHaveBeenCalledTimes(1));
  });
});
