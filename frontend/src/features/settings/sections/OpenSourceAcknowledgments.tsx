import { ArrowLeft, ExternalLink } from 'lucide-react';
import { useI18n } from '../../../i18n';
import { isTauri, openExternalActionUrl } from '../../../native/tauriBridge';
import type { SettingsResult } from '../common';
import { SettingsCard } from '../components/SettingsCard';
import { caption, heading, quietButton, strongText, subsection } from '../styles';
import { noticesUrl, openSourceNotices } from './openSourceNotices';

export function OpenSourceAcknowledgments({ notify, onBack }: { notify: SettingsResult; onBack: () => void }) {
  const { t } = useI18n();

  async function openNotices() {
    try {
      if (isTauri()) await openExternalActionUrl(noticesUrl);
      else window.open(noticesUrl, '_blank', 'noopener,noreferrer');
    } catch {
      notify(t('settings.updater.linkFailed'));
    }
  }

  return (
    <SettingsCard id='about-heading' title={t('settings.about.notices.title')}>
      <button type='button' className={quietButton} onClick={onBack}>
        <ArrowLeft size={14} aria-hidden />{t('settings.about.notices.back')}
      </button>
      <p className={caption}>{t('settings.about.notices.project')}</p>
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
        <button type='button' className={quietButton} onClick={() => void openNotices()}>
          {t('settings.about.notices.full')}<ExternalLink size={14} aria-hidden />
        </button>
      </div>
    </SettingsCard>
  );
}
