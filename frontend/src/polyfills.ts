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

function tryInstallRandomUUID(target: object): boolean {
  try {
    define(target, 'randomUUID', randomUUIDPolyfill);
    return true;
  } catch {
    return false;
  }
}

type CloneCache = WeakMap<object, unknown>;

function cloneError(value: Error, seen: CloneCache): Error {
  const copy = typeof DOMException === 'function' && value instanceof DOMException
    ? new DOMException(value.message, value.name)
    : Object.setPrototypeOf(new Error(value.message), Object.getPrototypeOf(value));
  seen.set(value, copy);
  for (const key of Object.getOwnPropertyNames(value)) {
    Reflect.defineProperty(copy, key, {
      value: cloneValue(Reflect.get(value, key), seen),
      enumerable: Object.prototype.propertyIsEnumerable.call(value, key),
      configurable: true,
      writable: true,
    });
  }
  return copy;
}

function cloneValue(value: unknown, seen: CloneCache): unknown {
  if (value === null || typeof value !== 'object') {
    if (typeof value === 'function' || typeof value === 'symbol') {
      throw new DOMException('Value could not be cloned.', 'DataCloneError');
    }
    return value;
  }
  if (seen.has(value)) return seen.get(value);
  if (value instanceof Date) {
    const copy = new Date(value.getTime());
    seen.set(value, copy);
    return copy;
  }
  if (value instanceof RegExp) {
    const copy = new RegExp(value.source, value.flags);
    copy.lastIndex = value.lastIndex;
    seen.set(value, copy);
    return copy;
  }
  if (typeof File === 'function' && value instanceof File) {
    const copy = new File([value], value.name, { type: value.type, lastModified: value.lastModified });
    seen.set(value, copy);
    return copy;
  }
  if (typeof Blob === 'function' && value instanceof Blob) {
    const copy = value.slice(0, value.size, value.type);
    seen.set(value, copy);
    return copy;
  }
  if (value instanceof Error || (typeof DOMException === 'function' && value instanceof DOMException)) {
    return cloneError(value, seen);
  }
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
  return cloneValue(value, new WeakMap()) as T;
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

/** Blob.prototype.text() arrived in Safari 14.1 and Chrome 76. */
export function blobTextPolyfill(this: Blob): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read Blob as text'));
    reader.onabort = () => reject(reader.error ?? new Error('Reading Blob as text was aborted'));
    reader.readAsText(this, 'utf-8');
  });
}

/** Blob.prototype.arrayBuffer() arrived in Safari 14.1 and Chrome 76. */
export function blobArrayBufferPolyfill(this: Blob): Promise<ArrayBuffer> {
  return new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (reader.result instanceof ArrayBuffer) resolve(reader.result);
      else reject(new Error('Failed to read Blob as ArrayBuffer'));
    };
    reader.onerror = () => reject(reader.error ?? new Error('Failed to read Blob as ArrayBuffer'));
    reader.onabort = () => reject(reader.error ?? new Error('Reading Blob as ArrayBuffer was aborted'));
    reader.readAsArrayBuffer(this);
  });
}

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256Fallback(data: BufferSource): ArrayBuffer {
  const roundConstants = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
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

  const schedule = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let round = 0; round < 16; round++) schedule[round] = view.getUint32(offset + round * 4, false);
    for (let round = 16; round < 64; round++) {
      const w15 = schedule[round - 15]!;
      const w2 = schedule[round - 2]!;
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3);
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10);
      schedule[round] = (schedule[round - 16]! + s0 + schedule[round - 7]! + s1) >>> 0;
    }
    let workA = h0;
    let workB = h1;
    let workC = h2;
    let workD = h3;
    let workE = h4;
    let workF = h5;
    let workG = h6;
    let workH = h7;
    for (let round = 0; round < 64; round++) {
      const sigma1 = rotr(workE, 6) ^ rotr(workE, 11) ^ rotr(workE, 25);
      const choose = (workE & workF) ^ (~workE & workG);
      const temp1 = (workH + sigma1 + choose + roundConstants[round]! + schedule[round]!) >>> 0;
      const sigma0 = rotr(workA, 2) ^ rotr(workA, 13) ^ rotr(workA, 22);
      const majority = (workA & workB) ^ (workA & workC) ^ (workB & workC);
      const temp2 = (sigma0 + majority) >>> 0;
      workH = workG;
      workG = workF;
      workF = workE;
      workE = (workD + temp1) >>> 0;
      workD = workC;
      workC = workB;
      workB = workA;
      workA = (temp1 + temp2) >>> 0;
    }
    h0 = (h0 + workA) >>> 0;
    h1 = (h1 + workB) >>> 0;
    h2 = (h2 + workC) >>> 0;
    h3 = (h3 + workD) >>> 0;
    h4 = (h4 + workE) >>> 0;
    h5 = (h5 + workF) >>> 0;
    h6 = (h6 + workG) >>> 0;
    h7 = (h7 + workH) >>> 0;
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
  const crypto = g.crypto;
  if (crypto && typeof crypto.randomUUID !== 'function' && typeof crypto.getRandomValues === 'function' && !tryInstallRandomUUID(crypto)) {
    const prototype = g.Crypto?.prototype ?? Object.getPrototypeOf(crypto);
    if (prototype && prototype !== Object.prototype && typeof prototype.randomUUID !== 'function') {
      tryInstallRandomUUID(prototype);
    }
  }
  if (typeof g.structuredClone !== 'function') define(g, 'structuredClone', structuredClonePolyfill);
  if (typeof (String.prototype as any).replaceAll !== 'function') define(String.prototype, 'replaceAll', replaceAllPolyfill);
  if (typeof g.AbortSignal === 'function' && typeof g.AbortSignal.prototype.throwIfAborted !== 'function') {
    define(g.AbortSignal.prototype, 'throwIfAborted', throwIfAbortedPolyfill);
  }
  if (typeof g.Response === 'function' && typeof g.Response.json !== 'function') define(g.Response, 'json', responseJsonPolyfill);
  if (typeof g.Blob === 'function' && g.Blob.prototype) {
    if (typeof g.Blob.prototype.text !== 'function') define(g.Blob.prototype, 'text', blobTextPolyfill);
    if (typeof g.Blob.prototype.arrayBuffer !== 'function') define(g.Blob.prototype, 'arrayBuffer', blobArrayBufferPolyfill);
  }
}

applyPolyfills();
