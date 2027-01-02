import Dexie from 'dexie';
import { v5 as uuid5 } from 'uuid';
import { t } from '../i18n';
import { ApiError, apiClient, isExplicitRevocation, type ApiClient } from '../lib/apiClient';
import { clampUserError, formatNetworkOrUserError, formatUserError } from '../lib/formatUserError';
import { NetworkGuardError } from '../lib/networkGuard';
import { createHttpSyncRestriction, createWsSyncRestriction, isCloudRestrictionHttpStatus, type CloudSyncRestriction } from '../lib/serverActionError';
import { clearNativeSession, enqueueNativeOutboxFlush, isAndroidCapacitor } from '../native/androidBridge';
import type {
  SyncChange, SyncEntities, SyncEntityType, SyncPullResponse, VersionedEntity,
} from '../types/domain';
import { getDb, type DailyOSDB, type OutboxEntry } from './db';
import { LOCAL_USER_ID } from './localWorkspace';
import { createLocalSafetyBackup } from './safetyBackup';
import { decodeEntity, encodeEntity, wireEntityTypes, withTaskWireDefaults } from './syncWire';
import { WebSocketClient, type SyncSocketEvent, type WebSocketConnectionState } from './webSocketClient';
import { isDemoMode } from '../demo/demoMode';

export { WebSocketClient, type SyncSocketEvent, type WebSocketConnectionState } from './webSocketClient';

export type SocketHealthState = WebSocketConnectionState;

export interface SyncHealth {
  socketConnected: boolean;
  socketState: SocketHealthState;
  syncing: boolean;
  lastSyncedAt: string | null;
  retryAt: number | null;
  retryCount: number;
  lastError: string | null;
  lastErrorAt: string | null;
}

const INITIAL_SYNC_HEALTH: SyncHealth = {
  socketConnected: false,
  socketState: 'disconnected',
  syncing: false,
  lastSyncedAt: null,
  retryAt: null,
  retryCount: 0,
  lastError: null,
  lastErrorAt: null,
};

type MutationInput<T extends SyncEntityType> = {
  clientMutationId?: string;
  entityType: T;
  entityId: string;
  baseVersion?: number | null;
} & ({ op: 'upsert'; payload: Partial<SyncEntities[T]> & { restore?: true } } | { op: 'delete'; payload?: null });

export interface SyncConflictTarget {
  entityType: SyncEntityType;
  entityId: string;
}

export type SyncConflictBulkAction = 'remote' | 'local' | 'dismiss';

interface PushResult {
  clientMutationId: string;
  status:
    | 'applied'
    | 'duplicate'
    | 'conflict'
    | 'rejected'
    | 'retry'
    | 'invalid_entity'
    | 'invalid_op'
    | 'not_found'
    | 'mutation_id_conflict'
    | 'invalid_payload';
  version?: number;
  change?: SyncChange;
  entity?: Record<string, unknown>;
  canonicalEntityId?: string;
  error?: string;
  reason?: string;
}

interface SyncEngineOptions {
  workspace?: string;
  db?: DailyOSDB;
  api?: ApiClient;
  debounceMs?: number;
  onEvent?: (event: SyncSocketEvent) => void;
  onError?: (error: unknown) => void;
  onRestriction?: (restriction: CloudSyncRestriction | null) => void;
  onSessionRevoked?: () => void;
}

const syncPath = '/api/v1/sync';
const batchSize = 50;

function entityKey(value: { entityType: SyncEntityType; entityId: string }): string {
  return JSON.stringify([value.entityType, value.entityId]);
}

function hasTagName(name: unknown): name is string {
  return typeof name === 'string' && name.trim().length > 0;
}

function isDirtyTagUpsert(entry: OutboxEntry): boolean {
  const payload = entry.payload as Partial<SyncEntities['tag']> | null;
  return entry.entityType === 'tag' && entry.op === 'upsert' && !hasTagName(payload?.name);
}

