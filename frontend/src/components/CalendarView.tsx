import { X } from 'lucide-react';
import React, { useEffect, useRef, useState } from 'react';
import { AgendaView } from '../features/calendar/AgendaView';
import { TimelineGanttView } from '../features/calendar/TimelineGanttView';
import '../features/calendar/calendar-events.css';
import { useCalendarData } from '../features/calendar/calendarData';
import { useCalendarTimeline } from '../features/calendar/useCalendarTimeline';
import { useI18n } from '../i18n';
import { describeError, updatePreferences, upsertEntity } from '../runtime';
import type { WeekColorMode } from '../types/domain';
import { resolveTagColor } from '../utils/colorUtils';
import { CalendarQuickCreate } from './CalendarQuickCreate';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { CalendarStylePanel } from './calendar/CalendarStylePanel';
import { CalendarToolbar } from './calendar/CalendarToolbar';
import { CompletionUndoSnackbar } from './calendar/CompletionUndoSnackbar';
import { MonthCalendarView } from './calendar/MonthCalendarView';
import { TimelineCalendarView } from './calendar/TimelineCalendarView';
import { YearCalendarView } from './calendar/YearCalendarView';
import type { CalendarViewMode, CalendarViewProps } from './calendar/calendarTypes';
import { useCalendarCompletion } from './calendar/useCalendarCompletion';
import { useCalendarNavigation } from './calendar/useCalendarNavigation';

export type { CalendarViewMode };

