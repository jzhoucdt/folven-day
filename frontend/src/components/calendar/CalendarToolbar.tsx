import {
  Calendar as CalendarIcon,
  CalendarCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Columns3,
  List,
  Maximize2,
  Palette,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { lunarYearMonth } from '../../features/calendar/calendarData';
import { MAX_HOUR_HEIGHT, MIN_HOUR_HEIGHT } from '../../features/calendar/useCalendarTimeline';
import { formatDate, useI18n } from '../../i18n';
import { lunarDay } from '../../utils/viewData';
import type { CalendarDay, CalendarViewMode } from './calendarTypes';

interface CalendarToolbarProps {
  isMobile: boolean;
  isTimelineView: boolean;
  viewMode: CalendarViewMode;
  viewItems: { id: CalendarViewMode; label: string; shortLabel: string }[];
  currentViewLabel: string;
  headerMonthLabel: string;
  primaryDisplayDay: CalendarDay;
  showStylePanel: boolean;
  multiDayCount: number;
  multiDayDraft: string;
  minMultiDays: number;
  maxMultiDays: number;
  multiWeekCount: 2 | 3;
  approxVisibleHours: number;
  zoomHeight: number;
  defaultHeight: number;
  zoomPercent: number;
  fitMode: boolean;
  onSetViewMode: (mode: CalendarViewMode) => void;
  onSetShowStylePanel: (open: boolean | ((prev: boolean) => boolean)) => void;
  onPaginate: (direction: -1 | 1) => void;
  onJumpToToday: () => void;
  onSetMultiDayCount: (count: number) => void;
  onSetMultiDayDraft: (draft: string) => void;
  onCommitMultiDayCount: (count: number) => void;
  onSetMultiWeekCount: (weeks: 2 | 3) => void;
  onSetHourHeight: (value: number | ((prev: number) => number)) => void;
  onToggleFit: () => void;
}

export function CalendarToolbar({
  isMobile,
  isTimelineView,
  viewMode,
  viewItems,
  currentViewLabel,
  headerMonthLabel,
  primaryDisplayDay,
  showStylePanel,
  multiDayCount,
  multiDayDraft,
  minMultiDays,
  maxMultiDays,
  multiWeekCount,
  approxVisibleHours,
  zoomHeight,
  defaultHeight,
  zoomPercent,
  fitMode,
  onSetViewMode,
  onSetShowStylePanel,
  onPaginate,
  onJumpToToday,
  onSetMultiDayCount,
  onSetMultiDayDraft,
  onCommitMultiDayCount,
  onSetMultiWeekCount,
  onSetHourHeight,
  onToggleFit,
}: CalendarToolbarProps) {
  const { t, locale } = useI18n();
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const viewMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!viewMenuOpen) return;
    const handleOutside = (event: PointerEvent) => {
      if (!viewMenuRef.current?.contains(event.target as Node)) setViewMenuOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setViewMenuOpen(false);
    };
    document.addEventListener('pointerdown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('pointerdown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [viewMenuOpen]);

  const renderMultiDayStepper = (compact = false) => (
    <div className="inline-flex items-center gap-1.5">
      <div className="inline-flex items-center rounded-xl bg-[color:var(--sidebar)] border border-[color:var(--border-hairline)] p-0.5">
        <button
          type="button"
          onClick={() => onCommitMultiDayCount(multiDayCount - 1)}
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
              onSetMultiDayDraft(digits);
              const parsed = parseInt(digits, 10);
              if (!Number.isNaN(parsed) && parsed >= minMultiDays && parsed <= maxMultiDays) {
                onSetMultiDayCount(parsed);
              }
            }}
            onBlur={() => {
              const parsed = parseInt(multiDayDraft, 10);
              onCommitMultiDayCount(Number.isNaN(parsed) ? multiDayCount : parsed);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                const parsed = parseInt(multiDayDraft, 10);
                onCommitMultiDayCount(Number.isNaN(parsed) ? multiDayCount : parsed);
                (e.target as HTMLInputElement).blur();
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                onCommitMultiDayCount(multiDayCount + 1);
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                onCommitMultiDayCount(multiDayCount - 1);
              }
            }}
            className="w-6 text-center bg-transparent text-xs font-mono-num font-semibold text-[color:var(--text-primary)] focus:outline-none"
          />
          <span className="text-11 text-[color:var(--text-secondary)] pr-0.5">
            {t('calendar.days')}
          </span>
        </div>
        <button
          type="button"
          onClick={() => onCommitMultiDayCount(multiDayCount + 1)}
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

  const renderViewMenuPopover = () => (
    <div
      className="absolute right-0 top-10 z-50 w-56 rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-xl p-1.5 space-y-0.5 animate-fade-in"
      role="menu"
    >
      <div className="px-2.5 py-1 text-10-5 font-medium text-[color:var(--text-muted)]">
        {t('calendar.switchView')}
      </div>
      {viewItems.map((item) => {
        const active = viewMode === item.id;
        return (
          <div key={item.id}>
            <button
              type="button"
              role="menuitem"
              onClick={() => {
                onSetViewMode(item.id);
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

            {item.id === 'multiDay' && active && (
              <div className="px-2.5 py-2 mt-0.5 mb-1 rounded-xl bg-[color:var(--surface-subtle)] flex items-center justify-between gap-2">
                <span className="text-11 text-[color:var(--text-secondary)]">
                  {t('calendar.daysShown')}
                </span>
                {renderMultiDayStepper(true)}
              </div>
            )}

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
                        onSetMultiWeekCount(wk);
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
      })}
    </div>
  );

  if (isMobile) {
    return (
      <div className="h-11 px-3.5 flex items-center justify-between bg-[color:var(--canvas)] shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <h1 className="text-19 font-semibold tracking-tight text-[color:var(--text-primary)] whitespace-nowrap">
            {viewMode === 'year' ? formatDate(primaryDisplayDay.dateObj, { year: 'numeric' }) : headerMonthLabel}
          </h1>
        </div>

        <div className="flex items-center gap-[calc(5*var(--u))]">
          {!isTimelineView && (
            <div className="inline-flex items-center mr-0.5">
              <button
                type="button"
                onClick={() => onPaginate(-1)}
                aria-label={t('calendar.previousPage')}
                className="p-1.5 rounded-lg text-[color:var(--text-secondary)] active:bg-[color:var(--surface-hover)]"
              >
                <ChevronLeft className="w-[calc(18*var(--u))] h-[calc(18*var(--u))]" />
              </button>
              <button
                type="button"
                onClick={() => onPaginate(1)}
                aria-label={t('calendar.nextPage')}
                className="p-1.5 rounded-lg text-[color:var(--text-secondary)] active:bg-[color:var(--surface-hover)]"
              >
                <ChevronRight className="w-[calc(18*var(--u))] h-[calc(18*var(--u))]" />
              </button>
            </div>
          )}

          <div className="relative" ref={viewMenuRef}>
            <button
              type="button"
              onClick={() => {
                setViewMenuOpen((v) => !v);
                onSetShowStylePanel(false);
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
              onSetShowStylePanel((v) => !v);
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
            onClick={onJumpToToday}
            title={t('calendar.goToday')}
            aria-label={t('calendar.goToday')}
            className="w-[calc(35*var(--u))] h-[calc(35*var(--u))] rounded-lg flex items-center justify-center text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
          >
            <CalendarCheck className="w-[calc(20*var(--u))] h-[calc(20*var(--u))]" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="window-titlebar-safe-header flex flex-wrap items-center justify-between gap-2.5 mb-3.5 shrink-0">
        <div className="flex items-center gap-3 min-w-0 shrink">
          <div className="flex min-w-0 items-center gap-2.5">
            <h1 className="text-22 font-semibold tracking-tight text-[color:var(--text-primary)] tabular-nums whitespace-nowrap">
              {viewMode === 'year' ? formatDate(primaryDisplayDay.dateObj, { year: 'numeric' }) : headerMonthLabel}
            </h1>
            <span className="text-xs text-[color:var(--text-secondary)] truncate">
              {viewMode === 'day' ? t('calendar.lunarDate', { date: locale === 'en-US' ? lunarDay(primaryDisplayDay.dateObj) : primaryDisplayDay.lunar }) : lunarYearMonth(primaryDisplayDay.dateObj, locale)}
            </span>
          </div>

          <div className="inline-flex shrink-0 items-center gap-0.5">
            <button
              type="button"
              onClick={() => onPaginate(-1)}
              aria-label={t('calendar.pageBack')}
              className="p-[calc(7*var(--u))] rounded-lg border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
            >
              <ChevronLeft className="w-[calc(15*var(--u))] h-[calc(15*var(--u))]" />
            </button>
            <button
              type="button"
              onClick={onJumpToToday}
              className="px-[calc(11*var(--u))] py-[calc(5*var(--u))] rounded-lg border border-[color:var(--border-hairline)] text-13 font-medium text-[color:var(--text-primary)] hover:border-[color:var(--accent)] active:scale-[0.97] transition-all whitespace-nowrap"
            >
              {t('calendar.today')}
            </button>
            <button
              type="button"
              onClick={() => onPaginate(1)}
              aria-label={t('calendar.pageForward')}
              className="p-[calc(7*var(--u))] rounded-lg border border-[color:var(--border-hairline)] text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all"
            >
              <ChevronRight className="w-[calc(15*var(--u))] h-[calc(15*var(--u))]" />
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSetShowStylePanel((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-[calc(13*var(--u))] py-[calc(7*var(--u))] rounded-xl text-13 font-medium border active:scale-[0.97] transition-all whitespace-nowrap shrink-0 ${
              showStylePanel
                ? 'bg-[color:var(--accent)] text-[color:var(--on-accent)] border-transparent shadow-xs'
                : 'bg-[color:var(--surface)] border-[color:var(--border-hairline)] text-[color:var(--text-primary)] hover:border-[color:var(--accent)]'
            }`}
          >
            <Palette className="w-[calc(15*var(--u))] h-[calc(15*var(--u))]" />
            <span>{t('calendar.colorsAndTags')}</span>
          </button>

          <div className="relative" ref={viewMenuRef}>
            <button
              type="button"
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
                      onClick={() => onSetMultiWeekCount(wk)}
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
                  onClick={() => onSetHourHeight((h) => Math.max(MIN_HOUR_HEIGHT, h - 12))}
                  disabled={zoomHeight <= MIN_HOUR_HEIGHT}
                  aria-label={t('calendar.zoomOut')}
                  className="p-1 rounded-md hover:bg-[color:var(--surface)] disabled:opacity-30 transition-colors"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => onSetHourHeight(defaultHeight)}
                  className="px-1.5 font-mono-num text-11 font-medium text-[color:var(--text-primary)]"
                >
                  {zoomPercent}%
                </button>
                <button
                  type="button"
                  onClick={() => onSetHourHeight((h) => Math.min(MAX_HOUR_HEIGHT, h + 12))}
                  disabled={zoomHeight >= MAX_HOUR_HEIGHT}
                  aria-label={t('calendar.zoomIn')}
                  className="p-1 rounded-md hover:bg-[color:var(--surface)] disabled:opacity-30 transition-colors"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
              <button
                type="button"
                onClick={onToggleFit}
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
  );
}
