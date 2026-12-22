import { create } from 'zustand';
import { isDemoMode } from '../demo/demoMode';
import { matchesStorageKeyPair, readStorageItem, removeStorageItem, storageKeyPair, writeStorageItem, type StorageKeyPair } from '../lib/storageKeys';
import { enUS } from './en-US';
import { isLanguagePreference, type LanguagePreference, type ResolvedLocale } from './types';
import { zhCN, type MessageKey } from './zh-CN';

export type { LanguagePreference, ResolvedLocale } from './types';
export type { MessageKey } from './zh-CN';

const languageStorageKeyPair = storageKeyPair('folven-day-language', 'dailyos.language', { demoScoped: true });
export const languageStorageKey = languageStorageKeyPair.current;
const localRevisionKeyPair = storageKeyPair(
  `${languageStorageKeyPair.current}:local`,
  `${languageStorageKeyPair.legacy}:local`,
);
const accountRevisionKeyPair = (scope: string) => storageKeyPair(
  `${languageStorageKeyPair.current}:account:${scope}`,
  `${languageStorageKeyPair.legacy}:account:${scope}`,
);

type MessageParams = Readonly<Record<string, string | number>>;

interface LanguageRevision {
  preference: LanguagePreference;
  updatedAt: number | null;
}

interface LanguageStore extends LanguageRevision {
  locale: ResolvedLocale;
  scope: string | null;
  editCount: number;
  setLanguage: (preference: LanguagePreference) => void;
  selectScope: (scope: string | null) => void;
  acceptCloudLanguage: (scope: string, revision: LanguageRevision) => void;
}

export function resolveLocale(preference: LanguagePreference, systemLanguage = globalThis.navigator?.language): ResolvedLocale {
  if (preference !== 'system') return preference;
  return systemLanguage?.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en-US';
}

/**
 * The language a demo entry boots in: `/` is English and `/zh/` is Chinese, regardless of the browser language.
 * Older entries supply a global, newer ones declare the locale on the document.
 */
export function getDemoEntryLocale(): ResolvedLocale {
  const injected = (globalThis as { __FOLVEN_DAY_DEMO_DEFAULT_LOCALE__?: unknown }).__FOLVEN_DAY_DEMO_DEFAULT_LOCALE__;
  if (injected === 'zh-CN' || injected === 'en-US') return injected;
  const locale = globalThis.document?.documentElement.dataset.demoLocale;
  if (locale === 'zh-CN' || locale === 'en-US') return locale;
  return /^\/zh(\/|$)/.test(globalThis.location?.pathname ?? '') ? 'zh-CN' : 'en-US';
}

/** Session-scoped key for an explicit language choice made on one demo entry. Same-tab iframes share it. */
export const demoLanguageOverrideKey = (entryLocale: ResolvedLocale = getDemoEntryLocale()) => `dailyos.demo.langOverride:${entryLocale}`;

function readDemoOverride(): LanguageRevision | undefined {
  try {
    const value = globalThis.sessionStorage?.getItem(demoLanguageOverrideKey());
    if (!value) return undefined;
    const { preference, updatedAt } = JSON.parse(value) as LanguageRevision;
    if (isLanguagePreference(preference)) return { preference, updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
  } catch { /* Fall back to the entry language. */ }
  return undefined;
}

function readPreference(): LanguagePreference {
  // Demo entries ignore the browser language and any cross-entry localStorage cache.
  if (isDemoMode()) return readDemoOverride()?.preference ?? getDemoEntryLocale();
  const value = readStorageItem(languageStorageKeyPair);
  if (isLanguagePreference(value)) return value;
  return 'system';
}

function readRevision(key: StorageKeyPair): LanguageRevision | undefined {
  try {
    const value = readStorageItem(key);
    if (!value) return undefined;
    const { preference, updatedAt } = JSON.parse(value) as LanguageRevision;
    if (isLanguagePreference(preference)) return { preference, updatedAt: Number.isFinite(updatedAt) ? updatedAt : null };
  } catch { /* Ignore invalid or unavailable cached revisions. */ }
  return undefined;
}

function saveRevision(scope: string | null, revision: LanguageRevision): void {
  if (isDemoMode()) {
    try {
      globalThis.sessionStorage?.setItem(demoLanguageOverrideKey(), JSON.stringify(revision));
    } catch { /* The selection still works in memory. */ }
    return;
  }
  writeStorageItem(scope === null ? localRevisionKeyPair : accountRevisionKeyPair(scope), JSON.stringify(revision));
  writeStorageItem(languageStorageKeyPair, revision.preference);
}

const messages = { 'zh-CN': zhCN, 'en-US': enUS };

function translate(locale: ResolvedLocale, key: MessageKey, params?: MessageParams): string {
  const message = messages[locale][key];
  return params ? message.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(params[name] ?? placeholder)) : message;
}

