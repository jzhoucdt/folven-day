import type { CalendarBlock, calendarDay } from '../../features/calendar/calendarData';
import type { CompletionUndo } from '../../features/calendar/completionToggle';
import type { useI18n } from '../../i18n';
import type { CustomList, Task } from '../../types';
import type { DateTimeRangeValue } from '../DateTimeRangeSheet';

export type CalendarDay = ReturnType<typeof calendarDay>;

export type CalendarViewMode = 'year' | 'month' | 'multiWeek' | 'week' | 'multiDay' | 'day' | 'agenda' | 'timeline';

export interface CalendarViewProps {
  isDark: boolean;
  isMobile?: boolean;
  onCreateTask: (value: DateTimeRangeValue) => void;
  customLists?: CustomList[];
  onAddTask?: (task: Omit<Task, 'id'>, schedule?: DateTimeRangeValue) => void | Promise<void>;
  availableTags?: { id: string; label: string; color: string | null }[];
  onUpsertTag?: (name: string, colorHex: string | null) => Promise<string>;
  onOpenTask: (id: string) => void;
  /** 恢复已放弃任务（回到 todo）；由幽灵层热点浮层、chip 清单与议程条目调用。 */
  onRestoreTask?: (id: string) => void;
  /** 时间轴卡片左上角一键勾选完成 / 撤销完成；缺省时按钮不可点。 */
  onToggleTask?: (id: string, completed: boolean) => void | Promise<void>;
}

export type CompletionUndoState = CompletionUndo & { undo: () => Promise<void> };

export type GhostPop = { kind: 'dense-list'; items: CalendarBlock[]; x: number; y: number };

export interface MonthCellEvent {
  id: string;
  title: string;
  color: string;
  opacity: number;
  completed: boolean;
}

export interface MonthCell extends CalendarDay {
  dayNum: number;
  festival: string | undefined;
  isCurrentMonth: boolean;
  events: MonthCellEvent[];
}

export const getViewItems = (t: ReturnType<typeof useI18n>['t']): { id: CalendarViewMode; label: string; shortLabel: string }[] => [
  { id: 'year', label: t('calendar.yearView'), shortLabel: t('calendar.year') },
  { id: 'month', label: t('calendar.monthView'), shortLabel: t('calendar.month') },
  { id: 'multiWeek', label: t('calendar.multiWeekView'), shortLabel: t('calendar.multiWeek') },
  { id: 'week', label: t('calendar.weekView'), shortLabel: t('calendar.week') },
  { id: 'multiDay', label: t('calendar.multiDayView'), shortLabel: t('calendar.multiDay') },
  { id: 'day', label: t('calendar.dayView'), shortLabel: t('calendar.day') },
  { id: 'agenda', label: t('calendar.agendaView'), shortLabel: t('calendar.agenda') },
  { id: 'timeline', label: t('calendar.timeline'), shortLabel: t('calendar.timeline') },
];

export const SLIDE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

/** 已放弃幽灵块的静态斜纹：纯 background-image，不用 filter/backdrop-filter（Android WebView 掉帧）。 */
export const GHOST_STRIPES = 'repeating-linear-gradient(135deg, transparent 0 6px, rgba(143,149,158,0.10) 6px 7px)';

/** Single exit path for page-slide state: cancel running Web Animations and drop inline transform/transition so nothing stale overrides the next animation. */
export const resetSlide = (el: HTMLElement | null) => {
  if (!el) return;
  el.getAnimations?.().forEach((animation) => animation.cancel());
  el.style.transition = '';
  el.style.transform = '';
};
