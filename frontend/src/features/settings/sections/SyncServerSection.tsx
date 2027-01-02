import { liveQuery } from 'dexie';
import { Check, Cloud, KeyRound, Laptop, Server } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useI18n, type MessageKey } from '../../../i18n';
import { downloadBlob } from '../../../lib/downloadBlob';
import { useBackdropDismiss } from '../../../lib/useBackdropDismiss';
import { apiClient, getDb, getSyncEngine, type SyncHealth } from '../../../runtime';
import { disconnectForServerSwitch, getPendingSyncCounts } from '../../../sessionLifecycle';
import { exportWorkspaceBackup, importLocalWorkspaceBackup, importWorkspaceBackupForAccount, type BackupFormat } from '../../../storage/workspaceBackup';
import type { AuthUser } from '../admin/useCurrentUser';
import { dateLabel, messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { SafeOfflineModal } from '../components/SafeOfflineModal';
import { SyncConflictsPanel } from './SyncConflictsPanel';
import { caption, field, heading, input, primaryButton, quietButton } from '../styles';
import './sync-server.css';

const FALLBACK_SYNC_HEALTH: SyncHealth = {
  socketConnected: false,
  socketState: 'disconnected',
  syncing: false,
  lastSyncedAt: null,
  retryAt: null,
  retryCount: 0,
  lastError: null,
  lastErrorAt: null,
};
const noopSubscribe = () => () => undefined;
const getFallbackSyncHealth = () => FALLBACK_SYNC_HEALTH;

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
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOffline, setConfirmOffline] = useState(false);
  const [switchTarget, setSwitchTarget] = useState<string | null>(null);
  const [pendingCounts, setPendingCounts] = useState<{ outboxCount: number; attachmentUploadCount: number } | null>(null);
  const [outboxCounts, setOutboxCounts] = useState({ pending: 0, conflicts: 0 });
  const [online, setOnline] = useState(() => navigator.onLine);
  const picker = useRef<HTMLInputElement>(null);
  const engine = getSyncEngine();
  const hasHealthStore = typeof engine?.subscribeSyncHealth === 'function' && typeof engine?.getSyncHealth === 'function';
  const syncHealth = useSyncExternalStore(
    hasHealthStore ? engine.subscribeSyncHealth : noopSubscribe,
    hasHealthStore ? engine.getSyncHealth : getFallbackSyncHealth,
    getFallbackSyncHealth,
  );

  useEffect(() => {
    const updateOnline = () => setOnline(navigator.onLine);
    window.addEventListener('online', updateOnline);
    window.addEventListener('offline', updateOnline);
    return () => {
      window.removeEventListener('online', updateOnline);
      window.removeEventListener('offline', updateOnline);
    };
  }, []);

  useEffect(() => {
    if (local) return;
    let database: ReturnType<typeof getDb> | undefined;
    try {
      if (typeof getDb !== 'function') return;
      database = getDb();
    } catch {
      return;
    }
    if (!database?.outbox || typeof database.outbox.toArray !== 'function') return;
    const subscription = liveQuery(() => database.outbox.toArray()).subscribe({
      next: (entries) => setOutboxCounts({
        pending: entries.filter((entry) => entry.status === 'pending').length,
        conflicts: entries.filter((entry) => entry.status === 'conflict' || entry.status === 'failed').length,
      }),
    });
    return () => subscription.unsubscribe();
  }, [local, accountUserId]);

  const connectionLabel = !online
    ? t('settings.sync.connectionOffline')
    : syncHealth.socketState === 'connected'
      ? t('settings.sync.connectionLive')
      : syncHealth.socketState === 'reconnecting' || syncHealth.socketState === 'connecting'
        ? t('settings.sync.connectionReconnecting')
        : t('settings.sync.connectionPaused');
  const pendingLabel = outboxCounts.conflicts > 0
    ? t('settings.sync.pendingWithConflicts', { pending: outboxCounts.pending, conflicts: outboxCounts.conflicts })
    : t('settings.sync.pendingCountValue', { count: outboxCounts.pending });
  const focusConflicts = window.location.hash === '#/settings/sync/conflicts';

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try { await action(); }
    catch (reason) { setError(messageFor(reason)); }
    finally { setBusy(false); }
  };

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
        const engine = getSyncEngine();
        await Promise.race([engine.pushOutbox().then(() => engine.pullDelta()), new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error('timeout')), 5000))]);
      } catch { notify(t('settings.sync.exportMayBeStale')); }
    }
    const content = await exportWorkspaceBackup(format);
    const mimeType = format === 'json' ? 'application/json' : 'text/csv;charset=utf-8';
    const blob = new Blob([format === 'csv' ? '\uFEFF' : '', content], { type: mimeType });
    await downloadBlob(blob, `folven-day-${new Date().toISOString().slice(0, 10)}.${format}`, mimeType);
  }

  async function importFile(file: File) {
    try {
      const content = await file.text();
      const count = accountUserId ? await importWorkspaceBackupForAccount(content, accountUserId) : await importLocalWorkspaceBackup(content);
      if (accountUserId) getSyncEngine().syncNow();
      notify(t('settings.sync.importDone', { count }));
    } catch (reason) {
      if (reason instanceof SyntaxError || reason instanceof TypeError) { setError(t('settings.sync.importInvalid')); return; }
      throw reason;
    }
  }

  function modeBullets(id: (typeof modes)[number]['id']): MessageKey[] {
    if (id === 'local') {
      return [
        native ? 'settings.sync.localNativeStorageBullet' : 'settings.sync.localWebStorageBullet',
        'settings.sync.localMcpOffBullet',
      ];
    }
    if (id === 'cloud') {
      return ['settings.sync.cloudCapabilitiesBullet', 'settings.sync.cloudMergeBullet'];
    }
    return ['settings.sync.selfHostedCapabilitiesBullet', 'settings.sync.cloudMergeBullet'];
  }

  return <>
    <div className="sync-mode-cards" aria-label={t('settings.sync.title')} role="group">
      {modes.filter(({ id }) => native || id !== 'self-hosted').map(({ id, label, description, Icon }) => {
        const active = mode === id;
        const signInCloud = id === 'cloud' && local;
        return <div className="sync-mode-card" key={id} data-active={active || undefined}>
          <div className="sync-mode-card-body">
            <Icon className="sync-mode-icon" size={17} aria-hidden="true" />
            <h3 className={heading}>{t(label)}</h3>
            <p className={caption}>{t(description)}</p>
            <ul className="sync-mode-bullets">
              {modeBullets(id).map((bulletKey) => (
                <li key={bulletKey}>
                  <span className="sync-mode-bullet-dot" aria-hidden="true">•</span>
                  <span>{t(bulletKey)}</span>
                </li>
              ))}
            </ul>
          </div>
          {active ? <span className="sync-mode-active"><Check size={14} aria-hidden="true" />{t('settings.sync.active')}</span>
            : <button type="button" className={signInCloud ? primaryButton : quietButton}
              aria-label={signInCloud ? undefined : id === 'local' ? t('settings.sync.localAction') : t('settings.sync.useMode', { mode: t(label) })}
              disabled={busy} aria-expanded={id === 'self-hosted' ? showServer : undefined}
              onClick={() => {
                if (id === 'local') setConfirmOffline(true);
                if (id === 'cloud') openServerSwitch('');
                if (id === 'self-hosted') {
                  if (native) { setError(''); setShowServer((open) => !open); }
                  else openServerSwitch(server || apiClient.getConfiguredBaseUrl());
                }
              }}>{signInCloud ? t('settings.sync.signInWithFolvenId') : id === 'local' ? t('settings.sync.localAction') : t('settings.sync.select')}</button>}
        </div>;
      })}
    </div>
    {local && <SettingsCard id="sync-server-mcp-preview">
      <div className="flex flex-wrap items-center gap-2.5">
        <KeyRound className="sync-mode-icon shrink-0" size={16} aria-hidden="true" />
        <h3 className={heading}>{t('settings.sync.mcpPreviewTitle')}</h3>
        <span className="sync-mcp-badge">{t('settings.sync.mcpPreviewBadge')}</span>
      </div>
      <p className={caption}>{t('settings.sync.mcpPreviewDescription')}</p>
      <div>
        <button type="button" className={quietButton} disabled={busy} onClick={() => onSignIn?.('')}>
          {t('settings.sync.mcpPreviewAction')}
        </button>
      </div>
    </SettingsCard>}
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
    {!local && <SyncConflictsPanel notify={notify} focusOnMount={focusConflicts} />}
    {!local && <SettingsCard id="sync-server-connected">
      <dl className="sync-server-details">
        {native && <><dt>{t('settings.sync.server')}</dt><dd>{apiClient.resolveUrl('').href}</dd></>}
        <dt>{t('settings.sync.account')}</dt><dd>{user?.email || user?.username || user?.nickname || user?.phone || apiClient.getUserId()}</dd>
        <dt>{t('settings.sync.connection')}</dt><dd>{connectionLabel}</dd>
        <dt>{t('settings.sync.pendingCount')}</dt><dd>{pendingLabel}</dd>
        <dt>{t('settings.sync.lastSynced')}</dt><dd>{dateLabel(syncHealth.lastSyncedAt)}</dd>
        {syncHealth.lastError && <><dt>{t('settings.sync.lastError')}</dt><dd role="alert" className="sync-server-error">{syncHealth.lastError}</dd></>}
      </dl>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={quietButton} disabled={busy || syncHealth.syncing} onClick={() => void run(async () => {
          const currentEngine = getSyncEngine();
          await currentEngine.pushOutbox();
          await currentEngine.pullDelta();
          notify(t('settings.sync.syncDone'));
        })}>{t('settings.sync.syncNow')}</button>
        {native && mode === 'self-hosted' && <button type="button" className={quietButton} disabled={busy}
          aria-expanded={showServer} onClick={() => { setError(''); setShowServer((open) => !open); }}>
          {t('settings.sync.changeServer')}
        </button>}
      </div>
    </SettingsCard>}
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
    {error && error !== syncHealth.lastError && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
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
  const backdropDismiss = useBackdropDismiss(true, onCancel);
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
    {...backdropDismiss}>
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
