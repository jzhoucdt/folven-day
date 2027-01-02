import { AlertTriangle } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { liveQuery } from 'dexie';
import { useI18n, type MessageKey } from '../../../i18n';
import { getSyncEngine } from '../../../runtime';
import { getDb, type OutboxEntry } from '../../../storage/db';
import { canKeepLocalConflict, type SyncConflictTarget } from '../../../storage/syncEngine';
import type { SyncChange, SyncEntities, SyncEntityType, VersionedEntity } from '../../../types/domain';
import { messageFor, type SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, dangerButton, focusRing, heading, primaryButton, quietButton } from '../styles';

interface ConflictItem {
  key: string;
  entityType: SyncEntityType;
  entityId: string;
  head: OutboxEntry;
  finalOp: OutboxEntry['op'];
  queuedCount: number;
  localEntity?: VersionedEntity;
  remoteChange?: SyncChange;
  canKeepLocal: boolean;
}

const ENTITY_TYPE_LABELS: Record<SyncEntityType, MessageKey> = {
  task: 'settings.sync.conflicts.entity.task',
  project: 'settings.sync.conflicts.entity.project',
  tag: 'settings.sync.conflicts.entity.tag',
  habit: 'settings.sync.conflicts.entity.habit',
  habitCheckin: 'settings.sync.conflicts.entity.habitCheckin',
  subtask: 'settings.sync.conflicts.entity.subtask',
  taskComment: 'settings.sync.conflicts.entity.taskComment',
  attachment: 'settings.sync.conflicts.entity.attachment',
  smartFilter: 'settings.sync.conflicts.entity.smartFilter',
  focusSession: 'settings.sync.conflicts.entity.focusSession',
  userProfile: 'settings.sync.conflicts.entity.userProfile',
  userPreferences: 'settings.sync.conflicts.entity.userPreferences',
};

const CONFLICT_REASON_LABELS: Record<string, MessageKey> = {
  version_mismatch: 'settings.sync.conflicts.reason.versionMismatch',
  deleted: 'settings.sync.conflicts.reason.deleted',
  missing: 'settings.sync.conflicts.reason.missing',
  not_found: 'settings.sync.conflicts.reason.notFound',
  focus_already_active: 'settings.sync.conflicts.reason.focusAlreadyActive',
  habit_already_checked_in: 'settings.sync.conflicts.reason.habitAlreadyCheckedIn',
  invalid_entity: 'settings.sync.conflicts.reason.invalidEntity',
  invalid_op: 'settings.sync.conflicts.reason.invalidOp',
  invalid_payload: 'settings.sync.conflicts.reason.invalidPayload',
  mutation_id_conflict: 'settings.sync.conflicts.reason.mutationIdConflict',
};

function latestRemoteChange(entries: OutboxEntry[]): SyncChange | undefined {
  let latest: SyncChange | undefined;
  let latestVersion = -1;
  for (const entry of entries) {
    const candidate = entry.remoteChange;
    if (!candidate) continue;
    const version = candidate.op === 'upsert' ? candidate.payload.version : candidate.version;
    if (!latest || version >= latestVersion) {
      latest = candidate;
      latestVersion = version;
    }
  }
  return latest;
}

function entityDisplayName(entityType: SyncEntityType, entityId: string, local?: VersionedEntity, remote?: SyncChange, fallbackPayload?: OutboxEntry['payload']): string {
  const remoteRecord = remote?.op === 'upsert' ? remote.payload : undefined;
  const candidates = [local, remoteRecord, fallbackPayload] as Array<Record<string, unknown> | null | undefined>;
  for (const candidate of candidates) {
    if (!candidate) continue;
    if (typeof candidate.title === 'string' && candidate.title.trim()) return candidate.title.trim();
    if (typeof candidate.name === 'string' && candidate.name.trim()) return candidate.name.trim();
    if (typeof candidate.filename === 'string' && candidate.filename.trim()) return candidate.filename.trim();
    if (typeof candidate.content === 'string' && candidate.content.trim()) {
      const text = candidate.content.trim();
      return text.length > 48 ? `${text.slice(0, 48)}…` : text;
    }
    if (typeof candidate.checkinDate === 'string' && candidate.checkinDate.trim()) return candidate.checkinDate.trim();
    if (entityType === 'focusSession' && typeof candidate.mode === 'string') return candidate.mode;
    if (typeof candidate.nickname === 'string' && candidate.nickname.trim()) return candidate.nickname.trim();
  }
  return entityId.slice(0, 8);
}

