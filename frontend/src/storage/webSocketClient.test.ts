import { afterEach, describe, expect, it, vi } from 'vitest';
import { WebSocketClient } from './webSocketClient';

class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  readyState = 0;
  listeners = new Map<string, (event: { code: number; data?: string; reason?: string }) => void>();
  constructor(_url: URL) { FakeWebSocket.instances.push(this); }
  addEventListener(type: string, listener: (event: { code: number; data?: string; reason?: string }) => void) {
    this.listeners.set(type, listener);
  }
  close() { this.listeners.get('close')?.({ code: 1000 }); }
  send() {}
  emitClose(code: number, reason?: string) { this.listeners.get('close')?.({ code, reason }); }
}

describe('WebSocketClient close classification', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
    FakeWebSocket.instances = [];
  });

  it.each([4001, 4401])('reports revocation close code %i without reconnecting', (code) => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const onRevoked = vi.fn();
    const client = new WebSocketClient({
      api: {
        getAccessToken: () => 'token',
        resolveUrl: () => new URL('https://daily.example.com/ws'),
      } as never,
      onEvent: () => undefined,
      onRevoked,
    });

    client.start();
    FakeWebSocket.instances[0]!.emitClose(code);
    vi.advanceTimersByTime(60_000);

    expect(onRevoked).toHaveBeenCalledExactlyOnceWith(code);
    expect(FakeWebSocket.instances).toHaveLength(1);
  });

  it.each([4402, 4403, 4426])('reports restriction close code %i without revoking or reconnecting', (code) => {
    vi.useFakeTimers();
    vi.stubGlobal('WebSocket', FakeWebSocket);
    const onRevoked = vi.fn();
    const onRestricted = vi.fn();
    const client = new WebSocketClient({
      api: {
        getAccessToken: () => 'token',
        resolveUrl: () => new URL('https://daily.example.com/ws'),
      } as never,
      onEvent: () => undefined,
      onRevoked,
      onRestricted,
    });
    client.start();
    FakeWebSocket.instances[0]!.emitClose(code, '{"code":"ENTITLEMENT_DISABLED"}');
    vi.advanceTimersByTime(60_000);
    expect(onRevoked).not.toHaveBeenCalled();
    expect(onRestricted).toHaveBeenCalledExactlyOnceWith(code, '{"code":"ENTITLEMENT_DISABLED"}');
    expect(FakeWebSocket.instances).toHaveLength(1);
  });
});
