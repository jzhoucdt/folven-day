import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { SuiteSwitcher } from './SuiteSwitcher';

function openSwitcher() {
  render(<SuiteSwitcher connected={false} onOpenSync={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '行板' }));
}

describe('SuiteSwitcher Canvas link', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    vi.stubEnv('VITE_SUITE_CANVAS_URL', '');
    vi.stubEnv('VITE_SUITE_CANVAS_PROTOCOL', '');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('links to the Canvas download page when unconfigured', () => {
    openSwitcher();

    const item = screen.getByRole('menuitem', { name: '素幅 · Folven Canvas 了解与获取 ↗' });
    expect(item.tagName).toBe('A');
    expect(item.getAttribute('href')).toBe('https://github.com/jzhoucdt/folven-canvas');
    expect(item.getAttribute('target')).toBe('_blank');
    expect(item.getAttribute('rel')).toBe('noopener noreferrer');
    expect(item.hasAttribute('aria-disabled')).toBe(false);
  });

  it.each([
    ['VITE_SUITE_CANVAS_URL', 'https://canvas.example/workspace'],
    ['VITE_SUITE_CANVAS_URL', 'folven-canvas://open/workspace'],
    ['VITE_SUITE_CANVAS_PROTOCOL', 'inkos://open/workspace'],
  ])('links to the configured %s destination %s', (variable, href) => {
    vi.stubEnv(variable, href);
    openSwitcher();

    const item = screen.getByRole('menuitem', { name: '素幅 · Folven Canvas 打开 ↗' });
    expect(item.getAttribute('href')).toBe(href);
  });

  it('falls back to the information page for an unsafe configured URL', () => {
    vi.stubEnv('VITE_SUITE_CANVAS_URL', 'javascript://example');
    openSwitcher();

    expect(screen.getByText('了解与获取 ↗').closest('a')?.href).toBe('https://github.com/jzhoucdt/folven-canvas');
  });
});

it('opens sync settings from the offline Folven ID entry', () => {
  useI18nStore.getState().setLanguage('zh-CN');
  const onOpenSync = vi.fn();
  render(<SuiteSwitcher connected={false} onOpenSync={onOpenSync} />);
  try {
    fireEvent.click(screen.getByRole('button', { name: '行板' }));
    fireEvent.click(screen.getByRole('menuitem', { name: /织野账号 · Folven ID.*多端同步 · 协作 · AI MCP/ }));
    expect(onOpenSync).toHaveBeenCalledOnce();
  } finally {
    cleanup();
  }
});

describe('SuiteSwitcher variants', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    vi.stubEnv('VITE_SUITE_CANVAS_URL', '');
    vi.stubEnv('VITE_SUITE_CANVAS_PROTOCOL', '');
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllEnvs();
  });

  it('renders a compact rail trigger and opens its right-side popover with all actions', () => {
    const onOpenSync = vi.fn();
    const { container } = render(<SuiteSwitcher variant="rail" connected={false} onOpenSync={onOpenSync} />);
    const trigger = screen.getByRole('button', { name: '行板' });
    expect(trigger.querySelector('img')?.getAttribute('width')).toBe('30');
    expect(trigger.querySelector('span')).toBeNull();
    expect(trigger.querySelector('svg')).toBeNull();

    fireEvent.click(trigger);
    expect(container.querySelector('.suite-switcher-popover-rail')).not.toBeNull();
    expect(screen.getByRole('menuitem', { name: /Folven Canvas/ }).getAttribute('href')).toBe('https://github.com/jzhoucdt/folven-canvas');
    fireEvent.click(screen.getByRole('menuitem', { name: /Folven ID/ }));
    expect(onOpenSync).toHaveBeenCalledOnce();
  });

  it('renders suite entries inline and calls onNavigate when an item is activated', () => {
    const onNavigate = vi.fn();
    render(<SuiteSwitcher variant="inline" connected={false} onOpenSync={vi.fn()} onNavigate={onNavigate} />);
    expect(screen.getByRole('menuitem', { name: /Folven Canvas/ })).toBeDefined();
    fireEvent.click(screen.getByRole('menuitem', { name: /Folven ID/ }));
    expect(onNavigate).toHaveBeenCalledOnce();
  });
});