const translators = {
  'zh-CN': (key: MessageKey, params?: MessageParams) => translate('zh-CN', key, params),
  'en-US': (key: MessageKey, params?: MessageParams) => translate('en-US', key, params),
};

export const useI18nStore = create<LanguageStore>()((set, get) => {
  const preference = readPreference();
  const local = isDemoMode() ? readDemoOverride() : readRevision(localRevisionKeyPair);

  function apply(revision: LanguageRevision, scope: string | null, editCount = get().editCount) {
    saveRevision(scope, revision);
    set({ ...revision, scope, locale: resolveLocale(revision.preference), editCount });
  }

  return {
    preference,
    locale: resolveLocale(preference),
    updatedAt: local?.preference === preference ? local.updatedAt : null,
    scope: null,
    editCount: 0,
    setLanguage: (next) => {
      const current = get();
      if (current.preference === next && current.updatedAt !== null) return;
      const updatedAt = Math.max(Date.now(), (current.updatedAt ?? 0) + 1);
      apply({ preference: next, updatedAt }, current.scope, current.editCount + 1);
    },
    selectScope: (scope) => {
      const current = get();
      if (scope === current.scope) return;
      if (isDemoMode()) {
        // The demo account is local to this browser; keep the entry (or explicitly chosen) language.
        set({ scope });
        return;
      }
      if (scope === null) {
        // Keep the sign-in screen in the current language without carrying an account's revision into another account.
        apply({ preference: current.preference, updatedAt: null }, null);
        return;
      }
      const saved = readRevision(accountRevisionKeyPair(scope));
      const revision = current.scope === null && current.updatedAt !== null && current.updatedAt > (saved?.updatedAt ?? 0)
        ? { preference: current.preference, updatedAt: current.updatedAt }
        : saved ?? { preference: current.preference, updatedAt: null };
      apply(revision, scope);
      removeStorageItem(localRevisionKeyPair);
    },
    acceptCloudLanguage: (scope, revision) => {
      const current = get();
      // Demo preferences are shared by both entries, so they must not override the entry language.
      if (isDemoMode()) return;
      if (current.scope !== scope || (current.updatedAt !== null && (revision.updatedAt === null || revision.updatedAt < current.updatedAt))) return;
      if (current.updatedAt === revision.updatedAt && current.preference === revision.preference) return;
      apply(revision, scope);
    },
  };
});

export function getLocale(): ResolvedLocale {
  return useI18nStore.getState().locale;
}

export const getIntlLocale = getLocale;

export function t(key: MessageKey, params?: MessageParams): string {
  return translate(getLocale(), key, params);
}

export function useI18n() {
  const preference = useI18nStore((state) => state.preference);
  const locale = useI18nStore((state) => state.locale);
  const setLanguage = useI18nStore((state) => state.setLanguage);
  return { preference, locale, isZh: locale === 'zh-CN', isEn: locale === 'en-US', setLanguage, t: translators[locale], intlLocale: locale };
}

