import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { HabitFormDialog } from './HabitFormDialog';

describe('HabitFormDialog compact mobile form', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
    vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
    vi.unstubAllGlobals();
  });

  it('collapses secondary options by default, omits the unused Group row, and pins Cancel/Create', () => {
    render(<HabitFormDialog open onSubmit={vi.fn()} onDismiss={vi.fn()} />);

    expect(screen.getByLabelText('Habit name')).toBeTruthy();
    expect(screen.getByText('Frequency')).toBeTruthy();
    expect(screen.getByText('Goal')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();

    const moreToggle = screen.getByRole('button', { name: /More options/ });
    expect(moreToggle.getAttribute('aria-expanded')).toBe('false');
    expect(screen.getByText('Start date, color, reminder')).toBeTruthy();

    // Secondary controls are collapsed by default
    expect(screen.queryByLabelText('Start date')).toBeNull();
    expect(screen.queryByLabelText('Duration')).toBeNull();
    expect(screen.queryByLabelText('Habit color')).toBeNull();
    expect(screen.queryByLabelText('Show in Today')).toBeNull();
    // Unused Group selector is never rendered
    expect(screen.queryByText('Group')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Morning' })).toBeNull();

    // Expanding More options reveals all secondary controls, still without Group
    fireEvent.click(moreToggle);
    expect(moreToggle.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Start date')).toBeTruthy();
    expect(screen.getByLabelText('Duration')).toBeTruthy();
    expect(screen.getByLabelText('Habit color')).toBeTruthy();
    expect(screen.getByLabelText('Add reminder')).toBeTruthy();
    expect(screen.getByRole('switch', { name: 'Show in Today' })).toBeTruthy();
    expect(screen.queryByText('Group')).toBeNull();
  });

  it('expands More options and focuses the color picker when clicking the header color swatch', () => {
    render(<HabitFormDialog open onSubmit={vi.fn()} onDismiss={vi.fn()} />);

    const moreToggle = screen.getByRole('button', { name: /More options/ });
    expect(moreToggle.getAttribute('aria-expanded')).toBe('false');

    fireEvent.click(screen.getByRole('button', { name: 'Choose a habit color' }));
    expect(moreToggle.getAttribute('aria-expanded')).toBe('true');

    const colorGroup = screen.getByRole('group', { name: 'Habit color' });
    expect(colorGroup.contains(document.activeElement)).toBe(true);
  });

  it('renders localized More options copy in zh-CN', () => {
    useI18nStore.getState().setLanguage('zh-CN');
    render(<HabitFormDialog open onSubmit={vi.fn()} onDismiss={vi.fn()} />);

    expect(screen.getByText('更多选项')).toBeTruthy();
    expect(screen.getByText('开始日期、颜色、提醒')).toBeTruthy();
    expect(screen.queryByText('所属分组')).toBeNull();
  });
});
