import type { ApiClient } from './apiClient';
import { isDemoMode } from '../demo/demoMode';

const defaultEditDebounceMs = 400;
const defaultPollMs = 30_000;

export type PreferenceSyncApi = Pick<ApiClient, 'request'> & Partial<Pick<ApiClient, 'getAccessToken'>>;

export interface ScopedPreferenceState {
  scope: string | null;
  editCount: number;
  selectScope: (scope: string) => void;
}

export interface ScopedPreferenceStore<TState extends ScopedPreferenceState = ScopedPreferenceState> {
  getState: () => TState;
  subscribe: (listener: (state: TState, previous: TState) => void) => () => void;
}

export interface PreferenceSyncContext {
  signal: AbortSignal;
  pushRequested: boolean;
  isDebouncing: () => boolean;
}

export interface StartPreferenceCloudSyncOptions<TState extends ScopedPreferenceState = ScopedPreferenceState> {
  api: Partial<Pick<ApiClient, 'getAccessToken'>>;
  scope: string;
  store: ScopedPreferenceStore<TState>;
  onSync: (context: PreferenceSyncContext) => Promise<void>;
  editDebounceMs?: number;
  pollMs?: number;
}

export function startPreferenceCloudSync<TState extends ScopedPreferenceState>({
  api,
  scope,
  store,
  onSync,
  editDebounceMs = defaultEditDebounceMs,
  pollMs = defaultPollMs,
}: StartPreferenceCloudSyncOptions<TState>): () => void {
  const hasSession = () => !api.getAccessToken || Boolean(api.getAccessToken());
  if (!hasSession()) return () => {};

  const lifecycle = new AbortController();
  const { signal } = lifecycle;
  let debounce: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let runAgain = false;
  let pushRequested = false;

  store.getState().selectScope(scope);

  async function synchronize(): Promise<void> {
    if (
      signal.aborted
      || !hasSession()
      || debounce !== undefined
      || (!isDemoMode() && navigator.onLine === false)
      || store.getState().scope !== scope
    ) {
      return;
    }
    if (running) {
      runAgain = true;
      return;
    }

    running = true;
    try {
      const push = pushRequested;
      pushRequested = false;
      await onSync({
        signal,
        pushRequested: push,
        isDebouncing: () => debounce !== undefined,
      });
    } catch {
      // The persisted revision can retry on the next poll, focus, edit, or reconnect.
    } finally {
      running = false;
      if (runAgain) {
        runAgain = false;
        void synchronize();
      }
    }
  }

  const unsubscribe = store.subscribe((state, previous) => {
    if (state.scope !== scope || state.editCount === previous.editCount) return;
    clearTimeout(debounce);
    debounce = setTimeout(() => {
      debounce = undefined;
      pushRequested = true;
      void synchronize();
    }, editDebounceMs);
  });
  const poll = setInterval(synchronize, pollMs);
  window.addEventListener('focus', synchronize);
  window.addEventListener('online', synchronize);
  void synchronize();

  return () => {
    lifecycle.abort();
    unsubscribe();
    clearTimeout(debounce);
    clearInterval(poll);
    window.removeEventListener('focus', synchronize);
    window.removeEventListener('online', synchronize);
  };
}
