import { apiClient, type ApiClient } from '../lib/apiClient';

export interface SyncSocketEvent {
  type: 'sync_available' | 'focus_state_changed' | 'preferences_updated';
  payload?: unknown;
  data?: unknown;
}

export type WebSocketConnectionState = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export const HEARTBEAT_INTERVAL_MS = 25_000;
export const PONG_TIMEOUT_MS = 10_000;

interface WebSocketClientOptions {
  api?: ApiClient;
  onEvent: (event: SyncSocketEvent) => void;
  onReconnect?: () => void;
  onConnectionChange?: (connected: boolean) => void;
  onStateChange?: (state: WebSocketConnectionState) => void;
  onRevoked?: (code: number) => void;
  onRestricted?: (code: number, reason: string) => void;
}

export class WebSocketClient {
  private readonly api: ApiClient;
  private socket?: WebSocket;
  private timer?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private pongTimer?: ReturnType<typeof setTimeout>;
  private waitingForPong = false;
  private running = false;
  private attempts = 0;
  private connectedBefore = false;
  private state: WebSocketConnectionState = 'disconnected';

  constructor(private readonly options: WebSocketClientOptions) {
    this.api = options.api ?? apiClient;
  }

  start(): void {
    if (this.running || !this.api.getAccessToken() || typeof WebSocket === 'undefined') return;
    this.running = true;
    this.connect();
  }

  stop = (): void => {
    this.running = false;
    this.attempts = 0;
    this.connectedBefore = false;
    clearTimeout(this.timer);
    this.timer = undefined;
    this.clearHeartbeat();
    const socket = this.socket;
    this.socket = undefined;
    socket?.close();
    this.setState('disconnected');
    this.options.onConnectionChange?.(false);
  };

  private setState(next: WebSocketConnectionState): void {
    if (this.state === next) return;
    this.state = next;
    this.options.onStateChange?.(next);
  }

  private clearPongTimeout(): void {
    clearTimeout(this.pongTimer);
    this.pongTimer = undefined;
    this.waitingForPong = false;
  }

  private clearHeartbeat(): void {
    clearInterval(this.heartbeat);
    this.heartbeat = undefined;
    this.clearPongTimeout();
  }

  private handlePongTimeout(socket: WebSocket, startedAt: number): void {
    if (this.socket !== socket) return;
    this.clearHeartbeat();
    this.socket = undefined;
    this.options.onConnectionChange?.(false);
    try {
      socket.close();
    } catch { /* socket may already be closing */ }
    if (!this.running) {
      this.setState('disconnected');
      return;
    }
    if (Date.now() - startedAt >= 30_000) this.attempts = 0;
    this.setState('reconnecting');
    this.reconnect();
  }

  private connect(): void {
    if (!this.running) return;
    const token = this.api.getAccessToken();
    if (!token) {
      this.stop();
      return;
    }
    this.setState(this.connectedBefore || this.attempts > 0 ? 'reconnecting' : 'connecting');
    const url = this.api.resolveUrl('/ws');
    url.searchParams.set('token', token);
    url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.setState('reconnecting');
      this.reconnect();
      return;
    }
    this.socket = socket;
    const startedAt = Date.now();
    socket.addEventListener('open', () => {
      if (this.socket !== socket) return;
      if (this.connectedBefore || this.attempts > 0) this.options.onReconnect?.();
      this.connectedBefore = true;
      this.setState('connected');
      this.options.onConnectionChange?.(true);
      this.clearHeartbeat();
      this.heartbeat = setInterval(() => {
        if (this.socket !== socket || socket.readyState !== WebSocket.OPEN) return;
        if (this.waitingForPong) return;
        this.waitingForPong = true;
        this.pongTimer = setTimeout(() => {
          this.handlePongTimeout(socket, startedAt);
        }, PONG_TIMEOUT_MS);
        try {
          socket.send('ping');
        } catch {
          this.handlePongTimeout(socket, startedAt);
        }
      }, HEARTBEAT_INTERVAL_MS);
    });
    socket.addEventListener('message', (message) => {
      if (this.socket !== socket || typeof message.data !== 'string') return;
      if (message.data === 'pong') {
        this.clearPongTimeout();
        return;
      }
      let event: Partial<SyncSocketEvent> | null;
      try {
        event = JSON.parse(message.data);
      } catch {
        return;
      }
      if (event?.type === 'sync_available' || event?.type === 'focus_state_changed' || event?.type === 'preferences_updated') {
        this.clearPongTimeout();
        this.options.onEvent(event as SyncSocketEvent);
      }
    });
    socket.addEventListener('close', (event) => {
      if (this.socket !== socket) return;
      this.clearHeartbeat();
      this.socket = undefined;
      this.options.onConnectionChange?.(false);
      if ([4001, 4401].includes(event.code)) {
        this.running = false;
        this.setState('disconnected');
        this.options.onRevoked?.(event.code);
        return;
      }
      if ([4402, 4403, 4426].includes(event.code)) {
        this.running = false;
        this.setState('disconnected');
        this.options.onRestricted?.(event.code, typeof event.reason === 'string' ? event.reason : '');
        return;
      }
      if (Date.now() - startedAt >= 30_000) this.attempts = 0;
      this.setState('reconnecting');
      this.reconnect();
    });
  }

  private reconnect(): void {
    if (!this.running) return;
    clearTimeout(this.timer);
    const delay = Math.min(30_000, 500 * 2 ** Math.min(this.attempts++, 6));
    this.timer = setTimeout(() => {
      this.timer = undefined;
      this.connect();
    }, delay * (0.75 + Math.random() * 0.25));
  }
}
