import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import type { Task } from '../types';
import type { TaskAttachmentUpload } from '../storage/db';
import { emptyTaskRange } from '../features/tasks/taskTiming';
import { END_REMINDER, PERSISTENT_REMINDER } from '../features/tasks/reminderMeta';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { TaskDetailDrawer } from './TaskDetailDrawer';
import { TaskWorkspaceLayout } from './TaskWorkspaceLayout';
import { useI18nStore } from '../i18n';

beforeEach(() => useI18nStore.getState().setLanguage('zh-CN'));
afterEach(() => useI18nStore.getState().setLanguage('system'));

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

function makeTask(id: string, title: string): Task {
  return {
    id, title, description: '', completed: false, status: 'todo', priority: 'none', listId: 'inbox',
    dueDate: '', dueLabel: '', lunarTag: '', tags: [], subtasks: [], comments: [], attachments: [],
  };
}

describe('docked task detail panel', () => {
  let container: HTMLElement;
  let root: Root;
  let onClose: Mock<() => void>;
  const onUpdateTask = vi.fn();

  async function render(task: Task | null, docked = true, blockSchedule?: DateTimeRangeValue) {
    const presentation = docked ? 'docked' : 'mobile';
    await act(async () => root.render(
      <TaskWorkspaceLayout viewport={presentation} selectedTaskId={task?.id ?? null} detail={
        <TaskDetailDrawer task={task} presentation={presentation} onClose={onClose}
          blockSchedule={blockSchedule}
          onUpdateTask={onUpdateTask} onDeleteTask={() => {}} />
      }>
        <div />
      </TaskWorkspaceLayout>,
    ));
  }

  const aside = () => container.querySelector<HTMLElement>('aside[aria-label="任务详情"]');
  const animatedPanel = () => aside()?.querySelector<HTMLElement>('[class*="will-change"]');
  const titleValue = () => container.querySelector<HTMLTextAreaElement>('textarea')?.value;

  beforeEach(() => {
    vi.useFakeTimers();
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    onClose = vi.fn();
    onUpdateTask.mockClear();
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    await act(async () => { await vi.runAllTimersAsync(); });
    vi.useRealTimers();
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
  });

  const datedTask = { ...makeTask('a', '任务 A'), dueDate: '2026-12-19', dueLabel: '12月19日周六 · 08:30', lunarTag: '十一月11日' };
  const block = { ...emptyTaskRange, date: datedTask.dueDate, startTime: '08:30', endTime: '10:30' };
  const row = (label: string) => Array.from(container.querySelectorAll('button'))
    .find(button => button.textContent?.startsWith(label));
  const rowText = (label: string) => row(label)?.textContent;

  it('pins and unpins the current task through the detail actions', async () => {
    const task = makeTask('a', 'Pin in details');
    await render(task);
    const pin = container.querySelector<HTMLButtonElement>('button[aria-label="置顶"]');
    expect(pin).toBeTruthy();
    await act(async () => { pin!.click(); });
    expect(onUpdateTask.mock.calls[0]?.slice(0, 2)).toEqual(['a', { isPinned: true }]);

    await act(async () => useI18nStore.getState().setLanguage('en-US'));
    await render({ ...task, isPinned: true });
    const unpin = container.querySelector<HTMLButtonElement>('button[aria-label="Unpin"]');
    expect(unpin).toBeTruthy();
    await act(async () => { unpin!.click(); });
    expect(onUpdateTask.mock.calls[1]?.slice(0, 2)).toEqual(['a', { isPinned: false }]);
  });

  it.each([
    { locale: 'zh-CN', labels: ['截止日期', '时间块（日历）', '提醒'], today: '今天', count: '2 个', change: '更改', hint: '排期后会显示在日历小时网格中' },
    { locale: 'en-US', labels: ['Due date', 'Time block (Calendar)', 'Alert'], today: 'Today', count: '2', change: 'Change', hint: 'Appears on the hourly Calendar grid' },
  ] as const)('aligns schedule labels, values and the lunar subtitle in $locale', async ({ locale, labels, today, count, change, hint }) => {
    useI18nStore.getState().setLanguage(locale);
    await render({ ...datedTask, dueLabel: `${today} · 08:30` }, true, { ...block, endTime: '12:00', reminderOffsets: [0, 5] });
    const values = [today, '08:30–12:00', count];
    labels.forEach((name, index) => {
      const button = row(name);
      if (!button) throw new Error(`Missing schedule row: ${name}`);
      const [icon, label, value, action] = Array.from(button.children);
      if (!icon || !label || !value || !action) throw new Error(`Missing schedule column: ${name}`);
      expect(button.classList.contains('flex')).toBe(true);
      expect(icon.tagName).toBe('svg');
      expect(icon.classList.contains('w-4')).toBe(true);
      expect(label.textContent).toBe(name);
      expect(Array.from(label.classList)).toEqual(expect.arrayContaining([
        'w-[5.5rem]', 'shrink-0', 'leading-snug', 'text-13', 'text-[color:var(--text-secondary)]',
      ]));
      expect(Array.from(value.classList)).toEqual(expect.arrayContaining(['flex-1', 'text-13']));
      expect(value.firstChild?.textContent).toBe(values[index]);
      if (index === 0) {
        expect(value.firstElementChild?.textContent).toBe(datedTask.lunarTag);
        expect(value.firstElementChild?.classList.contains('block')).toBe(true);
      }
      if (index === 1) {
        expect(value.firstElementChild?.textContent).toBe(hint);
        expect(value.firstElementChild?.classList.contains('block')).toBe(true);
      }
      expect(action.textContent).toBe(change);
    });
  });

  it.each([
    { offsets: [], value: '无' },
    { offsets: [0], value: '准时' },
    { offsets: [15], value: '提前 15 分钟' },
    { offsets: [60], value: '提前 1 小时' },
    { offsets: [1440], value: '提前 1 天' },
    { offsets: [0, END_REMINDER, PERSISTENT_REMINDER], value: '2 个（持续）' },
  ])('shows the reminder value $value without repeating the label', async ({ offsets, value }) => {
    await render(datedTask, true, { ...block, reminderOffsets: offsets });
    expect(rowText('提醒')).toBe(`提醒${value}更改`);
  });

  it('shows the date and lunar subtitle once above a same-day time range', async () => {
    await render(datedTask, true, block);
    expect(rowText('截止日期')).toBe('截止日期12月19日周六十一月11日更改');
    expect(rowText('时间块（日历）')).toBe('时间块（日历）08:30–10:30排期后会显示在日历小时网格中更改');
  });

  it('uses the English labels and preserves a relative day', async () => {
    useI18nStore.getState().setLanguage('en-US');
    await render({ ...datedTask, dueLabel: 'Today · 08:30', lunarTag: '' }, true, block);
    expect(rowText('Due date')).toBe('Due dateTodayChange');
    expect(rowText('Time block (Calendar)')).toBe('Time block (Calendar)08:30–10:30Appears on the hourly Calendar gridChange');
    expect(rowText('Alert')).toBe('AlertNoneChange');
  });

  it('keeps the due time and empty time placeholder without a block', async () => {
    await render(datedTask, true, emptyTaskRange);
    expect(rowText('截止日期')).toBe('截止日期12月19日周六 · 08:30十一月11日更改');
    expect(rowText('时间块（日历）')).toBe('时间块（日历）无排期后会显示在日历小时网格中更改');
  });

  it('shows both dates for an overnight block', async () => {
    await render(datedTask, true, { ...block, startTime: '23:00', endDate: '2026-12-20', endTime: '01:00' });
    expect(rowText('截止日期')).toBe('截止日期12月19日周六十一月11日更改');
    expect(rowText('时间块（日历）')).toBe('时间块（日历）12/19 · 23:00–12/20 01:00排期后会显示在日历小时网格中更改');
  });

  it('keeps the full due label and date prefix on different days', async () => {
    await render(datedTask, true, { ...block, date: '2026-12-20' });
    expect(rowText('截止日期')).toBe('截止日期12月19日周六 · 08:30十一月11日更改');
    expect(rowText('时间块（日历）')).toBe('时间块（日历）12/20 · 08:30–10:30排期后会显示在日历小时网格中更改');
  });

  it('renders a fixed-width column so content never re-wraps while the panel animates', async () => {
    await render(makeTask('a', '任务 A'));
    expect(aside()?.parentElement?.classList.contains('task-workspace-docked')).toBe(true);
    expect(animatedPanel()?.classList.contains('w-full')).toBe(true);
    expect(animatedPanel()?.classList.contains('overflow-hidden')).toBe(true);
    expect(titleValue()).toBe('任务 A');
  });

  it('swaps content between tasks without remounting the column', async () => {
    await render(makeTask('a', '任务 A'));
    const first = animatedPanel();
    expect(first).toBeTruthy();
    await render(makeTask('b', '任务 B'));
    expect(animatedPanel()).toBe(first);
    expect(titleValue()).toBe('任务 B');
  });

  it('does not render an empty column when no task is selected', async () => {
    await render(null);
    expect(aside()).toBeNull();
    expect(container.querySelector('.task-workspace')?.classList.contains('task-workspace-docked')).toBe(false);
  });

  it('keeps the last task visible while the panel animates out, then collapses the column', async () => {
    await render(makeTask('a', '任务 A'));
    await render(null);
    expect(aside()).not.toBeNull();
    expect(titleValue()).toBe('任务 A');
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(aside()).toBeNull();
    expect(container.querySelector('.task-workspace')?.classList.contains('task-workspace-docked')).toBe(false);
  });

  it('reopens the column with the newly selected task after it collapsed', async () => {
    await render(makeTask('a', '任务 A'));
    await render(null);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(aside()).toBeNull();
    await render(makeTask('b', '任务 B'));
    expect(aside()).not.toBeNull();
    expect(titleValue()).toBe('任务 B');
  });

  it('closes on Escape', async () => {
    await render(makeTask('a', '任务 A'));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not close on Escape when another handler already consumed the key', async () => {
    await render(makeTask('a', '任务 A'));
    await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
    onClose.mockClear();
    const consumed = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    consumed.preventDefault();
    await act(async () => { document.dispatchEvent(consumed); });
    expect(onClose).not.toHaveBeenCalled();
  });

  it('uses the bottom sheet instead of the docked column on narrow screens', async () => {
    await render(makeTask('a', '任务 A'), false);
    expect(aside()).toBeNull();
  });

  it('reorders the selected tag list with native move buttons and keeps focus on the moved tag', async () => {
    const task = { ...makeTask('a', '任务 A'), tags: ['#Work', '#Urgent'] };
    await render(task);

    const list = container.querySelector('[role="list"][aria-label="已选标签"]');
    expect(list?.querySelectorAll('li[draggable="true"]')).toHaveLength(2);

    const moveWorkLeft = container.querySelector<HTMLButtonElement>('button[aria-label="左移标签「#Work」"]');
    const moveWorkRight = container.querySelector<HTMLButtonElement>('button[aria-label="右移标签「#Work」"]');
    const moveUrgentRight = container.querySelector<HTMLButtonElement>('button[aria-label="右移标签「#Urgent」"]');
    expect(moveWorkLeft?.disabled).toBe(true);
    expect(moveWorkRight?.disabled).toBe(false);
    expect(moveUrgentRight?.disabled).toBe(true);
    expect(moveWorkRight?.classList.contains('fv-focus-ring')).toBe(true);
    expect(moveWorkRight?.classList.contains('fv-target-24')).toBe(true);

    await act(async () => {
      moveWorkRight?.focus();
      moveWorkRight?.click();
    });
    expect(onUpdateTask).toHaveBeenCalledTimes(1);
    expect(onUpdateTask.mock.calls[0]?.slice(0, 2)).toEqual(['a', { tags: ['#Urgent', '#Work'] }]);

    await render({ ...task, tags: ['#Urgent', '#Work'] });
    expect(moveWorkRight?.disabled).toBe(true);
    expect(moveWorkLeft?.disabled).toBe(false);
    expect(document.activeElement).toBe(moveWorkLeft);
  });

  it('renders sequential h2 and h3 headings without h4 headings', async () => {
    await render(makeTask('a', '任务 A'));
    const headings = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    expect(headings.map((el) => el.tagName)).toEqual(['H2', 'H3', 'H3', 'H3']);
    expect(headings[0]?.textContent).toBe('任务详情');
  });


  it('uses the workspace titlebar clearance for the docked panel', async () => {
    await render(makeTask('a', '任务 A'));
    const panel = aside();
    expect(panel).toBeTruthy();
    expect(panel?.querySelector('.window-titlebar-safe-header')).toBeNull();
  });

  it('places Delete task inside the More actions overflow menu away from Close and closes menu on Escape without closing drawer', async () => {
    const onDeleteTask = vi.fn();
    await act(async () => root.render(
      <TaskWorkspaceLayout viewport="docked" selectedTaskId="a" detail={
        <TaskDetailDrawer task={makeTask('a', '任务 A')} presentation="docked" onClose={onClose}
          onUpdateTask={onUpdateTask} onDeleteTask={onDeleteTask} />
      }>
        <div />
      </TaskWorkspaceLayout>,
    ));

    expect(container.querySelector('button[aria-label="删除任务"]')).toBeNull();
    const moreBtn = container.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]');
    expect(moreBtn).not.toBeNull();
    expect(moreBtn?.getAttribute('aria-haspopup')).toBe('menu');

    await act(async () => { moreBtn?.click(); });
    const deleteItem = container.querySelector<HTMLButtonElement>('[role="menuitem"]');
    expect(deleteItem?.textContent).toContain('删除任务');

    await act(async () => {
      deleteItem?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });
    expect(container.querySelector('[role="menu"]')).toBeNull();
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => { moreBtn?.click(); });
    const deleteMenuItem = container.querySelector<HTMLButtonElement>('[role="menuitem"]');
    await act(async () => { deleteMenuItem?.click(); });
    expect(onDeleteTask).toHaveBeenCalledWith('a');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps subtask delete button visible and invokes onDeleteSubtask', async () => {
    const onDeleteSubtask = vi.fn();
    const task = {
      ...makeTask('a', '任务 A'),
      subtasks: [
        { id: 'sub-1', title: 'First step', completed: false },
        { id: 'sub-2', title: 'Second step', completed: false },
      ],
    };
    await act(async () => root.render(
      <TaskWorkspaceLayout viewport="docked" selectedTaskId="a" detail={
        <TaskDetailDrawer task={task} presentation="docked" onClose={onClose}
          onUpdateTask={onUpdateTask} onDeleteTask={vi.fn()} onDeleteSubtask={onDeleteSubtask} />
      }>
        <div />
      </TaskWorkspaceLayout>,
    ));

    const deleteButtons = Array.from(container.querySelectorAll<HTMLButtonElement>('button[aria-label="删除子任务"]'));
    expect(deleteButtons).toHaveLength(2);
    expect(deleteButtons[0]?.classList.contains('opacity-0')).toBe(false);

    await act(async () => { deleteButtons[0]?.click(); });
    expect(onDeleteSubtask).toHaveBeenCalledWith('a', 'sub-1');
  });

  it('requires inline two-step confirmation before permanently removing an attachment', async () => {
    const onRemoveAttachment = vi.fn();
    const task = {
      ...makeTask('a', '任务 A'),
      attachments: [
        { id: 'att-1', name: 'spec.pdf', type: 'pdf' as const, size: '24 KB' },
      ],
    };
    await act(async () => root.render(
      <TaskWorkspaceLayout viewport="docked" selectedTaskId="a" detail={
        <TaskDetailDrawer task={task} presentation="docked" onClose={onClose}
          onUpdateTask={onUpdateTask} onDeleteTask={vi.fn()} onRemoveAttachment={onRemoveAttachment} />
      }>
        <div />
      </TaskWorkspaceLayout>,
    ));

    const deleteFileBtn = container.querySelector<HTMLButtonElement>('button[aria-label="删除 spec.pdf"]');
    expect(deleteFileBtn).not.toBeNull();
    await act(async () => { deleteFileBtn?.click(); });
    expect(onRemoveAttachment).not.toHaveBeenCalled();

    const cancelBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '取消');
    expect(cancelBtn).toBeTruthy();
    await act(async () => { cancelBtn?.click(); });
    expect(onRemoveAttachment).not.toHaveBeenCalled();

    await act(async () => {
      container.querySelector<HTMLButtonElement>('button[aria-label="删除 spec.pdf"]')?.click();
    });
    const confirmBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === '确认删除');
    expect(confirmBtn).toBeTruthy();
    await act(async () => { confirmBtn?.click(); });
    expect(onRemoveAttachment).toHaveBeenCalledWith('a', 'att-1');
  });

  it('renders local-only attachments with preview, click-to-open, remove, and object URL cleanup', async () => {
    useI18nStore.getState().setLanguage('en-US');
    const createdUrls: string[] = [];
    const revokedUrls: string[] = [];
    const createSpy = vi.spyOn(URL, 'createObjectURL').mockImplementation(() => {
      const next = `blob:local-${createdUrls.length + 1}`;
      createdUrls.push(next);
      return next;
    });
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation((url: string) => {
      revokedUrls.push(url);
    });
    const onRemoveAttachmentUpload = vi.fn(async () => undefined);
    const pdfUpload: TaskAttachmentUpload = {
      id: 'local-pdf',
      userId: 'local-user',
      taskId: 'a',
      file: new Blob(['pdf-content'], { type: 'application/pdf' }),
      filename: 'Q4-architecture-review.pdf',
      createdAt: '2026-01-01T00:00:00Z',
    };
    const imgUpload: TaskAttachmentUpload = {
      id: 'local-img',
      userId: 'local-user',
      taskId: 'a',
      file: new Blob(['png-bytes'], { type: 'image/png' }),
      filename: 'diagram.png',
      createdAt: '2026-01-01T00:00:01Z',
    };

    const renderWithUploads = async (uploads: TaskAttachmentUpload[]) => {
      await act(async () => root.render(
        <TaskWorkspaceLayout viewport="docked" selectedTaskId="a" detail={
          <TaskDetailDrawer
            task={makeTask('a', 'Task A')}
            presentation="docked"
            onClose={onClose}
            onUpdateTask={onUpdateTask}
            onDeleteTask={() => {}}
            syncMode="local"
            pendingUploads={uploads}
            onRemoveAttachmentUpload={onRemoveAttachmentUpload}
          />
        }>
          <div />
        </TaskWorkspaceLayout>,
      ));
    };

    await renderWithUploads([pdfUpload, imgUpload]);

    expect(container.textContent).not.toContain('No images or documents attached');
    expect(container.textContent).toContain('Q4-architecture-review.pdf');
    expect(container.textContent).toContain('Saved on this device');
    expect(container.querySelector('img[alt="diagram.png"]')?.getAttribute('src')).toBe('blob:local-1');

    // Removing an image upload revokes its object URL immediately.
    const removeImgBtn = container.querySelector<HTMLButtonElement>('button[aria-label="Delete diagram.png"]');
    expect(removeImgBtn).toBeTruthy();
    await act(async () => { removeImgBtn!.click(); });
    expect(onRemoveAttachmentUpload).toHaveBeenCalledWith('local-img');

    await renderWithUploads([pdfUpload]);
    expect(revokedUrls).toContain('blob:local-1');

    // Clicking a local PDF creates a download URL, and unmounting revokes it.
    const pdfBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Q4-architecture-review.pdf');
    expect(pdfBtn).toBeTruthy();
    await act(async () => { pdfBtn!.click(); });
    expect(createSpy).toHaveBeenCalledTimes(2);

    await act(async () => root.unmount());
    expect(revokeSpy).toHaveBeenCalledWith('blob:local-2');
    root = createRoot(container);
  });

  it('shows waiting, uploading, and failed attachment states with inline banner and Retry/Remove actions', async () => {
    useI18nStore.getState().setLanguage('en-US');
    const onRetryAttachmentUpload = vi.fn(async () => undefined);
    const onRemoveAttachmentUpload = vi.fn(async () => undefined);
    const uploads: TaskAttachmentUpload[] = [
      {
        id: 'u-wait',
        userId: 'user-1',
        taskId: 'a',
        file: new Blob(['wait'], { type: 'application/pdf' }),
        filename: 'brief.pdf',
        createdAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'u-active',
        userId: 'user-1',
        taskId: 'a',
        file: new Blob(['uploading'], { type: 'application/octet-stream' }),
        filename: 'slides.pptx',
        createdAt: '2026-01-01T00:00:01Z',
      },
      {
        id: 'u-failed',
        userId: 'user-1',
        taskId: 'a',
        file: new Blob(['video'], { type: 'video/mp4' }),
        filename: 'demo-walkthrough.mp4',
        createdAt: '2026-01-01T00:00:02Z',
        error: 'File exceeds the upload size limit',
      },
    ];

    await act(async () => root.render(
      <TaskWorkspaceLayout viewport="docked" selectedTaskId="a" detail={
        <TaskDetailDrawer
          task={makeTask('a', 'Task A')}
          presentation="docked"
          onClose={onClose}
          onUpdateTask={onUpdateTask}
          onDeleteTask={() => {}}
          syncMode="cloud"
          pendingUploads={uploads}
          uploadingAttachmentIds={new Set(['u-active'])}
          onRetryAttachmentUpload={onRetryAttachmentUpload}
          onRemoveAttachmentUpload={onRemoveAttachmentUpload}
        />
      }>
        <div />
      </TaskWorkspaceLayout>,
    ));

    expect(container.textContent).toContain('Waiting to sync');
    expect(container.textContent).toContain('Uploading');
    expect(container.textContent).toContain('File exceeds the upload size limit');
    expect(container.textContent).toContain('1 attachment couldn’t upload');

    const retryBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Retry');
    const removeBtn = Array.from(container.querySelectorAll('button')).find((b) => b.textContent === 'Remove');
    expect(retryBtn).toBeTruthy();
    expect(removeBtn).toBeTruthy();

    await act(async () => { retryBtn!.click(); });
    expect(onRetryAttachmentUpload).toHaveBeenCalledWith('u-failed');

    await act(async () => { removeBtn!.click(); });
    expect(onRemoveAttachmentUpload).toHaveBeenCalledWith('u-failed');
  });

  it('displays inline quota error when adding an attachment fails due to storage quota', async () => {
    useI18nStore.getState().setLanguage('en-US');
    const onUploadAttachments = vi.fn(async () => {
      throw new Error('Not enough local storage space to save this file.');
    });

    await act(async () => root.render(
      <TaskWorkspaceLayout viewport="docked" selectedTaskId="a" detail={
        <TaskDetailDrawer
          task={makeTask('a', 'Task A')}
          presentation="docked"
          onClose={onClose}
          onUpdateTask={onUpdateTask}
          onDeleteTask={() => {}}
          onUploadAttachments={onUploadAttachments}
        />
      }>
        <div />
      </TaskWorkspaceLayout>,
    ));

    const input = container.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).toBeTruthy();
    const file = new File(['huge'], 'huge.bin', { type: 'application/octet-stream' });
    Object.defineProperty(input!, 'files', { value: [file], configurable: true });
    await act(async () => {
      input!.dispatchEvent(new Event('change', { bubbles: true }));
      await Promise.resolve();
    });

    expect(onUploadAttachments).toHaveBeenCalledWith('a', [file]);
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Not enough local storage space');

  });
});
