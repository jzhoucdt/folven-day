import { useState, type CSSProperties } from 'react';
import type { IndexedDbErrorInfo, IndexedDbErrorKind } from '../storage/idbResilience';

export interface StorageRecoveryScreenProps {
  error: IndexedDbErrorInfo;
  onRetry: () => Promise<boolean> | boolean;
  onContinueEphemeral: () => void;
  onResetConfirmed: () => Promise<boolean> | boolean;
}

interface RecoveryCopy {
  zhTitle: string;
  zhDetail: string;
  enTitle: string;
  enDetail: string;
}

function getRecoveryCopy(kind: IndexedDbErrorKind): RecoveryCopy {
  switch (kind) {
    case 'version':
      return {
        zhTitle: '本地数据库版本不兼容',
        zhDetail: '当前设备上的本地数据由更新版本的行板创建，为避免丢失尚未同步的任务，系统未自动清空数据。你可以尝试刷新、以临时模式继续，或在确认后重置本地缓存。',
        enTitle: 'Local database version mismatch',
        enDetail: 'Local data on this device was created by a newer version of Folven Day. Nothing has been deleted automatically. You can retry, continue in temporary mode, or reset local cache after confirmation.',
      };
    case 'quota':
      return {
        zhTitle: '本地存储空间不足',
        zhDetail: '浏览器或设备的可用存储空间已满，无法写入本地数据库。请释放部分磁盘空间后重试，或先以临时模式继续使用。',
        enTitle: 'Local storage quota exceeded',
        enDetail: 'Available browser or device storage is full. Free up space and retry, or continue in temporary mode for this session.',
      };
    case 'blocked':
      return {
        zhTitle: '本地数据库被其他标签页占用',
        zhDetail: '另一个行板窗口或标签页正在阻止数据库打开或升级。请关闭其他行板标签页后重试，或以临时模式继续。',
        enTitle: 'Local database is blocked by another tab',
        enDetail: 'Another Folven Day tab or window is blocking database access. Close other tabs and retry, or continue in temporary mode.',
      };
    case 'security':
      return {
        zhTitle: '当前环境限制了本地数据库访问',
        zhDetail: '隐私浏览模式或受限 WebView 禁止访问 IndexedDB。你可以以临时模式继续使用，或在系统设置中允许站点存储后重试。',
        enTitle: 'Local database access is blocked',
        enDetail: 'Private browsing mode or a restricted WebView is blocking IndexedDB access. You can continue in temporary mode or allow site storage and retry.',
      };
    case 'invalid-state':
      return {
        zhTitle: '本地数据库当前不可用',
        zhDetail: '浏览器存储引擎处于无效或已关闭状态，无法打开本地数据库。你可以重试打开、以临时模式继续，或在确认后重置本地缓存。',
        enTitle: 'Local database is currently unavailable',
        enDetail: 'The browser storage engine is closed or in an invalid state. You can retry, continue in temporary mode, or reset local cache after confirmation.',
      };
    default:
      return {
        zhTitle: '无法打开本地存储',
        zhDetail: '行板在初始化本地数据库时遇到错误，本地数据未被自动删除。你可以重试、以临时模式继续，或在确认后重置本地缓存。',
        enTitle: 'Could not open local storage',
        enDetail: 'Folven Day encountered an error while opening local storage. Your local data has not been deleted automatically. You can retry, continue in temporary mode, or reset local cache after confirmation.',
      };
  }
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
    // Default to light theme.
  }
  return false;
}

