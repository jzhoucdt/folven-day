/* Zero-dependency polyfills for older Android System WebView (Chrome 83+). */

type Replacer = string | ((substring: string, ...args: any[]) => string);

function define(target: object, name: string, value: unknown): void {
  Object.defineProperty(target, name, { value, writable: true, configurable: true, enumerable: false });
}

function toIndex(length: number, index: unknown): number {
  const n = Math.trunc(Number(index)) || 0;
  return n < 0 ? length + n : n;
}

export function hasOwnPolyfill(target: unknown, key: PropertyKey): boolean {
  if (target === null || target === undefined) throw new TypeError('Cannot convert undefined or null to object');
  return Object.prototype.hasOwnProperty.call(Object(target), key);
}

export function arrayAtPolyfill(this: ArrayLike<unknown>, index: number): unknown {
  const k = toIndex(this.length, index);
  return k < 0 || k >= this.length ? undefined : this[k];
}

export function stringAtPolyfill(this: string, index: number): string | undefined {
  const s = String(this);
  const k = toIndex(s.length, index);
  return k < 0 || k >= s.length ? undefined : s.charAt(k);
}

export function randomUUIDPolyfill(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex: string[] = [];
  for (let i = 0; i < 16; i++) hex.push((bytes[i]! + 0x100).toString(16).slice(1));
  return [hex.slice(0, 4), hex.slice(4, 6), hex.slice(6, 8), hex.slice(8, 10), hex.slice(10, 16)]
    .map((part) => part.join(''))
    .join('-');
}

function tryDefine(target: object, name: string, value: unknown): void {
  try {
    define(target, name, value);
  } catch {
    // Ignore non-configurable host properties.
  }
}

const BUILTIN_ERROR_CTORS: ReadonlyArray<new (message?: string) => Error> = [
  EvalError,
  RangeError,
  ReferenceError,
  SyntaxError,
  TypeError,
  URIError,
  Error,
];

function cloneError(value: Error, seen: Map<unknown, unknown>): Error {
  let copy: Error;
  if (typeof AggregateError === 'function' && value instanceof AggregateError) {
    copy = new AggregateError([], value.message);
  } else {
    const BuiltinCtor = BUILTIN_ERROR_CTORS.find((ctor) => value.constructor === ctor);
    copy = BuiltinCtor ? new BuiltinCtor(value.message) : Object.create(Object.getPrototypeOf(value));
  }
  seen.set(value, copy);
  if (hasOwnPolyfill(value, 'name') || copy.name !== value.name) tryDefine(copy, 'name', value.name);
  if (hasOwnPolyfill(value, 'message') || copy.message !== value.message) tryDefine(copy, 'message', value.message);
  if (typeof value.stack === 'string') tryDefine(copy, 'stack', value.stack);
  if (hasOwnPolyfill(value, 'cause')) {
    tryDefine(copy, 'cause', cloneValue((value as { cause?: unknown }).cause, seen));
  }
  if (typeof AggregateError === 'function' && value instanceof AggregateError) {
    tryDefine(copy, 'errors', cloneValue(value.errors, seen));
  }
  for (const key of Object.keys(value)) {
    (copy as unknown as Record<string, unknown>)[key] = cloneValue((value as unknown as Record<string, unknown>)[key], seen);
  }
  return copy;
}

function cloneValue(value: unknown, seen: Map<unknown, unknown>): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') {
      throw new DOMException('Value could not be cloned.', 'DataCloneError');
    }
    return value;
  }
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) return new Date(value.getTime());
  if (value instanceof RegExp) return new RegExp(value.source, value.flags);
  if (typeof File === 'function' && value instanceof File) {
    const copy = new File([value.slice(0, value.size, value.type)], value.name, {
      type: value.type,
      lastModified: value.lastModified,
    });
    seen.set(value, copy);
    return copy;
  }
  if (typeof Blob === 'function' && value instanceof Blob) {
    const copy = value.slice(0, value.size, value.type);
    seen.set(value, copy);
    return copy;
  }
  if (typeof DOMException === 'function' && value instanceof DOMException) {
    const copy = new DOMException(value.message, value.name);
    seen.set(value, copy);
    if (typeof value.stack === 'string') tryDefine(copy, 'stack', value.stack);
    if (hasOwnPolyfill(value, 'cause')) {
      tryDefine(copy, 'cause', cloneValue((value as { cause?: unknown }).cause, seen));
    }
    for (const key of Object.keys(value)) {
      (copy as unknown as Record<string, unknown>)[key] = cloneValue((value as unknown as Record<string, unknown>)[key], seen);
    }
    return copy;
  }
  if (value instanceof Error) return cloneError(value, seen);
  if (value instanceof ArrayBuffer) {
    const copy = value.slice(0);
    seen.set(value, copy);
    return copy;
  }
  if (ArrayBuffer.isView(value)) {
    const view = value as any;
    const buffer = cloneValue(view.buffer, seen) as ArrayBuffer;
    const copy = value instanceof DataView
      ? new DataView(buffer, view.byteOffset, view.byteLength)
      : new view.constructor(buffer, view.byteOffset, view.length);
    seen.set(value, copy);
    return copy;
  }
  if (value instanceof Map) {
    const copy = new Map<unknown, unknown>();
    seen.set(value, copy);
    value.forEach((v, k) => copy.set(cloneValue(k, seen), cloneValue(v, seen)));
    return copy;
  }
  if (value instanceof Set) {
    const copy = new Set<unknown>();
    seen.set(value, copy);
    value.forEach((v) => copy.add(cloneValue(v, seen)));
    return copy;
  }
  if (Array.isArray(value)) {
    const copy: unknown[] = new Array(value.length);
    seen.set(value, copy);
    for (const key of Object.keys(value)) copy[key as any] = cloneValue((value as any)[key], seen);
    return copy;
  }
  const copy: Record<string, unknown> = {};
  seen.set(value, copy);
  for (const key of Object.keys(value)) copy[key] = cloneValue((value as any)[key], seen);
  return copy;
}

