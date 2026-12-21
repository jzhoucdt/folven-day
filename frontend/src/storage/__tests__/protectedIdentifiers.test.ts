import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DailyOSDB, localWorkspaceDb, workspaceDatabaseName } from '../db';
import { habitCheckin } from '../../utils/viewData';

const frontendRoot = resolve(__dirname, '../../..');

describe('protected Category B identifiers (AGENTS.md Permanent Preservation List)', () => {
  it('preserves dailyos-safety-backups IndexedDB name', () => {
    const safetyBackupSource = readFileSync(resolve(frontendRoot, 'src/storage/safetyBackup.ts'), 'utf8');
    expect(safetyBackupSource).toContain("super('dailyos-safety-backups')");
  });

  it('preserves DailyOSDB workspace IndexedDB names', () => {
    const defaultDb = new DailyOSDB();
    expect(defaultDb.name).toBe('DailyOSDB');
    defaultDb.close();

    expect(localWorkspaceDb.name).toBe('DailyOSDB:signed-out');
    expect(workspaceDatabaseName('')).toBe('DailyOSDB:signed-out');
    expect(workspaceDatabaseName('acct-1')).toBe('DailyOSDB:acct-1');

    const dbSource = readFileSync(resolve(frontendRoot, 'src/storage/db.ts'), 'utf8');
    expect(dbSource).toContain("'DailyOSDB:demo'");
  });

  it('preserves deterministic dailyos:habit-checkin:{habit_id}:{checkin_date} UUID derivation', async () => {
    const habit = { id: 'habit-123' } as Parameters<typeof habitCheckin>[0];
    const date = '2026-04-12';
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(`dailyos:habit-checkin:${habit.id}:${date}`),
    );
    const bytes = new Uint8Array(digest).slice(0, 16);
    bytes[6] = (bytes[6]! & 0x0f) | 0x80;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
    const expected = `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;

    const result = await habitCheckin(habit, date, undefined);
    expect(result.id).toBe(expected);
  });

  it('preserves io.dailyos.app and desktop updater URL in Tauri and Capacitor configs', () => {
    const tauriConfig = JSON.parse(readFileSync(resolve(frontendRoot, 'src-tauri/tauri.conf.json'), 'utf8')) as {
      identifier: string;
      plugins: { updater: { endpoints: string[] } };
    };
    expect(tauriConfig.identifier).toBe('io.dailyos.app');
    expect(tauriConfig.plugins.updater.endpoints).toContain('https://dl.jzhou.zj.cn/dailyos/latest.json');

    const capacitorConfig = readFileSync(resolve(frontendRoot, 'capacitor.config.ts'), 'utf8');
    expect(capacitorConfig).toContain("appId: 'io.dailyos.app'");
  });
});
