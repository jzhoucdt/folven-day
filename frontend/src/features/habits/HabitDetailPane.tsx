import { formatDate, useI18n } from '../../i18n';
import { useState } from 'react';
import { motion } from 'motion/react';
import { useReducedMotion } from '../../lib/useReducedMotion';
import { Archive, ArchiveRestore, Bell, ChevronLeft, ChevronRight, Pencil, Trash2, X } from 'lucide-react';
import type { Habit } from '../../types';
import type { HabitCheckin } from '../../types/domain';
import { dayKey } from '../../utils/viewData';
import { formatHabitDays, weekdayLabels } from './habitSchedule';
import { checkinDates, checkinRowsByDate, habitDayState, monthStats } from './habitStats';
import { NumericPulse } from './HabitMotion';

interface Props {
  habit: Habit;
  checkins: HabitCheckin[];
  now: Date;
  onToggleDate: (id: string, date: string) => void;
  onToggleArchive: (habit: Habit) => void;
  onEdit: (habit: Habit) => void;
  onDelete: (habit: Habit) => void;
  onClose?: () => void;
}

const card = 'rounded-2xl bg-[color:var(--surface)] border border-[color:var(--border-hairline)]';
const action = 'inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-[color:var(--text-secondary)] hover:bg-[color:var(--surface-hover)] motion-safe:active:scale-[0.97] transition-all';
const CAL_R = 13.5;
const CAL_C = 2 * Math.PI * CAL_R;

