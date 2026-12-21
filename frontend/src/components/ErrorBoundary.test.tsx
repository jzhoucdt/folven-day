import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary';

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) {
    throw new Error('Simulated render crash');
  }
  return <div data-testid="healthy-child">Workspace ready</div>;
}

describe('ErrorBoundary', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('renders children normally when no error is thrown', () => {
    render(
      <ErrorBoundary>
        <ThrowingChild shouldThrow={false} />
      </ErrorBoundary>,
    );
    expect(screen.getByTestId('healthy-child').textContent).toBe('Workspace ready');
  });

  it('catches child render errors and renders bilingual fallback with reload and copy diagnostics actions', async () => {
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const onReload = vi.fn();
    const onError = vi.fn();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText },
    });

    render(
      <ErrorBoundary onReload={onReload} onError={onError}>
        <ThrowingChild shouldThrow />
      </ErrorBoundary>,
    );

    const alert = screen.getByTestId('dailyos-error-boundary');
    expect(alert.getAttribute('role')).toBe('alert');
    expect(alert.textContent).toContain('行板遇到了意外错误');
    expect(alert.textContent).toContain('Folven Day ran into an unexpected error');
    expect(alert.textContent).toContain('Simulated render crash');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(consoleError).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: /Reload/i }));
    expect(onReload).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole('button', { name: /Copy diagnostics/i }));
    await waitFor(() => {
      expect(writeText).toHaveBeenCalledTimes(1);
    });
    expect(writeText.mock.calls[0]?.[0]).toContain('Simulated render crash');
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Diagnostics copied/i })).toBeDefined();
    });
  });
});
