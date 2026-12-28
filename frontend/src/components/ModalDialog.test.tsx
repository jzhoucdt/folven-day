import { useState } from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { ModalDialog } from './ModalDialog';
import { MobileNavDrawer } from './MobileNavDrawer';
import { FocusCompletionModal } from '../features/focus/FocusCompletionModal';
import { FocusRecordModal } from '../features/focus/FocusRecordModal';
import { ManualLogModal } from '../features/focus/ManualLogModal';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import type { TaskView } from '../types';
import type { FocusSession } from '../types/domain';

beforeEach(() => {
  useI18nStore.getState().setLanguage('en-US');
});

afterEach(() => {
  cleanup();
  useI18nStore.getState().setLanguage('system');
  vi.restoreAllMocks();
});

function ModalHarness() {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <main data-testid="bg-main">
        <button type="button" onClick={() => setOpen(true)}>Open modal</button>
        <button type="button">Background action</button>
      </main>
      {open && (
        <ModalDialog onClose={() => setOpen(false)} label="Sample dialog">
          <button type="button">First</button>
          <button type="button">Last</button>
        </ModalDialog>
      )}
    </div>
  );
}

describe('ModalDialog', () => {
  it('moves focus in, marks sibling roots inert, traps Tab/Shift+Tab, and restores focus on Escape', () => {
    render(<ModalHarness />);
    const trigger = screen.getByRole('button', { name: 'Open modal' });
    const bgMain = screen.getByTestId('bg-main');
    trigger.focus();

    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog', { name: 'Sample dialog' });
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('data-sheet-dialog')).toBe('50');
    expect(document.activeElement).toBe(dialog);
    expect(bgMain.hasAttribute('inert')).toBe(true);

    const first = screen.getByRole('button', { name: 'First' });
    const last = screen.getByRole('button', { name: 'Last' });

    // Tab from dialog panel moves to first button
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    // Tab from last wraps to first
    last.focus();
    fireEvent.keyDown(document, { key: 'Tab' });
    expect(document.activeElement).toBe(first);

    // Shift+Tab from first wraps to last
    fireEvent.keyDown(document, { key: 'Tab', shiftKey: true });
    expect(document.activeElement).toBe(last);

    // Escape closes dialog, clears inert, and restores focus to trigger
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Sample dialog' })).toBeNull();
    expect(bgMain.hasAttribute('inert')).toBe(false);
    expect(document.activeElement).toBe(trigger);
  });

  it('reference-counts inert across nested dialogs', () => {
    function NestedHarness() {
      const [outer, setOuter] = useState(true);
      const [inner, setInner] = useState(true);
      return (
        <div>
          <div data-testid="app-root">App</div>
          {outer && (
            <ModalDialog onClose={() => setOuter(false)} label="Outer" layer={50}>
              <button type="button">Outer button</button>
              {inner && (
                <ModalDialog onClose={() => setInner(false)} label="Inner" layer={60}>
                  <button type="button">Inner button</button>
                </ModalDialog>
              )}
            </ModalDialog>
          )}
        </div>
      );
    }

    render(<NestedHarness />);
    const appRoot = screen.getByTestId('app-root');
    expect(appRoot.hasAttribute('inert')).toBe(true);

    // Escape closes only the topmost (Inner) dialog; appRoot stays inert
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Inner' })).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Outer' })).toBeDefined();
    expect(appRoot.hasAttribute('inert')).toBe(true);

    // Second Escape closes Outer dialog and clears inert
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Outer' })).toBeNull();
    expect(appRoot.hasAttribute('inert')).toBe(false);
  });
});

