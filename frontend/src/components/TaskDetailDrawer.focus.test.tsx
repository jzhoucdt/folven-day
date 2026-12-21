import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../types';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { t, useI18nStore } from '../i18n';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const sampleTask: Task = {
  id: 'task-focus-1',
  title: 'Review keyboard focus',
  description: 'Check subtask delete and attachment zoom controls',
  completed: false,
  status: 'todo',
  priority: 'medium',
  listId: 'inbox',
  dueDate: '',
  dueLabel: '',
  lunarTag: '',
  tags: [],
  subtasks: [{ id: 'sub-1', title: 'Tab to delete button', completed: false }],
  comments: [],
  attachments: [
    {
      id: 'att-1',
      name: 'wireframe.png',
      type: 'image',
      url: 'https://example.com/wireframe.png',
      size: '120 KB',
    },
  ],
};

describe('TaskDetailDrawer keyboard focus visibility', () => {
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
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  it('reveals subtask delete and attachment zoom buttons on keyboard focus with fv-focus-ring', async () => {
    await act(async () => {
      root.render(
        <TaskDetailDrawer
          task={sampleTask}
          presentation="docked"
          onClose={vi.fn()}
          onUpdateTask={vi.fn()}
          onDeleteTask={vi.fn()}
        />,
      );
    });

    const deleteSubtaskBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('tasks.deleteSubtask')}"]`);
    const zoomBtn = container.querySelector<HTMLButtonElement>(`button[aria-label="${t('tasks.zoomPreview')}"]`);

    expect(deleteSubtaskBtn).not.toBeNull();
    expect(zoomBtn).not.toBeNull();

    for (const btn of [deleteSubtaskBtn!, zoomBtn!]) {
      expect(btn.classList.contains('focus-visible:opacity-100')).toBe(true);
      expect(btn.classList.contains('group-focus-within:opacity-100')).toBe(true);
      expect(btn.classList.contains('fv-focus-ring')).toBe(true);
    }

    const inputs = Array.from(container.querySelectorAll<HTMLElement>('input[type="text"], textarea'));
    expect(inputs.length).toBeGreaterThanOrEqual(4);
    for (const field of inputs) {
      expect(field.className).toContain('fv-focus-ring');
      expect(field.className).not.toContain('outline-none');
    }
  });
});
