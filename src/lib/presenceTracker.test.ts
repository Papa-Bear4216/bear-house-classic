import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { checkAutobrief, markBriefed, recordLocation, recordVisit } from './presenceTracker';

const day = 24 * 60 * 60 * 1000;

describe('presence tracker', () => {
  let data: Map<string, string>;
  const now = new Date('2026-10-22T12:00:00Z').getTime();

  beforeEach(() => {
    data = new Map();
    vi.useFakeTimers();
    vi.setSystemTime(now);
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('starts with no absence and triggers after a week offline', () => {
    expect(checkAutobrief()).toEqual({ should: false, days: 0, reason: 'none' });
    recordVisit();
    vi.setSystemTime(now + 8 * day);
    expect(checkAutobrief()).toEqual({ should: true, days: 8, reason: 'offline' });
    markBriefed();
    expect(checkAutobrief()).toEqual({ should: false, days: 0, reason: 'none' });
  });

  it('measures default and saved decimal home coordinates', () => {
    recordLocation(30.45, -91.15);
    vi.setSystemTime(now + day);
    data.set('home_lat', '33.99');
    data.set('home_lon', '-118.48');
    recordLocation(33.99, -118.48);
    recordLocation(50, 0); // A repeat sample in the same time window is ignored.
    expect(JSON.parse(data.get('hermes_location_log'))).toEqual([
      { awayMiles: 0, ts: now }, { awayMiles: 0, ts: now + day },
    ]);
  });

  it('uses distant samples spanning a week when a recent visit exists', () => {
    data.set('home_lat', '30.45');
    data.set('home_lon', '-91.15');
    recordLocation(33.99, -118.48);
    vi.setSystemTime(now + 8 * day);
    recordLocation(33.99, -118.48);
    recordVisit();
    expect(checkAutobrief()).toMatchObject({ should: true, days: 8, reason: 'location' });
    expect(checkAutobrief().miles).toBeGreaterThan(200);
  });
});
