import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import postcss from 'postcss';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { setTauriDesktopWindow } from '../native/tauriBridge';
import { WindowControls } from './WindowControls';

const windowControlsCss = postcss.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), 'window-controls.css'), 'utf8'));

function declarationsFor(selector: string) {
  const declarations: Record<string, string> = {};
  windowControlsCss.walkRules((rule) => {
    if (rule.selectors.includes(selector)) {
      rule.walkDecls(({ prop, value }) => { declarations[prop] = value; });
    }
  });
  return declarations;
}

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

    const { container, unmount } = render(<div data-windows-titlebar="true">
      <WindowControls />
      <main className="window-titlebar-workspace"><header className="window-titlebar-safe-header" /></main>
    </div>);
    const chrome = container.querySelector('.window-titlebar-chrome');
    expect(chrome).not.toBeNull();
    const dragRegion = chrome!.querySelector('span[data-tauri-drag-region]')!;
    const controls = chrome!.querySelector('.window-controls')!;
    expect(dragRegion.parentElement).toBe(controls.parentElement);
    expect(declarationsFor('.window-titlebar-chrome')).toMatchObject({
      position: 'fixed', top: '0', left: '0', right: '0', height: 'var(--window-drag-height, 34px)',
      background: 'transparent', 'pointer-events': 'none', 'z-index': '50',
    });
    expect(declarationsFor('.window-titlebar-drag-region')).toMatchObject({
      position: 'absolute', top: '0', left: '62px', 'pointer-events': 'auto',
      right: 'var(--window-controls-width, 132px)', height: 'var(--window-drag-height, 34px)',
      'touch-action': 'none',
    });
    expect(declarationsFor('.window-controls')).toMatchObject({
      position: 'absolute', top: '0', right: '0', 'pointer-events': 'auto',
    });
    expect(declarationsFor("[data-windows-titlebar='true']")['--window-drag-height']).toBe('34px');
    for (const area of ['workspace', 'banners']) {
      expect(declarationsFor(`[data-windows-titlebar='true'] .window-titlebar-${area}`)['padding-top']).toBe('var(--window-drag-height)');
    }
    expect(declarationsFor("[data-windows-titlebar='true'] .window-titlebar-sidebar-actions > button")['z-index']).toBe('51');
    expect(declarationsFor("[data-windows-titlebar='true'] .window-titlebar-safe-header")['padding-right']).toBe('calc(var(--window-controls-width) + 8px)');
    expect(chrome?.querySelectorAll('.window-controls button')).toHaveLength(3);
    expect(container.querySelector('[data-tauri-drag-region]')?.tagName).toBe('SPAN');
    expect(container.querySelector('[data-tauri-drag-region] button')).toBeNull();
    expect(screen.getByRole('group', { name: '窗口控制' })).toBeDefined();

    const minimize = screen.getByRole('button', { name: '最小化' });
    const maximize = screen.getByRole('button', { name: '最大化' });
    const close = screen.getByRole('button', { name: '关闭窗口' });
    for (const button of [minimize, maximize, close]) {
      expect(button.classList.contains('text-[color:var(--text-primary)]')).toBe(true);
    }
    for (const button of [minimize, maximize]) {
      expect(button.classList.contains('hover:bg-[color:var(--surface-hover)]')).toBe(true);
    }
    expect(Array.from(close.classList)).toEqual(expect.arrayContaining(['hover:bg-[#C42B1C]', 'hover:text-white']));

    fireEvent.click(minimize);
    expect(desktopWindow.minimize).toHaveBeenCalledOnce();
    fireEvent.click(maximize);
    expect(desktopWindow.toggleMaximize).toHaveBeenCalledOnce();
    await screen.findByRole('button', { name: '还原窗口' });

    await act(async () => { maximized = false; resize?.(); });
    fireEvent.click(close);
    expect(desktopWindow.close).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: '最大化' })).toBeDefined();
    unmount();
    await waitFor(() => expect(unlisten).toHaveBeenCalledOnce());
  });

  function renderDragRegion() {
    vi.spyOn(navigator, 'platform', 'get').mockReturnValue('Win32');
    vi.stubGlobal('__TAURI_INTERNALS__', { invoke: vi.fn() });
    const startDragging = vi.fn().mockResolvedValue(undefined);
    const toggleMaximize = vi.fn().mockResolvedValue(undefined);
    setTauriDesktopWindow({
      minimize: vi.fn(), close: vi.fn(), startDragging, toggleMaximize,
      isMaximized: vi.fn().mockResolvedValue(false),
      onResized: vi.fn().mockResolvedValue(() => undefined),
    });
    const { container } = render(<WindowControls />);
    const region = container.querySelector('[data-tauri-drag-region]')!;
    return { region, startDragging, toggleMaximize };
  }

  it('leaves mouse drag and double-click exclusively to Tauri', () => {
    const { region, startDragging, toggleMaximize } = renderDragRegion();
    expect(fireEvent.pointerDown(region, { pointerType: 'mouse', isPrimary: true, button: 0 })).toBe(true);
    fireEvent.doubleClick(region);
    expect(startDragging).not.toHaveBeenCalled();
    expect(toggleMaximize).not.toHaveBeenCalled();
  });

  it.each(['pen', 'touch'])('cancels compatibility mousedown and starts one %s drag', (pointerType) => {
    const { region, startDragging } = renderDragRegion();
    expect(fireEvent.pointerDown(region, { pointerType, isPrimary: true, button: 0 })).toBe(false);
    expect(startDragging).toHaveBeenCalledOnce();
  });

  it.each([
    { isPrimary: false, button: 0 },
    { isPrimary: true, button: 2 },
  ])('ignores pen presses with isPrimary=$isPrimary and button=$button', (options) => {
    const { region, startDragging } = renderDragRegion();
    expect(fireEvent.pointerDown(region, { pointerType: 'pen', ...options })).toBe(true);
    expect(startDragging).not.toHaveBeenCalled();
  });

  it('does not intercept presses on descendants of interactive controls', () => {
    const { region, startDragging } = renderDragRegion();
    const icon = document.createElement('span');
    region.appendChild(document.createElement('button')).appendChild(icon);
    expect(fireEvent.pointerDown(icon, { pointerType: 'pen', isPrimary: true, button: 0 })).toBe(true);
    expect(startDragging).not.toHaveBeenCalled();
  });
});
