import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useI18nStore } from '../i18n';
import { TaskCheckbox } from './TaskCheckbox';

beforeEach(() => useI18nStore.getState().setLanguage('en-US'));
afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
});

describe('TaskCheckbox accessibility', () => {
  it.each([
    ['high', 'High priority'],
    ['medium', 'Medium priority'],
    ['low', 'Low priority'],
  ] as const)('renders a distinct non-color indicator and priority aria-label for %s priority', (priority, priorityLabel) => {
    const { container } = render(
      <TaskCheckbox checked={false} priority={priority} onChange={() => {}} label="Ship release" />,
    );
    const button = screen.getByRole('button', { name: `Ship release · ${priorityLabel}` });
    expect(button).toBeTruthy();
    const indicator = container.querySelector(`[data-priority-indicator="${priority}"]`);
    expect(indicator).not.toBeNull();
    expect(indicator?.getAttribute('aria-hidden')).toBe('true');
  });

  it('includes No priority in aria-label and omits inner priority indicator for none', () => {
    const { container } = render(
      <TaskCheckbox checked={false} priority="none" onChange={() => {}} label="Buy milk" />,
    );
    expect(screen.getByRole('button', { name: 'Buy milk · No priority' })).toBeTruthy();
    expect(container.querySelector('[data-priority-indicator]')).toBeNull();
  });

  it('replaces the priority indicator with the checkmark when checked', () => {
    const { container } = render(
      <TaskCheckbox checked priority="high" onChange={() => {}} label="Done task" />,
    );
    expect(screen.getByRole('button', { name: 'Done task · High priority' }).getAttribute('aria-pressed')).toBe('true');
    expect(container.querySelector('[data-priority-indicator]')).toBeNull();
  });
});
