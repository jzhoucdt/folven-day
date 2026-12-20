import type { Plugin } from 'vite';
import { themeVarsCacheVersion } from './src/theme/themeVarsCacheVersion.ts';

const themeBoot = `<style>
      html { color-scheme: light; background-color: var(--canvas, #FFFFFF); }
      html.dark { color-scheme: dark; background-color: var(--canvas, #0F1012); }
    </style>
    <script>
      (function () {
        try {
          var root = document.documentElement;
          var saved = localStorage.getItem('dailyos-appearance');
          var pref = saved ? (JSON.parse(saved).state || {}).theme : 'system';
          var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
          root.classList.toggle('dark', dark);
          var mode = dark ? 'dark' : 'light';
          var cache = JSON.parse(localStorage.getItem('dailyos-theme-vars') || 'null');
          var theme = JSON.parse(localStorage.getItem('dailyos-custom-theme') || 'null');
          if (!theme || !Object.keys(theme[mode] || {}).length || !cache) return;
          // Older caches are usable for the first paint only when an explicit override exists.
          if (cache.version !== undefined && cache.version !== ${themeVarsCacheVersion}) return;
          var vars = cache[mode] || {};
          Object.keys(vars).forEach(function (name) {
            if (/^--[a-z-]+$/.test(name) && typeof vars[name] === 'string') root.style.setProperty(name, vars[name]);
          });
        } catch { /* The stylesheet provides the default palette. */ }
      })();
    </script>`;

export function inlineThemeBoot(): Plugin {
  let demo = false;
  return {
    name: 'dailyos-theme-boot',
    configResolved(config) {
      demo = config.env.VITE_DEMO_MODE === 'true';
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => {
        if (!demo) return html.replace('<!-- dailyos-theme-boot -->', themeBoot);
        const localThemeBoot = themeBoot.replace(/'dailyos-(appearance|theme-vars|custom-theme)'/g, "'dailyos-demo:dailyos-$1'");
        return html.replace('<!-- dailyos-theme-boot -->', localThemeBoot);
      },
    },
  };
}
