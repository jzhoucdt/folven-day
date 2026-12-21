import { Check } from 'lucide-react';
import type React from 'react';
import { calendarEventStyle } from '../../features/calendar/calendarPalettes';
import { formatWeekday, useI18n } from '../../i18n';
import { getBlockTextColors } from '../../utils/colorUtils';
import { lunarDay } from '../../utils/viewData';
import type { MonthCell } from './calendarTypes';

interface MonthCalendarViewProps {
  isDark: boolean;
  isMobile: boolean;
  viewMode: 'month' | 'multiWeek';
  multiWeekCount: 2 | 3;
  monthCells: MonthCell[];
  selectedMonthDate: string;
  activeMonthCell: MonthCell | undefined;
  monthSlideRef: React.RefObject<HTMLDivElement | null>;
  monthSwipeHandlers: {
    onPointerDown: (event: React.PointerEvent) => void;
    onPointerMove: (event: React.PointerEvent) => void;
    onPointerUp: (event: React.PointerEvent) => void;
    onPointerCancel: (event: React.PointerEvent) => void;
    onLostPointerCapture: (event: React.PointerEvent) => void;
  };
  currentBlockOpacity: (opacity: number) => number;
  onSelectDate: (dateStr: string) => void;
  onOpenTask: (id: string) => void;
}

export function MonthCalendarView({
  isDark,
  isMobile,
  viewMode,
  multiWeekCount,
  monthCells,
  selectedMonthDate,
  activeMonthCell,
  monthSlideRef,
  monthSwipeHandlers,
  currentBlockOpacity,
  onSelectDate,
  onOpenTask,
}: MonthCalendarViewProps) {
  const { t, locale } = useI18n();

  return (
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
            const maxEvents = viewMode === 'multiWeek' && multiWeekCount === 2 ? 5 : 3;
            return (
              <button
                key={cell.dateStr}
                type="button"
                onClick={() => onSelectDate(cell.dateStr)}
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
                  {cell.badge && !isMobile && (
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

                <div
                  className={`mt-0.5 truncate ${
                    isMobile ? 'text-10' : 'text-10-5'
                  } ${
                    cell.festival
                      ? 'text-[color:var(--priority-high)] font-medium'
                      : 'text-[color:var(--text-muted)]'
                  }`}
                >
                  {locale === 'en-US' ? lunarDay(cell.dateObj) : cell.festival || cell.lunar}
                </div>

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
            <span className="text-[color:var(--text-secondary)]">
              {t('calendar.lunarDate', { date: locale === 'en-US' ? lunarDay(activeMonthCell.dateObj) : activeMonthCell.lunar })}
              {activeMonthCell.festival ? ` · ${activeMonthCell.festival}` : ''}
            </span>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-xs text-[color:var(--text-secondary)]">
            {activeMonthCell.events.length > 0
              ? activeMonthCell.events.map((event) => (
                  <button key={event.id} type="button" onClick={() => onOpenTask(event.id)} className="max-w-40 truncate hover:text-[color:var(--accent)]">
                    {event.title}
                  </button>
                ))
              : t('calendar.noSchedule')}
          </div>
        </div>
      )}
    </div>
  );
}
