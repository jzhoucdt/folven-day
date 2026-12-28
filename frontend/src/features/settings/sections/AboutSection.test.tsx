import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t, useI18nStore } from '../../../i18n';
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
    vi.spyOn(window, 'open').mockReturnValue(null);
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
    expect(screen.getByRole('button', { name: 'GNU AGPL-3.0 许可证' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '获取对应源代码' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '开源致谢' })).toBeTruthy();

    act(() => useI18nStore.getState().setLanguage('en-US'));
    expect(screen.getByRole('heading', { name: 'Legal & Open Source' })).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.copyright'))).toBeTruthy();
    expect(screen.getByText(t('settings.about.legal.warranty'))).toBeTruthy();
    expect(screen.getByRole('button', { name: 'GNU AGPL-3.0 License' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Corresponding Source' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open-Source Acknowledgments' })).toBeTruthy();
  });

  it('opens About license and source links via Tauri on desktop and window.open on web', async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    render(<AboutSection notify={notify} connected={false} />);
    fireEvent.click(screen.getByRole('button', { name: 'GNU AGPL-3.0 许可证' }));
    fireEvent.click(screen.getByRole('button', { name: '获取对应源代码' }));
    expect(window.open).toHaveBeenCalledWith(licenseUrl, '_blank', 'noopener,noreferrer');
    expect(window.open).toHaveBeenCalledWith(repositoryUrl, '_blank', 'noopener,noreferrer');
    expect(openExternalActionUrl).not.toHaveBeenCalled();

    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(openExternalActionUrl).mockRejectedValueOnce(new Error());
    fireEvent.click(screen.getByRole('button', { name: 'GNU AGPL-3.0 许可证' }));
    expect(openExternalActionUrl).toHaveBeenCalledWith(licenseUrl, undefined);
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
    expect(screen.getByRole('button', { name: 'GNU AGPL-3.0 许可证' })).toBeTruthy();
    expect(screen.getByRole('button', { name: '获取对应源代码' })).toBeTruthy();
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
    expect(screen.getByRole('button', { name: 'GNU AGPL-3.0 License' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Corresponding Source' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'View all notices on GitHub' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back to About' }));
    expect(screen.queryByText('pillow-avif-plugin')).toBeNull();
    expect(screen.getByText(/Client version/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Open-Source Acknowledgments' })).toBeTruthy();
  });

  it('uses the native opener on desktop and reports a rejected link', async () => {
    vi.mocked(isTauri).mockReturnValue(true);
    vi.mocked(openExternalActionUrl).mockRejectedValueOnce(new Error());
    openNotices();
    fireEvent.click(screen.getByRole('button', { name: '在 GitHub 查看完整声明' }));
    expect(openExternalActionUrl).toHaveBeenCalledWith(noticesUrl, undefined);
    await waitFor(() => expect(notify).toHaveBeenCalledWith(t('settings.updater.linkFailed')));
    expect(window.open).not.toHaveBeenCalled();
  });

  it('opens a separate browser tab without an opener or referrer', () => {
    vi.mocked(isTauri).mockReturnValue(false);
    openNotices();
    fireEvent.click(screen.getByRole('button', { name: 'GNU AGPL-3.0 许可证' }));
    fireEvent.click(screen.getByRole('button', { name: '获取对应源代码' }));
    fireEvent.click(screen.getByRole('button', { name: '在 GitHub 查看完整声明' }));
    expect(window.open).toHaveBeenCalledWith(licenseUrl, '_blank', 'noopener,noreferrer');
    expect(window.open).toHaveBeenCalledWith(repositoryUrl, '_blank', 'noopener,noreferrer');
    expect(window.open).toHaveBeenCalledWith(noticesUrl, '_blank', 'noopener,noreferrer');
    expect(openExternalActionUrl).not.toHaveBeenCalled();
  });
});
