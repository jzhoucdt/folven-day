import { beforeEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../../i18n';
import { DEFAULT_HABIT_CATEGORY, defaultHabitCategory, habitCategoryLabel } from './habitSchedule';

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
});
