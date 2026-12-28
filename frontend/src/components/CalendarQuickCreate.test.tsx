import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getByRole, waitFor } from '@testing-library/react';
import type { DateTimeRangeValue } from './DateTimeRangeSheet';
import { CalendarQuickCreate } from './CalendarQuickCreate';
import { useI18nStore } from '../i18n';

const environment = globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

const baseValue: DateTimeRangeValue = {
  date: '2026-12-01', startTime: '09:00', endTime: '10:00', reminderOffsets: [], rrule: null,
};

describe('CalendarQuickCreate', () => {
  let container: HTMLElement;
  let root: Root;
  let captured: { task: unknown; schedule?: DateTimeRangeValue }[];

  async function render(value: DateTimeRangeValue, availableTags: ComponentProps<typeof CalendarQuickCreate>['availableTags'] = []) {
    captured = [];
    await act(async () => root.render(
      <CalendarQuickCreate
        value={value}
        customLists={[]}
        availableTags={availableTags}
        onAddTask={(task, schedule) => { captured.push({ task, schedule }); }}
        onClose={() => {}}
      />,
    ));
  }

  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    environment.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    useI18nStore.getState().setLanguage('system');
    container.remove();
    delete environment.IS_REACT_ACT_ENVIRONMENT;
    vi.restoreAllMocks();
  });

  function chip(label: string): HTMLButtonElement {
    const match = [...document.querySelectorAll<HTMLButtonElement>('button')].find((button) => button.textContent?.trim() === label);
    expect(match).toBeDefined();
    return match!;
  }

  async function typeTitle(title: string) {
    const input = document.querySelector('input[aria-label="任务标题"]') as HTMLInputElement;
    expect(input).toBeDefined();
    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(input, title);
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function submit() {
    const button = [...document.querySelectorAll<HTMLButtonElement>('button[type="submit"]')].find((item) => item.textContent?.trim() === '创建');
    expect(button).toBeDefined();
    await act(async () => { button!.click(); });
  }

  it('defaults to on-time + 5-minute reminders and shows the two-reminder summary', async () => {
    await render(baseValue);
    expect(chip('准时提醒').getAttribute('aria-pressed')).toBe('true');
    expect(chip('提前 5 分钟').getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('2 个提醒');
    await typeTitle('时间块任务');
    await submit();
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([0, 5]);
  });

  it('cancelling both reminders submits an explicit empty array instead of dropping the field', async () => {
    await render(baseValue);
    await act(async () => { chip('准时提醒').click(); });
    await act(async () => { chip('提前 5 分钟').click(); });
    expect(chip('无提醒').getAttribute('aria-pressed')).toBe('true');
    expect(document.body.textContent).toContain('无提醒');
    await typeTitle('时间块任务');
    await submit();
    expect(captured).toHaveLength(1);
    expect(captured[0]?.schedule?.reminderOffsets).toEqual([]);
  });

  it('keeps an existing reminder selection instead of seeding defaults on top of it', async () => {
    await render({ ...baseValue, reminderOffsets: [15] });
    expect(chip('提前 15 分钟').getAttribute('aria-pressed')).toBe('true');
    expect(chip('准时提醒').getAttribute('aria-pressed')).toBe('false');
    expect(chip('提前 5 分钟').getAttribute('aria-pressed')).toBe('false');
  });

  it('lists selected tags and reorders them with the move buttons while retaining focus', async () => {
    await render(baseValue, [
      { id: 't1', label: 'Alpha', color: '#4A7BD0' },
      { id: 't2', label: 'Beta', color: '#2E8B57' },
    ]);
    const title = getByRole(document.body, 'textbox', { name: '任务标题' });
    await waitFor(() => expect(document.activeElement).toBe(title));

    await act(async () => { chip('Alpha').click(); });
    await act(async () => { chip('Beta').click(); });

    const list = getByRole(document.body, 'list', { name: '已选标签' });
    const items = () => [...list.querySelectorAll('li')].map((item) => item.textContent?.trim());
    expect(items()).toEqual(['Alpha', 'Beta']);

    const moveAlphaLeft = getByRole<HTMLButtonElement>(list, 'button', { name: '左移标签「Alpha」' });
    const moveAlphaRight = getByRole<HTMLButtonElement>(list, 'button', { name: '右移标签「Alpha」' });
    const moveBetaRight = getByRole<HTMLButtonElement>(list, 'button', { name: '右移标签「Beta」' });
    expect(moveAlphaLeft.disabled).toBe(true);
    expect(moveAlphaRight.disabled).toBe(false);
    expect(moveBetaRight.disabled).toBe(true);
    expect(list.querySelector('button button')).toBeNull();

    await act(async () => {
      moveAlphaRight.focus();
      moveAlphaRight.click();
    });

    expect(items()).toEqual(['Beta', 'Alpha']);
    expect(document.activeElement).toBe(moveAlphaLeft);
    await typeTitle('时间块任务');
    await submit();
    expect(captured[0]?.task).toMatchObject({ tags: ['Beta', 'Alpha'] });
  });
});
