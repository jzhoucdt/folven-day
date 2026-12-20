import { readdirSync, readFileSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const frontendRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function frontendSourceFiles(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : frontendSourceFiles(path);
    return ['.html', '.css', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.conf'].includes(extname(entry.name)) ? [path] : [];
  });
}

describe('cold boot external requests', () => {
  it('contains no Google Fonts URL in frontend source, public assets, Vite config, or nginx config', () => {
    const directories = ['src', 'public'].map((path) => join(frontendRoot, path));
    const rootFiles = ['index.html', 'vite.config.ts', 'vite.themeBoot.ts', 'nginx.conf']
      .map((path) => join(frontendRoot, path));
    const candidates = [...rootFiles, ...directories.flatMap((directory) => frontendSourceFiles(directory))];
    const googleFonts = ['fonts', 'googleapis', 'com'].join('.');
    const staticFonts = ['fonts', 'gstatic', 'com'].join('.');
    const references = candidates.filter((path) => {
      const source = readFileSync(path, 'utf8');
      return source.includes(googleFonts) || source.includes(staticFonts);
    });
    expect(references).toEqual([]);
  });
});
