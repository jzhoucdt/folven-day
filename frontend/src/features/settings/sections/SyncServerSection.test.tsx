import 'fake-indexeddb/auto';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
  const healthListeners = new Set<() => void>();
  let health = {
    socketConnected: true,
    socketState: 'connected' as 'disconnected' | 'connecting' | 'connected' | 'reconnecting',
    syncing: false,
    lastSyncedAt: '2026-12-28T07:00:00.000Z' as string | null,
    retryAt: null as number | null,
    retryCount: 0,
    lastError: null as string | null,
    lastErrorAt: null as string | null,
  };
  return {
    mode: 'cloud' as 'cloud' | 'self-hosted' | 'local',
    native: true,
    userId: 'account-a' as string | undefined,
    configured: 'https://cloud.example.test',
    setBaseUrl: vi.fn((value: string) => { mocks.configured = value || 'https://cloud.example.test'; }),
    onSignIn: vi.fn(),
    notify: vi.fn(),
    counts: { outboxCount: 2, attachmentUploadCount: 1 },
    outboxEntries: [] as { status: 'pending' | 'conflict' | 'failed' }[],
    disconnect: vi.fn((value: string) => { mocks.configured = value || 'https://cloud.example.test'; mocks.mode = 'local'; }),
    stop: vi.fn(),
    syncNow: vi.fn(),
    pushOutbox: vi.fn(async () => undefined),
    getSyncHealth: () => health,
    setSyncHealth: (patch: Partial<typeof health>) => {
      health = { ...health, ...patch };
      for (const listener of healthListeners) listener();
    },
    resetSyncHealth: () => {
      health = {
        socketConnected: true,
        socketState: 'connected',
        syncing: false,
        lastSyncedAt: '2026-12-28T07:00:00.000Z',
        retryAt: null,
        retryCount: 0,
        lastError: null,
        lastErrorAt: null,
      };
    },
    subscribeSyncHealth: (listener: () => void) => {
      healthListeners.add(listener);
      return () => { healthListeners.delete(listener); };
    },
  };
});

