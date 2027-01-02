import { useI18n } from '../i18n';
import { type ComponentType, type ReactNode } from 'react';
import { Ban, Moon, Plus, Settings2, Sun } from 'lucide-react';
import type { ListId, NavTab } from '../types';
import { ModalDialog } from './ModalDialog';

export interface DrawerSmartItem { id: ListId; label: string; count: number; icon: ComponentType<{ className?: string }> }
export interface DrawerTag { id: string; label: string; color: string | null; count: number }
export interface DrawerProject { id: string; name: string; color: string; count: number }
export interface DrawerNavViewItem { id: NavTab; label: string; icon: ComponentType<{ className?: string }>; badge?: string; badgeTone?: 'default' | 'warning' }

export interface MobileNavSyncConflictAction {
  label: string;
  actionLabel: string;
  onResolve: () => void;
}

export interface MobileNavContentProps {
  smartItems: DrawerSmartItem[];
  tags: DrawerTag[];
  projects: DrawerProject[];
  abandonedCount: number;
  activeList: ListId;
  activeTagLabel?: string;
  onSelectList: (id: ListId) => void;
  onAddTag: () => void;
  onAddProject: () => void;
  navItems?: DrawerNavViewItem[];
  syncConflictAction?: MobileNavSyncConflictAction;
  activeTab?: NavTab;
  onSelectNav?: (tab: NavTab) => void;
  onNewTask?: () => void;
  isDark?: boolean;
  onToggleDark?: () => void;
  suiteSwitcher?: ReactNode;
  variant?: 'drawer' | 'page';
}

interface Props extends Omit<MobileNavContentProps, 'variant'> {
  open: boolean;
  onClose: () => void;
  userName: string;
  avatarUrl: string;
  avatarCustom: boolean;
  onOpenSettings: () => void;
}

const row = (active: boolean) => `w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-14-5 fv-focus-ring active:scale-[0.99] transition-colors ${active ? 'bg-[color:color-mix(in_srgb,var(--accent)_10%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_15%,transparent)] text-[color:var(--accent)] font-medium' : 'text-[color:var(--text-primary)]'}`;
const count = 'text-xs tabular-nums text-[color:var(--text-muted)] shrink-0';
const divider = 'my-2 border-t border-[color:var(--border-hairline)]';

function SectionTitle({ title, onAdd, label }: { title: string; onAdd?: () => void; label?: string }) {
  return (
    <div className="flex items-center justify-between px-3 pt-2 pb-1 text-12 font-medium text-[color:var(--text-muted)]">
      <span>{title}</span>
      {onAdd && <button type="button" onClick={onAdd} aria-label={label} className="grid size-7 place-items-center rounded-lg fv-focus-ring active:bg-[color:var(--surface-hover)]"><Plus className="w-4 h-4" /></button>}
    </div>
  );
}

