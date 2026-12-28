import { formatDate, formatDatePreset, formatWeekday, getLocale, t } from '../i18n';
import { sha256Digest } from '../polyfills';
import type { DailyFocusStat, FocusLog, Habit, Task } from '../types';
import type { Attachment, FocusSession, Habit as HabitRecord, HabitCheckin, Subtask, Tag, Task as TaskRecord, TaskComment } from '../types/domain';
import { formatTaskActivity, localDateTime, taskDay, tagLabel, timezone } from '../features/tasks/taskData';
import { formatSchedule, habitCategoryLabel, parseSchedule } from '../features/habits/habitSchedule';

const dateFormat = new Intl.DateTimeFormat('sv-SE', { year: 'numeric', month: '2-digit', day: '2-digit' });
const chineseCalendar = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'long', day: 'numeric' });
const englishLunarCalendar = new Intl.DateTimeFormat('en-US-u-ca-chinese', { month: 'long', day: 'numeric' });

const emptySubtasks: Subtask[] = [];
const emptyComments: TaskComment[] = [];
const emptyAttachments: Attachment[] = [];
const emptyCheckins: HabitCheckin[] = [];

export const priorities = ['none', 'low', 'medium', 'high'] as const;
export const dayKey = (date: Date) => dateFormat.format(date);
export const formatDay = (date: Date) => formatDatePreset(date, 'day');
export const lunarDay = (date: Date) => (getLocale() === 'en-US' ? englishLunarCalendar : chineseCalendar).format(date);

export function shiftDay(date: Date, days: number): Date {
  const result = new Date(date);
  result.setDate(result.getDate() + days);
  return result;
}

export function recentDays(now: Date, count: number): Date[] {
  return Array.from({ length: count }, (_, index) => shiftDay(now, index - count + 1));
}

export interface TaskViewIndex {
  tagById: Map<string, Tag>;
  subtasksByTaskId: Map<string, Subtask[]>;
  commentsByTaskId: Map<string, TaskComment[]>;
  attachmentsByTaskId: Map<string, Attachment[]>;
  todayKey?: string;
  dueLabelCache?: Map<string, string>;
  lunarTagCache?: Map<string, string>;
  sorted?: boolean;
}

