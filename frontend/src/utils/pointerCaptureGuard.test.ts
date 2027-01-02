// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const scriptPath = resolve(__dirname, '../../scripts/check-pointer-capture-viewport.mjs');
const tempDirs: string[] = [];

function makeTempFixture(srcFiles: Record<string, string>, html: string) {
  const dir = mkdtempSync(join(tmpdir(), 'folven-day-pointer-guard-'));
  tempDirs.push(dir);
  const srcDir = join(dir, 'src');
  const htmlPath = join(dir, 'index.html');
  mkdirSync(srcDir, { recursive: true });
  for (const [relPath, content] of Object.entries(srcFiles)) {
    const full = join(srcDir, relPath);
    mkdirSync(resolve(full, '..'), { recursive: true });
    writeFileSync(full, content, 'utf8');
  }
  writeFileSync(htmlPath, html, 'utf8');
  return { srcDir, htmlPath };
}

function runGuard(args: string[] = []) {
  try {
    const stdout = execFileSync(process.execPath, [scriptPath, ...args], { encoding: 'utf8', stdio: 'pipe' });
    return { status: 0, output: stdout };
  } catch (err) {
    const error = err as { status?: number; stdout?: string; stderr?: string };
    return { status: error.status ?? 1, output: `${error.stdout ?? ''}${error.stderr ?? ''}` };
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
});

describe('check-pointer-capture-viewport static guard', () => {
  it('passes on the repository frontend/src and frontend/index.html', () => {
    const result = runGuard();
    expect(result.status).toBe(0);
    expect(result.output).toContain('viewport-fit=cover verified');
  });

  it('fails when a raw setPointerCapture call is introduced outside utils/pointerCapture.ts', () => {
    const { srcDir, htmlPath } = makeTempFixture(
      {
        'utils/pointerCapture.ts': 'export function ok(el: Element, id: number) { el.setPointerCapture(id); }',
        'components/BadWidget.tsx': 'export function down(e: PointerEvent) { (e.currentTarget as Element).setPointerCapture(e.pointerId); }',
      },
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /></head></html>',
    );
    const result = runGuard(['--src', srcDir, '--html', htmlPath]);
    expect(result.status).toBe(1);
    expect(result.output).toContain('components/BadWidget.tsx:1');
    expect(result.output).toContain('setPointerCapture(');
  });

  it('fails when viewport-fit=cover is removed from index.html', () => {
    const { srcDir, htmlPath } = makeTempFixture(
      {
        'utils/pointerCapture.ts': 'export function ok(el: Element, id: number) { el.setPointerCapture(id); }',
      },
      '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1" /></head></html>',
    );
    const result = runGuard(['--src', srcDir, '--html', htmlPath]);
    expect(result.status).toBe(1);
    expect(result.output).toContain('viewport-fit=cover');
  });
});
