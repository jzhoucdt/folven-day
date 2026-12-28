// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { t, useI18nStore } from '../i18n';
import * as useVersionCheckModule from '../lib/useVersionCheck';
import * as versionStatus from '../lib/versionStatus';
import { VersionHintBanner } from './VersionHintBanner';

const originalLanguage = useI18nStore.getState().preference;

const serverUpgradeResult = {
  state: 'server-upgrade' as const,
  client: '1.0.3',
  server: '1.0.0',
  legacy: false,
  latest: { version: '1.0.3', url: 'https://github.com/jzhoucdt/folven-day/releases/tag/v1.0.3', source: 'github' as const, notes: '' },
  offline: false,
};

describe('VersionHintBanner', () => {
  beforeEach(() => {
    localStorage.clear();
    useI18nStore.getState().setLanguage('en-US');
    vi.spyOn(useVersionCheckModule, 'useVersionCheck').mockReturnValue({
      result: serverUpgradeResult,
      checking: false,
      refresh: vi.fn(),
    });
  });

  afterEach(() => {
    cleanup();
    localStorage.clear();
    useI18nStore.getState().setLanguage(originalLanguage);
    vi.restoreAllMocks();
  });

  it('shows copied feedback when copyText succeeds', async () => {
    vi.spyOn(versionStatus, 'copyText').mockResolvedValueOnce(true);
    render(<VersionHintBanner />);

    fireEvent.click(screen.getByRole('button', { name: t('views.version.copyUpgrade') }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: t('views.version.copied') })).toBeTruthy();
    });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('shows visible failure feedback and selectable command when copyText returns false', async () => {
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
});
