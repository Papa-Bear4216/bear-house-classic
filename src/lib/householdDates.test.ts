import { describe, expect, it } from 'vitest';
import {
  calendarKeyFromUnknown,
  chicagoDateKey,
  chicagoNoon,
  daysUntilChicago,
  inferDateFromText,
  parseHouseholdDate,
  upcomingWeekdays,
} from './householdDates';

const NOON_CHICAGO_DEC_8 = Date.UTC(2026, 11, 8, 18, 0, 0);

describe('household dates in America/Chicago', () => {
  it('keeps a date-only value on that calendar day, including UTC midnight', () => {
    expect(parseHouseholdDate('2026-12-10')?.date).toBe('2026-12-10');
    expect(calendarKeyFromUnknown(chicagoNoon(2026, 12, 10))).toBe('2026-12-10');
    expect(calendarKeyFromUnknown(Date.parse('2026-12-10'))).toBe('2026-12-10');
    expect(chicagoDateKey(chicagoNoon(2026, 1, 15))).toBe('2026-01-15');
    expect(chicagoDateKey(chicagoNoon(2026, 7, 15))).toBe('2026-07-15');
  });

  it('does not produce NaN for a string due date', () => {
    const days = daysUntilChicago('2026-12-15', NOON_CHICAGO_DEC_8);
    expect(days).toBe(7);
    expect(daysUntilChicago('not a date', NOON_CHICAGO_DEC_8)).toBeNull();
  });

  it('reads tomorrow and a weekday out of a brain dump', () => {
    expect(inferDateFromText('pay the electric tomorrow', NOON_CHICAGO_DEC_8)?.date).toBe('2026-12-09');
    expect(inferDateFromText('take the trash out on Friday', NOON_CHICAGO_DEC_8)?.date).toBe('2026-12-11');
    expect(inferDateFromText('dentist December 25 at 3pm', NOON_CHICAGO_DEC_8)).toMatchObject({
      date: '2026-12-25',
      time: '15:00',
    });
    expect(inferDateFromText('feed the dog', NOON_CHICAGO_DEC_8)).toBeNull();
  });

  it('names the next three weekdays starting today in Chicago', () => {
    expect(upcomingWeekdays(3, NOON_CHICAGO_DEC_8)).toEqual(['Tuesday', 'Wednesday', 'Thursday']);
  });
});