export function createTaskViewIndex(
  tags: Tag[],
  subtasks: Subtask[],
  comments: TaskComment[],
  attachments: Attachment[],
  now: Date,
): TaskViewIndex {
  const tagById = new Map<string, Tag>();
  for (const tag of tags) tagById.set(tag.id, tag);

  const subtasksByTaskId = new Map<string, Subtask[]>();
  for (const item of subtasks) {
    let list = subtasksByTaskId.get(item.taskId);
    if (!list) {
      list = [];
      subtasksByTaskId.set(item.taskId, list);
    }
    list.push(item);
  }
  for (const list of subtasksByTaskId.values()) {
    if (list.length > 1) list.sort((a, b) => a.sortOrder - b.sortOrder);
  }

  const commentsByTaskId = new Map<string, TaskComment[]>();
  for (const item of comments) {
    let list = commentsByTaskId.get(item.taskId);
    if (!list) {
      list = [];
      commentsByTaskId.set(item.taskId, list);
    }
    list.push(item);
  }
  for (const list of commentsByTaskId.values()) {
    if (list.length > 1) list.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  const attachmentsByTaskId = new Map<string, Attachment[]>();
  for (const item of attachments) {
    if (!item.taskId) continue;
    let list = attachmentsByTaskId.get(item.taskId);
    if (!list) {
      list = [];
      attachmentsByTaskId.set(item.taskId, list);
    }
    list.push(item);
  }

  return {
    tagById,
    subtasksByTaskId,
    commentsByTaskId,
    attachmentsByTaskId,
    todayKey: dayKey(now),
    dueLabelCache: new Map<string, string>(),
    lunarTagCache: new Map<string, string>(),
    sorted: true,
  };
}

export function toTaskView(
  task: TaskRecord, tags: Tag[], subtasks: Subtask[], comments: TaskComment[], attachments: Attachment[], now: Date,
  index?: TaskViewIndex,
): Task {
  const dueDate = taskDay(task);
  const dueTime = task.isAllDay ? '' : localDateTime(task.dueAt ?? task.startAt).slice(11, 16);
  let dueLabel = '';
  let lunarTag = '';
  if (dueDate) {
    const today = index?.todayKey ?? dayKey(now);
    const cachedDayLabel = index?.dueLabelCache?.get(dueDate);
    const cachedLunar = index?.lunarTagCache?.get(dueDate);
    let dueDay: Date | null = null;
    const getDueDay = () => (dueDay ??= new Date(dueDate + 'T12:00:00'));

    let dayLabel = cachedDayLabel;
    if (dayLabel === undefined) {
      dayLabel = dueDate === today ? t('calendar.today') : formatDay(getDueDay());
      index?.dueLabelCache?.set(dueDate, dayLabel);
    }
    dueLabel = dueTime ? `${dayLabel} · ${dueTime}` : dayLabel;

    if (cachedLunar !== undefined) {
      lunarTag = cachedLunar;
    } else {
      lunarTag = lunarDay(getDueDay());
      index?.lunarTagCache?.set(dueDate, lunarTag);
    }
  }

  const tagById = index?.tagById ?? new Map(tags.map((tag) => [tag.id, tag] as const));
  // Keep the task's own tagIds order: the first tag drives its primary color.
  const labels = task.tagIds.flatMap((id) => { const tag = tagById.get(id); return tag ? [tagLabel(tag.name)] : []; });

  const taskSubtasks = index
    ? (index.subtasksByTaskId.get(task.id) ?? emptySubtasks)
    : subtasks.filter((item) => item.taskId === task.id);
  const sortedSubtasks = index?.sorted || taskSubtasks.length <= 1
    ? taskSubtasks
    : [...taskSubtasks].sort((a, b) => a.sortOrder - b.sortOrder);

  const taskComments = index
    ? (index.commentsByTaskId.get(task.id) ?? emptyComments)
    : comments.filter((item) => item.taskId === task.id);
  const sortedComments = index?.sorted || taskComments.length <= 1
    ? taskComments
    : [...taskComments].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const taskAttachments = index
    ? (index.attachmentsByTaskId.get(task.id) ?? emptyAttachments)
    : attachments.filter((item) => item.taskId === task.id);

  return {
    id: task.id, title: task.title, description: task.content ?? '', completed: task.status === 'completed', status: task.status,
    priority: priorities[task.priority], listId: task.projectId ?? 'inbox', dueDate,
    isPinned: task.isPinned ?? false,
    dueLabel,
    lunarTag, tags: labels,
    rrule: task.rrule, reminderOffsets: task.reminderOffsets,
    subtasks: sortedSubtasks.map(({ id, title, isCompleted }) => ({ id, title, completed: isCompleted })),
    comments: sortedComments.map(({ id, content, kind, createdAt }) => ({
      id, content: kind === 'log' ? formatTaskActivity(content) : content,
      timestamp: formatDatePreset(new Date(createdAt), 'shortDateTime'),
      author: kind === 'ai_note' ? 'AI' : kind === 'log' ? t('tasks.systemAuthor') : t('tasks.me'),
      type: kind === 'ai_note' ? 'ai-extract' : kind === 'log' ? 'activity' : 'note',
    })),
    attachments: taskAttachments.map(({ id, filename, mimeType, sizeBytes }) => ({
      id, name: filename, type: mimeType.startsWith('image/') ? 'image' : mimeType === 'application/pdf' ? 'pdf' : 'doc',
      size: sizeBytes < 1024 ? `${sizeBytes} B` : `${Math.round(sizeBytes / 1024)} KB`,
    })),
  };
}

export function toFocusLogs(sessions: FocusSession[], tasks: TaskRecord[]): FocusLog[] {
  const titles = new Map(tasks.map(({ id, title }) => [id, title]));
  return sessions.filter(({ status, actualSeconds }) => status === 'completed' && actualSeconds >= 60).map((session) => ({
    id: session.id, taskId: session.taskId ?? undefined, taskTitle: titles.get(session.taskId ?? '') ?? t('tasks.freeFocus'),
    durationMinutes: session.actualSeconds / 60, mode: session.mode,
    timestamp: session.endedAt ?? session.startedAt, note: session.note ?? undefined,
  })).sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export function focusByDay(logs: FocusLog[], days: Date[]): DailyFocusStat[] {
  return days.map((date) => {
    const dayLogs = logs.filter((log) => dayKey(new Date(log.timestamp)) === dayKey(date));
    return {
      day: formatWeekday(date),
      date: formatDate(date, { month: 'numeric', day: 'numeric' }),
      minutes: Math.round(dayLogs.reduce((total, log) => total + log.durationMinutes, 0)),
      sessions: dayLogs.length,
    };
  });
}

export interface HabitViewIndex {
  checkinsByHabitId: Map<string, HabitCheckin[]>;
  habitDayKeys: string[];
}

export function createHabitViewIndex(rows: HabitCheckin[], days: Date[]): HabitViewIndex {
  const checkinsByHabitId = new Map<string, HabitCheckin[]>();
  for (const row of rows) {
    let list = checkinsByHabitId.get(row.habitId);
    if (!list) {
      list = [];
      checkinsByHabitId.set(row.habitId, list);
    }
    list.push(row);
  }
  return {
    checkinsByHabitId,
    habitDayKeys: days.map((date) => dayKey(date)),
  };
}

export function habitDayState(count: number, target: number): 'pending' | 'partial' | 'complete' {
  const safeTarget = Math.max(1, target);
  if (count <= 0) return 'pending';
  return count >= safeTarget ? 'complete' : 'partial';
}

export function habitView(habit: HabitRecord, rows: HabitCheckin[], days: Date[], index?: HabitViewIndex): Habit {
  const weekly = habit.frequency?.type === 'weekly';
  const target = Math.max(1, habit.targetCount);
  const dayTarget = weekly ? 1 : target;
  const counts = new Map<string, number>();
  const dayCounts = new Map<string, number>();
  const habitRows = index ? (index.checkinsByHabitId.get(habit.id) ?? emptyCheckins) : rows;
  const habitDayKeys = index?.habitDayKeys ?? days.map((date) => dayKey(date));

  for (const row of habitRows) {
    if (!index && row.habitId !== habit.id) continue;
    if (row.count > 0) dayCounts.set(row.checkinDate, (dayCounts.get(row.checkinDate) ?? 0) + row.count);
    let period: string;
    if (weekly) {
      const date = new Date(row.checkinDate + 'T12:00:00');
      period = dayKey(shiftDay(date, -((date.getDay() + 6) % 7)));
    } else {
      period = row.checkinDate;
    }
    counts.set(period, (counts.get(period) ?? 0) + row.count);
  }
  const today = days.at(-1) ?? new Date();
  const currentPeriod = weekly ? shiftDay(today, -((today.getDay() + 6) % 7)) : today;
  let streak = 0;
  let bestStreak = 0;
  let consecutive = 0;
  let previous = '';
  for (const [day, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    if (count < target) continue;
    consecutive = dayKey(shiftDay(new Date(day + 'T12:00:00'), weekly ? -7 : -1)) === previous ? consecutive + 1 : 1;
    previous = day;
    bestStreak = Math.max(bestStreak, consecutive);
  }
  const currentPeriodKey = dayKey(currentPeriod);
  const previousPeriodKey = dayKey(shiftDay(currentPeriod, weekly ? -7 : -1));
  if (previous === currentPeriodKey || previous === previousPeriodKey) streak = consecutive;
  const currentCount = counts.get(currentPeriodKey) ?? 0;
  const schedule = parseSchedule(habit.frequency);
  const weekProgress = habitDayKeys.map((key) => {
    const count = dayCounts.get(key) ?? 0;
    return { count, target: dayTarget, state: habitDayState(count, dayTarget) };
  });
  return {
    id: habit.id, name: habit.name, color: habit.colorHex ?? '#2DBE60', streak, bestStreak,
    category: habitCategoryLabel(typeof habit.frequency.category === 'string' ? habit.frequency.category : undefined),
    targetLabel: formatSchedule(schedule, target), completedToday: currentCount >= target,
    targetCount: target, reminderTime: habit.reminderTime, icon: habit.icon, archived: Boolean(habit.archivedAt), schedule,
    weekHistory: weekProgress.map((day) => day.state === 'complete'),
    weekProgress,
    note: target > 1 || weekly ? t('tasks.habitProgress', { period: t(weekly ? 'calendar.thisWeek' : 'calendar.today'), completed: currentCount, target }) : '',
  };
}

export async function habitCheckin(habit: HabitRecord, date: string, existing: HabitCheckin | undefined) {
  const digest = await sha256Digest(new TextEncoder().encode(`dailyos:habit-checkin:${habit.id}:${date}`));
  const bytes = new Uint8Array(digest).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x80;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const id = existing?.id ?? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  return { id, habitId: habit.id, checkinDate: date, timezone: existing?.timezone ?? timezone, note: existing?.note ?? null };
}
