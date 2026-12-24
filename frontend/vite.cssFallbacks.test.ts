// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import postcss from 'postcss';
import { describe, expect, it } from 'vitest';
import { legacyCssFallbacks } from './vite.cssFallbacks';

async function compile(css: string): Promise<string> {
  const result = await postcss([legacyCssFallbacks()]).process(css, { from: undefined });
  return result.css;
}

describe('legacyCssFallbacks', () => {
  it('resolves CSS custom property color chains across :root and .dark and emits RGB channel variables', async () => {
    const input = `
      :root:not(#\\#) {
        --fv-accent-fill: #0A0A0A;
        --accent: var(--fv-accent-fill);
        --surface: #FFFFFF;
        --cycle-a: var(--cycle-b);
        --cycle-b: var(--cycle-a);
      }
      @supports (color: lab(0% 0 0)) {
        :root {
          --fv-accent-fill: lab(0% 0 0);
        }
      }
      :root.dark:not(#\\#), [data-theme="dark"]:not(#\\#) {
        --fv-accent-fill: #ECEDEF;
      }
      .dark:not(#\\#) {
        --surface: rgb(22, 23, 25);
      }
      .pill {
        background-color: color-mix(in srgb, var(--accent) 12%, transparent);
        border-color: color-mix(in srgb, var(--surface) 24%, transparent);
      }
    `;

    const output = await compile(input);
    const root = postcss.parse(output);

    const rootRule = root.nodes.find((n) => n.type === 'rule' && n.selector === ':root');
    const darkRule = root.nodes.find((n) => n.type === 'rule' && n.selector.includes('.dark') && n.toString().includes('--accent-rgb'));
    expect(rootRule?.toString()).toContain('--accent-rgb: 10, 10, 10');
    expect(rootRule?.toString()).toContain('--surface-rgb: 255, 255, 255');
    expect(darkRule?.toString()).toContain('--accent-rgb: 236, 237, 239');
    expect(darkRule?.toString()).toContain('--surface-rgb: 22, 23, 25');

    // Modern color-mix() must remain AFTER the rgba(var(--*-rgb), ...) fallback, never transparent.
    expect(output).toContain('background-color: rgba(var(--accent-rgb), 0.12)');
    expect(output).toContain('background-color: color-mix(in srgb, var(--accent) 12%, transparent)');
    expect(output).toContain('border-color: rgba(var(--surface-rgb), 0.24)');
    expect(output).not.toMatch(/background-color:\s*transparent/);
  });

  it('upgrades Tailwind v4 @supports (color: color-mix(...)) paired fallbacks to rgba(var(--*-rgb), alpha)', async () => {
    const input = `
      @layer base {
        :root { --accent: #0A0A0A; --priority-high: #E54D42; }
        .dark { --accent: #ECEDEF; --priority-high: #F26B61; }
      }
      .chip { background-color: var(--accent); }
      @supports (color: color-mix(in lab, red, red)) {
        .chip { background-color: color-mix(in srgb, var(--accent) 8%, transparent); }
      }
      .badge, .badge-soft { background-color: var(--priority-high); }
      @supports (color: color-mix(in lab, red, red)) {
        .badge-soft { background-color: color-mix(in oklab, var(--priority-high) 10%, transparent); }
      }
    `;

    const output = await compile(input);
    expect(output).toContain('.chip { background-color: rgba(var(--accent-rgb), 0.08); }');
    expect(output).toContain('background-color: color-mix(in srgb, var(--accent) 8%, transparent)');
    expect(output).toContain('.badge, .badge-soft { background-color: var(--priority-high); }');
    expect(output).toMatch(/\.badge-soft\s*\{\s*background-color:\s*rgba\(var\(--priority-high-rgb\), 0\.1\);?\s*\}/);
  });

  it('emits preceding vh fallbacks for dvh declarations without duplicating existing vh fallbacks', async () => {
    const input = `
      .shell { height: 100dvh; max-height: calc(100dvh - 2rem); }
      .dialog { height: min(844px, 100dvh - 88px); }
      .already-guarded { height: 100vh; height: 100dvh; }
    `;

    const output = await compile(input);
    expect(output).toMatch(/\.shell\s*\{\s*height:\s*100vh;\s*height:\s*100dvh;\s*max-height:\s*calc\(100vh - 2rem\);\s*max-height:\s*calc\(100dvh - 2rem\);?\s*\}/);
    expect(output).toMatch(/\.dialog\s*\{\s*height:\s*min\(844px, 100vh - 88px\);\s*height:\s*min\(844px, 100dvh - 88px\);?\s*\}/);
    // Already guarded rule should not get a second 100vh declaration.
    const matches = output.match(/\.already-guarded[^}]+}/)?.[0].match(/100vh/g) ?? [];
    expect(matches).toHaveLength(1);
  });

  it('emits :root initial-value declarations for Tailwind v4 @property rules', async () => {
    const input = `
      @property --tw-translate-x { syntax: "*"; inherits: false; initial-value: 0; }
      @property --tw-scale-x { syntax: "*"; inherits: false; initial-value: 1; }
      @property --tw-shadow { syntax: "*"; inherits: false; initial-value: 0 0 #0000; }
      @property --tw-blur { syntax: "*"; inherits: false; }
      .box { opacity: 1; }
    `;

    const output = await compile(input);
    const root = postcss.parse(output);
    const first = root.first;
    expect(first?.type).toBe('rule');
    expect(first?.type === 'rule' && first.selector).toBe(':root');
    const text = first?.toString() ?? '';
    expect(text).toContain('--tw-translate-x: 0');
    expect(text).toContain('--tw-scale-x: 1');
    expect(text).toContain('--tw-shadow: 0 0 #0000');
    expect(text).not.toContain('--tw-blur');
  });

  it('unwraps :where() selectors for Chrome 83-87 compatibility', async () => {
    const input = `
      :where(.space-y-2 > :not(:last-child)) { margin-bottom: 8px; }
      input:where([type="button"], [type="submit"]) { appearance: button; }
    `;

    const output = await compile(input);
    expect(output).not.toContain(':where(');
    expect(output).toContain('.space-y-2 > :not(:last-child)');
    expect(output).toContain('input[type="button"], input[type="submit"]');
  });
});

