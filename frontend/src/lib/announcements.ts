export type AnnouncementLevel = 'info' | 'warning' | 'maintenance';

export interface Announcement {
  id: string;
  title: string;
  message: string;
  level: AnnouncementLevel;
  starts_at: string | null;
  ends_at: string | null;
  is_active: boolean;
  dismissible: boolean;
  created_by: string | null;
  created_at: string;
}

import { readStorageItem, storageKeyPair, writeStorageItem } from './storageKeys';

const dismissedKey = storageKeyPair('folven-day-announcements-dismissed', 'dailyos.announcements.dismissed');

/** Dismissed ids live in sessionStorage only, so a new browser session shows the notice again. */
export function readDismissedAnnouncements(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(readStorageItem(dismissedKey, globalThis.sessionStorage ?? null) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch { return new Set(); }
}

export function dismissAnnouncement(id: string): Set<string> {
  const next = readDismissedAnnouncements().add(id);
  writeStorageItem(dismissedKey, JSON.stringify([...next]), globalThis.sessionStorage ?? null);
  return next;
}

export function isAnnouncementList(value: unknown): value is Announcement[] {
  return Array.isArray(value) && value.every((item) => item && typeof item === 'object' && typeof (item as Announcement).id === 'string');
}
