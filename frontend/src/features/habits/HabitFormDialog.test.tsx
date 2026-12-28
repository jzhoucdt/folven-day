// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import { enUS } from '../../i18n/en-US';
import { zhCN } from '../../i18n/zh-CN';
import type { Habit } from '../../types';
import { HabitFormDialog } from './HabitFormDialog';
import { defaultSchedule } from './habitSchedule';

function makeCustomEmptyHabit(): Habit {
  return {
    id: 'habit-1',
    name: 'Stretch',
    category: 'other',
    targetLabel: 'Once per day',
    color: '#1E7E45',
    streak: 0,
    bestStreak: 0,
    completedToday: false,
    weekHistory: [false, false, false, false, false, false, false],
    archived: false,
    note: '',
    schedule: {
      ...defaultSchedule,
      type: 'custom_days',
      days: [],
      startDate: '2026-12-28',
    },
  };
}

describe('HabitFormDialog field-level error identification', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('allows submitting an empty habit name, links localized error to the input, focuses it, and clears on edit', () => {
    const onSubmit = vi.fn();
    render(<HabitFormDialog open onSubmit={onSubmit} onDismiss={vi.fn()} />);

    const submit = screen.getByRole('button', { name: enUS['views.habits.create'] }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    expect(onSubmit).not.toHaveBeenCalled();
    const nameInput = screen.getByLabelText(enUS['views.habits.name']) as HTMLInputElement;
    expect(nameInput.getAttribute('aria-required')).toBe('true');
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');
    const errorId = nameInput.getAttribute('aria-describedby');
    expect(errorId).toBeTruthy();
    const errorEl = errorId ? document.getElementById(errorId) : null;
    expect(errorEl?.textContent).toBe(enUS['views.habits.nameRequired']);
    expect(errorEl?.getAttribute('role')).toBe('alert');
    expect(document.activeElement).toBe(nameInput);

    fireEvent.change(nameInput, { target: { value: 'Read 20m' } });
    expect(nameInput.getAttribute('aria-invalid')).toBeNull();
    expect(nameInput.getAttribute('aria-describedby')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('displays Chinese localized nameRequired error in zh-CN', () => {
    useI18nStore.getState().setLanguage('zh-CN');
    render(<HabitFormDialog open onSubmit={vi.fn()} onDismiss={vi.fn()} />);

    fireEvent.click(screen.getByRole('button', { name: zhCN['views.habits.create'] }));
    const nameInput = screen.getByLabelText(zhCN['views.habits.name']);
    const errorId = nameInput.getAttribute('aria-describedby');
    expect(errorId && document.getElementById(errorId)?.textContent).toBe(zhCN['views.habits.nameRequired']);
  });

  it('links pickWeekday error to HabitFrequencyPicker and avoids multiple simultaneous alerts', () => {
    const onSubmit = vi.fn();
    render(<HabitFormDialog open habit={makeCustomEmptyHabit()} onSubmit={onSubmit} onDismiss={vi.fn()} />);

    const nameInput = screen.getByLabelText(enUS['views.habits.name']) as HTMLInputElement;
    const freqButton = screen.getByLabelText(enUS['views.habits.frequency']) as HTMLButtonElement;

    // Clear name so both name and frequency fail simultaneously
    fireEvent.change(nameInput, { target: { value: '   ' } });
    fireEvent.click(screen.getByRole('button', { name: enUS['views.common.save'] }));

    expect(onSubmit).not.toHaveBeenCalled();
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');
    expect(freqButton.getAttribute('aria-invalid')).toBe('true');

    const nameErrId = nameInput.getAttribute('aria-describedby');
    const freqErrId = freqButton.getAttribute('aria-describedby');
    expect(nameErrId && document.getElementById(nameErrId)?.textContent).toBe(enUS['views.habits.nameRequired']);
    expect(freqErrId && document.getElementById(freqErrId)?.textContent).toBe(enUS['views.habits.pickWeekday']);
    // Only one simultaneous role="alert" region
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(document.activeElement).toBe(nameInput);

    // Fix name, submit again -> frequency becomes the primary alert and receives focus
    fireEvent.change(nameInput, { target: { value: 'Stretch' } });
    fireEvent.click(screen.getByRole('button', { name: enUS['views.common.save'] }));
    expect(nameInput.getAttribute('aria-invalid')).toBeNull();
    expect(freqButton.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe(enUS['views.habits.pickWeekday']);
    expect(document.activeElement).toBe(freqButton);
  });
});
