import { t, type MessageKey } from '../i18n';
import { describeRepeat } from '../features/tasks/repeatMeta';
import type { JsonObject } from '../types/domain';

export interface ParsedQuickAdd {
  /** Title with the recognised date / repeat tokens stripped. */
  title: string;
  date: string | null;
  startTime: string | null;
  rrule: JsonObject | null;
  /** Human friendly summary shown in the preview chip, e.g. `每周一 · 重复`. */
  label: string;
}

const pad = (value: number) => String(value).padStart(2, '0');
const dateKey = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const addDays = (base: Date, days: number) => new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
const clampedDate = (year: number, month: number, day: number) =>
  new Date(year, month - 1, Math.min(day, new Date(year, month, 0).getDate()));
const WEEK_CHARS = '一二三四五六日天';
const BYDAY = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];
const TODAY = { days: 0, label: 'calendar.today' } as const;
const TOMORROW = { days: 1, label: 'calendar.tomorrow' } as const;
const RELATIVE: Partial<Record<string, { days: number; label: MessageKey }>> = {
  今天: TODAY,
  明天: TOMORROW,
  后天: { days: 2, label: 'calendar.dayAfterTomorrow' },
  下周: { days: 7, label: 'calendar.nextWeek' },
  today: TODAY,
  tomorrow: TOMORROW,
  'next week': { days: 7, label: 'calendar.nextWeek' },
};

/**
 * Recognises Chinese scheduling phrases and basic English dates and repeats in quick-add titles.
 * Returns null when nothing is recognised or when nothing would be left for the title.
 */
export function parseNaturalInput(input: string, now: Date = new Date()): ParsedQuickAdd | null {
  let rest = input;
  const labels: string[] = [];
  let date: string | null = null;
  let startTime: string | null = null;
  let rrule: JsonObject | null = null;

  const strip = (match: RegExpExecArray) => {
    rest = `${rest.slice(0, match.index)} ${rest.slice(match.index + match[0].length)}`;
  };
  const take = (pattern: RegExp): RegExpExecArray | null => {
    const match = pattern.exec(rest);
    if (match) strip(match);
    return match;
  };

  const weekly = take(/每(?:周|星期)([一二三四五六日天])/);
  if (weekly) {
    const raw = WEEK_CHARS.indexOf(weekly[1]!);
    const weekday = raw === 7 ? 6 : raw;
    const todayIndex = (now.getDay() + 6) % 7;
    date = dateKey(addDays(now, (weekday - todayIndex + 7) % 7));
    rrule = { freq: 'weekly', interval: 1, byday: [BYDAY[weekday]!] };
    labels.push(describeRepeat(rrule));
  } else if (take(/艾宾浩斯/)) {
    rrule = { freq: 'ebbinghaus', ebbinghaus_step: 0 };
    labels.push(t('repeat.ebbinghausShort'));
  } else if (take(/法定工作日/)) {
    rrule = { freq: 'workday' };
    labels.push(t('repeat.workday'));
  } else if (take(/法定节假日/)) {
    rrule = { freq: 'holiday' };
    labels.push(t('repeat.holiday'));
  } else if (take(/每天/)) {
    rrule = { freq: 'daily', interval: 1 };
    labels.push(t('repeat.daily'));
  } else {
    const yearly = /每年(?:(-?\d+)月(?:(-?\d+)[号日])?)?|\b(?:every\s+year|yearly)\b/i.exec(rest);
    const monthly = yearly ? null : /每月(?:(-?\d+)[号日])?|\b(?:every\s+month|monthly)\s+on\s+the\s+(-?\d+)(?:st|nd|rd|th)\b/i.exec(rest);
    const match = yearly ?? monthly;
    if (match) {
      const monthText = yearly?.[1];
      const dayText = yearly?.[2] ?? monthly?.[1] ?? monthly?.[2];
      const month = monthText === undefined ? undefined : Number(monthText);
      const day = dayText === undefined ? (month === undefined ? undefined : 1) : Number(dayText);
      const validMonth = month === undefined || ((monthText?.length ?? 0) <= 2 && month >= 1 && month <= 12);
      const validDay = day === undefined || ((dayText?.length ?? 0) <= 2 && day >= 1 && day <= 31);
      if (validMonth && validDay) {
        strip(match);
        rrule = { freq: yearly ? 'yearly' : 'monthly', interval: 1 };
        if (month !== undefined) rrule.bymonth = month;
        if (day !== undefined) {
          rrule.bymonthday = day;
          const year = now.getFullYear();
          const targetMonth = month ?? now.getMonth() + 1;
          const target = dateKey(clampedDate(year, targetMonth, day));
          date = target >= dateKey(now) ? target : dateKey(
            month === undefined ? clampedDate(year, targetMonth + 1, day) : clampedDate(year + 1, targetMonth, day),
          );
        }
        labels.push(describeRepeat(rrule));
      }
    }
  }

  const relative = rrule?.bymonthday === undefined
    ? take(/今天|明天|后天|下周|\b(?:today|tomorrow|next\s+week)\b/i)
    : null;
  const relativeDate = relative && RELATIVE[relative[0].toLowerCase().replace(/\s+/g, ' ')];
  if (relativeDate) {
    date = dateKey(addDays(now, relativeDate.days));
    labels.unshift(t(relativeDate.label));
  }

  const clock = /(\d{1,2})[:：](\d{2})/.exec(rest);
  if (clock && Number(clock[1]) < 24 && Number(clock[2]) < 60) {
    take(/(\d{1,2})[:：](\d{2})/);
    startTime = `${pad(Number(clock[1]))}:${clock[2]}`;
    labels.push(startTime);
  }

  if (!labels.length) return null;
  const title = rest.replace(/\s+/g, ' ').trim();
  if (!title) return null;
  if ((rrule || startTime) && !date) date = dateKey(now);
  const schedule = labels.join(' ');
  return { title, date, startTime, rrule, label: rrule ? t('repeat.parsed', { schedule }) : schedule };
}
