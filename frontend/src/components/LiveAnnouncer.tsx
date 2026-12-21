import { useSyncExternalStore } from 'react';

export type AnnouncePoliteness = 'polite' | 'assertive';

interface SlotState {
  text: string;
  slot: 0 | 1;
}

interface AnnouncerState {
  polite: SlotState;
  assertive: SlotState;
}

const DEDUPE_WINDOW_MS = 1000;

let state: AnnouncerState = {
  polite: { text: '', slot: 0 },
  assertive: { text: '', slot: 0 },
};

const lastAnnounced: Record<AnnouncePoliteness, { text: string; at: number }> = {
  polite: { text: '', at: -Infinity },
  assertive: { text: '', at: -Infinity },
};

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AnnouncerState {
  return state;
}

/**
 * Announces a status message through the mounted global LiveAnnouncer.
 * Rapid duplicate messages with the same politeness within the dedupe window are ignored;
 * later repeats alternate DOM slots so screen readers re-announce them reliably.
 */
export function announce(message: string, politeness: AnnouncePoliteness = 'polite'): void {
  const text = message.trim();
  if (!text) return;
  const now = Date.now();
  const prev = lastAnnounced[politeness];
  if (prev.text === text && now - prev.at < DEDUPE_WINDOW_MS) return;

  lastAnnounced[politeness] = { text, at: now };
  const current = state[politeness];
  const nextSlot: 0 | 1 = current.slot === 0 ? 1 : 0;
  state = {
    ...state,
    [politeness]: { text, slot: nextSlot },
  };
  emit();
}

/** Resets announcer state (intended for test isolation). */
export function resetLiveAnnouncer(): void {
  state = {
    polite: { text: '', slot: 0 },
    assertive: { text: '', slot: 0 },
  };
  lastAnnounced.polite = { text: '', at: -Infinity };
  lastAnnounced.assertive = { text: '', at: -Infinity };
  emit();
}

/**
 * Mounted global live-region container providing polite (`role="status"`) and
 * assertive (`role="alert"`) screen reader announcements without moving focus.
 */
export function LiveAnnouncer() {
  const current = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return (
    <div data-live-announcer="" className="sr-only">
      <div role="status" aria-live="polite" aria-atomic="true">
        <span>{current.polite.slot === 0 ? current.polite.text : ''}</span>
        <span>{current.polite.slot === 1 ? current.polite.text : ''}</span>
      </div>
      <div role="alert" aria-live="assertive" aria-atomic="true">
        <span>{current.assertive.slot === 0 ? current.assertive.text : ''}</span>
        <span>{current.assertive.slot === 1 ? current.assertive.text : ''}</span>
      </div>
    </div>
  );
}
