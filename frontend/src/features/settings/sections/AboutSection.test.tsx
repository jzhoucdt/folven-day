import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t, useI18nStore } from '../../../i18n';
import * as versionMessages from '../../../lib/versionMessages';
import * as versionStatus from '../../../lib/versionStatus';
import { isTauri, openExternalActionUrl } from '../../../native/tauriBridge';
import { AboutSection } from './AboutSection';

vi.mock('../../../runtime', () => ({ apiClient: {} }));
vi.mock('../../../native/tauriBridge', () => ({ isTauri: vi.fn(), openExternalActionUrl: vi.fn() }));

const noticesUrl = 'https://github.com/jzhoucdt/folven-day/blob/main/THIRD_PARTY_NOTICES.md';
const licenseUrl = 'https://github.com/jzhoucdt/folven-day/blob/main/LICENSE';
const repositoryUrl = 'https://github.com/jzhoucdt/folven-day';
const originalLanguage = useI18nStore.getState().preference;
const notify = vi.fn();

function openNotices() {
  render(<AboutSection notify={notify} connected={false} />);
  fireEvent.click(screen.getByRole('button', { name: '开源致谢' }));
}

describe('About acknowledgments', () => {
  beforeEach(() => {
    useI18nStore.getState().setLanguage('zh-CN');
  });

  afterEach(() => {
    cleanup();
    useI18nStore.getState().setLanguage(originalLanguage);
    vi.restoreAllMocks();
    vi.resetAllMocks();
  });

  it('renders Legal & Open Source notices and actions in About for both locales', () => {
    render(<AboutSection notify={notify} connected={false} />);
    expect(screen.getByRole('heading', { name: '法律与开源许可' })).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.copyright'))).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.warranty'))).toBeTruthy();
    expect(screen.getByRole('link', { name: 'GNU AGPL-3.0 许可证' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '获取对应源代码' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '开源致谢' })).toBeTruthy();

    act(() => useI18nStore.getState().setLanguage('en-US'));
    expect(screen.getByRole('heading', { name: 'Legal & Open Source' })).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.copyright'))).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.warranty'))).toBeTruthy();
    expect(screen.getByRole('link', { name: 'GNU AGPL-3.0 License' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Corresponding Source' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open-Source Acknowledgments' })).toBeTruthy();
  });

  it('opens About license and source links via Tauri and reports rejected links', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(openExternalActionUrl).mockRejectedValueOnce(new Error());
    render(<AboutSection notify={notify} connected={false} />);
    expect(fireEvent.click(screen.getByRole('link', { name: 'GNU AGPL-3.0 许可证' }))).toBe(false);
    expect(fireEvent.click(screen.getByRole('link', { name: '获取对应源代码' }))).toBe(false);
    expect(openExternalActionUrl).toHaveBeenCalledWith(licenseUrl, undefined);
    expect(openExternalActionUrl).toHaveBeenCalledWith(repositoryUrl, undefined);
    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('settings.updater.linkFailed')));
  });

  it('switches languages in the subview and returns to About', () => {
    openNotices();
    for (const name of ['开源致谢', '前端界面与存储', '后端服务与协议', 'Android 客户端（可选）']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy();
    }
    expect(screen.getByRole('button', { name: '返回关于行板' })).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.copyright'))).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.warranty'))).toBeTruthy();
    expect(screen.getByText(t('settings.about.notices.project'))).toBeTruthy();
    expect(screen.getByRole('link', { name: 'GNU AGPL-3.0 许可证' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '获取对应源代码' })).toBeTruthy();
    const plugin = screen.getByText('pillow-avif-plugin').parentElement;
    expect(plugin?.textContent).toContain('© 2021 Frankie Dintino');
    expect(plugin?.textContent).toMatch(/BSD-2-Clause.*1\.6\.0.*PyPI.*MIT.*wheel.*LICENSE.*BSD-2-Clause/);

    act(() => useI18nStore.getState().setLanguage('en-US'));
    for (const name of ['Open-Source Acknowledgments', 'Frontend UI & Storage', 'Backend & Protocols', 'Android (Optional)']) {
      expect(screen.getByRole('heading', { name })).toBeTruthy();
    }
    expect(screen.getByText(t('settings.about.legal.copyright'))).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.warranty'))).toBeTruthy();
    expect(screen.getByText(/version 1\.6\.0.*PyPI.*MIT.*wheel.*upstream LICENSE.*BSD-2-Clause/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'GNU AGPL-3.0 License' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Corresponding Source' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'View all notices on GitHub' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to About' }));
    expect(screen.queryByText('pillow-avif-plugin')).toBeNull();
    expect(screen.getByText(/Client version/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open-Source Acknowledgments' })).toBeTruthy();
  });

  it('uses the native opener on desktop and reports a rejected link', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(openExternalActionUrl).mockRejectedValueOnce(new Error());
    openNotices();
    expect(fireEvent.click(screen.getByRole('link', { name: '在 GitHub 查看完整声明' }))).toBe(false);
    expect(openExternalActionUrl).toHaveBeenCalledWith(noticesUrl, undefined);
    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('settings.updater.linkFailed')));
  });

  it('opens a separate browser tab without an opener or referrer', () => {
    vi.mocked(isTauri).mockReturnValue(false);
    openNotices();
    for (const [name, url] of [
      ['GNU AGPL-3.0 许可证', licenseUrl],
      ['获取对应源代码', repositoryUrl],
      ['在 GitHub 查看完整声明', noticesUrl],
    ]) {
      const link = screen.getByRole('link', { name });
      expect(link.getAttribute('href')).toBe(url);
      expect(link.getAttribute('target')).toBe('_blank');
      expect(link.getAttribute('rel')).toBe('noopener noreferrer');
      expect(link.hasAttribute('onclick')).toBe(false);
    }
    expect(openExternalActionUrl).not.toHaveBeenCalled();
  });

  it('notifies when copying the upgrade command fails', async () => {
    vi.spyOn(versionMessages, 'describeVersion').mockReturnValue({
      state: 'client-ahead',
      id: 'client-ahead:0.1.9',
      tone: 'info',
      message: 'Server is behind client.',
      copyCommand: versionStatus.UPGRADE_COMMAND,
      linkLabel: null,
      linkUrl: null,
    });
    vi.spyOn(versionStatus, 'copyText').mockResolvedValueOnce(false);

    render(<AboutSection notify={notify} connected={false} />);
    fireEvent.click(screen.getByRole('button', { name: t('settings.about.copyCommand') }));

    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('settings.about.copyFailed')));
    expect(screen.queryByRole('button', { name: t('settings.about.copied') })).toBeNull();
  });
});
