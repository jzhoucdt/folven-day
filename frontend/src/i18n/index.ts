import { create } from 'zustand';
import { demoLocalKey, isDemoMode } from '../demo/demoMode';
import { isLanguagePreference, type LanguagePreference, type ResolvedLocale } from './types';
import type { MessageKey } from './zh-CN';

export type { LanguagePreference, ResolvedLocale } from './types';
export type { MessageKey } from './zh-CN';

const baseLanguageKey = 'dailyos.language';
export const languageStorageKey = demoLocalKey(baseLanguageKey);
const localRevisionKey = `${languageStorageKey}:local`;
const accountRevisionKey = (scope: string) => `${languageStorageKey}:account:${scope}`;

type MessageParams = Readonly<Record<string, string | number>>;

interface LanguageRevision {
  preference: LanguagePreference;
  updatedAt: number | null;
}

interface LanguageStore extends LanguageRevision {
  locale: ResolvedLocale;
  scope: string | null;
  editCount: number;
  loadedVersion: number;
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
  const injected = (globalThis as { __DAILYOS_DEMO_DEFAULT_LOCALE__?: unknown }).__DAILYOS_DEMO_DEFAULT_LOCALE__;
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
  try {
    const value = globalThis.localStorage?.getItem(languageStorageKey);
    if (isLanguagePreference(value)) return value;
  } catch { /* Use the browser language when storage is unavailable. */ }
  return 'system';
}