export function initializeI18n(title: MessageKey = 'app.title'): () => void {
  const syncDocument = () => {
    document.documentElement.lang = getLocale() === 'zh-CN' ? 'zh-CN' : 'en';
    document.title = t(title);
  };
  const updateSystemLanguage = () => {
    const state = useI18nStore.getState();
    const locale = resolveLocale(state.preference);
    if (locale !== state.locale) useI18nStore.setState({ locale });
  };
  const updateFromStorage = (event: StorageEvent) => {
    if (isDemoMode()) return;
    const { scope, preference } = useI18nStore.getState();
    if (scope !== null) {
      const accountPair = accountRevisionKeyPair(scope);
      if (!matchesStorageKeyPair(event.key, accountPair)) return;
      const revision = readRevision(accountPair);
      if (revision) useI18nStore.getState().acceptCloudLanguage(scope, revision);
    } else if (
      event.key === null ||
      matchesStorageKeyPair(event.key, languageStorageKeyPair) ||
      matchesStorageKeyPair(event.key, localRevisionKeyPair)
    ) {
      const next = readPreference();
      const local = readRevision(localRevisionKeyPair);
      const updatedAt = local?.preference === next ? local.updatedAt : null;
      if (next !== preference || updatedAt !== useI18nStore.getState().updatedAt) {
        useI18nStore.setState({ preference: next, locale: resolveLocale(next), updatedAt });
      }
    }
  };
  updateSystemLanguage();
  syncDocument();
  const unsubscribe = useI18nStore.subscribe((state, previous) => {
    if (state.locale !== previous.locale) syncDocument();
  });
  window.addEventListener('languagechange', updateSystemLanguage);
  window.addEventListener('storage', updateFromStorage);
  return () => {
    unsubscribe();
    window.removeEventListener('languagechange', updateSystemLanguage);
    window.removeEventListener('storage', updateFromStorage);
  };
}

export type DateFormatPreset = 'day' | 'shortDateTime' | 'monthYear' | 'weekdayLong' | 'weekdayShort' | 'weekdayNarrow';

const datePresetOptions: Record<DateFormatPreset, Intl.DateTimeFormatOptions> = {
  day: { month: 'long', day: 'numeric', weekday: 'short' },
  shortDateTime: { dateStyle: 'short', timeStyle: 'short' },
  monthYear: { year: 'numeric', month: 'long' },
  weekdayLong: { weekday: 'long' },
  weekdayShort: { weekday: 'short' },
  weekdayNarrow: { weekday: 'narrow' },
};

const presetFormatters: Record<ResolvedLocale, Partial<Record<DateFormatPreset, Intl.DateTimeFormat>>> = {
  'zh-CN': {},
  'en-US': {},
};

const weekdayPresets = {
  long: 'weekdayLong',
  short: 'weekdayShort',
  narrow: 'weekdayNarrow',
} as const;

export function formatDatePreset(date: Date | number, preset: DateFormatPreset): string {
  const locale = getIntlLocale();
  const cache = presetFormatters[locale];
  let formatter = cache[preset];
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, datePresetOptions[preset]);
    cache[preset] = formatter;
  }
  return formatter.format(date);
}

const dateFormatters = new Map<string, Intl.DateTimeFormat>();

export function formatDate(date: Date | number, options?: Intl.DateTimeFormatOptions): string {
  const locale = getIntlLocale();
  const key = `${locale}:${JSON.stringify(options)}`;
  let formatter = dateFormatters.get(key);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat(locale, options);
    if (dateFormatters.size >= 64) dateFormatters.clear();
    dateFormatters.set(key, formatter);
  }
  return formatter.format(date);
}

export function formatWeekday(date: Date | number, width: 'long' | 'short' | 'narrow' = 'short'): string {
  return formatDatePreset(date, weekdayPresets[width]);
}

export function formatMonthYear(date: Date | number): string {
  return formatDatePreset(date, 'monthYear');
}

export function formatRelativeDate(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  return new Intl.RelativeTimeFormat(getIntlLocale(), { numeric: 'auto' }).format(value, unit);
}
