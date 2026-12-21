import type React from 'react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { calendarDay, calendarOffset, calendarYear, weekStart, type CalendarBlock } from '../../features/calendar/calendarData';
import { getCalendarWheelDirection } from '../../features/calendar/wheelDirection';
import { createWheelPageState, wheelPageStep } from '../../features/calendar/wheelPaging';
import { formatDate, formatMonthYear, useI18n } from '../../i18n';
import { getViewItems, resetSlide, SLIDE_EASING, type CalendarViewMode, type MonthCell } from './calendarTypes';

interface UseCalendarNavigationOptions {
  isMobile: boolean;
  byDay: Map<number, CalendarBlock[]>;
}

export function useCalendarNavigation({ isMobile, byDay }: UseCalendarNavigationOptions) {
  const { t, locale } = useI18n();
  const viewItems = getViewItems(t);
  const maxMultiDays = isMobile ? 7 : 14;
  const minMultiDays = 2;

  const [now, setNow] = useState(() => new Date());
  const todayOffset = calendarOffset(now);
  const [viewMode, setViewMode] = useState<CalendarViewMode>('week');
  const [multiDayCount, setMultiDayCount] = useState(isMobile ? 4 : 3);
  const [multiDayDraft, setMultiDayDraft] = useState(isMobile ? '4' : '3');
  const [multiWeekCount, setMultiWeekCount] = useState<2 | 3>(2);
  const [anchorOffset, setAnchorOffset] = useState(() => calendarOffset(new Date()));
  const [selectedMonthDate, setSelectedMonthDate] = useState(() => calendarDay(calendarOffset(new Date()), new Date()).dateStr);
  const [swipeToast, setSwipeToast] = useState<string | null>(null);

  const toastTimerRef = useRef<number | null>(null);
  const timelineSlideRef = useRef<HTMLDivElement | null>(null);
  const monthSlideRef = useRef<HTMLDivElement | null>(null);
  const slideDir = useRef<-1 | 0 | 1>(0);
  const monthSwipe = useRef<{ id: number; x: number; y: number; locked: boolean } | null>(null);

  const isTimelineView = viewMode === 'week' || viewMode === 'multiDay' || viewMode === 'day';

  const visibleDays = useMemo(() => {
    const start = viewMode === 'week' || viewMode === 'multiWeek' ? weekStart(anchorOffset) : anchorOffset;
    const count = viewMode === 'day' ? 1 : viewMode === 'multiDay' ? multiDayCount : 7;
    return Array.from({ length: count }, (_, index) => calendarDay(start + index, now));
  }, [viewMode, anchorOffset, multiDayCount, now, locale]);

  const anchorDay = calendarDay(anchorOffset, now);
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

  const monthCells = useMemo<MonthCell[]>(() => Array.from({ length: cellCount }, (_, index) => {
    const day = calendarDay(cellStart + index, now);
    return {
      ...day,
      dayNum: day.dateNum,
      festival: day.lunar === '冬至' || day.lunar === '大雪' ? day.lunar : undefined,
      isCurrentMonth: viewMode === 'multiWeek' || day.month === anchorDay.month,
      events: (byDay.get(day.dayIndex) ?? []).map((block) => ({
        id: block.task.id,
        title: block.task.title,
        color: block.color,
        opacity: block.opacity,
        completed: block.task.status === 'completed',
      })),
    };
  }), [cellStart, cellCount, now, viewMode, anchorDay.month, byDay, locale]);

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
      { duration: 240, easing: SLIDE_EASING },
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

  const currentViewLabel =
    viewMode === 'multiDay'
      ? t('calendar.nDayView', { count: multiDayCount })
      : viewMode === 'multiWeek'
      ? t('calendar.nWeekView', { count: multiWeekCount })
      : viewItems.find((v) => v.id === viewMode)?.label || t('calendar.weekView');

  return {
    now,
    viewItems,
    maxMultiDays,
    minMultiDays,
    viewMode,
    setViewMode,
    multiDayCount,
    setMultiDayCount,
    multiDayDraft,
    setMultiDayDraft,
    multiWeekCount,
    setMultiWeekCount,
    anchorOffset,
    setAnchorOffset,
    selectedMonthDate,
    setSelectedMonthDate,
    swipeToast,
    timelineSlideRef,
    monthSlideRef,
    isTimelineView,
    visibleDays,
    primaryDisplayDay,
    headerMonthLabel,
    yearMonths,
    monthCells,
    activeMonthCell,
    currentViewLabel,
    paginateWindow,
    dragSlide,
    settleSlide,
    monthSwipeHandlers,
    jumpToToday,
    openMonth,
    openDate,
    commitMultiDayCount,
  };
}
