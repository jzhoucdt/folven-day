import { startPreferenceCloudSync, type PreferenceSyncApi } from '../lib/preferenceCloudSync';
import { useI18nStore } from './index';
import { isLanguagePreference } from './types';

const endpoint = '/api/v1/preferences';

interface CloudPreferences {
  prefs_json?: { language?: unknown; language_updated_at?: unknown };
}

function cloudRevision(response: CloudPreferences) {
  const { language, language_updated_at } = response.prefs_json ?? {};
  if (!isLanguagePreference(language)) return undefined;
  const parsed = typeof language_updated_at === 'string' ? Date.parse(language_updated_at) : NaN;
  return { preference: language, updatedAt: Number.isFinite(parsed) ? parsed : null };
}

export function startLanguageSync(api: PreferenceSyncApi, scope: string): () => void {
  const store = useI18nStore;

  return startPreferenceCloudSync({
    api,
    scope,
    store,
    onSync: async ({ signal, isDebouncing }) => {
      const cloud = cloudRevision(await api.request<CloudPreferences>(endpoint, { signal, cache: 'no-store' }));
      if (signal.aborted || store.getState().scope !== scope) return;
      const { preference, updatedAt } = store.getState();
      if (cloud && (updatedAt === null || (cloud.updatedAt !== null && cloud.updatedAt >= updatedAt))) {
        store.getState().acceptCloudLanguage(scope, cloud);
        return;
      }
      if (isDebouncing() || updatedAt === null) return;

      const response = await api.request<CloudPreferences>(endpoint, {
        method: 'PATCH',
        signal,
        json: { prefs_json: { language: preference, language_updated_at: new Date(updatedAt).toISOString() } },
      });
      const saved = cloudRevision(response);
      if (saved && !signal.aborted) store.getState().acceptCloudLanguage(scope, saved);
    },
  });
}
