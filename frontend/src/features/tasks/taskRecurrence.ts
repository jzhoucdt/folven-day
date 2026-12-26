import { Temporal } from '@js-temporal/polyfill';
import { LunarMonth, LunarYear, Solar } from 'lunar-typescript';
import { v5 as uuid5, validate as isUuid } from 'uuid';
import type { JsonObject, Task } from '../../types/domain';
import { isChineseWorkday } from './chineseWorkdays';

type Day = Temporal.PlainDate;
type WallTime = Temporal.PlainDateTime;
type RuleValue = JsonObject[string] | undefined;

const ebbinghausIntervals = [1, 2, 4, 7, 15, 30];
const monthlyFrequencies = new Set(['monthly', 'month']);
const yearlyFrequencies = new Set(['yearly', 'year']);
const undatedOccurrenceName = 'dailyos:undated-recurrence';

function ruleInteger(value: RuleValue): number {
  const parsed = Number(value);
  if (value === null || Array.isArray(value) || !Number.isSafeInteger(Math.trunc(parsed))) {
    throw new RangeError('Invalid recurrence number');
  }
  return Math.trunc(parsed);
}

function selector(value: RuleValue, fallback: number, maximum: number): number[] {
  if (value == null) return [fallback];
  return (Array.isArray(value) ? value : [value])
    .filter((item) => typeof item === 'number' && Number.isInteger(item) || typeof item === 'string' && /^[0-9]+$/.test(item))
    .map(Number)
    .filter((item) => item >= 1 && item <= maximum);
}

function lunarFor(day: Day) {
  return Solar.fromYmd(day.year, day.month, day.day).getLunar();
}

function nextLunarDay(rule: JsonObject, day: Day, monthly: boolean, interval: number, until: Day | undefined): Day | null {
  const anchor = lunarFor(day);
  const lunarDay = ruleInteger(rule.lunar_day ?? rule.bymonthday ?? anchor.getDay());
  if (lunarDay < 1 || lunarDay > 30) return null;

  const maxYear = until?.year ?? 9999;
  let month: LunarMonth | null;
  if (monthly) {
    month = LunarMonth.fromYm(anchor.getYear(), anchor.getMonth());
    do {
      if (!month || interval > (maxYear - month.getYear() + 1) * 13) return null;
      month = month.next(interval);
      if (!month || month.getYear() > maxYear) return null;
    } while (lunarDay > month.getDayCount());
  } else {
    month = null;
    const lunarMonth = ruleInteger(rule.lunar_month ?? Math.abs(anchor.getMonth()));
    if (Math.abs(lunarMonth) < 1 || Math.abs(lunarMonth) > 12) return null;
    for (let year = anchor.getYear() + interval; year <= maxYear; year += interval) {
      const candidate = LunarYear.fromYear(year).getMonth(lunarMonth);
      if (candidate && lunarDay <= candidate.getDayCount()) {
        month = candidate;
        break;
      }
    }
    if (!month) return null;
  }
  const solar = Solar.fromJulianDay(month.getFirstJulianDay() + lunarDay - 1);
  const next = new Temporal.PlainDate(solar.getYear(), solar.getMonth(), solar.getDay());
  return next.year <= maxYear && (!until || Temporal.PlainDate.compare(next, until) <= 0) ? next : null;
}

function nextDay(rule: JsonObject, anchor: Day): Day | null {
  const freq = String(rule.freq ?? '').toLowerCase();
  const until = typeof rule.until === 'string' ? Temporal.PlainDate.from(rule.until.slice(0, 10)) : undefined;
  const withinUntil = (day: Day) => !until || Temporal.PlainDate.compare(day, until) <= 0;
  if (freq === 'ebbinghaus') {
    const step = rule.ebbinghaus_step ?? 0;
    const days = typeof step === 'number' ? ebbinghausIntervals[step] : undefined;
    if (!days) return null;
    const day = anchor.add({ days });
    return withinUntil(day) ? day : null;
  }

  const interval = Math.max(1, ruleInteger(rule.interval ?? 1));
  const monthly = monthlyFrequencies.has(freq);
  const yearly = yearlyFrequencies.has(freq);
  if (String(rule.calendar || '').toLowerCase() === 'lunar' && (monthly || yearly)) {
    return nextLunarDay(rule, anchor, monthly, interval, until);
  }

  const workday = freq === 'workday' || freq === 'legal_workday';
  const weekdays = rule.byweekday ?? [anchor.dayOfWeek - 1];
  const months = monthly && rule.bymonth == null ? null : selector(rule.bymonth, anchor.month, 12);
  const monthdays = selector(rule.bymonthday, anchor.day, 31);
  let day = anchor;
  // Match the server's search horizon and interval semantics.
  for (let elapsed = 1; elapsed <= 366 * 8; elapsed++) {
    day = day.add({ days: 1 });
    if (!withinUntil(day) || day.year > 9999) return null;
    if ((rule.workday || workday) && !isChineseWorkday(day)) continue;
    if (rule.lunar) {
      const lunar = lunarFor(day);
      if (lunar.getDay() === ruleInteger(rule.lunar_day ?? 1) &&
          (!rule.lunar_month || lunar.getMonth() === ruleInteger(rule.lunar_month))) return day;
      continue;
    }
    if ((freq === 'daily' || freq === 'day') && elapsed % interval === 0) return day;
    if ((freq === 'weekly' || freq === 'week') && Math.floor(elapsed / 7) % interval === 0 &&
        Array.isArray(weekdays) && weekdays.includes(day.dayOfWeek - 1)) return day;
    if ((monthly || yearly) && (!months || months.includes(day.month))) {
      const years = day.year - anchor.year;
      const cycles = monthly ? years * 12 + day.month - anchor.month : years;
      if (cycles % interval === 0 && monthdays.some((value) => day.day === Math.min(value, day.daysInMonth))) return day;
    }
    if (elapsed >= interval && (workday || freq === 'holiday' && !isChineseWorkday(day))) return day;
  }
  return null;
}

