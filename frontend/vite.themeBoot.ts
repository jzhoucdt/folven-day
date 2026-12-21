import type { Plugin } from 'vite';
import { themeVarsCacheVersion } from './src/theme/themeVarsCacheVersion.ts';

const themeBoot = `<style>
      html { color-scheme: light; background-color: var(--canvas, #FFFFFF); }
      html.dark { color-scheme: dark; background-color: var(--canvas, #0F1012); }
    </style>
    <script>
      (function () {
        try {
          var readKey = function (current, legacy) {
            var value = localStorage.getItem(current);
            return value !== null ? value : localStorage.getItem(legacy);
          };
          var root = document.documentElement;
          var saved = readKey('folven-day-appearance', 'dailyos-appearance');
          var pref = saved ? (JSON.parse(saved).state || {}).theme : 'system';
          var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
          root.classList.toggle('dark', dark);
          var mode = dark ? 'dark' : 'light';
          var cache = JSON.parse(readKey('folven-day-theme-vars', 'dailyos-theme-vars') || 'null');
          var theme = JSON.parse(readKey('folven-day-custom-theme', 'dailyos-custom-theme') || 'null');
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
    name: 'folven-day-theme-boot',
    configResolved(config) {
      demo = config.env.VITE_DEMO_MODE === 'true';
    },
    transformIndexHtml: {
      order: 'pre',
      handler: (html) => {
        if (!demo) return html.replace('<!-- folven-day-theme-boot -->', themeBoot);
        const localThemeBoot = themeBoot
          .replace(/'folven-day-(appearance|theme-vars|custom-theme)'/g, "'dailyos-demo:folven-day-$1'")
          .replace(/'dailyos-(appearance|theme-vars|custom-theme)'/g, "'dailyos-demo:dailyos-$1'");
        return html.replace('<!-- folven-day-theme-boot -->', localThemeBoot);
      },
    },
  };
}
