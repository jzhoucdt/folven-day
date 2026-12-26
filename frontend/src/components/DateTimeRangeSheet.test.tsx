import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { t } from '../i18n';
import { DateTimeRangeSheet, type DateTimeRangeValue } from './DateTimeRangeSheet';

afterEach(cleanup);

function renderSheet(rrule: DateTimeRangeValue['rrule'] = null) {
  const onDismiss = vi.fn();
  const onChange = vi.fn();
  const value = { date: '2026-12-18', startTime: '', endTime: '', reminderOffsets: [], rrule };
  const sheet = (open: boolean) => <DateTimeRangeSheet open={open} value={value} onChange={onChange} onDismiss={onDismiss} />;
  const { rerender } = render(sheet(true));
  const backdrop = () => screen.getByRole('button', { name: t('tasks.closeDatePicker') });
  return { backdrop, onChange, onDismiss, setOpen: (open: boolean) => rerender(sheet(open)) };
}

describe('DateTimeRangeSheet backdrop', () => {
  it('ignores isolated clicks and dismisses only once per backdrop press', () => {
    const { backdrop, onDismiss } = renderSheet();
    const target = backdrop();
    fireEvent.click(target);
    expect(onDismiss).not.toHaveBeenCalled();

    fireEvent.pointerDown(target);
    fireEvent.click(target);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(target);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('discards a cancelled press', () => {
    const { backdrop, onDismiss } = renderSheet();
    const target = backdrop();
    fireEvent.pointerDown(target);
    fireEvent.pointerCancel(target);
    fireEvent.click(target);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('discards a press when the sheet closes and reopens', () => {
    const { backdrop, onDismiss, setOpen } = renderSheet();
    fireEvent.pointerDown(backdrop());
    setOpen(false);
    setOpen(true);
    fireEvent.click(backdrop());
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('allows Escape and the close button without a backdrop press', () => {
    const { onDismiss } = renderSheet();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(onDismiss).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: t('tasks.close') }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
  });
});

describe('DateTimeRangeSheet yearly repeat', () => {
  it('selects and saves the Gregorian preset independently from the lunar preset', () => {
    const { onChange } = renderSheet({ freq: 'yearly', calendar: 'lunar' });
    fireEvent.click(screen.getByText(t('repeat.label')));
    const yearly = screen.getByRole('button', { name: t('repeat.yearly') });
    const lunarYearly = screen.getByRole('button', { name: t('repeat.lunarYearly') });
    expect(lunarYearly.getAttribute('aria-pressed')).toBe('true');
    expect(yearly.getAttribute('aria-pressed')).toBe('false');

    fireEvent.click(yearly);
    expect(yearly.getAttribute('aria-pressed')).toBe('true');
    expect(lunarYearly.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(screen.getByRole('button', { name: t('tasks.confirmDateTime') }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ rrule: { freq: 'yearly', interval: 1 } }));
  });

  it('highlights a saved Gregorian preset and clears it with the no-repeat option', () => {
    const { onChange } = renderSheet({ interval: 1, freq: 'yearly' });
    fireEvent.click(screen.getByText(t('repeat.label')));
    expect(screen.getByRole('button', { name: t('repeat.yearly') }).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(screen.getByRole('button', { name: t('repeat.none') }));
    fireEvent.click(screen.getByRole('button', { name: t('tasks.confirmDateTime') }));
    expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ date: '2026-12-18', rrule: null }));
  });
});
