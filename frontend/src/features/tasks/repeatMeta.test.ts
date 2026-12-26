import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../../i18n';
import { describeRepeat } from './repeatMeta';

afterEach(() => useI18nStore.getState().setLanguage('system'));

describe('Gregorian recurrence descriptions', () => {
  it.each([
    [{ freq: 'monthly' }, '每月', 'Monthly'],
    [{ freq: 'yearly' }, '每年', 'Yearly'],
    [{ freq: 'monthly', bymonthday: 1 }, '每月1日', 'Monthly on day 1'],
    [{ freq: 'yearly', bymonth: 12, bymonthday: 1 }, '每年12月1日', 'Yearly on Dec 1'],
    [{ freq: 'yearly', bymonth: '12', bymonthday: '1' }, '每年12月1日', 'Yearly on Dec 1'],
    [{ freq: 'yearly', bymonth: [2], bymonthday: [31] }, '每年2月31日', 'Yearly on Feb 31'],
    [{ freq: 'yearly', bymonth: 12 }, '每年12月', 'Yearly in Dec'],
    [{ freq: 'yearly', bymonthday: 1 }, '每年1日', 'Yearly on day 1'],
    [{ freq: 'monthly', interval: 2, bymonthday: [31, 1, 31] }, '每 2 个月1和31日', 'Every 2 months on days 1 and 31'],
    [{ freq: 'yearly', bymonth: [12, 2] }, '每年2月和12月', 'Yearly in Feb and Dec'],
    [{ freq: 'yearly', calendar: 'lunar', bymonth: 12, bymonthday: 1 }, '农历每年', 'Every lunar year'],
  ])('localizes a recurrence with %j', (rule, zh, en) => {
    useI18nStore.getState().setLanguage('zh-CN');
    expect(describeRepeat(rule)).toBe(zh);
    useI18nStore.getState().setLanguage('en-US');
    expect(describeRepeat(rule)).toBe(en);
  });
});
