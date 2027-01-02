import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TaskFilterBar } from './TaskFilterBar';
import { useI18nStore } from '../i18n';
import { defaultTaskFilter } from '../features/tasks/taskFilters';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let reducedMotionMatches = false;
const reducedMotionListeners = new Set<() => void>();
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  writable: true,
  value: vi.fn().mockImplementation((query: string) => {
    const isReducedQuery = query.includes('prefers-reduced-motion');
    return {
      get matches() { return isReducedQuery ? reducedMotionMatches : false; },
      media: query,
      onchange: null,
      addListener: (cb: () => void) => { if (isReducedQuery) reducedMotionListeners.add(cb); },
      removeListener: (cb: () => void) => { if (isReducedQuery) reducedMotionListeners.delete(cb); },
      addEventListener: (_type: string, cb: () => void) => { if (isReducedQuery) reducedMotionListeners.add(cb); },
      removeEventListener: (_type: string, cb: () => void) => { if (isReducedQuery) reducedMotionListeners.delete(cb); },
      dispatchEvent: vi.fn(),
    };
  }),
});

function setReducedMotion(matches: boolean) {
  reducedMotionMatches = matches;
  reducedMotionListeners.forEach((cb) => cb());
}

describe('collapsible filter panel', () => {
  beforeEach(() => {
    setReducedMotion(false);
    useI18nStore.getState().setLanguage('zh-CN');
  });
  afterEach(() => {
    setReducedMotion(false);
    vi.restoreAllMocks();
    useI18nStore.getState().setLanguage('system');
  });

  it('starts collapsed with a one-line summary and expands/collapses on toggle with inert', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<TaskFilterBar filter={{ ...defaultTaskFilter, tags: ['#a'] }} onChange={() => {}} tagLabels={['#a', '#b']} lists={[]} matchCount={7} />);
    });
    expect(host.textContent).toContain('共 7 项');
    expect(host.querySelectorAll('[data-summary-chip]').length).toBe(1);
    const toggle = host.querySelector('button[aria-expanded]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    const panelId = toggle.getAttribute('aria-controls');
    expect(panelId).toBeTruthy();
    const panel = document.getElementById(panelId!);
    expect(panel?.hasAttribute('inert')).toBe(true);
    expect([...host.querySelectorAll('[aria-pressed]')].every((el) => el.closest('[inert]') === panel)).toBe(true);

    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.hasAttribute('inert')).toBe(false);
    expect(host.querySelectorAll('[aria-pressed]').length).toBeGreaterThan(5);
    expect([...host.querySelectorAll('[aria-pressed]')].every((el) => el.closest('[inert]') === null)).toBe(true);

    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel?.hasAttribute('inert')).toBe(true);
    await act(async () => { root.unmount(); });
    host.remove();
  });

  it('disables chevron transition and toggles inert immediately under reduced motion', async () => {
    setReducedMotion(true);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    await act(async () => {
      root.render(<TaskFilterBar filter={defaultTaskFilter} onChange={() => {}} tagLabels={[]} lists={[]} matchCount={0} />);
    });
    const toggle = host.querySelector('button[aria-expanded]') as HTMLButtonElement;
    const panel = document.getElementById(toggle.getAttribute('aria-controls')!);
    const chevron = toggle.querySelectorAll('svg')[1];
    expect(chevron?.getAttribute('class')).not.toContain('transition-transform');
    expect(panel?.hasAttribute('inert')).toBe(true);

    await act(async () => { toggle.click(); });
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(panel?.hasAttribute('inert')).toBe(false);
    await act(async () => { root.unmount(); });
    host.remove();
  });
});
