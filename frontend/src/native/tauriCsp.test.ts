import { describe, expect, it } from 'vitest';
import tauriConfig from '../../src-tauri/tauri.conf.json';

describe('Tauri CSP', () => {
  it('allows HTTPS APIs and images, secure sync sockets, IPC, and loopback development servers', () => {
    const directives = new Map(tauriConfig.app.security.csp.split(';').map((rule) => {
      const [name, ...sources] = rule.trim().split(/\s+/);
      return [name, sources] as const;
    }));
    expect(directives.get('connect-src')).toEqual(expect.arrayContaining([
      "'self'", 'data:', 'ipc:', 'http://ipc.localhost', 'https://ipc.localhost',
      'https:', 'wss:', 'http://127.0.0.1:*', 'http://localhost:*',
    ]));
    expect(directives.get('connect-src')).not.toContain('http:');
    expect(directives.get('img-src')).toEqual(expect.arrayContaining(["'self'", 'data:', 'blob:', 'https:']));
    expect(directives.get('default-src')).toEqual(["'none'"]);
    expect(directives.get('object-src')).toEqual(["'none'"]);
  });
});
