import { liveQuery } from 'dexie';
import { Check, Cloud, Laptop, Server } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../../../i18n';
import { apiClient, syncEngine } from '../../../runtime';
import { disconnectForServerSwitch, getPendingSyncCounts } from '../../../sessionLifecycle';
import type { SyncConflictItem } from '../../../storage/syncEngine';
import { exportWorkspaceBackup, importLocalWorkspaceBackup, importWorkspaceBackupForAccount, type BackupFormat } from '../../../storage/workspaceBackup';
import type { AuthUser } from '../admin/useCurrentUser';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { SafeOfflineModal } from '../components/SafeOfflineModal';
import { caption, field, heading, input, primaryButton, quietButton } from '../styles';
import { SyncConflictsCard } from './SyncConflictsCard';
import './sync-server.css';

const modes = [
  { id: 'local', label: 'settings.sync.local', description: 'settings.sync.localDescription', Icon: Laptop },
  { id: 'cloud', label: 'settings.sync.official', description: 'settings.sync.officialDescription', Icon: Cloud },
  { id: 'self-hosted', label: 'settings.sync.selfHosted', description: 'settings.sync.selfHostedDescription', Icon: Server },
] as const;

export function SyncServerSection({ notify, user, onSignIn }: { notify: SettingsResult; user?: AuthUser; onSignIn?: (server: string) => void }) {
  const { t } = useI18n();
  const mode = apiClient.getSyncMode();
  const accountUserId = user?.id ?? apiClient.getUserId();
  const native = apiClient.isNative();
  const local = mode === 'local';
  const [showServer, setShowServer] = useState(false);
  const [server, setServer] = useState(() => {
    const configured = apiClient.getConfiguredBaseUrl?.() ?? '';
    return configured === apiClient.getOfficialBaseUrl?.() ? '' : configured;
  });
  const [conflicts, setConflicts] = useState<SyncConflictItem[]>([]);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOffline, setConfirmOffline] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const [pendingCounts, setPendingCounts] = useState<{ outboxCount: number; attachmentUploadCount: number } | null>(null);
  const picker = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (typeof syncEngine.listSyncConflicts !== 'function') return;
    const subscription = liveQuery(() => syncEngine.listSyncConflicts()).subscribe({
      next: (items) => setConflicts(items),
      error: (reason) => setError(messageFor(reason)),
    });
    return () => subscription.unsubscribe();
  }, [user?.id, mode]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try { await action(); }
    catch (reason) { setError(messageFor(reason)); }
    finally { setBusy(false); }
  };

  const announce = (message: string) => {
    setNotice(message);
    notify(message);
  };

  const syncAfterResolution = async (successMessage: string) => {
    await syncEngine.pushOutbox();
    await syncEngine.pullDelta();
    const remaining = typeof syncEngine.listSyncConflicts === 'function'
      ? await syncEngine.listSyncConflicts()
      : [];
    setConflicts(remaining);
    if (remaining.length > 0 && successMessage === t('settings.sync.conflicts.resolvedKeep')) {
      announce(t('settings.sync.conflicts.stillConflicting'));
      return;
    }
    announce(successMessage);
  };

  const handleKeepLocal = (conflict: SyncConflictItem) => void run(async () => {
    await syncEngine.keepLocalConflict(conflict.entityType, conflict.entityId);
    await syncAfterResolution(t('settings.sync.conflicts.resolvedKeep'));
  });

  const handleUseServer = (conflict: SyncConflictItem) => void run(async () => {
    await syncEngine.useServerVersion(conflict.entityType, conflict.entityId);
    await syncAfterResolution(t('settings.sync.conflicts.resolvedServer'));
  });

  const handleBulkResolve = (strategy: 'keep-local' | 'use-server') => void run(async () => {
    const result = await syncEngine.resolveAllConflicts(strategy);
    const message = result.skipped > 0
      ? t('settings.sync.conflicts.resolvedBulkPartial', { count: result.resolved, skipped: result.skipped })
      : t('settings.sync.conflicts.resolvedBulk', { count: result.resolved });
    await syncAfterResolution(message);
  });

  function openServerSwitch(target: string) {
    if (!accountUserId) { if (target) { setServer(target); setShowServer(true); } else onSignIn?.(''); return; }
    const normalizeOrigin = (value: string) => {
      const trimmed = value.trim();
      if (!trimmed) return apiClient.getOfficialBaseUrl().replace(/\/+$/, '');
      try { return new URL(trimmed).origin; } catch { return trimmed.replace(/\/+$/, ''); }
    };
    if (normalizeOrigin(target) === normalizeOrigin(apiClient.getConfiguredBaseUrl())) return;
    setPendingCounts(null);
    setSwitchTarget(target.trim());
    void getPendingSyncCounts(accountUserId).then(setPendingCounts).catch(() => setPendingCounts({ outboxCount: 0, attachmentUploadCount: 0 }));
  }

  function submitServer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!native || !server.trim()) return;
    if (accountUserId) {
      openServerSwitch(server.trim());
      return;
    }
    if (!local) return;
    try {
      apiClient.setBaseUrl(server);
      onSignIn?.(apiClient.getConfiguredBaseUrl());
      setError('');
    } catch { setError(t('error.serverAddress')); }
  }

  async function download(format: BackupFormat) {
    if (user) {
      try {
        if (!navigator.onLine) throw new Error('offline');
        await Promise.race([syncEngine.pushOutbox().then(() => syncEngine.pullDelta()), new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), 5000))]);
      } catch { notify(t('settings.sync.exportMayBeStale')); }
    }
    const content = await exportWorkspaceBackup(format);
    const blob = new Blob([format === 'csv' ? '\uFEFF' : '', content], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `folven-day-${new Date().toISOString().slice(0, 10)}.${format}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  async function importFile(file: File) {
    try {
      const content = await file.text();
      const count = accountUserId ? await importWorkspaceBackupForAccount(content, accountUserId) : await importLocalWorkspaceBackup(content);
      if (accountUserId) syncEngine.syncNow();
      notify(t('settings.sync.importDone', { count }));
    } catch (reason) {
      if (reason instanceof SyntaxError || reason instanceof TypeError) { setError(t('settings.sync.importInvalid')); return; }
      throw reason;
    }
  }

  return <>
    <div className="sync-mode-cards" aria-label={t('settings.sync.title')} role="group">
      {modes.filter(({ id }) => native || id !== 'self-hosted').map(({ id, label, description, Icon }) => {
        const active = mode === id;
        return <div className="sync-mode-card" key={id} data-active={active || undefined}>
          <Icon className="sync-mode-icon" size={17} aria-hidden="true" />
          <h3 className={heading}>{t(label)}</h3>
          <p className={caption}>{t(description)}</p>
          {active ? <span className="sync-mode-active"><Check size={14} aria-hidden="true" />{t('settings.sync.active')}</span>
            : <button type="button" className={quietButton} aria-label={id === 'local' ? t('settings.sync.localAction') : t('settings.sync.useMode', { mode: t(label) })}
              disabled={busy} aria-expanded={id === 'self-hosted' ? showServer : undefined}
              onClick={() => {
                if (id === 'local') setConfirmOffline(true);
                if (id === 'cloud') openServerSwitch('');
                if (id === 'self-hosted') {
                  if (native) { setError(''); setShowServer((open) => !open); }
                  else openServerSwitch(server || apiClient.getConfiguredBaseUrl());
                }
              }}>{id === 'local' ? t('settings.sync.localAction') : t('settings.sync.select')}</button>}
        </div>;
      })}
    </div>
    {!local && confirmOffline && <SafeOfflineModal onClose={() => setConfirmOffline(false)} />}
    {switchTarget !== null && <CrossServerSwitchDialog target={switchTarget} counts={pendingCounts} onCancel={() => setSwitchTarget(null)} onBackup={() => {
      setSwitchTarget(null);
      document.getElementById('sync-server-backups')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const backup = document.getElementById('sync-server-backups');
      backup?.classList.add('sync-server-backup-highlight');
      window.setTimeout(() => backup?.classList.remove('sync-server-backup-highlight'), 1800);
    }} onContinue={() => {
      disconnectForServerSwitch(switchTarget);
      setSwitchTarget(null);
      onSignIn?.(apiClient.getConfiguredBaseUrl());
    }} />}
    {native && showServer && <SettingsCard id="sync-server-address">
      <form className="grid gap-3" onSubmit={submitServer}>
        <label className={field}>{t('settings.sync.server')}
          <input autoFocus className={input} required type="text" inputMode="url" autoComplete="url" placeholder="https://day.example.com" value={server}
            onChange={(event) => { setServer(event.target.value); setError(''); }} />
        </label>
        <button type="submit" className={quietButton}>{t('settings.sync.saveAndSignIn')}</button>
      </form>
    </SettingsCard>}
    {!local && <SettingsCard id="sync-server-connected">
      <dl className="sync-server-details">
        {native && <><dt>{t('settings.sync.server')}</dt><dd>{apiClient.resolveUrl('').href}</dd></>}
        <dt>{t('settings.sync.account')}</dt><dd>{user?.email || user?.username || user?.nickname || user?.phone || apiClient.getUserId()}</dd>
      </dl>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quietButton} disabled={busy} onClick={() => void run(async () => {
          await syncEngine.pushOutbox();
          await syncEngine.pullDelta();
          announce(t('settings.sync.syncDone'));
        })}>{t('settings.sync.syncNow')}</button>
        {native && mode === 'self-hosted' && <button type="button" className={quietButton} disabled={busy}
          aria-expanded={showServer} onClick={() => { setError(''); setShowServer((open) => !open); }}>
          {t('settings.sync.changeServer')}
        </button>}
      </div>
    </SettingsCard>}
    {conflicts.length > 0 && <SyncConflictsCard
      conflicts={conflicts}
      busy={busy}
      onKeepLocal={handleKeepLocal}
      onUseServer={handleUseServer}
      onBulkResolve={handleBulkResolve}
    />}
    {notice && <p role="status" className="sync-conflict-notice">{notice}</p>}
    <SettingsCard id="sync-server-backups">
      <h3 className={heading}>{t('settings.sync.backups')}</h3>
      <p className={caption}>{t('settings.sync.backupDescription')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quietButton} disabled={busy} onClick={() => void run(() => download('json'))}>{t('settings.sync.exportJson')}</button>
        <button type="button" className={quietButton} disabled={busy} onClick={() => void run(() => download('csv'))}>{t('settings.sync.exportCsv')}</button>
        <button type="button" className={quietButton} disabled={busy} onClick={() => picker.current?.click()}>{t('settings.sync.import')}</button>
        <input ref={picker} type="file" hidden accept=".json,.csv,application/json,text/csv" onChange={(event) => {
          const file = event.currentTarget.files?.item(0);
          event.currentTarget.value = '';
          if (file) void run(() => importFile(file));
        }} />
      </div>
    </SettingsCard>
    {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
  </>;
}

function CrossServerSwitchDialog({ target, counts, onBackup, onContinue, onCancel }: {
  target: string;
  counts: { outboxCount: number; attachmentUploadCount: number } | null;
  onBackup: () => void;
  onContinue: () => void;
  onCancel: () => void;
}) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (typeof element.showModal === 'function') {
      element.showModal();
      return () => { if (element.open) element.close(); };
    }
    element.open = true;
  }, []);
  return <dialog ref={dialog} className="cross-server-dialog" aria-modal="true" aria-labelledby="cross-server-title"
    onCancel={(event) => { event.preventDefault(); onCancel(); }}
    onMouseDown={(event) => { if (event.target === event.currentTarget) onCancel(); }}>
    <section className="cross-server-modal">
      <h2 id="cross-server-title" className={heading}>{t('settings.sync.switchTitle')}</h2>
      <p className={caption}>{t('settings.sync.switchDescription')}</p>
      <p className="cross-server-target">{target || t('settings.sync.official')}</p>
      {(counts === null || counts.outboxCount + counts.attachmentUploadCount > 0) && <div className="cross-server-warning" role="status">
        {counts === null ? t('settings.sync.switchChecking') : t('settings.sync.switchPending', counts)}
      </div>}
      <div className="cross-server-actions">
        <button type="button" className={primaryButton} onClick={onBackup}>{t('settings.sync.switchBackup')}</button>
        <button type="button" className={quietButton} onClick={onContinue}>{t('settings.sync.switchContinue')}</button>
        <button type="button" className="inline-flex min-h-9 items-center justify-center rounded-xl bg-transparent px-3.5 py-2 text-xs font-medium text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]" onClick={onCancel}>{t('app.cancel')}</button>
      </div>
    </section>
  </dialog>;
}
