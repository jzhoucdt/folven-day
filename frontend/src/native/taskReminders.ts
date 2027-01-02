import { t } from '../i18n';
import type { Habit, HabitCheckin, Task } from '../types/domain';
import { formatSchedule, isScheduledOn, parseSchedule, toDateKey } from '../features/habits/habitSchedule';
import { splitReminderOffsets } from '../features/tasks/reminderMeta';
import { cancelTaskNotification, scheduleTaskNotification } from './androidBridge';
import { pushReminderCard, type ReminderEntityType } from './reminderBus';
import {
  showDesktopReminderCard, showDesktopTaskReminder,
} from './tauriBridge';
import { decideReminderChannel, type ReminderStyle } from './reminderChannel';
import { setReminderDiagnostic } from './reminderDiagnostics';
import { reminderDisplayTime, reminderNotificationBody, taskReminderTiming, type ReminderTiming } from './reminderTiming';
import { deliverWebTaskReminder } from './webNotifications';

export interface Reminder {
  id: string;
  entityType: ReminderEntityType;
  entityId: string;
  taskId: string;
  title: string;
  body: string;
  at: number;
  version: number;
  checkinCount?: number;
  targetCount?: number;
  persistent: boolean;
  timing: ReminderTiming;
}
const reminderKey = 'dailyos-android-reminders';
const maxDelay = 2_147_483_647;
const REMINDER_TIME = /^(\d{2}):(\d{2})(?::(\d{2}))?$/;
let androidReconciliation: Promise<void> = Promise.resolve();

function reasonFrom(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseReminderClock(value: string | null | undefined): { hours: number; minutes: number } | null {
  if (!value) return null;
  const match = REMINDER_TIME.exec(value.trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || hours < 0 || hours > 23 || minutes < 0 || minutes > 59) {
    return null;
  }
  return { hours, minutes };
}

export function taskReminders(tasks: Task[], now = Date.now()): Reminder[] {
  return tasks.flatMap((task) => {
    const timing = taskReminderTiming(task);
    if (task.status !== 'todo' || !timing) return [];
    const anchor = Date.parse(timing.startAt);
    const { offsets: custom, atEnd, persistent } = splitReminderOffsets(task.reminderOffsets);
    const offsets = custom.length || atEnd ? custom : task.isAllDay ? [] : [0];
    const slots = offsets.map((offset) => ({ id: `${task.id}:${offset}`, at: anchor - offset * 60_000 }));
    if (atEnd) slots.push({ id: `${task.id}:end`, at: Date.parse(timing.endAt ?? timing.startAt) });
    return slots.flatMap(({ id, at }) => Number.isFinite(at) && at > now ? [{
      id, entityType: 'task' as const, entityId: task.id, taskId: task.id, title: task.title,
      body: task.content ?? '', at, version: task.version, persistent, timing,
    }] : []);
  });
}

export function habitReminders(
  habits: Habit[],
  checkins: HabitCheckin[],
  now = Date.now(),
  windowDays = 1,
  { retainElapsed = false }: { retainElapsed?: boolean } = {},
): Reminder[] {
  const days = Math.max(1, Math.floor(windowDays));
  const nowDate = new Date(now);
  const checkinMap = new Map<string, HabitCheckin>();
  for (const checkin of checkins) {
    if (checkin.deletedAt) continue;
    checkinMap.set(`${checkin.habitId}:${checkin.checkinDate}`, checkin);
  }
  return habits.flatMap((habit) => {
    if (habit.deletedAt || habit.archivedAt) return [];
    const clock = parseReminderClock(habit.reminderTime);
    if (!clock) return [];
    const schedule = parseSchedule(habit.frequency);
    const target = Math.max(1, habit.targetCount);
    const body = formatSchedule(schedule, target);
    const slots: Reminder[] = [];
    for (let offset = 0; offset < days; offset += 1) {
      const date = new Date(
        nowDate.getFullYear(),
        nowDate.getMonth(),
        nowDate.getDate() + offset,
        clock.hours,
        clock.minutes,
        0,
        0,
      );
      if (!isScheduledOn(schedule, date)) continue;
      const dateKey = toDateKey(date);
      const existing = checkinMap.get(`${habit.id}:${dateKey}`);
      const currentCount = existing?.count ?? 0;
      if (currentCount >= target) continue;
      const at = date.getTime();
      if (!Number.isFinite(at) || (!retainElapsed && at <= now)) continue;
      const timing: ReminderTiming = {
        startAt: date.toISOString(),
        endAt: null,
        isAllDay: false,
        timezone: null,
      };
      slots.push({
        id: `habit:${habit.id}:${dateKey}`,
        entityType: 'habit',
        entityId: habit.id,
        taskId: habit.id,
        title: habit.name,
        body,
        at,
        version: existing?.version ?? 0,
        checkinCount: currentCount,
        targetCount: target,
        persistent: false,
        timing,
      });
    }
    return slots;
  });
}

export function reconcileAndroidReminders(reminders: Reminder[]): Promise<void> {
  const result = androidReconciliation.then(() => updateAndroidReminders(reminders));
  androidReconciliation = result.catch(() => undefined);
  return result;
}

function readAndroidReminderLedger(): Record<string, string> {
  try {
    const raw = localStorage.getItem(reminderKey);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
    );
  } catch {
    return {};
  }
}

