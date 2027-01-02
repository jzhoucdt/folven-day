import { t, useI18nStore } from './i18n';
import { demoLocalKey, isDemoMode } from './demo/demoMode';
import { liveQuery, type Table } from 'dexie';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { apiClient } from './lib/apiClient';
import { clampUserError, formatNetworkOrUserError, formatUserError } from './lib/formatUserError';
import { isAndroidCapacitor, syncWidgetData } from './native/androidBridge';
import { isTauri, notifyDesktopWidget, onDesktopTaskReminderAction, showDesktopTaskReminder } from './native/tauriBridge';
import { habitReminders, reconcileAndroidReminders, scheduleForegroundReminders, taskReminders } from './native/taskReminders';
import type { ReminderStyle } from './native/reminderChannel';
import { reminderNotificationBody, taskReminderTiming } from './native/reminderTiming';
import { formatSchedule, parseSchedule, toDateKey } from './features/habits/habitSchedule';
import { habitCheckin } from './utils/viewData';
import { getDb, isQuotaExceededError } from './storage/db';
import { LOCAL_USER_ID } from './storage/localWorkspace';
import { getSyncEngine, type SocketHealthState, type SyncHealth } from './storage/syncEngine';
import { useAppearanceStore } from './theme/appearanceStore';
import type { SyncEntities, SyncEntityType, UserPreferences, UserProfile } from './types/domain';

export { apiClient, getDb, getSyncEngine, type SocketHealthState, type SyncHealth };

const preferenceDefaults = {
  theme: 'system' as const,
  sleepModeEnabled: false,
  weekViewOpacity: 0.68,
  weekColorMode: 'tag' as const,
  defaultPomodoroMin: 25,
  defaultShortBreakMin: 5,
  defaultLongBreakMin: 15,
  defaultLongBreakEvery: 4,
  reminderStyle: 'card' as const,
};
const preferenceEvent = 'dailyos:preferences-updated';
const pendingPreferencesKey = (workspace: string) => demoLocalKey(`dailyos-pending-preferences:${workspace}`);

function publishPreferences(): void { globalThis.dispatchEvent?.(new Event(preferenceEvent)); }

function readPendingPreferences(workspace: string): Record<string, unknown> {
  try {
    const pending: unknown = JSON.parse(globalThis.localStorage?.getItem(pendingPreferencesKey(workspace)) ?? '{}');
    return pending && typeof pending === 'object' && !Array.isArray(pending) ? pending as Record<string, unknown> : {};
  } catch { return {}; }
}

export async function syncPendingPreferences(userId = apiClient.getUserId()): Promise<void> {
  if (!userId || userId !== apiClient.getUserId() || (!isDemoMode() && !navigator.onLine)) return;
  const workspace = apiClient.getWorkspaceKey();
  const pending = readPendingPreferences(workspace);
  if (!Object.keys(pending).length) return;
  await apiClient.request('/api/v1/preferences', { method: 'PATCH', json: { prefs_json: pending } });
  const remaining = readPendingPreferences(workspace);
  for (const [key, value] of Object.entries(pending)) {
    if (JSON.stringify(remaining[key]) === JSON.stringify(value)) delete remaining[key];
  }
  try {
    if (Object.keys(remaining).length) globalThis.localStorage?.setItem(pendingPreferencesKey(workspace), JSON.stringify(remaining));
    else globalThis.localStorage?.removeItem(pendingPreferencesKey(workspace));
  } catch { /* The IndexedDB copy remains the device-local fallback. */ }
}

export function useUserId(): string {
  return useSyncExternalStore(subscribeToUser, readUserId, () => '');
}

const subscribeToUser = (listener: () => void) => apiClient.subscribeSession(listener);
const readUserId = () => apiClient.getUserId() ?? LOCAL_USER_ID;

