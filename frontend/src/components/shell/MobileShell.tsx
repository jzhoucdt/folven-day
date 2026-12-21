import { Moon, MoreHorizontal, Plus, Sun } from 'lucide-react';
import type { ReactNode } from 'react';
import { useI18n } from '../../i18n';
import type { CustomList, ListId, NavTab, Task } from '../../types';
import { SuiteSwitcher } from '../SuiteSwitcher';
import type { RailNavItem } from './useWorkspaceNavigation';

interface MobileShellProps {
  inDemoShell: boolean;
  connected: boolean;
  isDark: boolean;
  activeTab: NavTab;
  mobileMoreOpen: boolean;
  isMoreTabActive: boolean;
  mobileItems: (RailNavItem & { label: string })[];
  moreItems: RailNavItem[];
  userAvatar: string;
  isCustomAvatar: boolean;
  greeting: { headline: string; subtitle: string };
  syncLabel: string;
  customLists: CustomList[];
  tasks: Task[];
  workspaceView: ReactNode;
  onSetActiveTab: (tab: NavTab) => void;
  onSetActiveList: (id: ListId) => void;
  onToggleDark: () => void;
  onOpenMore: () => void;
  onOpenSyncSettings: () => void;
  onRequestTask: () => void;
}

export function MobileShell({
  inDemoShell,
  connected,
  isDark,
  activeTab,
  mobileMoreOpen,
  isMoreTabActive,
  mobileItems,
  moreItems,
  userAvatar,
  isCustomAvatar,
  greeting,
  syncLabel,
  customLists,
  tasks,
  workspaceView,
  onSetActiveTab,
  onSetActiveList,
  onToggleDark,
  onOpenMore,
  onOpenSyncSettings,
  onRequestTask,
}: MobileShellProps) {
  const { t } = useI18n();

  return (
    <div className="flex-1 w-full flex flex-col min-h-0 relative overflow-hidden bg-[color:var(--canvas)] pt-[env(safe-area-inset-top)]">
      <main id="workspace" tabIndex={-1} className="flex flex-1 min-h-0 min-w-0 overflow-hidden">
        {mobileMoreOpen ? (
          <div className="flex-1 overflow-y-auto px-4 pt-3 pb-24 space-y-5 animate-fade-in">
            <button type="button" onClick={() => onSetActiveTab('settings')} className="flex items-center gap-3.5 text-left">
              <div className="w-12 h-12 rounded-full overflow-hidden ring-1 ring-[color:var(--border-hairline)] shrink-0">
                <img src={userAvatar} alt="" className={`w-full h-full object-cover ${isCustomAvatar ? '' : 'scale-[1.22] object-[42%_30%]'}`} />
              </div>
              <div className="min-w-0">
                <h1 className="text-19 font-semibold text-[color:var(--text-primary)] truncate">{greeting.headline}</h1>
                <p className="text-xs text-[color:var(--text-secondary)] mt-0.5 truncate">{greeting.subtitle}</p>
              </div>
            </button>
            <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] divide-y divide-[color:var(--border-hairline)]">
              <button type="button" onClick={onRequestTask} className="w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)]">
                <span className="flex items-center gap-3"><Plus className="w-4 h-4 text-[color:var(--accent)]" /><span>{t('tasks.newTask')}</span></span>
              </button>
              <button type="button" onClick={onToggleDark} className="w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)]">
                <span className="flex items-center gap-3">{isDark ? <Sun className="w-4 h-4 text-[#F59E0B]" /> : <Moon className="w-4 h-4 text-[color:var(--accent)]" />}<span>{isDark ? t('app.theme.toLight') : t('app.theme.toDark')}</span></span>
                <span className="text-xs text-[color:var(--text-muted)]">{isDark ? t('app.theme.dark') : t('app.theme.light')}</span>
              </button>
            </div>
            {customLists.length > 0 && (
              <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] p-4 space-y-2.5">
                <div className="text-xs font-semibold text-[color:var(--text-secondary)]">{t('app.lists.custom')}</div>
                {customLists.map((list) => (
                  <button
                    key={list.id}
                    type="button"
                    onClick={() => {
                      onSetActiveList(list.id);
                      onSetActiveTab('tasks');
                    }}
                    className="w-full py-2 flex items-center justify-between text-sm text-[color:var(--text-primary)]"
                  >
                    <span className="flex items-center gap-2.5"><span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: list.color }} />{list.name}</span>
                    <span className="text-xs text-[color:var(--text-muted)] tabular-nums">{tasks.filter((task) => task.listId === list.id && !task.completed).length}</span>
                  </button>
                ))}
              </div>
            )}
            <div className="rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] divide-y divide-[color:var(--border-hairline)]">
              {moreItems.map(({ id, labelKey, icon: Icon }) => (
                <button key={id} type="button" onClick={() => onSetActiveTab(id)} className="w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)]">
                  <span className="flex items-center gap-3"><Icon className="w-4 h-4 text-[color:var(--accent)]" />{t(labelKey)}</span>
                  {id === 'settings' && <span className="text-xs text-[color:var(--text-muted)]">{syncLabel}</span>}
                </button>
              ))}
            </div>
            <SuiteSwitcher variant="inline" connected={connected && !inDemoShell} onOpenSync={onOpenSyncSettings} />
          </div>
        ) : workspaceView}
      </main>
      {activeTab === 'calendar' && !mobileMoreOpen && (
        <button
          type="button"
          onClick={onRequestTask}
          aria-label={t('app.nav.quickTask')}
          className="absolute right-4 bottom-[calc(4.7rem+env(safe-area-inset-bottom))] z-20 w-11 h-11 rounded-2xl bg-[color:var(--accent)] text-[color:var(--on-accent)] shadow-lg flex items-center justify-center hover:scale-105 active:scale-95 transition-transform"
        >
          <Plus className="w-5 h-5" />
        </button>
      )}
      <nav
        aria-label={t('app.nav.mobile')}
        className="absolute bottom-0 left-0 right-0 h-[calc(3.75rem+env(safe-area-inset-bottom))] pb-[env(safe-area-inset-bottom)] z-20 bg-[color:color-mix(in_srgb,var(--surface)_92%,transparent)] backdrop-blur-md border-t border-[color:var(--border-hairline)] grid items-center px-1"
        style={{ gridTemplateColumns: `repeat(${mobileItems.length + 1}, minmax(0, 1fr))` }}
      >
        {mobileItems.map(({ id, label, icon: Icon }) => {
          const active = !mobileMoreOpen && activeTab === id;
          return (
            <button
              key={id}
              type="button"
              aria-current={active ? 'page' : undefined}
              onClick={() => onSetActiveTab(id)}
              className={`flex flex-col items-center justify-center h-full gap-1 active:scale-[0.97] transition-all ${active ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'}`}
            >
              <Icon className="w-[calc(19*var(--u))] h-[calc(19*var(--u))]" /><span className="text-11 font-medium whitespace-nowrap">{label}</span>
            </button>
          );
        })}
        <button
          type="button"
          onClick={onOpenMore}
          aria-expanded={mobileMoreOpen}
          className={`flex flex-col items-center justify-center h-full gap-1 active:scale-[0.97] transition-all ${isMoreTabActive ? 'text-[color:var(--accent)]' : 'text-[color:var(--text-muted)]'}`}
        >
          <MoreHorizontal className="w-[calc(19*var(--u))] h-[calc(19*var(--u))]" /><span className="text-11 font-medium whitespace-nowrap">{t('app.nav.more')}</span>
        </button>
      </nav>
    </div>
  );
}
