import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPAT_DIALOG_FALLBACK_CLASS } from '../../../lib/domCompat';

const mocks = vi.hoisted(() => ({
  mode: 'cloud' as 'cloud' | 'self-hosted' | 'local',
  configured: 'https://cloud.example.test',
  setBaseUrl: vi.fn((value: string) => { mocks.configured = value || 'https://cloud.example.test'; }),
  onSignIn: vi.fn(),
  notify: vi.fn(),
  counts: { outboxCount: 2, attachmentUploadCount: 1 },
  disconnect: vi.fn((value: string) => { mocks.configured = value || 'https://cloud.example.test'; mocks.mode = 'local'; }),
  stop: vi.fn(),
  syncNow: vi.fn(),
  pushOutbox: vi.fn(async () => undefined),
}));

vi.mock('../../../runtime', () => ({
  apiClient: {
    getSyncMode: () => mocks.mode,
    isNative: () => true,
    getConfiguredBaseUrl: () => mocks.configured,
    getOfficialBaseUrl: () => 'https://cloud.example.test',
    setBaseUrl: mocks.setBaseUrl,
    resolveUrl: (path: string) => new URL(path, mocks.configured),
    getUserId: () => 'account-a',
  },
  getSyncEngine: () => ({ stop: mocks.stop, syncNow: mocks.syncNow, pushOutbox: mocks.pushOutbox, pullDelta: vi.fn() }),
}));
vi.mock('../../../i18n', () => ({ useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key }) }));
vi.mock('../../../sessionLifecycle', () => ({
  disconnectForServerSwitch: mocks.disconnect,
  getPendingSyncCounts: vi.fn(async () => mocks.counts),
}));
vi.mock('../../../storage/workspaceBackup', () => ({
  exportWorkspaceBackup: vi.fn(async () => '{}'),
  importLocalWorkspaceBackup: vi.fn(async () => 1),
  importWorkspaceBackupForAccount: vi.fn(async () => 1),
}));
vi.mock('../components/SafeOfflineModal', () => ({ SafeOfflineModal: () => null }));

import { SyncServerSection } from './SyncServerSection';

const user = { id: 'account-a', email: 'a@example.test', username: null, nickname: null, phone: null, is_admin: false, is_active: true };
function renderSection() {
  return render(<SyncServerSection notify={mocks.notify} user={user} onSignIn={mocks.onSignIn} />);
}

describe('SyncServerSection cross-server switch', () => {
  afterEach(cleanup);
  beforeEach(() => {
    mocks.mode = 'cloud';
    mocks.configured = 'https://cloud.example.test';
    mocks.setBaseUrl.mockClear();
    mocks.disconnect.mockClear();
    mocks.onSignIn.mockClear();
    mocks.notify.mockClear();
    mocks.pushOutbox.mockReset().mockResolvedValue(undefined);
    mocks.counts = { outboxCount: 2, attachmentUploadCount: 1 };
  });

  it('opens the centered confirmation with pending counts and continues to self-hosted sign-in', async () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /^settings\.sync\.useMode/ }));
    fireEvent.change(screen.getByPlaceholderText('https://day.example.com'), { target: { value: 'https://server-b.example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.saveAndSignIn' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.classList.contains('cross-server-dialog')).toBe(true);
    expect(screen.getByRole('status').textContent).toContain('"outboxCount":2');
    expect(screen.getByRole('status').textContent).toContain('"attachmentUploadCount":1');
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.switchContinue' }));
    expect(mocks.disconnect).toHaveBeenCalledWith('https://server-b.example.test');
    expect(mocks.onSignIn).toHaveBeenCalledWith('https://server-b.example.test');
  });

  it('can cancel without disconnecting', async () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /^settings\.sync\.useMode/ }));
    fireEvent.change(screen.getByPlaceholderText('https://day.example.com'), { target: { value: 'https://server-b.example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.saveAndSignIn' }));
    await screen.findByRole('dialog');
    fireEvent.click(screen.getByRole('button', { name: 'app.cancel' }));
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('can navigate from the switch dialog to the backup section', async () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /^settings\.sync\.useMode/ }));
    fireEvent.change(screen.getByPlaceholderText('https://day.example.com'), { target: { value: 'https://server-b.example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.saveAndSignIn' }));
    await screen.findByRole('dialog');
    const target = document.getElementById('sync-server-backups')!;
    target.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.switchBackup' }));
    await waitFor(() => expect(target.scrollIntoView).toHaveBeenCalled());
  });

  it('opens the switch modal when changing from self-hosted server A to server B', async () => {
    mocks.mode = 'self-hosted';
    mocks.configured = 'https://server-a.example.test';
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.changeServer' }));
    fireEvent.change(screen.getByPlaceholderText('https://day.example.com'), { target: { value: 'https://server-b.example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.saveAndSignIn' }));

    const dialog = await screen.findByRole('dialog');
    expect(dialog.hasAttribute('open')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.switchContinue' }));
    expect(mocks.disconnect).toHaveBeenCalledWith('https://server-b.example.test');
    expect(mocks.onSignIn).toHaveBeenCalledWith('https://server-b.example.test');
  });

  it('shows import while signed in and reports a failed pre-export sync without blocking export', async () => {
    renderSection();
    expect(screen.getByRole('button', { name: 'settings.sync.import' })).toBeTruthy();
    mocks.pushOutbox.mockRejectedValueOnce(new Error('offline'));
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:backup');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.exportJson' }));
    await waitFor(() => expect(mocks.notify).toHaveBeenCalledWith('settings.sync.exportMayBeStale'));
    expect(URL.createObjectURL).toHaveBeenCalled();
  });

  it('applies compat-dialog-fallback styling, dismisses on Escape, and cleans up on unmount when showModal is unavailable', async () => {
    const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      value: undefined,
      configurable: true,
    });
    try {
      const { unmount } = renderSection();
      fireEvent.click(screen.getByRole('button', { name: /^settings\.sync\.useMode/ }));
      fireEvent.change(screen.getByPlaceholderText('https://day.example.com'), { target: { value: 'https://server-b.example.test' } });
      fireEvent.click(screen.getByRole('button', { name: 'settings.sync.saveAndSignIn' }));

      const dialog = await screen.findByRole('dialog');
      expect(dialog.hasAttribute('open')).toBe(true);
      expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(true);

      const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
      document.dispatchEvent(escapeEvent);
      expect(escapeEvent.defaultPrevented).toBe(true);
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(dialog.hasAttribute('open')).toBe(false);
      expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(false);
      expect(mocks.disconnect).not.toHaveBeenCalled();

      // Re-open and verify unmount cleanup removes fallback state and keydown listener.
      fireEvent.click(screen.getByRole('button', { name: 'settings.sync.saveAndSignIn' }));
      const reopened = await screen.findByRole('dialog');
      expect(reopened.hasAttribute('open')).toBe(true);
      expect(reopened.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(true);

      unmount();
      expect(reopened.hasAttribute('open')).toBe(false);
      expect(reopened.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(false);
    } finally {
      if (originalShowModal) {
        Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
      } else {
        delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal;
      }
    }
  });
});
