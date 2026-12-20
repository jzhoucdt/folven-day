import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { setTauriDesktopWindow } from '../native/tauriBridge';
import { WindowControls } from './WindowControls';

describe('WindowControls', () => {
  beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));

  afterEach(() => {
    cleanup();
    setTauriDesktopWindow(undefined);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each([
    { runtime: 'Windows web', platform: 'Win32', userAgent: 'Windows NT 10.0', tauri: false },
    { runtime: 'Android web', platform: 'Linux armv8l', userAgent: 'Linux; Android 15', tauri: false },
    { runtime: 'Android Tauri', platform: 'Linux armv8l', userAgent: 'Linux; Android 15', tauri: true },
    { runtime: 'macOS Tauri', platform: 'MacIntel', userAgent: 'Macintosh; Intel Mac OS X', tauri: true },
    { runtime: 'Linux Tauri', platform: 'Linux x86_64', userAgent: 'X11; Linux x86_64', tauri: true },
  ])('renders no controls or drag region in $runtime', ({ platform, userAgent, tauri }) => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue(platform);
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
    vi.stubGlobal('__TAURI_INTERNALS__', tauri ? { invoke: vi.fn() } : undefined);
    const isMaximized = vi.fn().mockResolvedValue(false);
    setTauriDesktopWindow({
      minimize: vi.fn(), toggleMaximize: vi.fn(), close: vi.fn(), isMaximized, onResized: vi.fn(),
    });

    const { container } = render(<WindowControls />);
    expect(container.children).toHaveLength(0);
    expect(isMaximized).not.toHaveBeenCalled();
  });

  it('mounts Windows controls and reflects native maximize and restore events', async () => {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn() });
    const unlisten = vi.fn();
    let maximized = false;
    let resize: (() => void) | undefined;
    const desktopWindow = {
      minimize: vi.fn().mockResolvedValue(undefined),
      toggleMaximize: vi.fn().mockImplementation(async () => { maximized = !maximized; resize?.(); }),
      close: vi.fn().mockResolvedValue(undefined),
      isMaximized: vi.fn().mockImplementation(async () => maximized),
      onResized: vi.fn(async (handler: () => void) => { resize = handler; return unlisten; }),
    };
    setTauriDesktopWindow(desktopWindow);

    const { container, unmount } = render(<WindowControls />);
    const chrome = container.querySelector('.window-titlebar-chrome');
    expect(chrome).not.toBeNull();
    expect(chrome?.querySelector('span[data-tauri-drag-region]')).not.toBeNull();
    expect(chrome?.querySelectorAll('.window-controls button')).toHaveLength(3);
    expect(container.querySelector('[data-tauri-drag-region]')?.tagName).toBe('SPAN');
    expect(container.querySelector('[data-tauri-drag-region] button')).toBeNull();
    expect(screen.getByRole('group', { name: '窗口控制' })).toBeDefined();

    fireEvent.click(screen.getByRole('button', { name: '最小化' }));
    expect(desktopWindow.minimize).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', { name: '最大化' }));
    expect(desktopWindow.toggleMaximize).toHaveBeenCalledOnce();
    await screen.findByRole('button', { name: '还原窗口' });

    await act(async () => { maximized = false; resize?.(); });
    fireEvent.click(screen.getByRole('button', { name: '关闭窗口' }));
    expect(desktopWindow.close).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '最大化' })).toBeDefined();
    unmount();
    await waitFor(() => expect(unlisten).toHaveBeenCalledOnce());
  });
});