describe('check-legacy-css.mjs guard', () => {
  const scriptPath = join(process.cwd(), 'scripts', 'check-legacy-css.mjs');

  function runGuard(css: string): { ok: boolean; output: string } {
    const dir = mkdtempSync(join(tmpdir(), 'legacy-css-guard-'));
    try {
      writeFileSync(join(dir, 'fixture.css'), css, 'utf8');
      const stdout = execFileSync(process.execPath, [scriptPath, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
      return { ok: true, output: stdout };
    } catch (error) {
      const err = error as { stdout?: string; stderr?: string };
      return { ok: false, output: `${err.stdout ?? ''}${err.stderr ?? ''}` };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  it('exits 0 on clean CSS with rgba fallbacks, vh fallbacks, and no :where()', () => {
    const res = runGuard(`
      :root { --accent-rgb: 10, 10, 10; }
      .btn {
        background: rgba(var(--accent-rgb), 0.12);
        background: color-mix(in srgb, var(--accent) 12%, transparent);
        height: 100vh;
        height: 100dvh;
      }
    `);
    expect(res.ok).toBe(true);
  });

  it('rejects transparent fallback for non-transparent color-mix()', () => {
    const res = runGuard(`
      .btn {
        background: transparent;
        background: color-mix(in srgb, var(--accent) 12%, transparent);
      }
    `);
    expect(res.ok).toBe(false);
    expect(res.output).toContain('TRANSPARENT FALLBACK');
  });

  it('rejects :where() selectors in built CSS', () => {
    const res = runGuard(`.dark\\:bg-black:where(.dark, .dark *) { background: #000; }`);
    expect(res.ok).toBe(false);
    expect(res.output).toContain('WHERE SELECTOR');
  });

  it('rejects bare dvh declarations without a preceding vh declaration', () => {
    const res = runGuard(`.shell { height: 100dvh; }`);
    expect(res.ok).toBe(false);
    expect(res.output).toContain('BARE DVH');
  });
});
