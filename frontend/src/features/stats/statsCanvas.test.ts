// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { useI18nStore } from '../../i18n';
import { zhCN } from '../../i18n/zh-CN';
import {
  LEGACY_ZH_TITLES,
  automaticWidgetTitle,
  defaultCanvas,
  hasAutomaticWidgetTitle,
  widgetTitle,
} from './statsCanvas';

describe('statsCanvas titles without static locale imports', () => {
  it('keeps LEGACY_ZH_TITLES in exact sync with zhCN dictionary values', () => {
    for (const [key, value] of Object.entries(LEGACY_ZH_TITLES)) {
      expect(value, key).toBe(zhCN[key as keyof typeof zhCN]);
    }
  });

  it('matches legacy zh-CN default widget titles and localizes display titles for en-US', () => {
    useI18nStore.getState().setLanguage('en-US');
    const canvas = defaultCanvas();
    expect(canvas[0]?.title).toBe('本周专注总时长');
    expect(hasAutomaticWidgetTitle(canvas[0]!)).toBe(true);
    expect(widgetTitle(canvas[0]!)).toBe('Total focus time this week');

    const custom = { ...canvas[0]!, title: 'My custom focus KPI' };
    expect(hasAutomaticWidgetTitle(custom)).toBe(false);
    expect(widgetTitle(custom)).toBe('My custom focus KPI');

    const dynamicWidget = { id: 'w-custom-1', type: 'bar' as const, metric: 'focus_minutes', title: automaticWidgetTitle({ id: 'w-custom-1', type: 'bar', metric: 'focus_minutes' }), color: '#5A4FD8', span: 2 as const };
    expect(dynamicWidget.title).toBe('趋势柱状图 · 专注时长');
    expect(hasAutomaticWidgetTitle(dynamicWidget)).toBe(true);
    expect(widgetTitle(dynamicWidget)).toBe('Bar chart · Focus time');
    useI18nStore.getState().setLanguage('zh-CN');
    expect(automaticWidgetTitle(dynamicWidget, 'en-US')).toBe('Bar chart · Focus time');
  });
});
