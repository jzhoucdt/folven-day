// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import type { TaskView } from '../types';
import { CalendarQuickCreate } from './CalendarQuickCreate';
import { TaskCheckbox } from './TaskCheckbox';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { PRIORITY_CONFIG } from './taskPresentation';

afterEach(cleanup);

describe('WCAG 2.2 SC 2.5.8 compact pointer targets', () => {
  it('sets the 24px minimum on the transparent hit area and color inputs', () => {
    const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
    expect(css).toMatch(/\.fv-target-24:not\(input\)::after,\s*input\.fv-target-24\s*\{[^}]*position:\s*absolute;[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/);
  });

  it.each(['sm', 'md'] as const)('keeps the %s TaskCheckbox as a named toggle with an expanded hit area', (size) => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TaskCheckbox size={size} checked={false} priority="high" onChange={onChange} label="Complete task" />,
    );
    const button = screen.getByRole('button', { name: `Complete task · ${PRIORITY_CONFIG.high.label}` });
    expect(button.classList.contains('fv-target-24')).toBe(true);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(button);
    expect(onChange).toHaveBeenCalledOnce();

    rerender(<TaskCheckbox size={size} checked priority="high" onChange={onChange} label="Complete task" />);
    expect(button.getAttribute('aria-pressed')).toBe('true');
  });

  it('expands the selected tag remove button in CalendarQuickCreate', () => {
    render(
      <CalendarQuickCreate
        value={{ date: '2026-12-21', startTime: '09:00', endTime: '10:00', reminderOffsets: [], rrule: null }}
        customLists={[]}
        availableTags={[{ id: 't1', label: 'focus', color: '#5E8BC7' }]}
        onAddTask={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: 'focus' }));
    const removeTagName = t('tasks.removeTag', { name: 'focus' });
    const removeButton = screen.getByRole('button', { name: removeTagName });
    expect(removeButton.classList.contains('fv-target-24')).toBe(true);
    fireEvent.click(removeButton);
    expect(screen.queryByRole('button', { name: removeTagName })).toBeNull();
  });

  it('expands the tag remove, subtask toggle, and Add file buttons in TaskDetailDrawer', () => {
    const task: TaskView = {
      id: 'task-1',
      title: 'Review WCAG targets',
      description: '',
      completed: false,
      priority: 'medium',
      listId: 'inbox',
      dueDate: '2026-12-21',
      dueLabel: 'Today',
      lunarTag: '',
      tags: ['deep-work'],
      subtasks: [{ id: 'sub-1', title: 'Check 24px box', completed: false }],
      comments: [],
      attachments: [],
    };
    const onUpdateTask = vi.fn();

    render(
      <TaskDetailDrawer
        task={task}
        presentation="docked"
        customLists={[]}
        availableTags={[{ id: 't1', label: 'deep-work', color: '#5E8BC7' }]}
        onClose={vi.fn()}
        onUpdateTask={onUpdateTask}
        onDeleteTask={vi.fn()}
        onUploadAttachments={vi.fn()}
      />,
    );

    const removeButton = screen.getByRole('button', { name: t('tasks.removeTag', { name: 'deep-work' }) });
    const subtaskButton = screen.getByRole('button', {
      name: `${t('tasks.namedSubtask', { title: 'Check 24px box' })} · ${PRIORITY_CONFIG.none.label}`,
    });
    const addFileButton = screen.getByRole('button', { name: t('tasks.addFile') });
    for (const button of [removeButton, subtaskButton, addFileButton]) {
      expect(button.classList.contains('fv-target-24')).toBe(true);
    }
    fireEvent.click(removeButton);
    expect(onUpdateTask.mock.calls[0]).toEqual([task.id, { tags: [] }, undefined, undefined]);
  });
});
