import type { SyncEntities, SyncEntityType } from '../types/domain';
import { getDb, type DailyOSDB } from './db';
import { LOCAL_USER_ID } from './localWorkspace';

type Entity = SyncEntities[SyncEntityType];
type BackupEntry = { type: SyncEntityType; entity: Entity };
export type BackupFormat = 'json' | 'csv';

const formatId = 'folven-day-workspace';
const csvHeader = 'entity,id,label,data';
const csvRow = /^"((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)","((?:[^"]|"")*)"$/;
const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
const invalidBackup = () => new TypeError('Invalid workspace backup');
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

const fields: Record<SyncEntityType, Readonly<Record<string, 'string' | 'number' | 'boolean' | 'object' | 'array'>>> = {
  userProfile: {},
  userPreferences: { theme: 'string', weekViewOpacity: 'number', defaultPomodoroMin: 'number' },
  project: { name: 'string', sortOrder: 'number', isFolder: 'boolean' },
  tag: { name: 'string', opacity: 'number', sortOrder: 'number' },
  task: { title: 'string', status: 'string', priority: 'number', isAllDay: 'boolean', tagIds: 'array', reminderOffsets: 'array', sortOrder: 'number' },
  subtask: { taskId: 'string', title: 'string', isCompleted: 'boolean', sortOrder: 'number' },
  taskComment: { taskId: 'string', content: 'string', kind: 'string' },
  attachment: { filename: 'string', mimeType: 'string', sha256: 'string', sizeBytes: 'number' },
  smartFilter: { name: 'string', query: 'object', sortOrder: 'number' },
  focusSession: { mode: 'string', status: 'string', actualSeconds: 'number', startedAt: 'string' },
  habit: { name: 'string', frequency: 'object', targetCount: 'number', sortOrder: 'number' },
  habitCheckin: { habitId: 'string', checkinDate: 'string', timezone: 'string', count: 'number' },
};

function validate(type: unknown, entity: unknown): BackupEntry {
  if (typeof type !== 'string' || !Object.hasOwn(fields, type) || !isRecord(entity) ||
      typeof entity.id !== 'string' || !entity.id || typeof entity.createdAt !== 'string' || typeof entity.updatedAt !== 'string' ||
      (entity.deletedAt !== null && typeof entity.deletedAt !== 'string')) throw invalidBackup();
  for (const [key, kind] of Object.entries(fields[type as SyncEntityType])) {
    const value = entity[key];
    if (kind === 'array' ? !Array.isArray(value) : kind === 'object' ? !isRecord(value) : typeof value !== kind) throw invalidBackup();
  }
  return { type: type as SyncEntityType, entity: entity as unknown as Entity };
}

export async function exportWorkspaceBackup(format: BackupFormat, source: DailyOSDB = getDb()): Promise<string> {
  const types = Object.keys(source.entityTables) as SyncEntityType[];
  const entries = await source.transaction('r', Object.values(source.entityTables), async () =>
    (await Promise.all(types.map(async (type) => (await source.entityTable(type).toArray())
      .filter((entity) => !entity.deletedAt).map((entity) => ({ type, entity }))))).flat());
  if (format === 'json') return JSON.stringify({ format: formatId, version: 1, entries }, null, 2);
  return [csvHeader, ...entries.map(({ type, entity }) => {
    const label = 'title' in entity ? entity.title : 'name' in entity ? entity.name : '';
    const safeLabel = label.replace(/[\r\n]+/g, ' ').replace(/^[=+\-@\t]/, "'$&");
    return [type, entity.id, safeLabel, JSON.stringify(entity)].map(quote).join(',');
  })].join('\r\n');
}

function parseBackup(content: string): BackupEntry[] {
  const text = content.replace(/^\uFEFF/, '').trim();
  if (text.startsWith('{')) {
    const backup: unknown = JSON.parse(text);
    if (!isRecord(backup) || backup.format !== formatId || backup.version !== 1 || !Array.isArray(backup.entries)) throw invalidBackup();
    return backup.entries.map((entry: unknown) => {
      if (!isRecord(entry)) throw invalidBackup();
      return validate(entry.type, entry.entity);
    });
  }
  const [header, ...lines] = text.split(/\r?\n/);
  if (header !== csvHeader) throw invalidBackup();
  return lines.map((line) => {
    const match = csvRow.exec(line);
    if (!match) throw invalidBackup();
    const [, type, id, , payload] = match.map((cell) => cell.replaceAll('""', '"'));
    const entry = validate(type, JSON.parse(payload!));
    if (entry.entity.id !== id) throw invalidBackup();
    return entry;
  });
}

export async function importLocalWorkspaceBackup(content: string, target: DailyOSDB = getDb()): Promise<number> {
  const entries = parseBackup(content);
  return target.transaction('rw', Object.values(target.entityTables), async () => {
    let count = 0;
    for (const { type, entity } of entries) {
      const table = target.entityTable(type);
      const id = type === 'userProfile' || type === 'userPreferences' ? LOCAL_USER_ID : entity.id;
      if (entity.deletedAt || await table.get(id)) continue;
      await table.add({ ...entity, id, userId: LOCAL_USER_ID, version: 0 });
      count++;
    }
    return count;
  });
}
