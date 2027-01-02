import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { t, useI18nStore } from '../i18n';
import type { DesktopUpdateProgress, DesktopUpdateReady } from '../native/tauriBridge';
import { DesktopUpdatePill } from './DesktopUpdatePill';

const updater = vi.hoisted(() => ({
  check: vi.fn(),
  predownload: vi.fn(),
  install: vi.fn(),
  request: vi.fn(),
  progress: vi.fn<(listener: (progress: DesktopUpdateProgress) => void) => Promise<() => void>>(),
  openDownloadUrl: vi.fn(),
}));
vi.mock('../native/tauriBridge', () => ({
  isTauri: () => true,
  checkDesktopUpdate: updater.check,
  predownloadDesktopUpdate: updater.predownload,
  installPredownloadedUpdate: updater.install,
  onDesktopUpdateProgress: updater.progress,
}));
vi.mock('../lib/appUpdater', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/appUpdater')>()),
  openDownloadUrl: updater.openDownloadUrl,
}));
vi.mock('../runtime', () => ({ apiClient: { request: updater.request } }));

describe('DesktopUpdatePill', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    updater.check.mockReset().mockResolvedValue({ version: '0.3.0', notes: '', pub_date: '', min_server_version: '0.2.9' });
    updater.predownload.mockReset().mockResolvedValue({ version: '0.3.0', ready: true });
    updater.install.mockReset().mockResolvedValue(undefined);
    updater.request.mockReset().mockResolvedValue({ server_version: '0.2.8' });
    updater.progress.mockReset().mockResolvedValue(() => undefined);
    updater.openDownloadUrl.mockReset();
    localStorage.clear();
  });
  afterEach(() => cleanup());

  it.each(['zh-CN', 'en-US'] as const)('blocks old self-hosted servers and renders the exact %s notice', async (locale) => {
    useI18nStore.getState().setLanguage(locale);
    const handled = vi.fn();
    render(<DesktopUpdatePill syncMode='self-hosted' onHandledChange={handled} />);
    const copy = t('desktopUpdate.serverTooOld', { minVersion: '0.2.9', serverVersion: '0.2.8' });
    expect((await screen.findByRole('status')).textContent).toContain(copy);
    expect(updater.predownload).not.toHaveBeenCalled();
    expect(handled.mock.calls).toEqual([[true]]);
  });

  it('blocks legacy self-hosted servers without pre-downloading', async () => {
    updater.request.mockResolvedValue({ status: 'ok' });
    render(<DesktopUpdatePill syncMode='self-hosted' />);
    const copy = t('desktopUpdate.serverTooOldLegacy', { minVersion: '0.2.9' });
    expect((await screen.findByRole('status')).textContent).toContain(copy);
    expect(updater.predownload).not.toHaveBeenCalled();
  });

  it('pre-downloads compatible self-hosted updates and installs from the ready pill', async () => {
    updater.request.mockResolvedValue({ server_version: '0.2.9' });
    render(<DesktopUpdatePill syncMode='self-hosted' />);
    fireEvent.click(await screen.findByRole('button', { name: t('desktopUpdate.ready') }));
    await waitFor(() => expect(updater.install).toHaveBeenCalledOnce());
    expect(updater.predownload).toHaveBeenCalledOnce();
  });

  it.each(['local', 'cloud'] as const)('allows %s mode and installs from the ready pill', async (syncMode) => {
    render(<DesktopUpdatePill syncMode={syncMode} />);
    fireEvent.click(await screen.findByRole('button', { name: t('desktopUpdate.ready') }));
    await waitFor(() => expect(updater.install).toHaveBeenCalledOnce());
    expect(updater.predownload).toHaveBeenCalledOnce();
    expect(updater.request).not.toHaveBeenCalled();
  });

  it.each(['unavailable', 'failed'] as const)('releases the version hint when the native check is %s', async (outcome) => {
    if (outcome === 'unavailable') {
      updater.check.mockResolvedValue(null);
    } else {
      updater.check.mockRejectedValue(new Error('Update check failed'));
    }
    const handled = vi.fn();
    render(<DesktopUpdatePill syncMode='cloud' onHandledChange={handled} />);
    expect(handled).toHaveBeenCalledWith(true);
    await waitFor(() => expect(handled.mock.calls).toEqual([[true], [false]]));
    expect(screen.queryByRole('status')).toBeNull();
    expect(updater.predownload).not.toHaveBeenCalled();
  });

  it('retries a failed download, reports progress, and installs without opening a browser', async () => {
    let finishDownload: (update: DesktopUpdateReady) => void = () => undefined;
    const download = new Promise<DesktopUpdateReady>((resolve) => { finishDownload = resolve; });
    updater.predownload.mockRejectedValueOnce(new Error('Download failed')).mockReturnValueOnce(download);
    const unlisten = vi.fn();
    updater.progress.mockResolvedValue(unlisten);
    const handled = vi.fn();
    const { unmount } = render(<DesktopUpdatePill syncMode='cloud' onHandledChange={handled} />);

    const retry = await screen.findByRole('button', { name: t('desktopUpdate.retry') });
    expect(screen.getByText(t('desktopUpdate.available', { version: '0.3.0' }))).toBeDefined();
    expect(screen.getByRole('button', { name: t('desktopUpdate.dismiss') })).toBeDefined();
    fireEvent.click(retry);
    await waitFor(() => expect(updater.predownload).toHaveBeenCalledTimes(2));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: t('desktopUpdate.downloading') }).disabled).toBe(true);
    expect(unlisten).toHaveBeenCalledOnce();

    const listener = updater.progress.mock.lastCall?.[0];
    act(() => listener?.({ phase: 'downloading', downloaded: 42, total: 100, percent: 42 }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: t('desktopUpdate.downloadingPercent', { percent: 42 }) }).disabled).toBe(true);

    await act(async () => finishDownload({ version: '0.3.0', notes: '', pub_date: '', ready: true }));
    fireEvent.click(await screen.findByRole('button', { name: t('desktopUpdate.ready') }));
    expect(screen.getByRole<HTMLButtonElement>('button', { name: t('desktopUpdate.restarting') }).disabled).toBe(true);
    expect(updater.install).toHaveBeenCalledOnce();
    expect(updater.openDownloadUrl).not.toHaveBeenCalled();
    expect(handled.mock.calls).toEqual([[true]]);
    unmount();
    expect(unlisten).toHaveBeenCalledTimes(2);
  });

  it('stages the update again after an installation failure', async () => {
    updater.install.mockRejectedValueOnce(new Error('Installation failed'));
    render(<DesktopUpdatePill syncMode='cloud' />);
    fireEvent.click(await screen.findByRole('button', { name: t('desktopUpdate.ready') }));
    fireEvent.click(await screen.findByRole('button', { name: t('desktopUpdate.retry') }));
    fireEvent.click(await screen.findByRole('button', { name: t('desktopUpdate.ready') }));
    expect(updater.predownload).toHaveBeenCalledTimes(2);
    expect(updater.install).toHaveBeenCalledTimes(2);
    expect(updater.openDownloadUrl).not.toHaveBeenCalled();
  });

  it('stores dismissal per version and continues to handle the dismissed update', async () => {
    const handled = vi.fn();
    const { unmount } = render(<DesktopUpdatePill syncMode='cloud' onHandledChange={handled} />);
    await screen.findByRole('button', { name: t('desktopUpdate.ready') });
    fireEvent.click(screen.getByRole('button', { name: t('desktopUpdate.dismiss') }));
    expect(localStorage.getItem('dailyos-desktop-update-dismissed:0.3.0')).toBe('1');
    expect(screen.queryByRole('status')).toBeNull();
    expect(handled.mock.calls).toEqual([[true]]);
    unmount();

    await act(async () => { render(<DesktopUpdatePill syncMode='cloud' />); });
    expect(updater.predownload).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('status')).toBeNull();
  });
});
