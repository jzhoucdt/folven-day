import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { t, useI18nStore } from '../i18n';
import { DesktopUpdatePill } from './DesktopUpdatePill';

const updater = vi.hoisted(() => ({ check: vi.fn(), predownload: vi.fn(), install: vi.fn(), request: vi.fn() }));
vi.mock('../native/tauriBridge', () => ({ isTauri: () => true, checkDesktopUpdate: updater.check, predownloadDesktopUpdate: updater.predownload, installPredownloadedUpdate: updater.install }));
vi.mock('../lib/apiClient', async (importOriginal) => ({
  ...await importOriginal<typeof import('../lib/apiClient')>(),
  apiClient: { request: updater.request },
}));

describe('DesktopUpdatePill', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
    updater.check.mockReset().mockResolvedValue({ version: '0.3.0', notes: '', pub_date: '', min_server_version: '0.2.9' });
    updater.predownload.mockReset().mockResolvedValue({ version: '0.3.0', ready: true });
    updater.install.mockReset().mockResolvedValue(undefined);
    updater.request.mockReset().mockResolvedValue({ server_version: '0.2.8' });
    localStorage.clear();
  });
  afterEach(() => cleanup());

  it.each(['zh-CN', 'en-US'] as const)('blocks old self-hosted servers and renders the exact %s notice', async (locale) => {
    useI18nStore.getState().setLanguage(locale);
    render(<DesktopUpdatePill syncMode='self-hosted' />);
    const copy = t('desktopUpdate.serverTooOld', { minVersion: '0.2.9', serverVersion: '0.2.8' });
    expect((await screen.findByRole('status')).textContent).toContain(copy);
    expect(updater.predownload).not.toHaveBeenCalled();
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
    expect(await screen.findByText(t('desktopUpdate.ready'))).toBeDefined();
    fireEvent.click(screen.getAllByRole('button')[0]!);
    await waitFor(() => expect(updater.install).toHaveBeenCalledOnce());
    expect(updater.predownload).toHaveBeenCalledOnce();
  });

  it.each(['local', 'cloud'] as const)('allows %s mode and installs from the ready pill', async (syncMode) => {
    render(<DesktopUpdatePill syncMode={syncMode} />);
    expect(await screen.findByText(t('desktopUpdate.ready'))).toBeDefined();
    fireEvent.click(screen.getAllByRole('button')[0]!);
    await waitFor(() => expect(updater.install).toHaveBeenCalledOnce());
    expect(updater.predownload).toHaveBeenCalledOnce();
    expect(updater.request).not.toHaveBeenCalled();
  });
});
