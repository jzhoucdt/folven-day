import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { calendarDay } from '../features/calendar/calendarData';
import { clearShowChineseCalendarOverride, getShowChineseCalendar, setShowChineseCalendar } from '../features/calendar/lunarPreference';
import { useI18nStore } from '../i18n';
import { getDayMeta } from './calendarLayout';

describe('Chinese lunar calendar opt-in preference', () => {
  beforeEach(() => {
    window.localStorage.clear();
    clearShowChineseCalendarOverride();
    useI18nStore.getState().setLanguage('zh-CN');
  });

  afterEach(() => {
    window.localStorage.clear();
    clearShowChineseCalendarOverride();
  });

  it('defaults to enabled in zh-CN and disabled in en-US', () => {
    expect(getShowChineseCalendar()).toBe(true);
    const zhSolarTerm = getDayMeta(7); // 2026-12-07 (大雪)
    expect(zhSolarTerm.lunar).toBe('大雪');
    expect(zhSolarTerm.badge).toBe('work');

    useI18nStore.getState().setLanguage('en-US');
    expect(getShowChineseCalendar()).toBe(false);
    const enSolarTerm = getDayMeta(7);
    expect(enSolarTerm.lunar).toBe('');
    expect(enSolarTerm.badge).toBeUndefined();

    const enCalendarDay = calendarDay(7, new Date(2026, 11, 7));
    expect(enCalendarDay.lunar).toBe('');
    expect(enCalendarDay.badge).toBeUndefined();
  });

  it('respects explicit opt-in in en-US and opt-out in zh-CN', () => {
    useI18nStore.getState().setLanguage('en-US');
    setShowChineseCalendar(true);
    expect(getShowChineseCalendar()).toBe(true);
    const optedIn = getDayMeta(21); // 2026-12-21 (冬至)
    expect(optedIn.lunar).toBe('冬至');
    expect(optedIn.badge).toBe('work');

    useI18nStore.getState().setLanguage('zh-CN');
    setShowChineseCalendar(false);
    expect(getShowChineseCalendar()).toBe(false);
    const optedOut = getDayMeta(21);
    expect(optedOut.lunar).toBe('');
    expect(optedOut.badge).toBeUndefined();
  });
});
