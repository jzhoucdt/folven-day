import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useI18n } from '../../../i18n';
import { openCompatDialog } from '../../../lib/domCompat';
import { useNativeDialogTransition } from '../../../lib/useNativeDialogTransition';
import { completeLogout, flushPendingOutbox, getLocalTaskCount, getPendingSyncCounts } from '../../../sessionLifecycle';
import { messageFor } from '../common';
import { dangerButton, primaryButton, quietButton } from '../styles';
import './safe-offline-modal.css';

export function SafeOfflineModal({ onClose }: { onClose: () => void }) {
  const { t } = useI18n();
  const [pending, setPending] = useState<{ outboxCount: number; attachmentUploadCount: number } | null>(null);
  const [localTasks, setLocalTasks] = useState<number | null>(null);
  const [clearCache, setClearCache] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const detaching = useRef(false);
  const { requestClose, dialogProps } = useNativeDialogTransition(dialog, { onClose });

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    return openCompatDialog(element, {
      onEscape: () => { if (!detaching.current) requestClose(); },
    });
  }, [requestClose]);

  useEffect(() => {
    let active = true;
    void Promise.all([getPendingSyncCounts(), getLocalTaskCount()]).then(([counts, count]) => {
      if (active) { setPending(counts); setLocalTasks(count); }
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
        setPending({ outboxCount: 0, attachmentUploadCount: 0 });
      }
      await completeLogout({ clearCache });
      requestClose();
    } catch (reason) {
      setError(messageFor(reason));
    } finally {
      detaching.current = false;
      setBusy(false);
    }
  }

  const count = localTasks ?? 0;
  const pendingCount = pending ? pending.outboxCount + pending.attachmentUploadCount : 0;
  return <dialog ref={dialog} className="safe-offline-dialog" aria-modal="true" aria-labelledby="safe-offline-title" aria-describedby="safe-offline-description"
    {...dialogProps}
    onCancel={(event) => { event.preventDefault(); if (!detaching.current) requestClose(); }}
    onMouseDown={(event) => { if (event.target === event.currentTarget && !detaching.current) requestClose(); }}>
    <section className="safe-offline-modal">
      <h2 id="safe-offline-title">{t('settings.offline.title')}</h2>
      <p id="safe-offline-description">{clearCache ? t('settings.offline.reassuranceClear') : count > 0 ? t('settings.offline.reassuranceCount', { count }) : t('settings.offline.reassurance')}</p>
      {pending === null && !error && <p className="safe-offline-loading" role="status">{t('settings.offline.loading')}</p>}
      {pending !== null && pending.outboxCount > 0 && <div className="safe-offline-warning" role="status">{t('settings.offline.pending', { count: pending.outboxCount })}</div>}
      {pending !== null && pending.attachmentUploadCount > 0 && <div className="safe-offline-warning" role="status">{t('settings.offline.pendingAttachments', { count: pending.attachmentUploadCount })}</div>}
      <label className="safe-offline-wipe">
        <input type="checkbox" checked={clearCache} disabled={busy} onChange={(event) => setClearCache(event.target.checked)} />
        <span><strong>{t('settings.offline.clearLocal')}</strong><small>{t('settings.offline.clearLocalHelp')}</small></span>
      </label>
      {error && <p className="safe-offline-error" role="alert">{t('settings.profile.logoutError', { message: error })}</p>}
      <div className="safe-offline-actions">
        <button type="button" className={`${quietButton} safe-offline-cancel`} autoFocus disabled={busy} onClick={() => requestClose()}>{t('app.cancel')}</button>
        {pending !== null && pendingCount > 0 ? <>
          <button type="button" className={clearCache ? dangerButton : quietButton} disabled={busy} onClick={() => void detach(false)}>{clearCache ? t('settings.offline.directClear') : t('settings.offline.directKeep')}</button>
          <button type="button" className={primaryButton} disabled={busy} onClick={() => void detach(true)}>{t('settings.offline.syncThenDisconnect')}</button>
        </> : <button type="button" className={clearCache ? dangerButton : primaryButton} disabled={busy || pending === null} onClick={() => void detach(false)}>{t(clearCache ? 'settings.offline.disconnectClear' : 'settings.offline.disconnectKeep')}</button>}
      </div>
    </section>
  </dialog>;
}
