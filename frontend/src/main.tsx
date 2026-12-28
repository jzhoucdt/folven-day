import './polyfills';
import './lib/focusModality';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MotionConfig } from 'motion/react';
import './workspace.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ensureLocaleLoaded, initializeI18n, useI18nStore } from './i18n';
import { startLanguageSync } from './i18n/languageSync';
import { apiClient, ensureApiClientReady } from './lib/apiClient';
import { getSyncEngine } from './storage/syncEngine';
import { startCustomThemeSync } from './theme/customThemeSync';
import { ensureCacheOwner } from './sessionLifecycle';

declare global {
  interface Window {
    __DAILYOS_BOOT_SUCCEEDED__?: () => void;
    __DAILYOS_SHOW_BOOT_ERROR__?: (error: unknown) => void;
  }
}

const root = document.getElementById('root');
if (!root) throw new Error('DailyOS root element is missing');

let stopI18n = () => {};
let stopThemeSync = () => {};
let stopLanguageSync = () => {};
let unsubscribe = () => {};
let disposed = false;

export const appReady = Promise.all([ensureLocaleLoaded(), ensureApiClientReady()]).then(() => {
  if (disposed) return;
  stopI18n = initializeI18n(null);

  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary scope="root">
        <MotionConfig reducedMotion="user">
          <App />
        </MotionConfig>
      </ErrorBoundary>
    </StrictMode>,
  );
  window.__DAILYOS_BOOT_SUCCEEDED__?.();

  unsubscribe = apiClient.subscribeSession((authenticated) => {
    stopThemeSync();
    stopLanguageSync();
    getSyncEngine().stop();
    if (authenticated) {
      const userId = apiClient.getUserId();
      void (async () => {
        if (userId) {
          await ensureCacheOwner(userId);
          if (apiClient.getUserId() !== userId) return;
          const scope = JSON.stringify([apiClient.resolveUrl('').href, userId]);
          stopThemeSync = startCustomThemeSync(apiClient, scope);
          stopLanguageSync = startLanguageSync(apiClient, scope);
        }
        const engine = getSyncEngine();
        engine.start();
        void engine.syncNativeOutbox();
      })();
    } else useI18nStore.getState().selectScope(null);
    if (!authenticated) void getSyncEngine().syncNativeOutbox();
  });
});

void appReady.catch((error: unknown) => window.__DAILYOS_SHOW_BOOT_ERROR__?.(error));

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    disposed = true;
    unsubscribe();
    stopThemeSync();
    stopLanguageSync();
    stopI18n();
    getSyncEngine().stop();
  });
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).then(async () => {
    const registration = await navigator.serviceWorker.ready;
    registration.active?.postMessage({ type: 'cache-locale', locale: useI18nStore.getState().locale });
  }).catch((error: unknown) => {
    console.warn('DailyOS could not enable offline app loading.', error);
  });
}
