import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendRoot = resolve(__dirname, '../..');
const guardScript = join(frontendRoot, 'scripts/check-pointer-cancellation.mjs');

describe('check-pointer-cancellation CI guard', () => {
  it('passes on the real frontend/src directory', () => {
    const output = execFileSync('node', [guardScript, join(frontendRoot, 'src')], { encoding: 'utf8' });
    expect(output).toContain('0 violations');
  });

  it('fails when an onMouseDown handler invokes dismissal or selection callbacks directly', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pointer-guard-bad-'));
    try {
      writeFileSync(
        join(dir, 'BadModal.tsx'),
        'export function BadModal({ onClose }: { onClose: () => void }) {\n  return <div onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }} />;\n}\n',
      );
      writeFileSync(
        join(dir, 'BadOption.tsx'),
        'export function BadOption({ select }: { select: () => void }) {\n  return <div onMouseDown={(e) => { e.preventDefault(); select(); }} />;\n}\n',
      );
      writeFileSync(
        join(dir, 'BadRefHandler.tsx'),
        'export function BadRefHandler({ onClose }: { onClose: () => void }) {\n  return <div onMouseDown={onClose} />;\n}\n',
      );

      const result = spawnSync('node', [guardScript, dir], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('BadModal.tsx:2');
      expect(result.stderr).toContain('BadOption.tsx:2');
      expect(result.stderr).toContain('BadRefHandler.tsx:2');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes when onMouseDown only calls preventDefault() or tracks ref state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pointer-guard-good-'));
    try {
      writeFileSync(
        join(dir, 'GoodOption.tsx'),
        'export function GoodOption({ select }: { select: () => void }) {\n  return <div onMouseDown={(e) => e.preventDefault()} onClick={select} />;\n}\n',
      );
      writeFileSync(
        join(dir, 'GoodDragGuard.tsx'),
        'export function GoodDragGuard({ pressed }: { pressed: { current: boolean } }) {\n  return <section onMouseDown={(e) => { pressed.current = !!(e.target as HTMLElement).closest("button"); }} />;\n}\n',
      );

      const result = spawnSync('node', [guardScript, dir], { encoding: 'utf8' });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('0 violations');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