vi.mock('../../../runtime', () => ({
  apiClient: {
    getSyncMode: () => mocks.mode,
    isNative: () => mocks.native,
    getConfiguredBaseUrl: () => mocks.configured,
    getOfficialBaseUrl: () => 'https://cloud.example.test',
    setBaseUrl: mocks.setBaseUrl,
    resolveUrl: (path: string) => new URL(path, mocks.configured),
    getUserId: () => mocks.userId,
  },
  getDb: () => ({
    outbox: { toArray: async () => mocks.outboxEntries },
  }),
  getSyncEngine: () => ({
    stop: mocks.stop,
    syncNow: mocks.syncNow,
    pushOutbox: mocks.pushOutbox,
    pullDelta: vi.fn(),
    getSyncHealth: mocks.getSyncHealth,
    subscribeSyncHealth: mocks.subscribeSyncHealth,
  }),
}));
vi.mock('../../../i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key,
  formatDate: (date: Date) => date.toISOString(),
  useI18n: () => ({ t: (key: string, params?: Record<string, unknown>) => params ? `${key}:${JSON.stringify(params)}` : key }),
}));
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
    mocks.native = true;
    mocks.userId = 'account-a';
    mocks.configured = 'https://cloud.example.test';
    mocks.setBaseUrl.mockClear();
    mocks.disconnect.mockClear();
    mocks.onSignIn.mockClear();
    mocks.notify.mockClear();
    mocks.pushOutbox.mockReset().mockResolvedValue(undefined);
    mocks.counts = { outboxCount: 2, attachmentUploadCount: 1 };
    mocks.outboxEntries = [];
    mocks.resetSyncHealth();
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
    expect(document.getElementById('sync-server-mcp-preview')).toBeNull();
  });

  it('shows browser storage note, merge disclosure, and AI & MCP preview when signed out on web', () => {
    mocks.mode = 'local';
    mocks.native = false;
    mocks.userId = undefined;
    render(<SyncServerSection notify={mocks.notify} onSignIn={mocks.onSignIn} />);

    expect(screen.getByText('settings.sync.localWebStorageBullet')).toBeTruthy();
    expect(screen.queryByText('settings.sync.localNativeStorageBullet')).toBeNull();
    expect(screen.getByText('settings.sync.localMcpOffBullet')).toBeTruthy();
    expect(screen.getByText('settings.sync.cloudCapabilitiesBullet')).toBeTruthy();
    expect(screen.getByText('settings.sync.cloudMergeBullet')).toBeTruthy();
    expect(document.getElementById('sync-server-mcp-preview')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.mcpPreviewAction' }));
    expect(mocks.onSignIn).toHaveBeenCalledWith('');

    mocks.onSignIn.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.signInWithFolvenId' }));
    expect(mocks.onSignIn).toHaveBeenCalledWith('');
  });

  it('shows native storage note instead of web browser storage note when signed out on desktop/mobile', () => {
    mocks.mode = 'local';
    mocks.native = true;
    mocks.userId = undefined;
    render(<SyncServerSection notify={mocks.notify} onSignIn={mocks.onSignIn} />);

    expect(screen.getByText('settings.sync.localNativeStorageBullet')).toBeTruthy();
    expect(screen.queryByText('settings.sync.localWebStorageBullet')).toBeNull();
  });

  it('uses up-event backdrop dismissal with pointer cancellation on CrossServerSwitchDialog', async () => {
    renderSection();
    fireEvent.click(screen.getByRole('button', { name: /^settings\.sync\.useMode/ }));
    fireEvent.change(screen.getByPlaceholderText('https://day.example.com'), { target: { value: 'https://server-b.example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'settings.sync.saveAndSignIn' }));

    const dialog = await screen.findByRole('dialog');
    const panel = dialog.querySelector('.cross-server-modal') as HTMLElement;

    // Down-event only must not dismiss
    fireEvent.mouseDown(dialog);
    fireEvent.pointerDown(dialog);
    expect(screen.queryByRole('dialog')).toBeTruthy();

    // Pointer cancel aborts dismissal
    fireEvent.pointerCancel(dialog);
    fireEvent.click(dialog);
    expect(screen.queryByRole('dialog')).toBeTruthy();

    // Dragging from backdrop into dialog panel aborts dismissal
    fireEvent.pointerDown(dialog);
    fireEvent.click(panel);
    expect(screen.queryByRole('dialog')).toBeTruthy();

    // Full pointerDown + click on dialog backdrop dismisses without disconnecting
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(mocks.disconnect).not.toHaveBeenCalled();
  });

  it('displays live connection state, pending count, last sync time, and latest sync error for cloud and self-hosted modes', async () => {
    mocks.mode = 'self-hosted';
    mocks.configured = 'https://self.example.test';
    mocks.outboxEntries = [{ status: 'pending' }, { status: 'pending' }, { status: 'conflict' }];
    mocks.setSyncHealth({
      socketConnected: false,
      socketState: 'reconnecting',
      lastSyncedAt: '2026-12-28T07:00:00.000Z',
      lastError: 'Server returned 503',
      lastErrorAt: '2026-12-28T07:05:00.000Z',
    });

    renderSection();
    const card = document.getElementById('sync-server-connected')!;
    expect(card.textContent).toContain('settings.sync.connection');
    expect(card.textContent).toContain('settings.sync.connectionReconnecting');
    expect(card.textContent).toContain('settings.sync.lastSynced');
    expect(card.textContent).toContain('settings.sync.lastError');
    expect(screen.getByRole('alert').textContent).toBe('Server returned 503');
    await waitFor(() => {
      expect(card.textContent).toContain('settings.sync.pendingWithConflicts:{"pending":2,"conflicts":1}');
    });
  });
});
