/**
 * Calendar dates for the household, pinned to America/Chicago.
 *
 * A date-only value such as "2026-12-10" must stay on December 10. `new Date('2026-12-10')`
 * is UTC midnight, which is still December 9 in Chicago, and that shift is what made
 * appointments land a day early and bill badges show "Due in NaNd" when a string
 * was subtracted from a timestamp.
 */

export const HOUSEHOLD_TZ = 'America/Chicago';

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

export interface HouseholdDate {
  /** YYYY-MM-DD in America/Chicago. */
  date: string;
  /** HH:mm in America/Chicago, or '' when the user did not give a time. */
  time: string;
  /** Noon America/Chicago on `date`. Stable for sorting and day-diff math. */
  noonTs: number;
}

export function zonedParts(instant: Date | number, timeZone = HOUSEHOLD_TZ): {
  year: number; month: number; day: number; hour: number; minute: number; weekday: string;
} {
  const date = instant instanceof Date ? instant : new Date(instant);
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    weekday: 'long',
    hourCycle: 'h23',
  });
  const bag: Record<string, string> = {};
  for (const part of fmt.formatToParts(date)) {
    if (part.type !== 'literal') bag[part.type] = part.value;
  }
  let hour = Number(bag.hour);
  if (hour === 24) hour = 0;
  return {
    year: Number(bag.year),
    month: Number(bag.month),
    day: Number(bag.day),
    hour,
    minute: Number(bag.minute),
    weekday: bag.weekday || '',
  };
}

/** Wall-clock time in America/Chicago, as a UTC epoch millisecond. */
export function timestampInChicago(year: number, month: number, day: number, hour = 12, minute = 0): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const got = zonedParts(guess);
  const gotAsUtc = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, 0);
  return guess - (gotAsUtc - guess);
}

export function chicagoNoon(year: number, month: number, day: number): number {
  return timestampInChicago(year, month, day, 12, 0);
}

export function chicagoDateKey(instant: Date | number = Date.now()): string {
  const p = zonedParts(instant);
  return ymd(p.year, p.month, p.day);
}

export function ymd(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

export function parseYmd(value: string): { year: number; month: number; day: number } | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  const back = zonedParts(chicagoNoon(year, month, day));
  if (back.year !== year || back.month !== month || back.day !== day) return null;
  return { year, month, day };
}

export function daysBetweenKeys(fromKey: string, toKey: string): number | null {
  const a = parseYmd(fromKey);
  const b = parseYmd(toKey);
  if (!a || !b) return null;
  const aUtc = Date.UTC(a.year, a.month - 1, a.day);
  const bUtc = Date.UTC(b.year, b.month - 1, b.day);
  return Math.round((bUtc - aUtc) / 86400000);
}

export function addDaysToKey(key: string, days: number): string | null {
  const p = parseYmd(key);
  if (!p) return null;
  const utc = new Date(Date.UTC(p.year, p.month - 1, p.day + days));
  return ymd(utc.getUTCFullYear(), utc.getUTCMonth() + 1, utc.getUTCDate());
}

export function weekdayNameFromKey(key: string): string | null {
  const p = parseYmd(key);
  if (!p) return null;
  return WEEKDAYS[new Date(Date.UTC(p.year, p.month - 1, p.day)).getUTCDay()];
}

export function upcomingWeekdays(count: number, now = Date.now()): string[] {
  const n = Math.max(0, Math.min(7, Math.floor(count)));
  const start = chicagoDateKey(now);
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const key = addDaysToKey(start, i);
    const name = key ? weekdayNameFromKey(key) : null;
    if (name) out.push(name);
  }
  return out;
}

export function formatChicagoToday(now = Date.now()): string {
  const p = zonedParts(now);
  return `${p.weekday} ${chicagoDateKey(now)}`;
}

function fromKey(key: string, time = ''): HouseholdDate | null {
  const parts = parseYmd(key);
  if (!parts) return null;
  return { date: key, time, noonTs: chicagoNoon(parts.year, parts.month, parts.day) };
}

