// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ensureLocaleLoaded,
  isLocaleLoaded,
  loadLocaleMessages,
  resetLoadedLocalesForTest,
  t,
  useI18n,
  useI18nStore,
} from './index';

describe('on-demand locale dictionary loading', () => {
  beforeEach(() => {
    localStorage.clear();
    resetLoadedLocalesForTest();
    useI18nStore.setState({ preference: 'en-US', locale: 'en-US', updatedAt: null, scope: null, editCount: 0 });
  });

  afterEach(async () => {
    cleanup();
    localStorage.clear();
    // Restore both dictionaries for subsequent tests in the same worker.
    await Promise.all([loadLocaleMessages('en-US'), loadLocaleMessages('zh-CN')]);
  });

  it('loads only the active locale on boot and keeps t() synchronous afterward', async () => {
    expect(isLocaleLoaded('en-US')).toBe(false);
    expect(isLocaleLoaded('zh-CN')).toBe(false);

    await ensureLocaleLoaded('en-US');

    expect(isLocaleLoaded('en-US')).toBe(true);
    expect(isLocaleLoaded('zh-CN')).toBe(false);
    expect(t('app.title')).toBe('Folven Day');
    expect(t('app.greeting.early', { name: 'Avery' })).toBe('Good morning, Avery');
  });

  it('loads the alternate locale on demand when switching languages', async () => {
    await ensureLocaleLoaded('en-US');
    const { result } = renderHook(useI18n);
    expect(result.current.t('app.title')).toBe('Folven Day');
    expect(isLocaleLoaded('zh-CN')).toBe(false);

    act(() => {
      result.current.setLanguage('zh-CN');
    });

    await waitFor(() => {
      expect(isLocaleLoaded('zh-CN')).toBe(true);
      expect(result.current.t('app.title')).toBe('行板 · Folven Day');
    });
    expect(t('app.greeting.early', { name: '小安' })).toBe('早安，小安');
  });
});
