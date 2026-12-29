import { Check, Copy, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useI18n } from '../i18n';
import { apiClient, type SyncMode } from '../lib/apiClient';
import { openDownloadUrl } from '../lib/appUpdater';
import { installPredownloadedUpdate, type SelfHostedGateResult, stageDesktopUpdate } from '../lib/desktopUpdater';
import { useVersionCheck } from '../lib/useVersionCheck';
import { describeVersion } from '../lib/versionMessages';
import { copyText, dismissHint, isHintDismissed, type VersionState } from '../lib/versionStatus';
import * as tauriBridge from '../native/tauriBridge';

const actionClass = 'fv-focus-ring inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[color:var(--border-hairline)] text-xs font-medium text-[color:var(--text-secondary)] hover:text-[color:var(--text-primary)] active:scale-[0.97] disabled:opacity-60 transition-all';

type DesktopUpdateState =
  | { state: 'idle' | 'ready' | 'restarting' | 'failed' }
  | { state: 'downloading'; percent?: number | null }
  | { state: 'blocked'; gate: Extract<SelfHostedGateResult, { allowed: false }> };

function DownloadButton({ url, label }: { url: string; label: string | null }) {
  const { t } = useI18n();
  const [failed, setFailed] = useState(false);
  const openLink = async () => setFailed(!(await openDownloadUrl(url)));

  return <>
    <button type="button" className={actionClass} onClick={() => void openLink()}>{label}</button>
    {failed && <p className="basis-full text-xs text-[color:var(--text-secondary)]">{t('settings.updater.linkFailed')}</p>}
  </>;
}

function DesktopUpdateActions({ syncMode, linkLabel, linkUrl }: {
  syncMode: SyncMode;
  linkLabel: string | null;
  linkUrl: string | null;
}) {
  const { t } = useI18n();
  const [update, setUpdate] = useState<DesktopUpdateState>({ state: 'idle' });

  useEffect(() => {
    let active = true;
    let unlisten: (() => void) | undefined;
    if ('onDesktopUpdateProgress' in tauriBridge) {
      void tauriBridge.onDesktopUpdateProgress?.((progress) => {
        if (active && progress.phase === 'downloading') {
          setUpdate((current) => current.state === 'downloading' ? { ...current, percent: progress.percent } : current);
        }
      }).then((stop) => {
        if (active) unlisten = stop;
        else stop();
      }).catch(() => undefined);
    }
    return () => {
      active = false;
      unlisten?.();
    };
  }, []);

  const download = async () => {
    setUpdate({ state: 'downloading' });
    try {
      const result = await stageDesktopUpdate(syncMode, (path) => apiClient.request(path, { auth: false, cache: 'no-store' }));
      if (result.state === 'blocked' && result.gate && !result.gate.allowed) {
        setUpdate({ state: 'blocked', gate: result.gate });
      } else {
        setUpdate({ state: result.state === 'ready' ? 'ready' : 'failed' });
      }
    } catch {
      setUpdate({ state: 'failed' });
    }
  };

  const install = async () => {
    setUpdate({ state: 'restarting' });
    try {
      await installPredownloadedUpdate();
    } catch {
      setUpdate({ state: 'failed' });
    }
  };

  if (update.state === 'blocked') {
    const { minServerVersion: minVersion, serverVersion } = update.gate;
    return <p className="mt-2 text-xs text-[color:var(--text-primary)]">{serverVersion
      ? t('desktopUpdate.serverTooOld', { minVersion, serverVersion })
      : t('desktopUpdate.serverTooOldLegacy', { minVersion })}</p>;
  }

  let label = t('desktopUpdate.updateNow');
  if (update.state === 'downloading') {
    label = typeof update.percent === 'number'
      ? t('desktopUpdate.downloadingPercent', { percent: update.percent })
      : t('desktopUpdate.downloading');
  } else if (update.state === 'ready') {
    label = t('desktopUpdate.ready');
  } else if (update.state === 'restarting') {
    label = t('desktopUpdate.restarting');
  } else if (update.state === 'failed') {
    label = t('desktopUpdate.retry');
  }

  return <>
    {update.state === 'failed' && <p className="mt-2 text-xs text-[color:var(--text-secondary)]">{t('desktopUpdate.failed')}</p>}
    <div className="mt-2.5 flex flex-wrap items-center gap-2">
      <button type="button" className={actionClass} disabled={update.state === 'downloading' || update.state === 'restarting'} onClick={() => void (update.state === 'ready' ? install() : download())}>{label}</button>
      {update.state === 'failed' && linkUrl && <DownloadButton url={linkUrl} label={linkLabel} />}
    </div>
  </>;
}

/**
 * Non-blocking, per-version dismissible version hint. `only` limits which states may show
 * (the private edition keeps its own auto-updater dialog for the upgrade states).
 */
export function VersionHintBanner({ only, serverOnly = false, bottomClass = 'bottom-5', syncMode = 'cloud', desktopUpdaterHandled = false }: {
  only?: readonly VersionState[];
  serverOnly?: boolean;
  bottomClass?: string;
  syncMode?: SyncMode;
  desktopUpdaterHandled?: boolean;
}) {
  const { t } = useI18n();
  const { result } = useVersionCheck(true, serverOnly);
  const [hidden, setHidden] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [failedCopy, setFailedCopy] = useState<string | null>(null);
  const notice = describeVersion(result);
  if (!notice || (only && !only.includes(notice.state)) || hidden === notice.id || isHintDismissed(notice.id)) return null;
  if (desktopUpdaterHandled && notice.state === 'client-upgrade') return null;
  const nativeUpdate = notice.state === 'client-upgrade' && tauriBridge.isTauri();

  const close = () => { dismissHint(notice.id); setHidden(notice.id); };
  const copy = async () => {
    if (!notice.copyCommand) return;
    if (!(await copyText(notice.copyCommand))) {
      setFailedCopy(notice.id);
      return;
    }
    setFailedCopy(null);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  };
  return (
    <div role="status" aria-label={t('views.version.notice')} className={`fixed z-[60] left-4 w-[min(26rem,calc(100%-2rem))] rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] p-3.5 shadow-[var(--card-shadow)] animate-fade-in ${bottomClass}`}>
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-xs leading-relaxed text-[color:var(--text-primary)]">{notice.message}</p>
        <button type="button" aria-label={t('views.common.close')} className="fv-focus-ring shrink-0 p-0.5 rounded-md text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)] transition-colors" onClick={close}><X className="w-4 h-4" /></button>
      </div>
      {nativeUpdate ? <DesktopUpdateActions key={`${notice.id}:${syncMode}`} syncMode={syncMode} linkLabel={notice.linkLabel} linkUrl={notice.linkUrl} />
        : (notice.copyCommand || notice.linkUrl) && <div className="mt-2.5 flex flex-wrap items-center gap-2">
          {notice.copyCommand && <button type="button" className={actionClass} onClick={() => void copy()}>{copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}{copied ? t('views.version.copied') : t('views.version.copyUpgrade')}</button>}
          {notice.linkUrl && <DownloadButton key={notice.id} url={notice.linkUrl} label={notice.linkLabel} />}
        </div>}
      {!nativeUpdate && failedCopy === notice.id && (
        <div className="mt-2 grid gap-1" role="alert">
          <p className="text-xs text-[color:var(--priority-high)]">{t('views.version.copyFailed')}</p>
          {notice.copyCommand && (
            <code className="select-all rounded-md bg-[color:var(--surface-inset)] px-2 py-1 font-mono text-xs text-[color:var(--text-primary)]">{notice.copyCommand}</code>
          )}
        </div>
      )}
    </div>
  );
}
