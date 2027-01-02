import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { resetLiveAnnouncer } from './components/LiveAnnouncer';
import { currentDate } from './features/tasks/taskData';
import { useI18nStore, type ResolvedLocale } from './i18n';
import { detectUpdatePlatform } from './lib/appUpdater';
import type { SyncMode } from './lib/apiClient';
import { setTauriEventListener } from './native/tauriBridge';
import type { Task } from './types/domain';

const fixtures = vi.hoisted(() => ({
  tasks: [] as Task[], workspaceKey: 'layout-workspace', syncMode: 'cloud' as SyncMode, tasksReady: true,
}));

vi.mock('./runtime', () => ({
  apiClient: {
    getSessionId: () => undefined,
    getSyncMode: () => fixtures.workspaceKey ? fixtures.syncMode : 'local',
    getUserId: () => 'layout-user',
    getWorkspaceKey: () => fixtures.workspaceKey,
    request: async () => [],
    resolveUrl: (path: string) => new URL(path, 'https://dailyos.test'),
    subscribeSession: () => () => undefined,
  },
  getDb: () => ({
    outbox: { toArray: async () => [] },
    taskAttachmentUploads: { where: () => ({ equals: () => ({ sortBy: async () => [] }) }) },
  }),
  refreshProfile: async () => undefined,
  startNativeWorkspace: () => () => undefined,
  getSyncEngine: () => ({ subscribeEvents: () => () => undefined }),
  syncPendingPreferences: async () => undefined,
  useEntities: (type: string) => type === 'task' ? fixtures.tasks.slice() : [],
  usePreferences: () => ({}),
  useTaskEntities: () => ({ entities: fixtures.tasks.slice(), ready: fixtures.tasksReady }),
  useUserId: () => 'layout-user',
}));

vi.mock('motion/react', async (importOriginal) => ({
  ...await importOriginal<typeof import('motion/react')>(),
  useReducedMotion: () => true,
}));

const firstTitle = 'Prepare the agenda';
const secondTitle = 'Review the notes';
const emptyTitle = '选择一条任务查看或编辑详情';
const detailName = '任务详情';
const sidebarName = '任务清单导航';

