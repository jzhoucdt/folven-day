(function () {
  try {
    var root = document.documentElement;
    var options = document.currentScript.dataset;
    var saved = localStorage.getItem(options.prefix + 'dailyos-appearance');
    var pref = saved ? (JSON.parse(saved).state || {}).theme : 'system';
    var dark = pref === 'dark' || (pref !== 'light' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    root.classList.toggle('dark', dark);
    var mode = dark ? 'dark' : 'light';
    var cache = JSON.parse(localStorage.getItem(options.prefix + 'dailyos-theme-vars') || 'null');
    var theme = JSON.parse(localStorage.getItem(options.prefix + 'dailyos-custom-theme') || 'null');
    if (!theme || !Object.keys(theme[mode] || {}).length || !cache) return;
    // Older caches are usable for the first paint only when an explicit override exists.
    if (cache.version !== undefined && cache.version !== Number(options.version)) return;
    var vars = cache[mode] || {};
    Object.keys(vars).forEach(function (name) {
      if (/^--[a-z-]+$/.test(name) && typeof vars[name] === 'string') root.style.setProperty(name, vars[name]);
    });
  } catch { /* The stylesheet provides the default palette. */ }
})();
