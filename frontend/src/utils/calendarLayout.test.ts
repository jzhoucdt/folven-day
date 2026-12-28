import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { calendarDay, calendarOffset } from '../features/calendar/calendarData';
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
    expect(zhSolarTerm.lunar).toBe('廿九');
    expect(zhSolarTerm.solarTerm).toBe('大雪');
    expect(zhSolarTerm.badge).toBe('work');

    useI18nStore.getState().setLanguage('en-US');
    expect(getShowChineseCalendar()).toBe(false);
    const enSolarTerm = getDayMeta(7);
    expect(enSolarTerm.lunar).toBe('');
    expect(enSolarTerm.solarTerm).toBeUndefined();
    expect(enSolarTerm.badge).toBeUndefined();

    const enCalendarDay = calendarDay(7, new Date(2026, 11, 7));
    expect(enCalendarDay.lunar).toBe('');
    expect(enCalendarDay.solarTerm).toBeUndefined();
    expect(enCalendarDay.badge).toBeUndefined();
  });

  it('respects explicit opt-in in en-US and opt-out in zh-CN', () => {
    const winterSolstice = new Date(2028, 11, 21);
    const offset = calendarOffset(winterSolstice);
    useI18nStore.getState().setLanguage('en-US');
    setShowChineseCalendar(true);
    expect(getShowChineseCalendar()).toBe(true);
    const optedIn = calendarDay(offset, winterSolstice);
    expect(optedIn.solarTerm).toBe('冬至');
    expect(optedIn.badge).toBe('work');
    expect(calendarDay(offset + 1, winterSolstice).solarTerm).toBeUndefined();

    useI18nStore.getState().setLanguage('zh-CN');
    expect(getShowChineseCalendar()).toBe(true);
    setShowChineseCalendar(false);
    expect(getShowChineseCalendar()).toBe(false);
    const optedOut = calendarDay(offset, winterSolstice);
    expect(optedOut.lunar).toBe('');
    expect(optedOut.solarTerm).toBeUndefined();
    expect(optedOut.badge).toBeUndefined();
  });

  it('uses the Chinese holiday schedule for days off and make-up workdays', () => {
    const holiday = new Date(2026, 1, 17);
    const makeUpWorkday = new Date(2026, 1, 14);
    expect(calendarDay(calendarOffset(holiday), holiday).badge).toBe('off');
    expect(calendarDay(calendarOffset(makeUpWorkday), holiday).badge).toBe('work');
  });
});
