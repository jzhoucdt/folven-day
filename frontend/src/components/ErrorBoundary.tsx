import { Component, type CSSProperties, type ErrorInfo, type ReactNode } from 'react';

export interface ErrorBoundaryProps {
  children: ReactNode;
  onReload?: () => void;
  onError?: (error: Error, info: ErrorInfo) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  componentStack: string;
  copyStatus: 'idle' | 'copied' | 'failed';
}

function isDarkEnvironment(): boolean {
  try {
    if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
      return true;
    }
    if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
      return window.matchMedia('(prefers-color-scheme: dark)').matches;
    }
  } catch {
    // Default to light palette if environment queries fail.
  }
  return false;
}

function formatErrorMessage(error: Error | null): string {
  if (!error) return 'Unknown error';
  const name = error.name || 'Error';
  const message = error.message || String(error);
  return message.startsWith(name) ? message : `${name}: ${message}`;
}

function buildDiagnostics(error: Error | null, componentStack: string): string {
  const lines = [
    'Folven Day · Runtime Error Diagnostics',
    `Time: ${new Date().toISOString()}`,
    `Error: ${formatErrorMessage(error)}`,
  ];
  try {
    if (typeof window !== 'undefined' && window.location?.href) {
      lines.push(`URL: ${window.location.href}`);
    }
    if (typeof navigator !== 'undefined' && navigator.userAgent) {
      lines.push(`User-Agent: ${navigator.userAgent}`);
    }
  } catch {
    // Ignore restricted environment getters.
  }
  if (error?.stack) {
    lines.push('', 'Stack:', error.stack);
  }
  if (componentStack.trim()) {
    lines.push('', 'Component Stack:', componentStack.trim());
  }
  return lines.join('\n');
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy execCommand copy.
  }
  try {
    if (typeof document !== 'undefined' && document.body) {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      const copied = typeof document.execCommand === 'function' ? document.execCommand('copy') : false;
      document.body.removeChild(textarea);
      return copied;
    }
  } catch {
    // Clipboard unavailable.
  }
  return false;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = {
    hasError: false,
    error: null,
    componentStack: '',
    copyStatus: 'idle',
  };

  static getDerivedStateFromError(error: Error): Partial<ErrorBoundaryState> {
    return { hasError: true, error, copyStatus: 'idle' };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    const componentStack = info.componentStack ?? '';
    this.setState({ componentStack });
    console.error('DailyOS uncaught render error:', error, info);
    this.props.onError?.(error, info);
  }

  private handleReload = (): void => {
    if (this.props.onReload) {
      this.props.onReload();
      return;
    }
    try {
      window.location.reload();
    } catch {
      // Ignore if reload is blocked.
    }
  };

  private handleCopyDiagnostics = (): void => {
    const diagnostics = buildDiagnostics(this.state.error, this.state.componentStack);
    void copyText(diagnostics).then((ok) => {
      this.setState({ copyStatus: ok ? 'copied' : 'failed' });
    });
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const dark = isDarkEnvironment();
    const diagnostics = buildDiagnostics(this.state.error, this.state.componentStack);

    const pageStyle: CSSProperties = {
      boxSizing: 'border-box',
      minHeight: '100vh',
      width: '100%',
      padding: '32px 16px',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: dark ? '#0F1012' : '#F6F6F8',
      color: dark ? '#ECEDF0' : '#16171A',
      fontFamily: 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      lineHeight: 1.55,
    };

    const cardStyle: CSSProperties = {
      boxSizing: 'border-box',
      width: '100%',
      maxWidth: '500px',
      padding: '24px',
      borderRadius: '16px',
      backgroundColor: dark ? '#181A1F' : '#FFFFFF',
      border: `1px solid ${dark ? '#2B2E36' : '#D9DADF'}`,
      boxShadow: dark ? '0 12px 32px rgba(0, 0, 0, 0.45)' : '0 8px 24px rgba(0, 0, 0, 0.10)',
    };

    const headingStyle: CSSProperties = {
      margin: '0 0 4px',
      fontSize: '18px',
      fontWeight: 600,
    };

    const subheadingStyle: CSSProperties = {
      margin: '0 0 12px',
      fontSize: '14px',
      color: dark ? '#A9AEBA' : '#525660',
    };

    const preStyle: CSSProperties = {
      margin: '14px 0 18px',
      padding: '10px 12px',
      borderRadius: '8px',
      backgroundColor: dark ? '#111216' : '#F1F1F4',
      color: dark ? '#D4D7E0' : '#2A2C33',
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      fontSize: '12px',
      lineHeight: 1.5,
      maxHeight: '180px',
      overflow: 'auto',
      whiteSpace: 'pre-wrap',
      wordBreak: 'break-word',
    };

    const actionsStyle: CSSProperties = {
      display: 'flex',
      flexWrap: 'wrap',
      gap: '10px',
    };

    const primaryButtonStyle: CSSProperties = {
      padding: '9px 16px',
      borderRadius: '10px',
      border: 'none',
      backgroundColor: dark ? '#E8E9ED' : '#16171A',
      color: dark ? '#16171A' : '#FFFFFF',
      fontSize: '14px',
      fontWeight: 600,
      cursor: 'pointer',
    };

    const secondaryButtonStyle: CSSProperties = {
      padding: '9px 16px',
      borderRadius: '10px',
      border: `1px solid ${dark ? '#343842' : '#CDD0D8'}`,
      backgroundColor: 'transparent',
      color: dark ? '#ECEDF0' : '#16171A',
      fontSize: '14px',
      fontWeight: 500,
      cursor: 'pointer',
    };

    const copyLabel = this.state.copyStatus === 'copied'
      ? '已复制诊断信息 / Diagnostics copied'
      : this.state.copyStatus === 'failed'
        ? '复制失败 / Copy failed'
        : '复制诊断信息 / Copy diagnostics';

    return (
      <div style={pageStyle} role="alert" aria-live="assertive" data-testid="dailyos-error-boundary">
        <div style={cardStyle}>
          <h1 style={headingStyle}>行板遇到了意外错误</h1>
          <p style={subheadingStyle}>界面渲染中断，本地数据不会被自动清除。你可以重新加载页面，或复制诊断信息以便排查。</p>
          <h2 style={{ ...headingStyle, fontSize: '16px', marginTop: '8px' }}>Folven Day ran into an unexpected error</h2>
          <p style={subheadingStyle}>The interface could not render. Your local data has not been deleted. Reload the page or copy the diagnostic details below.</p>
          <pre style={preStyle}>{diagnostics}</pre>
          <div style={actionsStyle}>
            <button type="button" style={primaryButtonStyle} onClick={this.handleReload}>
              重新加载 / Reload
            </button>
            <button type="button" style={secondaryButtonStyle} onClick={this.handleCopyDiagnostics}>
              {copyLabel}
            </button>
          </div>
        </div>
      </div>
    );
  }
}
