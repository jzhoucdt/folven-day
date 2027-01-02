import { useEffect, useState } from 'react';
import { X } from 'lucide-react';
import { useI18n } from '../i18n';
import type { SyncMode } from '../lib/apiClient';
import { installPredownloadedUpdate, stageDesktopUpdate, type SelfHostedGateResult } from '../lib/desktopUpdater';
import * as tauriBridge from '../native/tauriBridge';
import { apiClient } from '../runtime';

type UpdatePillState =
  | { status: 'checking' | 'none' | 'dismissed' }
  | { status: 'blocked'; gate: Extract<SelfHostedGateResult, { allowed: false }> }
  | { status: 'downloading'; version: string; percent?: number | null }
  | { status: 'ready' | 'retryable' | 'restarting'; version: string };

const dismissalKey = (version: string) => `dailyos-desktop-update-dismissed:${version}`;

function isUpdateDismissed(version: string): boolean {
  try { return localStorage.getItem(dismissalKey(version)) === '1'; } catch { return false; }
}

export function DesktopUpdatePill({ syncMode, onHandledChange }: {
  syncMode: SyncMode;
  onHandledChange?: (handled: boolean) => void;
}) {
  const { t } = useI18n();
  const desktop = tauriBridge.isTauri();
  const [state, setState] = useState<UpdatePillState>({ status: 'checking' });
  const [retry, setRetry] = useState<{ syncMode: SyncMode; version: string } | null>(null);
  const handled = state.status !== 'none';

  useEffect(() => {
    if (desktop) onHandledChange?.(handled);
  }, [desktop, handled, onHandledChange]);

  useEffect(() => {
    if (!desktop) return;
    let active = true;
    let unlisten: (() => void) | undefined;

    const showUpdate = (status: 'downloading' | 'ready' | 'retryable', version: string) => {
      if (active) setState(isUpdateDismissed(version) ? { status: 'dismissed' } : { status, version });
    };

    const stage = async () => {
      if (retry?.syncMode === syncMode) {
        showUpdate('downloading', retry.version);
      } else {
        setState({ status: 'checking' });
      }

      try {
        if ('onDesktopUpdateProgress' in tauriBridge) {
          unlisten = await tauriBridge.onDesktopUpdateProgress?.((progress) => {
            if (!active || progress.phase !== 'downloading') return;
            setState((current) => current.status === 'downloading' ? { ...current, percent: progress.percent } : current);
          });
        }
      } catch { /* The updater still works without progress events. */ }
      if (!active) {
        unlisten?.();
        return;
      }

      let foundVersion: string | undefined;
      try {
        const result = await stageDesktopUpdate(syncMode, (path) => apiClient.request(path, { auth: false, cache: 'no-store' }), {
          onUpdateFound: (meta) => {
            if (!active) throw new DOMException('Desktop update check was cancelled', 'AbortError');
            foundVersion = meta.version;
            showUpdate('downloading', meta.version);
          },
        });
        if (!active) return;
        if (result.state === 'blocked' && result.gate && !result.gate.allowed) {
          setState({ status: 'blocked', gate: result.gate });
        } else if (result.state === 'ready' && result.update) {
          showUpdate('ready', result.update.version);
        } else {
          setState({ status: 'none' });
        }
      } catch {
        if (!active) return;
        if (foundVersion) {
          showUpdate('retryable', foundVersion);
        } else {
          setState({ status: 'none' });
        }
      }
    };

    void stage();
    return () => {
      active = false;
      unlisten?.();
    };
  }, [desktop, retry, syncMode]);

  if (!desktop || state.status === 'checking' || state.status === 'none' || state.status === 'dismissed') return null;

  if (state.status === 'blocked') {
    const { minServerVersion, serverVersion } = state.gate;
    const copy = serverVersion
      ? t('desktopUpdate.serverTooOld', { minVersion: minServerVersion, serverVersion })
      : t('desktopUpdate.serverTooOldLegacy', { minVersion: minServerVersion });
    return (
      <div role='status' className='fixed z-[80] right-4 bottom-5 w-[min(30rem,calc(100%-2rem))] rounded-2xl border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-4 py-3 text-sm text-[color:var(--text-primary)] shadow-[var(--card-shadow)]'>
        <p className='pr-7 leading-relaxed text-[color:var(--text-primary)]'>{copy}</p>
        <button type='button' aria-label={t('app.close')} className='fv-focus-ring absolute right-2 top-2 rounded p-1 text-[color:var(--text-secondary)]' onClick={() => setState({ status: 'dismissed' })}>
          <X className='h-4 w-4' />
        </button>
      </div>
    );
  }

  const activate = async () => {
    if (state.status === 'retryable') {
      setRetry({ syncMode, version: state.version });
    } else if (state.status === 'ready') {
      const { version } = state;
      setState({ status: 'restarting', version });
      try {
        await installPredownloadedUpdate();
      } catch {
        setState((current) => current.status === 'restarting' && current.version === version ? { status: 'retryable', version } : current);
      }
    }
  };

  const dismiss = (version: string) => {
    try { localStorage.setItem(dismissalKey(version), '1'); } catch { /* Continue without storage. */ }
    setState({ status: 'dismissed' });
  };

  let actionLabel = t('desktopUpdate.ready');
  if (state.status === 'retryable') actionLabel = t('desktopUpdate.retry');
  if (state.status === 'restarting') actionLabel = t('desktopUpdate.restarting');
  if (state.status === 'downloading') {
    actionLabel = typeof state.percent === 'number'
      ? t('desktopUpdate.downloadingPercent', { percent: state.percent })
      : t('desktopUpdate.downloading');
  }

  return (
    <div role='status' className='fixed z-[80] right-4 bottom-5 flex items-center gap-2 rounded-full border border-[color:var(--border-hairline)] bg-[color:var(--surface)] px-4 py-2 text-sm text-[color:var(--text-primary)] shadow-[var(--card-shadow)]'>
      {state.status === 'retryable' && <span>{t('desktopUpdate.available', { version: state.version })}</span>}
      <button type='button' disabled={state.status === 'downloading' || state.status === 'restarting'} onClick={() => void activate()} className='fv-focus-ring rounded font-medium disabled:opacity-60'>
        {actionLabel}
      </button>
      {(state.status === 'ready' || state.status === 'retryable') && (
        <button type='button' aria-label={t('desktopUpdate.dismiss')} className='fv-focus-ring rounded p-0.5 text-[color:var(--text-secondary)]' onClick={() => dismiss(state.version)}>
          <X className='h-4 w-4' />
        </button>
      )}
    </div>
  );
}
