import { useEffect } from 'react';
import { useI18n } from '../i18n';

/**
 * Keeps `document.title` synchronized with the active section/view and current locale.
 */
export function useDocumentTitle(sectionTitle: string | undefined): void {
  const { t } = useI18n();
  const appTitle = t('app.title');
  useEffect(() => {
    if (sectionTitle === undefined) return;
    const trimmed = sectionTitle.trim();
    document.title = trimmed ? `${trimmed} — ${appTitle}` : appTitle;
  }, [sectionTitle, appTitle]);
}
