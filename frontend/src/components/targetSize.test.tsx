// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskCheckbox } from './TaskCheckbox';
import { CalendarQuickCreate } from './CalendarQuickCreate';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import type { Task } from '../types';

afterEach(cleanup);

describe('WCAG 2.2 SC 2.5.8 24x24px target-size utilities', () => {
  it('defines the shared .fv-target-24 C42 utility in index.css', () => {
    const css = readFileSync(resolve(__dirname, '../index.css'), 'utf8');
    expect(css).toMatch(/\.fv-target-24\s*\{[^}]*min-width:\s*24px;[^}]*min-height:\s*24px;/s);
  });

  it('renders TaskCheckbox as a .fv-target-24 button around the visual circle for both sm and md sizes', () => {
    const onChange = vi.fn();
    const { rerender } = render(
      <TaskCheckbox size="sm" checked={false} priority="high" onChange={onChange} label="Complete subtask" />,
    );
    const smBtn = screen.getByRole('button', { name: 'Complete subtask' });
    expect(smBtn.className).toContain('fv-target-24');
    expect(smBtn.querySelector('span')).not.toBeNull();

    rerender(
      <TaskCheckbox size="md" checked={true} priority="medium" onChange={onChange} label="Complete task" />,
    );
    const mdBtn = screen.getByRole('button', { name: 'Complete task' });
    expect(mdBtn.className).toContain('fv-target-24');
    expect(mdBtn.querySelector('span')).not.toBeNull();
  });

  it('applies .fv-target-24 to tag remove buttons in CalendarQuickCreate', () => {
    render(
      <CalendarQuickCreate
        value={{ date: '2026-12-21', startTime: '09:00', endTime: '10:00', reminderOffsets: [], rrule: null }}
        customLists={[]}
        availableTags={[{ id: 't1', label: 'focus', color: '#5E8BC7' }]}
        onAddTask={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // Select the available tag chip so its removable pill renders
    fireEvent.click(screen.getByRole('button', { name: /focus/i }));
    const removeBtn = screen.getByRole('button', { name: /focus/i });
    expect(removeBtn.className).toContain('fv-target-24');
  });

  it('applies .fv-target-24 to tag remove and Add file buttons in TaskDetailDrawer', () => {
    const task: Task = {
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

    render(
      <TaskDetailDrawer
        task={task}
        presentation="docked"
        customLists={[]}
        availableTags={[{ id: 't1', label: 'deep-work', color: '#5E8BC7' }]}
        onClose={vi.fn()}
        onUpdateTask={vi.fn()}
        onDeleteTask={vi.fn()}
        onUploadAttachments={vi.fn()}
      />,
    );

    const removeTagBtn = screen.getByRole('button', { name: /deep-work/i });
    expect(removeTagBtn.className).toContain('fv-target-24');

    const subtaskCheckbox = screen.getByRole('button', { name: /Check 24px box/i });
    expect(subtaskCheckbox.className).toContain('fv-target-24');

    const addFileBtn = screen.getByRole('button', { name: /Add file|添加文件/i });
    expect(addFileBtn.className).toContain('fv-target-24');
  });
});
