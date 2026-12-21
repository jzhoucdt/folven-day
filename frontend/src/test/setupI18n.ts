import { loadLocaleMessages } from '../i18n';

// Preload both dictionaries in the Vitest environment so existing unit tests that switch
// locales synchronously via useI18nStore.getState().setLanguage(...) see translations immediately.
// Dedicated lazy-locale tests reset the cache via resetLoadedLocalesForTest() or vi.resetModules().
await Promise.all([loadLocaleMessages('en-US'), loadLocaleMessages('zh-CN')]);
