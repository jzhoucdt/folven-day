import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ChangeEvent, type FormEvent } from 'react';
import { CalendarView } from './components/CalendarView';
import type { DateTimeRangeValue } from './components/DateTimeRangeSheet';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ProductionFocusView } from './components/FocusView';
import { HabitsView } from './components/HabitsView';
import { DesktopSidebar } from './components/shell/DesktopSidebar';
import { MobileShell } from './components/shell/MobileShell';
import { ShellOverlays, ShellTopBanners } from './components/shell/ShellBannersAndOverlays';
import { useAppUpdateCheck } from './components/shell/useAppUpdateCheck';
import { backInHistory, useWorkspaceNavigation } from './components/shell/useWorkspaceNavigation';
import { StatsView } from './components/StatsView';
import { TaskDetailDrawer } from './components/TaskDetailDrawer';
import { TaskWorkspaceLayout, useTaskWorkspaceViewport } from './components/TaskWorkspaceLayout';
import { TasksView } from './components/TasksView';
import { WindowControls } from './components/WindowControls';
import { isDemoMode } from './demo/demoMode';
import { OidcCallbackFeedback } from './features/auth/OidcCallbackFeedback';
import { useOidcCallback } from './features/auth/useOidcCallback';
import { useFocusSession } from './features/focus/useFocusSession';
import { isScheduledOn } from './features/habits/habitSchedule';
import { applyOrder, readLocalTagOrder, writeLocalTagOrder } from './features/navigation/sidebarOrder';
import { SettingsView } from './features/settings/SettingsView';
import { childProjectIds, matchSmartFilter, tagLabel } from './features/tasks/taskData';
import { startTaskAttachmentUploads } from './features/tasks/taskFiles';
import { taskRange } from './features/tasks/taskTiming';
import { t, useI18n } from './i18n';
import { fileToAvatarDataUrl, readLocalAvatar, writeLocalAvatar } from './lib/avatarImage';
import type { CloudSyncRestriction } from './lib/serverActionError';
import { useActiveAnnouncements } from './lib/useActiveAnnouncements';
import { useCloseTopOverlay } from './lib/useCloseTopOverlay';
import { getWindowsTitlebarWindow } from './native/tauriBridge';
import { apiClient, db, deleteEntity, refreshPreferences, refreshProfile, saveProfile, startNativeWorkspace, syncEngine, syncPendingPreferences, updatePreferences, useEntities, usePreferences, useUserId } from './runtime';
import { hasRevocationNotice, subscribeRevocationNotice } from './sessionLifecycle';
import { useSyncStatus } from './storage/useSyncStatus';
import { ThemeProvider, useResolvedTheme } from './theme/ThemeProvider';
import type { ListId, Task } from './types';
import { useWorkspaceData } from './useWorkspaceData';
import { dayKey, shiftDay, toFocusLogs } from './utils/viewData';

const welcomeDismissedKey = 'dailyos-welcome-dismissed';
const subscribeSession = (callback: () => void) => apiClient.subscribeSession(callback);
const getAuthenticated = () => apiClient.getWorkspaceKey() || 'local';

function getGreeting(hour: number, name: string) {
  if (hour >= 5 && hour < 9) return { headline: t('app.greeting.early', { name }), subtitle: t('app.greeting.earlyNote') };
  if (hour >= 9 && hour < 12) return { headline: t('app.greeting.morning', { name }), subtitle: t('app.greeting.morningNote') };
  if (hour >= 12 && hour < 14) return { headline: t('app.greeting.noon', { name }), subtitle: t('app.greeting.noonNote') };
  if (hour >= 14 && hour < 18) return { headline: t('app.greeting.afternoon', { name }), subtitle: t('app.greeting.afternoonNote') };
  if (hour >= 18 && hour < 23) return { headline: t('app.greeting.evening', { name }), subtitle: t('app.greeting.eveningNote') };
  return { headline: t('app.greeting.late', { name }), subtitle: t('app.greeting.lateNote') };
}

