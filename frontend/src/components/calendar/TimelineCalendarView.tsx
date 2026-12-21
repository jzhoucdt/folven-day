import { Ban, Check, GripVertical, Plus } from 'lucide-react';
import { motion } from 'motion/react';
import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { CalendarBlock } from '../../features/calendar/calendarData';
import { calendarEventStyle } from '../../features/calendar/calendarPalettes';
import { checkButtonShape } from '../../features/calendar/completionToggle';
import { clockTime, foldBarHeight, layoutDenseBlocks, snapStep, ZERO_DURATION_MIN_HEIGHT } from '../../features/calendar/timeline';
import type { useCalendarTimeline } from '../../features/calendar/useCalendarTimeline';
import { useI18n } from '../../i18n';
import { formatDuration } from '../../utils/calendarLayout';
import { getBlockTextColors } from '../../utils/colorUtils';
import { lunarDay } from '../../utils/viewData';
import { GHOST_STRIPES, type CalendarDay, type CalendarViewMode, type GhostPop } from './calendarTypes';

interface TimelineCalendarViewProps {
  isDark: boolean;
  isMobile: boolean;
  viewMode: CalendarViewMode;
  anchorOffset: number;
  visibleDays: CalendarDay[];
  byDay: Map<number, CalendarBlock[]>;
  abandonedByDay: Map<number, CalendarBlock[]>;
  timeline: ReturnType<typeof useCalendarTimeline>;
  timelineSlideRef: React.RefObject<HTMLDivElement | null>;
  swipeToast: string | null;
  hasToggleTask: boolean;
  currentBlockOpacity: (opacity: number) => number;
  onSelectDay: (dayIndex: number) => void;
  onOpenTask: (id: string) => void;
  onToggleCardTask: (id: string, completed: boolean) => Promise<void>;
}

export function TimelineCalendarView({
  isDark,
  isMobile,
  viewMode,
  anchorOffset,
  visibleDays,
  byDay,
  abandonedByDay,
  timeline,
  timelineSlideRef,
  swipeToast,
  hasToggleTask,
  currentBlockOpacity,
  onSelectDay,
  onOpenTask,
  onToggleCardTask,
}: TimelineCalendarViewProps) {
  const { t, locale } = useI18n();
  const [ghostPop, setGhostPop] = useState<GhostPop | null>(null);
  const ghostPopRef = useRef<HTMLDivElement | null>(null);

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

  const {
    hours, folds, setFold, height, yFor, tasks, nowMinute, hourHeight,
    timelineScrollRef, columnsContainerRef, handlers, handleTaskClick, flight, creation, tier,
  } = timeline;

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
                <span className="min-w-0 flex-1 truncate text-xs text-[color:var(--text-primary)]">{block.task.title}</span>
              </button>
            </div>
          ))}
        </div>
      </div>,
      document.body,
    );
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

  return (
    <>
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
                onClick={() => onSelectDay(d.dayIndex)}
                aria-current={d.isToday ? 'date' : undefined}
                className={`calendar-week-day border-l text-center ${isMobile ? 'px-0 py-1.5' : 'px-1 py-2'}`}
              >
                <div className={`flex items-center justify-center gap-0.5 whitespace-nowrap text-10-5 ${d.isToday ? 'calendar-week-today' : 'text-[color:var(--text-secondary)]'}`}>
                  <span>{isMobile ? d.weekdayShort : d.weekday}</span>
                  {!isMobile && (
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
                {!isMobile && (
                  <div className="text-10 text-[color:var(--text-muted)] mt-0.5 whitespace-nowrap">
                    {locale === 'en-US' ? lunarDay(d.dateObj) : d.lunar}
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
                                className={`group absolute z-10 overflow-hidden select-none cursor-pointer opacity-70 hover:opacity-95 focus-visible:opacity-100 transition-opacity border border-dashed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] ${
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
                                    {tb.task.title}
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
                          const shape = checkButtonShape({ dense: isDenseCol, mobile: isMobile, interactive: hasToggleTask });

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
                              className={`calendar-event-surface calendar-event-card group absolute z-10 hover:z-20 transition-shadow overflow-hidden select-none ${isMobile ? 'touch-pan-y' : 'touch-none'} ${compact ? 'calendar-event-card--compact' : ''} ${hasToggleTask ? 'calendar-event-card--with-completion' : ''} ${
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
                                    onClick={(event) => { event.stopPropagation(); void onToggleCardTask(tb.task.id, !completed); }}
                                    className="calendar-event-complete cursor-pointer before:absolute before:-inset-1 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
                                  >
                                    {completed && <Check className="size-2.5" strokeWidth={3.2} aria-hidden="true" />}
                                  </button>
                                ) : completed && <Check className="mt-0.5 size-3 shrink-0" strokeWidth={3.2} role="img" aria-label={t('tasks.completed')} />}
                                <span className="calendar-event-title">{tb.task.title}</span>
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
                        },
                      )}
                      {overflowBlocks.length > 0 && (
                        <button
                          type="button"
                          data-dense-overflow
                          onClick={(event) => openDenseList(event, overflowBlocks)}
                          aria-label={t('calendar.expandOtherTasks', { count: overflowBlocks.length })}
                          className="absolute right-1 top-1 z-20 grid h-5 min-w-5 place-items-center rounded-full bg-[color:var(--accent)] px-1 text-10 font-semibold text-[color:var(--on-accent)] shadow-sm hover:brightness-[0.97]"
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
                    className="absolute inset-x-0 z-10 flex items-center justify-center gap-1.5 leading-none before:absolute before:inset-x-0 before:-top-[3px] before:-bottom-[3px] before:content-[''] focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-[color:var(--accent)]"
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

      {renderDragOverlay()}
    </>
  );
}