function isVersion(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function changeVersion(change: SyncChange): number {
  return change.op === 'upsert' ? change.payload.version : change.version;
}

function latestChange(first?: SyncChange, second?: SyncChange): SyncChange | undefined {
  if (!first) return second;
  return second && changeVersion(second) >= changeVersion(first) ? second : first;
}

function resolveChange(local: VersionedEntity | undefined, change: SyncChange): VersionedEntity | undefined {
  const version = changeVersion(change);
  if (local && local.version > version) return undefined;
  if (change.op === 'upsert') return withTaskWireDefaults(change.entityType, change.payload);
  if (local) return { ...local, version, deletedAt: change.deletedAt };
  return undefined;
}

function isResyncRequired(error: unknown): boolean {
  if (!(error instanceof ApiError) || error.status !== 410) return false;
  const body = error.body as { code?: string; detail?: string | { code?: string } } | undefined;
  return body?.code === 'resync_required' || body?.detail === 'resync_required' ||
    (typeof body?.detail === 'object' && body.detail?.code === 'resync_required');
}

function isAbortError(error: unknown): boolean {
  return error !== null && typeof error === 'object' && 'name' in error && error.name === 'AbortError';
}

function isRestrictionError(error: unknown): error is ApiError {
  return error instanceof ApiError && isCloudRestrictionHttpStatus(error.status) &&
    !isExplicitRevocation(error.status, error.body);
}

function formatSyncError(error: unknown): string {
  const networkMessage = formatNetworkOrUserError(error);
  if (networkMessage) return networkMessage;
  if (error instanceof ApiError) {
    return formatUserError(error.status, error.body);
  }
  if (error && typeof error === 'object' && 'body' in error) {
    const { status, body } = error as { status?: unknown; body: unknown };
    return formatUserError(typeof status === 'number' ? status : undefined, body);
  }
  return clampUserError(error instanceof Error && error.message ? error.message : t('error.network'));
}

function isRetryable(error: unknown): boolean {
  if (error instanceof NetworkGuardError) return error.retryable;
  if (isAbortError(error)) return false;
  return !(error instanceof ApiError) || error.status >= 500 || [408, 425, 429].includes(error.status);
}

function toWireMutation({ clientMutationId, entityType, entityId, op, baseVersion, payload, createdAt, recurrenceHandled, restore }: OutboxEntry) {
  const wirePayload = payload
    ? encodeEntity({
      ...payload,
      ...(recurrenceHandled ? { recurrenceHandled } : {}),
      ...(restore ? { restore } : {}),
    })
    : op === 'delete' ? {} : null;
  return {
    client_mutation_id: clientMutationId,
    entity_type: wireEntityTypes[entityType] ?? entityType,
    entity_id: entityId,
    op,
    base_version: baseVersion,
    payload: wirePayload,
    created_at: createdAt,
  };
}

export function canKeepLocalConflict(entry: Pick<OutboxEntry, 'status' | 'conflictReason' | 'op'>, finalOp: OutboxEntry['op'] = entry.op): boolean {
  if (entry.status !== 'conflict') return false;
  if (entry.conflictReason === 'focus_already_active' || entry.conflictReason === 'habit_already_checked_in') {
    return false;
  }
  if (entry.conflictReason === 'deleted' && finalOp === 'delete') return false;
  return true;
}

let nativeWork: Promise<void> = Promise.resolve();

export class SyncEngine {
  private readonly db: DailyOSDB;
  private readonly workspace?: string;
  private readonly api: ApiClient;
  private readonly debounceMs: number;
  private readonly socket: WebSocketClient;
  private readonly onEvent?: SyncEngineOptions['onEvent'];
  private readonly onError?: SyncEngineOptions['onError'];
  private readonly onRestriction?: SyncEngineOptions['onRestriction'];
  private readonly onSessionRevoked?: SyncEngineOptions['onSessionRevoked'];
  private restriction: CloudSyncRestriction | null = null;
  private readonly restrictionListeners = new Set<(restriction: CloudSyncRestriction | null) => void>();
  private rateLimitedUntil = 0;
  private readonly eventListeners = new Set<(event: SyncSocketEvent) => void>();
  private readonly connectionListeners = new Set<(connected: boolean) => void>();
  private readonly initialSyncListeners = new Set<() => void>();
  private readonly healthListeners = new Set<() => void>();
  private syncHealth: SyncHealth = INITIAL_SYNC_HEALTH;
  private activeFlights = 0;
  private initialSyncComplete = false;
  private socketConnected = false;
  private work: Promise<unknown> = Promise.resolve();
  private pushFlight?: Promise<void>;
  private pullFlight?: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private lifecycle?: AbortController;
  private unsubscribeBaseUrl?: () => void;
  private retryCount = 0;
  private backgroundRun?: Promise<void>;
  private runAgain = false;
  private periodicSync?: ReturnType<typeof setInterval>;
  private initialSnapshot = false;

  constructor(options: SyncEngineOptions = {}) {
    this.db = options.db ?? getDb();
    this.workspace = options.workspace;
    this.api = options.api ?? apiClient;
    this.debounceMs = options.debounceMs ?? 30;
    this.onEvent = options.onEvent;
    this.onError = options.onError;
    this.onRestriction = options.onRestriction;
    this.onSessionRevoked = options.onSessionRevoked;
    this.socket = new WebSocketClient({
      api: this.api, onEvent: this.handleEvent,
      onConnectionChange: this.handleConnectionChange,
      onStateChange: this.handleSocketStateChange,
      onRevoked: () => {
        this.onSessionRevoked?.();
      },
      onRestricted: (code, reason) => {
        this.pauseForRestriction(createWsSyncRestriction(code, reason, this.resolveSyncServerUrl()));
      },
    });
  }

  /** Start after authentication and stop on sign-out. Explicit pushes and pulls are also available. */
  start(options: { hydrateSnapshot?: boolean } = {}): void {
    if (this.lifecycle || !this.api.getAccessToken()) return;
    this.lifecycle = new AbortController();
    if (typeof this.api.subscribeBaseUrl === 'function') {
      this.unsubscribeBaseUrl = this.api.subscribeBaseUrl(() => {
        if (!this.lifecycle || this.restriction) return;
        this.socket.stop();
        if (globalThis.navigator?.onLine !== false && this.api.getAccessToken()) this.socket.start();
        this.syncNow();
        void this.syncNativeOutbox();
      });
    }
    this.initialSnapshot = options.hydrateSnapshot === true;
    globalThis.addEventListener?.('online', this.handleOnline);
    globalThis.addEventListener?.('offline', this.socket.stop);
    globalThis.addEventListener?.('focus', this.syncNow);
    globalThis.document?.addEventListener('visibilitychange', this.handleVisibilityChange);
    this.periodicSync = setInterval(() => {
      if (this.restriction === null && Date.now() >= this.rateLimitedUntil &&
          globalThis.document?.visibilityState === 'visible' && this.api.getAccessToken()) this.syncNow();
    }, 30_000);
    void this.prepareAtStartup();
    if (globalThis.navigator?.onLine !== false) {
      this.socket.start();
    }
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.lifecycle?.abort();
    this.lifecycle = undefined;
    this.unsubscribeBaseUrl?.();
    this.unsubscribeBaseUrl = undefined;
    clearInterval(this.periodicSync);
    this.periodicSync = undefined;
    this.runAgain = false;
    this.retryCount = 0;
    if (this.restriction !== null) {
      this.restriction = null;
      this.onRestriction?.(null);
      for (const listener of this.restrictionListeners) listener(null);
    }
    this.rateLimitedUntil = 0;
    globalThis.removeEventListener?.('online', this.handleOnline);
    globalThis.removeEventListener?.('offline', this.socket.stop);
    globalThis.removeEventListener?.('focus', this.syncNow);
    globalThis.document?.removeEventListener('visibilitychange', this.handleVisibilityChange);
    this.socket.stop();
    this.updateSyncHealth(INITIAL_SYNC_HEALTH);
  }

  syncNativeOutbox(): Promise<void> {
    if (!isAndroidCapacitor()) return Promise.resolve();
    const workspace = this.workspace ?? this.api.getWorkspaceKey();
    const operation = nativeWork.then(async () => {
      if (workspace !== this.api.getWorkspaceKey()) return;
      const sessionId = this.api.getSessionId();
      const userId = this.api.getUserId();
      const accessToken = this.api.getAccessToken();
      const refreshToken = this.api.getRefreshToken();
      if (!sessionId || !userId || !accessToken || !refreshToken) {
        await clearNativeSession();
        return;
      }
      const entries = await this.db.outbox.filter((entry) => !isDirtyTagUpsert(entry) &&
        entry.entityType !== 'userProfile' && entry.entityType !== 'userPreferences').toArray();
      const owned = await Promise.all(entries.map(async (entry) => {
        const entity = await this.db.entityTable(entry.entityType).get(entry.entityId);
        return entity && 'userId' in entity && entity.userId === userId;
      }));
      if (workspace !== this.api.getWorkspaceKey() || sessionId !== this.api.getSessionId()) return;
      await enqueueNativeOutboxFlush({
        baseUrl: this.api.resolveUrl('').href, accessToken, refreshToken, sessionId,
        mutations: entries.filter((_entry, index) => owned[index]).map((entry) => ({
          ...toWireMutation(entry), status: entry.status,
        })),
      });
    });
    nativeWork = operation.catch((error: unknown) => {
      console.error('DailyOS native outbox mirroring failed', error);
    });
    return nativeWork;
  }

  subscribeEvents(listener: (event: SyncSocketEvent) => void): () => void {
    this.eventListeners.add(listener);
    return () => this.eventListeners.delete(listener);
  }

  subscribeSocketStatus(listener: (connected: boolean) => void): () => void {
    this.connectionListeners.add(listener);
    listener(this.socketConnected);
    return () => this.connectionListeners.delete(listener);
  }

  getSyncHealth = (): SyncHealth => this.syncHealth;

  subscribeSyncHealth = (listener: () => void): (() => void) => {
    this.healthListeners.add(listener);
    return () => this.healthListeners.delete(listener);
  };

  private updateSyncHealth(patch: Partial<SyncHealth>): void {
    let changed = false;
    for (const key of Object.keys(patch) as (keyof SyncHealth)[]) {
      if (!Object.is(this.syncHealth[key], patch[key])) {
        changed = true;
        break;
      }
    }
    if (!changed) return;
    this.syncHealth = { ...this.syncHealth, ...patch };
    for (const listener of this.healthListeners) listener();
  }

  private beginFlight(): void {
    this.activeFlights += 1;
    if (this.activeFlights === 1) this.updateSyncHealth({ syncing: true });
  }

  private endFlight(): void {
    this.activeFlights = Math.max(0, this.activeFlights - 1);
    if (this.activeFlights === 0) this.updateSyncHealth({ syncing: false });
  }

  private recordSyncSuccess(): void {
    this.retryCount = 0;
    this.updateSyncHealth({
      lastSyncedAt: new Date().toISOString(),
      retryAt: null,
      retryCount: 0,
      lastError: null,
      lastErrorAt: null,
    });
  }

  private recordManualSyncError(error: unknown): void {
    if (isAbortError(error) || isRestrictionError(error)) return;
    this.updateSyncHealth({
      lastError: formatSyncError(error),
      lastErrorAt: new Date().toISOString(),
    });
  }

  getRestriction = (): CloudSyncRestriction | null => this.restriction;

  subscribeRestriction = (listener: (restriction: CloudSyncRestriction | null) => void): (() => void) => {
    this.restrictionListeners.add(listener);
    listener(this.restriction);
    return () => this.restrictionListeners.delete(listener);
  };

  reportHttpRestriction(error: ApiError): void {
    if (!isCloudRestrictionHttpStatus(error.status) || isExplicitRevocation(error.status, error.body)) return;
    this.pauseForRestriction(createHttpSyncRestriction(error, this.resolveSyncServerUrl()));
  }

  retryAfterRestriction(): void {
    if (this.restriction === null) return;
    this.restriction = null;
    this.rateLimitedUntil = 0;
    this.onRestriction?.(null);
    for (const listener of this.restrictionListeners) listener(null);
    if (this.lifecycle && globalThis.navigator?.onLine !== false) {
      this.periodicSync = setInterval(() => {
        if (this.restriction === null && Date.now() >= this.rateLimitedUntil &&
            globalThis.document?.visibilityState === 'visible' && this.api.getAccessToken()) this.syncNow();
      }, 30_000);
      this.socket.start();
      this.syncNow();
    }
  }

  private pauseForRestriction(restriction: CloudSyncRestriction): void {
    this.restriction = restriction;
    clearInterval(this.periodicSync);
    this.periodicSync = undefined;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.runAgain = false;
    this.retryCount = 0;
    this.socket.stop();
    this.updateSyncHealth({
      retryAt: null,
      retryCount: 0,
      lastError: null,
      lastErrorAt: null,
    });
    this.onRestriction?.(restriction);
    for (const listener of this.restrictionListeners) listener(restriction);
  }

  private resolveSyncServerUrl(): string | null {
    try { return this.api.resolveUrl('').href; } catch { return null; }
  }

  hasCompletedInitialSync = (): boolean => this.initialSyncComplete;

  subscribeInitialSync = (listener: () => void): (() => void) => {
    this.initialSyncListeners.add(listener);
    return () => this.initialSyncListeners.delete(listener);
  };

  private completeInitialSync(signal?: AbortSignal): void {
    signal?.throwIfAborted();
    if (this.initialSyncComplete) return;
    this.initialSyncComplete = true;
    for (const listener of this.initialSyncListeners) listener();
  }

  /** Inserts need complete business fields. Updates may send a patch. */
  async enqueueMutation<T extends SyncEntityType>(input: MutationInput<T>): Promise<string> {
    this.assertWorkspace();
    const table = this.db.entityTable(input.entityType);
    const localOnly = this.workspace === '' && !this.api.getAccessToken();
    const generateRecurrence = input.entityType === 'task' && input.op === 'upsert' &&
      (input.payload as Partial<SyncEntities['task']>).status === 'completed' &&
      (!this.api.getAccessToken() || globalThis.navigator?.onLine === false || !this.socketConnected || isDemoMode());
    const clientMutationId = input.clientMutationId ?? crypto.randomUUID();
    const tables = generateRecurrence ? [table, this.db.outbox, this.db.subtasks] : [table, this.db.outbox];
    await this.db.transaction('rw', tables, async () => {
      this.assertWorkspace();
      const queued = await this.db.outbox.where('clientMutationId').equals(clientMutationId).first();
      if (queued) {
        if (entityKey(queued) !== entityKey(input) || queued.op !== input.op) {
          throw new Error('Mutation ID already belongs to another operation');
        }
        return;
      }
      const existing = await table.get(input.entityId);
      if (localOnly && existing && 'userId' in existing && existing.userId && existing.userId !== LOCAL_USER_ID) {
        throw new Error('The record belongs to a different workspace');
      }
      const { id: _id, version: _version, deletedAt: _deletedAt, ...fields } = input.payload ?? {} as Partial<VersionedEntity>;
      let payload: OutboxEntry['payload'] = input.op === 'upsert' ? fields : null;
      if (input.entityType === 'tag' && payload) {
        const existingName = existing && 'name' in existing ? existing.name : undefined;
        const name = 'name' in payload ? payload.name : existingName;
        if (!hasTagName(name)) throw new Error('Tag name is required');
        payload = { ...payload, name };
      }
      const createdAt = new Date().toISOString();
      const baseVersion = input.baseVersion === undefined ? (existing?.version || null) : input.baseVersion;

      let recurrenceHandled: true | undefined;
      if (input.op === 'upsert') {
        const { restore: _restore, ...rowFields } = (payload ?? {}) as Record<string, unknown>;
        const row = {
          ...existing, ...rowFields, ...(localOnly ? { userId: LOCAL_USER_ID } : {}), id: input.entityId,
          version: localOnly ? 0 : existing?.version ?? 0, deletedAt: null,
          createdAt: existing?.createdAt ?? input.payload.createdAt ?? createdAt,
          updatedAt: createdAt,
        } as SyncEntities[T];
        await table.put(row);
        const previousTask = existing as SyncEntities['task'] | undefined;
        if (generateRecurrence && previousTask && !previousTask.deletedAt && previousTask.status !== 'completed') {
          if (await this.enqueueTaskOccurrence(row as SyncEntities['task'], createdAt)) recurrenceHandled = true;
        }
      } else if (existing) {
        await table.put({ ...existing, deletedAt: createdAt, updatedAt: createdAt });
      }
      await this.db.outbox.add({
        clientMutationId, entityType: input.entityType, entityId: input.entityId, op: input.op,
        baseVersion, payload, createdAt, status: 'pending', retryCount: 0,
        ...(recurrenceHandled && { recurrenceHandled }),
      });
    });
    if (!localOnly) {
      await this.syncNativeOutbox();
      if (this.api.getAccessToken()) this.schedule(this.debounceMs);
    }
    return clientMutationId;
  }

  private async enqueueTaskOccurrence(task: SyncEntities['task'], createdAt: string): Promise<boolean> {
    if (!task.rrule || Array.isArray(task.rrule) || !Object.keys(task.rrule).length) return false;
    // Keep the task/outbox transaction alive while the recurrence module loads.
    const { nextTaskOccurrence } = await Dexie.waitFor(import('../features/tasks/taskRecurrence'));
    const next = nextTaskOccurrence(task, task.completedAt ?? createdAt);
    if (!next) return false;
    const existing = await this.db.tasks.get(next.id) ??
      (next.legacyId ? await this.db.tasks.get(next.legacyId) : undefined);
    if (existing) return existing.userId === task.userId;

    await this.db.tasks.add({ ...next.payload, id: next.id, version: 0, deletedAt: null, createdAt, updatedAt: createdAt });
    const mutations: OutboxEntry[] = [{
      clientMutationId: crypto.randomUUID(), entityType: 'task', entityId: next.id, op: 'upsert',
      baseVersion: null, payload: next.payload, createdAt, status: 'pending', retryCount: 0,
    }];
    const subtasks = await this.db.subtasks.where('taskId').equals(task.id).toArray();
    for (const { id, userId, title, sortOrder, deletedAt } of subtasks) {
      if (deletedAt || userId !== task.userId) continue;
      const childId = uuid5(id.toLowerCase(), next.id);
      if (await this.db.subtasks.get(childId)) continue;
      const payload = { taskId: next.id, userId, title, sortOrder, isCompleted: false };
      await this.db.subtasks.add({ ...payload, id: childId, version: 0, deletedAt: null, createdAt, updatedAt: createdAt });
      mutations.push({
        clientMutationId: crypto.randomUUID(), entityType: 'subtask', entityId: childId, op: 'upsert',
        baseVersion: null, payload, createdAt, status: 'pending', retryCount: 0,
      });
    }
    // Send the child first for servers that rely on the deterministic ID without the completion flag.
    await this.db.outbox.bulkAdd(mutations);
    return true;
  }

  pushOutbox(): Promise<void> {
    return this.runPushOutbox(true);
  }

  pullDelta(): Promise<void> {
    return this.runPullDelta(true);
  }

  syncNow = (): void => {
    if (!this.lifecycle || !this.api.getAccessToken() || this.restriction !== null) return;
    this.schedule(this.debounceMs);
  };

  refreshSnapshot(): Promise<void> {
    return this.runRefreshSnapshot(true);
  }

  private runPushOutbox(manual: boolean): Promise<void> {
    if (!this.pushFlight) {
      this.beginFlight();
      this.pushFlight = this.exclusive((signal) => this.flush(signal)).finally(() => {
        this.pushFlight = undefined;
        this.endFlight();
      });
    }
    if (!manual) return this.pushFlight;
    return this.pushFlight.then(() => {
      if (!this.lifecycle?.signal.aborted) this.recordSyncSuccess();
    }, (error: unknown) => {
      this.recordManualSyncError(error);
      throw error;
    });
  }

  private runPullDelta(manual: boolean): Promise<void> {
    if (!this.pullFlight) {
      this.beginFlight();
      this.pullFlight = this.exclusive(async (signal) => {
        await this.pull(signal);
        if (!this.initialSnapshot) this.completeInitialSync(signal);
      }).finally(() => {
        this.pullFlight = undefined;
        this.endFlight();
      });
    }
    if (!manual) return this.pullFlight;
    return this.pullFlight.then(() => {
      if (!this.lifecycle?.signal.aborted) this.recordSyncSuccess();
    }, (error: unknown) => {
      this.recordManualSyncError(error);
      throw error;
    });
  }

  private runRefreshSnapshot(manual: boolean): Promise<void> {
    this.beginFlight();
    const operation = this.exclusive(async (signal) => {
      await this.pullSnapshot(signal);
      this.completeInitialSync(signal);
    }).finally(() => {
      this.endFlight();
    });
    if (!manual) return operation;
    return operation.then(() => {
      if (!this.lifecycle?.signal.aborted) this.recordSyncSuccess();
    }, (error: unknown) => {
      this.recordManualSyncError(error);
      throw error;
    });
  }

  private async pullSnapshot(signal?: AbortSignal): Promise<void> {
    const snapshot = await this.api.request<{ entities: Record<string, unknown[]>; latest_seq?: number; last_seq?: number }>(
      `${syncPath}/snapshot`, { cache: 'no-store', signal },
    );
    if (!snapshot?.entities || typeof snapshot.entities !== 'object') throw new Error('Invalid sync snapshot');
    const latestSeq = snapshot.last_seq ?? snapshot.latest_seq ?? 0;
    if (!isVersion(latestSeq)) throw new Error('Invalid sync snapshot cursor');
    const changes: SyncChange[] = [];
    for (const [entityName, rows] of Object.entries(snapshot.entities)) {
      const type = entityName.replace(/s$/, '').replace(/_([a-z])/g, (_match, letter: string) => letter.toUpperCase()) as SyncEntityType;
      if (!Object.hasOwn(this.db.entityTables, type) || !Array.isArray(rows)) continue;
      for (const row of rows) {
        const entity = decodeEntity(row) as VersionedEntity & { id?: string };
        if (typeof entity?.id === 'string' && isVersion(entity.version)) {
          changes.push({ entityType: type, entityId: entity.id, op: 'upsert', payload: entity as never });
        }
      }
    }
    signal?.throwIfAborted();
    await this.commitChanges({ lastSeq: latestSeq, changes }, true);
  }

  private assertWorkspace(): void {
    if (this.workspace !== undefined && this.workspace !== this.api.getWorkspaceKey()) {
      throw new DOMException('The active workspace changed', 'AbortError');
    }
  }

  private exclusive(action: (signal?: AbortSignal) => Promise<void>): Promise<void> {
    const signal = this.lifecycle?.signal;
    const run = () => {
      this.assertWorkspace();
      if (this.workspace === '' && !this.api.getAccessToken()) {
        throw new DOMException('Network requests are disabled in the local workspace', 'InvalidStateError');
      }
      signal?.throwIfAborted();
      return action(signal);
    };
    const operation = this.work.then(() => {
      const locks = globalThis.navigator?.locks;
      return locks ? locks.request(`dailyos-sync:${this.db.name}`, { signal }, run) : run();
    });
    this.work = operation.catch(() => undefined);
    return operation;
  }

  private async flush(signal?: AbortSignal): Promise<void> {
    await this.purgeDirtyTags();
    for (;;) {
      // A successor needs the server version of its predecessor before its first send.
      const heads = new Map<string, OutboxEntry>();
      await this.db.outbox.each((entry) => {
        const key = entityKey(entry);
        if (!heads.has(key)) heads.set(key, entry);
      });
      const batch = [...heads.values()].filter((entry) => entry.status === 'pending').slice(0, batchSize);
      if (batch.length === 0) return;

      const accountEntry = batch.find((entry) => entry.entityType === 'userProfile' || entry.entityType === 'userPreferences');
      if (accountEntry) {
        await this.flushAccountRecord(accountEntry, signal);
        continue;
      }

      let results: PushResult[];
      try {
        const mutations = batch.map(toWireMutation);
        const response = await this.api.request<{ results: PushResult[] }>(`${syncPath}/push`, {
          method: 'POST', json: { mutations }, signal, cache: 'no-store',
        });
        if (!Array.isArray(response?.results)) throw new Error('Sync push response must include results');
        results = response.results.map((result) => {
          const decoded = decodeEntity(result) as PushResult & { entity?: Record<string, unknown> };
          if (decoded.change || !decoded.entity || typeof decoded.entity.id !== 'string') return decoded;
          const entityType = batch.find((entry) => entry.clientMutationId === decoded.clientMutationId)?.entityType;
          return entityType ? {
            ...decoded, change: {
              entityType, entityId: decoded.entity.id, op: 'upsert', payload: decoded.entity as never,
            } as SyncChange,
          } : decoded;
        });
      } catch (error) {
        if (error instanceof ApiError && error.status === 409 && Array.isArray((error.body as { results?: unknown } | null)?.results)) {
          results = (error.body as { results: PushResult[] }).results.map((result) => {
            const decoded = decodeEntity(result) as PushResult & { entity?: Record<string, unknown> };
            if (decoded.change || !decoded.entity || typeof decoded.entity.id !== 'string') return decoded;
            const entityType = batch.find((entry) => entry.clientMutationId === decoded.clientMutationId)?.entityType;
            return entityType ? {
              ...decoded, change: {
                entityType, entityId: decoded.entity.id, op: 'upsert', payload: decoded.entity as never,
              } as SyncChange,
            } : decoded;
          });
        } else {
          if (!signal?.aborted) await this.recordRetries(batch);
          throw error;
        }
      }

      signal?.throwIfAborted();
      const byId = new Map(results.map((result) => [result.clientMutationId, result]));
      let incomplete = false;
      await this.db.transaction('rw', [this.db.syncMeta, this.db.outbox, ...Object.values(this.db.entityTables)], async () => {
        for (const sent of batch) {
          const entry = await this.db.outbox.get(sent.queueId!);
          if (!entry || entry.status !== 'pending') continue;
          const result = byId.get(entry.clientMutationId);
          if (result?.change) this.validateChange(result.change,
            entry.entityType === 'tag' && result.change.entityId !== entry.entityId ? undefined : entry);
          if (result?.status === 'applied' || result?.status === 'duplicate') {
            const version = result.version ?? (result.change && changeVersion(result.change));
            if (isVersion(version)) {
              await this.acknowledge(entry, version, result.change);
              continue;
            }
          } else if (result?.status === 'rejected') {
            const authoritative = latestChange(entry.remoteChange, result.change);
            if (authoritative) await this.acknowledge(entry, changeVersion(authoritative), authoritative);
            else {
              await this.db.outbox.delete(entry.queueId!);
              // Replay server changes on the next pull to reconcile the optimistic edit.
              await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
            }
            continue;
          } else if (result && (result.status === 'conflict' ||
              ['invalid_entity', 'invalid_op', 'not_found', 'mutation_id_conflict', 'invalid_payload'].includes(result.status))) {
            const remoteChange = latestChange(entry.remoteChange, result.change);
            await this.db.outbox.update(entry.queueId!, {
              status: result.status === 'conflict' ? 'conflict' : 'failed',
              conflictVersion: result.version ?? (remoteChange && changeVersion(remoteChange)),
              conflictReason: result.reason ?? (result.status !== 'conflict' ? result.status : undefined),
              remoteChange,
              error: result.error,
            });
            continue;
          }
          incomplete = true;
          await this.db.outbox.update(entry.queueId!, { retryCount: entry.retryCount + 1 });
        }
      });
      if (incomplete) throw new Error('Sync push did not acknowledge every mutation');
    }
  }

  private async flushAccountRecord(entry: OutboxEntry, signal?: AbortSignal): Promise<void> {
    const table = this.db.entityTable(entry.entityType);
    const response = entry.entityType === 'userPreferences'
      ? await this.api.request<{ version?: number }>('/api/v1/preferences', { method: 'PATCH', signal, json: { prefs_json: entry.payload } })
      : await this.api.request<{ version?: number }>('/api/v1/me', { method: 'PATCH', signal, json: encodeEntity(entry.payload) });
    signal?.throwIfAborted();
    await this.db.transaction('rw', table, this.db.outbox, async () => {
      await this.acknowledge(entry, response?.version ?? 1);
    });
  }

  private async recordRetries(entries: OutboxEntry[]): Promise<void> {
    await this.db.transaction('rw', this.db.outbox, async () => {
      for (const sent of entries) {
        const current = await this.db.outbox.get(sent.queueId!);
        if (current?.status === 'pending') {
          await this.db.outbox.update(sent.queueId!, { retryCount: current.retryCount + 1 });
        }
      }
    });
  }

  private async acknowledge(entry: OutboxEntry, version: number, change?: SyncChange): Promise<void> {
    await this.db.outbox.delete(entry.queueId!);
    const next = await this.db.outbox.where('[entityType+entityId]').equals([entry.entityType, entry.entityId]).first();
    const table = this.db.entityTable(entry.entityType);
    // A pull may have already seen a version newer than the replayed acknowledgement.
    const authoritative = latestChange(entry.remoteChange, change);
    const canonicalId = entry.entityType === 'tag' && authoritative?.op === 'upsert'
      ? authoritative.payload.id : entry.entityId;
    if (canonicalId !== entry.entityId && authoritative?.op === 'upsert') {
      await this.db.tags.delete(entry.entityId);
      await this.db.tags.put(authoritative.payload as SyncEntities['tag']);
      const tasks = await this.db.tasks.toArray();
      for (const task of tasks) {
        if (!task.tagIds?.includes(entry.entityId)) continue;
        const tagIds = [...new Set(task.tagIds.map((id) => id === entry.entityId ? canonicalId : id))];
        await this.db.tasks.put({ ...task, tagIds });
      }
    } else if (authoritative && changeVersion(authoritative) >= version) {
      await this.applyChange(authoritative);
    }
    if (next) {
      await this.db.outbox.update(next.queueId!, { baseVersion: version, remoteChange: authoritative });
      const local = await table.get(entry.entityId);
      if (local && canonicalId === entry.entityId) {
        // Preserve later optimistic patches (including restore: true after delete) over the acknowledged server entity.
        const successors = await this.db.outbox.where('[entityType+entityId]')
          .equals([entry.entityType, entry.entityId]).toArray();
        let optimistic = (authoritative?.op === 'upsert'
          ? withTaskWireDefaults(entry.entityType, authoritative.payload)
          : { ...local, version }) as SyncEntities[typeof entry.entityType];
        for (const successor of successors) {
          if (successor.op === 'upsert' && successor.payload) {
            const { restore: _restore, ...successorFields } = successor.payload as Record<string, unknown>;
            optimistic = { ...optimistic, ...successorFields, deletedAt: null, version } as SyncEntities[typeof entry.entityType];
          } else if (successor.op === 'delete') {
            optimistic = { ...optimistic, deletedAt: successor.createdAt, version } as SyncEntities[typeof entry.entityType];
          }
        }
        await table.put(optimistic);
      }
    } else if (canonicalId === entry.entityId) {
      const local = await table.get(entry.entityId);
      if (local && local.version <= version && !authoritative) await table.put({ ...local, version });
    }
  }

  private async prepareAtStartup(): Promise<void> {
    try {
      await this.purgeDirtyTags();
      if (this.lifecycle && (isDemoMode() || globalThis.navigator?.onLine !== false)) this.schedule(0);
    } catch (error) {
      this.onError?.(error);
      if (this.lifecycle && (isDemoMode() || globalThis.navigator?.onLine !== false)) this.schedule(0);
    }
  }

  private async purgeDirtyTags(): Promise<void> {
    await this.db.transaction('rw', this.db.tags, this.db.outbox, this.db.syncMeta, async () => {
      const entriesToRemove = await this.db.outbox.filter((entry) =>
        entry.status === 'pending' && isDirtyTagUpsert(entry)).toArray();
      const removableIds = new Set(entriesToRemove.map((entry) => entry.entityId));
      await this.db.outbox.bulkDelete(entriesToRemove.map((entry) => entry.queueId!));
      const tagsToRemove = await this.db.tags.filter((tag) => !hasTagName(tag.name) && removableIds.has(tag.id)).primaryKeys();
      await this.db.tags.bulkDelete(tagsToRemove);
      if (entriesToRemove.length > 0 || tagsToRemove.length > 0) await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
    });
  }

  private async pull(signal?: AbortSignal): Promise<void> {
    let lastSeq = (await this.db.syncMeta.get('sync'))?.lastSeq ?? 0;
    if (lastSeq === 0) {
      await this.pullSnapshot(signal);
      return;
    }
    try {
      for (;;) {
        const page = await this.fetchPage(lastSeq, signal);
        signal?.throwIfAborted();
        await this.commitChanges(page, false);
        if (!page.hasMore) return;
        lastSeq = page.lastSeq;
      }
    } catch (error) {
      if (!isResyncRequired(error)) throw error;
      await this.pullSnapshot(signal);
      return;
    }
  }

  private async fetchPage(since: number, signal?: AbortSignal): Promise<SyncPullResponse> {
    const page = await this.api.request<SyncPullResponse & { last_seq?: number; latest_seq?: number; has_more?: boolean }>(
      `${syncPath}/pull?since_seq=${since}`, { signal, cache: 'no-store' },
    );
    const lastSeq = page?.lastSeq ?? page?.last_seq ?? page?.latest_seq;
    const hasMore = page?.hasMore ?? page?.has_more ?? false;
    if (!isVersion(lastSeq) || lastSeq < since || (hasMore && lastSeq === since) || !Array.isArray(page?.changes)) {
      throw new Error('Invalid sync pull cursor or changes');
    }
    const changes = page.changes.map((change) => decodeEntity(change) as SyncChange);
    for (const change of changes) this.validateChange(change);
    return { lastSeq, hasMore, changes };
  }

  private validateChange(change: SyncChange, expected?: OutboxEntry): void {
    if (!change || !Object.hasOwn(this.db.entityTables, change.entityType) || typeof change.entityId !== 'string' ||
        (expected && entityKey(change) !== entityKey(expected))) throw new Error('Invalid sync entity');
    if (change.op === 'upsert' && change.payload?.id === change.entityId && isVersion(change.payload.version)) return;
    if (change.op === 'delete' && isVersion(change.version) && typeof change.deletedAt === 'string') return;
    throw new Error('Invalid sync change');
  }

  private async commitChanges(page: SyncPullResponse, snapshot: boolean): Promise<void> {
    if (snapshot) {
      const [entityCounts, outboxCount] = await Promise.all([
        Promise.all(Object.values(this.db.entityTables).map((table) => table.count())),
        this.db.outbox.count(),
      ]);
      if (entityCounts.some((count) => count > 0) || outboxCount > 0) {
        await createLocalSafetyBackup({ reason: 'pre-snapshot-reconcile', ownerUserId: this.api.getUserId() }, this.db);
      }
    }
    const touchedTables = snapshot
      ? Object.values(this.db.entityTables)
      : [...new Set(page.changes.map((change) => change.entityType))]
          .map((entityType) => this.db.entityTable(entityType));
    await this.db.transaction('rw', [this.db.syncMeta, this.db.outbox, ...touchedTables], async () => {
      if (!snapshot && ((await this.db.syncMeta.get('sync'))?.lastSeq ?? 0) > page.lastSeq) return;
      const protectedEntries = new Map<string, OutboxEntry[]>();
      await this.db.outbox.each((entry) => {
        if (entry.status !== 'pending' && entry.status !== 'conflict' && entry.status !== 'failed') return;
        const key = entityKey(entry);
        const entries = protectedEntries.get(key) ?? [];
        entries.push(entry);
        protectedEntries.set(key, entries);
      });
      if (snapshot) {
        for (const entityType of Object.keys(this.db.entityTables) as SyncEntityType[]) {
          const table = this.db.entityTable(entityType);
          const rows = await table.toArray();
          await table.bulkDelete(rows.filter((entity) =>
            entity.version !== 0 && !protectedEntries.has(entityKey({ entityType, entityId: entity.id })))
            .map((entity) => entity.id));
        }
      }
      const updatedOutboxEntries = new Map<number, OutboxEntry>();
      const changesByTable = new Map<SyncEntityType, Map<string, SyncChange[]>>();
      for (const change of page.changes) {
        const key = entityKey(change);
        const entries = protectedEntries.get(key);
        if (entries?.length) {
          for (const entry of entries) {
            const remoteChange = latestChange(entry.remoteChange, change);
            if (remoteChange !== entry.remoteChange) {
              entry.remoteChange = remoteChange;
              updatedOutboxEntries.set(entry.queueId!, entry);
            }
          }
        } else {
          let byId = changesByTable.get(change.entityType);
          if (!byId) {
            byId = new Map();
            changesByTable.set(change.entityType, byId);
          }
          let entityChanges = byId.get(change.entityId);
          if (!entityChanges) {
            entityChanges = [];
            byId.set(change.entityId, entityChanges);
          }
          entityChanges.push(change);
        }
      }
      for (const entry of updatedOutboxEntries.values()) {
        const nextVersion = entry.remoteChange ? changeVersion(entry.remoteChange) : undefined;
        await this.db.outbox.update(entry.queueId!, {
          remoteChange: entry.remoteChange,
          ...(entry.status === 'conflict' && nextVersion !== undefined &&
            (entry.conflictVersion === undefined || nextVersion > entry.conflictVersion)
            ? { conflictVersion: nextVersion }
            : {}),
        });
      }
      for (const [entityType, byId] of changesByTable) {
        const table = this.db.entityTable(entityType);
        const ids = [...byId.keys()];
        const existingRows = await table.bulkGet(ids);
        const recordsToPut: SyncEntities[SyncEntityType][] = [];
        for (let index = 0; index < ids.length; index += 1) {
          const entityChanges = byId.get(ids[index]!)!;
          let current: VersionedEntity | undefined = existingRows[index];
          let dirty = false;
          for (const change of entityChanges) {
            if (current?.version === 0) break;
            const next = resolveChange(current, change);
            if (next) {
              current = next;
              dirty = true;
            }
          }
          if (dirty && current) {
            recordsToPut.push(current as SyncEntities[SyncEntityType]);
          }
        }
        if (recordsToPut.length > 0) {
          await table.bulkPut(recordsToPut);
        }
      }
      await this.db.syncMeta.put({ id: 'sync', lastSeq: page.lastSeq });
    });
  }

  /** Accept the server state for a conflicted/failed entity and clear all blocked outbox rows. */
  async acceptRemoteConflict(target: SyncConflictTarget): Promise<void> {
    this.assertWorkspace();
    const table = this.db.entityTable(target.entityType);
    let needsPull = false;
    await this.db.transaction('rw', [table, this.db.outbox, this.db.syncMeta], async () => {
      this.assertWorkspace();
      const entries = (await this.db.outbox.where('[entityType+entityId]')
        .equals([target.entityType, target.entityId]).toArray())
        .sort((a, b) => (a.queueId ?? 0) - (b.queueId ?? 0));
      const blocked = entries.find((entry) => entry.status === 'conflict' || entry.status === 'failed');
      if (!blocked) return;

      let remote: SyncChange | undefined;
      for (const entry of entries) {
        remote = latestChange(remote, entry.remoteChange);
      }

      await this.db.outbox.bulkDelete(entries.map((entry) => entry.queueId!));
      const local = await table.get(target.entityId);

      if (remote) {
        if (remote.op === 'upsert') {
          await table.put(withTaskWireDefaults(target.entityType, remote.payload) as SyncEntities[typeof target.entityType]);
        } else if (local) {
          await table.put({ ...local, version: remote.version, deletedAt: remote.deletedAt });
        }
      } else if (blocked.conflictReason === 'missing' || blocked.conflictReason === 'not_found' || local?.version === 0) {
        await table.delete(target.entityId);
      } else {
        needsPull = true;
        await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
      }
    });
    await this.syncNativeOutbox();
    if (needsPull && this.api.getAccessToken()) {
      if (globalThis.navigator?.onLine !== false) {
        await this.pullDelta();
      } else {
        this.schedule(this.debounceMs);
      }
    }
  }

  /** Coalesce local edits for a conflicted entity, rebase onto the server version with a new mutation ID, and re-enqueue. */
  async keepLocalConflict(target: SyncConflictTarget): Promise<string | null> {
    this.assertWorkspace();
    const table = this.db.entityTable(target.entityType);
    let nextMutationId: string | null = null;
    await this.db.transaction('rw', [table, this.db.outbox], async () => {
      this.assertWorkspace();
      const entries = (await this.db.outbox.where('[entityType+entityId]')
        .equals([target.entityType, target.entityId]).toArray())
        .sort((a, b) => (a.queueId ?? 0) - (b.queueId ?? 0));
      const blocked = entries.find((entry) => entry.status === 'conflict' || entry.status === 'failed');
      if (!blocked) return;

      const lastEntry = entries.at(-1)!;
      const finalOp = lastEntry.op;
      if (!canKeepLocalConflict(blocked, finalOp)) {
        throw new Error(`Conflict reason "${blocked.conflictReason ?? blocked.status}" cannot be rebased locally`);
      }

      let remote: SyncChange | undefined;
      let recurrenceHandled: true | undefined;
      let mergedFields: Record<string, unknown> = {};
      for (const entry of entries) {
        remote = latestChange(remote, entry.remoteChange);
        if (entry.recurrenceHandled) recurrenceHandled = true;
        if (entry.op === 'upsert' && entry.payload) {
          const { id: _id, version: _version, deletedAt: _deletedAt, ...fields } = entry.payload as Partial<VersionedEntity> & Record<string, unknown>;
          mergedFields = { ...mergedFields, ...fields };
        }
      }

      const local = await table.get(target.entityId);
      const isMissing = blocked.conflictReason === 'missing';
      const isDeleted = blocked.conflictReason === 'deleted';
      const serverVersion = remote ? changeVersion(remote) : blocked.conflictVersion;
      const baseVersion = isMissing ? null : (serverVersion ?? blocked.baseVersion ?? null);
      const restore: true | undefined = isDeleted && finalOp === 'upsert' ? true : undefined;

      let payload: OutboxEntry['payload'] = null;
      if (finalOp === 'upsert') {
        if ((isMissing || isDeleted) && local) {
          const { id: _id, version: _version, deletedAt: _deletedAt, createdAt: _createdAt, updatedAt: _updatedAt, ...localFields } =
            local as unknown as Record<string, unknown>;
          payload = { ...localFields, ...mergedFields } as OutboxEntry['payload'];
        } else {
          payload = mergedFields as OutboxEntry['payload'];
        }
      }

      const createdAt = new Date().toISOString();
      nextMutationId = crypto.randomUUID();
      await this.db.outbox.bulkDelete(entries.map((entry) => entry.queueId!));
      await this.db.outbox.add({
        clientMutationId: nextMutationId,
        entityType: target.entityType,
        entityId: target.entityId,
        op: finalOp,
        baseVersion,
        payload,
        createdAt,
        status: 'pending',
        retryCount: 0,
        ...(restore ? { restore } : {}),
        ...(recurrenceHandled ? { recurrenceHandled } : {}),
      });

      if (local) {
        if (finalOp === 'upsert') {
          await table.put({
            ...local,
            ...(payload ?? {}),
            id: target.entityId,
            version: baseVersion ?? 0,
            deletedAt: null,
            updatedAt: createdAt,
          } as SyncEntities[typeof target.entityType]);
        } else {
          await table.put({
            ...local,
            version: baseVersion ?? local.version,
            deletedAt: local.deletedAt ?? createdAt,
            updatedAt: createdAt,
          });
        }
      }
    });

    if (nextMutationId) {
      await this.syncNativeOutbox();
      if (this.api.getAccessToken()) this.schedule(this.debounceMs);
    }
    return nextMutationId;
  }

  /** Dismiss a terminal failed or non-rebaseable conflict outbox entry and clean up or refresh local state. */
  async dismissConflict(target: SyncConflictTarget): Promise<void> {
    this.assertWorkspace();
    const table = this.db.entityTable(target.entityType);
    let needsPull = false;
    await this.db.transaction('rw', [table, this.db.outbox, this.db.syncMeta], async () => {
      this.assertWorkspace();
      const entries = (await this.db.outbox.where('[entityType+entityId]')
        .equals([target.entityType, target.entityId]).toArray())
        .sort((a, b) => (a.queueId ?? 0) - (b.queueId ?? 0));
      const blocked = entries.find((entry) => entry.status === 'conflict' || entry.status === 'failed');
      if (!blocked) return;

      let remote: SyncChange | undefined;
      for (const entry of entries) {
        remote = latestChange(remote, entry.remoteChange);
      }

      await this.db.outbox.bulkDelete(entries.map((entry) => entry.queueId!));
      const local = await table.get(target.entityId);

      if (remote) {
        if (remote.op === 'upsert') {
          await table.put(withTaskWireDefaults(target.entityType, remote.payload) as SyncEntities[typeof target.entityType]);
        } else if (local) {
          await table.put({ ...local, version: remote.version, deletedAt: remote.deletedAt });
        }
      } else if (blocked.conflictReason === 'not_found' || blocked.conflictReason === 'missing' || local?.version === 0) {
        await table.delete(target.entityId);
      } else if (local) {
        needsPull = true;
        await this.db.syncMeta.put({ id: 'sync', lastSeq: 0 });
      }
    });
    await this.syncNativeOutbox();
    if (needsPull && this.api.getAccessToken()) {
      if (globalThis.navigator?.onLine !== false) {
        await this.pullDelta();
      } else {
        this.schedule(this.debounceMs);
      }
    }
  }

  /** Resolve all conflicted/failed entities in the outbox using the requested bulk strategy. */
  async resolveAllConflicts(action: SyncConflictBulkAction): Promise<number> {
    this.assertWorkspace();
    const allEntries = await this.db.outbox.toArray();
    const grouped = new Map<string, OutboxEntry[]>();
    for (const entry of allEntries) {
      const key = entityKey(entry);
      const list = grouped.get(key) ?? [];
      list.push(entry);
      grouped.set(key, list);
    }

    let resolved = 0;
    for (const entries of grouped.values()) {
      entries.sort((a, b) => (a.queueId ?? 0) - (b.queueId ?? 0));
      const blocked = entries.find((entry) => entry.status === 'conflict' || entry.status === 'failed');
      if (!blocked) continue;
      const target: SyncConflictTarget = { entityType: blocked.entityType, entityId: blocked.entityId };
      const finalOp = entries.at(-1)!.op;

      if (action === 'remote') {
        if (blocked.status === 'failed') await this.dismissConflict(target);
        else await this.acceptRemoteConflict(target);
        resolved += 1;
      } else if (action === 'local') {
        if (canKeepLocalConflict(blocked, finalOp)) {
          await this.keepLocalConflict(target);
          resolved += 1;
        }
      } else if (action === 'dismiss') {
        await this.dismissConflict(target);
        resolved += 1;
      }
    }
    return resolved;
  }

  private async applyChange(change: SyncChange): Promise<void> {
    const table = this.db.entityTable(change.entityType);
    const local = await table.get(change.entityId);
    const next = resolveChange(local, change);
    if (next) await table.put(next as SyncEntities[typeof change.entityType]);
  }

  private handleOnline = (): void => {
    if (globalThis.navigator?.onLine === false || !this.api.getAccessToken() || this.restriction !== null ||
        Date.now() < this.rateLimitedUntil) return;
    this.socket.start();
    this.syncNow();
  };

  private handleVisibilityChange = (): void => {
    if (globalThis.document?.visibilityState === 'visible' && Date.now() >= this.rateLimitedUntil) this.syncNow();
  };

  private handleEvent = (event: SyncSocketEvent): void => {
    if (event.type === 'sync_available') {
      void this.applyInlineChanges(event).then((applied) => {
        if (!applied) this.syncNow();
      }).catch((error: unknown) => {
        this.onError?.(error);
        this.syncNow();
      });
    } else if (event.type === 'preferences_updated' || event.type === 'focus_state_changed') {
      this.syncNow();
    }
    this.onEvent?.(event);
    for (const listener of this.eventListeners) listener(event);
  };

  private async applyInlineChanges(event: SyncSocketEvent): Promise<boolean> {
    const body = (event.payload ?? event.data) as { latest_seq?: unknown; changes?: unknown } | undefined;
    if (!body || !isVersion(body.latest_seq) || !Array.isArray(body.changes)) return false;
    const latestSeq = body.latest_seq;
    const changes = body.changes.map((value) => {
      if (!value || typeof value !== 'object') throw new Error('Invalid inline sync change');
      const decoded = decodeEntity(value) as SyncChange & { seq?: unknown };
      this.validateChange(decoded);
      if (!isVersion(decoded.seq)) throw new Error('Invalid inline sync sequence');
      return decoded as SyncChange & { seq: number };
    });
    for (let index = 1; index < changes.length; index += 1) {
      if (changes[index]!.seq !== changes[index - 1]!.seq! + 1) return false;
    }
    const localLastSeq = (await this.db.syncMeta.get('sync'))?.lastSeq ?? 0;
    if (changes.length > 0 && changes[0]!.seq! > localLastSeq + 1) return false;
    const pageChanges = changes.filter((change) => change.seq! > localLastSeq);
    if (pageChanges.length > 0 && pageChanges[0]!.seq! !== localLastSeq + 1) return false;
    if (latestSeq > localLastSeq && (pageChanges.length === 0 || pageChanges.at(-1)!.seq !== latestSeq)) return false;
    if (latestSeq < localLastSeq || (changes.length > 0 && changes.at(-1)!.seq! > latestSeq)) return false;
    await this.exclusive(async () => {
      await this.commitChanges({ lastSeq: latestSeq, changes: pageChanges }, false);
    });
    return true;
  }

  private handleSocketStateChange = (socketState: SocketHealthState): void => {
    this.updateSyncHealth({ socketState, socketConnected: socketState === 'connected' });
  };

  private handleConnectionChange = (connected: boolean): void => {
    this.socketConnected = connected;
    this.updateSyncHealth({ socketConnected: connected });
    if (connected && this.restriction === null) this.syncNow();
    for (const listener of this.connectionListeners) listener(connected);
  };

  private schedule(delay: number): void {
    if (this.restriction !== null) return;
    if (this.rateLimitedUntil > Date.now()) delay = Math.max(delay, this.rateLimitedUntil - Date.now());
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = undefined;
      if (this.restriction !== null) return;
      if ((!isDemoMode() && globalThis.navigator?.onLine === false) || !this.api.getAccessToken()) return;
      if (this.backgroundRun) {
        this.runAgain = true;
        return;
      }
      this.backgroundRun = this.synchronize().finally(() => {
        this.backgroundRun = undefined;
        if (this.runAgain) {
          this.runAgain = false;
          this.schedule(this.debounceMs);
        }
      });
    }, delay);
  }

  private async synchronize(): Promise<void> {
    const signal = this.lifecycle?.signal;
    const errors: unknown[] = [];
    this.beginFlight();
    try {
      if (this.initialSnapshot) {
        try {
          await this.runRefreshSnapshot(false);
          this.initialSnapshot = false;
        } catch (error) { errors.push(error); }
      }
      if (!this.initialSnapshot) {
        try { await this.runPushOutbox(false); } catch (error) { errors.push(error); }
        try { await this.runPullDelta(false); } catch (error) { errors.push(error); }
      }
      if (signal?.aborted) return;
      const restrictionError = errors.find(isRestrictionError);
      if (restrictionError) {
        for (const error of errors) this.onError?.(error);
        this.pauseForRestriction(createHttpSyncRestriction(restrictionError, this.resolveSyncServerUrl()));
        return;
      }
      if (errors.length === 0) {
        if (this.restriction !== null) {
          this.restriction = null;
          this.onRestriction?.(null);
          for (const listener of this.restrictionListeners) listener(null);
        }
        this.recordSyncSuccess();
        return;
      }
      let retry = false;
      for (const error of errors) {
        this.onError?.(error);
        if (isRetryable(error)) retry = true;
      }
      const nonAbortError = errors.find((error) => !isAbortError(error));
      const errorPatch: Partial<SyncHealth> = nonAbortError !== undefined
        ? { lastError: formatSyncError(nonAbortError), lastErrorAt: new Date().toISOString() }
        : {};
      if (!retry) {
        this.retryCount = 0;
        this.updateSyncHealth({ ...errorPatch, retryAt: null, retryCount: 0 });
      } else if (this.timer === undefined) {
        const backoff = Math.min(30_000, 1000 * 2 ** Math.min(this.retryCount++, 5));
        const rateLimit = errors.find((error): error is ApiError => error instanceof ApiError &&
          error.status === 429 && typeof error.retryAfterMs === 'number');
        let delay = backoff;
        if (rateLimit && rateLimit.retryAfterMs! > 0) {
          this.rateLimitedUntil = Math.max(this.rateLimitedUntil, Date.now() + rateLimit.retryAfterMs!);
          delay = Math.max(backoff, rateLimit.retryAfterMs!);
        }
        this.schedule(delay);
        this.updateSyncHealth({ ...errorPatch, retryAt: Date.now() + delay, retryCount: this.retryCount });
      } else if (Object.keys(errorPatch).length > 0) {
        this.updateSyncHealth(errorPatch);
      }
    } finally {
      this.endFlight();
    }
  }
}

let sessionRevokedHandler: (() => void) | undefined;
let activeWorkspace: string | undefined;
let activeEngineDb: DailyOSDB | undefined;
let activeSyncEngine: SyncEngine | undefined;

export function setSessionRevokedHandler(handler: (() => void) | undefined): void {
  sessionRevokedHandler = handler;
}

export function getSyncEngine(): SyncEngine {
  const nextWorkspace = apiClient.getWorkspaceKey();
  const nextDb = getDb();
  if (activeSyncEngine && activeWorkspace === nextWorkspace && activeEngineDb === nextDb) {
    return activeSyncEngine;
  }
  activeSyncEngine?.stop();
  activeWorkspace = nextWorkspace;
  activeEngineDb = nextDb;
  activeSyncEngine = new SyncEngine({
    db: nextDb,
    workspace: nextWorkspace,
    onSessionRevoked: () => {
      if (apiClient.getWorkspaceKey() === nextWorkspace) sessionRevokedHandler?.();
    },
  });
  return activeSyncEngine;
}
