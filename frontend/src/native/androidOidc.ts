import { isAndroidCapacitor } from './androidBridge';
import type { DesktopOidcCallback } from './tauriBridge';

export const ANDROID_OIDC_REDIRECT = 'folvenday://oidc/callback';
const STORAGE_KEY = 'dailyos.android_oidc_pending';
const PENDING_TTL_MS = 5 * 60 * 1000;
const RESUME_GRACE_MS = 600;

interface OidcCallbackPayload { code?: string | null; error?: string | null; state?: string | null }
interface NativeCallbackPayload extends OidcCallbackPayload { pending?: boolean }
interface OidcBrowserPlugin {
  startAuth(options: { url: string }): Promise<{ launched: boolean }>;
  consumePendingCallback(): Promise<NativeCallbackPayload>;
  cancelAuth(): Promise<void>;
  addListener(event: 'oidcCallback', callback: (payload: OidcCallbackPayload) => void): Promise<{ remove(): void | Promise<void> }>;
  addListener(event: 'browserResumed', callback: () => void): Promise<{ remove(): void | Promise<void> }>;
}
interface CapacitorRuntime {
  Plugins?: { OidcBrowser?: OidcBrowserPlugin };
  registerPlugin?: <T>(name: string) => T;
}
interface PendingAttempt { serverBaseUrl: string; state: string; verifier: string; createdAt: number }
interface ActiveAttempt { resolve: (value: DesktopOidcCallback) => void; plugin?: OidcBrowserPlugin; listeners: Array<{ remove(): void | Promise<void> }>; timer?: number; settled: boolean }
let activeAttempt: ActiveAttempt | undefined;
let attemptGeneration = 0;

function getPlugin(): OidcBrowserPlugin | undefined {
  if (typeof window === 'undefined') return undefined;
  const capacitor = (window as Window & { Capacitor?: CapacitorRuntime }).Capacitor;
  try { return capacitor?.Plugins?.OidcBrowser ?? capacitor?.registerPlugin?.<OidcBrowserPlugin>('OidcBrowser'); }
  catch { return undefined; }
}

function randomBase64Url(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function fallbackSha256(input: Uint8Array): Uint8Array {
  const constants = [0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2];
  const bitLength = input.length * 8;
  const paddedLength = Math.ceil((input.length + 9) / 64) * 64;
  const data = new Uint8Array(paddedLength); data.set(input); data[input.length] = 0x80;
  const view = new DataView(data.buffer); view.setUint32(paddedLength - 8, Math.floor(bitLength / 0x100000000)); view.setUint32(paddedLength - 4, bitLength >>> 0);
  const hash = [0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19];
  const words = new Uint32Array(64); const rotate = (v: number, n: number) => (v >>> n) | (v << (32 - n));
  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i++) words[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i++) {
      const x = words[i - 15]!; const y = words[i - 2]!;
      const s0 = rotate(x, 7) ^ rotate(x, 18) ^ (x >>> 3); const s1 = rotate(y, 17) ^ rotate(y, 19) ^ (y >>> 10);
      words[i] = (words[i - 16]! + s0 + words[i - 7]! + s1) >>> 0;
    }
    let [a,b,c,d,e,f,g,h] = hash as [number,number,number,number,number,number,number,number];
    for (let i = 0; i < 64; i++) {
      const s1 = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25); const ch = (e & f) ^ (~e & g);
      const t1 = (h + s1 + ch + constants[i]! + words[i]!) >>> 0;
      const s0 = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22); const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (s0 + maj) >>> 0;
      h=g; g=f; f=e; e=(d+t1)>>>0; d=c; c=b; b=a; a=(t1+t2)>>>0;
    }
    hash[0]=(hash[0]!+a)>>>0; hash[1]=(hash[1]!+b)>>>0; hash[2]=(hash[2]!+c)>>>0; hash[3]=(hash[3]!+d)>>>0;
    hash[4]=(hash[4]!+e)>>>0; hash[5]=(hash[5]!+f)>>>0; hash[6]=(hash[6]!+g)>>>0; hash[7]=(hash[7]!+h)>>>0;
  }
  const result = new Uint8Array(32); const output = new DataView(result.buffer);
  hash.forEach((value, index) => output.setUint32(index * 4, value)); return result;
}

function base64Url(bytes: Uint8Array): string {
  let binary = ''; for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

async function createChallenge(verifier: string): Promise<string> {
  const bytes = new TextEncoder().encode(verifier);
  const subtle = globalThis.crypto?.subtle;
  return base64Url(subtle ? new Uint8Array(await subtle.digest('SHA-256', bytes)) : fallbackSha256(bytes));
}

export function constantTimeEqual(a: string, b: string): boolean {
  let difference = a.length ^ b.length;
  const length = Math.max(a.length, b.length);
  for (let index = 0; index < length; index++) difference |= (a.charCodeAt(index) || 0) ^ (b.charCodeAt(index) || 0);
  return difference === 0;
}

function savePending(pending: PendingAttempt): void {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(pending)); } catch { /* Storage can be unavailable. */ }
}
function clearPending(): void {
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* Storage can be unavailable. */ }
}
function readPending(): PendingAttempt | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null');
    if (!value || typeof value !== 'object') return null;
    const record = value as Partial<PendingAttempt>;
    return typeof record.serverBaseUrl === 'string' && typeof record.state === 'string' && typeof record.verifier === 'string' && typeof record.createdAt === 'number'
      ? record as PendingAttempt : null;
  } catch { return null; }
}

