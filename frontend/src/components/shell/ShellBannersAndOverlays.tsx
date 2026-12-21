import { CalendarDays, Filter, Inbox, Pencil, SunMedium, Trash2, X } from 'lucide-react';
import { AnimatePresence } from 'motion/react';
import { isDemoMode } from '../../demo/demoMode';
import { AuthView } from '../../features/auth/AuthView';
import { FloatingFocusPill } from '../../features/focus/FloatingFocusPill';
import { matchSmartFilter, tagLabel } from '../../features/tasks/taskData';
import { useI18n } from '../../i18n';
import type { SyncMode } from '../../lib/apiClient';
import type { ReleaseInfo } from '../../lib/appUpdater';
import type { CloudSyncRestriction } from '../../lib/serverActionError';
import type { Announcement } from '../../lib/announcements';
import { useBackdropDismiss } from '../../lib/useBackdropDismiss';
import { isTauri } from '../../native/tauriBridge';
import { syncEngine } from '../../runtime';
import { completeLogout } from '../../sessionLifecycle';
import type { CustomList, ListId, NavTab, Task } from '../../types';
import type { FocusSession, Project, SmartFilter, Tag, Task as TaskRecord } from '../../types/domain';
import { AddTagDialog } from '../AddTagDialog';
import { AnnouncementBanner } from '../AnnouncementBanner';
import { CloudSyncRestrictedBanner } from '../CloudSyncRestrictedBanner';
import { DesktopUpdatePill } from '../DesktopUpdatePill';
import { HalfSheet } from '../HalfSheet';
import { MobileNavDrawer } from '../MobileNavDrawer';
import { ProjectFormDialog, type ProjectPlacement } from '../ProjectFormDialog';
import { ReminderLayer } from '../ReminderLayer';
import { SuiteSwitcher } from '../SuiteSwitcher';
import { VersionHintBanner } from '../VersionHintBanner';
import type { SidebarTagItem } from './DesktopSidebar';

interface ShellTopBannersProps {
  announcements: Announcement[];
  connected: boolean;
  syncRestriction: CloudSyncRestriction | null;
  dismissedRestrictionAt: string | null;
  syncServerBaseUrl: string | null;
  onDismissRestriction: (occurredAt: string) => void;
}

export function ShellTopBanners({
  announcements,
  connected,
  syncRestriction,
  dismissedRestrictionAt,
  syncServerBaseUrl,
  onDismissRestriction,
}: ShellTopBannersProps) {
  const showRestriction = Boolean(connected && syncRestriction && dismissedRestrictionAt !== syncRestriction.occurredAt);
  if (announcements.length === 0 && !showRestriction) return null;

  return (
    <div className="shrink-0 grid gap-1.5 px-3 pt-2">
      {announcements.length > 0 && <AnnouncementBanner announcements={announcements} />}
      {showRestriction && syncRestriction && (
        <CloudSyncRestrictedBanner
          restriction={syncRestriction}
          serverBaseUrl={syncServerBaseUrl}
          onRetry={() => syncEngine.retryAfterRestriction()}
          onUseOffline={() => completeLogout({ clearCache: false })}
          onDismiss={() => onDismissRestriction(syncRestriction.occurredAt)}
        />
      )}
    </div>
  );
}

