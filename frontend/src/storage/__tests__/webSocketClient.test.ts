import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../lib/apiClient';
import { HEARTBEAT_INTERVAL_MS, PONG_TIMEOUT_MS, WebSocketClient, type WebSocketConnectionState } from '../webSocketClient';

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static instances: MockWebSocket[] = [];

  readonly url: string;
  readyState = MockWebSocket.CONNECTING;
  sent: string[] = [];
  closeCalls = 0;
  private listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor(url: string | URL) {
    this.url = String(url);
    MockWebSocket.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const bucket = this.listeners.get(type) ?? new Set();
    bucket.add(listener);
    this.listeners.set(type, bucket);
  }

  send(data: string): void {
    this.sent.push(data);
  }

  close(): void {
    this.closeCalls += 1;
    this.readyState = MockWebSocket.CLOSED;
  }

  emitOpen(): void {
    this.readyState = MockWebSocket.OPEN;
    for (const listener of this.listeners.get('open') ?? []) listener({});
  }

  emitMessage(data: string): void {
    for (const listener of this.listeners.get('message') ?? []) listener({ data });
  }

  emitClose(code = 1006, reason = ''): void {
    this.readyState = MockWebSocket.CLOSED;
    for (const listener of this.listeners.get('close') ?? []) listener({ code, reason });
  }
}

describe('WebSocketClient heartbeat and pong timeout', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    MockWebSocket.instances = [];
    vi.stubGlobal('WebSocket', MockWebSocket);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function createClient() {
    const api = new ApiClient({
      baseUrl: 'https://dailyos.example',
      tokens: { accessToken: 'token-1', refreshToken: 'refresh-1' },
    });
    const onEvent = vi.fn();
    const onConnectionChange = vi.fn();
    const onStateChange = vi.fn<(state: WebSocketConnectionState) => void>();
    const onReconnect = vi.fn();
    const client = new WebSocketClient({ api, onEvent, onConnectionChange, onStateChange, onReconnect });
    return { client, onEvent, onConnectionChange, onStateChange, onReconnect };
  }

  it('closes a silent socket after a missed pong, notifies disconnection, and reconnects with backoff', () => {
    vi.spyOn(Math, 'random').mockReturnValue(1);
    const { client, onConnectionChange, onStateChange } = createClient();

    client.start();
    expect(MockWebSocket.instances).toHaveLength(1);
    expect(onStateChange).toHaveBeenCalledWith('connecting');

    const firstSocket = MockWebSocket.instances[0]!;
    firstSocket.emitOpen();
    expect(onConnectionChange).toHaveBeenLastCalledWith(true);
    expect(onStateChange).toHaveBeenLastCalledWith('connected');

    // First heartbeat ping is sent at 25s.
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(firstSocket.sent).toEqual(['ping']);
    expect(firstSocket.closeCalls).toBe(0);

    // No pong arrives within 10s -> socket is closed and reconnect is scheduled.
    vi.advanceTimersByTime(PONG_TIMEOUT_MS);
    expect(firstSocket.closeCalls).toBe(1);
    expect(onConnectionChange).toHaveBeenLastCalledWith(false);
    expect(onStateChange).toHaveBeenLastCalledWith('reconnecting');

    // First reconnect fires after 500ms (with random=1 -> multiplier 1.0).
    vi.advanceTimersByTime(499);
    expect(MockWebSocket.instances).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(MockWebSocket.instances).toHaveLength(2);

    // Second socket fails immediately -> exponential backoff increases to 1000ms.
    const secondSocket = MockWebSocket.instances[1]!;
    secondSocket.emitClose(1006);
    vi.advanceTimersByTime(999);
    expect(MockWebSocket.instances).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(MockWebSocket.instances).toHaveLength(3);

    client.stop();
  });

  it('keeps the socket alive when pong or valid server events arrive before the deadline', () => {
    const { client, onEvent, onConnectionChange } = createClient();

    client.start();
    const socket = MockWebSocket.instances[0]!;
    socket.emitOpen();

    // Cycle 1: reply with plain text "pong"
    vi.advanceTimersByTime(HEARTBEAT_INTERVAL_MS);
    expect(socket.sent).toEqual(['ping']);
    vi.advanceTimersByTime(PONG_TIMEOUT_MS - 1000);
    socket.emitMessage('pong');
    vi.advanceTimersByTime(2000);
    expect(socket.closeCalls).toBe(0);
    expect(onConnectionChange).toHaveBeenLastCalledWith(true);

    // Cycle 2: reply with a valid server event frame before pong timeout (t=36s -> t=50s triggers 2nd ping)
    vi.advanceTimersByTime(14_000);
    expect(socket.sent).toEqual(['ping', 'ping']);
    vi.advanceTimersByTime(5000);
    socket.emitMessage(JSON.stringify({ type: 'sync_available', data: { latest_seq: 1 } }));
    expect(onEvent).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(PONG_TIMEOUT_MS);
    expect(socket.closeCalls).toBe(0);
    expect(onConnectionChange).toHaveBeenLastCalledWith(true);

    client.stop();
  });
});
