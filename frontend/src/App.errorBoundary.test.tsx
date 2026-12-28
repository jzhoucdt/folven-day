// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { useI18nStore } from './i18n';

const tabCrashState = vi.hoisted(() => ({
  crashHabits: false,
}));

vi.mock('./components/HabitsView', () => ({
  HabitsView: () => {
    if (tabCrashState.crashHabits) {
      throw new Error('Simulated habits tab crash');
    }
    return <div>Habits View OK</div>;
  },
}));

vi.mock('./features/settings/SettingsView', () => ({
  SettingsView: () => <div>Settings View OK</div>,
}));

vi.mock('./lib/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('./lib/apiClient')>(),
  apiClient: {
    getAccessToken: () => undefined,
    getSessionId: () => undefined,
    getSyncMode: () => 'local',
    getUserId: () => 'test-user',
    getWorkspaceKey: () => '',
    request: async () => [],
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
    subscribeRevocation: () => () => undefined,
    subscribeSession: () => () => undefined,
  },
}));
vi.mock('./storage/db', () => ({
  getDb: () => ({
    outbox: { toArray: async () => [] },
    taskAttachmentUploads: { where: () => ({ equals: () => ({ sortBy: async () => [] }) }) },
  }),
}));
vi.mock('./lib/describeError', () => ({
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));
vi.mock('./storage/preferencesStore', () => ({
  refreshPreferences: async () => undefined,
  syncPendingPreferences: async () => undefined,
  updatePreferences: async () => undefined,
  usePreferences: () => ({}),
}));
vi.mock('./storage/profileStore', () => ({
  refreshProfile: async () => undefined,
  saveProfile: async () => undefined,
}));
vi.mock('./native/nativeWorkspace', () => ({
  startNativeWorkspace: () => () => undefined,
}));
vi.mock('./storage/syncEngine', () => ({
  getSyncEngine: () => ({
    enqueueMutation: async () => undefined,
    subscribeEvents: () => () => undefined,
  }),
  setSessionRevokedHandler: () => undefined,
}));
vi.mock('./storage/entityHooks', () => ({
  deleteEntity: async () => undefined,
  useEntities: () => [],
  useTaskEntities: () => ({ entities: [], ready: true }),
  useUserId: () => 'test-user',
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

afterEach(() => {
  cleanup();
  tabCrashState.crashHabits = false;
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', window.location.pathname);
});

describe('App per-tab error boundary', () => {
  it('contains a tab crash inside workspace main, keeps nav rail usable, and resets when switching to Settings', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useI18nStore.getState().setLanguage('en-US');
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: media === '(min-width: 768px)' || media === '(width >= 1280px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));

    tabCrashState.crashHabits = true;
    window.history.replaceState(null, '', '#/habits');

    render(<App />);

    await waitFor(() => expect(screen.getByText('Habits ran into a problem')).toBeTruthy());

    // Navigation rail remains mounted and interactive.
    const settingsButton = screen.getByRole('button', { name: 'Settings' });
    expect(settingsButton).toBeTruthy();

    // Switching to Settings updates activeTab and resets the keyed tab ErrorBoundary.
    fireEvent.click(settingsButton);
    window.dispatchEvent(new HashChangeEvent('hashchange'));

    await waitFor(() => expect(screen.getByText('Settings View OK')).toBeTruthy());
    expect(screen.queryByText('Habits ran into a problem')).toBeNull();
  });
});