/** Unified mobile navigation hierarchy shared by the More tab and the Tasks slide-out drawer. */
export function MobileNavContent({
  smartItems, tags, projects, abandonedCount, activeList, activeTagLabel, onSelectList, onAddTag, onAddProject,
  navItems = [], syncConflictAction, activeTab, onSelectNav, onNewTask, isDark = false, onToggleDark, suiteSwitcher, variant = 'drawer',
}: MobileNavContentProps) {
  const { t } = useI18n();
  const isPage = variant === 'page';
  const card = isPage ? 'rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] p-1.5' : '';
  return (
    <div className={isPage ? 'space-y-4' : ''}>
      {(onNewTask || onToggleDark) && (
        <div className={isPage ? 'rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] divide-y divide-[color:var(--border-hairline)]' : 'mb-1'}>
          {onNewTask && (
            <button type="button" onClick={onNewTask}
              className={isPage ? 'w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)] fv-focus-ring rounded-t-2xl' : row(false)}>
              <span className="flex items-center gap-3"><Plus className="w-4 h-4 text-[color:var(--accent)]" /><span>{t('tasks.newTask')}</span></span>
            </button>
          )}
          {onToggleDark && (
            <button type="button" onClick={onToggleDark}
              className={isPage ? 'w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)] fv-focus-ring rounded-b-2xl' : row(false)}>
              <span className="flex items-center gap-3">
                {isDark ? <Sun className="w-4 h-4 text-[#F59E0B]" /> : <Moon className="w-4 h-4 text-[color:var(--accent)]" />}
                <span>{isDark ? t('app.theme.toLight') : t('app.theme.toDark')}</span>
              </span>
              <span className="text-xs text-[color:var(--text-muted)]">{isDark ? t('app.theme.dark') : t('app.theme.light')}</span>
            </button>
          )}
        </div>
      )}

      {((navItems.length > 0 && onSelectNav) || syncConflictAction) && (
        <div className={isPage ? 'rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] divide-y divide-[color:var(--border-hairline)]' : ''}>
          {onSelectNav && navItems.map(({ id, label, icon: Icon, badge, badgeTone }) => (
            <button key={id} type="button" onClick={() => onSelectNav(id)}
              className={isPage ? 'w-full px-4 py-3.5 flex items-center justify-between text-sm text-[color:var(--text-primary)] fv-focus-ring first:rounded-t-2xl last:rounded-b-2xl' : row(activeTab === id)}>
              <span className="flex items-center gap-3 min-w-0">
                <Icon className="w-4 h-4 shrink-0 text-[color:var(--accent)]" />
                <span className="truncate">{label}</span>
              </span>
              {badge && <span className={`text-xs shrink-0 ${badgeTone === 'warning' ? 'font-medium text-[#C87D2F]' : 'text-[color:var(--text-muted)]'}`}>{badge}</span>}
            </button>
          ))}
          {syncConflictAction && (
            <button
              type="button"
              onClick={syncConflictAction.onResolve}
              className={isPage
                ? 'w-full px-4 py-3.5 flex items-center justify-between text-sm font-medium text-[#C87D2F] fv-focus-ring first:rounded-t-2xl last:rounded-b-2xl'
                : 'w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-14-5 font-medium text-[#C87D2F] fv-focus-ring active:scale-[0.99] transition-colors'}
            >
              <span className="truncate">{syncConflictAction.label}</span>
              <span className="text-xs shrink-0">{syncConflictAction.actionLabel}</span>
            </button>
          )}
        </div>
      )}

      <div className={card}>
        {isPage && <SectionTitle title={t('app.lists.smart')} />}
        {smartItems.map(({ id, label, count: n, icon: Icon }) => (
          <button key={String(id)} type="button" onClick={() => onSelectList(id)} className={row(!activeTagLabel && activeList === id)}>
            <span className="flex items-center gap-3 min-w-0"><Icon className="w-[calc(18*var(--u))] h-[calc(18*var(--u))] shrink-0" /><span className="truncate">{label}</span></span>
            <span className={count}>{n}</span>
          </button>
        ))}
        {!isPage && <div className={divider} />}
        {isPage && <div className="my-1 border-t border-[color:var(--border-hairline)]" />}
        <button type="button" onClick={() => onSelectList('abandoned')} className={row(!activeTagLabel && activeList === 'abandoned')}>
          <span className="flex items-center gap-3 min-w-0"><Ban className="w-[calc(18*var(--u))] h-[calc(18*var(--u))] shrink-0" /><span>{t('views.nav.abandoned')}</span></span>
          <span className={count}>{abandonedCount}</span>
        </button>
      </div>

      <div className={card}>
        <SectionTitle title={t('views.nav.myLists')} onAdd={onAddProject} label={t('views.nav.addList')} />
        {projects.map((project) => (
          <button key={project.id} type="button" onClick={() => onSelectList(project.id)} className={row(!activeTagLabel && activeList === project.id)}>
            <span className="flex items-center gap-3 min-w-0"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: project.color }} /><span className="truncate">{project.name}</span></span>
            <span className={count}>{project.count}</span>
          </button>
        ))}
        {projects.length === 0 && <div className="px-3 py-1.5 text-xs text-[color:var(--text-muted)]">{t('views.nav.noLists')}</div>}
      </div>

      {!isPage && <div className={divider} />}

      <div className={card}>
        <SectionTitle title={t('views.nav.tags')} onAdd={onAddTag} label={t('views.nav.addTag')} />
        {tags.map((tag) => (
          <button key={tag.id} type="button" onClick={() => onSelectList(`tag:${tag.label}`)} className={row(activeTagLabel === tag.label)}>
            <span className="flex items-center gap-3 min-w-0"><span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: tag.color ?? '#8F959E' }} /><span className="truncate">{tag.label.replace(/^#/, '')}</span></span>
            <span className={count}>{tag.count}</span>
          </button>
        ))}
        {tags.length === 0 && <div className="px-3 py-1.5 text-xs text-[color:var(--text-muted)]">{t('views.nav.noTags')}</div>}
      </div>

      {suiteSwitcher && (
        <div className={isPage ? '' : 'mt-4 border-t border-[color:var(--border-hairline)] px-1 pt-4'}>{suiteSwitcher}</div>
      )}
    </div>
  );
}