function readRevision(key: string): LanguageRevision | undefined {
  try {
    const value = globalThis.localStorage?.getItem(key);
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
  try {
    globalThis.localStorage?.setItem(scope === null ? localRevisionKey : accountRevisionKey(scope), JSON.stringify(revision));
    globalThis.localStorage?.setItem(languageStorageKey, revision.preference);
  } catch { /* The selection still works in memory. */ }
}

type MessageDictionary = Record<MessageKey, string>;

const loadedMessages: Partial<Record<ResolvedLocale, MessageDictionary>> = {};
const pendingLoads: Partial<Record<ResolvedLocale, Promise<MessageDictionary>>> = {};

export function isLocaleLoaded(locale: ResolvedLocale): boolean {
  return Boolean(loadedMessages[locale]);
}

export async function loadLocaleMessages(locale: ResolvedLocale): Promise<MessageDictionary> {
  const cached = loadedMessages[locale];
  if (cached) return cached;
  const inflight = pendingLoads[locale];
  if (inflight) return inflight;

  const loader = (locale === 'zh-CN'
    ? import('./zh-CN').then((mod) => mod.zhCN)
    : import('./en-US').then((mod) => mod.enUS)
  ).then(
    (dictionary) => {
      loadedMessages[locale] = dictionary;
      delete pendingLoads[locale];
      useI18nStore.setState((state) => ({ loadedVersion: state.loadedVersion + 1 }));
      return dictionary;
    },
    (error) => {
      delete pendingLoads[locale];
      throw error;
    },
  );
  pendingLoads[locale] = loader;
  return loader;
}

export async function ensureLocaleLoaded(locale: ResolvedLocale = getLocale()): Promise<ResolvedLocale> {
  await loadLocaleMessages(locale);
  return locale;
}

export function resetLoadedLocalesForTest(): void {
  delete loadedMessages['zh-CN'];
  delete loadedMessages['en-US'];
  delete pendingLoads['zh-CN'];
  delete pendingLoads['en-US'];
}

function requestLocaleIfNeeded(locale: ResolvedLocale): void {
  if (loadedMessages[locale]) return;
  void loadLocaleMessages(locale).catch((error: unknown) => {
    console.warn(`DailyOS could not load locale "${locale}".`, error);
  });
}

function translate(locale: ResolvedLocale, key: MessageKey, params?: MessageParams): string {
  const dictionary = loadedMessages[locale] ?? loadedMessages['en-US'] ?? loadedMessages['zh-CN'];
  const message = dictionary?.[key] ?? key;
  return params ? message.replace(/\{(\w+)\}/g, (placeholder, name: string) => String(params[name] ?? placeholder)) : message;
}

const translators = {
  'zh-CN': (key: MessageKey, params?: MessageParams) => translate('zh-CN', key, params),
  'en-US': (key: MessageKey, params?: MessageParams) => translate('en-US', key, params),
};

export const useI18nStore = create<LanguageStore>()((set, get) => {
  const preference = readPreference();
  const local = isDemoMode() ? readDemoOverride() : readRevision(localRevisionKey);

  function apply(revision: LanguageRevision, scope: string | null, editCount = get().editCount) {
    saveRevision(scope, revision);
    const nextLocale = resolveLocale(revision.preference);
    set({ ...revision, scope, locale: nextLocale, editCount });
    requestLocaleIfNeeded(nextLocale);
  }

  return {
    preference,
    locale: resolveLocale(preference),
    updatedAt: local?.preference === preference ? local.updatedAt : null,
    scope: null,
    editCount: 0,
    loadedVersion: 0,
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
      const saved = readRevision(accountRevisionKey(scope));
      const revision = current.scope === null && current.updatedAt !== null && current.updatedAt > (saved?.updatedAt ?? 0)
        ? { preference: current.preference, updatedAt: current.updatedAt }
        : saved ?? { preference: current.preference, updatedAt: null };
      apply(revision, scope);
      try { globalThis.localStorage?.removeItem(localRevisionKey); } catch { /* Storage is optional. */ }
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

export function t(key: MessageKey, params?: MessageParams, locale = getLocale()): string {
  return translate(locale, key, params);
}

export function useI18n() {
  const preference = useI18nStore((state) => state.preference);
  const locale = useI18nStore((state) => state.locale);
  const setLanguage = useI18nStore((state) => state.setLanguage);
  useI18nStore((state) => state.loadedVersion);
  return { preference, locale, isZh: locale === 'zh-CN', isEn: locale === 'en-US', setLanguage, t: translators[locale], intlLocale: locale };
}

export function initializeI18n(title: MessageKey | null = 'app.title'): () => void {
  const syncDocument = () => {
    document.documentElement.lang = getLocale() === 'zh-CN' ? 'zh-CN' : 'en';
    if (title !== null) document.title = t(title);
  };
  const updateSystemLanguage = () => {
    const state = useI18nStore.getState();
    const locale = resolveLocale(state.preference);
    if (locale !== state.locale) {
      useI18nStore.setState({ locale });
      requestLocaleIfNeeded(locale);
    }
  };
  const updateFromStorage = (event: StorageEvent) => {
    if (isDemoMode()) return;
    const { scope, preference } = useI18nStore.getState();
    if (scope !== null) {
      if (event.key !== accountRevisionKey(scope)) return;
      const revision = readRevision(event.key);
      if (revision) useI18nStore.getState().acceptCloudLanguage(scope, revision);
    } else if (event.key === languageStorageKey || event.key === localRevisionKey || event.key === null) {
      const next = readPreference();
      const local = readRevision(localRevisionKey);
      const updatedAt = local?.preference === next ? local.updatedAt : null;
      if (next !== preference || updatedAt !== useI18nStore.getState().updatedAt) {
        const nextLocale = resolveLocale(next);
        useI18nStore.setState({ preference: next, locale: nextLocale, updatedAt });
        requestLocaleIfNeeded(nextLocale);
      }
    }
  };
  updateSystemLanguage();
  syncDocument();
  // The workspace supplies its own section title once it mounts.
  if (title === null) document.title = t('app.title');
  const unsubscribe = useI18nStore.subscribe((state, previous) => {
    if (state.locale !== previous.locale || state.loadedVersion !== previous.loadedVersion) syncDocument();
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
  shortDateTime: { year: '2-digit', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit' },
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

const zhRelativeUnits: Record<string, string> = {
  year: '年',
  quarter: '个季度',
  month: '个月',
  week: '周',
  day: '天',
  hour: '小时',
  minute: '分钟',
  second: '秒',
};

const zhRelativeAuto: Record<string, Partial<Record<number, string>>> = {
  year: { [-1]: '去年', 0: '今年', 1: '明年' },
  quarter: { [-1]: '上季度', 0: '本季度', 1: '下季度' },
  month: { [-1]: '上个月', 0: '本月', 1: '下个月' },
  week: { [-1]: '上周', 0: '本周', 1: '下周' },
  day: { [-2]: '前天', [-1]: '昨天', 0: '今天', 1: '明天', 2: '后天' },
  hour: { 0: '这一小时' },
  minute: { 0: '此刻' },
  second: { 0: '现在' },
};

const enRelativeAuto: Record<string, Partial<Record<number, string>>> = {
  year: { [-1]: 'last year', 0: 'this year', 1: 'next year' },
  quarter: { [-1]: 'last quarter', 0: 'this quarter', 1: 'next quarter' },
  month: { [-1]: 'last month', 0: 'this month', 1: 'next month' },
  week: { [-1]: 'last week', 0: 'this week', 1: 'next week' },
  day: { [-1]: 'yesterday', 0: 'today', 1: 'tomorrow' },
  hour: { 0: 'this hour' },
  minute: { 0: 'this minute' },
  second: { 0: 'now' },
};

function formatRelativeDateFallback(locale: ResolvedLocale, value: number, unit: Intl.RelativeTimeFormatUnit): string {
  const baseUnit = unit.endsWith('s') ? unit.slice(0, -1) : unit;
  const autoMap = locale === 'zh-CN' ? zhRelativeAuto : enRelativeAuto;
  const special = autoMap[baseUnit]?.[value];
  if (special) return special;

  const abs = Math.abs(value);
  if (locale === 'zh-CN') {
    const unitLabel = zhRelativeUnits[baseUnit] ?? baseUnit;
    return value < 0 ? `${abs}${unitLabel}前` : `${abs}${unitLabel}后`;
  }
  const unitLabel = abs === 1 ? baseUnit : `${baseUnit}s`;
  return value < 0 ? `${abs} ${unitLabel} ago` : `in ${abs} ${unitLabel}`;
}

export function formatRelativeDate(value: number, unit: Intl.RelativeTimeFormatUnit): string {
  const locale = getIntlLocale();
  if (typeof Intl !== 'undefined' && typeof Intl.RelativeTimeFormat === 'function') {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(value, unit);
  }
  return formatRelativeDateFallback(locale, value, unit);
}
