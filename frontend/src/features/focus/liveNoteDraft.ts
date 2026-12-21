import { readStorageItem, removeStorageItem, storageKeyPair, writeStorageItem } from '../../lib/storageKeys';

const liveNoteKey = (sessionId: string) => storageKeyPair(
  `folven-day-focus-live-note:${sessionId}`,
  `dailyos:focus-live-note:${sessionId}`,
);

export function readLiveNoteDraft(sessionId: string): string | null {
  return readStorageItem(liveNoteKey(sessionId));
}

export function writeLiveNoteDraft(sessionId: string, note: string): void {
  writeStorageItem(liveNoteKey(sessionId), note);
}

export function clearLiveNoteDraft(sessionId: string): void {
  removeStorageItem(liveNoteKey(sessionId));
}
