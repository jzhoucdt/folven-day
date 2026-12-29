import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t, useI18nStore } from '../i18n';

const mocks = vi.hoisted(() => ({
  empty: [] as unknown[],
  preferences: { weekColorMode: 'project', weekViewColor: null, weekViewOpacity: 0.85 } as Record<string, unknown>,
}));

vi.mock('../runtime', () => ({
  useEntities: () => mocks.empty,
  usePreferences: () => mocks.preferences,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
  updatePreferences: vi.fn(async () => ''),
  upsertEntity: vi.fn(async () => ''),
}));

import { CalendarView } from './CalendarView';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe('CalendarView view switcher popover height clamping', () => {
  let container: HTMLElement;
  let root: Root;

  beforeEach(() => {
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    useI18nStore.getState().setLanguage('en-US');
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    useI18nStore.getState().setLanguage('system');
  });

  it.each([
    { layout: 'desktop', isMobile: false },
    { layout: 'mobile', isMobile: true },
  ])('clamps max-height and enables vertical scrolling on $layout', async ({ isMobile }) => {
    await act(async () => root.render(
      <CalendarView isDark={false} isMobile={isMobile} onCreateTask={() => {}} onOpenTask={() => {}} />,
    ));

    const trigger = isMobile
      ? container.querySelector<HTMLButtonElement>(`button[aria-label="${t('calendar.changeView')}"]`)
      : [...container.querySelectorAll<HTMLButtonElement>('button')].find((btn) => btn.textContent?.trim() === t('calendar.weekView')) ?? null;

    expect(trigger).not.toBeNull();
    if (!trigger) return;
    await act(async () => { trigger.click(); });

    const menu = container.querySelector<HTMLElement>('[role="menu"]');
    expect(menu).not.toBeNull();
    if (!menu) return;
    expect(menu.classList.contains('w-56')).toBe(true);
    expect(menu.classList.contains('z-50')).toBe(true);
    expect(menu.classList.contains('max-h-[max(0px,calc(var(--calendar-view-menu-space,100dvh)-1rem))]')).toBe(true);
    expect(menu.classList.contains('overflow-y-auto')).toBe(true);
    expect(menu.classList.contains('overscroll-contain')).toBe(true);

    // Expanding multiDay keeps the menu open with the same scroll constraints
    const multiDayOption = [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
      .find((item) => item.textContent?.trim() === t('calendar.multiDayView'));
    expect(multiDayOption).toBeTruthy();
    if (!multiDayOption) return;
    await act(async () => { multiDayOption.click(); });

    const expandedMenu = container.querySelector<HTMLElement>('[role="menu"]');
    expect(expandedMenu).not.toBeNull();
    if (!expandedMenu) return;
    expect(expandedMenu.classList.contains('max-h-[max(0px,calc(var(--calendar-view-menu-space,100dvh)-1rem))]')).toBe(true);
    expect(expandedMenu.classList.contains('overflow-y-auto')).toBe(true);
    expect(expandedMenu.classList.contains('overscroll-contain')).toBe(true);

    // Timeline option remains present in the menu
    const timelineOption = [...expandedMenu.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')]
      .find((item) => item.textContent?.trim() === t('calendar.timeline'));
    expect(timelineOption).toBeTruthy();
  });
});
