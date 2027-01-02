import { beforeEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../../i18n';
import { DEFAULT_HABIT_CATEGORY, defaultHabitCategory, defaultSchedule, formatSchedule, habitCategoryLabel } from './habitSchedule';

describe('habitSchedule localization', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
  });

  it('returns localized default habit category per locale', () => {
    expect(defaultHabitCategory()).toBe('日常习惯');

    useI18nStore.getState().setLanguage('en-US');
    expect(defaultHabitCategory()).toBe('Daily habits');
  });

  it('normalizes legacy default categories across locales while preserving custom categories', () => {
    useI18nStore.getState().setLanguage('en-US');
    expect(habitCategoryLabel(undefined)).toBe('Daily habits');
    expect(habitCategoryLabel('')).toBe('Daily habits');
    expect(habitCategoryLabel(DEFAULT_HABIT_CATEGORY)).toBe('Daily habits');
    expect(habitCategoryLabel('  Fitness  ')).toBe('  Fitness  ');
    expect(habitCategoryLabel('Fitness')).toBe('Fitness');

    useI18nStore.getState().setLanguage('zh-CN');
    expect(habitCategoryLabel('Daily habits')).toBe('日常习惯');
    expect(habitCategoryLabel('运动')).toBe('运动');
  });

  it('formats custom-day schedules with a fallback when Intl.ListFormat is unavailable', () => {
    const customSchedule = { ...defaultSchedule, type: 'custom_days' as const, days: [1, 3, 5] };

    useI18nStore.getState().setLanguage('en-US');
    expect(formatSchedule(customSchedule)).toContain('Mon');
    expect(formatSchedule(customSchedule)).toContain('Wed');
    expect(formatSchedule(customSchedule)).toContain('Fri');

    const descriptor = Object.getOwnPropertyDescriptor(Intl, 'ListFormat');
    Object.defineProperty(Intl, 'ListFormat', { value: undefined, writable: true, configurable: true });
    try {
      useI18nStore.getState().setLanguage('en-US');
      expect(formatSchedule(customSchedule)).toContain('Mon, Wed, Fri');

      useI18nStore.getState().setLanguage('zh-CN');
      expect(formatSchedule(customSchedule)).toContain('周一、周三、周五');
    } finally {
      if (descriptor) Object.defineProperty(Intl, 'ListFormat', descriptor);
    }
  });
});
