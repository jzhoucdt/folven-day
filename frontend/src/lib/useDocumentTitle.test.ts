// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { initializeI18n, useI18nStore } from '../i18n';
import { useDocumentTitle } from './useDocumentTitle';

beforeEach(() => {
  useI18nStore.getState().setLanguage('en-US');
  document.title = '';
});

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
});

describe('useDocumentTitle', () => {
  it('updates document.title when the section title or locale changes', () => {
    const stopI18n = initializeI18n(null);
    try {
      expect(document.title).toBe('Folven Day');
      const { rerender } = renderHook(({ title }: { title: string }) => useDocumentTitle(title), {
        initialProps: { title: 'Today' },
      });
      expect(document.title).toBe('Today — Folven Day');

      rerender({ title: 'My project' });
      expect(document.title).toBe('My project — Folven Day');

      act(() => useI18nStore.getState().setLanguage('zh-CN'));
      expect(document.title).toBe('My project — 行板 · Folven Day');
      expect(document.documentElement.lang).toBe('zh-CN');

      act(() => useI18nStore.setState(({ loadedVersion }) => ({ loadedVersion: loadedVersion + 1 })));
      expect(document.title).toBe('My project — 行板 · Folven Day');

      rerender({ title: '' });
      expect(document.title).toBe('行板 · Folven Day');
    } finally {
      stopI18n();
    }
  });
});
