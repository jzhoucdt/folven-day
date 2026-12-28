import { describe, expect, it } from 'vitest';
import { decideReminderChannel, MAX_DESKTOP_REMINDER_CARDS, splitVisibleCards } from './reminderChannel';

describe('decideReminderChannel', () => {
  it('keeps non-desktop on the in-app card while visible, web notification when hidden', () => {
    expect(decideReminderChannel({ desktop: false, style: 'card', documentVisible: true })).toBe('app-card');
    expect(decideReminderChannel({ desktop: false, style: 'card', documentVisible: false })).toBe('web');
    // Web ignores the desktop-only toast preference.
    expect(decideReminderChannel({ desktop: false, style: 'toast', documentVisible: true })).toBe('app-card');
  });

  it('routes straight to the OS toast when the user picks system notifications', () => {
    expect(decideReminderChannel({ desktop: true, style: 'toast' })).toBe('system-toast');
    expect(decideReminderChannel({ desktop: true, style: 'toast', documentVisible: true })).toBe('system-toast');
  });

  it('always uses the self-drawn desktop card for card style on desktop', () => {
    expect(decideReminderChannel({ desktop: true, style: 'card' })).toBe('desktop-card');
    expect(decideReminderChannel({ desktop: true, style: 'card', documentVisible: true })).toBe('desktop-card');
    expect(decideReminderChannel({ desktop: true, style: 'card', documentVisible: false })).toBe('desktop-card');
  });
});

describe('splitVisibleCards', () => {
  const cards = (ids: string[]) => ids.map((id) => ({ id }));

  it(`shows at most ${MAX_DESKTOP_REMINDER_CARDS} cards and folds the rest into the overflow count`, () => {
    expect(splitVisibleCards(cards(['a', 'b', 'c', 'd', 'e']))).toMatchObject({
      visible: cards(['a', 'b', 'c']),
      overflow: 2,
    });
  });

  it('reports zero overflow at or below the limit', () => {
    expect(splitVisibleCards(cards(['a', 'b', 'c']))).toMatchObject({ visible: cards(['a', 'b', 'c']), overflow: 0 });
    expect(splitVisibleCards(cards([]))).toMatchObject({ visible: [], overflow: 0 });
  });
});
