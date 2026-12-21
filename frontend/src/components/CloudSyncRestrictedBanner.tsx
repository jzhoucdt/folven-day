import { ExternalLink, RotateCcw, WifiOff, X } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { openExternalActionUrl } from '../lib/safeExternalActionUrl';
import type { CloudSyncRestriction } from '../lib/serverActionError';

interface CloudSyncRestrictedBannerProps {
  restriction: CloudSyncRestriction;
  serverBaseUrl?: string | null;
  onRetry: () => void;
  onUseOffline: () => Promise<void> | void;
  onDismiss: () => void;
}

export function CloudSyncRestrictedBanner({ restriction, serverBaseUrl, onRetry, onUseOffline, onDismiss }: CloudSyncRestrictedBannerProps) {
  const { t } = useI18n();
  const [switchingOffline, setSwitchingOffline] = useState(false);
  const [actionError, setActionError] = useState('');
  const fallbackKey = [402, 4402].includes(restriction.status) ? 'sync.restricted.fallback402'
    : [426, 4426].includes(restriction.status) ? 'sync.restricted.fallback426'
    : 'sync.restricted.fallback403';

  const useOffline = async () => {
    setSwitchingOffline(true);
    setActionError('');
    try {
      await onUseOffline();
    } catch {
      setActionError(t('sync.restricted.offlineFailed'));
    } finally {
      setSwitchingOffline(false);
    }
  };

  const openAction = async () => {
    setActionError('');
    const opened = await openExternalActionUrl(restriction.actionUrl, serverBaseUrl);
    if (!opened) setActionError(t('settings.updater.linkFailed'));
  };

  return (
    <div role="status" data-testid="cloud-sync-restricted-banner"
      className="flex items-start gap-2.5 rounded-xl border border-[#C5A66A]/45 bg-[#C5A66A]/10 px-3 py-2.5 text-xs">
      <WifiOff className="mt-0.5 size-4 shrink-0 text-[color:var(--text-secondary)]" aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="font-semibold text-[color:var(--text-primary)]">{t('sync.restricted.title')}</p>
        <p className="mt-0.5 leading-relaxed text-[color:var(--text-secondary)]">
          {restriction.detail || t(fallbackKey)}
        </p>
        <p className="mt-1 leading-relaxed text-[color:var(--text-secondary)]">{t('sync.restricted.localSafe')}</p>
        {actionError && <p role="alert" className="mt-1 text-[color:var(--priority-high)]">{actionError}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {restriction.actionUrl && <button type="button" onClick={() => void openAction()}
            className="inline-flex items-center gap-1 rounded-lg bg-[color:var(--accent)] px-2.5 py-1.5 font-medium text-[color:var(--on-accent)] hover:opacity-90">
            {restriction.actionLabel || t('sync.restricted.learnMore')}<ExternalLink className="size-3.5" aria-hidden />
          </button>}
          <button type="button" onClick={onRetry}
            className="inline-flex items-center gap-1 rounded-lg border border-[color:var(--border-hairline)] px-2.5 py-1.5 font-medium text-[color:var(--text-primary)] hover:bg-[color:var(--surface)]">
            <RotateCcw className="size-3.5" aria-hidden />{t('sync.restricted.retry')}
          </button>
          <button type="button" disabled={switchingOffline} onClick={() => void useOffline()}
            className="rounded-lg border border-[color:var(--border-hairline)] px-2.5 py-1.5 font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] disabled:opacity-50">
            {switchingOffline ? t('sync.restricted.switchingOffline') : t('sync.restricted.useOffline')}
          </button>
        </div>
      </div>
      <button type="button" aria-label={t('views.common.close')} title={t('views.common.close')}
        className="shrink-0 rounded-md p-0.5 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]" onClick={onDismiss}>
        <X className="size-4" aria-hidden />
      </button>
    </div>
  );
}
