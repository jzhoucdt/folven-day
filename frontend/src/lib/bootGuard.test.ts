import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const indexHtml = readFileSync(resolve(frontendRoot, 'index.html'), 'utf8');

function extractInlineBootScript(html: string): string {
  const match = html.match(/<script>\s*([\s\S]*?)\s*<\/script>/);
  if (!match?.[1]) throw new Error('Inline boot script not found in frontend/index.html');
  return match[1];
}

describe('index.html pre-boot guard and noscript fallback', () => {
  afterEach(() => {
    document.body.innerHTML = '';
    delete window.__DAILYOS_BOOT_SUCCEEDED__;
    delete window.__DAILYOS_SHOW_BOOT_ERROR__;
  });

  it('includes a noscript fallback with inline styles and bilingual guidance', () => {
    expect(indexHtml).toContain('<noscript>');
    expect(indexHtml).toContain('需要启用 JavaScript');
    expect(indexHtml).toContain('JavaScript is required');
  });

  it('keeps the inline pre-boot error guard strict ES5', () => {
    const script = extractInlineBootScript(indexHtml);
    expect(script).not.toMatch(/\b(const|let)\b/);
    expect(script).not.toContain('=>');
    expect(script).not.toContain('?.');
    expect(script).not.toContain('??');
    expect(script).not.toMatch(/catch\s*\{/);
  });

  it('shows the pre-boot error card and removes it when __DAILYOS_BOOT_SUCCEEDED__ is called', () => {
    document.body.innerHTML = '<div id="root"></div>';
    const script = extractInlineBootScript(indexHtml);
    // Execute the ES5 IIFE in the jsdom window
    window.eval(script);

    expect(typeof window.__DAILYOS_SHOW_BOOT_ERROR__).toBe('function');
    expect(typeof window.__DAILYOS_BOOT_SUCCEEDED__).toBe('function');

    window.__DAILYOS_SHOW_BOOT_ERROR__?.(new Error('Module load failed'));
    const card = document.querySelector('[data-dailyos-boot-error]');
    expect(card).not.toBeNull();
    expect(card?.textContent).toContain('Module load failed');
    expect(card?.textContent).toContain('Folven Day could not start');

    window.__DAILYOS_BOOT_SUCCEEDED__?.();
    expect(document.querySelector('[data-dailyos-boot-error]')).toBeNull();

    // Subsequent errors after boot succeeded must not overwrite #root
    window.__DAILYOS_SHOW_BOOT_ERROR__?.(new Error('Late error'));
    expect(document.querySelector('[data-dailyos-boot-error]')).toBeNull();
  });
});
