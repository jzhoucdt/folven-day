import { useEffect, useState } from 'react';
import { useI18n } from '../../i18n';
import {
  APP_VERSION,
  checkLatestRelease,
  compareSemver,
  detectUpdatePlatform,
  dismissUpdate,
  downloadAndInstallUpdate,
  isUpdateDismissed,
  type ReleaseInfo,
} from '../../lib/appUpdater';
import { useCloseTopOverlay } from '../../lib/useCloseTopOverlay';
import { sendNativeToast } from '../../native/tauriBridge';
import { deliverWebTaskReminder } from '../../native/webNotifications';
import { apiClient } from '../../runtime';

let sessionUpdateChecked = false;

export function useAppUpdateCheck(connected: boolean) {
  const { t } = useI18n();
  const [update, setUpdate] = useState<ReleaseInfo | null>(null);
  const [updateBusy, setUpdateBusy] = useState(false);
  const [updateToast, setUpdateToast] = useState('');

  useEffect(() => {
    if (!updateToast) return;
    const timer = window.setTimeout(() => setUpdateToast(''), 4200);
    return () => window.clearTimeout(timer);
  }, [updateToast]);

  const installUpdate = async () => {
    if (!update || updateBusy) return;
    setUpdateBusy(true);
    try {
      const result = await downloadAndInstallUpdate(update);
      setUpdateToast(result.message ?? (result.ok ? t('app.update.started') : t('app.update.failed')));
    } catch (error) {
      setUpdateToast(t('app.update.error', { message: error instanceof Error ? error.message : t('app.retryLater') }));
    } finally {
      setUpdateBusy(false);
    }
  };

  useEffect(() => {
    const platform = detectUpdatePlatform();
    if (!platform || sessionUpdateChecked || !connected) return;
    sessionUpdateChecked = true;
    void checkLatestRelease(apiClient.resolveUrl('').href, platform).then((latest) => {
      if (!latest || compareSemver(latest.version, APP_VERSION) <= 0 || (!latest.force && isUpdateDismissed(latest.version))) return;
      setUpdate(latest);
      const version = latest.version.replace(/^v/i, '');
      const title = t('app.update.released', { version });
      const body = latest.notes ? latest.notes.slice(0, 120) : t('app.update.downloadNote');
      if (platform === 'windows') void sendNativeToast(title, body);
      else void deliverWebTaskReminder('app-update', title, body).catch(() => false);
    });
  }, [connected]);

  const dismissCurrentUpdate = () => {
    if (update) dismissUpdate(update.version);
    setUpdate(null);
  };

  useCloseTopOverlay(Boolean(update && !update.force), dismissCurrentUpdate);

  return {
    update,
    updateBusy,
    updateToast,
    installUpdate,
    dismissCurrentUpdate,
  };
}
