import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { loadEnv, type Plugin } from 'vite';
import { defineConfig } from 'vitest/config';
import { demoHtmlMeta } from './vite.demoMeta.ts';
import { legacyCssCompat } from './vite.cssCompat.ts';
import { inlineThemeBoot } from './vite.themeBoot.ts';

const LEGAL_NOTICE_FILES = ['LICENSE', 'THIRD_PARTY_NOTICES.md'] as const;

function bundleLegalNotices(): Plugin {
  return {
    name: 'dailyos-legal-notices',
    apply: 'build',
    generateBundle() {
      for (const fileName of LEGAL_NOTICE_FILES) {
        const sourcePath = new URL(`../${fileName}`, import.meta.url);
        const source = readFileSync(sourcePath);
        if (source.byteLength === 0) {
          throw new Error(`Root legal notice file is empty: ${fileName}`);
        }
        this.emitFile({
          type: 'asset',
          fileName,
          source,
        });
      }
    },
  };
}

function collectBootShellFiles(bundle: Record<string, { type: string; isEntry?: boolean; imports?: string[]; source?: string | Uint8Array; viteMetadata?: { importedCss?: Set<string> } }>): {
  shellFiles: string[];
  runtimeFiles: string[];
  offlineFiles: string[];
} {
  const allFiles = Object.keys(bundle).filter(
    (file) => !file.endsWith('.map') && !LEGAL_NOTICE_FILES.includes(file as (typeof LEGAL_NOTICE_FILES)[number]),
  );
  const shellSet = new Set<string>();
  const queue: string[] = [];

  for (const file of allFiles) {
    const output = bundle[file]!;
    if (file === 'index.html' || file.endsWith('/index.html')) {
      shellSet.add(file);
      if (output.type === 'asset' && output.source !== undefined) {
        const html = typeof output.source === 'string' ? output.source : Buffer.from(output.source).toString('utf8');
        for (const candidate of allFiles) {
          if (candidate.endsWith('.css') && html.includes(candidate)) {
            shellSet.add(candidate);
          }
        }
      }
    } else if (output.type === 'chunk' && output.isEntry) {
      shellSet.add(file);
      queue.push(file);
    }
  }

  function collectStaticDependencies(files: Set<string>, pending: string[]) {
    while (pending.length > 0) {
      const current = pending.pop()!;
      const output = bundle[current];
      if (!output || output.type !== 'chunk') continue;
      for (const cssFile of output.viteMetadata?.importedCss ?? []) {
        if (bundle[cssFile]) files.add(cssFile);
      }
      for (const imported of output.imports ?? []) {
        if (!files.has(imported) && bundle[imported]) {
          files.add(imported);
          pending.push(imported);
        }
      }
    }
  }

  collectStaticDependencies(shellSet, queue);
  const shellFiles = allFiles.filter((file) => shellSet.has(file)).sort();
  const runtimeFiles = allFiles.filter((file) => !shellSet.has(file)).sort();
  // Recurring task completion and the demo API also need to work on the first offline visit.
  const offlineEntries = runtimeFiles.filter((file) => /^assets\/(?:taskRecurrence|demoApi)-.*\.js$/.test(file));
  const offlineSet = new Set(offlineEntries);
  collectStaticDependencies(offlineSet, [...offlineEntries]);
  const offlineFiles = runtimeFiles.filter((file) => offlineSet.has(file));
  return { shellFiles, runtimeFiles, offlineFiles };
}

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
    name: 'dailyos-offline-shell',
    apply: 'build',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        const { shellFiles, runtimeFiles, offlineFiles } = collectBootShellFiles(bundle);
        const worker = readFileSync(new URL('./src/service-worker.js', import.meta.url), 'utf8');
        const hash = createHash('sha256').update(worker);
        for (const file of shellFiles) {
          const output = bundle[file]!;
          hash.update(file).update(output.type === 'asset' ? output.source : output.code);
        }
        for (const file of runtimeFiles) {
          hash.update(file);
        }
        for (const file of publicAssets) {
          hash.update(readFileSync(new URL(`./public/${file}`, import.meta.url)));
        }

        this.emitFile({
          type: 'asset',
          fileName: 'sw.js',
          source: `const revision = ${JSON.stringify(hash.digest('hex').slice(0, 16))};\n`
            + `const buildFiles = ${JSON.stringify([...shellFiles, ...publicAssets])};\n`
            + `const runtimeFiles = ${JSON.stringify(runtimeFiles)};\n`
            + `const offlineFiles = ${JSON.stringify(offlineFiles)};\n${worker}`,
        });
      },
    },
  };
}

export default defineConfig(({ mode }) => {
  const apiTarget = loadEnv(mode, process.cwd()).VITE_API_BASE_URL;
  return {
    plugins: [react(), tailwindcss(), inlineThemeBoot(), demoHtmlMeta(), legacyCssCompat(), bundleLegalNotices(), offlineShell()],
    server: apiTarget ? { proxy: { '/api': { target: apiTarget, changeOrigin: true } } } : undefined,
    build: {
      cssCodeSplit: false,
      target: ['es2020', 'chrome83'],
      cssTarget: 'chrome83',
      rolldownOptions: {
        output: {
          codeSplitting: {
            groups: [
              {
                name: 'vendor-react',
                test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/,
                priority: 30,
              },
              {
                name: 'vendor-dexie',
                test: /[\\/]node_modules[\\/]dexie[\\/]/,
                priority: 20,
              },
              {
                name: 'vendor-motion',
                test: /[\\/]node_modules[\\/](motion|motion-dom|motion-utils|framer-motion)[\\/]/,
                priority: 20,
              },
            ],
          },
        },
      },
    },
    test: {
      environment: 'jsdom',
      setupFiles: ['./src/test/setupI18n.ts'],
    },
  };
});
