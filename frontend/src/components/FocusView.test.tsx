// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import type { FocusSession } from '../types/domain';
import { ProductionFocusView } from './FocusView';

const runtimeMocks = vi.hoisted(() => ({
  deleteEntity: vi.fn(async () => 'mut-delete'),
  restoreEntity: vi.fn(async () => 'mut-restore'),
  upsertEntity: vi.fn(async () => 'mut-upsert'),
}));

vi.mock('../runtime', () => ({
  deleteEntity: runtimeMocks.deleteEntity,
  restoreEntity: runtimeMocks.restoreEntity,
  upsertEntity: runtimeMocks.upsertEntity,
  describeError: (error: unknown) => (error instanceof Error ? error.message : String(error)),
}));

function makeSession(id: string): FocusSession {
  const now = new Date();
  const start = new Date(now.getTime() - 25 * 60_000);
  return {
    id,
    userId: 'user-1',
    version: 2,
    createdAt: start.toISOString(),
    updatedAt: now.toISOString(),
    deletedAt: null,
    taskId: null,
    mode: 'pomodoro',
    status: 'completed',
    plannedMinutes: 25,
    actualSeconds: 1500,
    note: 'Deep work',
    startedAt: start.toISOString(),
    endedAt: now.toISOString(),
  };
}

describe('ProductionFocusView focus record deletion undo', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
    runtimeMocks.deleteEntity.mockClear();
    runtimeMocks.restoreEntity.mockClear();
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('soft-deletes a focus record and provides an undo callback that restores it', async () => {
    const session = makeSession('focus-1');
    const onSessionDeleted = vi.fn();
    const controller = {
      active: undefined,
      sessions: [session],
      busy: false,
      notice: '',
      toast: '',
      setNotice: vi.fn(),
      start: vi.fn(async () => true),
      togglePaused: vi.fn(async () => true),
      finish: vi.fn(async () => true),
      abandon: vi.fn(async () => true),
      updateNote: vi.fn(async () => true),
      breakState: { active: false, startedAt: 0, plannedMinutes: 5, paused: false, pausedAt: null, totalPausedMs: 0 },
      startBreak: vi.fn(),
      toggleBreakPaused: vi.fn(),
      skipBreak: vi.fn(),
      completionState: null,
      dismissCompletion: vi.fn(),
    } as unknown as Parameters<typeof ProductionFocusView>[0]['controller'];

    render(
      <ProductionFocusView
        controller={controller}
        tasks={[]}
        habits={[]}
        onSessionDeleted={onSessionDeleted}
      />,
    );

    const recordButton = screen.getByRole('button', { name: /Deep work/i });
    fireEvent.click(recordButton);

    const deleteButton = screen.getByRole('button', { name: 'Delete focus session' });
    await act(async () => {
      fireEvent.click(deleteButton);
      await Promise.resolve();
    });

    expect(runtimeMocks.deleteEntity).toHaveBeenCalledWith('focusSession', 'focus-1');
    expect(onSessionDeleted).toHaveBeenCalledTimes(1);

    const undoFn = onSessionDeleted.mock.calls[0]?.[0] as () => Promise<void>;
    await act(async () => {
      await undoFn();
    });
    expect(runtimeMocks.restoreEntity).toHaveBeenCalledWith('focusSession', 'focus-1');
  });
});
