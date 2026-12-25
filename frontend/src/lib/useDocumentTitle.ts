import { useEffect } from 'react';
import { useI18n } from '../i18n';

/**
 * Keeps `document.title` synchronized with the active section/view and current locale.
 */
export function useDocumentTitle(sectionTitle?: string | null): void {
  const { locale, t } = useI18n();
  useEffect(() => {
    const appTitle = t('app.title');
    const trimmed = sectionTitle?.trim();
    document.title = trimmed ? `${trimmed} — ${appTitle}` : appTitle;
  }, [sectionTitle, locale, t]);
}
