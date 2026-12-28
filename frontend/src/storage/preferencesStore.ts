import { useEffect, useState } from 'react';
import { demoLocalKey, isDemoMode } from '../demo/demoMode';
import { apiClient } from '../lib/apiClient';
import { useAppearanceStore } from '../theme/appearanceStore';
import type { UserPreferences } from '../types/domain';
import { getDb } from './db';
import { readUserId, useUserId } from './entityHooks';
import { getSyncEngine } from './syncEngine';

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

function toPreferenceRecord(userId: string, preferences: Partial<UserPreferences> = {}, version = 0): UserPreferences {
  return {
    id: userId, userId, version, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), deletedAt: null,
    ...preferenceDefaults, ...preferences,
  };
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

export function usePreferences(): UserPreferences {
  const userId = useUserId();
  const database = getDb();
  const [preferences, setPreferences] = useState<UserPreferences>(toPreferenceRecord(''));
  useEffect(() => {
    let active = true;
    setPreferences(toPreferenceRecord(userId));
    if (!userId) return;
    const refreshLocal = () => {
      void database.userPreferences.get(userId).then((saved) => { if (active && saved) setPreferences(saved); });
    };
    globalThis.addEventListener(preferenceEvent, refreshLocal);
    void (async () => {
      const cached = await database.userPreferences.get(userId);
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
        await database.userPreferences.put(remote);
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
