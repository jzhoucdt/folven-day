// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { ErrorBoundary } from './ErrorBoundary';

function ThrowingChild({ shouldThrow, message = 'Boom render failure' }: { shouldThrow: boolean; message?: string }) {
  if (shouldThrow) throw new Error(message);
  return <div>Healthy child content</div>;
}

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('renders bilingual root recovery card with reload, copy details, and collapsed details toggle', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onReload = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    useI18nStore.getState().setLanguage('en-US');
    render(
      <ErrorBoundary scope="root" onReload={onReload}>
        <ThrowingChild shouldThrow message="Root crash detail" />
      </ErrorBoundary>,
    );

    expect(screen.getByRole('alert')).toBeTruthy();
    expect(screen.getByText('Folven Day ran into an unexpected error')).toBeTruthy();
    expect(screen.getByText(/Your local data remains safely stored on this device/i)).toBeTruthy();

    // Details are collapsed by default.
    const toggle = screen.getByRole('button', { name: 'View error details' });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(/Root crash detail/)).toBeNull();

    // Expanding reveals raw error details.
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByText(/Root crash detail/)).toBeTruthy();

    // Copy error details writes diagnostic text to clipboard.
    fireEvent.click(screen.getByRole('button', { name: 'Copy error details' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain('Root crash detail');
    expect(screen.getByRole('button', { name: 'Error details copied' })).toBeTruthy();

    // Reload app triggers reload callback.
    fireEvent.click(screen.getByRole('button', { name: 'Reload app' }));
    expect(onReload).toHaveBeenCalledTimes(1);

    // Switching language updates recovery card to zh-CN.
    useI18nStore.getState().setLanguage('zh-CN');
    await waitFor(() => expect(screen.getByText('行板遇到意外错误')).toBeTruthy());
    expect(screen.getByRole('button', { name: '重新加载应用' })).toBeTruthy();
  });

  it('recovers a tab boundary on Retry click and automatically resets when key changes', () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useI18nStore.getState().setLanguage('en-US');

    const view = render(
      <ErrorBoundary key="habits" scope="tab" tabLabel="Habits">
        <ThrowingChild shouldThrow message="Habits render error" />
      </ErrorBoundary>,
    );

    expect(screen.getByText('Habits ran into a problem')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();

    // Switching key (tab switch) resets the boundary automatically.
    view.rerender(
      <ErrorBoundary key="settings" scope="tab" tabLabel="Settings">
        <ThrowingChild shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Healthy child content')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();

    // Crash again on a tab, fix underlying condition, and click Try again.
    let fail = true;
    function FlakyTab() {
      if (fail) throw new Error('Transient tab error');
      return <div>Recovered tab content</div>;
    }

    view.rerender(
      <ErrorBoundary key="calendar" scope="tab" tabLabel="Calendar">
        <FlakyTab />
      </ErrorBoundary>,
    );
    expect(screen.getByText('Calendar ran into a problem')).toBeTruthy();

    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('Recovered tab content')).toBeTruthy();
  });
});
