import { Component, Suspense, lazy, type ComponentProps, type ComponentType, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { t } from '../i18n';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface RetryableLazyComponent<T extends ComponentType<any>> {
  (props: ComponentProps<T>): ReactNode;
  reset: () => void;
}

const CHUNK_LOAD_ERROR = Symbol('LazyChunkLoadError');

type TaggedChunkLoadError = Error & { [CHUNK_LOAD_ERROR]?: boolean };

function markChunkLoadError(error: unknown): Error {
  const wrapped: TaggedChunkLoadError = error instanceof Error ? error : new Error(String(error));
  wrapped[CHUNK_LOAD_ERROR] = true;
  return wrapped;
}

function isLazyChunkLoadError(error: Error): boolean {
  return Boolean((error as TaggedChunkLoadError)[CHUNK_LOAD_ERROR]);
}

/**
 * Wraps React.lazy so a failed dynamic import (for example when offline or after a deployment)
 * can be retried cleanly instead of re-throwing React's cached rejected promise.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function createLazyView<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
): RetryableLazyComponent<T> {
  const load = () => loader().catch((error: unknown) => {
    throw markChunkLoadError(error);
  });
  let LazyComponent = lazy(load);
  const View: RetryableLazyComponent<T> = (props: ComponentProps<T>) => <LazyComponent {...props} />;
  View.reset = () => {
    LazyComponent = lazy(load);
  };
  return View;
}

interface LazyViewBoundaryProps {
  children: ReactNode;
  resetKey?: string | number | null;
  onRetry?: () => void;
  onDismiss?: () => void;
  onLoadError?: () => void;
  overlay?: boolean;
  silent?: boolean;
}

interface LazyViewBoundaryState {
  error: Error | null;
  attempt: number;
}

function LazyViewFallback({ overlay }: { overlay?: boolean }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className={overlay
        ? 'fixed inset-0 z-[80] flex items-center justify-center bg-[color:var(--canvas)]/90 backdrop-blur-xs p-6'
        : 'flex flex-1 h-full min-h-0 min-w-0 items-center justify-center p-6'}
    >
      <div className="flex items-center gap-2.5 text-sm text-[color:var(--text-secondary)]">
        <span className="h-4 w-4 rounded-full border-2 border-[color:var(--border-hairline)] border-t-[color:var(--accent)] animate-spin" aria-hidden="true" />
        <span>{t('app.lazy.loading')}</span>
      </div>
    </div>
  );
}

export class LazyViewBoundary extends Component<LazyViewBoundaryProps, LazyViewBoundaryState> {
  state: LazyViewBoundaryState = { error: null, attempt: 0 };

  static getDerivedStateFromError(error: Error): Partial<LazyViewBoundaryState> {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    if (isLazyChunkLoadError(error)) {
      console.error('Failed to load lazy view:', error, info.componentStack);
      this.props.onLoadError?.();
    }
  }

  componentDidUpdate(prevProps: LazyViewBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  private handleRetry = () => {
    this.props.onRetry?.();
    this.setState((prev) => ({ error: null, attempt: prev.attempt + 1 }));
  };

  render(): ReactNode {
    if (this.state.error) {
      if (!isLazyChunkLoadError(this.state.error)) {
        throw this.state.error;
      }
      if (this.props.silent) {
        return null;
      }
      const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
      const containerClass = this.props.overlay
        ? 'fixed inset-0 z-[80] flex items-center justify-center bg-[color:var(--canvas)]/95 backdrop-blur-xs p-6'
        : 'flex flex-1 h-full min-h-0 min-w-0 items-center justify-center p-6';

      return (
        <div role="alert" className={containerClass}>
          <div className="w-full max-w-sm rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-6 text-center shadow-[var(--card-shadow)] space-y-3">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)]">
              <WifiOff className="h-5 w-5" aria-hidden="true" />
            </div>
            <h2 className="text-sm font-semibold text-[color:var(--text-primary)]">
              {t('app.lazy.loadFailed')}
            </h2>
            <p className="text-xs leading-relaxed text-[color:var(--text-secondary)]">
              {offline ? t('app.lazy.offlineHint') : t('app.lazy.networkHint')}
            </p>
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRetry}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[color:var(--accent)] px-4 py-2 text-xs font-medium text-[color:var(--on-accent)] hover:opacity-90 active:scale-[0.97] transition-all"
              >
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                {t('app.lazy.retry')}
              </button>
              {this.props.onDismiss && (
                <button
                  type="button"
                  onClick={this.props.onDismiss}
                  className="rounded-xl border border-[color:var(--border-hairline)] px-4 py-2 text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] transition-colors"
                >
                  {t('app.close')}
                </button>
              )}
            </div>
          </div>
        </div>
      );
    }

    return (
      <Suspense fallback={this.props.silent ? null : <LazyViewFallback overlay={this.props.overlay} />}>
        <div key={this.state.attempt} className="contents">
          {this.props.children}
        </div>
      </Suspense>
    );
  }
}