interface ShellOverlaysProps {
  inDemoShell: boolean;
  isMobile: boolean;
  connected: boolean;
  syncMode: SyncMode;
  activeTab: NavTab;
  mobileMoreOpen: boolean;
  activeList: ListId;
  activeTagLabel: string | undefined;
  authServer: string | null;
  onCloseAuth: () => void;
  mobileDrawerOpen: boolean;
  onCloseMobileDrawer: () => void;
  userName: string;
  userAvatar: string;
  isCustomAvatar: boolean;
  today: string;
  todayCount: number;
  next7Count: number;
  inboxCount: number;
  abandonedCount: number;
  openTasks: Task[];
  records: TaskRecord[];
  filters: SmartFilter[];
  customLists: CustomList[];
  projects: Project[];
  tagItems: SidebarTagItem[];
  tagDialogOpen: boolean;
  onSetTagDialogOpen: (open: boolean) => void;
  editingTag: Tag | undefined;
  onCloseEditingTag: () => void;
  projectDialog: { id?: string } | null;
  editingProject: Project | undefined;
  excludedFolderIds: Set<string> | undefined;
  onSetProjectDialog: (dialog: { id?: string } | null) => void;
  projectMenu: { id: string; x: number; y: number } | null;
  onSetProjectMenu: (menu: { id: string; x: number; y: number } | null) => void;
  deletingProject: { id: string; name: string; count: number } | null;
  onSetDeletingProject: (target: { id: string; name: string; count: number } | null) => void;
  onRequestDeleteProject: (id: string) => void;
  tagMenu: { id: string; x: number; y: number } | null;
  onSetTagMenu: (menu: { id: string; x: number; y: number } | null) => void;
  deletingTag: { id: string; label: string; count: number } | null;
  onSetDeletingTag: (target: { id: string; label: string; count: number } | null) => void;
  onRequestDeleteTag: (id: string) => void;
  onSetEditingTagId: (id: string | null) => void;
  onSetActiveList: (id: ListId) => void;
  onSetActiveTab: (tab: NavTab) => void;
  onOpenSyncSettings: () => void;
  onUpsertTag: (name: string, colorHex: string | null, id?: string) => Promise<string>;
  onUpsertProject: (name: string, colorHex: string, id?: string, placement?: ProjectPlacement) => Promise<string>;
  onDeleteProject: (id: string) => Promise<void>;
  onDeleteTag: (id: string) => Promise<void>;
  onReportError: (error: unknown) => void;
  notice: string;
  onDismissNotice: () => void;
  update: ReleaseInfo | null;
  updateBusy: boolean;
  updateToast: string;
  onInstallUpdate: () => Promise<void>;
  onDismissUpdate: () => void;
  activeFocusSession: FocusSession | undefined;
  onReminderFocus: (taskId: string) => void;
}

