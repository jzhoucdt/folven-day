import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useI18nStore } from '../i18n';
import { TasksView } from './TasksView';

describe('TasksView workflow bridges', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('en-US');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage('system');
  });

  it('shows a lightweight Today habits bridge when no habits exist yet and calls onOpenHabits', () => {
    const onOpenHabits = vi.fn();
    render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={vi.fn()}
        onAddTask={vi.fn()}
        onToggleTask={vi.fn()}
        todayHabits={[]}
        onOpenHabits={onOpenHabits}
      />,
    );

    expect(screen.getByText('Today’s habits')).toBeTruthy();
    expect(screen.getByText('Check off daily routines here')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Set up habits →' }));
    expect(onOpenHabits).toHaveBeenCalledOnce();
  });

  it('creates and selects a new tag inline inside the mobile quick-add tag picker', async () => {
    const onUpsertTag = vi.fn().mockResolvedValue('tag-deepwork');
    const onAddTask = vi.fn();

    render(
      <TasksView
        tasks={[]}
        activeList="today"
        selectedTaskId={null}
        onSelectTask={vi.fn()}
        onAddTask={onAddTask}
        onToggleTask={vi.fn()}
        isMobile
        quickAddRequest={1}
        tagItems={[]}
        onUpsertTag={onUpsertTag}
      />,
    );

    const tagTrigger = screen.getByRole('button', { name: 'Select tags' });
    fireEvent.click(tagTrigger);

    const tagInput = screen.getByRole('textbox', { name: 'New tag' });
    fireEvent.change(tagInput, { target: { value: 'DeepWork' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add tag' }));

    await waitFor(() => expect(onUpsertTag).toHaveBeenCalledWith('DeepWork', null));
    expect(screen.getByText('#DeepWork')).toBeTruthy();
  });
});