export function MobileNavDrawer({
  open, onClose, userName, avatarUrl, avatarCustom, onOpenSettings,
  smartItems, tags, projects, abandonedCount, activeList, activeTagLabel, onSelectList, onAddTag, onAddProject,
  navItems, syncConflictAction, activeTab, onSelectNav, onNewTask, isDark, onToggleDark, suiteSwitcher,
}: Props) {
  const { t } = useI18n();
  const pick = (id: ListId) => { onSelectList(id); onClose(); };
  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      as="aside"
      label={t('views.nav.menu')}
      overlayClassName={`fixed inset-0 z-[50] ${open ? '' : 'pointer-events-none'}`}
      backdropClassName={`absolute inset-0 bg-[color:color-mix(in_srgb,var(--text-primary)_40%,transparent)] backdrop-blur-[2px] transition-opacity duration-200 ${open ? 'opacity-100' : 'opacity-0'}`}
      panelClassName={`absolute inset-y-0 left-0 w-[82%] max-w-[320px] flex flex-col bg-[color:var(--surface)] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] transition-[transform,translate,visibility] duration-250 ease-out ${open ? 'translate-x-0 shadow-2xl visible' : '-translate-x-full shadow-none invisible'}`}
    >
        <div className="flex items-center gap-3 px-4 pt-4 pb-3">
          <div className="w-10 h-10 rounded-full overflow-hidden ring-1 ring-[color:var(--border-hairline)] shrink-0">
            <img src={avatarUrl} alt="" className={`w-full h-full object-cover ${avatarCustom ? '' : 'scale-[1.22] object-[42%_30%]'}`} />
          </div>
          <div className="flex-1 min-w-0 text-15 font-semibold text-[color:var(--text-primary)] truncate">{userName}</div>
          <button type="button" onClick={() => { onOpenSettings(); onClose(); }} aria-label={t('views.nav.settings')} className="grid size-9 place-items-center rounded-xl text-[color:var(--text-secondary)] fv-focus-ring active:bg-[color:var(--surface-hover)]"><Settings2 className="w-[calc(18*var(--u))] h-[calc(18*var(--u))]" /></button>
        </div>
        <nav className="flex-1 min-h-0 overflow-y-auto px-2 pb-4 [scrollbar-width:none]">
          <MobileNavContent
            variant="drawer"
            smartItems={smartItems}
            tags={tags}
            projects={projects}
            abandonedCount={abandonedCount}
            activeList={activeList}
            activeTagLabel={activeTagLabel}
            onSelectList={pick}
            onAddTag={() => { onAddTag(); onClose(); }}
            onAddProject={() => { onAddProject(); onClose(); }}
            navItems={navItems}
            syncConflictAction={syncConflictAction ? {
              ...syncConflictAction,
              onResolve: () => { syncConflictAction.onResolve(); onClose(); },
            } : undefined}
            activeTab={activeTab}
            onSelectNav={onSelectNav ? (tab) => { onSelectNav(tab); onClose(); } : undefined}
            onNewTask={onNewTask ? () => { onNewTask(); onClose(); } : undefined}
            isDark={isDark}
            onToggleDark={onToggleDark}
            suiteSwitcher={suiteSwitcher}
          />
        </nav>
      </ModalDialog>
  );
}
