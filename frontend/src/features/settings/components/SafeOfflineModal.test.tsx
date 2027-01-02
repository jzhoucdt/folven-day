import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  completeLogout: vi.fn<() => Promise<void>>(),
  flushPendingOutbox: vi.fn<() => Promise<void>>(),
  getLocalTaskCount: vi.fn<() => Promise<number>>(),
  getPendingSyncCounts: vi.fn<() => Promise<{ outboxCount: number; attachmentUploadCount: number }>>(),
}));

vi.mock('../../../i18n', () => ({
  useI18n: () => ({ t: (key: string) => key }),
}));

vi.mock('../../../sessionLifecycle', () => ({
  completeLogout: mocks.completeLogout,
  flushPendingOutbox: mocks.flushPendingOutbox,
  getLocalTaskCount: mocks.getLocalTaskCount,
  getPendingSyncCounts: mocks.getPendingSyncCounts,
}));

import { SafeOfflineModal } from './SafeOfflineModal';

describe('SafeOfflineModal backdrop pointer cancellation (WCAG 2.2 SC 2.5.2)', () => {
  beforeEach(() => {
    mocks.completeLogout.mockReset().mockResolvedValue(undefined);
    mocks.flushPendingOutbox.mockReset().mockResolvedValue(undefined);
    mocks.getLocalTaskCount.mockReset().mockResolvedValue(3);
    mocks.getPendingSyncCounts.mockReset().mockResolvedValue({ outboxCount: 0, attachmentUploadCount: 0 });
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('does not close on pointerDown/mouseDown alone, pointerCancel, or drag-in to modal panel', async () => {
    const onClose = vi.fn();
    render(<SafeOfflineModal onClose={onClose} />);

    const dialog = await screen.findByRole('dialog');
    const panel = dialog.querySelector('.safe-offline-modal') as HTMLElement;

    // Down-event only must not dismiss
    fireEvent.mouseDown(dialog);
    fireEvent.pointerDown(dialog);
    expect(onClose).not.toHaveBeenCalled();

    // Pointer cancel aborts dismissal
    fireEvent.pointerCancel(dialog);
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    // Dragging from backdrop onto modal content aborts dismissal
    fireEvent.pointerDown(dialog);
    fireEvent.click(panel);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('dismisses once on pointerDown followed by click on the backdrop', async () => {
    const onClose = vi.fn();
    render(<SafeOfflineModal onClose={onClose} />);

    const dialog = await screen.findByRole('dialog');
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);

    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('blocks backdrop dismissal while busy/detaching and resets pending pointer state', async () => {
    let resolveLogout!: () => void;
    mocks.completeLogout.mockImplementation(() => new Promise<void>((resolve) => {
      resolveLogout = resolve;
    }));

    const onClose = vi.fn();
    render(<SafeOfflineModal onClose={onClose} />);

    const dialog = await screen.findByRole('dialog');
    const disconnectBtn = await screen.findByRole('button', { name: 'settings.offline.disconnectKeep' });
    await waitFor(() => expect((disconnectBtn as HTMLButtonElement).disabled).toBe(false));

    // Start a backdrop press before busy, then trigger disconnect
    fireEvent.pointerDown(dialog);
    fireEvent.click(disconnectBtn);

    // Backdrop click while busy must NOT dismiss
    fireEvent.click(dialog);
    fireEvent.pointerDown(dialog);
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    // Finish logout -> modal closes via detach completion
    resolveLogout();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
