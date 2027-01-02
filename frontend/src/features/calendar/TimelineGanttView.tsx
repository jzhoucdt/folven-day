import { useI18n } from '../../i18n';
import { useMemo } from 'react';
import { Check, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEntities } from '../../runtime';
import { localDateTime, timezone } from '../tasks/taskData';
import { compareTaskStatusAndPins } from '../tasks/taskPinning';
import { TaskPinIndicator } from '../../components/TaskPin';
import { calendarDay, calendarOffset, type CalendarBlock } from './calendarData';
import { DEFAULT_CALENDAR_OPACITY, getBlockTextColors } from '../../utils/colorUtils';
import { calendarEventStyle } from './calendarPalettes';
import type { Task } from '../../types/domain';

interface Props {
  anchorOffset: number;
  byDay: Map<number, CalendarBlock[]>;
  now: Date;
  isDark: boolean;
  isMobile: boolean;
  opacityFor: (opacity: number) => number;
  onOpenTask: (id: string) => void;
  onShift: (days: number) => void;
  onToday: () => void;
  onScheduleTask?: () => void;
}

const DAYS = 14;

function dayOf(iso: string | null, task: Task): number | null {
  const local = localDateTime(iso, task.isAllDay ? task.timezone ?? timezone : timezone);
  return local ? calendarOffset(new Date(`${local.slice(0, 10)}T12:00:00`)) : null;
}

