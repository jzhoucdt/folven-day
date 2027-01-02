import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { resetLiveAnnouncer } from './components/LiveAnnouncer';
import { useI18nStore } from './i18n';
import type { SyncMode } from './lib/apiClient';
import type { SyncHealth } from './runtime';

const state = vi.hoisted(() => {
  const listeners = new Set<() => void>();
  let health: SyncHealth = {
    socketConnected: true,
    socketState: 'connected',
    syncing: false,
    lastSyncedAt: '2026-12-28T07:00:00.000Z',
    retryAt: null,
    retryCount: 0,
    lastError: null,
    lastErrorAt: null,
  };
  return {
    syncMode: 'cloud' as SyncMode,
    outbox: [] as { status: 'pending' | 'conflict' | 'failed' }[],
    getHealth: () => health,
    setHealth: (patch: Partial<SyncHealth>) => {
      health = { ...health, ...patch };
      for (const listener of listeners) listener();
    },
    resetHealth: () => {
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
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
});

vi.mock('./runtime', () => ({
  apiClient: {
    getSessionId: () => undefined,
    getSyncMode: () => state.syncMode,
    getUserId: () => 'sync-ui-user',
    getWorkspaceKey: () => 'sync-ui-workspace',
    request: async () => [],
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
    subscribeSession: () => () => undefined,
  },
  getDb: () => ({
    outbox: { toArray: async () => state.outbox },
    taskAttachmentUploads: { where: () => ({ equals: () => ({ sortBy: async () => [] }) }) },
  }),
  refreshProfile: async () => undefined,
  startNativeWorkspace: () => () => undefined,
  getSyncEngine: () => ({
    subscribeEvents: () => () => undefined,
    getSyncHealth: state.getHealth,
    subscribeSyncHealth: state.subscribeSyncHealth,
  }),
  syncPendingPreferences: async () => undefined,
  useEntities: () => [],
  usePreferences: () => ({}),
  useTaskEntities: () => ({ entities: [], ready: true }),
  useUserId: () => 'sync-ui-user',
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

function stubViewport(width: number) {
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: (media === '(width < 768px)' && width < 768)
      || (media === '(min-width: 768px)' && width >= 768)
      || (media === '(width >= 1280px)' && width >= 1280),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

describe('App sync health indicators', () => {
  beforeEach(() => {
    state.syncMode = 'cloud';
    state.outbox = [];
    state.resetHealth();
    useI18nStore.getState().setLanguage('en-US');
    window.history.replaceState(null, '', '#/tasks');
    stubViewport(1280);
  });

  afterEach(() => {
    cleanup();
    resetLiveAnnouncer();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    useI18nStore.getState().setLanguage('system');
    window.history.replaceState(null, '', window.location.pathname);
  });

  it('does not show synced status while socket is reconnecting or HTTP push is failing in backoff', async () => {
    render(<App />);
    await waitFor(() => expect(screen.getByText('Folven Cloud synced · MCP ready')).toBeTruthy());

    // Socket drops into reconnecting state
    act(() => state.setHealth({ socketConnected: false, socketState: 'reconnecting' }));
    expect(screen.queryByText('Folven Cloud synced · MCP ready')).toBeNull();
    expect(screen.getByText('Reconnecting…')).toBeTruthy();

    // Collapse sidebar to verify rail button exposes degraded status
    fireEvent.click(screen.getByRole('button', { name: 'Collapse lists' }));
    expect(screen.getByRole('button', { name: 'Reconnecting…' })).toBeTruthy();

    // HTTP push fails in retry backoff
    act(() => state.setHealth({
      socketConnected: true,
      socketState: 'connected',
      lastError: 'Service unavailable',
      lastErrorAt: '2026-12-28T07:05:00.000Z',
      retryCount: 2,
      retryAt: Date.now() + 4000,
    }));
    expect(screen.queryByText('Folven Cloud synced · MCP ready')).toBeNull();
    expect(screen.getByRole('button', { name: 'Sync error' })).toBeTruthy();

    // Recovery returns to synced status
    act(() => state.setHealth({
      lastError: null,
      lastErrorAt: null,
      retryCount: 0,
      retryAt: null,
    }));
    expect(screen.getByRole('button', { name: 'Folven Cloud synced · MCP ready' })).toBeTruthy();
  });

  it('debounces brief reconnects in LiveAnnouncer and announces sustained disconnects', async () => {
    vi.useFakeTimers();
    render(<App />);
    await act(async () => { await Promise.resolve(); });
    const announcer = document.querySelector('[data-live-announcer] [role="status"]');
    expect(announcer?.textContent).toBe('');

    // Brief 500ms reconnect flicker does not announce
    act(() => state.setHealth({ socketConnected: false, socketState: 'reconnecting' }));
    act(() => { vi.advanceTimersByTime(500); });
    expect(announcer?.textContent).toBe('');
    act(() => state.setHealth({ socketConnected: true, socketState: 'connected' }));
    act(() => { vi.advanceTimersByTime(3000); });
    expect(announcer?.textContent).toBe('');

    // Sustained disconnect (>2000ms) announces Reconnecting…
    act(() => state.setHealth({ socketConnected: false, socketState: 'reconnecting' }));
    act(() => { vi.advanceTimersByTime(2000); });
    expect(announcer?.textContent).toBe('Reconnecting…');

    // Reconnection announces synced again
    act(() => state.setHealth({ socketConnected: true, socketState: 'connected' }));
    expect(announcer?.textContent).toBe('Folven Cloud synced · MCP ready');
  });
});