export function HabitDetailPane({ habit, checkins, now, onToggleDate, onToggleArchive, onEdit, onDelete, onClose }: Props) {
  const { t } = useI18n();
  const reduced = useReducedMotion();
  const [month, setMonth] = useState(() => new Date(now.getFullYear(), now.getMonth(), 1));
  const [confirming, setConfirming] = useState(false);
  const target = Math.max(1, habit.targetCount ?? 1);
  const allRows = checkinRowsByDate(checkins, habit.id);
  const completedDates = checkinDates(checkins, habit.id, target);
  const stats = monthStats(completedDates, month, now, target);
  const today = dayKey(now);
  const lead = (month.getDay() + 6) % 7;
  const length = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const cells = [...Array<null>(lead).fill(null), ...Array.from({ length }, (_, index) => index + 1)];
  const keyOf = (day: number) => dayKey(new Date(month.getFullYear(), month.getMonth(), day));
  const isCurrentMonth = month.getFullYear() === now.getFullYear() && month.getMonth() === now.getMonth();
  const shiftMonth = (delta: number) => setMonth((value) => new Date(value.getFullYear(), value.getMonth() + delta, 1));
  const log = [...allRows.entries()].filter(([key]) => key.startsWith(stats.prefix)).sort(([a], [b]) => b.localeCompare(a)).slice(0, 8);
  const statCards: [string, string][] = [
    [t('views.habits.monthCheckins'), formatHabitDays(stats.monthDone)], [t('views.habits.totalCheckins'), formatHabitDays(completedDates.size)],
    [t('views.habits.monthRate'), `${stats.rate}%`], [t('views.habits.currentStreak'), formatHabitDays(habit.streak)],
  ];
  const reminderTime = habit.reminderTime?.slice(0, 5);

  return (
    <div className="flex flex-col gap-4 p-5">
      <div className="flex items-center gap-3">
        <span className="w-11 h-11 rounded-full flex items-center justify-center text-white text-base font-semibold shrink-0" style={{ backgroundColor: habit.color }}>{habit.name.slice(0, 1)}</span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-17 font-semibold text-[color:var(--text-primary)] truncate">{habit.name}</h2>
            {habit.note && (
              <span className="shrink-0 rounded-full bg-[color:var(--surface-inset)] border border-[color:var(--border-hairline)] px-2 py-0.5 text-11 font-medium tabular-nums text-[color:var(--text-secondary)]">
                {habit.note}
              </span>
            )}
          </div>
          <p className="text-xs text-[color:var(--text-secondary)] flex items-center gap-1.5 min-w-0">
            <span className="truncate">{habit.targetLabel}</span>
            {reminderTime && (
              <>
                <span aria-hidden="true">·</span>
                <span className="inline-flex items-center gap-1 shrink-0 tabular-nums text-[color:var(--text-muted)]">
                  <Bell className="w-3 h-3 shrink-0" aria-hidden="true" />
                  <span>{reminderTime}</span>
                </span>
              </>
            )}
          </p>
        </div>
        {onClose && <button type="button" onClick={onClose} aria-label={t('views.habits.closeDetails')} className="p-1.5 text-[color:var(--text-muted)] hover:text-[color:var(--text-primary)]"><X className="w-4 h-4" /></button>}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        <button type="button" onClick={() => onEdit(habit)} className={action}><Pencil className="w-3.5 h-3.5" />{t('views.common.edit')}</button>
        <button type="button" onClick={() => onToggleArchive(habit)} className={action}>
          {habit.archived ? <ArchiveRestore className="w-3.5 h-3.5" /> : <Archive className="w-3.5 h-3.5" />}{habit.archived ? t('views.habits.restore') : t('views.habits.archive')}
        </button>
        {confirming ? (
          <>
            <button type="button" onClick={() => onDelete(habit)} className={`${action} !text-[color:var(--priority-high)]`}>{t('views.habits.confirmDelete')}</button>
            <button type="button" onClick={() => setConfirming(false)} className={action}>{t('views.common.cancel')}</button>
          </>
        ) : (
          <button type="button" onClick={() => setConfirming(true)} className={`${action} hover:!text-[color:var(--priority-high)]`}><Trash2 className="w-3.5 h-3.5" />{t('views.common.delete')}</button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-3">
        {statCards.map(([label, value]) => (
          <div key={label} className={`${card} p-3.5`}>
            <div className="text-xs text-[color:var(--text-secondary)]">{label}</div>
            <div className="mt-1">
              <NumericPulse value={value} className="inline-block origin-left text-xl font-semibold tabular-nums" style={{ color: habit.color }}>
                {value}
              </NumericPulse>
            </div>
          </div>
        ))}
      </div>
      <div className={`${card} p-4`}>
        <div className="flex items-center justify-between mb-3">
          <button type="button" onClick={() => shiftMonth(-1)} aria-label={t('views.habits.previousMonth')} className="p-1 text-[color:var(--text-secondary)]"><ChevronLeft className="w-4 h-4" /></button>
          <span className="text-sm font-semibold text-[color:var(--text-primary)] tabular-nums">{formatDate(month, { year: 'numeric', month: 'long' })}</span>
          <button type="button" onClick={() => shiftMonth(1)} disabled={isCurrentMonth} aria-label={t('views.habits.nextMonth')} className="p-1 text-[color:var(--text-secondary)] disabled:opacity-30"><ChevronRight className="w-4 h-4" /></button>
        </div>
        <div className="grid grid-cols-7 gap-y-1.5 text-center">
          {weekdayLabels().map((label) => <span key={label} className="text-10 text-[color:var(--text-muted)]">{label}</span>)}
          {cells.map((day, index) => {
            if (day === null) return <span key={`blank-${index}`} />;
            const key = keyOf(day);
            const count = allRows.get(key)?.count ?? 0;
            const state = habitDayState(count, target);
            const done = state === 'complete';
            const partial = state === 'partial';
            const fraction = partial ? Math.min(1, count / target) : 0;
            const future = key > today;
            return (
              <motion.button
                key={key}
                type="button"
                disabled={future}
                onClick={() => onToggleDate(habit.id, key)}
                aria-pressed={done}
                data-checkin-state={state}
                aria-label={t('views.habits.checkinDate', { date: formatDate(new Date(`${key}T00:00:00`), { month: 'short', day: 'numeric' }) })}
                initial={false}
                whileTap={future || reduced ? undefined : { scale: 0.88 }}
                animate={!future && done && !reduced ? { scale: [0.86, 1.1, 1] } : { scale: 1 }}
                transition={{ duration: reduced ? 0 : 0.22, ease: [0.16, 1, 0.3, 1] }}
                className={`relative mx-auto w-8 h-8 grid place-items-center rounded-full text-xs tabular-nums transition-colors ${done ? 'text-white font-medium' : 'text-[color:var(--text-primary)] hover:bg-[color:var(--surface-hover)]'} ${future ? 'opacity-30' : ''} ${key === today && state === 'pending' ? 'ring-1 ring-[color:var(--accent)]' : ''}`}
                style={done ? { backgroundColor: habit.color } : undefined}
              >
                {partial && (
                  <svg viewBox="0 0 32 32" className="absolute inset-0 size-full pointer-events-none" aria-hidden="true">
                    <g transform="rotate(-90 16 16)">
                      <circle cx="16" cy="16" r={CAL_R} fill="none" strokeWidth="2.5" className="stroke-[color:var(--border-hairline)]" />
                      <circle cx="16" cy="16" r={CAL_R} fill="none" strokeWidth="2.5" strokeLinecap="round" strokeDasharray={CAL_C} strokeDashoffset={CAL_C * (1 - fraction)} stroke={habit.color} />
                    </g>
                  </svg>
                )}
                <span className="habit-day-number relative">{day}</span>
              </motion.button>
            );
          })}
        </div>
      </div>
      <div className={`${card} p-4`}>
        <h3 className="text-sm font-semibold text-[color:var(--text-primary)] mb-2">{t('views.habits.monthHistory')}</h3>
        {log.length ? (
          <ul className="divide-y divide-[color:color-mix(in_srgb,var(--border-hairline)_80%,transparent)]">
            {log.map(([key, row]) => (
              <li key={key} className="flex items-center justify-between gap-3 py-2 text-xs">
                <span className="tabular-nums text-[color:var(--text-primary)]">
                  {formatDate(new Date(`${key}T00:00:00`), { month: 'short', day: 'numeric' })}
                  {target > 1 ? ` · ${row.count}/${target}` : row.count > 1 ? ` · ${t('views.habits.checkinCount', { count: row.count })}` : ''}
                </span>
                <span className="truncate text-[color:var(--text-muted)]">{row.note ?? ''}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-xs text-[color:var(--text-muted)] py-3 text-center">{t('views.habits.emptyMonth')}</p>}
      </div>
    </div>
  );
}