/** Lightweight Gantt: tasks grouped by list on the left, 14 horizontal day columns on the right. */
export function TimelineGanttView({ anchorOffset, byDay, now, isDark, isMobile, opacityFor, onOpenTask, onShift, onToday, onScheduleTask }: Props) {
  const { t, locale } = useI18n();
  const tasks = useEntities('task');
  const projects = useEntities('project');
  const colWidth = isMobile ? 40 : 48;
  const labelWidth = isMobile ? 96 : 150;
  const days = useMemo(() => Array.from({ length: DAYS }, (_, index) => calendarDay(anchorOffset + index, now)), [anchorOffset, now, locale]);
  const last = anchorOffset + DAYS - 1;
  const taskColors = useMemo(() => {
    const colors = new Map<string, Pick<CalendarBlock, 'color' | 'opacity'>>();
    for (const blocks of byDay.values()) {
      for (const block of blocks) colors.set(block.task.id, block);
    }
    return colors;
  }, [byDay]);

  const groups = useMemo(() => {
    const byProject = new Map<string, { id: string; name: string; color?: string | null; order: number; items: { task: Task; start: number; end: number }[] }>();
    for (const task of tasks) {
      if (task.status === 'abandoned') continue;
      const start = dayOf(task.startAt ?? task.dueAt, task);
      if (start === null) continue;
      const rawEnd = dayOf(task.endAt ?? task.dueAt ?? task.startAt, task);
      const end = rawEnd === null ? start : Math.max(start, rawEnd);
      if (end < anchorOffset || start > last) continue;
      const project = task.projectId ? projects.find((item) => item.id === task.projectId) : undefined;
      const key = project?.id ?? 'inbox';
      const group = byProject.get(key) ?? { id: key, name: project?.name ?? t('tasks.inbox'), color: project?.colorHex, order: project ? project.sortOrder + 1 : 0, items: [] };
      group.items.push({ task, start, end });
      byProject.set(key, group);
    }
    return [...byProject.values()]
      .sort((a, b) => a.order - b.order)
      .map((group) => ({ ...group, items: group.items.sort((a, b) => compareTaskStatusAndPins(a.task, b.task) || a.start - b.start || a.end - b.end) }));
  }, [tasks, projects, anchorOffset, last, t]);

  const gridLines = { backgroundImage: `linear-gradient(to right, ${isDark ? '#181A20' : '#F2F2F4'} 1px, transparent 1px)`, backgroundSize: `${colWidth}px 100%` };

  return (
    <div className="calendar-week-shell flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="calendar-week-header flex shrink-0 items-center justify-between gap-2 border-b px-3 py-2">
        <span className="min-w-0 truncate text-xs text-[color:var(--text-muted)]">{t('calendar.ganttRange')}</span>
        <div className="inline-flex shrink-0 items-center gap-1">
          <button type="button" aria-label={t('calendar.backWeek')} onClick={() => onShift(-7)} className="rounded-lg border border-[color:var(--border-hairline)] p-1.5 text-[color:var(--text-secondary)] transition-all hover:bg-[color:var(--surface-hover)] active:scale-[0.97]"><ChevronLeft className="h-3.5 w-3.5" /></button>
          <button type="button" onClick={onToday} className="whitespace-nowrap rounded-lg border border-[#E6E7EB] px-2.5 py-1 text-xs font-medium text-[color:var(--accent)] transition-all hover:border-[color:var(--accent)] active:scale-[0.97] dark:border-[#26272C] dark:text-[color:var(--accent)]">{t('calendar.today')}</button>
          <button type="button" aria-label={t('calendar.forwardWeek')} onClick={() => onShift(7)} className="rounded-lg border border-[color:var(--border-hairline)] p-1.5 text-[color:var(--text-secondary)] transition-all hover:bg-[color:var(--surface-hover)] active:scale-[0.97]"><ChevronRight className="h-3.5 w-3.5" /></button>
        </div>
      </div>
      <div className="calendar-event-grid min-h-0 flex-1 overflow-auto">
        <div style={{ width: labelWidth + colWidth * DAYS }}>
          <div className="calendar-week-header sticky top-0 z-20 flex border-b">
            <div className="sticky left-0 z-30 shrink-0 px-3 py-2 text-11 text-[color:var(--text-muted)]" style={{ width: labelWidth }}>{t('calendar.listOrTask')}</div>
            {days.map((day) => (
              <div key={day.dayIndex} className={`calendar-week-day shrink-0 py-1.5 text-center ${day.isToday ? 'calendar-week-today' : ''}`} style={{ width: colWidth }}>
                <div className={`whitespace-nowrap text-10 ${day.isToday ? '' : 'text-[color:var(--text-muted)]'}`}>{day.weekday}</div>
                <div className="flex justify-center"><span className={`inline-flex size-[22px] items-center justify-center rounded-full text-xs font-semibold tabular-nums ${day.isToday ? 'calendar-week-today-date' : 'text-[color:var(--text-primary)]'}`}>{day.dateNum}</span></div>
              </div>
            ))}
          </div>
          {groups.length === 0 && (
            <div className="sticky left-0 flex max-w-full flex-col items-center justify-center gap-3 px-4 py-10 text-center">
              <p className="text-xs text-[color:var(--text-muted)]">{t('calendar.ganttEmpty')}</p>
              {onScheduleTask && (
                <button
                  type="button"
                  onClick={onScheduleTask}
                  className="inline-flex items-center gap-1.5 rounded-full bg-[color:var(--accent)] px-3.5 py-1.5 text-xs font-medium text-[color:var(--on-accent)] transition-all hover:opacity-90 active:scale-[0.97]"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{t('calendar.scheduleTask')}</span>
                </button>
              )}
            </div>
          )}
          {groups.map((group) => (
            <section key={group.id}>
              <div className="calendar-week-header sticky left-0 flex items-center gap-2 px-3 py-1.5 text-xs font-semibold text-[color:var(--text-primary)]" style={{ width: labelWidth }}>
                <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: getBlockTextColors(group.color, DEFAULT_CALENDAR_OPACITY, isDark).accent }} />
                <span className="min-w-0 truncate">{group.name}</span>
              </div>
              {group.items.map(({ task, start, end }) => {
                const from = Math.max(start, anchorOffset);
                const to = Math.min(end, last);
                const completed = task.status === 'completed';
                const event = taskColors.get(task.id);
                const colors = getBlockTextColors(event?.color ?? group.color, event ? opacityFor(event.opacity) : DEFAULT_CALENDAR_OPACITY, isDark);
                return (
                  <div key={task.id} className="flex h-8 items-center">
                    <button type="button" onClick={() => onOpenTask(task.id)}
                      className="calendar-week-header calendar-event-title sticky left-0 z-10 h-full shrink-0 px-3 text-left"
                      style={{ width: labelWidth, ...calendarEventStyle(colors) }}>
                      {completed && <Check className="mr-1 inline-block size-3" aria-label={t('tasks.completed')} />}
                      {task.isPinned && <TaskPinIndicator className="mr-1 inline-block size-3" />}{task.title}
                    </button>
                    <div className="relative h-full shrink-0" style={{ width: colWidth * DAYS, ...gridLines }}>
                      <button type="button" onClick={() => onOpenTask(task.id)} title={task.title}
                        className="calendar-event-surface calendar-event-inline calendar-event-title absolute top-1 h-6 transition-shadow hover:shadow-sm"
                        style={{ ...calendarEventStyle(colors), left: (from - anchorOffset) * colWidth + 2, width: (to - from + 1) * colWidth - 4 }}>
                        {task.title}
                      </button>
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
