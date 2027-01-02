import type { ReminderTiming } from './reminderTiming';

export type ReminderEntityType = 'task' | 'habit';

/** In-app reminder cards: the foreground scheduler pushes here, App renders the floating card. */
export interface ReminderCard {
  key: string;
  taskId: string;
  entityType?: ReminderEntityType;
  entityId?: string;
  title: string;
  body: string;
  at: number;
  persistent: boolean;
  timing?: ReminderTiming;
}

let cards: ReminderCard[] = [];
const listeners = new Set<() => void>();
const snoozeTimers = new Map<string, { entityType: ReminderEntityType; entityId: string; timer: ReturnType<typeof setTimeout> }>();
const emit = () => listeners.forEach((listener) => listener());

function cardEntity(card: Pick<ReminderCard, 'taskId' | 'entityType' | 'entityId'>): { entityType: ReminderEntityType; entityId: string } {
  return {
    entityType: card.entityType ?? 'task',
    entityId: card.entityId ?? card.taskId,
  };
}

export const subscribeReminderCards = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
export const getReminderCards = (): ReminderCard[] => cards;

export function pushReminderCard(card: ReminderCard): void {
  if (cards.some((item) => item.key === card.key)) return;
  cards = [...cards, card];
  emit();
}

export function dismissReminderCard(key: string): void {
  if (!cards.some((item) => item.key === key)) return;
  cards = cards.filter((item) => item.key !== key);
  emit();
}

/** Hides the card now and shows it again after the chosen delay. */
export function snoozeReminderCard(card: ReminderCard, minutes: number): void {
  dismissReminderCard(card.key);
  clearTimeout(snoozeTimers.get(card.key)?.timer);
  const timer = setTimeout(() => {
    snoozeTimers.delete(card.key);
    pushReminderCard(card);
  }, minutes * 60_000);
  const { entityType, entityId } = cardEntity(card);
  snoozeTimers.set(card.key, { entityType, entityId, timer });
}

/** Drops visible and snoozed cards of an entity (task or habit). */
export function clearReminderCardsForEntity(entityType: ReminderEntityType, entityId: string): void {
  for (const [key, snooze] of snoozeTimers) {
    if (snooze.entityType !== entityType || snooze.entityId !== entityId) continue;
    clearTimeout(snooze.timer);
    snoozeTimers.delete(key);
  }
  for (const card of cards.filter((item) => {
    const target = cardEntity(item);
    return target.entityType === entityType && target.entityId === entityId;
  })) {
    dismissReminderCard(card.key);
  }
}

/** Drops visible and snoozed cards of a task. */
export function clearReminderCardsForTask(taskId: string): void {
  clearReminderCardsForEntity('task', taskId);
}

export const canShowReminderCard = (): boolean => typeof document !== 'undefined' && document.visibilityState === 'visible';
