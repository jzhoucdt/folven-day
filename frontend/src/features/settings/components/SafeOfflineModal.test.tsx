import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { COMPAT_DIALOG_FALLBACK_CLASS } from '../../../lib/domCompat';

const mocks = vi.hoisted(() => ({
  getPendingSyncCounts: vi.fn(async () => ({ outboxCount: 0, attachmentUploadCount: 0 })),
  getLocalTaskCount: vi.fn(async () => 3),
  flushPendingOutbox: vi.fn<() => Promise<void>>(async () => undefined),
  completeLogout: vi.fn<() => Promise<void>>(async () => undefined),
}));

vi.mock('../../../i18n', () => ({
  useI18n: () => ({
    t: (key: string, params?: Record<string, unknown>) => (params ? `${key}:${JSON.stringify(params)}` : key),
  }),
}));

vi.mock('../../../sessionLifecycle', () => ({
  getPendingSyncCounts: mocks.getPendingSyncCounts,
  getLocalTaskCount: mocks.getLocalTaskCount,
  flushPendingOutbox: mocks.flushPendingOutbox,
  completeLogout: mocks.completeLogout,
}));

import { SafeOfflineModal } from './SafeOfflineModal';

describe('SafeOfflineModal', () => {
  const originalShowModal = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
  const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');

  beforeEach(() => {
    mocks.getPendingSyncCounts.mockReset().mockResolvedValue({ outboxCount: 0, attachmentUploadCount: 0 });
    mocks.getLocalTaskCount.mockReset().mockResolvedValue(3);
    mocks.flushPendingOutbox.mockReset().mockResolvedValue(undefined);
    mocks.completeLogout.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    cleanup();
    if (originalShowModal) {
      Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShowModal);
    } else {
      delete (HTMLDialogElement.prototype as { showModal?: unknown }).showModal;
    }
    if (originalClose) {
      Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
    } else {
      delete (HTMLDialogElement.prototype as { close?: unknown }).close;
    }
  });

  function disableNativeShowModal() {
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      value: undefined,
      configurable: true,
    });
  }

  it('applies compat-dialog-fallback, dismisses on Escape, and cleans up on unmount when showModal is unavailable', async () => {
    disableNativeShowModal();
    const onClose = vi.fn();
    const { unmount } = render(<SafeOfflineModal onClose={onClose} />);

    const dialog = await screen.findByRole('dialog');
    expect(dialog.hasAttribute('open')).toBe(true);
    expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(true);

    const escapeEvent = new KeyboardEvent('keydown', { key: 'Escape', cancelable: true });
    document.dispatchEvent(escapeEvent);
    expect(escapeEvent.defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    unmount();
    expect(dialog.hasAttribute('open')).toBe(false);
    expect(dialog.classList.contains(COMPAT_DIALOG_FALLBACK_CLASS)).toBe(false);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('blocks fallback Escape dismissal while detaching is active', async () => {
    disableNativeShowModal();
    let resolveLogout!: () => void;
    mocks.completeLogout.mockReturnValueOnce(
      new Promise<void>((resolve) => {
        resolveLogout = resolve;
      }),
    );

    const onClose = vi.fn();
    render(<SafeOfflineModal onClose={onClose} />);

    const disconnectButton = await screen.findByRole('button', { name: 'settings.offline.disconnectKeep' });
    await waitFor(() => expect(disconnectButton.hasAttribute('disabled')).toBe(false));

    fireEvent.click(disconnectButton);
    expect(mocks.completeLogout).toHaveBeenCalledTimes(1);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(onClose).not.toHaveBeenCalled();

    resolveLogout();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('keeps the dialog open across parent re-renders and invokes the latest onClose callback', async () => {
    disableNativeShowModal();
    const firstClose = vi.fn();
    const secondClose = vi.fn();

    const { rerender } = render(<SafeOfflineModal onClose={firstClose} />);
    await screen.findByRole('dialog');

    rerender(<SafeOfflineModal onClose={secondClose} />);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    expect(firstClose).not.toHaveBeenCalled();
    expect(secondClose).toHaveBeenCalledTimes(1);
  });

  it('does not re-run showModal on parent re-render when native showModal is available', async () => {
    const showModal = vi.fn(function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    });
    const close = vi.fn(function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
      value: showModal,
      configurable: true,
    });
    Object.defineProperty(HTMLDialogElement.prototype, 'close', {
      value: close,
      configurable: true,
    });

    const { rerender, unmount } = render(<SafeOfflineModal onClose={vi.fn()} />);
    await screen.findByRole('dialog');
    expect(showModal).toHaveBeenCalledTimes(1);

    rerender(<SafeOfflineModal onClose={vi.fn()} />);
    expect(showModal).toHaveBeenCalledTimes(1);

    unmount();
    expect(close).toHaveBeenCalledTimes(1);
  });
});