function writeAndroidReminderLedger(ledger: Record<string, string>): void {
  try {
    localStorage.setItem(reminderKey, JSON.stringify(ledger));
  } catch {
    /* Ignore unavailable or full storage so reminder reconciliation still completes. */
  }
}

async function updateAndroidReminders(reminders: Reminder[]): Promise<void> {
  const previous = readAndroidReminderLedger();
  const nextIds = new Set(reminders.map(({ id }) => id));
  const save = () => writeAndroidReminderLedger(previous);
  const cancel = async (id: string) => {
    await cancelTaskNotification(id);
    delete previous[id];
    save();
  };
  for (const id of Object.keys(previous)) {
    if (!nextIds.has(id)) await cancel(id);
  }
  for (const { timing, entityType, entityId, ...reminder } of reminders) {
    const display = reminderDisplayTime(timing);
    const payload = {
      ...reminder,
      ...(entityType === 'habit' ? { entityType, entityId } : {}),
      displayAt: Number.isFinite(display.at) ? display.at : reminder.at,
      isAllDay: timing.isAllDay,
      displayTimezone: display.timezone,
    };
    const signature = JSON.stringify(payload);
    if (signature === previous[reminder.id]) continue;
    if (reminder.at <= Date.now()) {
      if (previous[reminder.id]) await cancel(reminder.id);
      continue;
    }
    await scheduleTaskNotification(payload);
    previous[reminder.id] = signature;
    save();
  }
}

/** Retry the desktop card once and allow the native toast fallback on that attempt. */
export async function deliverReminder(reminder: Reminder, desktop: boolean, style: ReminderStyle): Promise<void> {
  const { id, entityType, entityId, taskId, title, body, at, persistent, timing } = reminder;
  const key = `${id}:${at}`;
  const documentVisible = typeof document !== 'undefined' && document.visibilityState === 'visible';
  const channel = decideReminderChannel({ desktop, style, state: undefined, documentVisible });

  if (channel === 'web') {
    await deliverWebTaskReminder(key, title, reminderNotificationBody(timing, body));
    return;
  }
  if (channel === 'system-toast') {
    await showDesktopTaskReminder(taskId, title, reminderNotificationBody(timing, body), entityType, entityId);
    return;
  }
  if (channel === 'app-card') {
    pushReminderCard({ key, entityType, entityId, taskId, title, body, at, persistent, timing });
    return;
  }

  const attempt = (fallbackBody?: string) => showDesktopReminderCard(
    { id: key, entityType, entityId, taskId, title, body, dueAt: new Date(at).toISOString(), timing }, fallbackBody,
  )
    .catch((error: unknown) => ({ fallback: true as const, reason: reasonFrom(error) }));

  let result: { fallback: boolean; reason?: string } | undefined = await attempt();
  if (!result || result.fallback) result = await attempt(reminderNotificationBody(timing, body));

  if (!result || result.fallback) {
    const reason = result?.reason || t('views.reminder.nativeWindowFailed');
    console.error('DailyOS self-drawn reminder window unavailable:', reason);
    setReminderDiagnostic(reason);
    return;
  }
  setReminderDiagnostic(null);
}

export function scheduleForegroundReminders(reminders: Reminder[], desktop: boolean, style: ReminderStyle = 'card'): () => void {
  const timers = reminders.map((reminder) => {
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      const remaining = reminder.at - Date.now();
      if (remaining > 0) {
        timer = setTimeout(next, Math.min(remaining, maxDelay));
        return;
      }
      void deliverReminder(reminder, desktop, style).catch((error: unknown) => console.error('DailyOS reminder delivery failed', error));
    };
    next();
    return () => clearTimeout(timer);
  });
  return () => timers.forEach((clear) => clear());
}
