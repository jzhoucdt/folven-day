import { liveQuery } from 'dexie';
import { t, useI18nStore } from '../i18n';
import { apiClient } from '../lib/apiClient';
import { getDb } from '../storage/db';
import { upsertEntity } from '../storage/entityHooks';
import { isAndroidCapacitor, syncWidgetData } from './androidBridge';
import type { ReminderStyle } from './reminderChannel';
import { reminderNotificationBody, taskReminderTiming } from './reminderTiming';
import { reconcileAndroidReminders, scheduleForegroundReminders, taskReminders } from './taskReminders';
import { isTauri, notifyDesktopWidget, onDesktopTaskReminderAction, showDesktopTaskReminder } from './tauriBridge';

export function startNativeWorkspace(userId: string): () => void {
  const database = getDb();
  const workspace = apiClient.getWorkspaceKey();
  const android = isAndroidCapacitor();
  const desktop = isTauri();
  let active = true;
  let clearTimers: (() => void) | undefined;
  let widgetSignature = '';
  let reminderSignature = '';
  let work: Promise<void> = Promise.resolve();
  const snoozed = new Map<string, ReturnType<typeof setTimeout>>();
  const handleReminderError = (error: unknown) => console.error('DailyOS reminder action failed', error);
  const unlisten = desktop && userId ? onDesktopTaskReminderAction(({ taskId, action, minutes: snoozeMinutes }) => {
    clearTimeout(snoozed.get(taskId));
    snoozed.delete(taskId);
    const readTask = async () => {
      const task = await database.tasks.get(taskId);
      return active && workspace === apiClient.getWorkspaceKey() && task?.userId === userId && !task.deletedAt && task.status === 'todo' ? task : undefined;
    };
    if (action === 'complete') {
      void readTask().then(async (task) => {
        if (task) await upsertEntity('task', taskId, { status: 'completed', completedAt: new Date().toISOString() });
      }).catch(handleReminderError);
    } else if (action === 'snooze') {
      const minutes = Number.isFinite(snoozeMinutes) && (snoozeMinutes ?? 0) > 0
        ? Math.min(24 * 60, Math.floor(snoozeMinutes!))
        : 15;
      snoozed.set(taskId, setTimeout(() => {
        snoozed.delete(taskId);
        void readTask().then(async (task) => {
          if (task) await showDesktopTaskReminder(taskId, task.title, reminderNotificationBody(taskReminderTiming(task), task.content ?? ''));
        }).catch(handleReminderError);
      }, minutes * 60_000));
    }
  }).catch((error: unknown) => { handleReminderError(error); return () => undefined; }) : undefined;
  const refresh = () => work = work.then(async () => {
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const [rows, sessions] = userId ? await Promise.all([
      database.tasks.where('userId').equals(userId).toArray(),
      database.focusSessions.where('userId').equals(userId).toArray(),
    ]) : [[], []];
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const tasks = rows.filter((task) => !task.deletedAt);
    if (android || desktop) {
      const focus = sessions.filter((session) => !session.deletedAt && ['running', 'paused'].includes(session.status))
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];
      const focusStatus = focus?.status === 'running' ? 'running' : focus?.status === 'paused' ? 'paused' : 'idle';
      const day = new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit' });
      const today = day.format(new Date());
      const widgetTasks = tasks.filter((task) => {
        const date = task.dueAt ?? task.startAt;
        return date && task.status !== 'abandoned' && day.format(new Date(date)) === today;
      }).sort((a, b) => Number(a.status === 'completed') - Number(b.status === 'completed') || a.sortOrder - b.sortOrder)
        .map(({ id, title, status, version }) => ({ id, title, completed: status === 'completed', version }));
      const focusLabel = t(focusStatus === 'running' ? 'runtime.focusRunning' : focusStatus === 'paused' ? 'runtime.focusPaused' : 'runtime.focusIdle');
      const signature = JSON.stringify([widgetTasks, focusStatus, focusLabel]);
      if (widgetSignature !== signature) {
        if (android) await syncWidgetData({ tasks: widgetTasks, focusStatus: focusLabel });
        if (desktop) await notifyDesktopWidget(focusStatus);
        widgetSignature = signature;
      }
    }
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const reminders = taskReminders(tasks, android ? Number.NEGATIVE_INFINITY : Date.now());
    const savedPrefs = userId ? await database.userPreferences.get(userId) : undefined;
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const style: ReminderStyle = savedPrefs?.reminderStyle === 'toast' ? 'toast' : 'card';
    const signature = JSON.stringify([reminders, style]);
    if (signature === reminderSignature) return;
    if (android) await reconcileAndroidReminders(reminders);
    else {
      clearTimers?.();
      clearTimers = scheduleForegroundReminders(reminders, desktop, style);
    }
    reminderSignature = signature;
  }).catch((error: unknown) => {
    console.error('DailyOS widget or reminder update failed', error);
  });
  const subscription = liveQuery(async () => userId ? Promise.all([
    database.tasks.where('userId').equals(userId).toArray(),
    database.focusSessions.where('userId').equals(userId).toArray(),
  ]) : []).subscribe({
    next: () => { void refresh(); },
    error: (error: unknown) => console.error('DailyOS native data subscription failed', error),
  });
  const dateCheck = setInterval(refresh, 60_000);
  const stopLocaleSubscription = useI18nStore.subscribe((state, previous) => {
    if (state.locale !== previous.locale) void refresh();
  });
  return () => {
    active = false;
    clearInterval(dateCheck);
    clearTimers?.();
    snoozed.forEach((timer) => clearTimeout(timer));
    void unlisten?.then((stop) => stop());
    subscription.unsubscribe();
    stopLocaleSubscription();
  };
}
