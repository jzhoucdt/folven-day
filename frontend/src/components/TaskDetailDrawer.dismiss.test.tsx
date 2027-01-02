import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t, useI18nStore } from '../i18n';
import type { CustomList, Task } from '../types';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { PRIORITY_CONFIG } from './taskPresentation';

const sampleTask: Task = {
  id: 'task-dismiss-1',
  title: 'Verify nested overlay Escape order',
  description: 'Check pickers and image lightbox dismissal',
  completed: false,
  status: 'todo',
  priority: 'medium',
  listId: 'inbox',
  dueDate: '',
  dueLabel: '',
  lunarTag: '',
  tags: [],
  subtasks: [],
  comments: [],
  attachments: [
    {
      id: 'att-img-1',
      name: 'diagram.png',
      type: 'image',
      url: 'https://example.com/diagram.png',
      size: '42 KB',
    },
  ],
};

const customLists: CustomList[] = [
  { id: 'list-work', name: 'Work', color: '#2DBE60', description: '' },
];

describe('TaskDetailDrawer popover and lightbox dismissal', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('closes the list picker on Escape first, closes on outside mousedown, and closes the docked drawer on second Escape', () => {
    const onClose = vi.fn();
    render(
      <TaskDetailDrawer
        task={sampleTask}
        presentation="docked"
        customLists={customLists}
        onClose={onClose}
        onUpdateTask={vi.fn()}
        onDeleteTask={vi.fn()}
      />,
    );

    const listTrigger = screen.getByRole('button', { name: 'Inbox' });
    fireEvent.click(listTrigger);
    expect(screen.getByRole('button', { name: 'Work' })).toBeTruthy();

    // Outside mousedown closes only the list picker
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('button', { name: 'Work' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Escape closes the list picker first without closing the drawer
    fireEvent.click(listTrigger);
    expect(screen.getByRole('button', { name: 'Work' })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: 'Work' })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    // Second Escape closes the docked drawer
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the priority picker on Escape first, closes on outside mousedown, and closes the docked drawer on second Escape', () => {
    const onClose = vi.fn();
    render(
      <TaskDetailDrawer
        task={sampleTask}
        presentation="docked"
        customLists={customLists}
        onClose={onClose}
        onUpdateTask={vi.fn()}
        onDeleteTask={vi.fn()}
      />,
    );

    const priorityTrigger = screen.getByRole('button', { name: PRIORITY_CONFIG.medium.label });
    fireEvent.click(priorityTrigger);
    expect(screen.getByRole('button', { name: PRIORITY_CONFIG.high.label })).toBeTruthy();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('button', { name: PRIORITY_CONFIG.high.label })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(priorityTrigger);
    expect(screen.getByRole('button', { name: PRIORITY_CONFIG.high.label })).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('button', { name: PRIORITY_CONFIG.high.label })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('closes the image preview lightbox on Escape first and the docked drawer on second Escape', () => {
    const onClose = vi.fn();
    render(
      <TaskDetailDrawer
        task={sampleTask}
        presentation="docked"
        customLists={customLists}
        onClose={onClose}
        onUpdateTask={vi.fn()}
        onDeleteTask={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: t('tasks.zoomPreview') }));
    expect(screen.getByRole('dialog', { name: t('tasks.attachmentPreview') })).toBeTruthy();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: t('tasks.attachmentPreview') })).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
