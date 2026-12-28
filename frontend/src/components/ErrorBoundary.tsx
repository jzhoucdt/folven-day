import { AlertTriangle, Check, ChevronDown, ChevronRight, Copy, RotateCcw } from 'lucide-react';
import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from 'react';
import { useI18n } from '../i18n';

export interface ErrorBoundaryProps {
  scope: 'root' | 'tab';
  tabLabel?: string;
  onReload?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
  componentStack: string | null;
}

function formatErrorDetails(scope: 'root' | 'tab', tabLabel: string | undefined, error: Error, componentStack: string | null): string {
  const lines = [
    `Scope: ${scope}${tabLabel ? ` (${tabLabel})` : ''}`,
    `Time: ${new Date().toISOString()}`,
    `Error: ${error.name || 'Error'}: ${error.message || 'Unknown error'}`,
  ];
  if (error.stack) lines.push('', 'Stack:', error.stack);
  if (componentStack?.trim()) lines.push('', 'Component stack:', componentStack.trim());
  if (typeof navigator !== 'undefined' && navigator.userAgent) lines.push('', `User-Agent: ${navigator.userAgent}`);
  return lines.join('\n');
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand when Clipboard API is unavailable or blocked.
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function ErrorRecoveryCard({
  scope,
  tabLabel,
  error,
  componentStack,
  onReload,
  onRetry,
}: {
  scope: 'root' | 'tab';
  tabLabel?: string;
  error: Error;
  componentStack: string | null;
  onReload?: () => void;
  onRetry: () => void;
}) {
  const { t } = useI18n();
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (copyState === 'idle') return;
    const timer = window.setTimeout(() => setCopyState('idle'), 2400);
    return () => window.clearTimeout(timer);
  }, [copyState]);

  const detailsText = formatErrorDetails(scope, tabLabel, error, componentStack);
  const title = scope === 'root'
    ? t('errorBoundary.rootTitle')
    : t('errorBoundary.tabTitle', { tab: tabLabel || t('app.title') });
  const description = scope === 'root'
    ? t('errorBoundary.rootDescription')
    : t('errorBoundary.tabDescription');

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(detailsText);
    setCopyState(ok ? 'copied' : 'failed');
  };

  const handlePrimaryAction = () => {
    if (scope === 'root') {
      if (onReload) onReload();
      else window.location.reload();
    } else {
      onRetry();
    }
  };

  return (
    <div
      className={scope === 'root'
        ? 'min-h-dvh w-full flex items-center justify-center p-4 bg-[color:var(--canvas)] text-[color:var(--text-primary)]'
        : 'flex-1 min-w-0 min-h-0 h-full w-full flex items-center justify-center p-6 bg-[color:var(--canvas)] text-[color:var(--text-primary)]'}
    >
      <div
        role="alert"
        data-error-boundary={scope}
        className="w-full max-w-md rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-6 sm:p-8 text-center shadow-[var(--card-shadow)]"
      >
        <div className="mx-auto mb-4 w-11 h-11 rounded-full bg-amber-500/10 border border-amber-500/25 flex items-center justify-center">
          <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        </div>

        <h2 className="text-15 font-semibold tracking-tight text-[color:var(--text-primary)]">
          {title}
        </h2>

        <p className="mt-2 text-xs leading-relaxed text-[color:var(--text-secondary)]">
          {description}
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">
          <button
            type="button"
            onClick={handlePrimaryAction}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] text-xs font-medium hover:opacity-90 active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
          >
            <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{scope === 'root' ? t('errorBoundary.reloadApp') : t('errorBoundary.retry')}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopy()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] text-[color:var(--text-primary)] text-xs font-medium hover:bg-[color:var(--surface-hover)] active:scale-[0.98] transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)]"
          >
            {copyState === 'copied'
              ? <Check className="w-3.5 h-3.5 text-[color:var(--sage)]" aria-hidden="true" />
              : <Copy className="w-3.5 h-3.5 text-[color:var(--text-secondary)]" aria-hidden="true" />}
            <span>
              {copyState === 'copied'
                ? t('errorBoundary.copied')
                : copyState === 'failed'
                  ? t('errorBoundary.copyFailed')
                  : t('errorBoundary.copyDetails')}
            </span>
          </button>
        </div>

        <div className="mt-5">
          <button
            type="button"
            aria-expanded={detailsOpen}
            onClick={() => setDetailsOpen((open) => !open)}
            className="inline-flex items-center gap-1 text-11 text-[color:var(--text-muted)] hover:text-[color:var(--text-secondary)] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[color:var(--accent)] rounded-md px-1.5 py-0.5"
          >
            {detailsOpen
              ? <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
              : <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
            <span>{detailsOpen ? t('errorBoundary.hideDetails') : t('errorBoundary.showDetails')}</span>
          </button>

          {detailsOpen && (
            <pre className="mt-3 text-left rounded-xl border border-[color:var(--border-hairline)] bg-[color:var(--surface-inset)] p-3 text-11 leading-relaxed font-mono text-[color:var(--text-secondary)] overflow-auto max-h-48 whitespace-pre-wrap break-words select-text">
              {detailsText}
            </pre>
          )}
        </div>
      </div>
    </div>
  );
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = {
    error: null,
    componentStack: null,
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    this.setState({ componentStack: info.componentStack ?? null });
    this.props.onError?.(error, info);
    console.error(`DailyOS ${this.props.scope} error boundary caught an error:`, error, info.componentStack);
  }

  private readonly handleRetry = () => {
    this.setState({ error: null, componentStack: null });
  };

  override render(): ReactNode {
    if (this.state.error) {
      return (
        <ErrorRecoveryCard
          scope={this.props.scope}
          tabLabel={this.props.tabLabel}
          error={this.state.error}
          componentStack={this.state.componentStack}
          onReload={this.props.onReload}
          onRetry={this.handleRetry}
        />
      );
    }
    return this.props.children;
  }
}
