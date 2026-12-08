import { zonedParts } from '../src/lib/householdDates.js';

const MONTHS: Record<string, number> = {
  jan: 1, january: 1, feb: 2, february: 2, mar: 3, march: 3, apr: 4, april: 4,
  may: 5, jun: 6, june: 6, jul: 7, july: 7, aug: 8, august: 8,
  sep: 9, sept: 9, september: 9, oct: 10, october: 10, nov: 11, november: 11,
  dec: 12, december: 12,
};

export interface ParsedQuoteDate {
  date: string;
  time: string;
  noonTs: number;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function timestampInZone(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): number {
  const guess = Date.UTC(year, month - 1, day, hour, minute, 0);
  const got = zonedParts(guess, timeZone);
  const gotAsUtc = Date.UTC(got.year, got.month - 1, got.day, got.hour, got.minute, 0);
  return guess - (gotAsUtc - guess);
}

function extractTime(text: string): string {
  const m = /\b(1[0-2]|0?[1-9])(?::([0-5]\d))?\s*(am|pm)\b/i.exec(text);
  if (m) {
    let hour = Number(m[1]);
    const minute = Number(m[2] ?? '0');
    const meridiem = m[3].toLowerCase();
    if (meridiem === 'pm' && hour < 12) hour += 12;
    if (meridiem === 'am' && hour === 12) hour = 0;
    return `${pad2(hour)}:${pad2(minute)}`;
  }
  const m24 = /\b([01]?\d|2[0-3]):([0-5]\d)\b/.exec(text);
  if (m24) {
    return `${pad2(Number(m24[1]))}:${pad2(Number(m24[2]))}`;
  }
  return '';
}

function resolveYear(month: number, day: number, now: number, timeZone: string): number {
  const cur = zonedParts(now, timeZone);
  if (month < cur.month || (month === cur.month && day < cur.day - 7)) {
    return cur.year + 1;
  }
  return cur.year;
}

/**
 * Parse an explicit calendar date (and optional time) ONLY if the quote
 * itself states a date. Returns null for undated quotes (A5).
 */
export function quoteStatesDate(
  quote: string,
  timeZone: string = 'UTC',
  now: number = Date.now(),
): ParsedQuoteDate | null {
  if (!quote) return null;
  const time = extractTime(quote);

  // ISO YYYY-MM-DD
  const iso = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(quote);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return {
        date: `${year}-${pad2(month)}-${pad2(day)}`,
        time,
        noonTs: timestampInZone(year, month, day, 12, 0, timeZone),
      };
    }
  }

  // Month name + day (+ optional year), e.g. "December 10", "Dec 18, 2026"
  const monthName = /\b(january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:,?\s*(\d{4}))?\b/i.exec(quote);
  if (monthName) {
    const month = MONTHS[monthName[1].toLowerCase()];
    const day = Number(monthName[2]);
    const year = monthName[3] ? Number(monthName[3]) : resolveYear(month, day, now, timeZone);
    if (month && day >= 1 && day <= 31) {
      return {
        date: `${year}-${pad2(month)}-${pad2(day)}`,
        time,
        noonTs: timestampInZone(year, month, day, 12, 0, timeZone),
      };
    }
  }

  // Numeric MM/DD(/YYYY)
  const slash = /\b(1[0-2]|0?[1-9])\/([12]\d|3[01]|0?[1-9])(?:\/(\d{2,4}))?\b/.exec(quote);
  if (slash) {
    const month = Number(slash[1]);
    const day = Number(slash[2]);
    let year = slash[3] ? Number(slash[3]) : resolveYear(month, day, now, timeZone);
    if (year < 100) year += 2000;
    return {
      date: `${year}-${pad2(month)}-${pad2(day)}`,
      time,
      noonTs: timestampInZone(year, month, day, 12, 0, timeZone),
    };
  }

  return null;
}
