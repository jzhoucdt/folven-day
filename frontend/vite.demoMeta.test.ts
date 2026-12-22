import { describe, expect, it } from 'vitest';
import { buildZhIndexHtml } from './vite.demoMeta';

describe('demo entry HTML', () => {
  it('sets the Chinese locale and resolves relative assets from the parent directory', () => {
    const enHtml = '<html lang="en" data-demo-locale="en-US"><head><link href="./theme-boot.css"><script src="./theme-boot.js"></script><script src="/app.js"></script></head></html>';
    const zhHtml = buildZhIndexHtml(enHtml);
    expect(zhHtml).toContain('<html lang="zh-Hans" data-demo-locale="zh-CN"');
    expect(zhHtml).toContain('href="../theme-boot.css"');
    expect(zhHtml).toContain('src="../theme-boot.js"');
    expect(zhHtml).toContain('src="/app.js"');
  });
});