function summarizeRecord(
  entityType: SyncEntityType,
  record: Record<string, unknown> | null | undefined,
  t: (key: MessageKey, params?: Record<string, string | number>) => string,
): string[] {
  if (!record) return [];
  const lines: string[] = [];
  if (typeof record.title === 'string' && record.title.trim()) lines.push(record.title.trim());
  else if (typeof record.name === 'string' && record.name.trim()) lines.push(record.name.trim());
  else if (typeof record.filename === 'string' && record.filename.trim()) lines.push(record.filename.trim());

  if (entityType === 'task') {
    const task = record as Partial<SyncEntities['task']>;
    if (task.status) lines.push(`${t('settings.sync.conflicts.field.status')}: ${task.status}`);
    if (typeof task.priority === 'number' && task.priority > 0) lines.push(`${t('settings.sync.conflicts.field.priority')}: P${task.priority}`);
    if (task.dueAt) lines.push(`${t('settings.sync.conflicts.field.due')}: ${task.dueAt.slice(0, 10)}`);
    if (task.content && task.content.trim()) {
      const snippet = task.content.trim();
      lines.push(snippet.length > 60 ? `${snippet.slice(0, 60)}…` : snippet);
    }
  } else if (entityType === 'subtask') {
    const subtask = record as Partial<SyncEntities['subtask']>;
    if (typeof subtask.isCompleted === 'boolean') {
      lines.push(`${t('settings.sync.conflicts.field.status')}: ${subtask.isCompleted ? 'completed' : 'todo'}`);
    }
  } else if (entityType === 'focusSession') {
    const session = record as Partial<SyncEntities['focusSession']>;
    if (session.status) lines.push(`${t('settings.sync.conflicts.field.status')}: ${session.status}`);
    if (typeof session.actualSeconds === 'number') lines.push(`${Math.round(session.actualSeconds / 60)} min`);
  } else if (entityType === 'habitCheckin') {
    const checkin = record as Partial<SyncEntities['habitCheckin']>;
    if (checkin.checkinDate) lines.push(checkin.checkinDate);
    if (typeof checkin.count === 'number') lines.push(`×${checkin.count}`);
  } else if (typeof record.colorHex === 'string' && record.colorHex) {
    lines.push(record.colorHex);
  }

  if (typeof record.version === 'number') {
    lines.push(`v${record.version}`);
  }
  return lines;
}

