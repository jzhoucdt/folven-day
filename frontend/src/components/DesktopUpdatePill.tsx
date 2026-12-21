import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { SyncMode } from '../lib/apiClient';
import { apiClient } from '../runtime';
import { installPredownloadedUpdate } from '../native/tauriBridge';
import { isTauri } from '../native/tauriBridge';
import { stageDesktopUpdate, type SelfHostedGateResult } from '../lib/desktopUpdater';
import { readStorageItem, storageKeyPair, writeStorageItem } from '../lib/storageKeys';

const desktopUpdateDismissedKey = (version: string) => storageKeyPair(
  `folven-day-desktop-update-dismissed:${version}`,
  `dailyos-desktop-update-dismissed:${version}`,
);

export function DesktopUpdatePill({ syncMode }: { syncMode: SyncMode }) {
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  const [blocked, setBlocked] = useState<SelfHostedGateResult | null>(null);
  const [version, setVersion] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    void stageDesktopUpdate(syncMode, (path) => apiClient.request(path, { auth: false, cache: 'no-store' })).then((result) => {
      if (cancelled) return;
      if (result.state === 'blocked' && result.gate && !result.gate.allowed) setBlocked(result.gate);
      if (result.state === 'ready' && result.update) {
        if (readStorageItem(desktopUpdateDismissedKey(result.update.version)) === '1') return;
        setVersion(result.update.version);
        setReady(true);
      }
    }).catch(() => undefined);
    return () => { cancelled = true; };
  }, [syncMode]);

  if (!isTauri() || dismissed) return null;
  if (blocked && !blocked.allowed) {
    const copy = blocked.serverVersion
      ? t('desktopUpdate.serverTooOld', { minVersion: blocked.minServerVersion, serverVersion: blocked.serverVersion })
      : t('desktopUpdate.serverTooOldLegacy', { minVersion: blocked.minServerVersion });
    return <div role='status' className='fixed z-[80] right-4 bottom-5 w-[min(30rem,calc(100%-2rem))] rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-4 py-3 text-sm text-[color:var(--text-primary)] shadow-[var(--card-shadow)]'>
      <p className='pr-7 leading-relaxed text-[color:var(--text-primary)]'>{copy}</p>
      <button type='button' aria-label={t('app.close')} className='absolute right-2 top-2 p-1 text-[color:var(--text-secondary)]' onClick={() => setBlocked(null)}><X className='h-4 w-4' /></button>
    </div>;
  }
  if (!ready) return null;
  const install = async () => {
    if (restarting) return;
    setRestarting(true);
    try { await installPredownloadedUpdate(); } catch { setRestarting(false); }
  };
  const dismiss = () => {
    if (version) writeStorageItem(desktopUpdateDismissedKey(version), '1');
    setDismissed(true);
  };
  return <div role='status' className='fixed z-[80] right-4 bottom-5 flex items-center gap-2 rounded-full border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-4 py-2 text-sm text-[color:var(--text-primary)] shadow-[var(--card-shadow)]'>
    <button type='button' disabled={restarting} onClick={() => void install()} className='font-medium disabled:opacity-60'>{restarting ? t('desktopUpdate.restarting') : t('desktopUpdate.ready')}</button>
    <button type='button' aria-label={t('desktopUpdate.dismiss')} className='p-0.5 text-[color:var(--text-secondary)]' onClick={dismiss}><X className='h-4 w-4' /></button>
  </div>;
}
