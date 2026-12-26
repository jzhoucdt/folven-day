import { formatDate, formatWeekday, getLocale, t } from '../../i18n';
const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'];

function repeatNumbers(value: unknown, maximum: number): number[] {
  const values = Array.isArray(value) ? value : [value];
  const numbers = values.map((entry) => typeof entry === 'string' && /^\d+$/.test(entry) ? Number(entry) : entry);
  return [...new Set(numbers.filter((number): number is number =>
    typeof number === 'number' && Number.isInteger(number) && number >= 1 && number <= maximum,
  ))].sort((a, b) => a - b);
}

function describeCalendarRepeat(rule: Record<string, unknown>, repeat: string): string {
  const months = repeatNumbers(rule.bymonth, 12);
  const days = repeatNumbers(rule.bymonthday, 31);
  if (!months.length && !days.length) return repeat;

  const list = new Intl.ListFormat(getLocale());
  const month = list.format(months.map((number) => formatDate(new Date(2024, number - 1, 1), { month: 'short' })));
  const day = list.format(days.map(String));
  if (!days.length) return t('repeat.inMonths', { repeat, month });
  if (!months.length) return t(days.length === 1 ? 'repeat.onDay' : 'repeat.onDays', { repeat, day });
  return t(months.length === 1 && days.length === 1 ? 'repeat.onDate' : 'repeat.onDatesInMonths', { repeat, month, day });
}

/** Localized summary for a task's `rrule_json`, used by the repeat picker and any badge that shows a repeat rule. */
export function describeRepeat(rule: Record<string, unknown> | null | undefined): string {
  if (!rule) return t('repeat.none');
  const freq = typeof rule.freq === 'string' ? rule.freq : '';
  const lunar = rule.calendar === 'lunar' || rule.lunar === true;
  const interval = typeof rule.interval === 'number' && rule.interval > 1 ? rule.interval : 1;
  if (freq === 'ebbinghaus') return t('repeat.ebbinghaus');
  if (freq === 'workday') return t('repeat.workday');
  if (freq === 'holiday') return t('repeat.holiday');
  if (freq === 'monthly' && lunar) return t('repeat.lunarMonthly');
  if (freq === 'yearly' && lunar) return t('repeat.lunarYearly');
  if (freq === 'daily') return interval > 1 ? t('repeat.everyDays', { count: interval }) : t('repeat.daily');
  if (freq === 'weekly') {
    const days = Array.isArray(rule.byday) ? rule.byday.map((day) => WEEKDAYS.indexOf(String(day))).filter((day) => day >= 0) : [];
    if (days.length === 1 && interval === 1) {
      const weekday = formatWeekday(new Date(2024, 0, days[0]! + 1), getLocale() === 'zh-CN' ? 'narrow' : 'long');
      return t('repeat.onWeekday', { weekday });
    }
    return interval > 1 ? t('repeat.everyWeeks', { count: interval }) : t('repeat.weekly');
  }
  if (freq === 'monthly') return describeCalendarRepeat(rule, interval > 1 ? t('repeat.everyMonths', { count: interval }) : t('repeat.monthly'));
  if (freq === 'yearly') return describeCalendarRepeat(rule, interval > 1 ? t('repeat.everyYears', { count: interval }) : t('repeat.yearly'));
  return t('tasks.custom');
}