function callbackResult(payload: OidcCallbackPayload, expectedState: string, verifier: string): DesktopOidcCallback {
  if (!constantTimeEqual(payload.state ?? '', expectedState)) return { error: 'invalid_state', desktopVerifier: '', cancelled: false };
  return { code: payload.code ?? null, error: payload.error ?? null, desktopVerifier: verifier, cancelled: false };
}

function cleanupAttempt(attempt: ActiveAttempt): void {
  if (attempt.timer !== undefined) window.clearTimeout(attempt.timer);
  for (const listener of attempt.listeners) void listener.remove();
}

async function consumeNative(plugin: OidcBrowserPlugin): Promise<OidcCallbackPayload | null> {
  const result = await plugin.consumePendingCallback();
  return result?.pending ? result : null;
}

export async function startAndroidOidcLogin(serverBaseUrl: string, inviteCode?: string): Promise<DesktopOidcCallback> {
  const plugin = getPlugin();
  if (!plugin) throw new Error('Android OIDC browser plugin is unavailable');
  if (activeAttempt) await cancelAndroidOidcLogin();
  const generation = ++attemptGeneration;
  const state = randomBase64Url(); const verifier = randomBase64Url();
  const challenge = await createChallenge(verifier);
  if (generation !== attemptGeneration) return { cancelled: true, desktopVerifier: '' };
  const pending: PendingAttempt = { serverBaseUrl, state, verifier, createdAt: Date.now() };
  savePending(pending);
  const url = new URL('/api/v1/auth/oidc/login', serverBaseUrl);
  url.searchParams.set('desktop_redirect', ANDROID_OIDC_REDIRECT);
  url.searchParams.set('desktop_state', state);
  url.searchParams.set('desktop_challenge', challenge);
  if (inviteCode?.trim()) url.searchParams.set('invite', inviteCode.trim());

  return new Promise<DesktopOidcCallback>((resolve) => {
    const attempt: ActiveAttempt = { resolve, plugin, listeners: [], settled: false };
    activeAttempt = attempt;
    const settle = (value: DesktopOidcCallback) => {
      if (attempt.settled) return;
      attempt.settled = true;
      if (activeAttempt === attempt) activeAttempt = undefined;
      cleanupAttempt(attempt);
      clearPending();
      resolve(value);
    };
    const handle = async (payload: OidcCallbackPayload) => {
      try {
        await consumeNative(plugin);
      } catch {
        // The event still carries the callback if draining the native buffer fails.
      }
      settle(callbackResult(payload, state, verifier));
    };
    const checkPending = async () => {
      try { const callback = await consumeNative(plugin); if (callback) handle(callback); } catch { /* Listener remains available. */ }
    };
    void Promise.all([
      plugin.addListener('oidcCallback', handle),
      plugin.addListener('browserResumed', () => {
        if (attempt.settled) return;
        if (attempt.timer !== undefined) window.clearTimeout(attempt.timer);
        attempt.timer = window.setTimeout(() => {
          void checkPending().then(() => {
            if (!attempt.settled) settle({ cancelled: true, desktopVerifier: '' });
          });
        }, RESUME_GRACE_MS);
      }),
    ]).then(async (listeners) => {
      if (attempt.settled) { listeners.forEach((listener) => void listener.remove()); return; }
      attempt.listeners.push(...listeners);
      await checkPending();
      if (attempt.settled) return;
      try { await plugin.startAuth({ url: url.href }); }
      catch { settle({ error: 'auth_failed', desktopVerifier: '', cancelled: false }); }
    }).catch(() => settle({ error: 'auth_failed', desktopVerifier: '', cancelled: false }));
  });
}

export async function cancelAndroidOidcLogin(): Promise<void> {
  attemptGeneration += 1;
  const attempt = activeAttempt;
  if (attempt && !attempt.settled) {
    attempt.settled = true; activeAttempt = undefined; cleanupAttempt(attempt);
    attempt.resolve({ cancelled: true, desktopVerifier: '' });
  }
  clearPending();
  await getPlugin()?.cancelAuth();
}

export function hasActiveAndroidOidcAttempt(): boolean { return activeAttempt !== undefined; }

export async function consumeColdStartAndroidOidcCallback(): Promise<{ serverBaseUrl: string; code?: string | null; error?: string | null; desktopVerifier: string } | null> {
  if (!isAndroidCapacitor() || hasActiveAndroidOidcAttempt()) return null;
  const plugin = getPlugin(); if (!plugin) return null;
  const payload = await consumeNative(plugin); if (!payload) return null;
  const stored = readPending(); clearPending();
  if (!stored || Date.now() - stored.createdAt > PENDING_TTL_MS) return { serverBaseUrl: '', error: payload.error ?? 'invalid_state', desktopVerifier: '' };
  if (!constantTimeEqual(payload.state ?? '', stored.state)) return { serverBaseUrl: stored.serverBaseUrl, error: 'invalid_state', desktopVerifier: '' };
  return { serverBaseUrl: stored.serverBaseUrl, code: payload.code ?? null, error: payload.error ?? null, desktopVerifier: stored.verifier };
}