function isOwnedEntity(row: { userId?: string; version: number; deletedAt?: string | null }, userId: string): boolean {
  return !row.deletedAt && (
    row.userId === userId || (userId === LOCAL_USER_ID && !row.userId && row.version === 0)
  );
}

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
  const unlisten = desktop && userId ? onDesktopTaskReminderAction(({ taskId, entityType = 'task', entityId, action, minutes: snoozeMinutes }) => {
    const targetId = entityId ?? taskId;
    const snoozeKey = `${entityType}:${targetId}`;
    clearTimeout(snoozed.get(snoozeKey));
    snoozed.delete(snoozeKey);
    if (entityType === 'habit') {
      const readActiveHabit = async () => {
        const habit = await database.habits.get(targetId);
        if (!active || workspace !== apiClient.getWorkspaceKey() || !habit || !isOwnedEntity(habit, userId) || habit.archivedAt) {
          return undefined;
        }
        const today = toDateKey(new Date());
        const existing = await database.habitCheckins.where('[habitId+checkinDate]').equals([targetId, today])
          .and((entry) => isOwnedEntity(entry, userId)).first();
        if (!active || workspace !== apiClient.getWorkspaceKey()) return undefined;
        const target = Math.max(1, habit.targetCount);
        return (existing?.count ?? 0) < target ? { habit, today, existing, target } : undefined;
      };
      if (action === 'complete') {
        void readActiveHabit().then(async (state) => {
          if (!state) return;
          const row = await habitCheckin(state.habit, state.today, state.existing);
          if (!active || workspace !== apiClient.getWorkspaceKey()) return;
          const count = (state.existing?.count ?? 0) + 1;
          await upsertEntity('habitCheckin', row.id, { ...row, count });
        }).catch(handleReminderError);
      } else if (action === 'snooze') {
        const minutes = typeof snoozeMinutes === 'number' && Number.isFinite(snoozeMinutes) && snoozeMinutes > 0
          ? Math.min(24 * 60, Math.floor(snoozeMinutes))
          : 15;
        snoozed.set(snoozeKey, setTimeout(() => {
          snoozed.delete(snoozeKey);
          void readActiveHabit().then(async (state) => {
            if (!state) return;
            const body = formatSchedule(parseSchedule(state.habit.frequency), state.target);
            const timing = { startAt: new Date().toISOString(), endAt: null, isAllDay: false, timezone: null };
            await showDesktopTaskReminder(targetId, state.habit.name, reminderNotificationBody(timing, body), 'habit', targetId);
          }).catch(handleReminderError);
        }, minutes * 60_000));
      }
      return;
    }
    const readTask = async () => {
      const task = await database.tasks.get(targetId);
      return active && workspace === apiClient.getWorkspaceKey() && task?.userId === userId && !task.deletedAt && task.status === 'todo' ? task : undefined;
    };
    if (action === 'complete') {
      void readTask().then(async (task) => {
        if (task) await upsertEntity('task', targetId, { status: 'completed', completedAt: new Date().toISOString() });
      }).catch(handleReminderError);
    } else if (action === 'snooze') {
      const minutes = Number.isFinite(snoozeMinutes) && (snoozeMinutes ?? 0) > 0
        ? Math.min(24 * 60, Math.floor(snoozeMinutes!))
        : 15;
      snoozed.set(snoozeKey, setTimeout(() => {
        snoozed.delete(snoozeKey);
        void readTask().then(async (task) => {
          if (task) await showDesktopTaskReminder(targetId, task.title, reminderNotificationBody(taskReminderTiming(task), task.content ?? ''));
        }).catch(handleReminderError);
      }, minutes * 60_000));
    }
  }).catch((error: unknown) => { handleReminderError(error); return () => undefined; }) : undefined;
  const refresh = () => work = work.then(async () => {
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const [rows, sessions, habitRows, checkinRows] = userId ? await Promise.all([
      database.tasks.where('userId').equals(userId).toArray(),
      database.focusSessions.where('userId').equals(userId).toArray(),
      database.habits.toArray(),
      database.habitCheckins.toArray(),
    ]) : [[], [], [], []];
    if (!active || workspace !== apiClient.getWorkspaceKey()) return;
    const tasks = rows.filter((task) => !task.deletedAt);
    const habits = habitRows.filter((habit) => isOwnedEntity(habit, userId));
    const checkins = checkinRows.filter((checkin) => isOwnedEntity(checkin, userId));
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
    const nowMs = Date.now();
    const reminders = [
      ...taskReminders(tasks, android ? Number.NEGATIVE_INFINITY : nowMs),
      // Keep today's elapsed Android slot in the ledger so refresh leaves the delivered notification visible.
      ...habitReminders(habits, checkins, nowMs, android ? 7 : 1, { retainElapsed: android }),
    ];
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
    database.habits.toArray(),
    database.habitCheckins.toArray(),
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

export function useEntities<T extends SyncEntityType>(entityType: T): SyncEntities[T][] {
  return useEntitySnapshot(entityType).entities;
}

export function useTaskEntities() {
  const engine = getSyncEngine();
  const initialSyncComplete = useSyncExternalStore(engine.subscribeInitialSync, engine.hasCompletedInitialSync, () => false);
  const { entities, readAfterSync } = useEntitySnapshot('task', initialSyncComplete);
  return { entities, ready: initialSyncComplete && readAfterSync };
}

export function useEntitySnapshot<T extends SyncEntityType>(entityType: T, initialSyncComplete = false) {
  const userId = useUserId();
  const table = getDb().entityTable(entityType) as Table<SyncEntities[T] & { deletedAt?: string | null }, string>;
  const [snapshot, setSnapshot] = useState({ table, userId, entities: [] as SyncEntities[T][], loaded: false, readAfterSync: false });
  useEffect(() => {
    if (!userId) return;
    // Resubscribe after the initial pull commits so a stale empty read cannot end hydration.
    const subscription = liveQuery(() => table.toArray()).subscribe({
      next: (rows) => setSnapshot({
        table, userId, loaded: true, readAfterSync: initialSyncComplete,
        entities: rows.filter((row) => {
          const owned = row as SyncEntities[T] & { userId?: string };
          return entityType === 'userProfile' ? owned.id === userId && !owned.deletedAt : isOwnedEntity(owned, userId);
        }),
      }),
      error: (error: unknown) => console.error('DailyOS local data subscription failed', error),
    });
    return () => subscription.unsubscribe();
  }, [entityType, initialSyncComplete, table, userId]);
  return snapshot.table === table && snapshot.userId === userId ? snapshot : { entities: [], loaded: false, readAfterSync: false };
}

function toPreferenceRecord(userId: string, preferences: Partial<UserPreferences> = {}, version = 0): UserPreferences {
  return {
    id: userId, userId, version, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
    ...preferenceDefaults, ...preferences,
  };
}

async function readLocalPreferences(database: ReturnType<typeof getDb>, userId: string): Promise<UserPreferences | undefined> {
  try {
    return await database.userPreferences.get(userId);
  } catch {
    return undefined;
  }
}

export function usePreferences(): UserPreferences {
  const userId = useUserId();
  const database = getDb();
  const [preferences, setPreferences] = useState<UserPreferences>(toPreferenceRecord(''));
  useEffect(() => {
    let active = true;
    setPreferences(toPreferenceRecord(userId));
    if (!userId) return;
    const refreshLocal = () => {
      void readLocalPreferences(database, userId).then((saved) => { if (active && saved) setPreferences(saved); });
    };
    globalThis.addEventListener(preferenceEvent, refreshLocal);
    void (async () => {
      const cached = await readLocalPreferences(database, userId);
      if (active && cached) {
        setPreferences(cached);
        useAppearanceStore.getState().applyAppearancePreferences(cached);
      }
      if (!active || userId !== apiClient.getUserId()) return;
      try {
        const response = await apiClient.request<{ prefs_json?: Record<string, unknown>; version?: number }>('/api/v1/preferences');
        if (!active) return;
        const pending = readPendingPreferences(apiClient.getWorkspaceKey());
        const remote = toPreferenceRecord(userId, { ...response.prefs_json, ...pending } as Partial<UserPreferences>, response.version);
        try {
          await database.userPreferences.put(remote);
        } catch { /* Keep fetched preferences in memory when IndexedDB is unavailable. */ }
        if (!active) return;
        setPreferences(remote);
        useAppearanceStore.getState().applyAppearancePreferences(remote);
      } catch { /* Cached preferences remain available offline. */ }
    })();
    return () => { active = false; globalThis.removeEventListener(preferenceEvent, refreshLocal); };
  }, [userId, database]);
  return preferences;
}

export async function refreshPreferences(userId = apiClient.getUserId()): Promise<UserPreferences | undefined> {
  if (!userId || userId !== apiClient.getUserId()) return undefined;
  const database = getDb();
  const response = await apiClient.request<{ prefs_json?: Record<string, unknown>; version?: number }>('/api/v1/preferences');
  const pending = readPendingPreferences(apiClient.getWorkspaceKey());
  const preferences = toPreferenceRecord(userId, { ...response.prefs_json, ...pending } as Partial<UserPreferences>, response.version);
  await database.userPreferences.put(preferences);
  if (database === getDb()) useAppearanceStore.getState().applyAppearancePreferences(preferences);
  publishPreferences();
  return preferences;
}

export async function updatePreferences(patch: Partial<UserPreferences>): Promise<string> {
  const userId = readUserId();
  const database = getDb();
  const workspace = apiClient.getWorkspaceKey();
  const current = await database.userPreferences.get(userId);
  const next = toPreferenceRecord(userId, { ...current, ...patch }, current?.version ?? 0);
  await database.userPreferences.put(next);
  if (database === getDb()) useAppearanceStore.getState().applyAppearancePreferences(next);
  publishPreferences();
  if (userId !== apiClient.getUserId()) {
    await getSyncEngine().enqueueMutation({ entityType: 'userPreferences', entityId: userId, op: 'upsert', payload: { ...patch, userId } });
    return 'preferences:' + userId;
  }
  const pending = { ...readPendingPreferences(workspace), ...patch };
  try { globalThis.localStorage?.setItem(pendingPreferencesKey(workspace), JSON.stringify(pending)); } catch { /* IndexedDB still preserves this device's immediate preference. */ }
  if (workspace === apiClient.getWorkspaceKey()) await syncPendingPreferences(userId);
  publishPreferences();
  return 'preferences:' + userId;
}

export async function saveProfile(patch: Partial<UserProfile>): Promise<UserProfile> {
  const id = readUserId();
  const database = getDb();
  const workspace = apiClient.getWorkspaceKey();
  const previous = await database.userProfiles.get(id);
  const optimistic = {
    ...previous, ...patch, id, version: previous?.version ?? 0,
    phoneE164: patch.phoneE164 ?? previous?.phoneE164 ?? '',
    nickname: patch.nickname === undefined ? previous?.nickname ?? null : patch.nickname,
    bio: patch.bio === undefined ? previous?.bio ?? null : patch.bio,
    avatarFileId: patch.avatarFileId === undefined ? previous?.avatarFileId ?? null : patch.avatarFileId,
    createdAt: previous?.createdAt ?? new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
  } as UserProfile;
  await database.userProfiles.put(optimistic);
  const payload = Object.fromEntries(Object.entries(patch).map(([key, value]) => [
    key.replace(/[A-Z]/g, (letter) => '_' + letter.toLowerCase()), value,
  ]));
  if (id !== apiClient.getUserId() || workspace !== apiClient.getWorkspaceKey()) {
    await getSyncEngine().enqueueMutation({ entityType: 'userProfile', entityId: id, op: 'upsert', payload: { ...patch } });
    return optimistic;
  }
  const response = await apiClient.request<Record<string, unknown>>('/api/v1/me', { method: 'PATCH', json: payload });
  const profile = {
    ...optimistic,
    id: String(response.id ?? id),
    phoneE164: String(response.phone_e164 ?? optimistic.phoneE164),
    nickname: (response.nickname as string | null) ?? null,
    bio: (response.bio as string | null) ?? null,
    avatarFileId: (response.avatar_file_id as string | null) ?? null,
    version: Number(response.version ?? optimistic.version),
    updatedAt: String(response.updated_at ?? new Date().toISOString()),
  };
  await database.userProfiles.put(profile);
  return profile;
}

export async function refreshProfile(): Promise<UserProfile | undefined> {
  const id = apiClient.getUserId();
  if (!id) return undefined;
  const database = getDb();
  const response = await apiClient.request<Record<string, unknown>>('/api/v1/me');
  const profile: UserProfile = {
    id, version: Number(response.version ?? 0), createdAt: String(response.created_at ?? new Date().toISOString()),
    updatedAt: String(response.updated_at ?? new Date().toISOString()), deletedAt: null, phoneE164: String(response.phone_e164 ?? ''),
    nickname: (response.nickname as string | null) ?? null, bio: (response.bio as string | null) ?? null,
    avatarFileId: (response.avatar_file_id as string | null) ?? null,
  };
  await database.userProfiles.put(profile);
  return profile;
}

export async function upsertEntity<T extends Exclude<SyncEntityType, 'userProfile' | 'userPreferences'>>(
  entityType: T, entityId: string, payload: Partial<SyncEntities[T]>,
): Promise<string> {
  const userId = readUserId();
  return getSyncEngine().enqueueMutation({ entityType, entityId, op: 'upsert', payload: { ...payload, userId } as Partial<SyncEntities[T]> });
}

export async function deleteEntity<T extends Exclude<SyncEntityType, 'userProfile' | 'userPreferences'>>(
  entityType: T, entityId: string,
): Promise<string> {
  return getSyncEngine().enqueueMutation({ entityType, entityId, op: 'delete' });
}

export async function restoreEntity<T extends Exclude<SyncEntityType, 'userProfile' | 'userPreferences'>>(
  entityType: T, entityId: string, payload: Partial<SyncEntities[T]> = {},
): Promise<string> {
  const userId = readUserId();
  return getSyncEngine().enqueueMutation({
    entityType,
    entityId,
    op: 'upsert',
    payload: { ...payload, userId, restore: true } as Partial<SyncEntities[T]> & { restore?: true },
  });
}

export function describeError(error: unknown): string {
  if (isQuotaExceededError(error)) {
    getDb().reportStorageError(error);
    return t('error.storage.quotaExceeded');
  }
  const networkMessage = formatNetworkOrUserError(error);
  if (networkMessage) return networkMessage;
  if (error && typeof error === 'object' && 'body' in error) {
    const { status, body } = error as { status?: unknown; body: unknown };
    return formatUserError(typeof status === 'number' ? status : undefined, body);
  }
  return clampUserError(error instanceof Error ? error.message : t('runtime.offline'));
}
