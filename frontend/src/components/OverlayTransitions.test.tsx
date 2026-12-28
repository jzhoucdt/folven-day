import { useRef, useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { ActionMenu } from './ActionMenu';
import { CustomSelect } from './ui/CustomSelect';
import { SuiteSwitcher } from './SuiteSwitcher';

beforeEach(() => {
  useI18nStore.getState().setLanguage('en-US');
});

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
});

describe('Overlay exit transitions', () => {
  it('ActionMenu preserves rendered items and disables pointer/focus while exiting', async () => {
    function ContextMenuHarness() {
      const [menu, setMenu] = useState<{ id: string; x: number; y: number } | null>(null);
      const triggerRef = useRef<HTMLButtonElement>(null);
      return (
        <div>
          <button ref={triggerRef} type="button" onClick={() => setMenu({ id: 'p1', x: 120, y: 80 })}>
            Open project menu
          </button>
          <ActionMenu
            open={Boolean(menu)}
            onClose={() => setMenu(null)}
            triggerRef={triggerRef}
            ariaLabel="Project actions"
            style={menu ? { left: menu.x, top: menu.y } : undefined}
          >
            {menu && (
              <button type="button" role="menuitem" onClick={() => setMenu(null)}>
                Edit {menu.id}
              </button>
            )}
          </ActionMenu>
        </div>
      );
    }

    const { container } = render(<ContextMenuHarness />);
    const trigger = screen.getByRole('button', { name: 'Open project menu' });
    trigger.focus();
    fireEvent.click(trigger);

    const editItem = screen.getByRole('menuitem', { name: 'Edit p1' });
    expect(document.activeElement).toBe(editItem);

    fireEvent.keyDown(editItem, { key: 'Escape' });

    // Immediately hidden from accessibility tree and focus restored to trigger
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // Exiting node (if still animating out) must preserve content and disable interaction
    const exitingMenu = container.querySelector<HTMLElement>('[role="menu"]');
    if (exitingMenu) {
      expect(exitingMenu.textContent).toContain('Edit p1');
      expect(exitingMenu.style.left).toBe('120px');
      expect(exitingMenu.getAttribute('aria-hidden')).toBe('true');
      expect(exitingMenu.hasAttribute('inert')).toBe(true);
      expect(exitingMenu.className).toContain('pointer-events-none');
    }

    await waitFor(() => {
      expect(container.querySelector('[role="menu"]')).toBeNull();
    });
  });

  it('CustomSelect opens without one-way animate-fade-in and hides listbox cleanly on Escape', async () => {
    const onChange = vi.fn();
    const { container } = render(
      <CustomSelect
        value="a"
        ariaLabel="Priority"
        options={[
          { value: 'a', label: 'Alpha' },
          { value: 'b', label: 'Beta' },
        ]}
        onChange={onChange}
      />,
    );

    const combobox = screen.getByRole('combobox', { name: 'Priority' });
    fireEvent.click(combobox);

    const listbox = screen.getByRole('listbox', { name: 'Priority' });
    expect(listbox.className).not.toContain('animate-fade-in');

    fireEvent.keyDown(combobox, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();

    await waitFor(() => {
      expect(container.querySelector('[role="listbox"]')).toBeNull();
    });
  });

  it('SuiteSwitcher marks exiting popover aria-hidden/inert and unmounts cleanly on Escape', async () => {
    const { container } = render(<SuiteSwitcher connected={false} onOpenSync={vi.fn()} />);
    const trigger = screen.getByRole('button', { name: 'Folven Day' });
    trigger.focus();
    fireEvent.click(trigger);

    expect(screen.getByRole('menu')).toBeTruthy();

    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);

    await waitFor(() => {
      expect(container.querySelector('.suite-switcher-popover')).toBeNull();
    });
  });
});