export const CalendarView: React.FC<CalendarViewProps> = ({
  isDark,
  isMobile = false,
  onCreateTask,
  onOpenTask,
  onRestoreTask,
  onToggleTask,
  customLists = [],
  onAddTask,
  availableTags = [],
  onUpsertTag,
}) => {
  const { t } = useI18n();
  const { byDay, abandonedByDay, tags, preferences } = useCalendarData();
  const nav = useCalendarNavigation({ isMobile, byDay });
  const [showStylePanel, setShowStylePanel] = useState(false);
  const [notice, setNotice] = useState('');
  const [quickCreate, setQuickCreate] = useState<DateTimeRangeValue | null>(null);
  const [blockOpacity, setBlockOpacity] = useState(Math.round(preferences.weekViewOpacity * 100));
  const opacityTimerRef = useRef<number | null>(null);
  const colorMode = preferences.weekColorMode;

  useEffect(() => {
    setBlockOpacity(Math.round(preferences.weekViewOpacity * 100));
  }, [preferences.weekViewOpacity]);

  const tagColors = Object.fromEntries(tags.map((tag) => [`#${tag.name.replace(/^#/, '')}`, resolveTagColor(tag.id, tag.colorHex)]));
  const tagList = Object.keys(tagColors);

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

  const timeline = useCalendarTimeline({
    enabled: nav.isTimelineView,
    isMobile,
    days: nav.visibleDays,
    byDay,
    now: nav.now,
    onCreateTask: onAddTask ? setQuickCreate : onCreateTask,
    onOpenTask,
    onPage: nav.paginateWindow,
    onError: setNotice,
    onSwipeMove: (dx) => nav.dragSlide(nav.timelineSlideRef.current, dx),
    onSwipeRelease: (paged) => nav.settleSlide(nav.timelineSlideRef.current, paged),
  });

  const zoomPercent = Math.round(timeline.zoomHeight / timeline.defaultHeight * 100);
  const approxVisibleHours = Math.max(3, Math.min(24, Math.round(520 / timeline.hourHeight)));
  const currentBlockOpacity = (opacity: number) => opacity * blockOpacity / 100 / (preferences.weekViewOpacity || 1);
  const restoreTask = (id: string) => { onRestoreTask?.(id); };
  const { completionUndo, toggleCardTask, undoCompletion } = useCalendarCompletion({
    onToggleTask,
    onError: setNotice,
  });

  return (
    <div
      className={`flex-1 flex flex-col h-full min-w-0 bg-[color:var(--canvas)] relative ${
        isMobile ? 'px-0 pt-0 pb-[calc(3.75rem+env(safe-area-inset-bottom))]' : 'px-7 py-5'
      }`}
    >
      <CalendarToolbar
        isMobile={isMobile}
        isTimelineView={nav.isTimelineView}
        viewMode={nav.viewMode}
        viewItems={nav.viewItems}
        currentViewLabel={nav.currentViewLabel}
        headerMonthLabel={nav.headerMonthLabel}
        primaryDisplayDay={nav.primaryDisplayDay}
        showStylePanel={showStylePanel}
        multiDayCount={nav.multiDayCount}
        multiDayDraft={nav.multiDayDraft}
        minMultiDays={nav.minMultiDays}
        maxMultiDays={nav.maxMultiDays}
        multiWeekCount={nav.multiWeekCount}
        approxVisibleHours={approxVisibleHours}
        zoomHeight={timeline.zoomHeight}
        defaultHeight={timeline.defaultHeight}
        zoomPercent={zoomPercent}
        fitMode={timeline.fitMode}
        onSetViewMode={nav.setViewMode}
        onSetShowStylePanel={setShowStylePanel}
        onPaginate={nav.paginateWindow}
        onJumpToToday={nav.jumpToToday}
        onSetMultiDayCount={nav.setMultiDayCount}
        onSetMultiDayDraft={nav.setMultiDayDraft}
        onCommitMultiDayCount={nav.commitMultiDayCount}
        onSetMultiWeekCount={nav.setMultiWeekCount}
        onSetHourHeight={timeline.setHourHeight}
        onToggleFit={timeline.toggleFit}
      />

      {showStylePanel && (
        <CalendarStylePanel
          isDark={isDark}
          isMobile={isMobile}
          isTimelineView={nav.isTimelineView}
          blockOpacity={blockOpacity}
          colorMode={colorMode}
          zoomHeight={timeline.zoomHeight}
          zoomPercent={zoomPercent}
          tagColors={tagColors}
          tagList={tagList}
          onChangeBlockOpacity={onChangeBlockOpacity}
          onChangeColorMode={onChangeColorMode}
          onSetHourHeight={timeline.setHourHeight}
          onUpdateTagColor={onUpdateTagColor}
          onClose={() => setShowStylePanel(false)}
        />
      )}

      {nav.viewMode === 'year' && (
        <YearCalendarView
          isMobile={isMobile}
          now={nav.now}
          displayYear={nav.primaryDisplayDay.year}
          yearMonths={nav.yearMonths}
          onOpenMonth={nav.openMonth}
          onOpenDate={nav.openDate}
        />
      )}

      {(nav.viewMode === 'month' || nav.viewMode === 'multiWeek') && (
        <MonthCalendarView
          isDark={isDark}
          isMobile={isMobile}
          viewMode={nav.viewMode}
          multiWeekCount={nav.multiWeekCount}
          monthCells={nav.monthCells}
          selectedMonthDate={nav.selectedMonthDate}
          activeMonthCell={nav.activeMonthCell}
          monthSlideRef={nav.monthSlideRef}
          monthSwipeHandlers={nav.monthSwipeHandlers}
          currentBlockOpacity={currentBlockOpacity}
          onSelectDate={nav.setSelectedMonthDate}
          onOpenTask={onOpenTask}
        />
      )}

      {nav.viewMode === 'agenda' && (
        <AgendaView
          byDay={byDay}
          abandonedByDay={abandonedByDay}
          now={nav.now}
          isDark={isDark}
          isMobile={isMobile}
          opacityFor={currentBlockOpacity}
          onOpenTask={onOpenTask}
          onRestoreTask={restoreTask}
        />
      )}

      {nav.viewMode === 'timeline' && (
        <TimelineGanttView
          anchorOffset={nav.anchorOffset}
          byDay={byDay}
          now={nav.now}
          isDark={isDark}
          isMobile={isMobile}
          opacityFor={currentBlockOpacity}
          onOpenTask={onOpenTask}
          onShift={(days) => nav.setAnchorOffset((current) => current + days)}
          onToday={nav.jumpToToday}
        />
      )}

      {nav.isTimelineView && (
        <TimelineCalendarView
          isDark={isDark}
          isMobile={isMobile}
          viewMode={nav.viewMode}
          anchorOffset={nav.anchorOffset}
          visibleDays={nav.visibleDays}
          byDay={byDay}
          abandonedByDay={abandonedByDay}
          timeline={timeline}
          timelineSlideRef={nav.timelineSlideRef}
          swipeToast={nav.swipeToast}
          hasToggleTask={Boolean(onToggleTask)}
          currentBlockOpacity={currentBlockOpacity}
          onSelectDay={nav.setAnchorOffset}
          onOpenTask={onOpenTask}
          onToggleCardTask={toggleCardTask}
        />
      )}

      {completionUndo && (
        <div className="pointer-events-none absolute inset-x-0 bottom-20 z-30 flex justify-center px-4">
          <CompletionUndoSnackbar notice={completionUndo} onUndo={() => void undoCompletion()} />
        </div>
      )}

      <CalendarQuickCreate
        value={quickCreate}
        customLists={customLists}
        availableTags={availableTags}
        onUpsertTag={onUpsertTag}
        onAddTask={onAddTask ?? (() => undefined)}
        onClose={() => setQuickCreate(null)}
      />

      {notice && (
        <div role="alert" className="absolute left-4 right-4 bottom-20 z-30 flex items-center justify-between gap-3 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-3.5 py-2 text-xs text-[color:var(--priority-high)] shadow-[var(--fv-shadow-md)]">
          {notice}
          <button type="button" onClick={() => setNotice('')} aria-label={t('calendar.dismissNotice')}><X className="h-4 w-4" /></button>
        </div>
      )}
    </div>
  );
};
