import './polyfills';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './workspace.css';
import App from './App';
import { ErrorBoundary } from './components/ErrorBoundary';
import { initializeI18n, useI18nStore } from './i18n';
import { startLanguageSync } from './i18n/languageSync';
import { apiClient } from './lib/apiClient';
import { db } from './storage/db';
import { reportStorageError } from './storage/idbResilience';
import { syncEngine } from './storage/syncEngine';
import { startCustomThemeSync } from './theme/customThemeSync';
import { ensureCacheOwner } from './sessionLifecycle';

declare global {
  interface Window {
    __DAILYOS_BOOT_SUCCEEDED__?: () => void;
    __DAILYOS_SHOW_BOOT_ERROR__?: (error: unknown) => void;
  }
}

let stopI18n = () => {};
try {
  const root = document.getElementById('root');
  if (!root) throw new Error('DailyOS root element is missing');
  stopI18n = initializeI18n();

  createRoot(root).render(
    <StrictMode>
      <ErrorBoundary>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
  window.__DAILYOS_BOOT_SUCCEEDED__?.();
} catch (error) {
  window.__DAILYOS_SHOW_BOOT_ERROR__?.(error);
  throw error;
}

let stopThemeSync = () => {};
let stopLanguageSync = () => {};
const unsubscribe = apiClient.subscribeSession((authenticated) => {
  stopThemeSync();
  stopLanguageSync();
  syncEngine.stop();
  if (authenticated) {
    const userId = apiClient.getUserId();
    void (async () => {
      try {
        if (userId) {
          await ensureCacheOwner(userId);
          if (apiClient.getUserId() !== userId) return;
          const scope = JSON.stringify([apiClient.resolveUrl('').href, userId]);
          stopThemeSync = startCustomThemeSync(apiClient, scope);
          stopLanguageSync = startLanguageSync(apiClient, scope);
        }
        syncEngine.start();
        void syncEngine.syncNativeOutbox();
      } catch (error) {
        console.error('DailyOS session startup failed:', error);
        reportStorageError(error, db.name);
      }
    })();
  } else useI18nStore.getState().selectScope(null);
  if (!authenticated) void syncEngine.syncNativeOutbox();
});

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    unsubscribe();
    stopThemeSync();
    stopLanguageSync();
    stopI18n();
    syncEngine.stop();
  });
}

if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((error: unknown) => {
    console.warn('DailyOS could not enable offline app loading.', error);
  });
}