export function SyncConflictsPanel({ notify, focusOnMount }: { notify: SettingsResult; focusOnMount?: boolean }) {
  const { t } = useI18n();
  const [conflicts, setConflicts] = useState<ConflictItem[]>([]);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState('');
  const panelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const db = getDb();
    const subscription = liveQuery(async () => {
      const entries = await db.outbox.toArray();
      const grouped = new Map<string, OutboxEntry[]>();
      for (const entry of entries) {
        const key = `${entry.entityType}:${entry.entityId}`;
        const list = grouped.get(key) ?? [];
        list.push(entry);
        grouped.set(key, list);
      }

      const items: ConflictItem[] = [];
      for (const [key, group] of grouped) {
        group.sort((a, b) => (a.queueId ?? 0) - (b.queueId ?? 0));
        const head = group.find((entry) => entry.status === 'conflict' || entry.status === 'failed');
        if (!head) continue;
        const finalOp = group.at(-1)!.op;
        const localEntity = await db.entityTable(head.entityType).get(head.entityId);
        const remoteChange = latestRemoteChange(group);
        items.push({
          key,
          entityType: head.entityType,
          entityId: head.entityId,
          head,
          finalOp,
          queuedCount: Math.max(0, group.length - 1),
          localEntity,
          remoteChange,
          canKeepLocal: canKeepLocalConflict(head, finalOp),
        });
      }
      return items;
    }).subscribe({
      next: setConflicts,
      error: () => setConflicts([]),
    });
    return () => subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!focusOnMount || conflicts.length === 0) return;
    panelRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
  }, [focusOnMount, conflicts.length]);

  if (conflicts.length === 0) {
    if (!focusOnMount) return null;
    return (
      <div ref={panelRef}>
        <SettingsCard id="sync-conflicts-panel">
          <h3 className={heading}>{t('settings.sync.conflicts.title')}</h3>
          <p className={caption}>{t('settings.sync.conflicts.empty')}</p>
        </SettingsCard>
      </div>
    );
  }

  const keepableCount = conflicts.filter((item) => item.canKeepLocal).length;
  const allFailed = conflicts.every((item) => item.head.status === 'failed');

  const runAction = async (key: string, action: () => Promise<void>, successMessage: string) => {
    setBusyKey(key);
    setError('');
    try {
      await action();
      notify(successMessage);
    } catch (reason) {
      setError(messageFor(reason));
    } finally {
      setBusyKey(null);
    }
  };

  const resolveSingle = (item: ConflictItem, strategy: 'remote' | 'local' | 'dismiss') => {
    const target: SyncConflictTarget = { entityType: item.entityType, entityId: item.entityId };
    const engine = getSyncEngine();
    if (strategy === 'remote') {
      return runAction(item.key, async () => {
        await engine.acceptRemoteConflict(target);
      }, t('settings.sync.conflicts.resolvedOne'));
    }
    if (strategy === 'local') {
      return runAction(item.key, async () => {
        await engine.keepLocalConflict(target);
        if (globalThis.navigator?.onLine !== false) {
          await engine.pushOutbox();
        }
      }, t('settings.sync.conflicts.resolvedOne'));
    }
    return runAction(item.key, async () => {
      await engine.dismissConflict(target);
    }, t('settings.sync.conflicts.dismissedOne'));
  };

  const resolveBulk = (strategy: 'remote' | 'local' | 'dismiss') => {
    const engine = getSyncEngine();
    return runAction('__bulk__', async () => {
      const count = await engine.resolveAllConflicts(strategy);
      if (strategy === 'local' && count > 0 && globalThis.navigator?.onLine !== false) {
        await engine.pushOutbox();
      }
    }, t('settings.sync.conflicts.resolvedAll'));
  };

  return (
    <div ref={panelRef} className="sync-conflicts-panel-wrap">
      <SettingsCard id="sync-conflicts-panel">
        <div className="sync-conflicts-header">
          <div className="min-w-0">
            <h3 className={`${heading} flex items-center gap-2`}>
              <AlertTriangle size={16} className="shrink-0 text-[#C87D2F]" aria-hidden="true" />
              <span>{t('settings.sync.conflicts.title')}</span>
              <span className="sync-conflicts-count">{conflicts.length}</span>
            </h3>
            <p className={`${caption} mt-1`}>{t('settings.sync.conflicts.description')}</p>
          </div>
          {conflicts.length > 1 && (
            <div className="flex flex-wrap gap-2">
              {keepableCount > 0 && (
                <button
                  type="button"
                  className={`${quietButton} ${focusRing}`}
                  disabled={busyKey !== null}
                  onClick={() => void resolveBulk('local')}
                >
                  {t('settings.sync.conflicts.keepAllLocal')}
                </button>
              )}
              <button
                type="button"
                className={`${quietButton} ${focusRing}`}
                disabled={busyKey !== null}
                onClick={() => void resolveBulk(allFailed ? 'dismiss' : 'remote')}
              >
                {allFailed ? t('settings.sync.conflicts.dismissAll') : t('settings.sync.conflicts.useAllRemote')}
              </button>
            </div>
          )}
        </div>

        <ul className="sync-conflicts-list">
          {conflicts.map((item) => {
            const name = entityDisplayName(item.entityType, item.entityId, item.localEntity, item.remoteChange, item.head.payload);
            const reasonKey = item.head.conflictReason ? CONFLICT_REASON_LABELS[item.head.conflictReason] : undefined;
            const reasonLabel = reasonKey
              ? t(reasonKey)
              : item.head.status === 'failed'
                ? t('settings.sync.conflicts.reason.failed')
                : t('settings.sync.conflicts.reason.generic');
            const isDeletedConflict = item.head.conflictReason === 'deleted';
            const isTerminalFailed = item.head.status === 'failed';
            const localSummary = item.finalOp === 'delete'
              ? [t('settings.sync.conflicts.localDeleted')]
              : summarizeRecord(item.entityType, (item.localEntity ?? item.head.payload) as Record<string, unknown> | undefined, t);
            const remoteIsDeleted = item.remoteChange?.op === 'delete'
              || (item.remoteChange?.op === 'upsert' && Boolean(item.remoteChange.payload.deletedAt));
            const remoteSummary = remoteIsDeleted
              ? [t('settings.sync.conflicts.serverDeleted')]
              : item.remoteChange?.op === 'upsert'
                ? summarizeRecord(item.entityType, item.remoteChange.payload as unknown as Record<string, unknown>, t)
                : item.head.conflictReason === 'missing' || item.head.conflictReason === 'not_found'
                  ? [t('settings.sync.conflicts.serverMissing')]
                  : [t('settings.sync.conflicts.serverUnavailable')];

            return (
              <li key={item.key} className="sync-conflict-item">
                <div className="sync-conflict-meta">
                  <span className="sync-conflict-type">{t(ENTITY_TYPE_LABELS[item.entityType])}</span>
                  <strong className="sync-conflict-name">{name}</strong>
                  <span className="sync-conflict-reason" data-status={item.head.status}>{reasonLabel}</span>
                </div>
                {item.head.error && <p className={caption}>{item.head.error}</p>}
                {item.queuedCount > 0 && (
                  <p className={caption}>{t('settings.sync.conflicts.queuedEdits', { count: item.queuedCount })}</p>
                )}

                <div className="sync-conflict-diff">
                  <div className="sync-conflict-side">
                    <span className="sync-conflict-side-label">{t('settings.sync.conflicts.localLabel')}</span>
                    <div className="sync-conflict-side-body">
                      {localSummary.length > 0 ? localSummary.join(' · ') : t('settings.sync.conflicts.noDetails')}
                    </div>
                  </div>
                  <div className="sync-conflict-side">
                    <span className="sync-conflict-side-label">{t('settings.sync.conflicts.serverLabel')}</span>
                    <div className="sync-conflict-side-body">
                      {remoteSummary.length > 0 ? remoteSummary.join(' · ') : t('settings.sync.conflicts.noDetails')}
                    </div>
                  </div>
                </div>

                <div className="sync-conflict-actions">
                  {item.canKeepLocal && (
                    <button
                      type="button"
                      className={`${primaryButton} ${focusRing}`}
                      disabled={busyKey !== null}
                      onClick={() => void resolveSingle(item, 'local')}
                    >
                      {isDeletedConflict ? t('settings.sync.conflicts.restoreLocal') : t('settings.sync.conflicts.keepLocal')}
                    </button>
                  )}
                  {!isTerminalFailed && (
                    <button
                      type="button"
                      className={`${quietButton} ${focusRing}`}
                      disabled={busyKey !== null}
                      onClick={() => void resolveSingle(item, 'remote')}
                    >
                      {isDeletedConflict ? t('settings.sync.conflicts.acceptDeletion') : t('settings.sync.conflicts.useRemote')}
                    </button>
                  )}
                  {(isTerminalFailed || !item.canKeepLocal) && (
                    <button
                      type="button"
                      className={`${dangerButton} ${focusRing}`}
                      disabled={busyKey !== null}
                      onClick={() => void resolveSingle(item, 'dismiss')}
                    >
                      {t('settings.sync.conflicts.dismiss')}
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
        {error && <p role="alert" className="text-xs text-[color:var(--priority-high)]">{error}</p>}
      </SettingsCard>
    </div>
  );
}
