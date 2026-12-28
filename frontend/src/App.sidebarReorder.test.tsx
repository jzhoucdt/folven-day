import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { ensureLocaleLoaded, useI18nStore } from './i18n';
import type { Project, Tag } from './types/domain';

const spies = vi.hoisted(() => ({
  reorderProjects: vi.fn(async () => undefined),
  updatePreferences: vi.fn(async () => undefined),
  projects: [
    { id: 'proj-1', userId: 'u1', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null, name: 'Work', colorHex: '#4A7BD0', sortOrder: 0 },
    { id: 'proj-2', userId: 'u1', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null, name: 'Personal', colorHex: '#2E8B57', sortOrder: 1 },
  ] as Project[],
  tags: [
    { id: 'tag-1', userId: 'u1', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null, name: 'Urgent', colorHex: '#D94B4B' },
    { id: 'tag-2', userId: 'u1', version: 1, createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null, name: 'Focus', colorHex: '#4A7BD0' },
  ] as Tag[],
}));

vi.mock('./lib/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('./lib/apiClient')>(),
  apiClient: {
    getAccessToken: () => undefined,
    getSessionId: () => undefined,
    getSyncMode: () => 'local',
    getUserId: () => 'u1',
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
vi.mock('./storage/preferencesStore', () => ({
  refreshPreferences: async () => undefined,
  syncPendingPreferences: async () => undefined,
  updatePreferences: spies.updatePreferences,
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
  getSyncEngine: () => ({ subscribeEvents: () => () => undefined }),
  setSessionRevokedHandler: () => undefined,
}));
vi.mock('./storage/entityHooks', () => ({
  deleteEntity: vi.fn(async () => undefined),
  useEntities: (type: string) => {
    if (type === 'project') return spies.projects.slice();
    if (type === 'tag') return spies.tags.slice();
    return [];
  },
  useTaskEntities: () => ({ entities: [], ready: true }),
  useUserId: () => 'u1',
}));

vi.mock('./useWorkspaceData', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useWorkspaceData')>();
  return {
    ...actual,
    useWorkspaceData: (now: Date) => ({
      ...actual.useWorkspaceData(now),
      reorderProjects: spies.reorderProjects,
    }),
  };
});

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

afterEach(() => {
  cleanup();
  spies.reorderProjects.mockClear();
  spies.updatePreferences.mockClear();
  useI18nStore.getState().setLanguage('system');
  localStorage.removeItem('dailyos-tag-order:u1');
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', window.location.pathname);
});

describe('Sidebar project and tag menu reorder actions', () => {
  async function renderDesktop() {
    useI18nStore.getState().setLanguage('en-US');
    await ensureLocaleLoaded('en-US');
    vi.stubGlobal('innerWidth', 1280);
    vi.stubGlobal('matchMedia', (media: string) => ({
      media,
      matches: media === '(min-width: 768px)' || media === '(width >= 1280px)',
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    window.history.replaceState(null, '', '#/tasks');
    render(<App />);
    await waitFor(() => expect(screen.queryByRole('main')).toBeTruthy());
  }

  it('reorders projects via Move up / Move down menu items with disabled boundary controls', async () => {
    await renderDesktop();

    const trigger = screen.getByRole('button', { name: 'Manage list Work' });
    trigger.focus();
    fireEvent.click(trigger);
    const moveUp = screen.getByRole('menuitem', { name: 'Move up' }) as HTMLButtonElement;
    const moveDown = screen.getByRole('menuitem', { name: 'Move down' }) as HTMLButtonElement;
    expect(moveUp.disabled).toBe(true);
    expect(moveDown.disabled).toBe(false);
    expect(moveDown.classList.contains('fv-target-24')).toBe(true);
    expect(moveDown.classList.contains('fv-focus-ring')).toBe(true);
    const edit = screen.getByRole('menuitem', { name: 'Edit list' });
    expect(document.activeElement).toBe(edit);
    fireEvent.keyDown(edit, { key: 'Home' });
    expect(document.activeElement).toBe(moveDown);

    fireEvent.click(moveDown);
    expect(spies.reorderProjects).toHaveBeenCalledWith(['proj-2', 'proj-1']);
    expect(document.activeElement).toBe(trigger);

    // Second item has Move down disabled and Move up enabled
    fireEvent.click(screen.getByRole('button', { name: 'Manage list Personal' }));
    const secondMoveUp = screen.getByRole('menuitem', { name: 'Move up' }) as HTMLButtonElement;
    const secondMoveDown = screen.getByRole('menuitem', { name: 'Move down' }) as HTMLButtonElement;
    expect(secondMoveUp.disabled).toBe(false);
    expect(secondMoveDown.disabled).toBe(true);
  });

  it('reorders tags via Move up / Move down menu items with disabled boundary controls', async () => {
    await renderDesktop();

    fireEvent.click(screen.getByRole('button', { name: 'Manage tag Urgent' }));
    const moveUp = screen.getByRole('menuitem', { name: 'Move up' }) as HTMLButtonElement;
    const moveDown = screen.getByRole('menuitem', { name: 'Move down' }) as HTMLButtonElement;
    expect(moveUp.disabled).toBe(true);
    expect(moveDown.disabled).toBe(false);

    fireEvent.click(moveDown);
    expect(spies.updatePreferences).toHaveBeenCalledWith({ tagOrder: ['tag-2', 'tag-1'] });
  });
});
