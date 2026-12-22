import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { createServer } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { themeVarsCacheVersion } from './src/theme/themeVarsCacheVersion';
import { demoHtmlMeta } from './vite.demoMeta';
import { inlineThemeBoot } from './vite.themeBoot';

const boot = readFileSync('public/theme-boot.js', 'utf8');

afterEach(() => vi.unstubAllEnvs());

async function entry(demo: boolean, desktop = false, originalUrl?: string) {
  vi.stubEnv('VITE_DEMO_MODE', String(demo));
  const server = await createServer({
    configFile: false, envDir: false, base: '/app/',
    plugins: [inlineThemeBoot(), ...(desktop ? [] : [demoHtmlMeta()])],
    server: { middlewareMode: true, watch: null, ws: false },
    optimizeDeps: { noDiscovery: true, include: [] },
  });
  try {
    const file = desktop ? 'src-tauri/desktop.html' : 'index.html';
    const html = await server.transformIndexHtml('/' + file, readFileSync(file, 'utf8'), originalUrl);
    const page = new DOMParser().parseFromString(html, 'text/html');
    expect(page.querySelector('style, script:not([src])')).toBeNull();
    const script = page.head.querySelector<HTMLScriptElement>('script[src="/app/theme-boot.js"]')!;
    expect(script.previousElementSibling?.matches('link[rel="stylesheet"][href="/app/theme-boot.css"]')).toBe(true);
    expect(script.matches('[async], [defer], [type]')).toBe(false);
    expect(script.dataset.version).toBe(String(themeVarsCacheVersion));
    return script;
  } finally {
    await server.close();
  }
}

function paint(script: HTMLScriptElement, values: Record<string, unknown>, systemDark = false) {
  const root = document.createElement('html');
  runInNewContext(boot, {
    document: { documentElement: root, currentScript: script },
    localStorage: { getItem: (key: string) => JSON.stringify(values[key]) ?? null },
    window: { matchMedia: () => ({ matches: systemDark }) },
  });
  return root;
}

describe('external first-paint theme', () => {
  it('applies system dark and explicit light before the desktop module runs', async () => {
    const script = await entry(false, true);
    expect(paint(script, {}, true).classList.contains('dark')).toBe(true);
    const light = paint(script, { 'dailyos-appearance': { state: { theme: 'light' } } }, true);
    expect(light.classList.contains('dark')).toBe(false);
  });

  it('requires an override and skips stale versions and invalid properties', async () => {
    const script = await entry(false);
    const cache = { light: { '--canvas': 'red', color: 'blue', '--invalid': 123 } };
    const override = { 'dailyos-custom-theme': { light: { accent: 'red' } } };
    expect(paint(script, { 'dailyos-theme-vars': cache }).style.length).toBe(0);
    for (const version of [undefined, themeVarsCacheVersion, themeVarsCacheVersion - 1]) {
      const root = paint(script, { ...override, 'dailyos-theme-vars': { ...cache, version } });
      expect(root.style.cssText).toBe(version === themeVarsCacheVersion - 1 ? '' : '--canvas: red;');
    }
  });

  it('keeps the Chinese demo entry under a custom dev base', async () => {
    const script = await entry(true, false, '/app/zh/?demoFrame=mobile');
    expect(script.ownerDocument.documentElement.dataset.demoLocale).toBe('zh-CN');
  });

  it('reads all three keys only from demo storage in demo mode', async () => {
    const script = await entry(true);
    const values = {
      'dailyos-appearance': { state: { theme: 'light' } },
      'dailyos-demo:dailyos-appearance': { state: { theme: 'dark' } },
      'dailyos-demo:dailyos-custom-theme': { dark: { accent: 'blue' } },
      'dailyos-demo:dailyos-theme-vars': { version: themeVarsCacheVersion, dark: { '--canvas': 'blue' } },
    };
    const dark = paint(script, values);
    expect(dark.classList.contains('dark')).toBe(true);
    expect(dark.style.getPropertyValue('--canvas')).toBe('blue');
    expect(paint(await entry(false), values).classList.contains('dark')).toBe(false);
  });
});