export function structuredClonePolyfill<T>(value: T): T {
  return cloneValue(value, new Map()) as T;
}

export function replaceAllPolyfill(this: string, searchValue: string | RegExp, replaceValue: Replacer): string {
  if (this === null || this === undefined) throw new TypeError('String.prototype.replaceAll called on null or undefined');
  const str = String(this);
  if (searchValue instanceof RegExp) {
    if (!searchValue.global) throw new TypeError('replaceAll must be called with a global RegExp');
    return str.replace(searchValue, replaceValue as any);
  }
  const escaped = String(searchValue).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return str.replace(new RegExp(escaped, 'g'), replaceValue as any);
}

/** AbortSignal.prototype.throwIfAborted arrived in Chrome 100. */
export function throwIfAbortedPolyfill(this: AbortSignal): void {
  if (this.aborted) throw (this as { reason?: unknown }).reason ?? new DOMException('This operation was aborted', 'AbortError');
}

/** The static Response.json() arrived in Chrome 105. */
export function responseJsonPolyfill(data: unknown, init: ResponseInit = {}): Response {
  const body = JSON.stringify(data);
  if (body === undefined) throw new TypeError('The data is not JSON serializable');
  const headers = new Headers(init.headers);
  if (!headers.has('content-type')) headers.set('content-type', 'application/json');
  return new Response(body, { ...init, headers });
}

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/** Pure-JS FIPS 180-4 SHA-256 fallback for plain HTTP origins where crypto.subtle is unavailable. */
export function sha256Fallback(data: BufferSource): ArrayBuffer {
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data);
  const len = bytes.length;
  const paddedLen = Math.ceil((len + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[len] = 0x80;
  const bitLen = len * 8;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, Math.floor(bitLen / 0x100000000), false);
  view.setUint32(paddedLen - 4, bitLen >>> 0, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const w15 = w[i - 15]!;
      const w2 = w[i - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  const out = new ArrayBuffer(32);
  const outView = new DataView(out);
  outView.setUint32(0, h0, false);
  outView.setUint32(4, h1, false);
  outView.setUint32(8, h2, false);
  outView.setUint32(12, h3, false);
  outView.setUint32(16, h4, false);
  outView.setUint32(20, h5, false);
  outView.setUint32(24, h6, false);
  outView.setUint32(28, h7, false);
  return out;
}

export async function sha256Digest(data: BufferSource): Promise<ArrayBuffer> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    return subtle.digest('SHA-256', data);
  }
  return sha256Fallback(data);
}

export function applyPolyfills(): void {
  const g = globalThis as any;
  if (typeof (Object as any).hasOwn !== 'function') define(Object, 'hasOwn', hasOwnPolyfill);
  if (typeof (Array.prototype as any).at !== 'function') define(Array.prototype, 'at', arrayAtPolyfill);
  if (typeof (String.prototype as any).at !== 'function') define(String.prototype, 'at', stringAtPolyfill);
  if (g.crypto && typeof g.crypto.getRandomValues === 'function' && typeof g.crypto.randomUUID !== 'function') {
    try {
      define(g.crypto, 'randomUUID', randomUUIDPolyfill);
    } catch {
      const cryptoProto = typeof g.Crypto === 'function' && g.Crypto.prototype
        ? g.Crypto.prototype
        : Object.getPrototypeOf(g.crypto);
      if (cryptoProto && cryptoProto !== Object.prototype && typeof cryptoProto.randomUUID !== 'function') {
        try {
          define(cryptoProto, 'randomUUID', randomUUIDPolyfill);
        } catch {
          // Ignore if Crypto.prototype also rejects property definitions.
        }
      }
    }
  }
  if (typeof g.structuredClone !== 'function') define(g, 'structuredClone', structuredClonePolyfill);
  if (typeof (String.prototype as any).replaceAll !== 'function') define(String.prototype, 'replaceAll', replaceAllPolyfill);
  if (typeof g.AbortSignal === 'function' && typeof g.AbortSignal.prototype.throwIfAborted !== 'function') {
    define(g.AbortSignal.prototype, 'throwIfAborted', throwIfAbortedPolyfill);
  }
  if (typeof g.Response === 'function' && typeof g.Response.json !== 'function') define(g.Response, 'json', responseJsonPolyfill);
}

applyPolyfills();