export function StorageRecoveryScreen({
  error,
  onRetry,
  onContinueEphemeral,
  onResetConfirmed,
}: StorageRecoveryScreenProps) {
  const [busy, setBusy] = useState<'retry' | 'reset' | null>(null);
  const [confirmingReset, setConfirmingReset] = useState(false);
  const dark = isDarkEnvironment();
  const copy = getRecoveryCopy(error.kind);

  const handleRetry = () => {
    if (busy) return;
    setBusy('retry');
    void Promise.resolve(onRetry()).finally(() => setBusy(null));
  };

  const handleConfirmReset = () => {
    if (busy) return;
    setBusy('reset');
    void Promise.resolve(onResetConfirmed()).finally(() => {
      setBusy(null);
      setConfirmingReset(false);
    });
  };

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
    maxWidth: '520px',
    padding: '24px',
    borderRadius: '16px',
    backgroundColor: dark ? '#181A1F' : '#FFFFFF',
    border: `1px solid ${dark ? '#2B2E36' : '#D9DADF'}`,
    boxShadow: dark ? '0 12px 32px rgba(0, 0, 0, 0.45)' : '0 8px 24px rgba(0, 0, 0, 0.10)',
  };

  const headingStyle: CSSProperties = {
    margin: '0 0 6px',
    fontSize: '18px',
    fontWeight: 600,
  };

  const detailStyle: CSSProperties = {
    margin: '0 0 12px',
    fontSize: '14px',
    color: dark ? '#A9AEBA' : '#525660',
  };

  const codeStyle: CSSProperties = {
    margin: '12px 0 18px',
    padding: '10px 12px',
    borderRadius: '8px',
    backgroundColor: dark ? '#111216' : '#F1F1F4',
    color: dark ? '#D4D7E0' : '#2A2C33',
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
    fontSize: '12px',
    lineHeight: 1.5,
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
    cursor: busy ? 'not-allowed' : 'pointer',
    opacity: busy ? 0.65 : 1,
  };

  const secondaryButtonStyle: CSSProperties = {
    padding: '9px 16px',
    borderRadius: '10px',
    border: `1px solid ${dark ? '#343842' : '#CDD0D8'}`,
    backgroundColor: 'transparent',
    color: dark ? '#ECEDF0' : '#16171A',
    fontSize: '14px',
    fontWeight: 500,
    cursor: busy ? 'not-allowed' : 'pointer',
    opacity: busy ? 0.65 : 1,
  };

  const dangerButtonStyle: CSSProperties = {
    padding: '9px 16px',
    borderRadius: '10px',
    border: `1px solid ${dark ? '#7F2B2B' : '#E2A6A6'}`,
    backgroundColor: dark ? '#341717' : '#FFF5F5',
    color: dark ? '#FF9A9A' : '#B42318',
    fontSize: '14px',
    fontWeight: 600,
    cursor: busy ? 'not-allowed' : 'pointer',
    opacity: busy ? 0.65 : 1,
  };

  const confirmBoxStyle: CSSProperties = {
    marginTop: '16px',
    padding: '14px',
    borderRadius: '12px',
    border: `1px solid ${dark ? '#7F2B2B' : '#E2A6A6'}`,
    backgroundColor: dark ? '#241416' : '#FFF7F7',
  };

  return (
    <div style={pageStyle} role="alert" aria-live="assertive" data-testid="dailyos-storage-recovery">
      <div style={cardStyle}>
        <h1 style={headingStyle}>{copy.zhTitle}</h1>
        <p style={detailStyle}>{copy.zhDetail}</p>
        <h2 style={{ ...headingStyle, fontSize: '16px', marginTop: '8px' }}>{copy.enTitle}</h2>
        <p style={detailStyle}>{copy.enDetail}</p>

        <div style={codeStyle}>
          {error.name}: {error.message}
          {error.databaseName ? ` (${error.databaseName})` : ''}
        </div>

        <div style={actionsStyle}>
          <button type="button" style={primaryButtonStyle} disabled={busy !== null} onClick={handleRetry}>
            {busy === 'retry' ? '正在重试… / Retrying…' : '重试 / Retry'}
          </button>
          <button type="button" style={secondaryButtonStyle} disabled={busy !== null} onClick={onContinueEphemeral}>
            临时模式继续 / Continue in temporary mode
          </button>
          {!confirmingReset && (
            <button type="button" style={dangerButtonStyle} disabled={busy !== null} onClick={() => setConfirmingReset(true)}>
              重置本地缓存 / Reset local cache
            </button>
          )}
        </div>

        {confirmingReset && (
          <div style={confirmBoxStyle} data-testid="dailyos-storage-reset-confirm">
            <p style={{ margin: '0 0 6px', fontSize: '13px', fontWeight: 600 }}>
              确认重置本地缓存？ / Confirm local cache reset?
            </p>
            <p style={{ margin: '0 0 12px', fontSize: '13px', color: dark ? '#D4A5A5' : '#7A271A' }}>
              此操作将永久删除本设备上尚未同步的本地任务与缓存数据。已同步到云端或自托管服务器的数据不受影响。
              {' '}This will permanently delete unsynced local tasks and cached data on this device. Cloud or self-hosted synced data is not affected.
            </p>
            <div style={actionsStyle}>
              <button type="button" style={dangerButtonStyle} disabled={busy !== null} onClick={handleConfirmReset}>
                {busy === 'reset' ? '正在重置… / Resetting…' : '确认重置 / Confirm reset'}
              </button>
              <button type="button" style={secondaryButtonStyle} disabled={busy !== null} onClick={() => setConfirmingReset(false)}>
                取消 / Cancel
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
