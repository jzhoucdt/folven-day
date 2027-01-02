// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { applyPolyfills, blobArrayBufferPolyfill, blobTextPolyfill, sha256Digest, sha256Fallback, structuredClonePolyfill } from './polyfills';
import { habitCheckin } from './utils/viewData';
import { demoFetch } from './demo/demoApi';

type Saved = { target: object; key: string; descriptor?: PropertyDescriptor };
const saved: Saved[] = [];

function hide(target: object, key: string): void {
  saved.push({ target, key, descriptor: Object.getOwnPropertyDescriptor(target, key) });
  Object.defineProperty(target, key, { value: undefined, writable: true, configurable: true });
}

afterEach(() => {
  while (saved.length > 0) {
    const { target, key, descriptor } = saved.pop()!;
    if (descriptor) Object.defineProperty(target, key, descriptor);
    else Reflect.deleteProperty(target, key);
  }
});

const g = globalThis as any;
const toHex = (buffer: ArrayBuffer) =>
  Array.from(new Uint8Array(buffer), (byte) => byte.toString(16).padStart(2, '0')).join('');
const at = (value: any, ...args: any[]) => value.at(...args);
const replaceAll = (value: string, ...args: any[]) => (value as any).replaceAll(...args);

describe('polyfills', () => {
  it('installs Object.hasOwn when missing', () => {
    hide(Object, 'hasOwn');
    applyPolyfills();
    const hasOwn = (Object as any).hasOwn;
    expect(typeof hasOwn).toBe('function');
    expect(hasOwn({ a: 1 }, 'a')).toBe(true);
    expect(hasOwn({ a: 1 }, 'b')).toBe(false);
    expect(hasOwn(Object.create({ inherited: 1 }), 'inherited')).toBe(false);
    expect(() => hasOwn(null, 'a')).toThrow(TypeError);
  });

  it('installs Array.prototype.at when missing', () => {
    hide(Array.prototype, 'at');
    applyPolyfills();
    expect(at([1, 2, 3], 0)).toBe(1);
    expect(at([1, 2, 3], -1)).toBe(3);
    expect(at([1, 2, 3], 5)).toBeUndefined();
    expect(at([1, 2, 3], -5)).toBeUndefined();
  });

  it('installs String.prototype.at when missing', () => {
    hide(String.prototype, 'at');
    applyPolyfills();
    expect(at('abc', 0)).toBe('a');
    expect(at('abc', -1)).toBe('c');
    expect(at('abc', 3)).toBeUndefined();
    expect(at('abc', -4)).toBeUndefined();
  });

  it('installs crypto.randomUUID when missing', () => {
    hide(g.crypto, 'randomUUID');
    applyPolyfills();
    const first = g.crypto.randomUUID();
    const second = g.crypto.randomUUID();
    expect(first).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(second).not.toBe(first);
  });

  it('does not throw when globalThis.crypto is unavailable', () => {
    hide(globalThis, 'crypto');
    expect(() => applyPolyfills()).not.toThrow();
  });

  it('installs structuredClone when missing', () => {
    hide(globalThis, 'structuredClone');
    applyPolyfills();
    const clone = g.structuredClone;
    expect(typeof clone).toBe('function');

    expect(clone(1)).toBe(1);
    expect(clone('s')).toBe('s');
    expect(clone(null)).toBeNull();
    expect(clone(undefined)).toBeUndefined();

    const date = new Date(1700000000000);
    const dateCopy = clone(date);
    expect(dateCopy).not.toBe(date);
    expect(dateCopy.getTime()).toBe(date.getTime());

    const regex = /a+b/gi;
    const regexCopy = clone(regex);
    expect(regexCopy).not.toBe(regex);
    expect(regexCopy.source).toBe('a+b');
    expect(regexCopy.flags).toBe('gi');

    const array = [1, { x: 2 }];
    const arrayCopy = clone(array);
    expect(arrayCopy).toEqual(array);
    expect(arrayCopy[1]).not.toBe(array[1]);

    const map = new Map<string, any>([['k', { v: 1 }]]);
    const mapCopy = clone(map);
    expect(mapCopy).not.toBe(map);
    expect(mapCopy.get('k')).toEqual({ v: 1 });
    expect(mapCopy.get('k')).not.toBe(map.get('k'));

    const set = new Set([1, 2, 3]);
    const setCopy = clone(set);
    expect(setCopy).not.toBe(set);
    expect([...setCopy]).toEqual([1, 2, 3]);

    const buffer = new Uint8Array([1, 2, 3]).buffer;
    const bufferCopy = clone(buffer);
    expect(bufferCopy).not.toBe(buffer);
    expect(Array.from(new Uint8Array(bufferCopy))).toEqual([1, 2, 3]);

    const typed = new Uint8Array([4, 5, 6]);
    const typedCopy = clone(typed);
    expect(typedCopy).not.toBe(typed);
    expect(Array.from(typedCopy)).toEqual([4, 5, 6]);

    const plain = { a: { b: [1, 2] } };
    const plainCopy = clone(plain);
    expect(plainCopy).toEqual(plain);
    expect(plainCopy.a).not.toBe(plain.a);

    const circular: any = { name: 'loop' };
    circular.self = circular;
    const circularCopy = clone(circular);
    expect(circularCopy).not.toBe(circular);
    expect(circularCopy.name).toBe('loop');
    expect(circularCopy.self).toBe(circularCopy);

    expect(() => clone({ fn: () => 1 })).toThrow();
  });

  it('installs AbortSignal.prototype.throwIfAborted when missing', () => {
    hide(AbortSignal.prototype, 'throwIfAborted');
    applyPolyfills();
    const live = new AbortController();
    expect(() => (live.signal as any).throwIfAborted()).not.toThrow();
    const reason = new Error('stop');
    live.abort(reason);
    expect(() => (live.signal as any).throwIfAborted()).toThrow(reason);
  });

  it('installs Response.json when missing', async () => {
    hide(Response, 'json');
    applyPolyfills();
    const response = (Response as any).json({ ok: true }, { status: 201 });
    expect(response.status).toBe(201);
    expect(response.headers.get('content-type')).toBe('application/json');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('installs String.prototype.replaceAll when missing', () => {
    hide(String.prototype, 'replaceAll');
    applyPolyfills();
    expect(replaceAll('a.b.a', 'a', 'x')).toBe('x.b.x');
    expect(replaceAll('a.b.c', '.', '-')).toBe('a-b-c');
    expect(replaceAll('a1b22c', /[0-9]+/g, '#')).toBe('a#b#c');
    expect(replaceAll('abc', 'b', (match: string) => match.toUpperCase())).toBe('aBc');
    expect(() => replaceAll('abc', /b/, 'x')).toThrow(TypeError);
  });

  it('imports ./polyfills as the very first statement in main.tsx', () => {
    const mainSource = readFileSync(resolve(__dirname, 'main.tsx'), 'utf8');
    const firstStatement = mainSource
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0 && !line.startsWith('//'));
    expect(firstStatement).toBe("import './polyfills';");
  });

  it('preserves aliases and timestamps for shared dates', () => {
    const original = new Date('2026-12-21T08:30:00.123Z');
    const cloned = structuredClonePolyfill({ a: original, b: original });
    expect(cloned.a).toBe(cloned.b);
    expect(cloned.a).not.toBe(original);
    expect(cloned.a.getTime()).toBe(original.getTime());
  });

  it('preserves aliases, flags and lastIndex for shared regular expressions', () => {
    const original = /folven/giu;
    original.lastIndex = 7;
    const cloned = structuredClonePolyfill({ a: original, b: original });
    expect(cloned.a).toBe(cloned.b);
    expect(cloned.a).not.toBe(original);
    expect(cloned.a.source).toBe(original.source);
    expect(cloned.a.flags).toBe(original.flags);
    expect(cloned.a.lastIndex).toBe(original.lastIndex);
  });

  it('clones Blob and File instances with binary data and metadata intact', async () => {
    const blobBytes = new Uint8Array([0, 1, 2, 127, 255]);
    const blob = new Blob([blobBytes], { type: 'application/octet-stream' });
    const blobCopy = structuredClonePolyfill(blob);
    expect(blobCopy).toBeInstanceOf(Blob);
    expect(blobCopy).not.toBe(blob);
    expect(blobCopy.type).toBe('application/octet-stream');
    expect(blobCopy.size).toBe(blobBytes.length);
    expect(Array.from(new Uint8Array(await blobCopy.arrayBuffer()))).toEqual(Array.from(blobBytes));

    const file = new File(['hello folven'], 'note.txt', { type: 'text/plain', lastModified: 1700000123456 });
    const fileCopy = structuredClonePolyfill(file);
    expect(fileCopy).toBeInstanceOf(File);
    expect(fileCopy).not.toBe(file);
    expect(fileCopy.name).toBe('note.txt');
    expect(fileCopy.type).toBe('text/plain');
    expect(fileCopy.lastModified).toBe(1700000123456);
    expect(fileCopy.size).toBe(12);
    expect(await fileCopy.text()).toBe('hello folven');
  });

  it('clones Error subclasses and DOMException including stack, cause, own properties, and cycles', () => {
    const rootCause = new TypeError('bad input');
    const err = new RangeError('out of range', { cause: rootCause }) as RangeError & {
      code?: string;
      self?: unknown;
    };
    err.code = 'E_RANGE';
    err.self = err;

    const errCopy = structuredClonePolyfill(err);
    expect(errCopy).toBeInstanceOf(RangeError);
    expect(errCopy).not.toBe(err);
    expect(errCopy.name).toBe('RangeError');
    expect(errCopy.message).toBe('out of range');
    expect(errCopy.stack).toBe(err.stack);
    expect(errCopy.code).toBe('E_RANGE');
    expect(errCopy.self).toBe(errCopy);
    expect((errCopy as { cause?: unknown }).cause).toBeInstanceOf(TypeError);
    expect((errCopy as { cause?: unknown }).cause).not.toBe(rootCause);
    expect(((errCopy as { cause?: Error }).cause)?.message).toBe('bad input');

    const cyclicCauseErr = new Error('cyclic');
    Object.defineProperty(cyclicCauseErr, 'cause', { value: cyclicCauseErr, writable: true, configurable: true });
    const cyclicCauseCopy = structuredClonePolyfill(cyclicCauseErr);
    expect(cyclicCauseCopy).toBeInstanceOf(Error);
    expect((cyclicCauseCopy as { cause?: unknown }).cause).toBe(cyclicCauseCopy);

    class CustomAppError extends Error {
      status: number;
      constructor(message: string, status: number) {
        super(message);
        this.name = 'CustomAppError';
        this.status = status;
      }
    }
    const custom = new CustomAppError('boom', 503);
    const customCopy = structuredClonePolyfill(custom);
    expect(customCopy).toBeInstanceOf(CustomAppError);
    expect(customCopy).toBeInstanceOf(Error);
    expect(customCopy).not.toBe(custom);
    expect(customCopy.name).toBe('CustomAppError');
    expect(customCopy.message).toBe('boom');
    expect(customCopy.status).toBe(503);
    expect(customCopy.stack).toBe(custom.stack);

    const domErr = new DOMException('Aborted by user', 'AbortError') as DOMException & {
      detail?: { retry: boolean };
      self?: unknown;
    };
    Object.defineProperty(domErr, 'cause', { value: { reason: 'timeout' }, writable: true, configurable: true });
    domErr.detail = { retry: true };
    domErr.self = domErr;

    const domCopy = structuredClonePolyfill(domErr);
    expect(domCopy).toBeInstanceOf(DOMException);
    expect(domCopy).not.toBe(domErr);
    expect(domCopy.name).toBe('AbortError');
    expect(domCopy.message).toBe('Aborted by user');
    expect(domCopy.stack).toBe(domErr.stack);
    expect(domCopy.detail).toEqual({ retry: true });
    expect(domCopy.detail).not.toBe(domErr.detail);
    expect(domCopy.self).toBe(domCopy);
    expect((domCopy as { cause?: unknown }).cause).toEqual({ reason: 'timeout' });
  });

  it('falls back to Crypto.prototype when globalThis.crypto rejects own property definitions', () => {
    class MockCrypto {
      getRandomValues<T extends ArrayBufferView>(array: T): T {
        const view = new Uint8Array(array.buffer, array.byteOffset, array.byteLength);
        view.fill(3);
        return array;
      }
    }
    const frozenCrypto = Object.freeze(new MockCrypto());
    saved.push({ target: globalThis, key: 'Crypto', descriptor: Object.getOwnPropertyDescriptor(globalThis, 'Crypto') });
    saved.push({ target: globalThis, key: 'crypto', descriptor: Object.getOwnPropertyDescriptor(globalThis, 'crypto') });
    Object.defineProperty(globalThis, 'Crypto', { value: MockCrypto, writable: true, configurable: true });
    Object.defineProperty(globalThis, 'crypto', { value: frozenCrypto, writable: true, configurable: true });

    applyPolyfills();

    expect(typeof (MockCrypto.prototype as any).randomUUID).toBe('function');
    expect(typeof (g.crypto as any).randomUUID).toBe('function');
    const uuid = (g.crypto as any).randomUUID();
    expect(uuid).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('matches native SHA-256 across padding boundaries and sliced inputs', async () => {
    const encoder = new TextEncoder();

    const inputs: BufferSource[] = [
      new Uint8Array(0),
      encoder.encode('abc'),
      encoder.encode('dailyos:habit-checkin:habit-1:2026-12-21'),
      encoder.encode('你好，行板 Folven Day 🚀'),
      new Uint8Array(55).fill(0x61),
      new Uint8Array(56).fill(0x62),
      new Uint8Array(63).fill(0x63),
      new Uint8Array(64).fill(0x64),
      new Uint8Array(65).fill(0x65),
      new Uint8Array(128).map((_, idx) => idx & 0xff),
      new Uint8Array([9, 9, 1, 2, 3, 4, 9, 9]).subarray(2, 6),
    ];

    for (const input of inputs) {
      const nativeDigest = await globalThis.crypto.subtle.digest('SHA-256', input);
      const fallbackDigest = sha256Fallback(input);
      expect(fallbackDigest.byteLength).toBe(32);
      expect(toHex(fallbackDigest)).toBe(toHex(nativeDigest));
    }
  });

  it('keeps check-in IDs and demo upload hashes stable without crypto.subtle', async () => {
    hide(globalThis, 'localStorage');
    const habit = {
      id: 'habit-http-parity',
      userId: 'user-1',
      name: 'Read',
      icon: null,
      colorHex: '#2DBE60',
      frequency: { type: 'daily' },
      targetCount: 1,
      sortOrder: 0,
      reminderTime: null,
      archivedAt: null,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      deletedAt: null,
      version: 1,
    };

    const httpsCheckin = await habitCheckin(habit, '2026-12-21', undefined);
    const sampleBytes = new TextEncoder().encode('plain-http-upload-payload');
    const expectedUploadSha = toHex(await globalThis.crypto.subtle.digest('SHA-256', sampleBytes));

    async function uploadHash() {
      const body = new FormData();
      body.set('file', new Blob([sampleBytes], { type: 'text/plain' }), 'hello.txt');
      const response = await demoFetch('http://localhost/files/upload', { method: 'POST', body });
      expect(response.ok).toBe(true);
      return (await response.json()).sha256;
    }
    expect(await uploadHash()).toBe(expectedUploadSha);

    hide(g.crypto, 'subtle');
    expect(g.crypto.subtle).toBeUndefined();

    const httpDigest = await sha256Digest(sampleBytes);
    expect(toHex(httpDigest)).toBe(expectedUploadSha);

    const httpCheckin = await habitCheckin(habit, '2026-12-21', undefined);
    expect(httpCheckin.id).toBe(httpsCheckin.id);

    expect(await uploadHash()).toBe(expectedUploadSha);
  });

  it('installs Blob.prototype.text and Blob.prototype.arrayBuffer when missing and supports File inheritance', async () => {
    const nativeArrayBuffer = Blob.prototype.arrayBuffer;
    const textEncodings: Array<string | undefined> = [];

    class MockFileReader {
      result: string | ArrayBuffer | null = null;
      error: DOMException | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;

      readAsText(blob: Blob, encoding?: string): void {
        textEncodings.push(encoding);
        void nativeArrayBuffer.call(blob).then((buffer) => {
          this.result = new TextDecoder(encoding ?? 'utf-8').decode(buffer);
          this.onload?.();
        });
      }

      readAsArrayBuffer(blob: Blob): void {
        void nativeArrayBuffer.call(blob).then((buffer) => {
          this.result = buffer;
          this.onload?.();
        });
      }
    }

    saved.push({ target: globalThis, key: 'FileReader', descriptor: Object.getOwnPropertyDescriptor(globalThis, 'FileReader') });
    Object.defineProperty(globalThis, 'FileReader', { value: MockFileReader, writable: true, configurable: true });
    hide(Blob.prototype, 'text');
    hide(Blob.prototype, 'arrayBuffer');

    applyPolyfills();

    expect(Blob.prototype.text).toBe(blobTextPolyfill);
    expect(Blob.prototype.arrayBuffer).toBe(blobArrayBufferPolyfill);

    const jsonText = '{"title":"行板 Folven Day"}';
    const blob = new Blob([jsonText], { type: 'application/json' });
    expect(await blob.text()).toBe(jsonText);
    expect(textEncodings).toEqual(['utf-8']);

    const bytes = new Uint8Array([0, 1, 127, 255]);
    const binaryBlob = new Blob([bytes], { type: 'application/octet-stream' });
    expect(Array.from(new Uint8Array(await binaryBlob.arrayBuffer()))).toEqual([0, 1, 127, 255]);

    const file = new File(['backup-json'], 'backup.json', { type: 'application/json' });
    expect(await file.text()).toBe('backup-json');
    expect(Array.from(new Uint8Array(await file.arrayBuffer()))).toEqual(Array.from(new TextEncoder().encode('backup-json')));
  });

  it('rejects blobTextPolyfill and blobArrayBufferPolyfill on FileReader error and abort', async () => {
    let mode: 'error-with-reason' | 'error-without-reason' | 'abort' = 'error-with-reason';
    const readError = new DOMException('Unreadable file', 'NotReadableError');

    class FailingFileReader {
      result: string | ArrayBuffer | null = null;
      error: DOMException | null = null;
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;

      private trigger(): void {
        queueMicrotask(() => {
          if (mode === 'error-with-reason') {
            this.error = readError;
            this.onerror?.();
          } else if (mode === 'error-without-reason') {
            this.error = null;
            this.onerror?.();
          } else {
            this.error = null;
            this.onabort?.();
          }
        });
      }

      readAsText(): void {
        this.trigger();
      }

      readAsArrayBuffer(): void {
        this.trigger();
      }
    }

    saved.push({ target: globalThis, key: 'FileReader', descriptor: Object.getOwnPropertyDescriptor(globalThis, 'FileReader') });
    Object.defineProperty(globalThis, 'FileReader', { value: FailingFileReader, writable: true, configurable: true });

    const blob = new Blob(['data']);

    mode = 'error-with-reason';
    await expect(blobTextPolyfill.call(blob)).rejects.toBe(readError);
    await expect(blobArrayBufferPolyfill.call(blob)).rejects.toBe(readError);

    mode = 'error-without-reason';
    await expect(blobTextPolyfill.call(blob)).rejects.toThrow('Failed to read Blob as text');
    await expect(blobArrayBufferPolyfill.call(blob)).rejects.toThrow('Failed to read Blob as ArrayBuffer');

    mode = 'abort';
    await expect(blobTextPolyfill.call(blob)).rejects.toThrow('Reading Blob as text was aborted');
    await expect(blobArrayBufferPolyfill.call(blob)).rejects.toThrow('Reading Blob as ArrayBuffer was aborted');
  });
});
