import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../../i18n';
import type { FocusSession } from '../../types/domain';
import { FocusRecordModal } from './FocusRecordModal';

const sampleSession: FocusSession = {
  id: 'sess-1',
  userId: 'user-1',
  taskId: null,
  mode: 'pomodoro',
  status: 'completed',
  plannedMinutes: 25,
  actualSeconds: 1500,
  startedAt: '2026-12-21T08:00:00.000Z',
  endedAt: '2026-12-21T08:25:00.000Z',
  note: 'Session notes',
  createdAt: '2026-12-21T08:00:00.000Z',
  updatedAt: '2026-12-21T08:25:00.000Z',
  deletedAt: null,
  version: 1,
};

beforeEach(() => {
  useI18nStore.getState().setLanguage('en-US');
});

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
});

describe('FocusRecordModal', () => {
  it('clamps dialog height to viewport with vertical scrolling and preserves ARIA dialog attributes', () => {
    render(
      <FocusRecordModal
        session={sampleSession}
        target={null}
        tasks={[]}
        habits={[]}
        onClose={vi.fn()}
        onSaveNote={vi.fn(async () => true)}
        onRelink={vi.fn()}
        onDelete={vi.fn(async () => true)}
      />,
    );

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.className).toContain('max-h-[calc(100dvh-2rem)]');
    expect(dialog.className).toContain('overflow-y-auto');
  });

  it('opens nested FocusTargetPicker inside the clamped scrollable dialog', () => {
    render(
      <FocusRecordModal
        session={sampleSession}
        target={null}
        tasks={[]}
        habits={[]}
        onClose={vi.fn()}
        onSaveNote={vi.fn(async () => true)}
        onRelink={vi.fn()}
        onDelete={vi.fn(async () => true)}
      />,
    );

    const mainDialog = screen.getByRole('dialog');
    const changeLinkButton = screen.getByRole('button', { name: /link|change/i });
    fireEvent.click(changeLinkButton);

    const dialogs = screen.getAllByRole('dialog');
    expect(dialogs.length).toBe(2);
    const picker = dialogs.find((node) => node !== mainDialog);
    expect(picker).toBeDefined();
    expect(mainDialog.contains(picker ?? null)).toBe(true);
    expect(picker?.className).toContain('max-w-full');
  });
});