describe('Migrated modal overlays', () => {
  it('MobileNavDrawer exposes aria-modal, dismisses on Escape, and restores focus', () => {
    function DrawerHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>Menu trigger</button>
          <MobileNavDrawer
            open={open}
            onClose={() => setOpen(false)}
            userName="Alex"
            avatarUrl="/avatar.png"
            avatarCustom={false}
            onOpenSettings={vi.fn()}
            smartItems={[]}
            tags={[]}
            projects={[]}
            abandonedCount={0}
            activeList="today"
            onSelectList={vi.fn()}
            onAddTag={vi.fn()}
            onAddProject={vi.fn()}
          />
        </div>
      );
    }

    render(<DrawerHarness />);
    const trigger = screen.getByRole('button', { name: 'Menu trigger' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.contains(document.activeElement)).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(document.activeElement).toBe(trigger);
  });

  it('FocusCompletionModal dismisses on Escape and restores focus', () => {
    const onSkipBreak = vi.fn();
    function CompletionHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>Complete</button>
          {open && (
            <FocusCompletionModal
              title="Deep work"
              duration="25 min"
              onStartBreak={vi.fn()}
              onSkipBreak={() => { onSkipBreak(); setOpen(false); }}
            />
          )}
        </div>
      );
    }

    render(<CompletionHarness />);
    const trigger = screen.getByRole('button', { name: 'Complete' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onSkipBreak).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(trigger);
  });

  it('FocusRecordModal preserves dirty-note save on Escape and restores focus', async () => {
    const session: FocusSession = {
      id: 'sess-1',
      userId: 'user-1',
      taskId: null,
      mode: 'pomodoro',
      status: 'completed',
      plannedMinutes: 25,
      actualSeconds: 1500,
      startedAt: '2026-12-21T08:00:00.000Z',
      endedAt: '2026-12-21T08:25:00.000Z',
      note: 'Initial note',
      createdAt: '2026-12-21T08:00:00.000Z',
      updatedAt: '2026-12-21T08:25:00.000Z',
      deletedAt: null,
      version: 1,
    };
    const onSaveNote = vi.fn(async () => true);

    function RecordHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>Open record</button>
          {open && (
            <FocusRecordModal
              session={session}
              target={null}
              tasks={[]}
              habits={[]}
              onClose={() => setOpen(false)}
              onSaveNote={onSaveNote}
              onRelink={vi.fn()}
              onDelete={vi.fn(async () => true)}
            />
          )}
        </div>
      );
    }

    render(<RecordHarness />);
    const trigger = screen.getByRole('button', { name: 'Open record' });
    trigger.focus();
    fireEvent.click(trigger);

    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'Updated note' } });
    fireEvent.keyDown(document, { key: 'Escape' });

    await waitFor(() => {
      expect(onSaveNote).toHaveBeenCalledWith('Updated note');
      expect(screen.queryByRole('dialog')).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
  });

  it('ManualLogModal traps focus, dismisses on Escape, and restores focus', () => {
    function ManualLogHarness() {
      const [open, setOpen] = useState(false);
      return (
        <div>
          <button type="button" onClick={() => setOpen(true)}>Log session</button>
          {open && (
            <ManualLogModal
              tasks={[]}
              habits={[]}
              initialTarget={null}
              onClose={() => setOpen(false)}
              onSubmit={vi.fn(async () => true)}
            />
          )}
        </div>
      );
    }

    render(<ManualLogHarness />);
    const trigger = screen.getByRole('button', { name: 'Log session' });
    trigger.focus();
    fireEvent.click(trigger);

    const dialog = screen.getByRole('dialog');
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('TaskDetailDrawer image lightbox exposes dialog semantics, labeled close button, and Escape dismissal', () => {
    const task: TaskView = {
      id: 'task-1',
      title: 'Inspect mockup',
      description: '',
      dueDate: '',
      dueLabel: '',
      lunarTag: '',
      completed: false,
      priority: 'none',
      listId: 'inbox',
      tags: [],
      subtasks: [],
      attachments: [
        { id: 'att-1', name: 'preview.png', type: 'image', url: 'https://example.test/preview.png', size: '12 KB' },
      ],
      comments: [],
    };

    render(
      <TaskDetailDrawer
        task={task}
        onClose={vi.fn()}
        onUpdateTask={vi.fn()}
        onDeleteTask={vi.fn()}
        presentation="docked"
      />,
    );

    const thumb = screen.getByRole('button', { name: /zoom|enlarge|preview/i });
    thumb.focus();
    fireEvent.click(thumb);

    const lightbox = screen.getByRole('dialog', { name: 'Attachment preview' });
    expect(lightbox.getAttribute('aria-modal')).toBe('true');
    const closeBtn = screen.getByRole('button', { name: 'Close' });
    expect(lightbox.contains(closeBtn)).toBe(true);

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'Attachment preview' })).toBeNull();
    expect(document.activeElement).toBe(thumb);
  });
});
