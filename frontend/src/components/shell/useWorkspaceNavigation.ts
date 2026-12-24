import { BarChart3, Calendar, CheckCircle2, Filter, Settings2, Sparkles, Timer } from 'lucide-react';
import { useEffect, useRef, useSyncExternalStore, type ComponentType } from 'react';
import { getMobileHistory, pushMobileHistory, subscribeNavigation } from '../../features/navigation/mobileHistory';
import { defaultNavPrefs, navLabels, pinnedInOrder, readLocalNavPrefs, resolveHome } from '../../features/navigation/navPrefs';
import { useNavPrefs } from '../../features/navigation/useNavPrefs';
import type { SectionId } from '../../features/settings/sections';
import type { MessageKey } from '../../i18n';
import { dispatchCloseTopOverlay } from '../../lib/useCloseTopOverlay';
import { subscribeAndroidBack } from '../../native/androidBridge';
import { isTauri, onDesktopTaskReminderOpen } from '../../native/tauriBridge';
import type { NavTab } from '../../types';

export interface RailNavItem {
  id: NavTab;
  labelKey: MessageKey;
  icon: ComponentType<{ className?: string }>;
}

export const railItems: RailNavItem[] = [
  { id: 'tasks', labelKey: 'app.nav.tasks', icon: CheckCircle2 },
  { id: 'calendar', labelKey: 'app.nav.calendar', icon: Calendar },
  { id: 'focus', labelKey: 'app.nav.focus', icon: Timer },
  { id: 'habits', labelKey: 'app.nav.habits', icon: Sparkles },
  { id: 'stats', labelKey: 'app.nav.stats', icon: BarChart3 },
  { id: 'filters', labelKey: 'app.nav.filters', icon: Filter },
  { id: 'settings', labelKey: 'app.nav.settings', icon: Settings2 },
];

declare global {
  interface Window {
    __dailyosHandleBack?: () => boolean;
  }
}

const getActiveTab = (): NavTab => railItems.find(({ id }) => id === window.location.hash.slice(2).split('/')[0])?.id ?? resolveHome(readLocalNavPrefs() ?? defaultNavPrefs);
const getSyncRoute = () => window.location.hash === '#/settings/sync';
export const backInHistory = () => window.history.back();

interface UseWorkspaceNavigationOptions {
  isMobile: boolean;
  onCloseProfileMenu: () => void;
  onSelectTaskFromReminder: (taskId: string) => void;
  onClearSelectedTask: () => void;
}

export function useWorkspaceNavigation({
  isMobile,
  onCloseProfileMenu,
  onSelectTaskFromReminder,
  onClearSelectedTask,
}: UseWorkspaceNavigationOptions) {
  const navPrefs = useNavPrefs();
  const activeTab = useSyncExternalStore<NavTab>(subscribeNavigation, getActiveTab, () => 'tasks');
  const mobileHistory = useSyncExternalStore(subscribeNavigation, getMobileHistory, () => null);
  const syncRoute = useSyncExternalStore(subscribeNavigation, getSyncRoute, () => false);
  const mobileMoreOpen = isMobile && mobileHistory?.page === 'more';
  const mobileSettings = isMobile && activeTab === 'settings' && !mobileMoreOpen;
  const settingsHasPreviousView = mobileHistory?.page === 'settings';
  const settingsSection = mobileHistory?.page === 'settings-detail' ? mobileHistory.section : syncRoute ? 'syncServer' : null;
  const isTaskWorkspace = activeTab === 'tasks' || activeTab === 'filters';

  useEffect(() => {
    if (!isTauri()) return;
    let active = true;
    const unlisten = onDesktopTaskReminderOpen((taskId) => {
      if (!active) return;
      window.location.hash = '/tasks';
      onSelectTaskFromReminder(taskId);
    }).catch((error: unknown) => console.error('DailyOS reminder navigation listener failed', error));
    return () => {
      active = false;
      void unlisten.then((stop) => stop?.());
    };
  }, [onSelectTaskFromReminder]);

  const setActiveTab = (tab: NavTab) => {
    onCloseProfileMenu();
    if (tab !== activeTab && activeTab === 'calendar') onClearSelectedTask();
    if (isMobile && tab === 'settings' && (tab !== activeTab || mobileMoreOpen)) {
      pushMobileHistory({ page: 'settings' }, '#/settings');
    } else if (mobileMoreOpen && tab === activeTab) {
      backInHistory();
    } else {
      window.location.hash = `/${tab}`;
    }
  };

  const openSyncSettings = () => {
    onCloseProfileMenu();
    if (isMobile && (activeTab !== 'settings' || mobileMoreOpen)) pushMobileHistory({ page: 'settings' }, '#/settings');
    pushMobileHistory({ page: 'settings-detail', section: 'syncServer' }, '#/settings/sync');
  };

  const openSettingsSection = (section: SectionId) => {
    pushMobileHistory({ page: 'settings-detail', section }, section === 'syncServer' ? '#/settings/sync' : '#/settings');
  };

  const backState = useRef<() => boolean>(() => false);
  backState.current = () => {
    if (dispatchCloseTopOverlay()) return true;
    if (mobileMoreOpen || (mobileSettings && (settingsSection || settingsHasPreviousView))) {
      backInHistory();
      return true;
    }
    if (activeTab === 'tasks') return false;
    setActiveTab('tasks');
    return true;
  };

  useEffect(() => {
    window.__dailyosHandleBack = () => backState.current();
    return () => {
      delete window.__dailyosHandleBack;
    };
  }, []);

  const handlesAndroidBack = mobileMoreOpen || mobileSettings;
  useEffect(() => {
    if (handlesAndroidBack) return subscribeAndroidBack(() => backState.current());
  }, [handlesAndroidBack]);

  const navItem = (id: NavTab) => railItems.find((item) => item.id === id)!;
  const activeTabItem = railItems.find((item) => item.id === activeTab);
  const mobileItems = pinnedInOrder(navPrefs).map((id) => ({ ...navItem(id), label: navLabels[id] }));
  const moreItems = navPrefs.order.filter((id) => !navPrefs.pinned.includes(id)).map(navItem);
  const railNav = navPrefs.order.map(navItem);
  const openMore = () => {
    if (!mobileMoreOpen) pushMobileHistory({ page: 'more' });
  };
  const isMoreTabActive = mobileMoreOpen || !mobileItems.some((item) => item.id === activeTab);

  return {
    activeTab,
    activeTabItem,
    mobileMoreOpen,
    settingsHasPreviousView,
    settingsSection,
    isTaskWorkspace,
    setActiveTab,
    openSyncSettings,
    openSettingsSection,
    mobileItems,
    moreItems,
    railNav,
    openMore,
    isMoreTabActive,
  };
}