function asInstant(value: string) {
  // SQLite and old local records can contain timestamps without an offset. The server treats them as UTC.
  const timestamp = value.length === 10 ? `${value}T00:00` : value;
  const hasOffset = /(?:Z|[+-]\d\d(?::?\d\d)(?::?\d\d)?)$/i.test(timestamp);
  return Temporal.Instant.from(hasOffset ? timestamp : `${timestamp}Z`);
}

function offsetAtWallTime(time: WallTime, zone: string): string {
  // Python chooses the previous offset for skipped times and the first offset for repeated times.
  const instant = time.toZonedDateTime(zone).epochNanoseconds;
  const seconds = Number((time.toZonedDateTime('UTC').epochNanoseconds - instant) / 1_000_000_000n);
  const absolute = Math.abs(seconds);
  const parts = [Math.floor(absolute / 3600), Math.floor(absolute / 60) % 60];
  if (absolute % 60) parts.push(absolute % 60);
  return (seconds < 0 ? '-' : '+') + parts.map((value) => String(value).padStart(2, '0')).join(':');
}

function occurrenceId(parentId: string, time: WallTime, zone: string): string {
  // Match datetime.isoformat(): seconds always, six fractional digits only when nonzero.
  const precision = time.millisecond || time.microsecond ? 'microsecond' : 'second';
  return uuid5(time.toString({ smallestUnit: precision }) + offsetAtWallTime(time, zone), parentId);
}

export function nextTaskOccurrence(task: Task, completedAt: string): {
  id: string;
  legacyId?: string;
  payload: Omit<Task, 'id' | 'version' | 'createdAt' | 'updatedAt' | 'deletedAt'>;
} | null {
  if (!task.rrule || Array.isArray(task.rrule) || !Object.keys(task.rrule).length || !isUuid(task.id)) return null;
  try {
    let zone = task.timezone || 'UTC';
    try { asInstant(completedAt).toZonedDateTimeISO(zone); } catch { zone = 'UTC'; }
    const localTime = (value: string) => asInstant(value).toZonedDateTimeISO(zone).toPlainDateTime();
    const rule = { ...task.rrule };
    if ('count' in rule) {
      const count = ruleInteger(rule.count);
      if (count <= 1) return null;
      rule.count = count - 1;
    }
    const reference = localTime(task.startAt ?? task.dueAt ?? completedAt);
    const next = nextDay(rule, reference.toPlainDate())?.toPlainDateTime(reference.toPlainTime());
    if (!next) return null;
    const undated = !task.startAt && !task.dueAt;
    const dueReference = task.startAt && task.dueAt ? localTime(task.dueAt) : undefined;
    const legacy = dueReference && !reference.equals(dueReference)
      ? nextDay(rule, dueReference.toPlainDate())?.toPlainDateTime(dueReference.toPlainTime()) : undefined;

    if (String(rule.freq).toLowerCase() === 'ebbinghaus') rule.ebbinghaus_step = ruleInteger(rule.ebbinghaus_step ?? 0) + 1;
    const offset = reference.until(next, { largestUnit: 'day' });
    const format = (wall: WallTime) => {
      const instant = wall.toZonedDateTime(zone).toInstant();
      return instant.toString({ smallestUnit: wall.microsecond ? 'microsecond' : 'millisecond' });
    };
    const shift = (value: string) => format(localTime(value).add(offset));
    const { userId, projectId, title, content, priority, isAllDay, timezone, tagIds, reminderOffsets, sortOrder } = task;
    return {
      id: undated ? uuid5(undatedOccurrenceName, task.id) : occurrenceId(task.id, next, zone),
      legacyId: undated ? occurrenceId(task.id, next, zone) : legacy ? occurrenceId(task.id, legacy, zone) : undefined,
      payload: {
        userId, projectId, title, content, priority, isAllDay, timezone, tagIds, reminderOffsets, sortOrder,
        isPinned: task.isPinned ?? false, status: 'todo', completedAt: null, rrule: rule,
        startAt: task.startAt ? shift(task.startAt) : null,
        endAt: task.endAt ? shift(task.endAt) : null,
        dueAt: task.dueAt ? shift(task.dueAt) : task.startAt ? null : format(next),
      },
    };
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) return null;
    throw error;
  }
}
