import { afterEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../i18n';
import { parseNaturalInput } from './naturalDateParser';

afterEach(() => useI18nStore.getState().setLanguage('system'));

const now = new Date(2026, 11, 2, 11);

describe('quick-add natural dates', () => {
  it.each([
    ['Read today', '2026-12-02', 'Today'],
    ['Read TOMORROW', '2026-12-03', 'Tomorrow'],
    ['Read next   week', '2026-12-09', 'Next week'],
  ])('recognizes %s in English', (input, date, label) => {
    useI18nStore.getState().setLanguage('en-US');
    expect(parseNaturalInput(input, now)).toMatchObject({ title: 'Read', date, label });
  });

  it('retains Chinese recurrence parsing and translates its preview in either locale', () => {
    useI18nStore.getState().setLanguage('zh-CN');
    expect(parseNaturalInput('晨跑 每周一 08:30', now)).toEqual({
      title: '晨跑', date: '2026-12-07', startTime: '08:30', rrule: { freq: 'weekly', interval: 1, byday: ['MO'] },
      label: '每周一 08:30 · 重复',
    });
    useI18nStore.getState().setLanguage('en-US');
    expect(parseNaturalInput('晨跑 每周一 08:30', now)?.label).toBe('Every Monday 08:30 · Repeats');
  });

  it('leaves longer words containing an English keyword untouched', () => {
    expect(parseNaturalInput('Read Tomorrowland news', now)).toBeNull();
  });

  it.each([
    ['每年归档', '归档', '2026-12-02'],
    ['Archive every year', 'Archive', '2026-12-02'],
    ['Yearly Archive', 'Archive', '2026-12-02'],
    ['每年 明天 归档', '归档', '2026-12-03'],
    ['Archive every   year tomorrow', 'Archive', '2026-12-03'],
  ])('anchors a generic yearly repeat in %s', (input, title, date) => {
    expect(parseNaturalInput(input, now)).toMatchObject({
      title, date, rrule: { freq: 'yearly', interval: 1 },
    });
  });

  it.each([
    [new Date(2026, 10, 30, 21), '2026-12-01'],
    [new Date(2026, 11, 1, 21), '2026-12-01'],
    [new Date(2026, 11, 2, 21), '2027-01-01'],
  ])('finds the upcoming first day of a month from %s', (base, date) => {
    useI18nStore.getState().setLanguage('zh-CN');
    expect(parseNaturalInput('每月1号 交房租', base)).toEqual({
      title: '交房租', date, startTime: null,
      rrule: { freq: 'monthly', interval: 1, bymonthday: 1 },
      label: '每月1日 · 重复',
    });
  });

  it.each([
    [new Date(2026, 10, 30, 21), '2026-12-01'],
    [new Date(2026, 11, 1, 21), '2026-12-01'],
    [new Date(2026, 11, 2, 21), '2027-12-01'],
  ])('finds the upcoming first day of a specified month from %s', (base, date) => {
    useI18nStore.getState().setLanguage('en-US');
    expect(parseNaturalInput('复盘  每年12月1日  08:15', base)).toEqual({
      title: '复盘', date, startTime: '08:15',
      rrule: { freq: 'yearly', interval: 1, bymonth: 12, bymonthday: 1 },
      label: 'Yearly on Dec 1 08:15 · Repeats',
    });
    expect(parseNaturalInput('每年12月关注年终奖', base)).toMatchObject({
      title: '关注年终奖', date,
      rrule: { freq: 'yearly', interval: 1, bymonth: 12, bymonthday: 1 },
    });
  });

  it.each([
    ['每月31日', new Date(2026, 1, 27), '2026-02-28', { freq: 'monthly', interval: 1, bymonthday: 31 }],
    ['每月31日', new Date(2028, 1, 29, 23), '2028-02-29', { freq: 'monthly', interval: 1, bymonthday: 31 }],
    ['每月31日', new Date(2026, 3, 29), '2026-04-30', { freq: 'monthly', interval: 1, bymonthday: 31 }],
    ['每月31日', new Date(2026, 0, 31, 23), '2026-01-31', { freq: 'monthly', interval: 1, bymonthday: 31 }],
    ['每年2月29号', new Date(2027, 1, 28, 23), '2027-02-28', { freq: 'yearly', interval: 1, bymonth: 2, bymonthday: 29 }],
    ['每年2月29号', new Date(2027, 2, 1), '2028-02-29', { freq: 'yearly', interval: 1, bymonth: 2, bymonthday: 29 }],
    ['每年2月31号', new Date(2028, 1, 28), '2028-02-29', { freq: 'yearly', interval: 1, bymonth: 2, bymonthday: 31 }],
  ])('clamps %s from %s without changing its repeat rule', (phrase, base, date, rrule) => {
    expect(parseNaturalInput(`${phrase} 检查`, base)).toMatchObject({ title: '检查', date, rrule });
  });

  it.each([
    ['Pay rent EVERY MONTH on the 1st', 1, '2027-01-01'],
    ['monthly on the 2nd pay rent', 2, '2026-12-02'],
    ['pay rent monthly on the 3rd', 3, '2026-12-03'],
    ['pay rent monthly on the 10th', 10, '2026-12-10'],
  ])('strips an English monthly date in %s', (input, day, date) => {
    const parsed = parseNaturalInput(input, now);
    expect(parsed?.title.toLowerCase()).toBe('pay rent');
    expect(parsed).toMatchObject({ date, rrule: { freq: 'monthly', interval: 1, bymonthday: day } });
  });

  it.each([
    '每月0号 买菜', '每月32日 买菜', '每月101日 买菜',
    '每年0月 买菜', '每年13月 买菜', '每年112月 买菜', '每年-1月 买菜',
    '每年12月0号 买菜', '每年12月32日 买菜', '每年12月100日 买菜', '每年12月-1日 买菜',
    'Pay rent monthly on the 32nd', 'Pay rent every month on the 0th',
    '每年12月1日', 'Yearly', 'Yearlyish plans',
  ])('leaves invalid dates and missing titles unparsed in %s', (input) => {
    expect(parseNaturalInput(input, now)).toBeNull();
  });

  it('keeps an invalid recurrence phrase in the title when a clock time is recognized', () => {
    expect(parseNaturalInput('每年13月买菜 08:30', now)).toMatchObject({
      title: '每年13月买菜', date: '2026-12-02', startTime: '08:30', rrule: null,
    });
  });
});
