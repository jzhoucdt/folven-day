// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { useI18nStore } from './i18n';
import { clearDatabaseNotice, publishDatabaseNotice } from './storage/db';

vi.mock('./runtime', () => ({
  apiClient: {
    getSessionId: () => undefined,
    getSyncMode: () => 'local',
    getUserId: () => 'test-user',
    getWorkspaceKey: () => '',
    request: async () => [],
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
    subscribeSession: () => () => undefined,
  },
  getDb: () => ({
    outbox: { toArray: async () => [] },
    taskAttachmentUploads: { where: () => ({ equals: () => ({ sortBy: async () => [] }) }) },
  }),
  deleteEntity: async () => undefined,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  refreshPreferences: async () => undefined,
  refreshProfile: async () => undefined,
  saveProfile: async () => undefined,
  startNativeWorkspace: () => () => undefined,
  getSyncEngine: () => ({
    enqueueMutation: async () => undefined,
    subscribeEvents: () => () => undefined,
  }),
  syncPendingPreferences: async () => undefined,
  updatePreferences: async () => undefined,
  useEntities: () => [],
  usePreferences: () => ({}),
  useTaskEntities: () => ({ entities: [], ready: true }),
  useUserId: () => 'test-user',
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

function stubDesktopViewport(): void {
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: media === '(min-width: 768px)' || media === '(width >= 1280px)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
}

afterEach(() => {
  cleanup();
  clearDatabaseNotice();
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', window.location.pathname);
});

describe('App storage and database recovery', () => {
  it('mounts with welcome visible when localStorage.getItem throws and dismisses in memory when setItem throws', () => {
    useI18nStore.getState().setLanguage('en-US');
    stubDesktopViewport();
    const securityError = new DOMException('Storage disabled', 'SecurityError');
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw securityError; });
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw securityError; });

    window.history.replaceState(null, '', '#/tasks');
    render(<App />);

    const dismissButton = document.querySelector<HTMLButtonElement>('.task-welcome-dismiss');
    expect(dismissButton).toBeTruthy();
    if (!dismissButton) throw new Error('Expected welcome dismiss button');

    fireEvent.click(dismissButton);
    expect(setItemSpy).toHaveBeenCalledWith('dailyos-welcome-dismissed', '1');
    expect(document.querySelector('.task-welcome-dismiss')).toBeNull();
  });

  it('displays an actionable alert when a database upgrade is blocked or storage quota is exceeded', () => {
    useI18nStore.getState().setLanguage('en-US');
    stubDesktopViewport();

    window.history.replaceState(null, '', '#/tasks');
    render(<App />);

    act(() => {
      publishDatabaseNotice({ kind: 'blocked', databaseName: 'DailyOSDB:signed-out' });
    });
    const blockedText = screen.getByText(/Close other Folven Day tabs and reload/);
    const blockedAlert = blockedText.closest('[role="alert"]') as HTMLElement | null;
    expect(blockedAlert).toBeTruthy();
    if (!blockedAlert) throw new Error('Expected blocked alert container');
    expect(within(blockedAlert).getByRole('button', { name: 'Reload' })).toBeTruthy();

    fireEvent.click(within(blockedAlert).getByRole('button', { name: /dismiss/i }));
    expect(screen.queryByRole('button', { name: 'Reload' })).toBeNull();

    act(() => {
      publishDatabaseNotice({ kind: 'quota', databaseName: 'DailyOSDB:signed-out' });
    });
    const quotaText = screen.getByText(/Local storage is full/);
    expect(quotaText.closest('[role="alert"]')).toBeTruthy();
  });
});
