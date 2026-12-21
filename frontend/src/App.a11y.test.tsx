import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { resetLiveAnnouncer } from './components/LiveAnnouncer';
import { useI18nStore, type ResolvedLocale } from './i18n';
import type { SyncMode } from './lib/apiClient';
import type { Task } from './types/domain';

const fixtures = vi.hoisted(() => ({
  tasks: [] as Task[],
  workspaceKey: 'a11y-workspace',
  syncMode: 'cloud' as SyncMode,
  tasksReady: true,
}));

vi.mock('./runtime', () => ({
  apiClient: {
    getSessionId: () => undefined,
    getSyncMode: () => fixtures.workspaceKey ? fixtures.syncMode : 'local',
    getUserId: () => 'a11y-user',
    getWorkspaceKey: () => fixtures.workspaceKey,
    request: async () => [],
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
    subscribeSession: () => () => undefined,
  },
  db: {
    outbox: { toArray: async () => [] },
    taskAttachmentUploads: { where: () => ({ equals: () => ({ sortBy: async () => [] }) }) },
  },
  refreshProfile: async () => undefined,
  startNativeWorkspace: () => () => undefined,
  syncEngine: { subscribeEvents: () => () => undefined },
  syncPendingPreferences: async () => undefined,
  useEntities: (type: string) => type === 'task' ? fixtures.tasks.slice() : [],
  usePreferences: () => ({}),
  useTaskEntities: () => ({ entities: fixtures.tasks.slice(), ready: fixtures.tasksReady }),
  useUserId: () => 'a11y-user',
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

async function renderApp(route: string, locale: ResolvedLocale = 'en-US') {
  useI18nStore.getState().setLanguage(locale);
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: media === '(min-width: 768px)' || media === '(width >= 1280px)' || media === '(min-width: 1024px)',
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  window.history.replaceState(null, '', `#/${route}`);
  const view = render(<App />);
  await waitFor(() => expect(screen.queryByRole('main')).toBeTruthy());
  return view;
}

beforeEach(() => {
  resetLiveAnnouncer();
});

afterEach(() => {
  cleanup();
  resetLiveAnnouncer();
  fixtures.workspaceKey = 'a11y-workspace';
  fixtures.syncMode = 'cloud';
  fixtures.tasksReady = true;
  useI18nStore.getState().setLanguage('system');
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', window.location.pathname);
});

describe('App accessibility', () => {
  it('updates document.title across tabs, lists, and locale changes', async () => {
    await renderApp('tasks', 'en-US');
    expect(document.title).toBe('Today — Folven Day');

    fireEvent.click(screen.getByRole('button', { name: /Inbox/ }));
    expect(document.title).toBe('Inbox — Folven Day');

    fireEvent.click(screen.getByRole('button', { name: 'Habits' }));
    await waitFor(() => expect(document.title).toBe('Habits — Folven Day'));

    act(() => useI18nStore.getState().setLanguage('zh-CN'));
    await waitFor(() => expect(document.title).toBe('习惯打卡 — 行板 · Folven Day'));
  });

  it('announces cloud sync state transitions through the polite LiveAnnouncer region', async () => {
    fixtures.syncMode = 'cloud';
    fixtures.tasksReady = false;
    const view = await renderApp('tasks', 'en-US');

    const announcer = document.querySelector('[data-live-announcer] [role="status"]');
    expect(announcer).not.toBeNull();
    expect(announcer?.textContent).toBe('');

    fixtures.tasksReady = true;
    view.rerender(<App />);
    await waitFor(() => expect(announcer?.textContent).toBe('Folven Cloud synced · MCP ready'));
  });
});
