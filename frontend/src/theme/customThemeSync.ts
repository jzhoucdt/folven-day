import { startPreferenceCloudSync, type PreferenceSyncApi } from '../lib/preferenceCloudSync';
import { sanitizeOverrides, type ThemeOverrides } from './customTheme';
import { useCustomThemeStore } from './customThemeStore';

const themeEndpoint = '/api/v1/auth/theme';

interface CloudTheme {
  custom_theme: { light: ThemeOverrides; dark: ThemeOverrides } | null;
  updated_at: string | null;
}

export function startCustomThemeSync(api: PreferenceSyncApi, scope: string): () => void {
  const store = useCustomThemeStore;

  function applyCloud(response: CloudTheme, signal: AbortSignal): void {
    const updatedAt = Date.parse(response.updated_at ?? '');
    if (signal.aborted || !Number.isFinite(updatedAt)) return;
    store.getState().acceptCloudTheme(scope, {
      updatedAt,
      theme: {
        version: 1,
        light: sanitizeOverrides(response.custom_theme?.light),
        dark: sanitizeOverrides(response.custom_theme?.dark),
      },
    });
  }

  return startPreferenceCloudSync({
    api,
    scope,
    store,
    onSync: async ({ signal, pushRequested, isDebouncing }) => {
      let local = store.getState();
      if (!pushRequested || local.updatedAt === null) {
        const cloud = await api.request<CloudTheme>(themeEndpoint, { signal, cache: 'no-store' });
        if (signal.aborted || store.getState().scope !== scope) return;
        const cloudTime = Date.parse(cloud.updated_at ?? '');
        local = store.getState();
        if (Number.isFinite(cloudTime) && (local.updatedAt === null || cloudTime >= local.updatedAt)) {
          applyCloud(cloud, signal);
          return;
        }
        if (isDebouncing()) return;
      }

      const { light, dark } = local.theme;
      if (local.updatedAt === null && !Object.keys(light).length && !Object.keys(dark).length) return;
      // An upgraded cache has no reliable edit time. It can seed an empty account without outranking real edits.
      const updated_at = new Date(local.updatedAt ?? 0).toISOString();
      const cloud = await api.request<CloudTheme>(themeEndpoint, {
        method: 'PUT',
        signal,
        json: { custom_theme: { light, dark }, updated_at },
      });
      applyCloud(cloud, signal);
    },
  });
}
