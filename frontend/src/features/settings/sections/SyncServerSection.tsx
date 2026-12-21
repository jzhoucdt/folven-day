import { liveQuery } from 'dexie';
import { Check, Cloud, Laptop, Server } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useI18n } from '../../../i18n';
import { apiClient, syncEngine } from '../../../runtime';
import type { SyncConflictItem } from '../../../storage/syncEngine';
import { exportWorkspaceBackup, importLocalWorkspaceBackup, type BackupFormat } from '../../../storage/workspaceBackup';
import type { AuthUser } from '../admin/useCurrentUser';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { SafeOfflineModal } from '../components/SafeOfflineModal';
import { caption, field, heading, input, quietButton } from '../styles';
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

  function submitServer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!native || !local || !server.trim()) return;
    try {
      apiClient.setBaseUrl(server);
      onSignIn?.(apiClient.getConfiguredBaseUrl());
      setError('');
    } catch { setError(t('error.serverAddress')); }
  }

  async function download(format: BackupFormat) {
    const content = await exportWorkspaceBackup(format);
    const blob = new Blob([format === 'csv' ? '\uFEFF' : '', content], { type: format === 'json' ? 'application/json' : 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `folven-day-${new Date().toISOString().slice(0, 10)}.${format}`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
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
              disabled={busy || (id !== 'local' && !local)} aria-expanded={id === 'self-hosted' ? showServer : undefined}
              onClick={() => {
                if (id === 'local') setConfirmOffline(true);
                if (id === 'cloud') onSignIn?.('');
                if (id === 'self-hosted') { setError(''); setShowServer((open) => !open); }
              }}>{id === 'local' ? t('settings.sync.localAction') : t('settings.sync.select')}</button>}
        </div>;
      })}
    </div>
    {!local && confirmOffline && <SafeOfflineModal onClose={() => setConfirmOffline(false)} />}
    {native && local && showServer && <SettingsCard id="sync-server-address">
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
      <button type="button" className={quietButton} disabled={busy} onClick={() => void run(async () => {
        await syncEngine.pushOutbox();
        await syncEngine.pullDelta();
        announce(t('settings.sync.syncDone'));
      })}>{t('settings.sync.syncNow')}</button>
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
      <h3 id="sync-server-backups" className={heading}>{t('settings.sync.backups')}</h3>
      <p className={caption}>{t('settings.sync.backupDescription')}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quietButton} disabled={busy} onClick={() => void run(() => download('json'))}>{t('settings.sync.exportJson')}</button>
        <button type="button" className={quietButton} disabled={busy} onClick={() => void run(() => download('csv'))}>{t('settings.sync.exportCsv')}</button>
        {local && <>
          <button type="button" className={quietButton} disabled={busy} onClick={() => picker.current?.click()}>{t('settings.sync.import')}</button>
          <input ref={picker} type="file" hidden accept=".json,.csv,application/json,text/csv" onChange={(event) => {
            const file = event.currentTarget.files?.item(0);
            event.currentTarget.value = '';
            if (!file) return;
            void run(async () => {
              try {
                const count = await importLocalWorkspaceBackup(await file.text());
                notify(t('settings.sync.importDone', { count }));
              } catch (reason) {
                if (reason instanceof SyntaxError || reason instanceof TypeError) { setError(t('settings.sync.importInvalid')); return; }
                throw reason;
              }
            });
          }} />
        </>}
      </div>
    </SettingsCard>
    {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
  </>;
}
