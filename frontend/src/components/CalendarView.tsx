import { formatDate, formatMonthYear, formatWeekday, useI18n } from '../i18n';
import { lunarDay } from '../utils/viewData';
import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { motion, useReducedMotion } from 'motion/react';
import {
  Ban,
  Calendar as CalendarIcon,
  CalendarCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  GripVertical,
  Maximize2,
  List,
  Palette,
  Plus,
  Tag,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { DEFAULT_CALENDAR_OPACITY, getBlockTextColors, morandiColors, NEUTRAL_TASK_COLOR, resolveTagColor } from '../utils/colorUtils';
import { formatDuration } from '../utils/calendarLayout';
import { calendarDay, calendarOffset, calendarYear, lunarYearMonth, useCalendarData, weekStart, type CalendarBlock } from '../features/calendar/calendarData';
import { useShowChineseCalendar } from '../features/calendar/lunarPreference';
import { CALENDAR_COLOR_THEMES, calendarEventStyle } from '../features/calendar/calendarPalettes';
import { clockTime, foldBarHeight, layoutDenseBlocks, snapStep, ZERO_DURATION_MIN_HEIGHT } from '../features/calendar/timeline';
import { checkButtonShape, createCompletionUndo, undoRemainingMs, type CompletionUndo } from '../features/calendar/completionToggle';
import { haptics } from '../lib/haptics';
import { createWheelPageState, wheelPageStep } from '../features/calendar/wheelPaging';
import { getCalendarWheelDirection } from '../features/calendar/wheelDirection';
import {
  MAX_HOUR_HEIGHT, MIN_HOUR_HEIGHT, useCalendarTimeline,
} from '../features/calendar/useCalendarTimeline';
import { describeError, updatePreferences, upsertEntity } from '../runtime';
import type { WeekColorMode } from '../types/domain';
import type { CustomList, Task } from '../types';
import { ActionMenu } from './ActionMenu';
import { CalendarQuickCreate } from './CalendarQuickCreate';
import { FormField } from './ui/FormField';
import { TaskPinIndicator } from './TaskPin';
import { AgendaView } from '../features/calendar/AgendaView';
import { TimelineGanttView } from '../features/calendar/TimelineGanttView';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import '../features/calendar/calendar-events.css';

export type CalendarViewMode = 'year' | 'month' | 'multiWeek' | 'week' | 'multiDay' | 'day' | 'agenda' | 'timeline';
interface CalendarViewProps {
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

const getViewItems = (t: ReturnType<typeof useI18n>['t']): { id: CalendarViewMode; label: string; shortLabel: string }[] => [
  { id: 'year', label: t('calendar.yearView'), shortLabel: t('calendar.year') },
  { id: 'month', label: t('calendar.monthView'), shortLabel: t('calendar.month') },
  { id: 'multiWeek', label: t('calendar.multiWeekView'), shortLabel: t('calendar.multiWeek') },
  { id: 'week', label: t('calendar.weekView'), shortLabel: t('calendar.week') },
  { id: 'multiDay', label: t('calendar.multiDayView'), shortLabel: t('calendar.multiDay') },
  { id: 'day', label: t('calendar.dayView'), shortLabel: t('calendar.day') },
  { id: 'agenda', label: t('calendar.agendaView'), shortLabel: t('calendar.agenda') },
  { id: 'timeline', label: t('calendar.timeline'), shortLabel: t('calendar.timeline') },
];

const PRIMARY_VIEW_IDS: readonly CalendarViewMode[] = ['day', 'week', 'month', 'agenda'];
const MORE_VIEW_IDS: readonly CalendarViewMode[] = ['multiDay', 'multiWeek', 'timeline', 'year'];

export function nextWholeHourRange(day: { dateObj: Date; dateStr: string }, now: Date): DateTimeRangeValue {
  const startHour = Math.min(23, now.getHours() + 1);
  const endHour = startHour + 1;
  let endDate: string | undefined;
  let endTime = clockTime(endHour * 60);
  if (endHour === 24) {
    const nextDay = new Date(day.dateObj);
    nextDay.setDate(nextDay.getDate() + 1);
    endDate = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(nextDay);
    endTime = '00:00';
  }
  return {
    date: day.dateStr,
    startTime: clockTime(startHour * 60),
    endTime,
    endDate,
    reminderOffsets: [],
    rrule: null,
  };
}

const SLIDE_EASING = 'cubic-bezier(0.22, 1, 0.36, 1)';

type CompletionUndoState = CompletionUndo & { undo: () => Promise<void> };

/** 完成后的 3 秒撤销条（与 TasksView 的 TaskUndoSnackbar 同款写法，本地复制以免改动列表页）。 */
function CompletionUndoSnackbar({ notice, onUndo }: { notice: CompletionUndoState; onUndo: () => void }) {
  const { t } = useI18n();
  const reducedMotion = useReducedMotion();
  const remaining = undoRemainingMs(notice, Date.now());
  return <motion.div role="status"
    className="relative pointer-events-auto overflow-hidden rounded-xl px-4 py-2.5 flex items-center gap-2 bg-[color:var(--text-primary)] text-[color:var(--canvas)] shadow-[var(--card-shadow)] text-xs"
    initial={reducedMotion ? false : { opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
    <span>{t('tasks.completed')}</span>
    <span aria-hidden="true">·</span>
    <button type="button" onClick={onUndo} aria-label={t('calendar.undoCompletion')} className="font-medium underline underline-offset-2 focus-visible:outline-[color:var(--canvas)]">{t('tasks.undo')}</button>
    <motion.span key={notice.expiresAt} aria-hidden="true"
      className="absolute inset-x-0 bottom-0 h-0.5 origin-left bg-[color:var(--canvas)] opacity-40"
      initial={{ scaleX: notice.duration ? remaining / notice.duration : 0 }} animate={{ scaleX: 0 }}
      transition={{ duration: remaining / 1000, ease: 'linear' }} />
  </motion.div>;
}

/** 已放弃幽灵块的静态斜纹：纯 background-image，不用 filter/backdrop-filter（Android WebView 掉帧）。 */
const GHOST_STRIPES = 'repeating-linear-gradient(135deg, transparent 0 6px, rgba(143,149,158,0.10) 6px 7px)';

type GhostPop = { kind: 'dense-list'; items: CalendarBlock[]; x: number; y: number };

/** Single exit path for page-slide state: cancel running Web Animations and drop inline transform/transition so nothing stale overrides the next animation. */
const resetSlide = (el: HTMLElement | null) => {
  if (!el) return;
  el.getAnimations?.().forEach((animation) => animation.cancel());
  el.style.transition = '';
  el.style.transform = '';
};

export const CalendarView: React.FC<CalendarViewProps> = ({ isDark, isMobile = false, onCreateTask, onOpenTask, onRestoreTask, onToggleTask, customLists = [], onAddTask, availableTags = [], onUpsertTag }) => {
  const { t, locale } = useI18n();
  const showChineseCalendar = useShowChineseCalendar();
  const viewItems = getViewItems(t);
  const maxMultiDays = isMobile ? 7 : 14;
  const minMultiDays = 2;
  const { byDay, abandonedByDay, tags, preferences } = useCalendarData();
  const [now, setNow] = useState(() => new Date());
  const todayOffset = calendarOffset(now);
  const [viewMode, setViewMode] = useState<CalendarViewMode>(() => (isMobile ? 'multiDay' : 'week'));
  const [multiDayCount, setMultiDayCount] = useState(3);
  const [multiDayDraft, setMultiDayDraft] = useState('3');
  const [multiWeekCount, setMultiWeekCount] = useState<2 | 3>(2);
  const [anchorOffset, setAnchorOffset] = useState(() => calendarOffset(new Date()));
  const [selectedMonthDate, setSelectedMonthDate] = useState(() => calendarDay(calendarOffset(new Date()), new Date()).dateStr);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [viewMenuSpace, setViewMenuSpace] = useState<number>();
  const [ghostPop, setGhostPop] = useState<GhostPop | null>(null);
  const [showStylePanel, setShowStylePanel] = useState(false);
  const [swipeToast, setSwipeToast] = useState<string | null>(null);
  const [notice, setNotice] = useState('');
  const [completionUndo, setCompletionUndo] = useState<CompletionUndoState | null>(null);
  const pendingCompletion = useRef(new Set<string>());
  useEffect(() => {
    if (!completionUndo) return;
    const timer = window.setTimeout(() => setCompletionUndo(null), undoRemainingMs(completionUndo, Date.now()));
    return () => window.clearTimeout(timer);
  }, [completionUndo]);
  const [quickCreate, setQuickCreate] = useState<DateTimeRangeValue | null>(null);
  const [newTagInput, setNewTagInput] = useState('');
  const newTagLabel = t('tasks.newTagPlaceholder');
  const [newTagHex, setNewTagHex] = useState<string>(morandiColors.slateTeal);
  const [blockOpacity, setBlockOpacity] = useState(Math.round(preferences.weekViewOpacity * 100));
  const colorMode = preferences.weekColorMode;
  const calendarRef = useRef<HTMLDivElement>(null);
  const viewMenuTriggerRef = useRef<HTMLButtonElement>(null);
  const newTagInputRef = useRef<HTMLInputElement>(null);
  const ghostPopRef = useRef<HTMLDivElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const opacityTimerRef = useRef<number | null>(null);
  const timelineSlideRef = useRef<HTMLDivElement | null>(null);
  const monthSlideRef = useRef<HTMLDivElement | null>(null);
  const slideDir = useRef<-1 | 0 | 1>(0);
  const monthSwipe = useRef<{ id: number; x: number; y: number; locked: boolean } | null>(null);

  useLayoutEffect(() => {
    const calendar = calendarRef.current;
    const anchor = viewMenuTriggerRef.current?.parentElement;
    if (!viewMenuOpen || !calendar || !anchor) return;

    const viewport = window.visualViewport;
    const update = () => {
      const viewportBottom = viewport ? viewport.height + viewport.offsetTop : window.innerHeight;
      const bottom = Math.min(viewportBottom, calendar.getBoundingClientRect().bottom);
      setViewMenuSpace(Math.floor(bottom - anchor.getBoundingClientRect().bottom));
    };

    update();
    const resizeObserver = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(update);
    resizeObserver?.observe(calendar);
    window.addEventListener('resize', update);
    viewport?.addEventListener('resize', update);
    viewport?.addEventListener('scroll', update);
    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener('resize', update);
      viewport?.removeEventListener('resize', update);
      viewport?.removeEventListener('scroll', update);
    };
  }, [viewMenuOpen, viewMode, isMobile]);
  const tagColors = Object.fromEntries(tags.map((tag) => [`#${tag.name.replace(/^#/, '')}`, resolveTagColor(tag.id, tag.colorHex)]));
  const tagList = Object.keys(tagColors);
  const swatchColor = (color: string) => isDark ? getBlockTextColors(color, DEFAULT_CALENDAR_OPACITY, true).accent : color;
  const isTimelineView = viewMode === 'week' || viewMode === 'multiDay' || viewMode === 'day';
  const visibleDays = useMemo(() => {
    const start = viewMode === 'week' || viewMode === 'multiWeek' ? weekStart(anchorOffset) : anchorOffset;
    const count = viewMode === 'day' ? 1 : viewMode === 'multiDay' ? multiDayCount : 7;
    return Array.from({ length: count }, (_, index) => calendarDay(start + index, now, { showChineseCalendar }));
  }, [viewMode, anchorOffset, multiDayCount, now, locale, showChineseCalendar]);
  const anchorDay = calendarDay(anchorOffset, now, { showChineseCalendar });
  const primaryDisplayDay = isTimelineView ? visibleDays[Math.floor(visibleDays.length / 2)]! : anchorDay;
  const headerMonthLabel = isMobile
    ? formatDate(primaryDisplayDay.dateObj, { month: 'long' })
    : formatMonthYear(primaryDisplayDay.dateObj);
  const yearMonths = useMemo(() => calendarYear(anchorDay.year, now, byDay), [anchorDay.year, now, byDay, locale]);
  const monthFirst = calendarOffset(new Date(anchorDay.year, anchorDay.month - 1, 1));
  const monthLast = calendarOffset(new Date(anchorDay.year, anchorDay.month, 0));
  const monthFirstWeek = weekStart(monthFirst);
  const cellStart = viewMode === 'multiWeek' ? weekStart(anchorOffset) : monthFirstWeek;
  const cellCount = viewMode === 'multiWeek' ? multiWeekCount * 7 : weekStart(monthLast) + 7 - monthFirstWeek;
  const monthCells = useMemo(() => Array.from({ length: cellCount }, (_, index) => {
    const day = calendarDay(cellStart + index, now, { showChineseCalendar });
    return {
      ...day,
      dayNum: day.dateNum,
      isCurrentMonth: viewMode === 'multiWeek' || day.month === anchorDay.month,
      events: (byDay.get(day.dayIndex) ?? []).map((block) => ({
        id: block.task.id, title: block.task.title, color: block.color, opacity: block.opacity,
        completed: block.task.status === 'completed', isPinned: block.task.isPinned,
      })),
    };
  }), [cellStart, cellCount, now, viewMode, anchorDay.month, byDay, locale, showChineseCalendar]);
  const activeMonthCell = monthCells.find((cell) => cell.dateStr === selectedMonthDate);

  useEffect(() => {
    const interval = window.setInterval(() => setNow(new Date()), 30_000);
    return () => {
      window.clearInterval(interval);
      window.clearTimeout(toastTimerRef.current ?? undefined);
    };
  }, []);

  useEffect(() => {
    setMultiDayCount((previous) => Math.min(maxMultiDays, previous));
    setMultiDayDraft((previous) => String(Math.min(maxMultiDays, Number(previous) || minMultiDays)));
  }, [maxMultiDays]);

  useEffect(() => {
    setBlockOpacity(Math.round(preferences.weekViewOpacity * 100));
  }, [preferences.weekViewOpacity]);

  useEffect(() => { setGhostPop(null); }, [viewMode, anchorOffset]);

  useEffect(() => {
    if (!ghostPop) return;
    const close = () => setGhostPop(null);
    const handleOutside = (event: PointerEvent) => {
      if (!ghostPopRef.current?.contains(event.target as Node)) close();
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    const handleScroll = (event: Event) => {
      if (!ghostPopRef.current?.contains(event.target as Node)) close();
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    window.addEventListener('scroll', handleScroll, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
      window.removeEventListener('scroll', handleScroll, true);
      window.removeEventListener('resize', close);
    };
  }, [ghostPop]);

  const triggerSwipeToast = (message: string) => {
    setSwipeToast(message);
    window.clearTimeout(toastTimerRef.current ?? undefined);
    toastTimerRef.current = window.setTimeout(() => setSwipeToast(null), 1500);
  };

  const paginateWindow = (direction: -1 | 1) => {
    const steps: Partial<Record<CalendarViewMode, number>> = { week: 7, multiWeek: multiWeekCount * 7, multiDay: multiDayCount, day: 1, agenda: 7, timeline: 7 };
    const step = steps[viewMode];
    const next = step ? anchorOffset + direction * step : calendarOffset(new Date(
      anchorDay.year + (viewMode === 'year' ? direction : 0),
      anchorDay.month - 1 + (viewMode === 'month' ? direction : 0),
      1,
    ));
    slideDir.current = direction;
    setAnchorOffset(next);
    const day = calendarDay(next, now);
    setSelectedMonthDate(day.dateStr);
    if (isTimelineView) triggerSwipeToast(formatDate(day.dateObj, { month: 'long', day: 'numeric', weekday: 'short' }));
  };

  const dragSlide = (el: HTMLElement | null, dx: number) => {
    if (!el) return;
    const limit = el.clientWidth * 0.55;
    el.getAnimations?.().forEach((animation) => animation.cancel());
    el.style.transition = 'none';
    el.style.transform = `translate3d(${Math.max(-limit, Math.min(limit, dx))}px, 0, 0)`;
  };

  const settleSlide = (el: HTMLElement | null, paged: boolean) => {
    if (!el) return;
    const from = el.style.transform;
    resetSlide(el);
    if (paged || !from || typeof el.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    el.animate([{ transform: from }, { transform: 'translate3d(0, 0, 0)' }], { duration: 240, easing: SLIDE_EASING });
  };

  // Directional slide-in (240ms) for the new period, whether triggered by a swipe or the prev/next buttons.
  useLayoutEffect(() => {
    const direction = slideDir.current;
    if (!direction) return;
    slideDir.current = 0;
    const el = (isTimelineView ? timelineSlideRef : monthSlideRef).current;
    resetSlide(el);
    if (!el || typeof el.animate !== 'function' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const from = direction > 0 ? 36 : -36;
    el.animate(
      [{ transform: `translate3d(${from}%, 0, 0)`, opacity: 0.35 }, { transform: 'translate3d(0, 0, 0)', opacity: 1 }],
      { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }, [anchorOffset]);

  const endMonthSwipe = (event: React.PointerEvent, cancelled: boolean) => {
    const state = monthSwipe.current;
    if (!state || state.id !== event.pointerId) return;
    monthSwipe.current = null;
    const dx = event.clientX - state.x;
    const dy = event.clientY - state.y;
    const go = !cancelled && Math.abs(dx) >= 56 && Math.abs(dx) > Math.abs(dy) * 1.4;
    if (state.locked || go) settleSlide(monthSlideRef.current, go);
    if (go) paginateWindow(dx < 0 ? 1 : -1);
  };

  const monthSwipeHandlers = {
    onPointerDown: (event: React.PointerEvent) => {
      if (event.pointerType === 'touch') monthSwipe.current = { id: event.pointerId, x: event.clientX, y: event.clientY, locked: false };
    },
    onPointerMove: (event: React.PointerEvent) => {
      const state = monthSwipe.current;
      if (!state || state.id !== event.pointerId) return;
      const dx = event.clientX - state.x;
      const dy = event.clientY - state.y;
      if (!state.locked && Math.abs(dx) > 28 && Math.abs(dx) > Math.abs(dy) * 1.4) state.locked = true;
      if (state.locked) dragSlide(monthSlideRef.current, dx);
    },
    onPointerUp: (event: React.PointerEvent) => endMonthSwipe(event, false),
    onPointerCancel: (event: React.PointerEvent) => endMonthSwipe(event, true),
    onLostPointerCapture: (event: React.PointerEvent) => endMonthSwipe(event, true),
  };

  const paginateRef = useRef(paginateWindow);
  paginateRef.current = paginateWindow;

  // Window blur: drop any half-finished month swipe so no stale offset is left behind.
  useEffect(() => {
    const onBlur = () => {
      if (!monthSwipe.current) return;
      monthSwipe.current = null;
      resetSlide(monthSlideRef.current);
    };
    window.addEventListener('blur', onBlur);
    return () => window.removeEventListener('blur', onBlur);
  }, []);

  // Horizontal (tilt / side-scroll) wheel pages month and multi-week views; vertical wheel is untouched.
  useEffect(() => {
    const el = monthSlideRef.current;
    if (!el || (viewMode !== 'month' && viewMode !== 'multiWeek')) return;
    const state = createWheelPageState();
    const onWheel = (event: WheelEvent) => {
      const result = wheelPageStep(state, event, performance.now(), getCalendarWheelDirection());
      if (result.handled) event.preventDefault();
      if (result.page) paginateRef.current(result.page);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [viewMode]);

  const jumpToToday = () => {
    const today = calendarDay(todayOffset, now);
    setAnchorOffset(todayOffset);
    setSelectedMonthDate(today.dateStr);
    triggerSwipeToast(t('calendar.returnedToday', { date: formatDate(today.dateObj, { month: 'long', day: 'numeric', weekday: 'short' }) }));
  };

  const openMonth = (monthIndex: number, day = 1) => {
    const offset = calendarOffset(new Date(anchorDay.year, monthIndex, day));
    setAnchorOffset(offset);
    setSelectedMonthDate(calendarDay(offset, now).dateStr);
    setViewMode('month');
  };

  const openDate = (monthIndex: number, day: number) => {
    const offset = calendarOffset(new Date(anchorDay.year, monthIndex, day));
    setAnchorOffset(offset);
    setSelectedMonthDate(calendarDay(offset, now).dateStr);
    setViewMode('week');
  };

  const commitMultiDayCount = (value: number) => {
    const clamped = Math.max(minMultiDays, Math.min(maxMultiDays, Math.round(value)));
    setMultiDayCount(clamped);
    setMultiDayDraft(String(clamped));
  };

  const onChangeBlockOpacity = (value: number) => {
    setBlockOpacity(value);
    window.clearTimeout(opacityTimerRef.current ?? undefined);
    opacityTimerRef.current = window.setTimeout(() => {
      void updatePreferences({ weekViewOpacity: value / 100 }).catch((error) => setNotice(describeError(error)));
    }, 180);
  };

  const onChangeColorMode = (weekColorMode: WeekColorMode) => {
    void updatePreferences({ weekColorMode }).catch((error) => setNotice(describeError(error)));
  };

  const onUpdateTagColor = (tagName: string, colorHex: string) => {
    const name = tagName.replace(/^#/, '');
    const existing = tags.find((tag) => tag.name.replace(/^#/, '') === name);
    const patch = existing ? { colorHex } : { name, colorHex, opacity: 1, sortOrder: tags.length };
    void upsertEntity('tag', existing?.id ?? crypto.randomUUID(), patch).catch((error) => setNotice(describeError(error)));
  };

  const handleAddNewTagRule = (event: React.FormEvent) => {
    event.preventDefault();
    const name = newTagInput.trim().replace(/^#/, '');
    if (!name) return;
    onUpdateTagColor(name, newTagHex);
    setNewTagInput('');
  };

  const triggerCreateTask = onAddTask ? setQuickCreate : onCreateTask;
  const openQuickCreateForDay = (day = anchorDay) => {
    triggerCreateTask(nextWholeHourRange(day, now));
  };

  const {
    hours, folds, setFold, height, yFor, tasks, nowMinute, hourHeight, zoomHeight, defaultHeight, setHourHeight,
    timelineScrollRef, columnsContainerRef, handlers, handleTaskClick, flight, creation, tier, fitMode, toggleFit,
  } = useCalendarTimeline({ enabled: isTimelineView, isMobile, days: visibleDays, byDay, now, onCreateTask: triggerCreateTask, onOpenTask, onPage: paginateWindow, onError: setNotice, onSwipeMove: (dx) => dragSlide(timelineSlideRef.current, dx), onSwipeRelease: (paged) => settleSlide(timelineSlideRef.current, paged) });
  const zoomPercent = Math.round(zoomHeight / defaultHeight * 100);
  const approxVisibleHours = Math.max(3, Math.min(24, Math.round(520 / hourHeight)));
  const currentBlockOpacity = (opacity: number) => opacity * blockOpacity / 100 / (preferences.weekViewOpacity || 1);
  const flightColors = flight ? getBlockTextColors(flight.item.color, currentBlockOpacity(flight.item.opacity), isDark) : null;
  const dragPreview = flight?.phase === 'drag' && flightColors
    ? { range: flight.current, point: flight.point, color: flightColors.accent, background: flightColors.background, title: flight.item.task.title }
    : creation ? { ...creation, color: 'var(--accent)', background: 'var(--accent-soft)', title: t('tasks.newTask') } : null;
  const previewSpan = (column: number) => dragPreview ? {
    start: column === dragPreview.range.day ? dragPreview.range.start : 0,
    end: column === (dragPreview.range.endDay ?? dragPreview.range.day) ? dragPreview.range.end : 1440,
  } : { start: 0, end: 0 };
  const hasAllDay = visibleDays.some(({ dayIndex }) =>
    byDay.get(dayIndex)?.some((block) => block.allDay)
    || abandonedByDay.get(dayIndex)?.some((block) => block.allDay),
  );
  const openDenseList = (event: React.MouseEvent<HTMLElement>, items: CalendarBlock[]) => {
    const rect = event.currentTarget.getBoundingClientRect();
    setGhostPop({ kind: 'dense-list', items, x: rect.left, y: rect.bottom + 4 });
  };
  const renderGhostPopover = () => {
    if (!ghostPop) return null;
    const left = Math.max(8, Math.min(ghostPop.x, window.innerWidth - 256));
    const top = Math.max(8, Math.min(ghostPop.y, window.innerHeight - 130));
    const detail = (id: string) => { setGhostPop(null); onOpenTask(id); };
    return createPortal(
      <div ref={ghostPopRef} role="menu" className="fixed z-50 w-60 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-1 shadow-[var(--fv-shadow-md)]" style={{ left, top }}>
        <div className="max-h-60 overflow-y-auto">
          <div className="px-2.5 py-1 text-11 text-[color:var(--text-muted)]">{t('calendar.moreTasksCount', { count: ghostPop.items.length })}</div>
          {ghostPop.items.map((block) => (
            <div key={`${block.task.id}-${block.range.start}`} className="flex items-center gap-1.5 rounded-lg px-1.5 py-1 hover:bg-[color:var(--surface-hover)]">
              <button type="button" onClick={() => detail(block.task.id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                <span className="shrink-0 whitespace-nowrap text-10-5 tabular-nums text-[color:var(--text-muted)]">{block.allDay ? t('calendar.allDay') : clockTime(block.range.start)}</span>
                {block.task.isPinned && <TaskPinIndicator className="size-3" />}
                <span className="min-w-0 flex-1 truncate text-xs text-[color:var(--text-primary)]">{block.task.title}</span>
              </button>
            </div>
          ))}
        </div>
      </div>,
      document.body,
    );
  };
  const restoreTask = (id: string) => { onRestoreTask?.(id); };
  const toggleCardTask = async (id: string, completed: boolean) => {
    if (!onToggleTask || pendingCompletion.current.has(id)) return;
    pendingCompletion.current.add(id);
    setNotice('');
    try {
      await onToggleTask(id, completed);
      if (completed) {
        haptics.fire('success');
        setCompletionUndo({ ...createCompletionUndo(Date.now()), undo: async () => { await onToggleTask(id, false); } });
      } else {
        haptics.fire('cancel');
        setCompletionUndo(null);
      }
    } catch (error) {
      setNotice(describeError(error));
    } finally {
      pendingCompletion.current.delete(id);
    }
  };
  const undoCompletion = async () => {
    const current = completionUndo;
    if (!current) return;
    setCompletionUndo(null);
    try {
      await current.undo();
      haptics.fire('cancel');
    } catch (error) {
      setNotice(describeError(error));
    }
  };

  const renderDragOverlay = () => {
    if (!flight && !dragPreview) return null;
    return createPortal(<>
      {flight && flightColors && (
        <motion.div
          key={flight.id}
          initial={false}
          animate={{ x: flight.bounds.x, y: flight.bounds.y, width: flight.bounds.width, height: flight.bounds.height }}
          transition={flight.phase === 'drag' ? { duration: 0 } : { type: 'spring', stiffness: 430, damping: 25 }}
          className="calendar-event-surface fixed left-0 top-0 z-50 pointer-events-none overflow-hidden px-2 py-1 shadow-lg text-11 font-semibold"
          style={calendarEventStyle(flightColors)}
          aria-hidden="true"
        >
          <div className="calendar-event-title">{flight.item.task.title}</div>
        </motion.div>
      )}
      {dragPreview && (
        <div
          className="fixed z-[51] pointer-events-none rounded-xl bg-[color:var(--text-primary)] text-[color:var(--canvas)] px-3 py-2 shadow-[var(--fv-shadow-md)] space-y-0.5 min-w-[164px]"
          style={{
            left: Math.max(8, Math.min(window.innerWidth - 180, dragPreview.point.x + 18)),
            top: Math.max(8, Math.min(window.innerHeight - 80, dragPreview.point.y - 26)),
          }}
        >
          <div className="flex items-center gap-1.5 text-11 opacity-80">
            <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: flight ? dragPreview.color : 'var(--canvas)' }} />
            <span className="truncate max-w-[140px] font-medium">{dragPreview.title}</span>
          </div>
          <div className="text-13 font-semibold font-mono-num tracking-tight">
            {visibleDays[dragPreview.range.day]?.weekday}{' '}
            {clockTime(dragPreview.range.start)} - {dragPreview.range.endDay !== undefined && dragPreview.range.endDay !== dragPreview.range.day ? `${visibleDays[dragPreview.range.endDay]?.weekday ?? ''} ` : ''}{clockTime(dragPreview.range.end)}
          </div>
          <div className="text-10-5 opacity-75">
            {t('calendar.snapDuration', { minutes: snapStep(tier), duration: formatDuration((((dragPreview.range.endDay ?? dragPreview.range.day) - dragPreview.range.day) * 1440 + dragPreview.range.end - dragPreview.range.start) / 60) })}
          </div>
        </div>
      )}
    </>, document.body);
  };

  const currentViewLabel =
    viewMode === 'multiDay'
      ? t('calendar.nDayView', { count: multiDayCount })
      : viewMode === 'multiWeek'
      ? t('calendar.nWeekView', { count: multiWeekCount })
      : viewItems.find((v) => v.id === viewMode)?.label || t('calendar.weekView');

  // Reusable Numeric Multi-Day Stepper (Text input + Left/Right Arrows + Upper Cap)
  const renderMultiDayStepper = (compact = false) => (
    <div className="inline-flex items-center gap-1.5">
      <div className="inline-flex items-center rounded-xl bg-[color:var(--sidebar)] border border-[color:var(--border-hairline)] p-0.5">
        <button
          type="button"
          onClick={() => commitMultiDayCount(multiDayCount - 1)}
          disabled={multiDayCount <= minMultiDays}
          aria-label={t('calendar.fewerDays')}
          className="w-6 h-6 rounded-lg flex items-center justify-center text-[color:var(--text-secondary)] hover:bg-[color:var(--surface)] disabled:opacity-30 transition-colors"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>
        <div className="inline-flex items-center px-1">
          <input
            type="text"
            inputMode="numeric"
            aria-label={t('calendar.customDayCount')}
            value={multiDayDraft}
            onChange={(e) => {
              const digits = e.target.value.replace(/[^0-9]/g, '').slice(0, 2);
              setMultiDayDraft(digits);
              const parsed = parseInt(digits, 10);
              if (!Number.isNaN(parsed) && parsed >= minMultiDays && parsed <= maxMultiDays) {
                setMultiDayCount(parsed);
              }
            }}
            onBlur={() => {
              const parsed = parseInt(multiDayDraft, 10);
              commitMultiDayCount(Number.isNaN(parsed) ? multiDayCount : parsed);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const parsed = parseInt(multiDayDraft, 10);
                commitMultiDayCount(Number.isNaN(parsed) ? multiDayCount : parsed);
                (e.target as HTMLInputElement).blur();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                commitMultiDayCount(multiDayCount + 1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                commitMultiDayCount(multiDayCount - 1);
              }
            }}
            className="w-6 text-center bg-transparent text-xs font-mono-num font-semibold text-[color:var(--text-primary)] fv-focus-ring rounded"
          />
          <span className="text-11 text-[color:var(--text-secondary)] pr-0.5">
            {t('calendar.days')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => commitMultiDayCount(multiDayCount + 1)}
          disabled={multiDayCount >= maxMultiDays}
          aria-label={t('calendar.moreDays')}
          className="w-6 h-6 rounded-lg flex items-center justify-center text-[color:var(--text-secondary)] hover:bg-[color:var(--surface)] disabled:opacity-30 transition-colors"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
      {!compact && (
        <span className="text-11 text-[color:var(--text-muted)] whitespace-nowrap tabular-nums">
          {t('calendar.limit')} {maxMultiDays} {t('calendar.days')}
        </span>
      )}
    </div>
  );

  // Reusable Sleek Custom View Switcher Popover (Replaces retro native <select>)
  const renderViewMenuItem = (item: (typeof viewItems)[number]) => {
    const active = viewMode === item.id;
    return (
      <div key={item.id}>
        <button
          type="button"
          role="menuitemradio"
          aria-checked={active}
          onClick={() => {
            setViewMode(item.id);
            if (item.id !== 'multiDay' && item.id !== 'multiWeek') {
              setViewMenuOpen(false);
            }
          }}
          className={`w-full flex items-center justify-between px-2.5 py-2 rounded-xl text-xs active:scale-[0.97] transition-all ${
            active
              ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)] font-semibold'
              : 'text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]'
          }`}
        >
          <span className="flex items-center gap-2">
            {item.id === 'agenda' ? (
              <List className="w-3.5 h-3.5 opacity-75" />
            ) : item.id === 'week' || item.id === 'multiDay' ? (
              <Columns3 className="w-3.5 h-3.5 opacity-75" />
            ) : (
              <CalendarIcon className="w-3.5 h-3.5 opacity-75" />
            )}
            <span>{item.label}</span>
          </span>
          {active && <Check className="w-3.5 h-3.5" />}
        </button>

        {/* Inline Custom Multi-Day Stepper inside Menu when Multi-Day is active */}
        {item.id === 'multiDay' && active && (
          <div className="px-2.5 py-2 mt-0.5 mb-1 rounded-xl bg-[color:var(--surface-subtle)] flex items-center justify-between gap-2">
            <span className="text-11 text-[color:var(--text-secondary)]">
              {t('calendar.daysShown')}
            </span>
            {renderMultiDayStepper(true)}
          </div>
        )}

        {/* Inline 2周 / 3周 switcher when Multi-Week is active */}
        {item.id === 'multiWeek' && active && (
          <div className="px-2.5 py-1.5 mt-0.5 mb-1 rounded-xl bg-[color:var(--surface-subtle)] flex items-center justify-between">
            <span className="text-11 text-[color:var(--text-secondary)]">
              {t('calendar.weeks')}
            </span>
            <div className="inline-flex gap-1">
              {([2, 3] as const).map((wk) => (
                <button
                  key={wk}
                  type="button"
                  onClick={() => {
                    setMultiWeekCount(wk);
                    setViewMenuOpen(false);
                  }}
                  className={`px-2 py-0.5 rounded-md text-11 font-medium ${
                    multiWeekCount === wk
                      ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
                      : 'text-[color:var(--text-secondary)]'
                  }`}
                >
                  {wk}{t('calendar.week')}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  };

  const renderViewMenuPopover = () => {
    const byId = new Map(viewItems.map((item) => [item.id, item]));
    const primaryItems = PRIMARY_VIEW_IDS.map((id) => byId.get(id)!);
    const moreItems = MORE_VIEW_IDS.map((id) => byId.get(id)!);
    return (
      <ActionMenu
        open={viewMenuOpen}
        onClose={() => setViewMenuOpen(false)}
        triggerRef={viewMenuTriggerRef}
        ariaLabel={t('calendar.switchView')}
        className="absolute right-0 top-full z-50 mt-2 w-56 max-h-[max(0px,calc(var(--calendar-view-menu-space,100dvh)-1rem))] overflow-y-auto overscroll-contain rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-xl p-1.5 space-y-1 animate-fade-in"
        style={viewMenuSpace === undefined ? undefined : { '--calendar-view-menu-space': `${viewMenuSpace}px` } as React.CSSProperties}
      >
        <div role="group" aria-label={t('calendar.primaryViews')} className="space-y-0.5">
          <div className="px-2.5 py-1 text-10-5 font-medium text-[color:var(--text-muted)]">
            {t('calendar.primaryViews')}
          </div>
          {primaryItems.map(renderViewMenuItem)}
        </div>
        <div className="my-1 border-t border-[color:var(--border-hairline)]" />
        <div role="group" aria-label={t('calendar.moreViews')} className="space-y-0.5">
          <div className="px-2.5 py-1 text-10-5 font-medium text-[color:var(--text-muted)]">
            {t('calendar.moreViews')}
          </div>
          {moreItems.map(renderViewMenuItem)}
        </div>
      </ActionMenu>
    );
  };

  return (
    <div
      ref={calendarRef}
      className={`flex-1 flex flex-col h-full min-w-0 bg-[color:var(--canvas)] relative ${
        isMobile ? 'px-0 pt-0 pb-[calc(3.75rem+env(safe-area-inset-bottom))]' : 'px-7 py-5'
      }`}
    >
      {/* ==================== MOBILE EDGE-TO-EDGE TOP BAR ==================== */}
      {isMobile ? (
        <div className="h-11 px-3.5 flex items-center justify-between bg-[color:var(--canvas)] shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <h1 className="text-19 font-semibold tracking-tight text-[color:var(--text-primary)] whitespace-nowrap">
              {viewMode === 'year' ? formatDate(primaryDisplayDay.dateObj, { year: 'numeric' }) : headerMonthLabel}
            </h1>
          </div>

          {/* 3 clean action icons: Jump Today / View Switcher / More (Palette & Zoom) */}
          <div className="flex items-center gap-[calc(5*var(--u))]">
            {!isTimelineView && (
              <div className="inline-flex items-center mr-0.5">
                <button
                  type="button"
                  onClick={() => paginateWindow(-1)}
                  aria-label={t('calendar.previousPage')}
                  className="p-1.5 rounded-lg text-[color:var(--text-secondary)] active:bg-[color:var(--surface-hover)]"
                >
                  <ChevronLeft className="w-[calc(18*var(--u))] h-[calc(18*var(--u))]" />
                </button>
                <button
                  type="button"
                  onClick={() => paginateWindow(1)}
                  aria-label={t('calendar.nextPage')}
                  className="p-1.5 rounded-lg text-[color:var(--text-secondary)] active:bg-[color:var(--surface-hover)]"
                >
                  <ChevronRight className="w-[calc(18*var(--u))] h-[calc(18*var(--u))]" />
                </button>
              </div>
            )}

            <div className="relative">
              <button
                type="button"
                ref={viewMenuTriggerRef}
                aria-haspopup="menu"
                aria-expanded={viewMenuOpen}
                onClick={() => {
                  setViewMenuOpen((v) => !v);
                  setShowStylePanel(false);
                }}
                title={t('calendar.changeView')}
                aria-label={t('calendar.changeView')}
                className={`w-[calc(35*var(--u))] h-[calc(35*var(--u))] rounded-lg flex items-center justify-center active:scale-[0.97] transition-all ${
                  viewMenuOpen
                    ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                    : 'text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]'
                }`}
              >
                <Columns3 className="w-[calc(20*var(--u))] h-[calc(20*var(--u))]" />
              </button>
              {viewMenuOpen && renderViewMenuPopover()}
            </div>

            <button
              type="button"
              onClick={() => {
                setShowStylePanel((v) => !v);
                setViewMenuOpen(false);
              }}
              title={t('calendar.colorOpacityZoom')}
              aria-label={t('calendar.colorOpacityZoom')}
              className={`w-[calc(35*var(--u))] h-[calc(35*var(--u))] rounded-lg flex items-center justify-center active:scale-[0.97] transition-all ${
                showStylePanel
                  ? 'bg-[color:var(--accent-soft)] text-[color:var(--accent)]'
                  : 'text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]'
              }`}
            >
              <Palette className="w-[calc(20*var(--u))] h-[calc(20*var(--u))]" />
            </button>

            <button
              type="button"
              onClick={jumpToToday}
              title={t('calendar.goToday')}
              aria-label={t('calendar.goToday')}
              className="w-[calc(35*var(--u))] h-[calc(35*var(--u))] rounded-lg flex items-center justify-center text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
            >
              <CalendarCheck className="w-[calc(20*var(--u))] h-[calc(20*var(--u))]" />
            </button>
          </div>
        </div>
      ) : (
        /* ==================== DESKTOP HEADER TOOLBAR ==================== */
        <>
          <div className="window-titlebar-safe-header flex flex-wrap items-center justify-between gap-2.5 mb-3.5 shrink-0">
            <div className="flex items-center gap-3 min-w-0 shrink">
              <div className="flex min-w-0 items-center gap-2.5">
                <h1 className="text-22 font-semibold tracking-tight text-[color:var(--text-primary)] tabular-nums whitespace-nowrap">
                  {viewMode === 'year' ? formatDate(primaryDisplayDay.dateObj, { year: 'numeric' }) : headerMonthLabel}
                </h1>
                {showChineseCalendar && (
                  <span className="text-xs text-[color:var(--text-secondary)] truncate">
                    {viewMode === 'day' ? t('calendar.lunarDate', { date: locale === 'en-US' ? lunarDay(primaryDisplayDay.dateObj) : primaryDisplayDay.lunar }) : lunarYearMonth(primaryDisplayDay.dateObj, locale)}
                    {viewMode === 'day' && primaryDisplayDay.solarTerm && ` · ${primaryDisplayDay.solarTerm}`}
                  </span>
                )}
              </div>

              {(
                <div className="inline-flex shrink-0 items-center gap-0.5">
                  <button
                    type="button"
                    onClick={() => paginateWindow(-1)}
                    aria-label={t('calendar.pageBack')}
                    className="p-[calc(7*var(--u))] rounded-lg border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
                  >
                    <ChevronLeft className="w-[calc(15*var(--u))] h-[calc(15*var(--u))]" />
                  </button>
                  <button
                    type="button"
                    onClick={jumpToToday}
                    className="px-[calc(11*var(--u))] py-[calc(5*var(--u))] rounded-lg border border-[color:var(--border-hairline)] text-13 font-medium text-[color:var(--text-primary)] hover:border-[color:var(--accent)] active:scale-[0.97] transition-all whitespace-nowrap"
                  >
                    {t('calendar.today')}
                  </button>
                  <button
                    type="button"
                    onClick={() => paginateWindow(1)}
                    aria-label={t('calendar.pageForward')}
                    className="p-[calc(7*var(--u))] rounded-lg border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
                  >
                    <ChevronRight className="w-[calc(15*var(--u))] h-[calc(15*var(--u))]" />
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Primary Desktop Quick-Create Button */}
              <button
                type="button"
                onClick={() => openQuickCreateForDay()}
                className="inline-flex items-center gap-1.5 px-[calc(14*var(--u))] py-[calc(7*var(--u))] rounded-full text-13 font-medium bg-[color:var(--accent)] text-[color:var(--on-accent)] shadow-xs hover:opacity-90 active:scale-[0.97] transition-all whitespace-nowrap shrink-0"
              >
                <Plus className="w-[calc(15*var(--u))] h-[calc(15*var(--u))]" aria-hidden="true" />
                <span>{t('calendar.newEvent')}</span>
              </button>

              {/* Palette & Tag Colors Button */}
              <button
                type="button"
                onClick={() => setShowStylePanel((v) => !v)}
                className={`inline-flex items-center gap-1.5 px-[calc(13*var(--u))] py-[calc(7*var(--u))] rounded-xl text-13 font-medium border active:scale-[0.97] transition-all whitespace-nowrap shrink-0 ${
                  showStylePanel
                    ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)] border-transparent shadow-xs'
                    : 'bg-[color:var(--surface)] border-[color:var(--border-hairline)] text-[color:var(--text-primary)] hover:border-[color:var(--accent)]'
                }`}
              >
                <Palette className="w-[calc(15*var(--u))] h-[calc(15*var(--u))]" />
                <span>{t('calendar.colorsAndTags')}</span>
              </button>

              {/* Desktop Sleek Custom Dropdown Menu */}
              <div className="relative">
                <button
                  type="button"
                  ref={viewMenuTriggerRef}
                aria-haspopup="menu"
                  aria-expanded={viewMenuOpen}
                  onClick={() => setViewMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-[calc(13*var(--u))] py-[calc(7*var(--u))] rounded-xl text-13 font-medium bg-[color:var(--surface-subtle)] border border-[color:var(--border-hairline)] text-[color:var(--text-primary)] hover:border-[color:var(--accent)] active:scale-[0.97] transition-all whitespace-nowrap shrink-0"
                >
                  <span>{currentViewLabel}</span>
                  <ChevronDown
                    className={`w-[calc(15*var(--u))] h-[calc(15*var(--u))] text-[color:var(--text-secondary)] transition-transform ${
                      viewMenuOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {viewMenuOpen && renderViewMenuPopover()}
              </div>
            </div>
          </div>

          {/* Desktop Contextual Sub-Bar */}
          {(isTimelineView || viewMode === 'multiWeek') && (
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3 text-xs shrink-0">
              <div className="flex flex-wrap items-center gap-3">
                {viewMode === 'multiDay' && (
                  <div className="inline-flex items-center gap-2">
                    <span className="text-[color:var(--text-secondary)] whitespace-nowrap">
                      {t('calendar.sameScreen')}
                    </span>
                    {renderMultiDayStepper(false)}
                  </div>
                )}

                {viewMode === 'multiWeek' && (
                  <div className="inline-flex items-center gap-1.5">
                    <span className="text-[color:var(--text-secondary)]">{t('calendar.weeksShown')}</span>
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[color:var(--sidebar)] border border-[color:var(--border-hairline)]">
                      {([2, 3] as const).map((wk) => (
                        <button
                          key={wk}
                          type="button"
                          onClick={() => setMultiWeekCount(wk)}
                          className={`px-2.5 py-0.5 rounded-md text-11-5 tabular-nums font-medium transition-colors ${
                            multiWeekCount === wk
                              ? 'bg-[color:var(--surface)] text-[color:var(--accent)] shadow-xs'
                              : 'text-[color:var(--text-secondary)]'
                          }`}
                        >
                          {wk}{t('calendar.week')}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

              </div>

              {isTimelineView && (
                <div className="inline-flex items-center gap-1.5 text-11-5 text-[color:var(--text-secondary)]">
                  <span className="text-[color:var(--text-muted)] whitespace-nowrap">
                    {t('calendar.visibleHours', { hours: approxVisibleHours })}
                  </span>
                  <div className="inline-flex items-center gap-0.5 rounded-lg bg-[color:var(--sidebar)] border border-[color:var(--border-hairline)] p-0.5">
                    <button
                      type="button"
                      onClick={() =>
                        setHourHeight((h) => Math.max(MIN_HOUR_HEIGHT, h - 12))
                      }
                      disabled={zoomHeight <= MIN_HOUR_HEIGHT}
                      aria-label={t('calendar.zoomOut')}
                      className="fv-target-24 relative p-1 rounded-md hover:bg-[color:var(--surface)] disabled:opacity-30 transition-colors"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setHourHeight(defaultHeight)}
                      className="fv-target-24 relative px-1.5 font-mono-num text-11 font-medium text-[color:var(--text-primary)]"
                    >
                      {zoomPercent}%
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setHourHeight((h) => Math.min(MAX_HOUR_HEIGHT, h + 12))
                      }
                      disabled={zoomHeight >= MAX_HOUR_HEIGHT}
                      aria-label={t('calendar.zoomIn')}
                      className="fv-target-24 relative p-1 rounded-md hover:bg-[color:var(--surface)] disabled:opacity-30 transition-colors"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <button
                    type="button"
                    onClick={toggleFit}
                    aria-pressed={fitMode}
                    title={t('calendar.fitWindowDescription')}
                    className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-11-5 font-medium whitespace-nowrap active:scale-[0.97] transition-all ${
                      fitMode
                        ? 'bg-[color:var(--accent-soft)] border-[color:var(--accent)] text-[color:var(--accent)]'
                        : 'bg-[color:var(--sidebar)] border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:border-[color:var(--accent)]'
                    }`}
                  >
                    <Maximize2 className="w-3.5 h-3.5" />
                    {t('calendar.fitWindow')}
                  </button>
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* ==================== EXPANDABLE COLOR, OPACITY, TAG RULES & ZOOM PANEL ==================== */}
      {showStylePanel && (
        <div
          className={`bg-[color:var(--surface-inset)] border-y sm:border border-[color:var(--border-hairline)] p-3.5 sm:p-4 space-y-3 shrink-0 animate-fade-in ${
            isMobile ? 'mx-0 mb-1' : 'rounded-2xl mb-3.5'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <label
                htmlFor="calendar-opacity-slider"
                className="text-xs font-medium text-[color:var(--text-primary)] whitespace-nowrap"
              >
                {t('calendar.blockOpacity')}
              </label>
              <input
                id="calendar-opacity-slider"
                type="range"
                min={25}
                max={100}
                value={blockOpacity}
                onChange={(e) => onChangeBlockOpacity(Number(e.target.value))}
                className="w-28 sm:w-40 morandi-slider"
              />
              <span className="text-xs font-mono-num font-semibold text-[color:var(--accent)] w-9 text-right">
                {blockOpacity}%
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)]">
                <button
                  type="button"
                  onClick={() => onChangeColorMode('tag')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    colorMode === 'tag'
                      ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs'
                      : 'text-[color:var(--text-secondary)]'
                  }`}
                >
                  {t('calendar.colorByTag')}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeColorMode('project')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    colorMode === 'project'
                      ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs'
                      : 'text-[color:var(--text-secondary)]'
                  }`}
                >
                  {t('calendar.colorByList')}
                </button>
                <button
                  type="button"
                  onClick={() => onChangeColorMode('priority')}
                  className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    colorMode === 'priority'
                      ? 'bg-[color:var(--surface)] text-[color:var(--text-primary)] shadow-xs'
                      : 'text-[color:var(--text-secondary)]'
                  }`}
                >
                  {t('calendar.colorByPriority')}
                </button>
              </div>
              <button
                type="button"
                onClick={() => setShowStylePanel(false)}
                aria-label={t('calendar.collapseColors')}
                className="p-1 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Mobile Timeline Zoom Slider inside Panel */}
          {isMobile && isTimelineView && (
            <FormField
              label={t('calendar.timelineZoom')}
              labelClassName="text-xs font-medium text-[color:var(--text-primary)] whitespace-nowrap"
              className="flex items-center justify-between gap-2.5 pt-2 border-t border-[color:var(--border-hairline)]"
            >
              {(fieldId) => (
                <>
                  <input
                    id={fieldId}
                    type="range"
                    min={MIN_HOUR_HEIGHT}
                    max={MAX_HOUR_HEIGHT}
                    value={zoomHeight}
                    onChange={(e) => setHourHeight(Number(e.target.value))}
                    className="flex-1 morandi-slider"
                  />
                  <span className="text-xs font-mono-num text-[color:var(--text-secondary)] w-10 text-right">
                    {zoomPercent}%
                  </span>
                </>
              )}
            </FormField>
          )}

          {/* One-Click Curated Palette Themes */}
          <div className="pt-2.5 border-t border-[color:var(--border-hairline)] space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-[color:var(--text-secondary)] whitespace-nowrap">
                {t('calendar.recommendedColors')}
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                {CALENDAR_COLOR_THEMES.map((theme) => {
                  const palette = tagList.map((tag, index) => [tag, theme.tagColors[tag] ?? theme.preview[index % theme.preview.length]!] as const);
                  const isActive = palette.length
                    ? palette.every(([tag, color]) => tagColors[tag]?.toLowerCase() === color.toLowerCase())
                    : theme.id === 'morandi';
                  return (
                    <button
                      key={theme.id}
                      type="button"
                      aria-pressed={isActive}
                      disabled={palette.length === 0}
                      onClick={() => {
                        palette.forEach(([tag, color]) => onUpdateTagColor(tag, color));
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-11-5 font-medium border transition-all disabled:opacity-50 disabled:cursor-not-allowed ${
                        isActive
                          ? 'bg-[color:var(--surface)] border-[color:var(--accent)] text-[color:var(--text-primary)] shadow-xs'
                          : 'bg-[color:var(--canvas)] border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:border-[color:var(--border-strong)]'
                      }`}
                    >
                      <span className="flex items-center -space-x-1">
                        {theme.preview.slice(0, 4).map((c) => (
                          <span
                            key={c}
                            className="w-2.5 h-2.5 rounded-full ring-1 ring-[color:var(--surface)]"
                            style={{ backgroundColor: swatchColor(c) }}
                          />
                        ))}
                      </span>
                      <span>{theme.name}</span>
                    </button>
                  );
                })}
              </div>
            </div>
            {tagList.length === 0 && (
              <div className="flex flex-wrap items-center gap-2 text-11-5 text-[color:var(--text-muted)]">
                <span>{t('calendar.createTagToUnlockThemes')}</span>
                <button
                  type="button"
                  onClick={() => newTagInputRef.current?.focus()}
                  className="inline-flex items-center rounded-lg border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-2 py-0.5 text-11-5 font-medium text-[color:var(--accent)] transition-colors hover:border-[color:var(--accent)] active:scale-[0.97]"
                >
                  {t('calendar.createTag')}
                </button>
              </div>
            )}
          </div>

          {/* Tag-to-Color Rules */}
          <div className="pt-2.5 border-t border-[color:var(--border-hairline)] space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-medium text-[color:var(--text-primary)]">
              <Tag className="w-3.5 h-3.5 text-[color:var(--accent)]" />
              <span>{t('calendar.tagColors')}</span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {tagList.map((tag) => {
                const hex = tagColors[tag] ?? NEUTRAL_TASK_COLOR;
                return (
                  <div
                    key={tag}
                    className="inline-flex items-center gap-1.5 pl-2 pr-2 py-1 rounded-xl bg-[color:var(--canvas)] border border-[color:var(--border-hairline)]"
                  >
                    <label
                      className="relative w-3.5 h-3.5 rounded-full cursor-pointer shrink-0 ring-1 ring-[color:var(--border-strong)] focus-within:ring-2 focus-within:ring-[color:var(--accent)]"
                      style={{ backgroundColor: swatchColor(hex) }}
                    >
                      <input
                        type="color"
                        aria-label={`${tag} ${t('tasks.tagColor')}`}
                        value={hex}
                        onChange={(e) => onUpdateTagColor(tag, e.target.value)}
                        className="fv-target-24 opacity-0 cursor-pointer"
                      />
                    </label>
                    <span className="text-11-5 font-medium text-[color:var(--text-primary)]">
                      {tag}
                    </span>
                  </div>
                );
              })}

              <form
                onSubmit={handleAddNewTagRule}
                className="inline-flex items-center gap-1.5 pl-2 pr-1.5 py-0.5 rounded-xl bg-[color:var(--canvas)] border border-dashed border-[color:var(--border-strong)]"
              >
                <label
                  className="relative w-3.5 h-3.5 rounded-full cursor-pointer shrink-0 ring-1 ring-[color:var(--border-strong)] focus-within:ring-2 focus-within:ring-[color:var(--accent)]"
                  style={{ backgroundColor: swatchColor(newTagHex) }}
                >
                  <span className="sr-only">{t('tasks.tagColor')}</span>
                  <input
                    type="color"
                    value={newTagHex}
                    onChange={(e) => setNewTagHex(e.target.value)}
                    className="fv-target-24 opacity-0 cursor-pointer"
                  />
                </label>
                <FormField label={newTagLabel} srOnly>
                  {(fieldId) => (
                    <input
                      ref={newTagInputRef}
                      id={fieldId}
                      type="text"
                      value={newTagInput}
                      onChange={(e) => setNewTagInput(e.target.value)}
                      placeholder={newTagLabel}
                      className="w-18 bg-transparent text-xs text-[color:var(--text-primary)] placeholder:text-[color:var(--text-muted)] fv-focus-ring rounded"
                    />
                  )}
                </FormField>
                <button
                  type="submit"
                  disabled={!newTagInput.trim()}
                  className="fv-target-24 relative px-2 py-0.5 rounded-md bg-[color:var(--accent)] text-[color:var(--on-accent)] text-11 font-medium disabled:opacity-35"
                >
                  {t('tasks.add')}
                </button>
              </form>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 1. YEAR VIEW (年视图) ==================== */}
      {viewMode === 'year' && (
        <div
          className={`flex-1 overflow-y-auto bg-[color:var(--surface)] ${
            isMobile
              ? 'px-3.5 py-3'
              : 'rounded-2xl border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-6'
          }`}
        >
          <div
            className={`grid gap-x-5 gap-y-5 ${
              isMobile
                ? 'grid-cols-1'
                : 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
            }`}
          >
            {yearMonths.map((m) => (
              <div key={m.monthIndex} className="space-y-1.5">
                <button
                  type="button"
                  onClick={() => openMonth(m.monthIndex)}
                  className={`text-sm font-semibold transition-colors hover:text-[color:var(--accent)] ${
                    m.monthIndex === now.getMonth() && primaryDisplayDay.year === now.getFullYear()
                      ? 'text-[color:var(--accent)]'
                      : 'text-[color:var(--text-primary)]'
                  }`}
                >
                  {m.name}
                </button>
                <div className="grid grid-cols-7 gap-0.5 text-center text-10 text-[color:var(--text-muted)]">
                  {Array.from({ length: 7 }, (_, index) => formatWeekday(new Date(2024, 0, index + 1), 'narrow')).map((w, index) => (
                    <span key={index} className="py-0.5">
                      {w}
                    </span>
                  ))}
                  {m.cells.map((cell, idx) => (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => (cell.inMonth ? openDate(m.monthIndex, cell.dayNum) : openMonth(m.monthIndex))}
                      className={`h-5 sm:h-6 rounded-md text-10-5 sm:text-11 tabular-nums flex items-center justify-center transition-colors ${
                        !cell.inMonth
                          ? 'text-[color:var(--text-muted)]'
                          : cell.isToday
                          ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)] font-semibold'
                          : cell.density === 2
                          ? 'bg-[color:var(--accent-muted)] text-[color:var(--text-primary)] font-medium'
                          : cell.density === 1
                          ? 'bg-[color:var(--accent-soft)] text-[color:var(--text-primary)]'
                          : 'text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]'
                      }`}
                    >
                      {cell.dayNum}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ==================== 2. MONTH & MULTI-WEEK VIEWS ==================== */}
      {(viewMode === 'month' || viewMode === 'multiWeek') && (
        <div ref={monthSlideRef} {...monthSwipeHandlers} className="flex-1 flex flex-col min-h-0 touch-pan-y will-change-transform">
          <div
            className={`flex-1 flex flex-col bg-[color:var(--surface)] overflow-hidden ${
              isMobile
                ? 'border-t border-[color:var(--border-hairline)]'
                : 'rounded-2xl border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)]'
            }`}
          >
            {/* Weekday Header */}
            <div className="grid grid-cols-7 border-b border-[color:var(--border-hairline)] bg-[color:var(--sidebar)] shrink-0">
              {Array.from({ length: 7 }, (_, index) => formatWeekday(new Date(2024, 0, index + 1), isMobile ? 'narrow' : 'short')).map((day, idx) => (
                <div
                  key={idx}
                  className={`py-2 text-center text-11 font-medium ${
                    idx >= 5
                      ? 'text-[color:var(--priority-high)]'
                      : 'text-[color:var(--text-secondary)]'
                  }`}
                >
                  {day}
                </div>
              ))}
            </div>

            {/* Full-Width 7-Column Grid (NO horizontal scroll on mobile!) */}
            <div
              className={`flex-1 grid grid-cols-7 divide-x divide-y divide-[color:var(--border-hairline)] overflow-y-auto ${
                viewMode === 'month'
                  ? monthCells.length === 42 ? 'grid-rows-6' : monthCells.length === 28 ? 'grid-rows-4' : 'grid-rows-5'
                  : multiWeekCount === 2
                  ? 'grid-rows-2'
                  : 'grid-rows-3'
              }`}
            >
              {monthCells.map((cell) => {
                const isSelected = selectedMonthDate === cell.dateStr;
                const maxEvents =
                  viewMode === 'multiWeek' && multiWeekCount === 2 ? 5 : 3;
                return (
                  <button
                    key={cell.dateStr}
                    type="button"
                    onClick={() => setSelectedMonthDate(cell.dateStr)}
                    className={`min-w-0 text-left flex flex-col justify-start transition-colors relative ${
                      isMobile ? 'p-1 min-h-[calc(76*var(--u))]' : 'p-2 min-h-[calc(84*var(--u))]'
                    } ${
                      !cell.isCurrentMonth
                        ? 'opacity-45 bg-[color:var(--surface-inset)]'
                        : isSelected
                        ? 'bg-[color:var(--accent-soft)]'
                        : 'bg-[color:var(--surface)] hover:bg-[color:var(--surface-hover)]'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className={`inline-flex items-center justify-center rounded-full font-semibold tabular-nums ${
                          isMobile ? 'w-5 h-5 text-11' : 'w-6 h-6 text-xs'
                        } ${
                          cell.isToday
                            ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)]'
                            : 'text-[color:var(--text-primary)]'
                        }`}
                      >
                        {cell.dayNum}
                      </span>
                      {showChineseCalendar && cell.badge && !isMobile && (
                        <span
                          className={`text-10 font-medium px-1 rounded ${
                            cell.badge === 'off'
                              ? 'font-semibold text-[color:var(--text-secondary)] bg-[color:var(--surface-subtle)]'
                              : 'text-[color:var(--text-muted)]'
                          }`}
                        >
                          {t(cell.badge === 'off' ? 'calendar.offDay' : 'calendar.workDay')}
                        </span>
                      )}
                    </div>

                    {showChineseCalendar && (
                      <div
                        className={`mt-0.5 truncate ${
                          isMobile ? 'text-10' : 'text-10-5'
                        } ${
                          cell.solarTerm
                            ? 'text-[color:var(--priority-high)] font-medium'
                            : 'text-[color:var(--text-muted)]'
                        }`}
                      >
                        {cell.solarTerm ?? (locale === 'en-US' ? lunarDay(cell.dateObj) : cell.lunar)}
                      </div>
                    )}

                    {cell.events.length > 0 && (
                      <div className="mt-1 space-y-0.5 w-full">
                        {cell.events.slice(0, maxEvents).map((ev) => {
                          const colors = getBlockTextColors(ev.color, currentBlockOpacity(ev.opacity), isDark);
                          return (
                            <div
                              key={ev.id}
                              className={`calendar-event-surface calendar-event-inline calendar-event-title leading-tight truncate font-medium ${
                                isMobile
                                  ? 'text-10 px-1 py-0.5'
                                  : 'text-11 px-1.5 py-0.5'
                              }`}
                              style={{ ...calendarEventStyle(colors), ...(ev.completed ? { opacity: 0.48, filter: 'saturate(0.35)' } : {}) }}
                            >
                              {ev.completed && <Check aria-label={t('tasks.completed')} className="inline-block h-2 w-2 mr-0.5" />}
                              {ev.isPinned && <TaskPinIndicator className="mr-0.5 inline-block size-2.5" />}
                              <span className={ev.completed ? 'opacity-60' : ''}>{ev.title}</span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {activeMonthCell && (
            <div
              className={`bg-[color:var(--surface-inset)] border-t sm:border border-[color:var(--border-hairline)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 shrink-0 ${
                isMobile ? '' : 'rounded-2xl mt-3'
              }`}
            >
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-[color:var(--text-primary)] tabular-nums">
                  {activeMonthCell.dateStr}
                </span>
                {showChineseCalendar && (
                  <span className="text-[color:var(--text-secondary)]">
                    {t('calendar.lunarDate', { date: locale === 'en-US' ? lunarDay(activeMonthCell.dateObj) : activeMonthCell.lunar })}
                    {activeMonthCell.solarTerm && ` · ${activeMonthCell.solarTerm}`}
                  </span>
                )}
              </div>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-[color:var(--text-secondary)]">
                {activeMonthCell.events.length > 0
                  ? activeMonthCell.events.map((event) => (
                    <button key={event.id} type="button" onClick={() => onOpenTask(event.id)} className="max-w-40 truncate hover:text-[color:var(--accent)]">
                      {event.isPinned && <TaskPinIndicator className="mr-0.5 inline-block size-3" />}{event.title}
                    </button>
                  ))
                  : t('calendar.noSchedule')}
              </div>
            </div>
          )}
        </div>
      )}

      {/* ==================== 3. AGENDA & TIMELINE (GANTT) VIEWS ==================== */}
      {viewMode === 'agenda' && (
        <AgendaView byDay={byDay} abandonedByDay={abandonedByDay} now={now} isDark={isDark} isMobile={isMobile} opacityFor={currentBlockOpacity} onOpenTask={onOpenTask} onRestoreTask={restoreTask} onScheduleTask={() => openQuickCreateForDay(calendarDay(todayOffset, now))} />
      )}
      {viewMode === 'timeline' && (
        <TimelineGanttView anchorOffset={anchorOffset} byDay={byDay} now={now} isDark={isDark} isMobile={isMobile} opacityFor={currentBlockOpacity} onOpenTask={onOpenTask} onShift={(days) => setAnchorOffset((current) => current + days)} onToday={jumpToToday} onScheduleTask={() => openQuickCreateForDay(anchorDay)} />
      )}

      {/* ==================== 4. TIMELINE VIEWS (EDGE-TO-EDGE ON MOBILE, FULL FIT ALL 7 DAYS!) ==================== */}
      {isTimelineView && (
        <div className="calendar-week-shell relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <div ref={timelineSlideRef} className="flex flex-1 flex-col min-h-0 will-change-transform">
          {/* Sticky Day Column Header Row (Full-Width Fit, Zero Horizontal Scroll!) */}
          <div
            className="calendar-week-header grid shrink-0 select-none border-b"
            style={{
              gridTemplateColumns: `${isMobile ? '28px' : '54px'} repeat(${visibleDays.length}, minmax(0, 1fr))`,
            }}
          >
            <div className="py-2 text-center text-10 text-[color:var(--text-muted)]">
              {isMobile ? '' : t('calendar.time')}
            </div>
            {visibleDays.map((d) => (
              <button
                key={d.dayIndex}
                type="button"
                onClick={() => setAnchorOffset(d.dayIndex)}
                aria-current={d.isToday ? 'date' : undefined}
                className={`calendar-week-day border-l text-center ${isMobile ? 'px-0 py-1.5' : 'px-1 py-2'}`}
              >
                <div className={`flex items-center justify-center gap-0.5 whitespace-nowrap text-10-5 ${d.isToday ? 'calendar-week-today' : 'text-[color:var(--text-secondary)]'}`}>
                  <span>{isMobile ? d.weekdayShort : d.weekday}</span>
                  {showChineseCalendar && d.badge && !isMobile && (
                    <span
                      className={`text-10 ${
                        d.badge === 'off'
                          ? 'text-[color:var(--text-secondary)] font-medium'
                          : 'text-[color:var(--text-muted)]'
                      }`}
                    >
                      {t(d.badge === 'off' ? 'calendar.offDay' : 'calendar.workDay')}
                    </span>
                  )}
                </div>
                <div className="flex items-center justify-center mt-1">
                  <span
                    className={`inline-flex size-[27px] items-center justify-center rounded-full text-13 font-semibold tabular-nums ${d.isToday ? 'calendar-week-today-date' : 'text-[color:var(--text-primary)]'}`}
                  >
                    {d.dateNum}
                  </span>
                </div>
                {showChineseCalendar && !isMobile && (
                  <div className="text-10 text-[color:var(--text-muted)] mt-0.5 whitespace-nowrap">
                    {d.solarTerm ?? (locale === 'en-US' ? lunarDay(d.dateObj) : d.lunar)}
                  </div>
                )}
              </button>
            ))}
          </div>


          {hasAllDay && (
            <div
              className="calendar-week-allday grid shrink-0 border-b"
              style={{ gridTemplateColumns: `${isMobile ? '28px' : '54px'} repeat(${visibleDays.length}, minmax(0, 1fr))` }}
            >
              <div className="self-center text-center text-10 text-[color:var(--text-muted)]">{t('calendar.allDay')}</div>
              {visibleDays.map((day) => (
                <div key={day.dayIndex} className="calendar-week-day min-w-0 max-h-14 space-y-0.5 overflow-y-auto border-l px-1 py-[5px]">
                  {(byDay.get(day.dayIndex) ?? []).filter((block) => block.allDay).map((block) => {
                    const colors = getBlockTextColors(block.color, currentBlockOpacity(block.opacity), isDark);
                    const completed = block.task.status === 'completed';
                    return (
                      <button
                        key={block.task.id}
                        type="button"
                        onClick={() => onOpenTask(block.task.id)}
                        className="calendar-event-surface calendar-all-day-chip calendar-event-title block w-full text-left"
                        style={{ ...calendarEventStyle(colors), ...(completed ? { opacity: 0.48, filter: 'saturate(0.35)' } : {}) }}
                      >
                        {completed && <Check className="inline-block mr-0.5 h-2.5 w-2.5" aria-label={t('tasks.completed')} />}
                        {block.task.isPinned && <TaskPinIndicator className="mr-0.5 inline-block size-2.5" />}
                        {block.task.title}
                      </button>
                    );
                  })}
                  {(abandonedByDay.get(day.dayIndex) ?? []).filter((block) => block.allDay).map((block) => (
                    <button
                      key={`abandoned-allday-${block.task.id}`}
                      type="button"
                      onClick={() => onOpenTask(block.task.id)}
                      className="block w-full truncate rounded border border-dashed border-[color:var(--border-hairline)] px-0.5 sm:px-1 py-0.5 text-left text-10 sm:text-10-5 leading-tight font-medium text-[color:var(--text-muted)] line-through opacity-72 hover:opacity-100 transition-opacity"
                      style={{ borderLeftStyle: 'solid', borderLeftWidth: 3, borderLeftColor: getBlockTextColors(block.color, currentBlockOpacity(block.opacity), isDark).accent }}
                    >
                      <Ban className="mr-0.5 inline-block h-2.5 w-2.5" aria-hidden="true" aria-label={t('tasks.abandoned')} />
                      {block.task.isPinned && <TaskPinIndicator className="mr-0.5 inline-block size-2.5" />}
                      {block.task.title}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}

          {/* Vertically Scrollable Hourly Grid (Zero Horizontal Scroll!) */}
          <div
            ref={timelineScrollRef}
            {...handlers}
            className="calendar-event-grid flex-1 touch-pan-y overscroll-contain overflow-y-auto overflow-x-hidden relative"
          >
            <div
              className="grid relative"
              style={{
                gridTemplateColumns: `${isMobile ? '28px' : '54px'} minmax(0, 1fr)`,
                height,
              }}
            >
              {/* Ultra-Slim Left Hour Axis (28px on Mobile: "08", "09"...) */}
              <div className="relative select-none">
                {hours.map(({ minute, top }) => (
                  <div
                    key={minute}
                    className={`absolute w-full text-right font-mono-num text-[color:var(--text-muted)] ${
                      isMobile ? 'pr-1 text-10' : 'pr-2 text-11'
                    }`}
                    style={{ top: Math.max(4, top - 7) }}
                  >
                    {isMobile ? String(minute / 60).padStart(2, '0') : clockTime(minute)}
                  </div>
                ))}
                {hours.some(({ minute }) => minute === 1380) && (
                  <div
                    className={`absolute w-full text-right font-mono-num text-[color:var(--text-muted)] ${isMobile ? 'pr-1 text-10' : 'pr-2 text-11'}`}
                    style={{ top: yFor(1440) - 12 }}
                  >
                    {isMobile ? '24' : '24:00'}
                  </div>
                )}

              </div>

              {/* Day Columns Wrapper */}
              <div
                ref={columnsContainerRef}
                className="grid relative"
                style={{
                  gridTemplateColumns: `repeat(${visibleDays.length}, minmax(0, 1fr))`,
                }}
              >
                {visibleDays.map((col, columnIndex) => {
                  const activeTimedBlocks = tasks[columnIndex] ?? [];
                  const abandonedTimedBlocks = (abandonedByDay.get(col.dayIndex) ?? []).filter((block) => !block.allDay);
                  const dense = layoutDenseBlocks([...activeTimedBlocks, ...abandonedTimedBlocks]);
                  const positionedBlocks = dense.blocks.filter((block) => !block.overflow);
                  const overflowBlocks = dense.blocks.filter((block) => block.overflow).map((block) => block.item);
                  const isDenseCol =
                    (isMobile && visibleDays.length >= 4) ||
                    (!isMobile && visibleDays.length >= 9);

                  return (
                    <div
                      key={col.dayIndex}
                      className="calendar-week-day relative border-l"
                    >
                      {/* Hourly Slots */}
                      {hours.map(({ minute, top }) => (
                        <div
                          key={minute}
                          className="calendar-week-hour group absolute inset-x-0 cursor-pointer border-b transition-colors hover:bg-[color:var(--surface-hover)]"
                          style={{
                            top,
                            height: hourHeight,
                          }}
                        >
                          {!isMobile && (
                            <span className="opacity-0 group-hover:opacity-100 text-10 text-[color:var(--text-muted)] pl-1 pt-0.5 inline-flex items-center gap-0.5 pointer-events-none transition-opacity">
                              <Plus className="w-2.5 h-2.5" />
                              {clockTime(minute)}
                            </span>
                          )}
                        </div>
                      ))}

                      {/* Current Time Line on Today */}
                      {col.isToday && !folds.some((band) => band.folded && nowMinute >= band.start && nowMinute < band.end) && (
                        <div
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 z-10 flex h-1.5 -translate-y-1/2 items-center"
                          style={{
                            top: yFor(nowMinute),
                          }}
                        >
                          <span className="calendar-now-dot absolute left-0 rounded-full" />
                          <div className="calendar-now-line w-full" />
                        </div>
                      )}

                      {creation && !flight && creation.range.day === columnIndex && (
                        <div
                          className="absolute left-1.5 right-1.5 z-30 pointer-events-none text-11 font-semibold font-mono-num tabular-nums text-[color:var(--accent)] truncate"
                          style={{ top: yFor(creation.range.start) + 4 }}
                        >
                          {clockTime(creation.range.start)}–{clockTime(creation.range.end)}
                        </div>
                      )}
                      {dragPreview && columnIndex >= dragPreview.range.day && columnIndex <= (dragPreview.range.endDay ?? dragPreview.range.day) && (
                        <div
                          className="absolute left-0.5 right-0.5 z-20 rounded-lg border-2 border-dashed pointer-events-none px-1 py-0.5 flex flex-col justify-between"
                          style={{
                            top: yFor(previewSpan(columnIndex).start) + 1,
                            height: Math.max(yFor(previewSpan(columnIndex).end) - yFor(previewSpan(columnIndex).start) - 2, 22),
                            borderColor: dragPreview.color,
                            backgroundColor: dragPreview.background,
                            ...(creation && !flight ? { boxShadow: 'var(--focus-ring)' } : {}),
                          }}
                        />
                      )}
                      {/* Positioned Timeblocks (High-density mobile style + Overlap Side-by-Side) */}
                      {positionedBlocks.map(
                        ({ item: tb, lane: colIndex, lanes: colCount, zeroDuration }) => {
                          const isAbandoned = tb.task.status === 'abandoned';
                          const hasOverlap = colCount > 1;
                          const fullHeight = yFor(tb.range.end) - yFor(tb.range.start);
                          const gutterY = fullHeight > 30 ? 1.5 : 1;
                          const topPx = yFor(tb.range.start) + gutterY;
                          const heightPx = zeroDuration
                            ? ZERO_DURATION_MIN_HEIGHT
                            : Math.max(fullHeight - gutterY * 2, 24);
                          const textColors = getBlockTextColors(tb.color, currentBlockOpacity(tb.opacity), isDark);
                          const widthPct = zeroDuration ? 100 : 100 / colCount;
                          const leftPct = colIndex * widthPct;
                          const gutter = isMobile ? 1 : 4;

                          if (isAbandoned) {
                            return (
                              <div
                                key={`${tb.task.id}-${tb.range.start}`}
                                data-abandoned-block
                                role="button"
                                tabIndex={0}
                                aria-label={t('calendar.abandonedTaskAction', { title: tb.task.title })}
                                onKeyDown={(event) => {
                                  if (event.key !== 'Enter' && event.key !== ' ') return;
                                  event.preventDefault();
                                  onOpenTask(tb.task.id);
                                }}
                                onPointerDown={(event) => event.stopPropagation()}
                                onClick={() => onOpenTask(tb.task.id)}
                                className={`group absolute z-10 overflow-hidden select-none cursor-pointer opacity-70 hover:opacity-95 focus-visible:opacity-100 transition-opacity border border-dashed fv-focus-ring ${
                                  isDenseCol
                                    ? 'rounded-[calc(6*var(--u))] px-1 py-0.5'
                                    : hasOverlap
                                    ? 'rounded-[calc(8*var(--u))] px-1.5 py-1'
                                    : 'rounded-[calc(8*var(--u))] px-1.5 py-1'
                                } ${hasOverlap ? 'ring-1 ring-[color:var(--surface)]' : ''}`}
                                style={{
                                  top: `${topPx}px`,
                                  height: `${heightPx}px`,
                                  left: `calc(${leftPct}% + ${gutter}px)`,
                                  width: `calc(${widthPct}% - ${gutter * 2}px)`,
                                  borderColor: textColors.border,
                                  borderLeftStyle: 'solid',
                                  borderLeftWidth: isDenseCol ? '2.5px' : '3px',
                                  borderLeftColor: textColors.accent,
                                  backgroundImage: GHOST_STRIPES,
                                  backgroundColor: textColors.background,
                                  ...(tb.continuesAfter ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 } : {}),
                                  ...(tb.continuesBefore ? { borderTopLeftRadius: 0, borderTopRightRadius: 0 } : {}),
                                }}
                              >
                                <div className="flex items-start justify-between gap-0.5 min-w-0">
                                  <span
                                    className={`min-w-0 flex-1 truncate font-semibold text-[color:var(--text-muted)] line-through ${
                                      isDenseCol ? 'text-10 leading-[1.2]' : hasOverlap ? 'text-10-5 leading-tight' : 'text-11 leading-tight'
                                    }`}
                                  >
                                    {tb.task.isPinned && <TaskPinIndicator className="mr-0.5 inline-block size-2.5" />}{tb.task.title}
                                  </span>
                                  <Ban className="shrink-0 mt-0.5 text-[color:var(--text-muted)] size-3" aria-hidden="true" />
                                </div>
                                {!isDenseCol && heightPx >= 36 && (
                                  <span className="block text-10 text-[color:var(--text-muted)] dark:text-[color:var(--text-muted)] opacity-80">{t('tasks.abandoned')}</span>
                                )}
                              </div>
                            );
                          }

                          const isBeingDragged = Boolean(flight && flight.item.task.id === tb.task.id && flight.phase !== 'drop');
                          const completed = tb.task.status === 'completed';
                          const compact = isDenseCol || hasOverlap || isMobile || heightPx < 30;
                          const shape = checkButtonShape({ dense: isDenseCol, mobile: isMobile, interactive: Boolean(onToggleTask) });

                          return (
                            <div
                              key={tb.task.id}
                              data-task-id={tb.task.id}
                              role="button"
                              tabIndex={0}
                              title={tb.task.title}
                              onClick={(event) => {
                                if ((event.target as Element).closest('button, [data-resize]')) return;
                                handleTaskClick(tb.task.id);
                              }}
                              onKeyDown={(event) => {
                                if (event.key !== 'Enter' && event.key !== ' ') return;
                                event.preventDefault();
                                onOpenTask(tb.task.id);
                              }}
                              className={`calendar-event-surface calendar-event-card group absolute z-10 hover:z-20 transition-shadow overflow-hidden select-none ${isMobile ? 'touch-pan-y' : 'touch-none'} ${compact ? 'calendar-event-card--compact' : ''} ${onToggleTask ? 'calendar-event-card--with-completion' : ''} ${
                                isBeingDragged ? 'calendar-event-card--dragging cursor-grabbing' : 'cursor-grab hover:shadow-md'
                              }`}
                              style={{
                                ...calendarEventStyle(textColors),
                                top: `${topPx}px`,
                                height: `${heightPx}px`,
                                left: `calc(${leftPct}% + ${gutter}px)`,
                                width: `calc(${widthPct}% - ${gutter * 2}px)`,
                                ...(tb.continuesAfter ? { borderBottomLeftRadius: 0, borderBottomRightRadius: 0 } : {}),
                                ...(tb.continuesBefore ? { borderTopLeftRadius: 0, borderTopRightRadius: 0 } : {}),
                                ...(completed ? { opacity: 0.48, filter: 'saturate(0.35)' } : {}),
                                ...(isBeingDragged ? { opacity: 1, filter: 'none' } : {}),
                              }}
                            >
                              {tb.continuesBefore && (
                                <div aria-hidden="true" className="mb-0.5 text-10 font-semibold leading-none opacity-75 whitespace-nowrap" style={{ color: textColors.secondary }}>{t('calendar.continued')}</div>
                              )}
                              <div className="calendar-event-heading">
                                {shape.interactive ? (
                                  <button
                                    type="button"
                                    data-complete-toggle
                                    aria-pressed={completed}
                                    aria-label={completed ? t('calendar.undoTaskCompletion', { title: tb.task.title }) : t('calendar.completeTask', { title: tb.task.title })}
                                    onPointerDown={(event) => event.stopPropagation()}
                                    onPointerUp={(event) => event.stopPropagation()}
                                    onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') event.stopPropagation(); }}
                                    onKeyUp={(event) => event.stopPropagation()}
                                    onClick={(event) => { event.stopPropagation(); void toggleCardTask(tb.task.id, !completed); }}
                                    className="calendar-event-complete cursor-pointer before:absolute before:-inset-1 before:content-[''] fv-focus-ring"
                                  >
                                    {completed && <Check className="size-2.5" strokeWidth={3.2} aria-hidden="true" />}
                                  </button>
                                ) : completed && <Check className="mt-0.5 size-3 shrink-0" strokeWidth={3.2} role="img" aria-label={t('tasks.completed')} />}
                                <span className="calendar-event-title">
                                  {tb.task.isPinned && <TaskPinIndicator className="mr-0.5 inline-block size-2.5" />}{tb.task.title}
                                </span>
                                {!isDenseCol && !hasOverlap && !isMobile && <GripVertical className="calendar-event-grip" aria-hidden="true" />}
                              </div>

                              {heightPx >= (isDenseCol ? 44 : 40) && (
                                <div className="calendar-event-meta">{clockTime(tb.range.start)}–{clockTime(tb.range.end)}</div>
                              )}

                              {heightPx >= 62 && !compact && tb.tag && <div className="calendar-event-tag">{tb.tag}</div>}

                              {tb.continuesAfter && (
                                <span aria-hidden="true" className="absolute right-1 bottom-0.5 text-10 font-semibold leading-none opacity-75" style={{ color: textColors.secondary }}>{t('calendar.continuesTomorrow')}</span>
                              )}
                              {/* Bottom 15-Minute Resize Handle */}
                              <div
                                data-resize="end"
                                title={t('calendar.resizeBlock')}
                                className={`absolute left-0 right-0 bottom-0 h-2.5 cursor-ns-resize flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity ${tb.continuesAfter || tb.continuesBefore ? 'hidden' : ''}`}
                              >
                                <span
                                  className="w-6 h-1 rounded-full"
                                  style={{
                                    backgroundColor: textColors.secondary,
                                  }}
                                />
                              </div>
                            </div>
                          );
                        }
                      )}
                      {overflowBlocks.length > 0 && (
                        <button
                          type="button"
                          data-dense-overflow
                          onClick={(event) => openDenseList(event, overflowBlocks)}
                          aria-label={t('calendar.expandOtherTasks', { count: overflowBlocks.length })}
                          className="fv-target-24 absolute right-1 top-1 z-20 grid h-5 min-w-5 place-items-center rounded-full bg-[color:var(--accent)] px-1 text-10 font-semibold text-[color:var(--on-accent)] shadow-sm hover:brightness-[0.97]"
                        >
                          +{overflowBlocks.length}
                        </button>
                      )}
                    </div>
                  );
                })}
                {ghostPop && renderGhostPopover()}
                {folds.filter((band) => band.end > band.start).map((band) => (
                  <button
                    key={band.start}
                    type="button"
                    data-fold-control
                    aria-expanded={!band.folded}
                    onClick={() => setFold(band)}
                    className="fv-target-24 absolute inset-x-0 z-[9] flex items-center justify-center gap-1.5 leading-none fv-focus-ring fv-focus-ring-inset"
                    data-hit-align={band.top === 0 ? 'start' : height - band.top - foldBarHeight < 3 ? 'end' : undefined}
                    style={{ top: band.top, height: foldBarHeight }}
                  >
                    <span>{clockTime(band.start)}–{clockTime(band.end)}</span>
                    {band.folded && visibleDays.some((day) => day.isToday) && nowMinute >= band.start && nowMinute < band.end && (
                      <span data-now-dot role="img" aria-label={t('calendar.currentTimeHere')} className="calendar-now-dot shrink-0 rounded-full" />
                    )}
                  </button>
                ))}
              </div>
            </div>
          </div>

          </div>

          {/* Subtle Swipe Pagination Feedback Toast */}
          {swipeToast && (
            <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 z-30 px-3.5 py-1.5 rounded-full bg-[color:var(--text-primary)] text-[color:var(--canvas)] text-xs font-medium shadow-[var(--fv-shadow-md)] whitespace-nowrap animate-fade-in">
              {swipeToast}
            </div>
          )}
        </div>
      )}

      {renderDragOverlay()}
      {completionUndo && (
        <div className="pointer-events-none absolute inset-x-0 bottom-20 z-30 flex justify-center px-4">
          <CompletionUndoSnackbar notice={completionUndo} onUndo={() => void undoCompletion()} />
        </div>
      )}
      <CalendarQuickCreate value={quickCreate} customLists={customLists} availableTags={availableTags} onUpsertTag={onUpsertTag} onAddTask={onAddTask ?? (() => undefined)} onClose={() => setQuickCreate(null)} />
      {notice && (
        <div role="alert" className="absolute left-4 right-4 bottom-20 z-30 flex items-center justify-between gap-3 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-3.5 py-2 text-xs text-[color:var(--priority-high)] shadow-[var(--fv-shadow-md)]">
          {notice}
          <button type="button" onClick={() => setNotice('')} aria-label={t('calendar.dismissNotice')}><X className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  );
};
