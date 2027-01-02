// @vitest-environment jsdom
import type { ReactElement } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { createLazyView, LazyViewBoundary } from './LazyViewBoundary';

describe('LazyViewBoundary', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('shows the loading fallback while the lazy chunk is pending and renders once resolved', async () => {
    let resolveView!: (mod: { default: () => ReactElement }) => void;
    const LazyStub = createLazyView(
      () => new Promise<{ default: () => ReactElement }>((resolve) => {
        resolveView = resolve;
      }),
    );

    render(
      <LazyViewBoundary resetKey="calendar" onRetry={LazyStub.reset}>
        <LazyStub />
      </LazyViewBoundary>,
    );

    expect(screen.getByRole('status').textContent).toContain('Loading view');

    await act(async () => {
      resolveView({ default: () => <div>Calendar loaded</div> });
    });

    expect(screen.getByText('Calendar loaded')).toBeTruthy();
  });

  it('renders an offline recovery UI when an uncached chunk fails offline and recovers on retry', async () => {
    const onLineSpy = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    let attempts = 0;
    const LazyStub = createLazyView(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new TypeError('Failed to fetch dynamically imported module');
      }
      return { default: () => <div>Recovered view</div> };
    });

    render(
      <LazyViewBoundary resetKey="stats" onRetry={LazyStub.reset}>
        <LazyStub />
      </LazyViewBoundary>,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('Could not load this view');
    expect(alert.textContent).toContain('offline');

    onLineSpy.mockReturnValue(true);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });

    expect(await screen.findByText('Recovered view')).toBeTruthy();
    expect(attempts).toBe(2);
  });

  it('resets error state when resetKey changes and supports dismiss for overlays', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true);
    const onDismiss = vi.fn();
    const BrokenView = createLazyView(async () => {
      throw new Error('ChunkLoadError');
    });

    const { rerender } = render(
      <LazyViewBoundary resetKey="auth-a" onRetry={BrokenView.reset} onDismiss={onDismiss} overlay>
        <BrokenView />
      </LazyViewBoundary>,
    );

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('network error');

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    rerender(
      <LazyViewBoundary resetKey="tasks" onRetry={BrokenView.reset}>
        <div>Tasks workspace</div>
      </LazyViewBoundary>,
    );

    expect(screen.getByText('Tasks workspace')).toBeTruthy();
  });

  it('omits loading status and suppresses chunk error UI when silent is true', async () => {
    let resolveOverlay!: (mod: { default: () => ReactElement }) => void;
    const LazyOverlay = createLazyView(
      () => new Promise<{ default: () => ReactElement }>((resolve) => {
        resolveOverlay = resolve;
      }),
    );

    const { rerender } = render(
      <LazyViewBoundary resetKey="pill" onRetry={LazyOverlay.reset} silent>
        <LazyOverlay />
      </LazyViewBoundary>,
    );

    expect(screen.queryByRole('status')).toBeNull();

    await act(async () => {
      resolveOverlay({ default: () => <div>Update ready</div> });
    });
    expect(screen.getByText('Update ready')).toBeTruthy();

    const BrokenOverlay = createLazyView(async () => {
      throw new Error('ChunkLoadError');
    });
    const onLoadError = vi.fn();

    rerender(
      <LazyViewBoundary resetKey="pill-broken" onLoadError={onLoadError} silent>
        <BrokenOverlay />
      </LazyViewBoundary>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    expect(onLoadError).toHaveBeenCalledOnce();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
