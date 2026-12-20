import { getCurrentWindow } from '@tauri-apps/api/window';
import './nativeFetch';
import './nativeEvents';
import * as bridge from '../src/native/tauriBridge';

if (bridge.isTauri()) bridge.setTauriDesktopWindow(getCurrentWindow());

async function mountDesktop() {
  await import('../src/main');

  const { getLocale, useI18nStore } = await import('../src/i18n');
  const syncLocale = () => { void bridge.setDesktopLocale(getLocale()).catch(() => undefined); };
  syncLocale();
  const stopLocaleSync = useI18nStore.subscribe((state, previous) => {
    if (state.locale !== previous.locale) syncLocale();
  });
  if (import.meta.hot) import.meta.hot.dispose(stopLocaleSync);
  await bridge.installTauriMainListeners();
}

void mountDesktop();
