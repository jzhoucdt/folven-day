import './polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './workspace.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initializeI18n, useI18nStore } from './i18n';
import { startLanguageSync } from './i18n/languageSync';
import { apiClient } from './lib/apiClient';
import { getSyncEngine, setSessionRevokedHandler } from './storage/syncEngine';
import { startCustomThemeSync } from './theme/customThemeSync';
import { ensureCacheOwner, forceSessionRevocation } from './sessionLifecycle';

declare global {
  interface Window {
    __DAILYOS_BOOT_SUCCEEDED__?: () => void;
    __DAILYOS_SHOW_BOOT_ERROR__?: (error: unknown) => void;
  }
}

const root = document.getElementById('root');
if (!root) throw new Error('DailyOS root element is missing');
const stopI18n = initializeI18n();
setSessionRevokedHandler(() => { void forceSessionRevocation(); });

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary scope="root">
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
window.__DAILYOS_BOOT_SUCCEEDED__?.();

let stopThemeSync = () => {};
let stopLanguageSync = () => {};
const unsubscribe = apiClient.subscribeSession((authenticated) => {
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

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribe();
    stopThemeSync();
    stopLanguageSync();
    stopI18n();
    getSyncEngine().stop();
  });
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error: unknown) => {
    console.warn('DailyOS could not enable offline app loading.', error);
  });
}
