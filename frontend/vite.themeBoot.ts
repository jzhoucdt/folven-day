import type { Plugin } from 'vite';
import { demoCachePrefix } from './src/demo/demoMode.ts';
import { themeVarsCacheVersion } from './src/theme/themeVarsCacheVersion.ts';

export function inlineThemeBoot(): Plugin {
  let prefix = '';
  return {
    name: 'folven-day-theme-boot',
    configResolved(config) {
      prefix = config.env.VITE_DEMO_MODE === 'true' ? demoCachePrefix : '';
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => html.replace('<!-- folven-day-theme-boot -->',
        `<link rel="stylesheet" href="/theme-boot.css" />
    <script src="/theme-boot.js" data-prefix="${prefix}" data-version="${themeVarsCacheVersion}"></script>`),
    },
  };
}
