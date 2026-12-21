import { readStorageItem, storageKeyPair, writeStorageItem } from '../../lib/storageKeys';

/**
 * The backend `focus_sessions` table only has `task_id`, so a habit link is kept locally
 * (session id -> habit id). Task links still sync through `taskId`.
 */
const KEY = storageKeyPair('folven-day-focus-habit-links', 'dailyos:focus-habit-links', { demoScoped: true });

function read(): Record<string, string> {
  try {
    const parsed: unknown = JSON.parse(readStorageItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function loadHabitLinks(): Record<string, string> {
  return read();
}

export function saveHabitLink(sessionId: string, habitId: string | null): Record<string, string> {
  const links = read();
  if (habitId) links[sessionId] = habitId; else delete links[sessionId];
  writeStorageItem(KEY, JSON.stringify(links));
  return links;
}
