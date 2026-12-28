import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const frontendRoot = resolve(__dirname, '../..');
const indexCss = readFileSync(join(frontendRoot, 'src/index.css'), 'utf8');
const guardScript = join(frontendRoot, 'scripts/check-focus-outlines.mjs');

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16) / 255,
    parseInt(clean.slice(2, 4), 16) / 255,
    parseInt(clean.slice(4, 6), 16) / 255,
  ];
}

function relativeLuminance(hex: string): number {
  const toLinear = (c: number) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  const [r, g, b] = hexToRgb(hex);
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(a: string, b: string): number {
  const l1 = relativeLuminance(a);
  const l2 = relativeLuminance(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function extractThemeBlock(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = css.match(new RegExp(`${escaped}\\s*\\{([\\s\\S]*?)\\}`));
  const block = match?.[1];
  if (!block) throw new Error(`Missing CSS block for ${selector}`);
  return block;
}

function extractToken(block: string, name: string): string {
  const match = block.match(new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})\\s*;`));
  const value = match?.[1];
  if (!value) throw new Error(`Missing hex token ${name}`);
  return value;
}

describe('two-color focus ring tokens and CSS utilities', () => {
  it('defines light and dark --fv-focus-outer and --fv-focus-inner tokens with >=3:1 contrast', () => {
    const lightBlock = extractThemeBlock(indexCss, ':root');
    const darkBlock = extractThemeBlock(indexCss, ':root.dark, [data-theme="dark"]');

    const lightOuter = extractToken(lightBlock, '--fv-focus-outer');
    const lightInner = extractToken(lightBlock, '--fv-focus-inner');
    const darkOuter = extractToken(darkBlock, '--fv-focus-outer');
    const darkInner = extractToken(darkBlock, '--fv-focus-inner');

    // Outer vs inner contrast (WCAG 2.2 Technique C40)
    expect(contrastRatio(lightOuter, lightInner)).toBeGreaterThanOrEqual(3);
    expect(contrastRatio(darkOuter, darkInner)).toBeGreaterThanOrEqual(3);

    // Light theme outer ring against light surfaces, inner ring against dark backdrops
    for (const bg of ['#FFFFFF', '#F4F4F5', '#0F1012', '#1D1E22']) {
      expect(Math.max(contrastRatio(lightOuter, bg), contrastRatio(lightInner, bg))).toBeGreaterThanOrEqual(3);
      expect(Math.max(contrastRatio(darkOuter, bg), contrastRatio(darkInner, bg))).toBeGreaterThanOrEqual(3);
    }
  });

  it('defines .fv-focus-ring utility and forced-colors high-contrast rules in index.css', () => {
    expect(indexCss).toMatch(/\.fv-focus-ring:focus-visible\s*\{[\s\S]*outline:\s*2px solid var\(--fv-focus-outer\)/);
    expect(indexCss).toMatch(/\.fv-focus-ring:focus-visible\s*\{[\s\S]*box-shadow:\s*var\(--tw-shadow, 0 0 #0000\), 0 0 0 2px var\(--fv-focus-inner\)/);
    expect(indexCss).toMatch(/@media\s*\(forced-colors:\s*active\)\s*\{[\s\S]*outline:\s*2px solid Highlight/);
  });
});

describe('check-focus-outlines CI guard', () => {
  it('passes on the real frontend/src directory', () => {
    const output = execFileSync('node', [guardScript, join(frontendRoot, 'src')], { encoding: 'utf8' });
    expect(output).toContain('0 violations');
  });

  it('fails when a fixture introduces bare focus:outline-none without a focus-visible replacement', () => {
    const dir = mkdtempSync(join(tmpdir(), 'focus-guard-bad-tsx-'));
    try {
      writeFileSync(
        join(dir, 'BadButton.tsx'),
        'export function BadButton() { return <button className="px-2 focus:outline-none">Click</button>; }\n',
      );
      const result = spawnSync('node', [guardScript, dir], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('BadButton.tsx:1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('fails when a fixture introduces bare CSS outline: none outside :not(:focus-visible)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'focus-guard-bad-css-'));
    try {
      writeFileSync(join(dir, 'bad.css'), '.btn:focus { outline: none; }\n');
      const result = spawnSync('node', [guardScript, dir], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('bad.css:1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes when outline suppression is paired with fv-focus-ring or :not(:focus-visible)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'focus-guard-good-'));
    try {
      writeFileSync(
        join(dir, 'GoodButton.tsx'),
        'export function GoodButton() { return <button className="px-2 focus:outline-none fv-focus-ring">Click</button>; }\n',
      );
      writeFileSync(
        join(dir, 'good.css'),
        '.btn:focus-visible { outline: 2px solid var(--fv-focus-outer); }\n.btn:focus:not(:focus-visible) { outline: none; }\n',
      );
      const result = spawnSync('node', [guardScript, dir], { encoding: 'utf8' });
      expect(result.status).toBe(0);
      expect(result.stdout).toContain('0 violations');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('handles multiline class names and rejects zero-width or unrelated replacements', () => {
    const dir = mkdtempSync(join(tmpdir(), 'focus-guard-classes-'));
    try {
      writeFileSync(join(dir, 'GoodButton.tsx'),
        'export function GoodButton() { return <button className={"focus:outline-none\\n  fv-focus-ring"} />; }\n');
      writeFileSync(join(dir, 'BadButtons.tsx'),
        'export function BadButtons() { return <><button className="focus:outline-none focus-visible:ring-0" /><button className="focus:outline-none" />{/* focus-visible:ring-2 */}</>; }\n');
      const result = spawnSync('node', [guardScript, dir], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('BadButtons.tsx');
      expect(result.stderr.match(/BadButtons\.tsx:/g)).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('accepts function selectors and rejects ancestor-only focus-visible suppression scopes', () => {
    const dir = mkdtempSync(join(tmpdir(), 'focus-guard-selectors-'));
    try {
      writeFileSync(join(dir, 'good.css'),
        ':is(.a, .b):focus:not(:focus-visible) { outline: none; }\n');
      writeFileSync(join(dir, 'bad.css'),
        '.ancestor:not(:focus-visible) .child:focus { outline: none; }\n');
      const result = spawnSync('node', [guardScript, dir], { encoding: 'utf8' });
      expect(result.status).toBe(1);
      expect(result.stderr).toContain('bad.css:1');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
