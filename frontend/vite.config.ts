import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { demoHtmlMeta } from './vite.demoMeta.ts';
import { legacyCssCompat } from './vite.cssCompat.ts';
import { inlineThemeBoot } from './vite.themeBoot.ts';

function offlineShell(): Plugin {
  const publicAssets = [
    'theme-boot.css', 'theme-boot.js', 'boot-error.js',
    'manifest.webmanifest', 'favicon.ico', 'icons/png/folven-day/192.png', 'icons/png/folven-day/512.png',
    'icons/folven-day-favicon-light.svg', 'icons/folven-day-favicon-dark.svg',
    'icons/folven-day-ceramic.svg', 'icons/folven-canvas-ceramic.svg', 'icons/folven-mark-ceramic.svg',
    'icons/folven-day-glyph.svg', 'icons/folven-day-glyph-dark.svg',
    'icons/folven-canvas-glyph.svg', 'icons/folven-canvas-glyph-dark.svg',
    'icons/folven-mark-glyph.svg', 'icons/folven-mark-glyph-dark.svg',
  ];

  return {
    name: 'folven-day-offline-shell',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const files = Object.keys(bundle).filter((file) => !file.endsWith('.map'));
        const worker = readFileSync(new URL('./src/service-worker.js', import.meta.url), 'utf8');
        const hash = createHash('sha256').update(worker);
        for (const file of files.sort()) {
          const output = bundle[file]!;
          hash.update(file).update(output.type === 'asset' ? output.source : output.code);
        }
        for (const file of publicAssets) {
          hash.update(readFileSync(new URL(`./public/${file}`, import.meta.url)));
        }

        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const revision = ${JSON.stringify(hash.digest('hex').slice(0, 16))};\n`
            + `const buildFiles = ${JSON.stringify([...files, ...publicAssets])};\n${worker}`,
        });
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const apiTarget = loadEnv(mode, process.cwd()).VITE_API_BASE_URL;
  return {
    plugins: [react(), tailwindcss(), inlineThemeBoot(), demoHtmlMeta(), legacyCssCompat(), offlineShell()],
    server: apiTarget ? { proxy: { '/api': { target: apiTarget, changeOrigin: true } } } : undefined,
    build: {
      target: ['es2020', 'chrome83'],
      cssTarget: 'chrome83',
    },
    test: { environment: 'jsdom' },
  };
});