export function ShellOverlays({
  inDemoShell,
  isMobile,
  connected,
  syncMode,
  activeTab,
  mobileMoreOpen,
  activeList,
  activeTagLabel,
  authServer,
  onCloseAuth,
  mobileDrawerOpen,
  onCloseMobileDrawer,
  userName,
  userAvatar,
  isCustomAvatar,
  today,
  todayCount,
  next7Count,
  inboxCount,
  abandonedCount,
  openTasks,
  records,
  filters,
  customLists,
  projects,
  tagItems,
  tagDialogOpen,
  onSetTagDialogOpen,
  editingTag,
  onCloseEditingTag,
  projectDialog,
  editingProject,
  excludedFolderIds,
  onSetProjectDialog,
  projectMenu,
  onSetProjectMenu,
  deletingProject,
  onSetDeletingProject,
  onRequestDeleteProject,
  tagMenu,
  onSetTagMenu,
  deletingTag,
  onSetDeletingTag,
  onRequestDeleteTag,
  onSetEditingTagId,
  onSetActiveList,
  onSetActiveTab,
  onOpenSyncSettings,
  onUpsertTag,
  onUpsertProject,
  onDeleteProject,
  onDeleteTag,
  onReportError,
  notice,
  onDismissNotice,
  update,
  updateBusy,
  updateToast,
  onInstallUpdate,
  onDismissUpdate,
  activeFocusSession,
  onReminderFocus,
}: ShellOverlaysProps) {
  const { t } = useI18n();
  const projectBackdrop = useBackdropDismiss(Boolean(projectMenu), () => onSetProjectMenu(null));
  const tagBackdrop = useBackdropDismiss(Boolean(tagMenu), () => onSetTagMenu(null));

  return (
    <>
      {authServer !== null && <AuthView serverUrl={authServer} onClose={onCloseAuth} onAuthenticated={onCloseAuth} />}
      {isMobile && (
        <MobileNavDrawer
          open={mobileDrawerOpen}
          onClose={onCloseMobileDrawer}
          userName={userName}
          avatarUrl={userAvatar}
          avatarCustom={isCustomAvatar}
          onOpenSettings={() => onSetActiveTab('settings')}
          smartItems={[
            { id: 'today', label: t('app.lists.today'), icon: SunMedium, count: todayCount },
            { id: 'next7', label: t('app.lists.next7'), icon: CalendarDays, count: next7Count },
            { id: 'inbox', label: t('app.lists.inbox'), icon: Inbox, count: inboxCount },
            { id: 'filter', label: t('app.lists.filter'), icon: Filter, count: openTasks.filter((task) => task.priority === 'high').length },
            ...filters.map((filter) => ({
              id: filter.id,
              label: filter.name,
              icon: Filter,
              count: records.filter((record) => record.status === 'todo' && matchSmartFilter(record, filter.query, today)).length,
            })),
          ]}
          tags={tagItems}
          projects={customLists.map((list) => ({ id: list.id, name: list.name, color: list.color, count: openTasks.filter((task) => task.listId === list.id).length }))}
          abandonedCount={abandonedCount}
          activeList={activeList}
          activeTagLabel={activeTab === 'tasks' ? activeTagLabel : undefined}
          onSelectList={(id) => {
            onSetActiveList(id);
            onSetActiveTab('tasks');
          }}
          onAddTag={() => onSetTagDialogOpen(true)}
          onAddProject={() => onSetProjectDialog({})}
          suiteSwitcher={<SuiteSwitcher variant="inline" connected={connected && !inDemoShell} onOpenSync={onOpenSyncSettings} onNavigate={onCloseMobileDrawer} />}
        />
      )}
      <AddTagDialog
        open={tagDialogOpen}
        onClose={() => onSetTagDialogOpen(false)}
        onSave={async (name, color) => {
          const id = await onUpsertTag(name, color);
          void id;
        }}
      />
      <AddTagDialog
        open={Boolean(editingTag)}
        onClose={onCloseEditingTag}
        initial={editingTag ? { name: tagLabel(editingTag.name), color: editingTag.colorHex } : undefined}
        onSave={async (name, color) => {
          if (!editingTag) return;
          await onUpsertTag(name, color, editingTag.id);
          if (activeList === `tag:${tagLabel(editingTag.name)}`) onSetActiveList(`tag:${tagLabel(name)}`);
        }}
      />
      <ProjectFormDialog
        open={projectDialog !== null}
        key={projectDialog?.id ?? 'new'}
        onClose={() => onSetProjectDialog(null)}
        initial={editingProject ? { ...editingProject, color: editingProject.colorHex } : undefined}
        folders={isDemoMode() ? projects.filter((project) => project.isFolder && !excludedFolderIds?.has(project.id)) : undefined}
        onSave={async (name, color, placement) => {
          const id = await onUpsertProject(name, color, editingProject?.id, placement);
          if (!editingProject) {
            onSetActiveList(id);
            onSetActiveTab('tasks');
          }
        }}
      />
      {projectMenu && (
        <>
          <div className="fixed inset-0 z-[60]" aria-hidden="true" {...projectBackdrop} onContextMenu={(event) => { event.preventDefault(); onSetProjectMenu(null); }} />
          <div
            role="menu"
            className="fixed z-[61] min-w-[132px] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-1 shadow-lg"
            style={{ left: Math.max(8, Math.min(projectMenu.x, window.innerWidth - 148)), top: Math.max(8, Math.min(projectMenu.y, window.innerHeight - 96)) }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSetProjectDialog({ id: projectMenu.id });
                onSetProjectMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />{t('app.lists.edit')}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRequestDeleteProject(projectMenu.id);
                onSetProjectMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--priority-high)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />{t('app.lists.delete')}
            </button>
          </div>
        </>
      )}
      <HalfSheet open={deletingProject !== null} onDismiss={() => onSetDeletingProject(null)} title={t('app.lists.delete')} placement="bottom">
        {deletingProject && (
          <div className="px-5 pt-2 pb-5 space-y-4">
            <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">{t('app.lists.delete')}</h2>
            <p className="text-13 leading-relaxed text-[#585C66] dark:text-[#B4B0A8]">{t('app.lists.deleteDescription', { name: deletingProject.name, count: deletingProject.count })}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-sheet-autofocus
                onClick={() => onSetDeletingProject(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors"
              >
                {t('app.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = deletingProject;
                  void onDeleteProject(target.id).then(() => {
                    if (activeList === target.id) onSetActiveList('inbox');
                    onSetDeletingProject(null);
                  }).catch(onReportError);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[color:var(--priority-high)] text-white text-xs font-medium hover:opacity-90 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--priority-high)_40%,transparent)] active:scale-[0.97] transition-all"
              >
                {t('app.confirmDelete')}
              </button>
            </div>
          </div>
        )}
      </HalfSheet>
      {tagMenu && (
        <>
          <div className="fixed inset-0 z-[60]" aria-hidden="true" {...tagBackdrop} onContextMenu={(event) => { event.preventDefault(); onSetTagMenu(null); }} />
          <div
            role="menu"
            className="fixed z-[61] min-w-[132px] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-1 shadow-lg"
            style={{ left: Math.max(8, Math.min(tagMenu.x, window.innerWidth - 148)), top: Math.max(8, Math.min(tagMenu.y, window.innerHeight - 96)) }}
          >
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSetEditingTagId(tagMenu.id);
                onSetTagMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors"
            >
              <Pencil className="w-3.5 h-3.5" />{t('app.tags.edit')}
            </button>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onRequestDeleteTag(tagMenu.id);
                onSetTagMenu(null);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--priority-high)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />{t('app.tags.delete')}
            </button>
          </div>
        </>
      )}
      <HalfSheet open={deletingTag !== null} onDismiss={() => onSetDeletingTag(null)} title={t('app.tags.delete')} placement="bottom">
        {deletingTag && (
          <div className="px-5 pt-2 pb-5 space-y-4">
            <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">{t('app.tags.delete')}</h2>
            <p className="text-13 leading-relaxed text-[#585C66] dark:text-[#B4B0A8]">{t('app.tags.deleteDescription', { name: deletingTag.label.replace(/^#+/, ''), count: deletingTag.count })}</p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                data-sheet-autofocus
                onClick={() => onSetDeletingTag(null)}
                className="px-3.5 py-1.5 rounded-lg text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--accent)_30%,transparent)] transition-colors"
              >
                {t('app.cancel')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const target = deletingTag;
                  void onDeleteTag(target.id).then(() => {
                    if (activeList === `tag:${target.label}`) onSetActiveList('today');
                    onSetDeletingTag(null);
                  }).catch(onReportError);
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[color:var(--priority-high)] text-white text-xs font-medium hover:opacity-90 outline-none focus:outline-none focus-visible:ring-2 focus-visible:ring-[color:color-mix(in_srgb,var(--priority-high)_40%,transparent)] active:scale-[0.97] transition-all"
              >
                {t('app.confirmDelete')}
              </button>
            </div>
          </div>
        )}
      </HalfSheet>
      {notice && (
        <div role="alert" className="fixed z-[75] top-3 right-4 max-w-[calc(100%-2rem)] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-3 py-2 text-xs text-[color:var(--priority-high)] shadow-sm flex items-center gap-2">
          <span className="min-w-0 break-words line-clamp-2">{notice}</span>
          <button type="button" aria-label={t('app.notice.dismiss')} className="shrink-0" onClick={onDismissNotice}><X className="w-4 h-4" /></button>
        </div>
      )}
      {updateToast && (
        <div role="status" className={`fixed z-[75] right-4 max-w-[calc(100%-2rem)] rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-3.5 py-2 text-xs text-[color:var(--text-primary)] shadow-[var(--card-shadow)] animate-fade-in ${isMobile ? 'bottom-52' : 'bottom-44'}`}>
          {updateToast}
        </div>
      )}
      {isTauri() && <DesktopUpdatePill syncMode={syncMode} />}
      {update && (
        <div role="dialog" aria-label={t('app.update.available')} className={`fixed z-[70] right-4 w-[min(22rem,calc(100%-2rem))] rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-4 shadow-[var(--card-shadow)] animate-fade-in ${isMobile ? 'bottom-20' : 'bottom-5'}`}>
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold text-[color:var(--text-primary)]">{t('app.update.availableVersion', { version: update.version.replace(/^v/i, '') })}</div>
              {update.notes && <p className="mt-1 text-xs leading-relaxed text-[color:var(--text-secondary)] whitespace-pre-line line-clamp-4">{update.notes}</p>}
            </div>
            {!update.force && (
              <button
                type="button"
                aria-label={t('app.close')}
                className="shrink-0 p-0.5 rounded-md text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] transition-colors"
                onClick={onDismissUpdate}
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          {update.force && <p className="mt-2 text-xs leading-relaxed text-[color:var(--text-secondary)]">{t('app.update.forceNote')}</p>}
          <div className="mt-3 flex items-center gap-2">
            <button
              type="button"
              className="px-3.5 py-1.5 rounded-lg bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 active:scale-[0.97] transition-all disabled:opacity-40 disabled:cursor-not-allowed"
              disabled={updateBusy}
              onClick={() => void onInstallUpdate()}
            >
              {updateBusy ? t('app.update.installing') : t('app.update.download')}
            </button>
            {update.force ? (
              <button
                type="button"
                className="px-3.5 py-1.5 rounded-lg border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)]"
                onClick={onOpenSyncSettings}
              >
                {t('app.update.offlineOptions')}
              </button>
            ) : (
              <button
                type="button"
                className="px-3.5 py-1.5 rounded-lg border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] active:scale-[0.97] transition-all"
                onClick={onDismissUpdate}
              >
                {t('app.update.later')}
              </button>
            )}
          </div>
        </div>
      )}
      <VersionHintBanner bottomClass={isMobile ? 'bottom-20' : 'bottom-5'} />
      <AnimatePresence>
        {activeFocusSession && (activeTab !== 'focus' || mobileMoreOpen) && (
          <FloatingFocusPill key={activeFocusSession.id} session={activeFocusSession} onReturn={() => onSetActiveTab('focus')} />
        )}
      </AnimatePresence>
      {!isTauri() && <ReminderLayer onFocus={onReminderFocus} />}
    </>
  );
}
