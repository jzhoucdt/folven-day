import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t, useI18nStore } from '../i18n';
import type { VersionCheckResult } from '../lib/versionCheck';
import * as versionStatus from '../lib/versionStatus';
import type { DesktopUpdateProgress, DesktopUpdateReady } from '../native/tauriBridge';
import { VersionHintBanner } from './VersionHintBanner';

const originalLanguage = useI18nStore.getState().preference;

const updater = vi.hoisted(() => ({
  isTauri: vi.fn(),
  useVersionCheck: vi.fn(),
  check: vi.fn(),
  predownload: vi.fn(),
  install: vi.fn(),
  request: vi.fn(),
  openDownloadUrl: vi.fn(),
  subscribe: vi.fn<(handler: (progress: DesktopUpdateProgress) => void) => Promise<() => void>>(),
  unsubscribe: vi.fn(),
}));

vi.mock('../native/tauriBridge', () => ({
  isTauri: updater.isTauri,
  checkDesktopUpdate: updater.check,
  predownloadDesktopUpdate: updater.predownload,
  installPredownloadedUpdate: updater.install,
  onDesktopUpdateProgress: updater.subscribe,
}));
vi.mock('../lib/useVersionCheck', () => ({ useVersionCheck: updater.useVersionCheck }));
vi.mock('../lib/apiClient', () => ({ apiClient: { request: updater.request } }));
vi.mock(import('../lib/appUpdater'), async (importOriginal) => ({
  ...await importOriginal(),
  openDownloadUrl: updater.openDownloadUrl,
}));

const releaseUrl = 'https://github.com/jzhoucdt/folven-day/releases/tag/v1.0.4';
const clientUpgrade: VersionCheckResult = {
  state: 'client-upgrade',
  client: '1.0.3',
  server: '1.0.4',
  legacy: false,
  latest: { version: '1.0.4', url: releaseUrl, notes: '', source: 'github' },
  offline: false,
};
const serverUpgrade: VersionCheckResult = {
  state: 'server-upgrade',
  client: '1.0.3',
  server: '1.0.0',
  legacy: false,
  latest: { version: '1.0.3', url: 'https://github.com/jzhoucdt/folven-day/releases/tag/v1.0.3', source: 'github', notes: '' },
  offline: false,
};
const metadata = { version: '1.0.4', notes: '', pub_date: '', min_server_version: '1.0.3' };
const ready: DesktopUpdateReady = { ...metadata, ready: true };
const localizedCopy = [
  ['zh-CN', '发现新版本 v1.0.4，点击更新客户端', '服务端已升级'],
  ['en-US', 'Update available (v1.0.4)', 'The server is now on'],
] as const;