function clockFromMatch(hourRaw: string, minuteRaw: string | undefined, ampm: string | undefined): string {
  let hour = Number(hourRaw);
  const minute = minuteRaw ? Number(minuteRaw) : 0;
  if (!Number.isFinite(hour) || !Number.isFinite(minute) || minute > 59 || hour > 23) return '';
  const mark = ampm?.toLowerCase();
  if (mark === 'pm' && hour < 12) hour += 12;
  if (mark === 'am' && hour === 12) hour = 0;
  if (!mark && hour > 23) return '';
  if (mark && hourRaw && Number(hourRaw) > 12) return '';
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function inferClock(text: string): string {
  const ampm = text.match(/\b(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (ampm) return clockFromMatch(ampm[1], ampm[2], ampm[3]);
  const hm = text.match(/\b(?:at\s+)(\d{1,2}):(\d{2})\b/);
  if (hm) return clockFromMatch(hm[1], hm[2], undefined);
  return '';
}

function weekdayDelta(targetName: string, now: number, forceNext: boolean): string | null {
  const target = WEEKDAYS.findIndex((day) => day.toLowerCase() === targetName.toLowerCase());
  if (target < 0) return null;
  const today = chicagoDateKey(now);
  const todayName = weekdayNameFromKey(today);
  if (!todayName) return null;
  const todayIdx = WEEKDAYS.indexOf(todayName as typeof WEEKDAYS[number]);
  let delta = (target - todayIdx + 7) % 7;
  if (forceNext && delta === 0) delta = 7;
  return addDaysToKey(today, delta);
}

function namedMonthDate(monthName: string, dayRaw: string, yearRaw: string | undefined, now: number): string | null {
  const month = MONTHS[monthName.toLowerCase()];
  const day = Number(dayRaw);
  if (!month || !day) return null;
  const today = chicagoDateKey(now);
  const todayParts = parseYmd(today);
  if (!todayParts) return null;
  let year = yearRaw ? Number(yearRaw.length === 2 ? `20${yearRaw}` : yearRaw) : todayParts.year;
  let key = ymd(year, month, day);
  if (!parseYmd(key)) return null;
  if (!yearRaw && key < today) {
    const behind = daysBetweenKeys(key, today);
    if (behind != null && behind > 2) {
      year += 1;
      key = ymd(year, month, day);
      if (!parseYmd(key)) return null;
    }
  }
  return key;
}

/**
 * Pull a household calendar day (and optional clock time) out of a tool field
 * or a brain-dump phrase. Returns null when nothing date-like is present.
 */
export function parseHouseholdDate(value: unknown, now = Date.now()): HouseholdDate | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    // `new Date('YYYY-MM-DD')` is UTC midnight. Keep that calendar day instead of
    // shifting it to the previous evening in Chicago.
    if (value % 86400000 === 0) {
      const key = new Date(value).toISOString().slice(0, 10);
      return fromKey(key);
    }
    const key = chicagoDateKey(value);
    const parts = zonedParts(value);
    const time = `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
    return fromKey(key, time === '12:00' ? '' : time);
  }
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text) return null;

  const relative = /^(today|tomorrow)$/i.exec(text);
  if (relative) {
    const key = relative[1].toLowerCase() === 'today' ? chicagoDateKey(now) : addDaysToKey(chicagoDateKey(now), 1);
    return key ? fromKey(key) : null;
  }

  const weekdayOnly = /^(?:next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)$/i.exec(text);
  if (weekdayOnly) {
    const key = weekdayDelta(weekdayOnly[1], now, /^next\s+/i.test(text));
    return key ? fromKey(key) : null;
  }

  const iso = /^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{2}):(\d{2})(?::\d{2})?)?(Z|[+-]\d{2}:?\d{2})?$/.exec(text);
  if (iso && parseYmd(iso[1])) {
    if (iso[2] && iso[4]) {
      const ts = Date.parse(text);
      if (Number.isFinite(ts)) {
        const parts = zonedParts(ts);
        return fromKey(
          chicagoDateKey(ts),
          `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`,
        );
      }
    }
    if (iso[2] && !iso[4]) {
      return fromKey(iso[1], clockFromMatch(iso[2], iso[3], undefined));
    }
    return fromKey(iso[1]);
  }

  return inferDateFromText(text, now);
}

/** Find a date phrase inside a longer sentence. Does not invent one. */
export function inferDateFromText(text: string, now = Date.now()): HouseholdDate | null {
  if (!text.trim()) return null;
  const time = inferClock(text);
  const iso = text.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (iso && parseYmd(iso[1])) return fromKey(iso[1], time);

  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/);
  if (slash) {
    const year = slash[3] ? Number(slash[3].length === 2 ? `20${slash[3]}` : slash[3]) : undefined;
    const key = namedMonthDate(monthNameFromNumber(Number(slash[1])), slash[2], year ? String(year) : undefined, now);
    if (key) return fromKey(key, time);
  }

  const named = text.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{1,2})(?:,?\s*(\d{4}))?\b/i);
  if (named) {
    const key = namedMonthDate(named[1], named[2], named[3], now);
    if (key) return fromKey(key, time);
  }

  const relative = text.match(/\b(today|tomorrow)\b/i);
  if (relative) {
    const key = relative[1].toLowerCase() === 'today' ? chicagoDateKey(now) : addDaysToKey(chicagoDateKey(now), 1);
    if (key) return fromKey(key, time);
  }

  const weekday = text.match(/\b(next\s+)?(sunday|monday|tuesday|wednesday|thursday|friday|saturday)\b/i);
  if (weekday) {
    const key = weekdayDelta(weekday[2], now, Boolean(weekday[1]));
    if (key) return fromKey(key, time);
  }
  return null;
}

function monthNameFromNumber(month: number): string {
  return Object.keys(MONTHS).find((name) => MONTHS[name] === month && name.length > 3) || '';
}

export function calendarKeyFromUnknown(value: unknown, now = Date.now()): string | null {
  return parseHouseholdDate(value, now)?.date ?? null;
}

/** Whole Chicago calendar days from today until `value`. Null when it is not a date. */
export function daysUntilChicago(value: unknown, now = Date.now()): number | null {
  const key = calendarKeyFromUnknown(value, now);
  if (!key) return null;
  return daysBetweenKeys(chicagoDateKey(now), key);
}

export function dueSortValue(value: unknown, now = Date.now()): number {
  return parseHouseholdDate(value, now)?.noonTs ?? Number.POSITIVE_INFINITY;
}

export function formatHouseholdDate(value: unknown, now = Date.now()): string {
  const key = calendarKeyFromUnknown(value, now);
  if (!key) return '';
  const parts = parseYmd(key);
  if (!parts) return '';
  const stamp = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 12));
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(stamp);
}
