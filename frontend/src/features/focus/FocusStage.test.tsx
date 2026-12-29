import { cleanup, render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t, useI18nStore } from '../../i18n';
import { FocusStage } from './FocusStage';

function renderStage(props: Partial<ComponentProps<typeof FocusStage>> = {}) {
  return render(
    <FocusStage
      mode="pomodoro"
      onChangeMode={vi.fn()}
      seconds={1500}
      plannedMinutes={25}
      onChangeMinutes={vi.fn()}
      hasSession={false}
      running={false}
      tasks={[]}
      habits={[]}
      target={null}
      onPickTarget={vi.fn()}
      onToggleRun={vi.fn()}
      onFinish={vi.fn()}
      onAbandon={vi.fn()}
      onAddManual={vi.fn()}
      {...props}
    />,
  );
}

describe('FocusStage responsive wrapping', () => {
  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('wraps the header row and keeps the manual log button non-shrinking', () => {
    useI18nStore.getState().setLanguage('en-US');
    renderStage({ isMobile: true });

    const heading = screen.getByRole('heading', { name: t('views.focus.pomodoroFocus') });
    const headerRow = heading.parentElement;
    expect(headerRow).not.toBeNull();
    expect(headerRow?.classList.contains('flex')).toBe(true);
    expect(headerRow?.classList.contains('flex-wrap')).toBe(true);

    const logButton = screen.getByRole('button', { name: t('views.focus.logSession') });
    expect(logButton.classList.contains('shrink-0')).toBe(true);
  });

  it('wraps the active timer controls container so Pause, Finish, and Abandon wrap cleanly', () => {
    useI18nStore.getState().setLanguage('en-US');
    renderStage({ hasSession: true, running: true, isMobile: true });

    const pauseButton = screen.getByRole('button', { name: t('views.focus.pause') });
    const finishButton = screen.getByRole('button', { name: t('views.focus.finish') });
    const abandonButton = screen.getByTitle(t('views.focus.abandonSession'));

    const controlsRow = pauseButton.parentElement;
    expect(controlsRow).not.toBeNull();
    expect(controlsRow).toBe(finishButton.parentElement);
    expect(controlsRow).toBe(abandonButton.parentElement);
    expect(controlsRow?.classList.contains('flex')).toBe(true);
    expect(controlsRow?.classList.contains('flex-wrap')).toBe(true);
  });
});