function Workspace({ inDemoShell }: { inDemoShell: boolean }) {
  const { t } = useI18n();
  const userId = useUserId();
  const preferences = usePreferences();
  const isDark = useResolvedTheme() === 'dark';
  const taskViewport = useTaskWorkspaceViewport();
  const isMobile = taskViewport === 'mobile';
  const [activeList, setActiveList] = useState<ListId>('today');
  const [welcomeDismissed, setWelcomeDismissed] = useState(() => localStorage.getItem(welcomeDismissedKey) === '1');
  const [authServer, setAuthServer] = useState<string | null>(null);
  const closeAuth = useCallback(() => setAuthServer(null), []);
  useCloseTopOverlay(authServer !== null, closeAuth);
  const syncMode = apiClient.getSyncMode();
  const connected = syncMode !== 'local';
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
  const [focusTaskId, setFocusTaskId] = useState<string | null>(null);
  const [quickAdd, setQuickAdd] = useState<{ request: number; schedule?: DateTimeRangeValue }>({ request: 0 });
  const clearQuickAdd = useCallback(() => setQuickAdd({ request: 0 }), []);
  const [now, setNow] = useState(() => new Date());
  const [profile] = useEntities('userProfile');
  const [avatar, setAvatar] = useState<{ fileId: string; url: string }>();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [draftUserName, setDraftUserName] = useState('');
  const [tagDialogOpen, setTagDialogOpen] = useState(false);
  const [tagMenu, setTagMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [editingTagId, setEditingTagId] = useState<string | null>(null);
  const [deletingTag, setDeletingTag] = useState<{ id: string; label: string; count: number } | null>(null);
  const [projectDialog, setProjectDialog] = useState<{ id?: string } | null>(null);
  const [projectMenu, setProjectMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const [deletingProject, setDeletingProject] = useState<{ id: string; name: string; count: number } | null>(null);

  const closeProfileMenu = useCallback(() => setProfileMenuOpen(false), []);
  const clearSelectedTask = useCallback(() => setSelectedTaskId(null), []);
  const nav = useWorkspaceNavigation({
    isMobile,
    onCloseProfileMenu: closeProfileMenu,
    onSelectTaskFromReminder: setSelectedTaskId,
    onClearSelectedTask: clearSelectedTask,
  });
  const { activeTab, mobileMoreOpen, isTaskWorkspace, setActiveTab, openSyncSettings } = nav;

  const data = useWorkspaceData(now);
  const { records, tasks, customLists, tagColors, filters, habits, report } = data;
  const focus = useFocusSession();
  const isFocusRunning = focus.active?.status === 'running';
  const syncStatus = useSyncStatus(userId, connected);
  const sidebarStatus = syncMode === 'local' ? t('sidebar.sync.local')
    : !syncStatus.online || syncStatus.conflicts ? syncStatus.label
    : syncStatus.pending || !data.tasksReady ? t(syncMode === 'cloud' ? 'sidebar.sync.cloudSyncing' : 'sidebar.sync.selfHostedSyncing')
    : t(syncMode === 'cloud' ? 'sidebar.sync.cloud' : 'sidebar.sync.selfHosted');
  const railSyncStatus = connected ? sidebarStatus : t('sidebar.sync.localRail');
  const announcements = useActiveAnnouncements();
  const [syncRestriction, setSyncRestriction] = useState<CloudSyncRestriction | null>(null);
  const [dismissedRestrictionAt, setDismissedRestrictionAt] = useState<string | null>(null);
  useEffect(() => {
    if (typeof syncEngine.subscribeRestriction !== 'function') return;
    return syncEngine.subscribeRestriction((restriction) => setSyncRestriction(restriction));
  }, []);
  let syncServerBaseUrl: string | null = null;
  try { syncServerBaseUrl = apiClient.resolveUrl('').href; } catch { /* A missing server URL only disables root-domain matching. */ }

  const userName = profile?.nickname?.trim() || t('app.friend');
  const dataAvatar = preferences.avatarDataUrl || readLocalAvatar(userId) || undefined;
  const serverAvatar = avatar && avatar.fileId === profile?.avatarFileId ? avatar.url : undefined;
  const isCustomAvatar = Boolean(dataAvatar || serverAvatar);
  const userAvatar = dataAvatar ?? serverAvatar ?? `${import.meta.env.BASE_URL}icons/folven-mark-ceramic.svg`;
  const greeting = getGreeting(now.getHours(), userName);

  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, 30_000);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(timer); document.removeEventListener('visibilitychange', tick); };
  }, []);
  useEffect(() => {
    if (userId) void refreshProfile().catch(() => undefined);
  }, [userId]);
  useEffect(() => syncEngine.subscribeEvents((event) => {
    if (event.type === 'preferences_updated') void refreshPreferences(userId).catch(() => undefined);
  }), [userId]);
  useEffect(() => {
    if (!userId) return;
    const flush = () => { void syncPendingPreferences(userId).catch(() => undefined); };
    window.addEventListener('online', flush);
    flush();
    return () => window.removeEventListener('online', flush);
  }, [userId]);
  useEffect(() => startTaskAttachmentUploads(db, apiClient, syncEngine, userId), [userId]);
  useEffect(() => {
    const fileId = profile?.avatarFileId;
    if (!fileId) return;
    let cancelled = false;
    let url: string | undefined;
    void apiClient.requestBlob(`/files/${encodeURIComponent(fileId)}`).then((blob) => {
      if (cancelled) return;
      url = URL.createObjectURL(blob);
      setAvatar({ fileId, url });
    }).catch(() => undefined);
    return () => { cancelled = true; if (url) URL.revokeObjectURL(url); };
  }, [profile?.avatarFileId]);

  const appUpdate = useAppUpdateCheck(connected);

  const openTask = (id: string) => { setSelectedTaskId(id); };
  const startFocus = (id: string) => { setFocusTaskId(id); setActiveTab('focus'); };
  const requestTask = (schedule?: DateTimeRangeValue) => {
    setSelectedTaskId(null);
    setActiveTab('tasks');
    setQuickAdd((previous) => ({ request: previous.request + 1, schedule }));
  };
  const toggleDark = () => { void updatePreferences({ theme: isDark ? 'light' : 'dark' }).catch(report); };
  const handleAvatarUpload = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      const dataUrl = await fileToAvatarDataUrl(file);
      writeLocalAvatar(userId, dataUrl);
      await updatePreferences({ avatarDataUrl: dataUrl });
      setProfileMenuOpen(false);
    } catch (error) { report(error); }
  };
  const handleChangeAvatarFile = async (file: File) => {
    const dataUrl = await fileToAvatarDataUrl(file);
    writeLocalAvatar(userId, dataUrl);
    await updatePreferences({ avatarDataUrl: dataUrl });
  };
  const handleResetAvatar = () => {
    writeLocalAvatar(userId, null);
    void updatePreferences({ avatarDataUrl: null }).catch(report);
    if (profile?.avatarFileId) void saveProfile({ avatarFileId: null }).catch(report);
  };
  const handleSaveUserName = (event: FormEvent) => {
    event.preventDefault();
    void saveProfile({ nickname: draftUserName.trim() || null }).then(() => setProfileMenuOpen(false)).catch(report);
  };
  const handleAddTask = async (task: Omit<Task, 'id'>, schedule?: DateTimeRangeValue) => {
    try {
      const id = await data.addTask(task, schedule);
      if (!isMobile && activeTab === 'tasks') setSelectedTaskId(id);
    } catch (error) { report(error); throw error; }
  };

  const selectedTask = tasks.find((task) => task.id === selectedTaskId) ?? null;
  const selectedRecord = records.find(({ id }) => id === selectedTaskId);
  const today = dayKey(now);
  const todayHabits = useMemo(() => {
    const anchor = new Date(`${today}T12:00:00`);
    return habits.filter((habit) => habit.schedule?.showInToday !== false && (!habit.schedule || isScheduledOn(habit.schedule, anchor)));
  }, [habits, today]);
  const nextWeek = useMemo(() => dayKey(shiftDay(new Date(`${today}T12:00:00`), 6)), [today]);
  const {
    liveTasks, openTasks, inboxCount, abandonedCount, todayCount, next7Count, highPriorityCount, projectCounts, tagCounts,
  } = useMemo(() => {
    const live: Task[] = [];
    const open: Task[] = [];
    let inbox = 0;
    let abandoned = 0;
    let todayTotal = 0;
    let next7Total = 0;
    let highPriority = 0;
    const byProject = new Map<string, number>();
    const byTag = new Map<string, number>();

    for (const task of tasks) {
      if (task.status === 'abandoned') {
        abandoned += 1;
        continue;
      }
      live.push(task);
      if (task.completed) continue;
      open.push(task);
      if (task.listId === 'inbox') inbox += 1;
      byProject.set(task.listId, (byProject.get(task.listId) ?? 0) + 1);
      if (task.dueDate === today) todayTotal += 1;
      if (task.dueDate >= today && task.dueDate <= nextWeek) next7Total += 1;
      if (task.priority === 'high') highPriority += 1;
      if (task.tags.length === 1) {
        const label = task.tags[0]!;
        byTag.set(label, (byTag.get(label) ?? 0) + 1);
      } else if (task.tags.length > 1) {
        for (const label of new Set(task.tags)) {
          byTag.set(label, (byTag.get(label) ?? 0) + 1);
        }
      }
    }

    return {
      liveTasks: live,
      openTasks: open,
      inboxCount: inbox,
      abandonedCount: abandoned,
      todayCount: todayTotal,
      next7Count: next7Total,
      highPriorityCount: highPriority,
      projectCounts: byProject,
      tagCounts: byTag,
    };
  }, [tasks, today, nextWeek]);
  const filterCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const filter of filters) {
      let count = 0;
      for (const record of records) {
        if (record.status === 'todo' && matchSmartFilter(record, filter.query, today)) count += 1;
      }
      counts.set(filter.id, count);
    }
    return counts;
  }, [records, filters, today]);
  const activeFilter = filters.find(({ id }) => id === activeList);
  const projectScope = data.projects.some(({ id }) => id === activeList) ? childProjectIds(data.projects, activeList) : null;
  const visibleTasks = activeFilter ? tasks.filter((task) => {
    const record = records.find(({ id }) => id === task.id);
    return record && matchSmartFilter(record, activeFilter.query, today);
  }) : tasks;

  const tagLabels = useMemo(() => data.tags.map(({ name }) => tagLabel(name)), [data.tags]);
  const tagOrder = preferences.tagOrder ?? readLocalTagOrder(userId);
  const tagItems = useMemo(() => applyOrder(data.tags.map((tag) => {
    const label = tagLabel(tag.name);
    return {
      id: tag.id, label, color: tag.colorHex,
      count: tagCounts.get(label) ?? 0,
    };
  }), tagOrder), [data.tags, tagCounts, tagOrder]);
  const editingProject = projectDialog?.id ? data.projects.find(({ id }) => id === projectDialog.id) : undefined;
  const excludedFolderIds = isDemoMode() && editingProject ? childProjectIds(data.projects, editingProject.id) : undefined;
  const requestDeleteProject = (id: string) => {
    const project = data.projects.find((item) => item.id === id);
    if (project) setDeletingProject({ id, name: project.name, count: tasks.filter((task) => task.listId === id).length });
  };
  const commitProjectOrder = (order: string[]) => { void data.reorderProjects(order).catch(report); };
  const commitTagOrder = (order: string[]) => {
    writeLocalTagOrder(userId, order);
    void updatePreferences({ tagOrder: order }).catch(report);
  };
  const activeTagLabel = activeList.startsWith('tag:') ? activeList.slice(4) : undefined;
  const editingTag = data.tags.find(({ id }) => id === editingTagId);
  const requestDeleteTag = (id: string) => {
    const tag = tagItems.find((item) => item.id === id);
    if (tag) setDeletingTag({ id, label: tag.label, count: tasks.filter((task) => task.tags.includes(tag.label)).length });
  };
  const selectList = (id: ListId) => {
    setActiveList(id);
    if (activeTab === 'filters') window.location.hash = '/tasks';
  };

  const taskDetail = (isTaskWorkspace || activeTab === 'calendar') && (
    <TaskDetailDrawer
      task={selectedTask}
      onClose={() => setSelectedTaskId(null)}
      customLists={customLists}
      onUpdateTask={data.updateTask}
      availableTags={tagItems}
      onUpsertTag={data.upsertTag}
      schedule={selectedRecord ? taskRange(selectedRecord, true) : undefined}
      blockSchedule={selectedRecord ? taskRange(selectedRecord) : undefined}
      onDeleteTask={async (id) => { await deleteEntity('task', id); }}
      onStartFocusWithTask={startFocus}
      onUploadAttachments={data.uploadAttachments}
      onOpenAttachment={data.openAttachment}
      onRemoveAttachment={async (_taskId, id) => { await deleteEntity('attachment', id); }}
      presentation={isTaskWorkspace ? taskViewport : 'mobile'}
    />
  );

  const workspaceView = (
    <ErrorBoundary key={activeTab} scope="tab" tabLabel={nav.activeTabItem ? t(nav.activeTabItem.labelKey) : undefined}>
      {isTaskWorkspace && (
        <TaskWorkspaceLayout viewport={taskViewport} selectedTaskId={selectedTask?.id ?? null} detail={taskDetail}>
          <TasksView
            tasks={activeTab === 'filters' ? tasks : visibleTasks}
            activeList={activeTab === 'filters' ? 'filter' : activeFilter ? 'filter' : activeList}
            selectedTaskId={selectedTaskId}
            onSelectTask={setSelectedTaskId}
            onToggleTask={data.toggleTask}
            onAddTask={handleAddTask}
            onRescheduleTask={data.rescheduleTasks}
            tagColors={tagColors}
            tagLabels={tagLabels}
            customLists={customLists}
            quickAddRequest={quickAdd.request}
            initialSchedule={quickAdd.schedule}
            onQuickAddHandled={clearQuickAdd}
            scopedProjectIds={projectScope ?? undefined}
            customFilters={filters}
            activeFilterId={activeTab === 'filters' ? undefined : activeFilter?.id}
            onSelectFilter={selectList}
            onSelectList={selectList}
            isMobile={isMobile}
            onOpenMenu={() => setMobileDrawerOpen(true)}
            activeTagLabel={activeTab === 'tasks' ? activeTagLabel : undefined}
            tagItems={tagItems}
            onAddTag={() => setTagDialogOpen(true)}
            onEditTag={setEditingTagId}
            onDeleteTag={requestDeleteTag}
            todayHabits={todayHabits}
            onToggleHabit={(id) => { void data.toggleHabitDate(id, today).catch(report); }}
            syncMode={syncMode}
            isSyncHydrating={!inDemoShell && !data.tasksReady}
            onOpenSync={openSyncSettings}
            showWelcome={activeTab === 'tasks' && !inDemoShell && !welcomeDismissed && !activeFilter && openTasks.length === 0 && (activeList === 'today' || activeList === 'inbox')}
            onDismissWelcome={() => { localStorage.setItem(welcomeDismissedKey, '1'); setWelcomeDismissed(true); }}
          />
        </TaskWorkspaceLayout>
      )}
      {activeTab === 'calendar' && (
        <>
          <CalendarView isDark={isDark} isMobile={isMobile} onCreateTask={requestTask} onOpenTask={openTask} onRestoreTask={data.reopenTask} onToggleTask={data.toggleTask} customLists={customLists} onAddTask={handleAddTask} availableTags={tagItems} onUpsertTag={data.upsertTag} />
          {taskDetail}
        </>
      )}
      {activeTab === 'focus' && (
        <ProductionFocusView controller={focus} tasks={liveTasks} habits={habits} initialTaskId={focusTaskId} defaultPomodoroMinutes={preferences.defaultPomodoroMin} isMobile={isMobile} />
      )}
      {activeTab === 'habits' && (
        <HabitsView
          habits={data.allHabits}
          days={data.habitDays}
          checkins={data.checkins}
          now={now}
          onToggleDate={(id, date) => { void data.toggleHabitDate(id, date).catch(report); }}
          onSaveHabit={async (input) => { await data.saveHabit(input); }}
          onSetArchived={(id, archived) => { void data.setHabitArchived(id, archived).catch(report); }}
          onDeleteHabit={(id) => { void data.removeHabit(id).catch(report); }}
          isMobile={isMobile}
        />
      )}
      {activeTab === 'stats' && (
        <StatsView
          tasks={liveTasks}
          habits={habits}
          focusLogs={toFocusLogs(focus.sessions, records)}
          customLists={customLists}
          checkins={data.checkins}
          now={now}
          isMobile={isMobile}
          syncMode={syncMode}
          onNavigate={setActiveTab}
          savedCanvas={preferences.statsCanvas}
          onSaveCanvas={(canvas) => { void updatePreferences({ statsCanvas: canvas }).catch(report); }}
        />
      )}
      {activeTab === 'settings' && (
        <div className={`min-w-0 min-h-0 flex-1 h-full overflow-y-auto ${isMobile ? 'pb-[4.4rem]' : ''}`}>
          <SettingsView
            avatarUrl={userAvatar}
            avatarCustom={isCustomAvatar}
            onChangeAvatar={handleChangeAvatarFile}
            onSignIn={setAuthServer}
            connected={connected}
            navigation={{
              selected: nav.settingsSection,
              open: nav.openSettingsSection,
              back: backInHistory,
              backToPrevious: nav.settingsHasPreviousView ? backInHistory : undefined,
            }}
          />
        </div>
      )}
    </ErrorBoundary>
  );
  const windowsTitlebar = !isMobile && Boolean(getWindowsTitlebarWindow());
  return (
    <div data-windows-titlebar={windowsTitlebar || undefined} className={`${inDemoShell ? 'min-h-0 flex-1' : 'h-dvh md:h-screen'} w-full overflow-hidden flex flex-col bg-[color:var(--canvas)] text-[color:var(--text-primary)] transition-colors duration-200`}>
      <a href="#workspace" onClick={(event) => { event.preventDefault(); document.getElementById('workspace')?.focus(); }}
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-[80] focus:rounded-xl focus:bg-[color:var(--accent)] focus:p-2 focus:text-[color:var(--on-accent)]">{t('app.nav.skip')}</a>
      {windowsTitlebar && <WindowControls />}
      <ShellTopBanners
        announcements={announcements}
        connected={connected}
        syncRestriction={syncRestriction}
        dismissedRestrictionAt={dismissedRestrictionAt}
        syncServerBaseUrl={syncServerBaseUrl}
        onDismissRestriction={setDismissedRestrictionAt}
      />
      {isMobile ? (
        <MobileShell
          inDemoShell={inDemoShell}
          connected={connected}
          isDark={isDark}
          activeTab={activeTab}
          mobileMoreOpen={mobileMoreOpen}
          isMoreTabActive={nav.isMoreTabActive}
          mobileItems={nav.mobileItems}
          moreItems={nav.moreItems}
          userAvatar={userAvatar}
          isCustomAvatar={isCustomAvatar}
          greeting={greeting}
          syncLabel={syncStatus.label}
          customLists={customLists}
          tasks={tasks}
          workspaceView={workspaceView}
          onSetActiveTab={setActiveTab}
          onSetActiveList={setActiveList}
          onToggleDark={toggleDark}
          onOpenMore={nav.openMore}
          onOpenSyncSettings={openSyncSettings}
          onRequestTask={() => requestTask()}
        />
      ) : (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <DesktopSidebar
            inDemoShell={inDemoShell}
            connected={connected}
            isDark={isDark}
            isTaskWorkspace={isTaskWorkspace}
            isFocusRunning={isFocusRunning}
            activeTab={activeTab}
            activeList={activeList}
            activeTagLabel={activeTagLabel}
            railNav={nav.railNav}
            sidebarOpen={sidebarOpen}
            sidebarStatus={sidebarStatus}
            railSyncStatus={railSyncStatus}
            userName={userName}
            userAvatar={userAvatar}
            isCustomAvatar={isCustomAvatar}
            greeting={greeting}
            profileMenuOpen={profileMenuOpen}
            draftUserName={draftUserName}
            now={now}
            todayCount={todayCount}
            next7Count={next7Count}
            inboxCount={inboxCount}
            highPriorityCount={highPriorityCount}
            abandonedCount={abandonedCount}
            filterCounts={filterCounts}
            projectCounts={projectCounts}
            filters={filters}
            customLists={customLists}
            tagItems={tagItems}
            onSetActiveTab={setActiveTab}
            onSetActiveList={setActiveList}
            onOpenSyncSettings={openSyncSettings}
            onToggleSidebar={() => setSidebarOpen((v) => !v)}
            onToggleDark={toggleDark}
            onSetProfileMenuOpen={setProfileMenuOpen}
            onSetDraftUserName={setDraftUserName}
            onAvatarUpload={handleAvatarUpload}
            onResetAvatar={handleResetAvatar}
            onSaveUserName={handleSaveUserName}
            onOpenAuth={() => setAuthServer('')}
            onOpenProjectDialog={() => setProjectDialog({})}
            onOpenProjectMenu={setProjectMenu}
            onOpenTagDialog={() => setTagDialogOpen(true)}
            onOpenTagMenu={setTagMenu}
            onCommitProjectOrder={commitProjectOrder}
            onCommitTagOrder={commitTagOrder}
          />
          <main id="workspace" tabIndex={-1} className="window-titlebar-workspace flex-1 flex min-w-0 min-h-0 h-full overflow-hidden">
            {workspaceView}
          </main>
        </div>
      )}
      <ShellOverlays
        inDemoShell={inDemoShell}
        isMobile={isMobile}
        connected={connected}
        syncMode={syncMode}
        activeTab={activeTab}
        mobileMoreOpen={mobileMoreOpen}
        activeList={activeList}
        activeTagLabel={activeTagLabel}
        authServer={authServer}
        onCloseAuth={closeAuth}
        mobileDrawerOpen={mobileDrawerOpen}
        onCloseMobileDrawer={() => setMobileDrawerOpen(false)}
        userName={userName}
        userAvatar={userAvatar}
        isCustomAvatar={isCustomAvatar}
        todayCount={todayCount}
        next7Count={next7Count}
        inboxCount={inboxCount}
        highPriorityCount={highPriorityCount}
        abandonedCount={abandonedCount}
        filterCounts={filterCounts}
        projectCounts={projectCounts}
        filters={filters}
        customLists={customLists}
        projects={data.projects}
        tagItems={tagItems}
        tagDialogOpen={tagDialogOpen}
        onSetTagDialogOpen={setTagDialogOpen}
        editingTag={editingTag}
        onCloseEditingTag={() => setEditingTagId(null)}
        projectDialog={projectDialog}
        editingProject={editingProject}
        excludedFolderIds={excludedFolderIds}
        onSetProjectDialog={setProjectDialog}
        projectMenu={projectMenu}
        onSetProjectMenu={setProjectMenu}
        deletingProject={deletingProject}
        onSetDeletingProject={setDeletingProject}
        onRequestDeleteProject={requestDeleteProject}
        tagMenu={tagMenu}
        onSetTagMenu={setTagMenu}
        deletingTag={deletingTag}
        onSetDeletingTag={setDeletingTag}
        onRequestDeleteTag={requestDeleteTag}
        onSetEditingTagId={setEditingTagId}
        onSetActiveList={setActiveList}
        onSetActiveTab={setActiveTab}
        onOpenSyncSettings={openSyncSettings}
        onUpsertTag={data.upsertTag}
        onUpsertProject={data.upsertProject}
        onDeleteProject={data.deleteProject}
        onDeleteTag={data.deleteTag}
        onReportError={report}
        notice={data.notice}
        onDismissNotice={() => data.setNotice('')}
        update={appUpdate.update}
        updateBusy={appUpdate.updateBusy}
        updateToast={appUpdate.updateToast}
        onInstallUpdate={appUpdate.installUpdate}
        onDismissUpdate={appUpdate.dismissCurrentUpdate}
        activeFocusSession={focus.active}
        onReminderFocus={(taskId) => {
          startFocus(taskId);
          if (!focus.active) focus.start('pomodoro', preferences.defaultPomodoroMin, taskId);
        }}
      />
    </div>
  );
}

export default function App({ inDemoShell = false }: { inDemoShell?: boolean }) {
  const authenticated = useSyncExternalStore(subscribeSession, getAuthenticated, () => '');
  const userId = useUserId();
  const oidc = useOidcCallback();
  const revoked = useSyncExternalStore(subscribeRevocationNotice, hasRevocationNotice, () => false);
  useEffect(() => startNativeWorkspace(userId), [authenticated, userId]);
  const content = (
    <>
      <Workspace key={authenticated} inDemoShell={inDemoShell} />
      {oidc.error && (
        <div className="fixed right-4 top-4 z-[75] max-w-sm rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-3 shadow-sm">
          <OidcCallbackFeedback error={oidc.error} />
        </div>
      )}
    </>
  );
  const appContent = (
    <>
      {content}
      {revoked && <div role="alert" className="fixed inset-x-4 top-4 z-[100] mx-auto max-w-xl rounded-xl border border-[color:var(--priority-high)] bg-[color:var(--surface)] px-4 py-3 text-sm text-[color:var(--priority-high)] shadow-lg">{t('auth.sessionRevoked')}</div>}
    </>
  );
  return inDemoShell ? appContent : <ThemeProvider>{appContent}</ThemeProvider>;
}
