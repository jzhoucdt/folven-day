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

describe('DateTimeRangeSheet clock dial pointer capture resilience', () => {
  it('initializes, updates, and finishes dial drags when setPointerCapture throws DOMException', async () => {
    renderSheet();
    fireEvent.click(screen.getByText(t('calendar.time')));
    const dial = await screen.findByRole('slider', { name: t('tasks.hourDial') });
    vi.spyOn(dial, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 240, height: 240, right: 240, bottom: 240, x: 0, y: 0, toJSON: () => ({}),
    });
    const setPointerCapture = vi.fn(() => {
      throw new DOMException('Pointer capture unsupported', 'InvalidStateError');
    });
    dial.setPointerCapture = setPointerCapture;

    // Select 3 o'clock (inner ring right: x=190, y=120) and release to advance to minute dial.
    expect(() => {
      fireEvent.pointerDown(dial, { button: 0, pointerId: 1, clientX: 190, clientY: 120 });
      fireEvent.pointerMove(dial, { pointerId: 1, clientX: 190, clientY: 120 });
      fireEvent.pointerUp(dial, { pointerId: 1, clientX: 190, clientY: 120 });
    }).not.toThrow();
    expect(setPointerCapture).toHaveBeenCalledExactlyOnceWith(1);

    const minuteDial = screen.getByRole('slider', { name: t('tasks.minuteDial') });
    expect(minuteDial).toBeTruthy();
  });

  it('cleans up dial drag state on pointercancel and lostpointercapture when capture throws', async () => {
    renderSheet();
    fireEvent.click(screen.getByText(t('calendar.time')));
    const dial = await screen.findByRole('slider', { name: t('tasks.hourDial') });
    vi.spyOn(dial, 'getBoundingClientRect').mockReturnValue({
      left: 0, top: 0, width: 240, height: 240, right: 240, bottom: 240, x: 0, y: 0, toJSON: () => ({}),
    });
    dial.setPointerCapture = vi.fn(() => {
      throw new DOMException('Canceled', 'NotFoundError');
    });

    fireEvent.pointerDown(dial, { button: 0, pointerId: 5, clientX: 190, clientY: 120 });
    fireEvent.lostPointerCapture(dial, { pointerId: 5 });
    // Still on hour dial because lostpointercapture cancels the drag without advancing to minutes.
    expect(screen.getByRole('slider', { name: t('tasks.hourDial') })).toBeTruthy();

    // Subsequent drag works cleanly without stuck drag ref.
    fireEvent.pointerDown(dial, { button: 0, pointerId: 6, clientX: 190, clientY: 120 });
    fireEvent.pointerUp(dial, { pointerId: 6, clientX: 190, clientY: 120 });
    expect(screen.getByRole('slider', { name: t('tasks.minuteDial') })).toBeTruthy();
  });
});
