import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { useState } from 'react';
import { useI18n } from '../../../i18n';
import type { SyncConflictItem } from '../../../storage/syncEngine';
import { dangerButton, primaryButton, quietButton } from '../styles';
import {
  buildConflictDiffs,
  conflictEntityLabel,
  conflictItemTitle,
  conflictReasonLabel,
  formatConflictTimestamp,
} from './syncConflictView';

interface SyncConflictsCardProps {
  conflicts: SyncConflictItem[];
  busy: boolean;
  onKeepLocal: (conflict: SyncConflictItem) => void;
  onUseServer: (conflict: SyncConflictItem) => void;
  onBulkResolve: (strategy: 'keep-local' | 'use-server') => void;
}

function conflictKey(conflict: SyncConflictItem): string {
  return `${conflict.entityType}:${conflict.entityId}`;
}

export function SyncConflictsCard({
  conflicts,
  busy,
  onKeepLocal,
  onUseServer,
  onBulkResolve,
}: SyncConflictsCardProps) {
  const { t, intlLocale } = useI18n();
  const [expandedKey, setExpandedKey] = useState<string | null>(() => (conflicts[0] ? conflictKey(conflicts[0]) : null));
  const [pendingBulk, setPendingBulk] = useState<'keep-local' | 'use-server' | null>(null);

  if (conflicts.length === 0) return null;

  const activeExpandedKey = expandedKey !== null && conflicts.some((item) => conflictKey(item) === expandedKey)
    ? expandedKey
    : (expandedKey === '' ? '' : conflictKey(conflicts[0]!));

  const keepableCount = conflicts.filter((item) => item.canKeepLocal).length;
  const headingLabel = conflicts.length === 1
    ? t('settings.sync.conflicts.titleSingle')
    : t('settings.sync.conflicts.title', { count: conflicts.length });

  return (
    <section
      id="sync-server-conflicts"
      aria-labelledby="sync-conflicts-heading"
      className="sync-conflicts-card"
    >
      <div className="sync-conflicts-header">
        <div className="sync-conflicts-title">
          <AlertTriangle size={16} aria-hidden="true" className="sync-conflicts-icon" />
          <h3 id="sync-conflicts-heading">{headingLabel}</h3>
        </div>
        <div className="sync-conflicts-bulk-actions">
          {keepableCount > 0 && (
            <button
              type="button"
              className={`${quietButton} sync-conflict-btn-compact`}
              disabled={busy}
              onClick={() => setPendingBulk('keep-local')}
            >
              {t('settings.sync.conflicts.keepAll')}
            </button>
          )}
          <button
            type="button"
            className={`${quietButton} sync-conflict-btn-compact`}
            disabled={busy}
            onClick={() => setPendingBulk('use-server')}
          >
            {t('settings.sync.conflicts.useAllServer')}
          </button>
        </div>
      </div>

      {pendingBulk && (
        <div className="sync-conflicts-confirm" role="region" aria-label={t('settings.sync.conflicts.confirmAction')}>
          <p className="sync-conflicts-confirm-text">
            {pendingBulk === 'keep-local'
              ? t('settings.sync.conflicts.confirmKeepAll', { count: keepableCount })
              : t('settings.sync.conflicts.confirmUseAllServer', { count: conflicts.length })}
          </p>
          <div className="sync-conflicts-confirm-actions">
            <button
              type="button"
              className={`${quietButton} sync-conflict-btn-compact`}
              disabled={busy}
              onClick={() => setPendingBulk(null)}
            >
              {t('app.cancel')}
            </button>
            <button
              type="button"
              className={`${pendingBulk === 'use-server' ? dangerButton : primaryButton} sync-conflict-btn-compact`}
              disabled={busy}
              onClick={() => {
                const strategy = pendingBulk;
                setPendingBulk(null);
                onBulkResolve(strategy);
              }}
            >
              {t('settings.sync.conflicts.confirmAction')}
            </button>
          </div>
        </div>
      )}

      <div className="sync-conflicts-list">
        {conflicts.map((conflict) => {
          const key = conflictKey(conflict);
          const expanded = activeExpandedKey === key;
          const title = conflictItemTitle(conflict, t);
          const entityLabel = conflictEntityLabel(conflict.entityType, t);
          const reasonLabel = conflictReasonLabel(conflict, t);
          const relativeTime = formatConflictTimestamp(conflict.updatedAt, intlLocale, t);
          const metaParts = [entityLabel, reasonLabel];
          if (relativeTime) metaParts.push(relativeTime);
          if (conflict.entries.length > 1) {
            metaParts.push(t('settings.sync.conflicts.queuedEdits', { count: conflict.entries.length }));
          }
          const serverActionLabel = !conflict.canKeepLocal && !conflict.remoteChange
            ? t('settings.sync.conflicts.dismiss')
            : t('settings.sync.conflicts.useServer');

          if (!expanded) {
            return (
              <div key={key} className="sync-conflict-row sync-conflict-row-collapsed" data-conflict-key={key}>
                <button
                  type="button"
                  className="sync-conflict-summary-toggle"
                  aria-expanded={false}
                  onClick={() => setExpandedKey(key)}
                >
                  <ChevronRight size={15} aria-hidden="true" className="sync-conflict-chevron" />
                  <span className="sync-conflict-summary-text">
                    <span className="sync-conflict-item-title">{title}</span>
                    <span className="sync-conflict-item-meta">{metaParts.join(' · ')}</span>
                  </span>
                </button>
                <div className="sync-conflict-inline-actions">
                  {conflict.canKeepLocal && (
                    <button
                      type="button"
                      className={`${quietButton} sync-conflict-btn-compact`}
                      disabled={busy}
                      onClick={() => onKeepLocal(conflict)}
                    >
                      {t('settings.sync.conflicts.keepLocal')}
                    </button>
                  )}
                  <button
                    type="button"
                    className={`${quietButton} sync-conflict-btn-compact`}
                    disabled={busy}
                    onClick={() => onUseServer(conflict)}
                  >
                    {serverActionLabel}
                  </button>
                </div>
              </div>
            );
          }

          const { fields, localUpdatedAt, serverUpdatedAt } = buildConflictDiffs(conflict, intlLocale, t);
          const localTime = formatConflictTimestamp(localUpdatedAt, intlLocale, t);
          const serverTime = formatConflictTimestamp(serverUpdatedAt, intlLocale, t);

          return (
            <div key={key} className="sync-conflict-row sync-conflict-row-expanded" data-conflict-key={key}>
              <button
                type="button"
                className="sync-conflict-summary-toggle"
                aria-expanded={true}
                onClick={() => setExpandedKey('')}
              >
                <ChevronDown size={15} aria-hidden="true" className="sync-conflict-chevron" />
                <span className="sync-conflict-summary-text">
                  <span className="sync-conflict-item-title">{title}</span>
                  <span className="sync-conflict-item-meta">{metaParts.join(' · ')}</span>
                </span>
              </button>

              <div className="sync-conflict-compare">
                <div className="sync-conflict-pane">
                  <div className="sync-conflict-pane-header">
                    <span className="sync-conflict-pane-title">{t('settings.sync.conflicts.thisDevice')}</span>
                    {localTime && <span className="sync-conflict-pane-time">{t('settings.sync.conflicts.updatedAt', { time: localTime })}</span>}
                  </div>
                  <dl className="sync-conflict-fields">
                    {fields.map((field) => (
                      <div key={field.key}>
                        <dt>{field.label}</dt>
                        <dd>{field.localValue}</dd>
                      </div>
                    ))}
                  </dl>
                </div>

                <div className="sync-conflict-pane">
                  <div className="sync-conflict-pane-header">
                    <span className="sync-conflict-pane-title">{t('settings.sync.conflicts.serverVersion')}</span>
                    {serverTime && <span className="sync-conflict-pane-time">{t('settings.sync.conflicts.updatedAt', { time: serverTime })}</span>}
                  </div>
                  <dl className="sync-conflict-fields">
                    {fields.map((field) => (
                      <div key={field.key}>
                        <dt>{field.label}</dt>
                        <dd>{field.serverValue}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              </div>

              <div className="sync-conflict-actions">
                {conflict.canKeepLocal && (
                  <button
                    type="button"
                    className={primaryButton}
                    disabled={busy}
                    onClick={() => onKeepLocal(conflict)}
                  >
                    {t('settings.sync.conflicts.keepLocal')}
                  </button>
                )}
                <button
                  type="button"
                  className={conflict.canKeepLocal ? quietButton : primaryButton}
                  disabled={busy}
                  onClick={() => onUseServer(conflict)}
                >
                  {serverActionLabel}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
