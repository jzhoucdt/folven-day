import { Ban, CalendarDays, Camera, Check, Cloud, CloudOff, Filter, Inbox, Moon, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Plus, RotateCcw, Sun, SunMedium } from 'lucide-react';
import { useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { applyOrder, moveId } from '../../features/navigation/sidebarOrder';
import { matchSmartFilter } from '../../features/tasks/taskData';
import { useI18n } from '../../i18n';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';
import { useFlipList } from '../../lib/useFlipList';
import type { CustomList, ListId, NavTab, Task } from '../../types';
import type { SmartFilter, Task as TaskRecord } from '../../types/domain';
import { formatDay, lunarDay } from '../../utils/viewData';
import { SuiteSwitcher } from '../SuiteSwitcher';
import type { RailNavItem } from './useWorkspaceNavigation';

export interface SidebarTagItem {
  id: string;
  label: string;
  color: string | null;
  count: number;
}

interface DesktopSidebarProps {
  inDemoShell: boolean;
  connected: boolean;
  isDark: boolean;
  isTaskWorkspace: boolean;
  isFocusRunning: boolean;
  activeTab: NavTab;
  activeList: ListId;
  activeTagLabel: string | undefined;
  railNav: RailNavItem[];
  sidebarOpen: boolean;
  sidebarStatus: string;
  railSyncStatus: string;
  userName: string;
  userAvatar: string;
  isCustomAvatar: boolean;
  greeting: { headline: string; subtitle: string };
  profileMenuOpen: boolean;
  draftUserName: string;
  now: Date;
  today: string;
  todayCount: number;
  next7Count: number;
  inboxCount: number;
  abandonedCount: number;
  openTasks: Task[];
  records: TaskRecord[];
  filters: SmartFilter[];
  customLists: CustomList[];
  tagItems: SidebarTagItem[];
  onSetActiveTab: (tab: NavTab) => void;
  onSetActiveList: (id: ListId) => void;
  onOpenSyncSettings: () => void;
  onToggleSidebar: () => void;
  onToggleDark: () => void;
  onSetProfileMenuOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  onSetDraftUserName: (name: string) => void;
  onAvatarUpload: (event: ChangeEvent<HTMLInputElement>) => void;
  onResetAvatar: () => void;
  onSaveUserName: (event: FormEvent) => void;
  onOpenAuth: () => void;
  onOpenProjectDialog: () => void;
  onOpenProjectMenu: (menu: { id: string; x: number; y: number }) => void;
  onOpenTagDialog: () => void;
  onOpenTagMenu: (menu: { id: string; x: number; y: number }) => void;
  onCommitProjectOrder: (order: string[]) => void;
  onCommitTagOrder: (order: string[]) => void;
}

export function DesktopSidebar({
  inDemoShell,
  connected,
  isDark,
  isTaskWorkspace,
  isFocusRunning,
  activeTab,
  activeList,
  activeTagLabel,
  railNav,
  sidebarOpen,
  sidebarStatus,
  railSyncStatus,
  userName,
  userAvatar,
  isCustomAvatar,
  greeting,
  profileMenuOpen,
  draftUserName,
  now,
  today,
  todayCount,
  next7Count,
  inboxCount,
  abandonedCount,
  openTasks,
  records,
  filters,
  customLists,
  tagItems,
  onSetActiveTab,
  onSetActiveList,
  onOpenSyncSettings,
  onToggleSidebar,
  onToggleDark,
  onSetProfileMenuOpen,
  onSetDraftUserName,
  onAvatarUpload,
  onResetAvatar,
  onSaveUserName,
  onOpenAuth,
  onOpenProjectDialog,
  onOpenProjectMenu,
  onOpenTagDialog,
  onOpenTagMenu,
  onCommitProjectOrder,
  onCommitTagOrder,
}: DesktopSidebarProps) {
  const { t } = useI18n();
  const SyncIcon = connected ? Cloud : CloudOff;
  const profileBackdrop = useBackdropDismiss(profileMenuOpen, () => onSetProfileMenuOpen(false));
  const [drag, setDrag] = useState<{ kind: 'project' | 'tag'; id: string; live?: string[] } | null>(null);

  // Live reorder: the sidebar rows re-order on dragover (FLIP glide); the final order is committed once on drop/dragend.
  const baseProjectIds = customLists.map(({ id }) => id);
  const baseTagIds = tagItems.map(({ id }) => id);
  const liveIds = drag?.live;
  const shownProjects = drag?.kind === 'project' && liveIds ? applyOrder(customLists, liveIds) : customLists;
  const shownTags = drag?.kind === 'tag' && liveIds ? applyOrder(tagItems, liveIds) : tagItems;
  const sidebarFlip = useFlipList(`${shownProjects.map(({ id }) => id).join('|')}#${shownTags.map(({ id }) => id).join('|')}`);

  const dragProps = (kind: 'project' | 'tag', id: string, ids: string[], commit: (order: string[]) => void) => {
    const finish = () => {
      const order = drag?.live;
      setDrag(null);
      if (order && order.join('|') !== ids.join('|')) commit(order);
    };
    return {
      draggable: true,
      onDragStart: (event: DragEvent) => {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', id);
        setDrag({ kind, id, live: [...ids] });
      },
      onDragOver: (event: DragEvent) => {
        if (drag?.kind !== kind || !drag.live) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (drag.id === id) return;
        const next = moveId(drag.live, drag.id, id);
        if (next.join('|') === drag.live.join('|')) return;
        sidebarFlip.snapshot();
        setDrag({ ...drag, live: next });
      },
      onDrop: (event: DragEvent) => {
        if (drag?.kind !== kind) return;
        event.preventDefault();
        finish();
      },
      onDragEnd: finish,
    };
  };

  const dropHighlight = (kind: 'project' | 'tag', id: string) => drag?.kind === kind && drag.id === id
    ? 'opacity-40 scale-[0.98] bg-[color:color-mix(in_srgb,var(--accent)_6%,transparent)] ring-1 ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)]' : '';

  return (
    <>
      {/* 1. Left Slim Icon Rail */}
      <aside className="w-[62px] min-w-[62px] max-w-[62px] shrink-0 bg-[color:var(--sidebar)] border-r border-[color:var(--border-hairline)] flex flex-col items-center pt-[14px] pb-[18px] justify-between select-none relative z-30">
        <div className="flex flex-col items-center gap-[14px] w-full">
          <SuiteSwitcher variant="rail" connected={connected && !inDemoShell} onOpenSync={onOpenSyncSettings} />
          <div aria-hidden="true" className="w-6 h-px bg-[color:var(--border-hairline)]" />
          {/* Main Navigation Icons */}
          <nav aria-label={t('app.nav.main')} className="flex flex-col items-center gap-[8px] w-full">
            {railNav.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSetActiveTab(item.id)}
                  title={t(item.labelKey)}
                  aria-label={t(item.labelKey)}
                  aria-current={active ? 'page' : undefined}
                  className={`relative w-[44px] h-[44px] shrink-0 rounded-[12px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--accent)] active:scale-[0.97] transition-all ${
                    active
                      ? 'bg-[color:var(--surface)] text-[color:var(--accent)] shadow-xs'
                      : 'text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[#F5F6F8]/60 dark:hover:bg-[#17181B]/60'
                  }`}
                >
                  <Icon className="w-[24px] h-[24px]" />
                  {item.id === 'focus' && isFocusRunning && (
                    <span className="absolute top-[6px] right-[6px] w-[7px] h-[7px] rounded-full bg-[#2DBE60]" />
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        {/* Rail footer */}
        <div className="flex flex-col items-center gap-[8px]">
          {!inDemoShell && (!sidebarOpen || !isTaskWorkspace) && (
            <button
              type="button"
              className="sidebar-sync-rail"
              onClick={onOpenSyncSettings}
              title={railSyncStatus}
              aria-label={railSyncStatus}
            >
              <SyncIcon size={17} aria-hidden="true" />
            </button>
          )}
          {/* User Profile Avatar with Quick Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={() => {
                onSetDraftUserName(userName);
                onSetProfileMenuOpen((v) => !v);
              }}
              title={t('app.profile.edit', { name: userName })}
              aria-label={t('app.profile.open')}
              className="relative w-[40px] h-[40px] shrink-0 rounded-full overflow-hidden ring-1 ring-[#DDDEE3] dark:ring-[#2E3036] shadow-xs hover:ring-[color:var(--accent)] transition-all"
            >
              <img
                src={userAvatar}
                alt={userName}
                className={`w-full h-full object-cover ${
                  isCustomAvatar ? '' : 'scale-[1.22] object-[42%_30%]'
                }`}
              />
            </button>

            {profileMenuOpen && (
              <>
                <div className="fixed inset-0 z-40" {...profileBackdrop} />
                <div className="absolute bottom-0 left-[52px] z-50 w-64 rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-xl p-4 space-y-3.5 animate-fade-in">
                  <div className="flex items-center gap-3">
                    <div className="relative w-12 h-12 rounded-full overflow-hidden ring-1 ring-[color:var(--border-hairline)] shrink-0">
                      <img
                        src={userAvatar}
                        alt={userName}
                        className={`w-full h-full object-cover ${
                          isCustomAvatar ? '' : 'scale-[1.22] object-[42%_30%]'
                        }`}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-[color:var(--text-primary)] truncate">
                        {greeting.headline}
                      </div>
                      <div className="text-11 text-[color:var(--text-secondary)] truncate mt-0.5">
                        {greeting.subtitle}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <label className="flex-1 inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-xs text-[#585C66] dark:text-[#B4B8C2] hover:border-[color:var(--accent)] cursor-pointer transition-colors">
                      <Camera className="w-3.5 h-3.5" />
                      <span>{t('app.profile.changeAvatar')}</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={onAvatarUpload}
                        className="hidden"
                      />
                    </label>
                    {isCustomAvatar && (
                      <button
                        type="button"
                        onClick={onResetAvatar}
                        title={t('app.profile.resetAvatar')}
                        className="px-2.5 py-1.5 rounded-xl border border-[color:var(--border-hairline)] text-xs text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  <form onSubmit={onSaveUserName} className="space-y-2 pt-1 border-t border-[color:var(--border-hairline)]">
                    <label className="block text-11 text-[color:var(--text-secondary)]">
                      {t('app.profile.displayName')}
                    </label>
                    <div className="flex items-center gap-1.5">
                      <input
                        type="text"
                        value={draftUserName}
                        onChange={(e) => onSetDraftUserName(e.target.value)}
                        maxLength={12}
                        placeholder={t('app.profile.namePlaceholder')}
                        className="flex-1 min-w-0 px-2.5 py-1.5 rounded-xl bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] text-xs text-[color:var(--text-primary)] focus:outline-none focus:border-[color:var(--accent)]"
                      />
                      <button
                        type="submit"
                        className="px-2.5 py-1.5 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium inline-flex items-center gap-1 hover:opacity-95 shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </form>
                  {!connected && !inDemoShell && (
                    <button
                      type="button"
                      className="text-xs font-medium text-[color:var(--text-primary)] underline underline-offset-4"
                      onClick={() => {
                        onSetProfileMenuOpen(false);
                        onOpenAuth();
                      }}
                    >
                      {t('auth.signIn')}
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
          {isTaskWorkspace && (
            <button
              type="button"
              onClick={onToggleSidebar}
              title={sidebarOpen ? t('app.sidebar.collapse') : t('app.sidebar.expand')}
              aria-label={sidebarOpen ? t('app.sidebar.collapse') : t('app.sidebar.expand')}
              className="relative w-[44px] h-[44px] shrink-0 rounded-[12px] flex items-center justify-center text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] before:absolute before:inset-[3px] before:rounded-[10px] before:transition-colors hover:before:bg-[#F5F6F8]/60 dark:hover:before:bg-[#17181B]/60 [&>svg]:relative focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[color:var(--accent)] active:scale-[0.97] transition-all"
            >
              {sidebarOpen ? (
                <PanelLeftClose className="w-[20px] h-[20px]" />
              ) : (
                <PanelLeftOpen className="w-[20px] h-[20px]" />
              )}
            </button>
          )}
        </div>
      </aside>

      {/* 2. Collapsible Lists / Filters Sidebar */}
      {sidebarOpen && isTaskWorkspace && (
        <aside aria-label={t('app.nav.taskLists')} className="w-[264px] max-lg:w-[204px] shrink-0 bg-[color:var(--sidebar)] border-r border-[color:var(--border-hairline)] flex flex-col justify-between py-4 px-3.5 select-none overflow-y-auto overflow-x-hidden overscroll-y-contain">
          <div className="space-y-6">
            {/* Sidebar Header with Time-Aware Greeting, Light/Dark Toggle & Sleep Mode Pill Button */}
            <div className="space-y-3 px-1">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onSetDraftUserName(userName);
                    onSetProfileMenuOpen(true);
                  }}
                  title={t('app.profile.editDisplayName')}
                  className="text-left min-w-0 group"
                >
                  <div className="text-15 font-semibold tracking-tight text-[color:var(--text-primary)] truncate group-hover:text-[color:var(--accent)] transition-colors">
                    {greeting.headline}
                  </div>
                  <div className="text-11 text-[#8C8880] dark:text-[#8E8A82] truncate mt-0.5">
                    {greeting.subtitle}
                  </div>
                </button>
                <button
                  type="button"
                  onClick={onToggleDark}
                  title={isDark ? t('app.theme.toLight') : t('app.theme.toDark')}
                  aria-label={isDark ? t('app.theme.toLight') : t('app.theme.toDark')}
                  className="p-1.5 rounded-lg text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] hover:bg-[color:var(--surface)] transition-colors shrink-0"
                >
                  {isDark ? (
                    <Sun className="w-4 h-4 text-[#F59E0B]" />
                  ) : (
                    <Moon className="w-4 h-4" />
                  )}
                </button>
              </div>
            </div>

            {/* Smart Lists */}
            <div className="space-y-0.5">
              <div className="px-2.5 pb-1.5 text-11 font-medium text-[color:var(--text-muted)]">
                {t('app.lists.smart')}
              </div>
              {(
                [
                  {
                    id: 'today' as const,
                    label: t('app.lists.today'),
                    icon: SunMedium,
                    count: todayCount,
                    subHint: undefined,
                  },
                  {
                    id: 'next7' as const,
                    label: t('app.lists.next7'),
                    icon: CalendarDays,
                    count: next7Count,
                    subHint: undefined,
                  },
                  {
                    id: 'inbox' as const,
                    label: t('app.lists.inbox'),
                    icon: Inbox,
                    count: inboxCount,
                    subHint: undefined,
                  },
                  {
                    id: 'filter' as const,
                    label: t('app.lists.filter'),
                    icon: Filter,
                    count: openTasks.filter((t) => t.priority === 'high').length,
                    subHint: undefined,
                  },
                  ...filters.map((filter) => ({
                    id: filter.id,
                    label: filter.name,
                    icon: Filter,
                    count: records.filter((record) => record.status === 'todo' && matchSmartFilter(record, filter.query, today)).length,
                    subHint: undefined,
                  })),
                  { id: 'abandoned', label: t('app.lists.abandoned'), icon: Ban, count: abandonedCount, subHint: undefined },
                ]
              ).map((item) => {
                const Icon = item.icon;
                const active = activeTab === 'tasks' && activeList === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSetActiveList(item.id);
                      onSetActiveTab('tasks');
                    }}
                    className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-13-5 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors ${
                      active
                        ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] font-medium shadow-xs'
                        : 'text-[#585C66] dark:text-[#B4B0A8] hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320]'
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Icon
                        className={`w-4 h-4 shrink-0 ${
                          active
                            ? 'text-[color:var(--accent)]'
                            : 'text-[#8C8880] dark:text-[#7D7A73]'
                        }`}
                      />
                      <span className="truncate">{item.label}</span>
                      {item.subHint && (
                        <span className="text-10-5 text-[color:var(--accent)] font-normal shrink-0">
                          {item.subHint}
                        </span>
                      )}
                    </span>
                    <span className="text-xs text-[color:var(--text-muted)] tabular-nums ml-2 shrink-0">
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Custom Lists with Morandi Color Dots */}
            <div className="space-y-0.5">
              <div className="px-2.5 pb-1.5 flex items-center justify-between text-11 font-medium text-[color:var(--text-muted)]">
                <span>{t('app.lists.my')}</span>
                <button
                  type="button"
                  onClick={onOpenProjectDialog}
                  title={t('app.lists.add')}
                  aria-label={t('app.lists.add')}
                  className="p-0.5 rounded-md hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320] hover:text-[color:var(--text-primary)] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              {shownProjects.map((list) => {
                const count = openTasks.filter((t) => t.listId === list.id).length;
                const active = activeTab === 'tasks' && activeList === list.id;

                return (
                  <div
                    key={list.id}
                    ref={sidebarFlip.ref(`p:${list.id}`)}
                    className={`group relative rounded-xl transition-[opacity,scale,box-shadow,background-color] duration-150 ${dropHighlight('project', list.id)}`}
                    {...dragProps('project', list.id, baseProjectIds, onCommitProjectOrder)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      onOpenProjectMenu({ id: list.id, x: event.clientX, y: event.clientY });
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSetActiveList(list.id);
                        onSetActiveTab('tasks');
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-13-5 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors ${
                        active
                          ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] font-medium shadow-xs'
                          : 'text-[#585C66] dark:text-[#B4B0A8] hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: list.color }}
                        />
                        <span className="truncate">{list.name}</span>
                      </span>
                      <span className="text-xs text-[color:var(--text-muted)] tabular-nums ml-2 shrink-0 group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">
                        {count}
                      </span>
                    </button>
                    <button
                      type="button"
                      aria-label={t('app.lists.manage', { name: list.name })}
                      aria-haspopup="menu"
                      onClick={(event) => {
                        event.stopPropagation();
                        const rect = event.currentTarget.getBoundingClientRect();
                        onOpenProjectMenu({ id: list.id, x: rect.left, y: rect.bottom + 4 });
                      }}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[color:var(--text-secondary)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#ECEEF1] dark:hover:bg-[#212226] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-all"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>

            {/* Tags */}
            <div className="space-y-0.5">
              <div className="px-2.5 pb-1.5 flex items-center justify-between text-11 font-medium text-[color:var(--text-muted)]">
                <span>{t('app.tags.title')}</span>
                <button
                  type="button"
                  onClick={onOpenTagDialog}
                  title={t('app.tags.add')}
                  aria-label={t('app.tags.add')}
                  className="p-0.5 rounded-md hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320] hover:text-[color:var(--text-primary)] transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
              {shownTags.map((tag) => {
                const active = activeTab === 'tasks' && activeTagLabel === tag.label;
                return (
                  <div
                    key={tag.id}
                    ref={sidebarFlip.ref(`t:${tag.id}`)}
                    className={`group relative rounded-xl transition-[opacity,scale,box-shadow,background-color] duration-150 ${dropHighlight('tag', tag.id)}`}
                    {...dragProps('tag', tag.id, baseTagIds, onCommitTagOrder)}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      onOpenTagMenu({ id: tag.id, x: event.clientX, y: event.clientY });
                    }}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSetActiveList(`tag:${tag.label}`);
                        onSetActiveTab('tasks');
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-13-5 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors ${
                        active
                          ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] font-medium shadow-xs'
                          : 'text-[#585C66] dark:text-[#B4B0A8] hover:bg-[#ECEEF1]/70 dark:hover:bg-[#242320]'
                      }`}
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color ?? '#8F959E' }} />
                        <span className="truncate">{tag.label.replace(/^#/, '')}</span>
                      </span>
                      <span className="text-xs text-[color:var(--text-muted)] tabular-nums ml-2 shrink-0 group-hover:opacity-0 group-focus-within:opacity-0 transition-opacity">{tag.count}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={t('app.tags.manage', { name: tag.label.replace(/^#/, '') })}
                      aria-haspopup="menu"
                      onClick={(event) => {
                        event.stopPropagation();
                        const rect = event.currentTarget.getBoundingClientRect();
                        onOpenTagMenu({ id: tag.id, x: rect.left, y: rect.bottom + 4 });
                      }}
                      className="absolute right-1.5 top-1/2 -translate-y-1/2 p-1 rounded-md text-[color:var(--text-secondary)] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 hover:bg-[#ECEEF1] dark:hover:bg-[#212226] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-all"
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-6 pt-3.5 border-t border-[color:var(--border-hairline)] px-2 text-11-5 text-[color:var(--text-secondary)]">
            <div>
              <div className="font-medium text-[color:var(--text-primary)] dark:text-[#E2E0D8] tabular-nums">
                {formatDay(now)}
              </div>
              <div className="text-11 text-[color:var(--text-muted)] mt-0.5">{lunarDay(now)}</div>
            </div>
            {!inDemoShell && (
              <button type="button" className="sidebar-sync-card" onClick={onOpenSyncSettings}>
                <strong>{sidebarStatus}</strong>
                {!connected && <span>{t('sidebar.sync.localAction')}</span>}
              </button>
            )}
          </div>
        </aside>
      )}
    </>
  );
}
