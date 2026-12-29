import { useI18n } from '../../i18n';
import { useState } from 'react';
import { CheckCircle2, Coffee, X } from 'lucide-react';
import { ModalDialog } from '../../components/ModalDialog';

interface Props {
  title: string;
  duration: string;
  onStartBreak: (minutes: number) => void;
  onSkipBreak: () => void;
}

const BREAK_PRESETS = [5, 10, 15];

export function FocusCompletionModal({ title, duration, onStartBreak, onSkipBreak }: Props) {
  const { t } = useI18n();
  const [selectedBreak, setSelectedBreak] = useState(5);

  return (
    <ModalDialog
      onClose={onSkipBreak}
      label={t('views.focus.sessionComplete')}
      overlayClassName="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/30 dark:bg-black/50 animate-fade-in"
      panelClassName="relative w-full max-w-sm max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)] shadow-[var(--card-shadow)] p-6 space-y-5"
    >
        <button
          type="button"
          onClick={onSkipBreak}
          aria-label={t('views.common.close')}
          className="absolute top-4 right-4 p-1 rounded-lg text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)]"
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>

        <div className="flex flex-col items-center text-center gap-3">
          <div className="w-14 h-14 rounded-full bg-[#2DBE60]/12 dark:bg-[#2DBE60]/18 flex items-center justify-center">
            <CheckCircle2 className="w-7 h-7 text-[#2DBE60]" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-[color:var(--text-primary)]">{t('views.focus.sessionComplete')}</h2>
            <p className="mt-1.5 text-sm text-[color:var(--text-secondary)]">{title} · {duration}</p>
          </div>
        </div>

        <div className="flex flex-col gap-2.5">
          <label className="text-xs font-medium text-[color:var(--text-secondary)]">{t('views.focus.breakDuration')}</label>
          <div className="flex items-center gap-2">
            {BREAK_PRESETS.map((minutes) => (
              <button key={minutes} type="button" onClick={() => setSelectedBreak(minutes)} aria-pressed={selectedBreak === minutes}
                className={`flex-1 px-3 py-2 rounded-lg text-sm font-medium transition-all active:scale-[0.97] ${selectedBreak === minutes ? 'bg-[color:color-mix(in_srgb,var(--accent)_12%,transparent)] dark:bg-[color:color-mix(in_srgb,var(--accent)_20%,transparent)] text-[color:var(--accent)]' : 'bg-[color:var(--surface-inset)] text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]'}`}>
                {t('views.focus.minuteCount', { count: minutes })}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <button type="button" onClick={() => onStartBreak(selectedBreak)}
            className="w-full h-10 rounded-xl bg-[color:var(--accent)] text-[color:var(--on-accent)] text-sm font-medium shadow-sm hover:opacity-95 active:scale-[0.97] transition-all flex items-center justify-center gap-2">
            <Coffee className="w-4 h-4" />{t('views.focus.startBreak')}
          </button>
          <button type="button" onClick={onSkipBreak}
            className="w-full h-10 rounded-xl bg-[color:var(--surface-inset)] text-[color:var(--text-secondary)] text-sm font-medium hover:bg-[color:var(--surface-hover)] active:scale-[0.97] transition-all">
            {t('views.focus.skipBreak')}
          </button>
        </div>
    </ModalDialog>
  );
}
