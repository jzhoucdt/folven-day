import { liveQuery } from 'dexie';
import { useEffect, useState } from 'react';
import { isDemoMode } from '../demo/demoMode';
import { t } from '../i18n';
import { db } from '../runtime';

export interface SyncStatusState {
  label: string;
  online: boolean;
  pending: number;
  conflicts: number;
}

export function useSyncStatus(userId: string, connected: boolean): SyncStatusState {
  const [counts, setCounts] = useState({ pending: 0, conflicts: 0 });
  const [online, setOnline] = useState(() => navigator.onLine);

  useEffect(() => {
    const subscription = liveQuery(() => db.outbox.toArray()).subscribe({
      next: (entries) => setCounts({
        pending: entries.filter((entry) => entry.status === 'pending').length,
        conflicts: entries.filter((entry) => entry.status === 'conflict' || entry.status === 'failed').length,
      }),
    });
    return () => subscription.unsubscribe();
  }, [userId]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const label = !connected ? t('settings.sync.local')
    : counts.conflicts ? t('app.sync.conflicts', { count: counts.conflicts })
    : !online || counts.pending ? t('app.sync.pending', { count: counts.pending })
    : t(isDemoMode() ? 'app.sync.local' : 'app.sync.online');

  return { label, online, ...counts };
}
