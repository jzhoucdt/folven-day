import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { openExternalActionUrl } from '../../../lib/safeExternalActionUrl';
import type { SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, heading, quietButton, strongText, subsection } from '../styles';
import { licenseUrl, noticesUrl, openSourceNotices, repositoryUrl } from './openSourceNotices';

export function OpenSourceAcknowledgments({ notify, onBack }: { notify: SettingsResult; onBack: () => void }) {
  const { t } = useI18n();

  async function openExternal(url: string) {
    if (!(await openExternalActionUrl(url))) {
      notify(t('settings.updater.linkFailed'));
    }
  }

  return (
    <SettingsCard id='about-heading' title={t('settings.about.notices.title')}>
      <button type='button' className={quietButton} onClick={onBack}>
        <ArrowLeft size={14} aria-hidden />{t('settings.about.notices.back')}
      </button>
      <div className='space-y-1'>
        <p className={caption}>{t('settings.about.legal.copyright')}</p>
        <p className={caption}>{t('settings.about.legal.warranty')}</p>
        <p className={caption}>{t('settings.about.notices.project')}</p>
      </div>
      {openSourceNotices.map(({ title, entries }) => (
        <section key={title} className={subsection}>
          <h4 className={heading}>{t(title)}</h4>
          <dl className='divide-y divide-[color:var(--border-hairline)]'>
            {entries.map(([name, owner, license, note]) => (
              <div key={name} className='grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 py-1.5 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_8rem]'>
                <dt className={`${strongText} break-words`}>{name}</dt>
                <dd className={`${caption} col-span-full row-start-2 sm:col-span-1 sm:row-start-1 sm:col-start-2`}>{owner}</dd>
                <dd className={`${caption} col-start-2 row-start-1 text-right tabular-nums sm:col-start-3`}>{license}</dd>
                {note && <dd className={`${caption} col-span-full mt-1`}>{t(note)}</dd>}
              </div>
            ))}
          </dl>
        </section>
      ))}
      <div className={subsection}>
        <div className='flex flex-wrap items-center gap-2'>
          <button type='button' className={quietButton} onClick={() => void openExternal(licenseUrl)}>
            {t('settings.about.legal.license')}<ExternalLink size={14} aria-hidden />
          </button>
          <button type='button' className={quietButton} onClick={() => void openExternal(repositoryUrl)}>
            {t('settings.about.legal.source')}<ExternalLink size={14} aria-hidden />
          </button>
          <button type='button' className={quietButton} onClick={() => void openExternal(noticesUrl)}>
            {t('settings.about.notices.full')}<ExternalLink size={14} aria-hidden />
          </button>
        </div>
      </div>
    </SettingsCard>
  );
}
