// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  startPreferenceCloudSync,
  type PreferenceSyncContext,
  type ScopedPreferenceState,
  type ScopedPreferenceStore,
} from './preferenceCloudSync';

interface FakeStore extends ScopedPreferenceStore<ScopedPreferenceState> {
  emitEdit: () => void;
  setScope: (scope: string | null) => void;
  listenerCount: () => number;
}

function createFakeStore(initialScope: string | null = null): FakeStore {
  const listeners = new Set<(state: ScopedPreferenceState, previous: ScopedPreferenceState) => void>();
  let state: ScopedPreferenceState = {
    scope: initialScope,
    editCount: 0,
    selectScope: (scope: string) => {
      const previous = state;
      state = { ...state, scope };
      for (const listener of listeners) listener(state, previous);
    },
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    emitEdit: () => {
      const previous = state;
      state = { ...state, editCount: state.editCount + 1 };
      for (const listener of listeners) listener(state, previous);
    },
    setScope: (scope: string | null) => {
      const previous = state;
      state = { ...state, scope };
      for (const listener of listeners) listener(state, previous);
    },
    listenerCount: () => listeners.size,
  };
}

let stop: (() => void) | undefined;

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('startPreferenceCloudSync', () => {
  it('gates startup and subsequent syncs on session availability', async () => {
    const store = createFakeStore();
    const onSync = vi.fn<(context: PreferenceSyncContext) => Promise<void>>().mockResolvedValue(undefined);
    let token: string | undefined;

    stop = startPreferenceCloudSync({
      api: { getAccessToken: () => token },
      scope: 'account-a',
      store,
      onSync,
    });
    expect(store.getState().scope).toBeNull();
    expect(store.listenerCount()).toBe(0);
    expect(onSync).not.toHaveBeenCalled();

    token = 'access-token';
    stop = startPreferenceCloudSync({
      api: { getAccessToken: () => token },
      scope: 'account-a',
      store,
      onSync,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(store.getState().scope).toBe('account-a');
    expect(onSync).toHaveBeenCalledTimes(1);

    token = undefined;
    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onSync).toHaveBeenCalledTimes(1);
  });

  it('skips syncing while offline and resumes on online event', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    const store = createFakeStore();
    const onSync = vi.fn<(context: PreferenceSyncContext) => Promise<void>>().mockResolvedValue(undefined);

    stop = startPreferenceCloudSync({
      api: {},
      scope: 'account-a',
      store,
      onSync,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onSync).not.toHaveBeenCalled();

    window.dispatchEvent(new Event('focus'));
    await vi.advanceTimersByTimeAsync(30_000);
    expect(onSync).not.toHaveBeenCalled();

    online.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(onSync).toHaveBeenLastCalledWith(expect.objectContaining({ pushRequested: false }));
  });

  it('resets the 400ms debounce timer on rapid edits and reports isDebouncing while pending', async () => {
    const store = createFakeStore();
    let resolveInitial: () => void = () => {};
    let initialContext: PreferenceSyncContext | undefined;
    const onSync = vi.fn<(context: PreferenceSyncContext) => Promise<void>>()
      .mockImplementationOnce((context) => {
        initialContext = context;
        return new Promise((resolve) => {
          resolveInitial = resolve;
        });
      })
      .mockResolvedValue(undefined);

    stop = startPreferenceCloudSync({
      api: {},
      scope: 'account-a',
      store,
      onSync,
    });
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(initialContext?.isDebouncing()).toBe(false);

    store.emitEdit();
    expect(initialContext?.isDebouncing()).toBe(true);
    resolveInitial();
    await vi.advanceTimersByTimeAsync(200);
    expect(onSync).toHaveBeenCalledTimes(1);

    store.emitEdit();
    await vi.advanceTimersByTimeAsync(399);
    expect(onSync).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(1);
    expect(onSync).toHaveBeenCalledTimes(2);
    expect(onSync).toHaveBeenLastCalledWith(expect.objectContaining({ pushRequested: true }));
    expect(initialContext?.isDebouncing()).toBe(false);
  });

  it('coalesces concurrent sync triggers into a single follow-up run and swallows errors', async () => {
    const store = createFakeStore();
    let rejectFirst: (error: Error) => void = () => {};
    const onSync = vi.fn<(context: PreferenceSyncContext) => Promise<void>>()
      .mockImplementationOnce(() => new Promise((_resolve, reject) => {
        rejectFirst = reject;
      }))
      .mockResolvedValue(undefined);

    stop = startPreferenceCloudSync({
      api: {},
      scope: 'account-a',
      store,
      onSync,
    });
    expect(onSync).toHaveBeenCalledTimes(1);

    // Multiple triggers while the first run is in flight coalesce into one follow-up sync.
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    store.emitEdit();
    await vi.advanceTimersByTimeAsync(400);
    expect(onSync).toHaveBeenCalledTimes(1);

    rejectFirst(new Error('network error'));
    await vi.advanceTimersByTimeAsync(0);
    expect(onSync).toHaveBeenCalledTimes(2);
    expect(onSync).toHaveBeenLastCalledWith(expect.objectContaining({ pushRequested: true }));
  });

  it('aborts the lifecycle signal and cleans up listeners and timers on teardown', async () => {
    const store = createFakeStore();
    let capturedSignal: AbortSignal | undefined;
    const onSync = vi.fn<(context: PreferenceSyncContext) => Promise<void>>().mockImplementation(async ({ signal }) => {
      capturedSignal = signal;
    });

    stop = startPreferenceCloudSync({
      api: {},
      scope: 'account-a',
      store,
      onSync,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(onSync).toHaveBeenCalledTimes(1);
    expect(capturedSignal?.aborted).toBe(false);
    expect(store.listenerCount()).toBe(1);

    store.emitEdit();
    stop();
    stop = undefined;

    expect(capturedSignal?.aborted).toBe(true);
    expect(store.listenerCount()).toBe(0);

    // Pending debounce timer, polling interval, focus, online, and subsequent edits must not trigger sync.
    window.dispatchEvent(new Event('focus'));
    window.dispatchEvent(new Event('online'));
    store.emitEdit();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onSync).toHaveBeenCalledTimes(1);
  });
});
