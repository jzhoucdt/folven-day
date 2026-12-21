import type { calendarYear } from '../../features/calendar/calendarData';
import { formatWeekday } from '../../i18n';

interface YearCalendarViewProps {
  isMobile: boolean;
  now: Date;
  displayYear: number;
  yearMonths: ReturnType<typeof calendarYear>;
  onOpenMonth: (monthIndex: number, day?: number) => void;
  onOpenDate: (monthIndex: number, day: number) => void;
}

export function YearCalendarView({
  isMobile,
  now,
  displayYear,
  yearMonths,
  onOpenMonth,
  onOpenDate,
}: YearCalendarViewProps) {
  return (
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
              onClick={() => onOpenMonth(m.monthIndex)}
              className={`text-sm font-semibold transition-colors hover:text-[color:var(--accent)] ${
                m.monthIndex === now.getMonth() && displayYear === now.getFullYear()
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
                  onClick={() => (cell.inMonth ? onOpenDate(m.monthIndex, cell.dayNum) : onOpenMonth(m.monthIndex))}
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
  );
}