describe('VersionHintBanner', () => {
  beforeEach(() => {
    localStorage.clear();
    useI18nStore.getState().setLanguage('en-US');
    updater.isTauri.mockReset().mockReturnValue(true);
    updater.useVersionCheck.mockReset().mockReturnValue({ result: clientUpgrade });
    updater.check.mockReset().mockResolvedValue(metadata);
    updater.predownload.mockReset().mockResolvedValue(ready);
    updater.install.mockReset().mockResolvedValue(undefined);
    updater.request.mockReset().mockResolvedValue({ server_version: '1.0.3' });
    updater.openDownloadUrl.mockReset().mockResolvedValue(true);
    updater.unsubscribe.mockReset();
    updater.subscribe.mockReset().mockResolvedValue(updater.unsubscribe);
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    useI18nStore.getState().setLanguage(originalLanguage);
    vi.restoreAllMocks();
  });

  it('shows copied feedback when copyText succeeds', async () => {
    updater.isTauri.mockReturnValue(false);
    updater.useVersionCheck.mockReturnValue({ result: serverUpgrade });
    vi.spyOn(versionStatus, 'copyText').mockResolvedValueOnce(true);
    render(<VersionHintBanner />);

    fireEvent.click(screen.getByRole('button', { name: t('views.version.copyUpgrade') }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('views.version.copied') })).toBeTruthy();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows visible failure feedback and selectable command when copyText returns false', async () => {
    updater.isTauri.mockReturnValue(false);
    updater.useVersionCheck.mockReturnValue({ result: serverUpgrade });
    vi.spyOn(versionStatus, 'copyText').mockResolvedValueOnce(false);
    render(<VersionHintBanner />);

    fireEvent.click(screen.getByRole('button', { name: t('views.version.copyUpgrade') }));

    await waitFor(() => {
      const alert = screen.getByRole('alert');
      expect(alert.textContent).toContain(t('views.version.copyFailed'));
      expect(alert.textContent).toContain(versionStatus.UPGRADE_COMMAND);
    });
    expect(screen.queryByRole('button', { name: t('views.version.copied') })).toBeNull();
  });

  it.each(localizedCopy)('pre-downloads and installs in Tauri with %s copy and live progress', async (locale, copy, oldCopy) => {
    useI18nStore.getState().setLanguage(locale);
    let finishDownload: (() => void) | undefined;
    updater.predownload.mockImplementationOnce(() => new Promise<DesktopUpdateReady>((resolve) => {
      finishDownload = () => resolve(ready);
    }));
    const { unmount } = render(<VersionHintBanner />);

    expect(screen.getByText(copy)).toBeDefined();
    expect(screen.getByRole('status').textContent).not.toContain(oldCopy);
    expect(screen.queryByRole('button', { name: t('version.download') })).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('desktopUpdate.updateNow') }));
    });
    expect(updater.predownload).toHaveBeenCalledOnce();
    expect(updater.check).toHaveBeenCalledBefore(updater.predownload);
    expect(screen.getByRole('button', { name: t('desktopUpdate.downloading') })).toHaveProperty('disabled', true);
    const progress = updater.subscribe.mock.calls[0]?.[0];
    act(() => progress?.({ phase: 'downloading', downloaded: 30, total: 100, percent: 30 }));
    expect(screen.getByRole('button', { name: t('desktopUpdate.downloadingPercent', { percent: 30 }) })).toHaveProperty('disabled', true);

    await act(async () => finishDownload?.());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('desktopUpdate.ready') }));
    });
    expect(screen.getByRole('button', { name: t('desktopUpdate.restarting') })).toHaveProperty('disabled', true);
    expect(updater.install).toHaveBeenCalledOnce();
    expect(updater.openDownloadUrl).not.toHaveBeenCalled();
    unmount();
    expect(updater.unsubscribe).toHaveBeenCalledOnce();
  });

  it.each([
    [{ server_version: '1.0.2' }, 'desktopUpdate.serverTooOld', { minVersion: '1.0.3', serverVersion: '1.0.2' }],
    [{ status: 'ok' }, 'desktopUpdate.serverTooOldLegacy', { minVersion: '1.0.3' }],
  ] as const)('shows a self-hosted compatibility warning for %j', async (server, key, values) => {
    updater.request.mockResolvedValue(server);
    render(<VersionHintBanner syncMode="self-hosted" />);

    fireEvent.click(screen.getByRole('button', { name: t('desktopUpdate.updateNow') }));
    expect(await screen.findByText(t(key, values))).toBeDefined();
    expect(updater.request).toHaveBeenCalledWith('/api/v1/health', { auth: false, cache: 'no-store' });
    expect(screen.queryByRole('button', { name: t('version.download') })).toBeNull();
    expect(screen.queryByRole('button', { name: t('desktopUpdate.retry') })).toBeNull();
    expect(updater.predownload).not.toHaveBeenCalled();
    expect(updater.openDownloadUrl).not.toHaveBeenCalled();
  });

  it.each(['unavailable', 'check failure', 'download failure', 'install failure'] as const)('offers a manual link after native %s', async (failure) => {
    const error = new Error(failure);
    if (failure === 'unavailable') updater.check.mockResolvedValueOnce(null);
    if (failure === 'check failure') updater.check.mockRejectedValueOnce(error);
    if (failure === 'download failure') updater.predownload.mockRejectedValueOnce(error);
    if (failure === 'install failure') updater.install.mockRejectedValueOnce(error);
    render(<VersionHintBanner />);

    expect(screen.queryByRole('button', { name: t('version.download') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('desktopUpdate.updateNow') }));
    if (failure === 'install failure') {
      expect(screen.queryByRole('button', { name: t('version.download') })).toBeNull();
      fireEvent.click(await screen.findByRole('button', { name: t('desktopUpdate.ready') }));
    }
    expect(await screen.findByText(t('desktopUpdate.failed'))).toBeDefined();
    expect(updater.openDownloadUrl).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: t('version.download') }));
    expect(updater.openDownloadUrl).toHaveBeenCalledWith(releaseUrl);

    fireEvent.click(screen.getByRole('button', { name: t('desktopUpdate.retry') }));
    expect(await screen.findByRole('button', { name: t('desktopUpdate.ready') })).toBeDefined();
    expect(screen.queryByRole('button', { name: t('version.download') })).toBeNull();
    expect(updater.openDownloadUrl).toHaveBeenCalledOnce();
  });

  it('only suppresses client notices when the desktop updater handles them', () => {
    const { rerender } = render(<VersionHintBanner desktopUpdaterHandled />);
    expect(screen.queryByRole('status')).toBeNull();

    updater.useVersionCheck.mockReturnValue({ result: { ...clientUpgrade, state: 'server-upgrade', server: '1.0.3' } });
    rerender(<VersionHintBanner desktopUpdaterHandled />);
    expect(screen.getByRole('status').textContent).toContain(t('version.serverUpgrade', {
      version: '1.0.4', host: t('version.currentServer', { version: '1.0.3' }), command: 'git pull && docker compose up -d --build',
    }));
    expect(screen.getByRole('button', { name: t('views.version.copyUpgrade') })).toBeDefined();

    updater.useVersionCheck.mockReturnValue({ result: { ...clientUpgrade, state: 'client-ahead', server: '1.0.2' } });
    rerender(<VersionHintBanner desktopUpdaterHandled />);
    expect(screen.getByText(t('version.clientAhead'))).toBeDefined();
    expect(updater.check).not.toHaveBeenCalled();
    expect(updater.subscribe).not.toHaveBeenCalled();
  });

  it.each(localizedCopy)('uses the download link on web with %s copy', async (locale, copy, oldCopy) => {
    useI18nStore.getState().setLanguage(locale);
    updater.isTauri.mockReturnValue(false);
    render(<VersionHintBanner />);

    expect(screen.getByText(copy)).toBeDefined();
    expect(screen.getByRole('status').textContent).not.toContain(oldCopy);
    expect(screen.queryByRole('button', { name: t('desktopUpdate.updateNow') })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: t('version.download') }));
    await waitFor(() => expect(updater.openDownloadUrl).toHaveBeenCalledWith(releaseUrl));
    expect(updater.check).not.toHaveBeenCalled();
    expect(updater.subscribe).not.toHaveBeenCalled();
  });
});
