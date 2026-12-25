// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../i18n';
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
    const { rerender } = renderHook(({ title }: { title?: string }) => useDocumentTitle(title), {
      initialProps: { title: 'Today' },
    });
    expect(document.title).toBe('Today — Folven Day');

    rerender({ title: 'Habits' });
    expect(document.title).toBe('Habits — Folven Day');

    act(() => useI18nStore.getState().setLanguage('zh-CN'));
    expect(document.title).toBe('Habits — 行板 · Folven Day');

    rerender({ title: '' });
    expect(document.title).toBe('行板 · Folven Day');
  });
});