async function renderWorkspace(route: string, width: number, locale: ResolvedLocale = 'zh-CN', titles = [firstTitle, secondTitle]) {
  useI18nStore.getState().setLanguage(locale);
  vi.stubGlobal('innerWidth', width);
  vi.stubGlobal('matchMedia', (media: string) => ({
    media,
    matches: media === '(width < 768px)' && width < 768
      || media === '(min-width: 768px)' && width >= 768
      || media === '(width >= 1280px)' && width >= 1280,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  window.history.replaceState(null, '', `#/${route}`);
  fixtures.tasks = titles.map((title, index) => ({
    id: `task-${index}`, userId: 'layout-user', version: 1,
    createdAt: '2026-01-01', updatedAt: '2026-01-01', deletedAt: null,
    title, projectId: null, content: null, priority: index === 0 ? 3 : 0,
    status: 'todo', isAllDay: true, startAt: null, endAt: null, dueAt: currentDate(),
    completedAt: null, timezone: null, rrule: null, tagIds: [], reminderOffsets: [], sortOrder: index,
  }));
  const view = render(<App />);
  await waitFor(() => expect(screen.queryByRole('main')).toBeTruthy());
  return view;
}

function taskList() {
  const list = screen.getByRole('main').querySelector<HTMLElement>('.task-workspace-list');
  expect(list).not.toBeNull();
  return list!;
}

const panelQuery = () => screen.queryByRole('complementary', { name: detailName });
const drawerQuery = () => screen.queryByRole('dialog', { name: detailName });

afterEach(() => {
  cleanup();
  resetLiveAnnouncer();
  fixtures.workspaceKey = 'layout-workspace';
  fixtures.syncMode = 'cloud';
  fixtures.tasksReady = true;
  setTauriEventListener(undefined);
  useI18nStore.getState().setLanguage('system');
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', window.location.pathname);
});

it('sets the localized document title across task lists and top-level views', async () => {
  await renderWorkspace('tasks', 1280, 'en-US', []);
  expect(document.title).toBe('Today — Folven Day');

  const sidebar = screen.getByRole('complementary', { name: 'Task list navigation' });
  fireEvent.click(within(sidebar).getByRole('button', { name: /^Inbox/ }));
  expect(document.title).toBe('Inbox — Folven Day');

  fireEvent.click(screen.getByRole('button', { name: 'Habits' }));
  await waitFor(() => expect(document.title).toBe('Habits — Folven Day'));

  act(() => useI18nStore.getState().setLanguage('zh-CN'));
  await waitFor(() => expect(document.title).toBe('习惯打卡 — 行板 · Folven Day'));
});

it('announces a cloud sync transition in the polite region', async () => {
  fixtures.tasksReady = false;
  const view = await renderWorkspace('tasks', 1280, 'en-US', []);
  const announcer = document.querySelector('[data-live-announcer] [role="status"]');
  expect(announcer?.textContent).toBe('');

  fixtures.tasksReady = true;
  view.rerender(<App />);
  await waitFor(() => expect(announcer?.textContent).toBe('Folven Cloud synced · MCP ready'));
});

const localWelcome = '欢迎。数据始终归你，默认留在本地。先设一条任务，或者记点什么——随你。';
const cloudWelcome = '欢迎。这里已经接上织野云服务，但数据仍会先落在本机——随时可导出，也能随时退回离线。先设一条任务，或者记点什么——随你。';
const selfHostedWelcome = '欢迎。你已经连上自己的服务器，数据全归你自己掌控。先设一条任务，或者记点什么——随你。';
const syncLoading = '正在把云端的日程拉回这台设备，稍等片刻就好……';

it('shows the local welcome immediately while the local task read is pending', async () => {
  fixtures.workspaceKey = '';
  fixtures.tasksReady = false;
  await renderWorkspace('tasks', 1280, 'zh-CN', []);
  expect(screen.getByText(localWelcome)).toBeTruthy();
  expect(screen.getByRole('button', { name: '试试示例日程 →' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '配置同步与 AI →' })).toBeNull();
  expect(screen.queryByText(syncLoading)).toBeNull();
});

it.each([
  ['cloud', cloudWelcome],
  ['self-hosted', selfHostedWelcome],
] as const)('shows the %s welcome once remote task hydration finishes', async (mode, welcome) => {
  fixtures.syncMode = mode;
  fixtures.tasksReady = false;
  const view = await renderWorkspace('tasks', 1280, 'zh-CN', []);
  expect(screen.getByText(syncLoading).closest('[role="status"]')).toBeTruthy();
  for (const copy of [localWelcome, cloudWelcome, selfHostedWelcome]) expect(screen.queryByText(copy)).toBeNull();

  fixtures.tasksReady = true;
  view.rerender(<App />);
  expect(screen.getByText(welcome)).toBeTruthy();
  expect(screen.queryByText(localWelcome)).toBeNull();
  expect(screen.queryByRole('button', { name: '配置同步与 AI →' })).toBeNull();
  expect(screen.queryByText(syncLoading)).toBeNull();
});

it.each([
  { locale: 'zh-CN', platform: 'windows', sidebar: '任务清单导航', offline: '仅本机运行', online: '在线同步' },
  { locale: 'en-US', platform: 'android', sidebar: 'Task list navigation', offline: 'Local-only', online: 'Sync online' },
] as const)('shows local-offline status without checking for updates on $platform cold boot', async ({ locale, platform, sidebar, offline, online }) => {
  fixtures.workspaceKey = '';
  vi.stubEnv('VITE_DEMO_MODE', 'false');
  if (platform === 'windows') vi.stubGlobal('__TAURI_INTERNALS__', { invoke: async () => undefined });
  else vi.stubGlobal('Capacitor', { getPlatform: () => 'android' });
  const fetchMock = vi.fn(async (_url: RequestInfo | URL) => new Response(null, { status: 404 }));
  vi.stubGlobal('fetch', fetchMock);
  expect(detectUpdatePlatform()).toBe(platform);
  expect(navigator.onLine).toBe(true);

  await renderWorkspace('tasks', 1280, locale);

  const taskSidebar = within(screen.getByRole('complementary', { name: sidebar }));
  expect(taskSidebar.getByText((text) => text.endsWith(offline))).toBeTruthy();
  expect(screen.queryByText(new RegExp(online))).toBeNull();
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/api/v1/releases/latest'))).toBe(false);
});

describe.each(['tasks', 'filters'])('#/%s responsive layout', (route) => {
  it.each([1280, 1920])('gives the list the full width until a task is selected at %ipx', async (width) => {
    await renderWorkspace(route, width);

    const list = taskList();
    const workspace = list.parentElement!;
    const sidebar = screen.getByLabelText(sidebarName);
    const expectCollapsed = () => {
      expect(panelQuery()).toBeNull();
      expect(screen.queryByText(emptyTitle)).toBeNull();
      expect(workspace.classList.contains('task-workspace-docked')).toBe(false);
      expect(workspace.children).toHaveLength(1);
    };
    expectCollapsed();

    fireEvent.click(within(list).getByText(firstTitle));
    const panel = screen.getByRole('complementary', { name: detailName });
    expect(workspace.classList.contains('task-workspace-docked')).toBe(true);
    expect(await within(panel).findByDisplayValue(firstTitle)).toBeTruthy();
    expect(within(panel).getByTitle('关闭详情')).toBeTruthy();

    fireEvent.click(within(list).getByText(secondTitle));
    expect(panelQuery()).toBe(panel);
    expect(within(panel).getByDisplayValue(secondTitle)).toBeTruthy();
    expect(within(panel).queryByDisplayValue(firstTitle)).toBeNull();

    fireEvent.click(within(panel).getByTitle('关闭详情'));
    expectCollapsed();

    fireEvent.click(within(list).getByText(firstTitle));
    expect(within(screen.getByRole('complementary', { name: detailName })).getByDisplayValue(firstTitle)).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expectCollapsed();

    expect(taskList()).toBe(list);
    expect(screen.getByLabelText(sidebarName)).toBe(sidebar);
    expect(drawerQuery()).toBeNull();
  });

  it.each([768, 1080, 1279])('opens and dismisses a right overlay at %ipx', async (width) => {
    await renderWorkspace(route, width);

    const list = taskList();
    const sidebar = screen.getByLabelText(sidebarName);
    expect(panelQuery()).toBeNull();
    expect(drawerQuery()).toBeNull();

    fireEvent.click(within(list).getByText(firstTitle));
    const drawer = await screen.findByRole('dialog', { name: detailName });
    expect(drawer.classList.contains('task-detail-overlay')).toBe(true);
    expect(within(drawer).getByDisplayValue(firstTitle)).toBeTruthy();
    expect(panelQuery()).toBeNull();
    expect(taskList()).toBe(list);
    expect(screen.getByLabelText(sidebarName)).toBe(sidebar);
    expect(within(screen.getByRole('main')).queryByRole('dialog')).toBeNull();

    fireEvent.keyDown(drawer, { key: 'Escape' });
    await waitFor(() => expect(drawerQuery()).toBeNull());

    fireEvent.click(within(list).getByText(secondTitle));
    const reopened = screen.getByRole('dialog', { name: detailName });
    expect(within(reopened).getByDisplayValue(secondTitle)).toBeTruthy();
    const backdrop = reopened.previousElementSibling;
    expect(backdrop?.getAttribute('aria-hidden')).toBe('true');
    fireEvent.pointerDown(backdrop!);
    fireEvent.click(backdrop!);
    await waitFor(() => expect(drawerQuery()).toBeNull());
    expect(taskList()).toBe(list);
  });

  it('keeps the bottom navigation and draggable task sheet on mobile', async () => {
    await renderWorkspace(route, 767);

    const list = taskList();
    const navigation = screen.getByRole('navigation', { name: '移动端底部导航' });
    expect(screen.queryByLabelText(sidebarName)).toBeNull();
    expect(panelQuery()).toBeNull();

    fireEvent.click(within(list).getByText(firstTitle));
    const drawer = await screen.findByRole('dialog', { name: detailName });
    expect(drawer.classList.contains('task-detail-overlay')).toBe(false);
    expect(within(drawer).getByDisplayValue(firstTitle)).toBeTruthy();
    const handle = within(drawer).getByRole('button', { name: '展开详情' });
    fireEvent.click(handle);
    expect(within(drawer).getByRole('button', { name: '收起详情' })).toBe(handle);

    fireEvent.click(within(drawer).getByTitle('关闭详情'));
    await waitFor(() => expect(drawerQuery()).toBeNull());
    expect(taskList()).toBe(list);
    expect(screen.getByRole('navigation', { name: '移动端底部导航' })).toBe(navigation);
  });
});

it('opens the lazy date and time picker from mobile quick-add', async () => {
  await renderWorkspace('tasks', 767, 'en-US');
  const datePicker = { name: 'Date and time range' };
  expect(screen.queryByRole('dialog', datePicker)).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: 'Quick-add task' }));
  fireEvent.click(screen.getByRole('button', { name: 'Choose date and time' }));
  const dialog = await screen.findByRole('dialog', datePicker);
  fireEvent.keyDown(dialog, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', datePicker)).toBeNull());
  expect(screen.getByRole('button', { name: 'Choose date and time' })).toBeTruthy();
});

it('filters tasks using the toolbar in the middle column', async () => {
  await renderWorkspace('filters', 1280);

  const list = taskList();
  const toolbar = within(list).getByRole('region', { name: '任务筛选' });
  expect(within(toolbar).getByRole('button', { expanded: true })).toBeTruthy();
  fireEvent.click(within(toolbar).getByRole('button', { name: '高' }));
  expect(within(list).getByText(firstTitle)).toBeTruthy();
  expect(within(list).queryByText(secondTitle)).toBeNull();
});

it('renders visible labels in the desktop rail and removes duplicate Filters from Smart Lists', async () => {
  await renderWorkspace('tasks', 1280, 'en-US');

  const rail = within(screen.getByRole('navigation', { name: 'Main navigation' }));
  for (const label of ['Tasks', 'Calendar', 'Focus', 'Habits', 'Stats', 'Filters', 'Settings']) {
    const button = rail.getByRole('button', { name: label });
    expect(button.textContent).toContain(label);
  }
  expect(rail.getByRole('button', { name: 'Tasks' }).getAttribute('aria-current')).toBe('page');

  const sidebar = within(screen.getByRole('complementary', { name: 'Task list navigation' }));
  expect(sidebar.getByRole('button', { name: /Today/ })).toBeTruthy();
  expect(sidebar.getByRole('button', { name: /Next 7 days/i })).toBeTruthy();
  expect(sidebar.getByRole('button', { name: /Inbox/ })).toBeTruthy();
  expect(sidebar.queryByRole('button', { name: /^Filters/ })).toBeNull();
});

it.each(['calendar', 'focus'] as const)('exposes Smart Lists, Custom Lists, Tags, and Settings from mobile More on %s', async (route) => {
  await renderWorkspace(route, 390, 'en-US');

  const bottomBar = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
  fireEvent.click(bottomBar.getByRole('button', { name: 'More' }));

  const moreView = within(screen.getByRole('main'));
  expect(await moreView.findByRole('button', { name: /Today/ })).toBeTruthy();
  expect(moreView.getByRole('button', { name: /Inbox/ })).toBeTruthy();
  expect(moreView.getByRole('button', { name: 'Add list' })).toBeTruthy();
  expect(moreView.getByRole('button', { name: 'Add tag' })).toBeTruthy();
  expect(moreView.getByRole('button', { name: /^Settings/ })).toBeTruthy();
  // Smart Lists should not duplicate Filters
  expect(moreView.getAllByRole('button', { name: /^Filters/ })).toHaveLength(1);
  fireEvent.click(moreView.getByRole('button', { name: /Inbox/ }));
  await waitFor(() => expect(window.location.hash).toBe('#/tasks'));
  expect(bottomBar.getByRole('button', { name: 'More' }).getAttribute('aria-expanded')).toBe('false');
});

it('opens the task referenced by a desktop reminder in the main workspace', async () => {
  let onOpen: ((taskId: string) => void) | undefined;
  const unlisten = vi.fn();
  vi.stubGlobal('__TAURI_INTERNALS__', { invoke: async () => undefined });
  setTauriEventListener(async function <T>(event: string, callback: (event: { event: string; id: number; payload: T }) => void) {
    if (event !== 'dailyos://task-reminder-open') return () => undefined;
    onOpen = (taskId) => callback({ event, id: 1, payload: { taskId } as T });
    return unlisten;
  });
  await renderWorkspace('settings', 1280);

  expect(onOpen).toBeDefined();
  act(() => onOpen?.('task-1'));

  const panel = await screen.findByRole('complementary', { name: detailName });
  expect(window.location.hash).toBe('#/tasks');
  expect(within(panel).getByDisplayValue(secondTitle)).toBeTruthy();
  cleanup();
  await waitFor(() => expect(unlisten).toHaveBeenCalledOnce());
});

it.each([
  { locale: 'en-US', navigation: 'Mobile navigation', more: 'More', newTask: 'New task', stats: 'Statistics', filters: 'Filters', settings: 'Settings' },
  { locale: 'zh-CN', navigation: '移动端底部导航', more: '更多', newTask: '新建任务', stats: '统计报表', filters: '筛选器', settings: '设置' },
] as const)('renders localized mobile More labels in $locale', async ({ locale, navigation, more, newTask, stats, filters, settings }) => {
  await renderWorkspace('tasks', 767, locale);

  const bottomBar = screen.getByRole('navigation', { name: navigation });
  fireEvent.click(within(bottomBar).getByRole('button', { name: more }));

  const moreView = within(screen.getByRole('main'));
  expect(await moreView.findByRole('button', { name: newTask })).toBeTruthy();
  expect(moreView.getByRole('button', { name: stats })).toBeTruthy();
  expect(moreView.getByRole('button', { name: filters })).toBeTruthy();
  expect(moreView.getByText(settings)).toBeTruthy();
  expect(document.body.textContent).not.toMatch(/app\.nav\./);
});

describe('mobile quick-task button scoping', () => {
  it('renders the floating quick-task button on Calendar and opens task quick-add when tapped', async () => {
    await renderWorkspace('calendar', 390, 'en-US');

    const fab = screen.getByRole('button', { name: 'Quick add task' });
    expect(fab.className).toContain('env(safe-area-inset-bottom)');

    fireEvent.click(fab);

    await waitFor(() => expect(window.location.hash).toBe('#/tasks'));
    expect(await screen.findByRole('dialog', { name: 'New task' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Quick add task' })).toBeNull();
  });

  it.each(['tasks', 'filters', 'focus', 'habits', 'stats', 'settings'] as const)(
    'does not render the floating quick-task button on mobile %s',
    async (route) => {
      await renderWorkspace(route, 390, 'en-US');
      expect(screen.queryByRole('button', { name: 'Quick add task' })).toBeNull();
    },
  );

  it('hides the floating quick-task button when the mobile More sheet is open from Calendar', async () => {
    await renderWorkspace('calendar', 390, 'en-US');
    expect(screen.getByRole('button', { name: 'Quick add task' })).toBeTruthy();

    const bottomBar = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
    fireEvent.click(bottomBar.getByRole('button', { name: 'More' }));

    expect(screen.queryByRole('button', { name: 'Quick add task' })).toBeNull();
  });

  it.each([
    { route: 'stats', locale: 'en-US', navigation: 'Mobile navigation', more: 'More', newTask: 'New task' },
    { route: 'settings', locale: 'en-US', navigation: 'Mobile navigation', more: 'More', newTask: 'New task' },
    { route: 'tasks', locale: 'zh-CN', navigation: '移动端底部导航', more: '更多', newTask: '新建任务' },
  ] as const)('closes More and opens task quick-add when tapping New task from $route ($locale)', async ({ route, locale, navigation, more, newTask }) => {
    await renderWorkspace(route, 390, locale);

    const bottomBar = within(screen.getByRole('navigation', { name: navigation }));
    const moreButton = bottomBar.getByRole('button', { name: more });
    fireEvent.click(moreButton);
    expect(moreButton.getAttribute('aria-expanded')).toBe('true');

    const moreView = within(screen.getByRole('main'));
    fireEvent.click(await moreView.findByRole('button', { name: newTask }));

    await waitFor(() => expect(window.location.hash).toBe('#/tasks'));
    await waitFor(() => expect(moreButton.getAttribute('aria-expanded')).toBe('false'));
    expect(await screen.findByRole('dialog', { name: newTask })).toBeTruthy();
  });
});

it.each(['browser', 'Android overlay handler', 'Capacitor backButton', 'in-app'] as const)(
  'returns from a mobile Settings detail to the list and More via %s back', async (method) => {
    await renderWorkspace('tasks', 767, 'en-US');

    let hardwareBack: (() => void) | undefined;
    if (method === 'Capacitor backButton') {
      vi.stubGlobal('Capacitor', {
        getPlatform: () => 'android',
        Plugins: { App: { addListener: (event: string, callback: () => void) => {
          expect(event).toBe('backButton');
          hardwareBack = callback;
          return { remove: () => { hardwareBack = undefined; } };
        } } },
      });
    }

    const bottomBar = within(screen.getByRole('navigation', { name: 'Mobile navigation' }));
    const moreButton = bottomBar.getByRole('button', { name: 'More' });
    const main = within(screen.getByRole('main'));
    fireEvent.click(moreButton);
    fireEvent.click(await main.findByRole('button', { name: /^Settings/ }));
    await main.findByRole('heading', { name: 'Settings', level: 1 }, { timeout: 10_000 });
    fireEvent.click(main.getByRole('button', { name: /^Signed-in devices/ }));
    await main.findByRole('heading', { name: 'Signed-in devices', level: 2 });

    const back = (buttonName: string) => {
      switch (method) {
        case 'browser': window.history.back(); break;
        case 'Android overlay handler': expect(window.__dailyosHandleBack?.()).toBe(true); break;
        case 'Capacitor backButton': expect(hardwareBack).toBeDefined(); hardwareBack?.(); break;
        case 'in-app': fireEvent.click(main.getByRole('button', { name: buttonName })); break;
      }
    };

    back('Back to settings');
    await main.findByRole('heading', { name: 'Settings', level: 1 });
    expect(main.queryByRole('heading', { name: 'Signed-in devices', level: 2 })).toBeNull();

    back('Back');
    await main.findByRole('button', { name: /^Settings/ });
    expect(main.queryByRole('heading', { name: 'Settings', level: 1 })).toBeNull();
    expect(moreButton.getAttribute('aria-expanded')).toBe('true');
  },
);

it('returns to the previous tab when mobile Settings is opened from the drawer', async () => {
  await renderWorkspace('filters', 767, 'en-US');

  fireEvent.click(screen.getByRole('button', { name: 'Open navigation menu' }));
  const drawer = within(await screen.findByRole('dialog', { name: 'Navigation menu' }));
  fireEvent.click(drawer.getByRole('button', { name: 'Settings' }));
  await screen.findByRole('heading', { name: 'Settings', level: 1 });

  expect(window.__dailyosHandleBack?.()).toBe(true);
  await screen.findByRole('button', { name: 'Open navigation menu' });
  expect(window.location.hash).toBe('#/filters');
  expect(screen.queryByRole('dialog', { name: 'Navigation menu' })).toBeNull();
});

it.each([
  {
    locale: 'en-US',
    openProfile: 'Open profile settings',
    resetAvatar: 'Restore default avatar',
    displayName: 'Display name / username',
    save: 'Save',
  },
  {
    locale: 'zh-CN',
    openProfile: '打开个人资料设置',
    resetAvatar: '恢复默认头像',
    displayName: '称呼 / 用户名',
    save: '保存',
  },
] as const)('names the profile popover controls in $locale', async ({ locale, openProfile, resetAvatar, displayName, save }) => {
  const avatarKey = 'dailyos-avatar:layout-user';
  localStorage.setItem(avatarKey, 'data:image/png;base64,iVBORw0KGgo=');
  try {
    await renderWorkspace('tasks', 1280, locale);

    fireEvent.click(screen.getByRole('button', { name: openProfile }));
    expect(screen.getByRole('button', { name: resetAvatar })).toBeTruthy();
    expect(screen.getByRole('textbox', { name: displayName })).toBe(screen.getByLabelText(displayName));
    expect(screen.getByRole('button', { name: save }).getAttribute('type')).toBe('submit');
  } finally {
    localStorage.removeItem(avatarKey);
  }
});

it('scrolls the desktop navigation independently of the rail menus and footer', async () => {
  await renderWorkspace('tasks', 768, 'en-US');

  const nav = screen.getByRole('navigation', { name: 'Main navigation' });
  expect(Array.from(nav.classList)).toEqual(expect.arrayContaining(['min-h-0', 'flex-1', 'overflow-y-auto', 'overflow-x-hidden']));
  expect(nav.parentElement?.classList.contains('min-h-0')).toBe(true);
  expect(within(nav).getByRole('button', { name: 'Settings' }).classList.contains('shrink-0')).toBe(true);

  const rail = nav.closest('aside')!;
  expect(rail.classList.contains('z-[45]')).toBe(true);
  expect(rail.classList.contains('overflow-hidden')).toBe(false);
  expect(rail.classList.contains('overflow-x-hidden')).toBe(false);

  const switcher = within(rail).getByRole('button', { name: 'Folven Day' });
  fireEvent.click(switcher);
  expect(nav.contains(within(rail).getByRole('menu', { name: 'Folven Suite' }))).toBe(false);
  fireEvent.keyDown(switcher, { key: 'Escape' });

  const footer = within(rail).getByRole('button', { name: 'Collapse lists' }).parentElement!;
  expect(footer.parentElement).toBe(rail);
  expect(footer.classList.contains('shrink-0')).toBe(true);
  fireEvent.click(within(footer).getByRole('button', { name: 'Open profile settings' }));
  expect(within(footer).getByRole('textbox', { name: 'Display name / username' })).toBeTruthy();
});

it('aligns the mobile Calendar quick-task FAB z-index with the Tasks FAB layer', async () => {
  await renderWorkspace('calendar', 375, 'en-US', []);

  const quickTaskFab = screen.getByRole('button', { name: 'Quick add task' });
  expect(quickTaskFab.classList.contains('z-[40]')).toBe(true);
  expect(quickTaskFab.classList.contains('z-20')).toBe(false);
});
