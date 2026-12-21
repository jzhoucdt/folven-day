import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n';
import { openCompatDialog } from '../../../lib/domCompat';
import { completeLogout, flushPendingOutbox, getLocalTaskCount, getPendingOutboxCount } from '../../../sessionLifecycle';
import { messageFor } from '../common';
import { dangerButton, primaryButton, quietButton } from '../styles';
import './safe-offline-modal.css';

export function SafeOfflineModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [pending, setPending] = useState<number | null>(null);
  const [localTasks, setLocalTasks] = useState<number | null>(null);
  const [clearCache, setClearCache] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const detaching = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    return openCompatDialog(element, {
      onEscape: () => { if (!detaching.current) onCloseRef.current(); },
    });
  }, []);

  useEffect(() => {
    let active = true;
    void Promise.all([getPendingOutboxCount(), getLocalTaskCount()]).then(([outbox, count]) => {
      if (active) { setPending(outbox); setLocalTasks(count); }
    }).catch((reason: unknown) => { if (active) setError(messageFor(reason)); });
    return () => { active = false; };
  }, []);

  async function detach(syncFirst: boolean) {
    if (detaching.current) return;
    detaching.current = true;
    setBusy(true);
    setError('');
    try {
      if (syncFirst) {
        await flushPendingOutbox();
        setPending(0);
      }
      await completeLogout({ clearCache });
      onClose();
    } catch (reason) {
      setError(messageFor(reason));
    } finally {
      detaching.current = false;
      setBusy(false);
    }
  }

  const count = localTasks ?? 0;
  return <dialog ref={dialog} className="safe-offline-dialog" aria-modal="true" aria-labelledby="safe-offline-title" aria-describedby="safe-offline-description"
    onCancel={(event) => { event.preventDefault(); if (!detaching.current) onClose(); }}
    onMouseDown={(event) => { if (event.target === event.currentTarget && !detaching.current) onClose(); }}>
    <section className="safe-offline-modal">
      <h2 id="safe-offline-title">{t('settings.offline.title')}</h2>
      <p id="safe-offline-description">{clearCache ? t('settings.offline.reassuranceClear') : count > 0 ? t('settings.offline.reassuranceCount', { count }) : t('settings.offline.reassurance')}</p>
      {pending === null && !error && <p className="safe-offline-loading" role="status">{t('settings.offline.loading')}</p>}
      {pending !== null && pending > 0 && <div className="safe-offline-warning" role="status">{t('settings.offline.pending', { count: pending })}</div>}
      <label className="safe-offline-wipe">
        <input type="checkbox" checked={clearCache} disabled={busy} onChange={(event) => setClearCache(event.target.checked)} />
        <span><strong>{t('settings.offline.clearLocal')}</strong><small>{t('settings.offline.clearLocalHelp')}</small></span>
      </label>
      {error && <p className="safe-offline-error" role="alert">{t('settings.profile.logoutError', { message: error })}</p>}
      <div className="safe-offline-actions">
        <button type="button" className={`${quietButton} safe-offline-cancel`} autoFocus disabled={busy} onClick={onClose}>{t('app.cancel')}</button>
        {pending !== null && pending > 0 ? <>
          <button type="button" className={clearCache ? dangerButton : quietButton} disabled={busy} onClick={() => void detach(false)}>{clearCache ? t('settings.offline.directClear') : t('settings.offline.directKeep')}</button>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void detach(true)}>{t('settings.offline.syncThenDisconnect')}</button>
        </> : <button type="button" className={clearCache ? dangerButton : primaryButton} disabled={busy || pending === null} onClick={() => void detach(false)}>{t(clearCache ? 'settings.offline.disconnectClear' : 'settings.offline.disconnectKeep')}</button>}
      </div>
    </section>
  </dialog>;
}
