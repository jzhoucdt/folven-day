import { Pin, PinOff } from 'lucide-react';
import { useI18n } from '../i18n';

export function TaskPinIndicator({ className = '' }: { className?: string }) {
  const { t } = useI18n();
  return <Pin role="img" aria-label={t('tasks.pinned')} className={`shrink-0 opacity-70 ${className}`} />;
}

interface TaskPinButtonProps {
  pinned?: boolean;
  onChange: (pinned: boolean) => void;
  className?: string;
  indicatePinned?: boolean;
}

export function TaskPinButton({ pinned, onChange, className = '', indicatePinned }: TaskPinButtonProps) {
  const { t } = useI18n();
  const label = t(pinned ? 'tasks.unpin' : 'tasks.pin');
  const Icon = pinned && !indicatePinned ? PinOff : Pin;
  return (
    <button type="button" title={label} aria-label={label}
      onClick={(event) => { event.stopPropagation(); onChange(!pinned); }}
      className={`grid size-8 shrink-0 place-items-center rounded-lg text-[color:var(--text-secondary)] transition-[color,background-color,opacity] hover:bg-[color:var(--surface-hover)] hover:text-[color:var(--text-primary)] focus-visible:opacity-100 ${className}`}>
      <Icon className={`size-3.5${pinned && indicatePinned ? ' fill-current' : ''}`} aria-hidden="true" />
    </button>
  );
}
