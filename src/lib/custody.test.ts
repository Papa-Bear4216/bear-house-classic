import { describe, it, expect, beforeEach } from 'vitest';
import {
  getHouseForDate,
  calculateOvernights,
  createCustodySwap,
  respondToCustodySwap,
  loadCustodySchedule,
  saveCustodySchedule,
  loadCustodySwaps,
  saveCustodySwaps,
  formatLocalDateKey,
  parseDateToDays,
  resolveCustomPatternHouse,
  DEFAULT_CUSTODY_SCHEDULE,
  getCustodyDayDetails,
  DEFAULT_NON_TRADITIONAL_CONFIG,
  DEFAULT_FIRST_CHOICE_CONFIG,
  getFirstChoiceConfig,
  type CustodySchedule,
  type CustodySwapRequest,
  type CustomCustodyConfig,
  type RightOfFirstChoiceConfig,
} from './custody';
import { KEYS } from './familyos';

class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length(): number { return this.store.size; }
  getItem(key: string): string | null { return this.store.has(key) ? this.store.get(key)! : null; }
  setItem(key: string, value: string): void { this.store.set(key, String(value)); }
  removeItem(key: string): void { this.store.delete(key); }
  clear(): void { this.store.clear(); }
  key(index: number): string | null { return Array.from(this.store.keys())[index] ?? null; }
  [name: string]: any;
}

const mockLocalStorage = new MemoryStorage();
try {
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockLocalStorage,
    writable: true,
    configurable: true,
  });
} catch {
  (globalThis as any).localStorage = mockLocalStorage;
}

describe('custody library', () => {
  beforeEach(() => {
    mockLocalStorage.clear();
  });

  describe('pattern calculations', () => {
    it('correctly calculates alternating weeks', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'alternating_weeks',
        startDate: '2026-10-05', // Monday
      };

      // Day 0-6 (first week): Primary
      expect(getHouseForDate('2026-10-05', schedule)).toBe('primary');
      expect(getHouseForDate('2026-10-11', schedule)).toBe('primary');

      // Day 7-13 (second week): Secondary
      expect(getHouseForDate('2026-10-12', schedule)).toBe('secondary');
      expect(getHouseForDate('2026-10-18', schedule)).toBe('secondary');

      // Day 14 (third week): Primary again
      expect(getHouseForDate('2026-10-19', schedule)).toBe('primary');
    });

    it('correctly calculates 2-2-3 schedule', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: '2-2-3',
        startDate: '2026-10-05',
      };

      // Week 1: 2P, 2S, 3P
      expect(getHouseForDate('2026-10-05', schedule)).toBe('primary'); // day 0
      expect(getHouseForDate('2026-10-06', schedule)).toBe('primary'); // day 1
      expect(getHouseForDate('2026-10-07', schedule)).toBe('secondary'); // day 2
      expect(getHouseForDate('2026-10-08', schedule)).toBe('secondary'); // day 3
      expect(getHouseForDate('2026-10-09', schedule)).toBe('primary'); // day 4
      expect(getHouseForDate('2026-10-10', schedule)).toBe('primary'); // day 5
      expect(getHouseForDate('2026-10-11', schedule)).toBe('primary'); // day 6

      // Week 2: 2S, 2P, 3S
      expect(getHouseForDate('2026-10-12', schedule)).toBe('secondary'); // day 7
      expect(getHouseForDate('2026-10-13', schedule)).toBe('secondary'); // day 8
      expect(getHouseForDate('2026-10-14', schedule)).toBe('primary'); // day 9
      expect(getHouseForDate('2026-10-15', schedule)).toBe('primary'); // day 10
      expect(getHouseForDate('2026-10-16', schedule)).toBe('secondary'); // day 11
      expect(getHouseForDate('2026-10-17', schedule)).toBe('secondary'); // day 12
      expect(getHouseForDate('2026-10-18', schedule)).toBe('secondary'); // day 13
    });

    it('correctly calculates 2-2-5-5 schedule', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: '2-2-5-5',
        startDate: '2026-10-05',
      };

      // 2P, 2S, 5P, 5S
      expect(getHouseForDate('2026-10-05', schedule)).toBe('primary'); // day 0
      expect(getHouseForDate('2026-10-06', schedule)).toBe('primary'); // day 1
      expect(getHouseForDate('2026-10-07', schedule)).toBe('secondary'); // day 2
      expect(getHouseForDate('2026-10-08', schedule)).toBe('secondary'); // day 3
      expect(getHouseForDate('2026-10-09', schedule)).toBe('primary'); // day 4 (start of 5P)
      expect(getHouseForDate('2026-10-13', schedule)).toBe('primary'); // day 8 (end of 5P)
      expect(getHouseForDate('2026-10-14', schedule)).toBe('secondary'); // day 9 (start of 5S)
      expect(getHouseForDate('2026-10-18', schedule)).toBe('secondary'); // day 13 (end of 5S)
      expect(getHouseForDate('2026-10-19', schedule)).toBe('primary'); // day 14 (next cycle)
    });

    it('handles negative date offset (dates before startDate)', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'alternating_weeks',
        startDate: '2026-10-12', // Monday Week 2
      };

      // Exactly 1 day before startDate (2026-10-11) is the last day of week 1 (index 13 = 'S')
      expect(getHouseForDate('2026-10-11', schedule)).toBe('secondary');
      // Exactly 7 days before startDate (2026-10-05) is index 7 = 'S'
      expect(getHouseForDate('2026-10-05', schedule)).toBe('secondary');
      // 8 days before (2026-10-04) is index 6 = 'P'
      expect(getHouseForDate('2026-10-04', schedule)).toBe('primary');
    });

    it('handles invalid anchor date gracefully by falling back to primary without crashing', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        startDate: 'invalid-date',
      };
      expect(getHouseForDate('2026-10-05', schedule)).toBe('primary');
    });
  });

  describe('manual overrides and swap requests', () => {
    it('prioritizes calendar overrides above patterns', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'alternating_weeks',
        startDate: '2026-10-05',
        overrides: {
          '2026-10-05': 'secondary',
        },
      };

      expect(getHouseForDate('2026-10-05', schedule)).toBe('secondary');
      expect(getHouseForDate('2026-10-06', schedule)).toBe('primary');
    });

    it('applies approved swap request correctly with child isolation', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'alternating_weeks',
        startDate: '2026-10-05',
      };

      const swaps: CustodySwapRequest[] = [
        {
          id: 'swap-1',
          childName: 'Emma',
          requesterId: 'user-dad',
          requesterName: 'Dad',
          targetHouse: 'secondary',
          currentDate: '2026-10-06',
          makeupDate: '2026-10-13',
          status: 'approved',
          createdAt: Date.now() - 10000,
          resolvedAt: Date.now() - 5000,
        },
      ];

      // Emma's schedule on 2026-10-06 was primary, but targetHouse is secondary
      expect(getHouseForDate('2026-10-06', schedule, swaps, 'Emma')).toBe('secondary');

      // Leo's schedule on 2026-10-06 is UNTOUCHED (still primary) because swap was isolated to Emma!
      expect(getHouseForDate('2026-10-06', schedule, swaps, 'Leo')).toBe('primary');

      // Emma's makeup date returns to primary (opposite of secondary)
      expect(getHouseForDate('2026-10-13', schedule, swaps, 'Emma')).toBe('primary');

      // Global query without childName only applies whole-family swaps, preserving baseline
      expect(getHouseForDate('2026-10-06', schedule, swaps)).toBe('primary');
    });

    it('ignores pending or declined swaps', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'alternating_weeks',
        startDate: '2026-10-05',
      };

      const swaps: CustodySwapRequest[] = [
        {
          id: 'swap-1',
          childName: 'Emma',
          requesterId: 'user-mom',
          requesterName: 'Mom',
          targetHouse: 'primary',
          currentDate: '2026-10-12',
          status: 'pending',
          createdAt: Date.now(),
        },
      ];

      expect(getHouseForDate('2026-10-12', schedule, swaps, 'Emma')).toBe('secondary');
    });
  });

  describe('swap response authorization and conflict prevention', () => {
    it('blocks requester from approving their own request', () => {
      const res = createCustodySwap({
        childName: 'Emma',
        requesterId: 'user-dad',
        requesterName: 'Dad',
        targetHouse: 'secondary',
        currentDate: '2026-10-20',
      });
      expect(res.ok).toBe(true);
      const swap = res.swap!;

      // Attempt self-approval as Dad
      const attempt = respondToCustodySwap({
        swapId: swap.id,
        decision: 'approved',
        responderId: 'user-dad',
        responderName: 'Dad',
      });

      expect(attempt.ok).toBe(false);
      expect(attempt.error).toContain('cannot approve or decline their own swap');
    });

    it('allows requester to cancel their own pending request', () => {
      const res = createCustodySwap({
        childName: 'Emma',
        requesterId: 'user-dad',
        requesterName: 'Dad',
        targetHouse: 'secondary',
        currentDate: '2026-10-20',
      });
      const swap = res.swap!;

      const cancelRes = respondToCustodySwap({
        swapId: swap.id,
        decision: 'cancelled',
        responderId: 'user-dad',
        responderName: 'Dad',
      });

      expect(cancelRes.ok).toBe(true);
      expect(cancelRes.swap?.status).toBe('cancelled');
    });

    it('allows co-parent to approve request and guards against double response', () => {
      const res = createCustodySwap({
        childName: 'Emma',
        requesterId: 'user-dad',
        requesterName: 'Dad',
        targetHouse: 'secondary',
        currentDate: '2026-10-20',
      });
      const swap = res.swap!;

      // Mom approves
      const response = respondToCustodySwap({
        swapId: swap.id,
        decision: 'approved',
        responderId: 'user-mom',
        responderName: 'Mom',
        responderRole: 'admin',
        responseNote: 'Sounds good',
      });

      expect(response.ok).toBe(true);
      expect(response.swap?.status).toBe('approved');
      expect(response.swap?.responderName).toBe('Mom');

      // Attempt to resolve again fails
      const duplicateAttempt = respondToCustodySwap({
        swapId: swap.id,
        decision: 'declined',
        responderId: 'user-mom',
        responderName: 'Mom',
      });
      expect(duplicateAttempt.ok).toBe(false);
      expect(duplicateAttempt.error).toContain('already approved');
    });

    it('detects and rejects conflicting overlapping swaps for the same child', () => {
      const res1 = createCustodySwap({
        childName: 'Emma',
        requesterId: 'user-dad',
        requesterName: 'Dad',
        targetHouse: 'secondary',
        currentDate: '2026-10-20',
      });
      const res2 = createCustodySwap({
        childName: 'Emma',
        requesterId: 'user-mom',
        requesterName: 'Mom',
        targetHouse: 'primary',
        currentDate: '2026-10-20',
      });

      // Approve swap 1
      respondToCustodySwap({
        swapId: res1.swap!.id,
        decision: 'approved',
        responderId: 'user-mom',
        responderName: 'Mom',
        responderRole: 'admin',
      });

      // Attempt to approve swap 2 for the same date & child
      const conflictAttempt = respondToCustodySwap({
        swapId: res2.swap!.id,
        decision: 'approved',
        responderId: 'user-dad',
        responderName: 'Dad',
        responderRole: 'admin',
      });

      expect(conflictAttempt.ok).toBe(false);
      expect(conflictAttempt.error).toContain('Conflicting swap already approved');
    });
  });

  describe('calculateOvernights', () => {
    it('accurately counts overnights and split percentage over a 14-day cycle', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: '2-2-3',
        startDate: '2026-10-05',
      };

      const result = calculateOvernights('2026-10-05', '2026-10-18', schedule);
      expect(result.total).toBe(14);
      expect(result.primary).toBe(7);
      expect(result.secondary).toBe(7);
      expect(result.primaryPercent).toBe(50);
      expect(result.secondaryPercent).toBe(50);
    });
  });

  describe('formatLocalDateKey', () => {
    it('formats local Date object into strict YYYY-MM-DD string without UTC shift', () => {
      const date = new Date(2026, 9, 5); // Oct 5, 2026 local
      expect(formatLocalDateKey(date)).toBe('2026-10-05');
    });
  });

  describe('non-traditional split-day & custom custody schedule', () => {
    const nonTraditionalSchedule: CustodySchedule = {
      ...DEFAULT_CUSTODY_SCHEDULE,
      pattern: 'split_day_alternating_weekends',
      startDate: '2026-10-05', // Monday
      primaryParentName: 'Dad',
      secondaryParentName: 'Mom',
      primaryHouseName: "Dad's House",
      secondaryHouseName: "Mom's House",
      customConfig: {
        ...DEFAULT_NON_TRADITIONAL_CONFIG,
        morningSchoolParent: 'primary',   // Dad
        afterSchoolParent: 'secondary',   // Mom
        afterSchoolEndTime: '19:30',      // 7:30 PM
        bedtimeOvernightParent: 'primary', // Dad
        weekendPattern: 'alternating',
        firstWeekendParent: 'primary',    // Dad weekend 1, Mom weekend 2
        holidayPolicy: 'working_out',
        holidayNotes: 'Holidays working out mutually as they arise.',
      },
    };

    it('correctly calculates overnights across the 14-day cycle for non-traditional schedule', () => {
      // Week 1 (Days 0..6): Mon-Thu Dad overnight (Primary), Fri-Sun Dad weekend (Primary)
      expect(getHouseForDate('2026-10-05', nonTraditionalSchedule)).toBe('primary');   // Mon
      expect(getHouseForDate('2026-10-06', nonTraditionalSchedule)).toBe('primary');   // Tue
      expect(getHouseForDate('2026-10-07', nonTraditionalSchedule)).toBe('primary');   // Wed
      expect(getHouseForDate('2026-10-08', nonTraditionalSchedule)).toBe('primary');   // Thu
      expect(getHouseForDate('2026-10-09', nonTraditionalSchedule)).toBe('primary');   // Fri (Dad weekend)
      expect(getHouseForDate('2026-10-10', nonTraditionalSchedule)).toBe('primary');   // Sat (Dad weekend)
      expect(getHouseForDate('2026-10-11', nonTraditionalSchedule)).toBe('primary');   // Sun (Dad weekend)

      // Week 2 (Days 7..13): Mon-Thu Dad overnight (Primary), Fri-Sun Mom weekend (Secondary)
      expect(getHouseForDate('2026-10-12', nonTraditionalSchedule)).toBe('primary');   // Mon
      expect(getHouseForDate('2026-10-13', nonTraditionalSchedule)).toBe('primary');   // Tue
      expect(getHouseForDate('2026-10-14', nonTraditionalSchedule)).toBe('primary');   // Wed
      expect(getHouseForDate('2026-10-15', nonTraditionalSchedule)).toBe('primary');   // Thu
      expect(getHouseForDate('2026-10-16', nonTraditionalSchedule)).toBe('secondary'); // Fri (Mom weekend)
      expect(getHouseForDate('2026-10-17', nonTraditionalSchedule)).toBe('secondary'); // Sat (Mom weekend)
      expect(getHouseForDate('2026-10-18', nonTraditionalSchedule)).toBe('secondary'); // Sun (Mom weekend)

      // Week 3 (Cycle repeats): Mon Dad overnight (Primary)
      expect(getHouseForDate('2026-10-19', nonTraditionalSchedule)).toBe('primary');
    });

    it('returns rich intra-day breakdown from getCustodyDayDetails on split weekdays', () => {
      // Monday Oct 5: Split weekday
      const details = getCustodyDayDetails('2026-10-05', nonTraditionalSchedule);

      expect(details.isSplitDay).toBe(true);
      expect(details.isWeekend).toBe(false);
      expect(details.house).toBe('primary'); // Overnight with Dad (Primary residential parent)
      expect(details.parentName).toBe('Dad');
      expect(details.afterSchoolHandoff?.parentName).toBe('Mom');
      expect(details.afterSchoolHandoff?.endTime).toBe('19:30');
      expect(details.summaryLabel).toContain('Dad (School & Bed)');
      expect(details.summaryLabel).toContain('Mom (After-School till 7:30 PM)');

      expect(details.segments).toBeDefined();
      expect(details.segments).toHaveLength(3);
      expect(details.segments![0].periodLabel).toBe('Wake up & School');
      expect(details.segments![0].parentName).toBe('Dad');
      expect(details.segments![1].periodLabel).toBe('After-School Care');
      expect(details.segments![1].parentName).toBe('Mom');
      expect(details.segments![2].periodLabel).toBe('Bedtime & Overnight');
      expect(details.segments![2].parentName).toBe('Dad');
    });

    it('returns weekend details for Dad weekend vs Mom weekend', () => {
      // Saturday Oct 10: Dad's weekend
      const dadWknd = getCustodyDayDetails('2026-10-10', nonTraditionalSchedule);
      expect(dadWknd.isSplitDay).toBe(false);
      expect(dadWknd.isWeekend).toBe(true);
      expect(dadWknd.house).toBe('primary');
      expect(dadWknd.summaryLabel).toBe("Dad's Weekend");

      // Saturday Oct 17: Mom's weekend
      const momWknd = getCustodyDayDetails('2026-10-17', nonTraditionalSchedule);
      expect(momWknd.isSplitDay).toBe(false);
      expect(momWknd.isWeekend).toBe(true);
      expect(momWknd.house).toBe('secondary');
      expect(momWknd.summaryLabel).toBe("Mom's Weekend");
    });

    it('preserves holiday notes in day details', () => {
      const details = getCustodyDayDetails('2026-10-05', nonTraditionalSchedule);
      expect(details.holidayNote).toBe('Holidays working out mutually as they arise.');
    });

    it('calculates overnights and split daytime visits correctly over 14 days', () => {
      const metrics = calculateOvernights('2026-10-05', '2026-10-18', nonTraditionalSchedule);
      expect(metrics.total).toBe(14);
      expect(metrics.primary).toBe(11);   // 11 Dad overnights (Primary)
      expect(metrics.secondary).toBe(3);  // 3 Mom overnights (Secondary - weekend 2)
      expect(metrics.splitDaysCount).toBe(9); // 4 in W1 + 1 Fri W1 + 4 in W2
      expect(metrics.secondaryAfterSchoolVisits).toBe(9); // Mom after-school on all split days
    });

    it('saves and loads custom custody configuration without data loss', () => {
      saveCustodySchedule(nonTraditionalSchedule);
      const loaded = loadCustodySchedule();

      expect(loaded.pattern).toBe('split_day_alternating_weekends');
      expect(loaded.customConfig?.afterSchoolEndTime).toBe('19:30');
      expect(loaded.customConfig?.holidayPolicy).toBe('working_out');
      expect(loaded.customConfig?.morningSchoolParent).toBe('primary');
    });
  });

  describe('rule of first choice / right of first refusal', () => {
    it('provides sensible default parameters for first choice policy', () => {
      expect(DEFAULT_FIRST_CHOICE_CONFIG.enabled).toBe(true);
      expect(DEFAULT_FIRST_CHOICE_CONFIG.triggerHours).toBe(4);
      expect(DEFAULT_FIRST_CHOICE_CONFIG.appliesToOvernight).toBe(true);
      expect(DEFAULT_FIRST_CHOICE_CONFIG.responseWindowHours).toBe(4);
      expect(DEFAULT_FIRST_CHOICE_CONFIG.transportation).toBe('flexible');
      expect(DEFAULT_FIRST_CHOICE_CONFIG.allowGrandparentsOrFamily).toBe(true);
      expect(DEFAULT_FIRST_CHOICE_CONFIG.notes).toContain('Before hiring a third-party babysitter');
    });

    it('retrieves first choice configuration via getFirstChoiceConfig', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
      };
      const config = getFirstChoiceConfig(schedule);
      expect(config.enabled).toBe(true);
      expect(config.triggerHours).toBe(4);

      // Custom override
      const customSchedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        firstChoicePolicy: {
          enabled: true,
          triggerHours: 6,
          appliesToOvernight: false,
          responseWindowHours: 12,
          transportation: 'caring_parent_picks_up',
          allowGrandparentsOrFamily: false,
          notes: 'Emergency exception only.',
        },
      };
      const customConfig = getFirstChoiceConfig(customSchedule);
      expect(customConfig.triggerHours).toBe(6);
      expect(customConfig.responseWindowHours).toBe(12);
      expect(customConfig.transportation).toBe('caring_parent_picks_up');
      expect(customConfig.allowGrandparentsOrFamily).toBe(false);
    });

    it('persists and restores custom first choice parameters across schedule save/load', () => {
      const scheduleWithROFR: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        firstChoicePolicy: {
          enabled: true,
          triggerHours: 2,
          appliesToOvernight: true,
          responseWindowHours: 2,
          transportation: 'offering_parent_drops_off',
          allowGrandparentsOrFamily: true,
          notes: 'Call cell phone first.',
        },
      };

      saveCustodySchedule(scheduleWithROFR);
      const loaded = loadCustodySchedule();

      expect(loaded.firstChoicePolicy?.triggerHours).toBe(2);
      expect(loaded.firstChoicePolicy?.responseWindowHours).toBe(2);
      expect(loaded.firstChoicePolicy?.transportation).toBe('offering_parent_drops_off');
      expect(loaded.firstChoicePolicy?.notes).toBe('Call cell phone first.');
    });

    it('creates swap request flagged as a Rule of First Choice childcare offer', () => {
      const res = createCustodySwap({
        childName: 'Emma',
        requesterId: 'user-dad',
        requesterName: 'Dad',
        targetHouse: 'secondary',
        currentDate: '2026-10-25',
        reason: 'Work meeting 1pm to 6pm — offering care before sitter',
        isFirstChoice: true,
        firstChoiceHours: 5,
      });

      expect(res.ok).toBe(true);
      expect(res.swap?.isFirstChoice).toBe(true);
      expect(res.swap?.firstChoiceHours).toBe(5);
      expect(res.swap?.reason).toContain('offering care before sitter');

      // Verify loaded swaps preserve isFirstChoice
      const loadedSwaps = loadCustodySwaps();
      const match = loadedSwaps.find((s) => s.id === res.swap?.id);
      expect(match?.isFirstChoice).toBe(true);
      expect(match?.firstChoiceHours).toBe(5);
    });
  });

  describe('uncovered branches', () => {
    it('rejects impossible calendar dates in parseDateToDays', () => {
      expect(parseDateToDays('2026-13-01')).toBeNaN();
      expect(parseDateToDays('2026-01-32')).toBeNaN();
      expect(parseDateToDays('2026-00-10')).toBeNaN();
      expect(parseDateToDays('2026-10-05')).toBe(Math.floor(Date.UTC(2026, 9, 5) / 86400000));
    });

    it('resolves the custom pattern through getHouseForDate, alternating weekends', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'custom',
        startDate: '2026-01-05', // Monday
      };
      // Weekday overnight stays with the bedtime parent (primary/Dad).
      expect(getHouseForDate('2026-01-07', schedule)).toBe('primary');
      // First weekend on/after the anchor belongs to the first-weekend parent.
      expect(getHouseForDate('2026-01-10', schedule)).toBe('primary');
      // The following weekend alternates to the other parent.
      expect(getHouseForDate('2026-01-17', schedule)).toBe('secondary');
    });

    it('falls back to the bedtime parent when the custom pattern has no valid anchor', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'custom',
        startDate: 'not-a-date',
        customConfig: { ...DEFAULT_NON_TRADITIONAL_CONFIG, bedtimeOvernightParent: 'secondary' },
      };
      expect(resolveCustomPatternHouse('2026-01-07', schedule)).toBe('secondary');
      expect(getHouseForDate('2026-01-07', schedule)).toBe('secondary');
    });

    it('applies the latest approved swap in day details and flips the house on the makeup date', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'alternating_weeks',
        startDate: '2026-10-05',
      };
      const base: CustodySwapRequest = {
        id: 'swap-1',
        childName: 'Emma',
        requesterId: 'user-dad',
        requesterName: 'Dad',
        targetHouse: 'secondary',
        currentDate: '2026-10-06',
        makeupDate: '2026-10-13',
        status: 'approved',
        createdAt: 1000,
        resolvedAt: 2000,
      };
      // An older resolution for the same day said primary — the latest wins.
      const older: CustodySwapRequest = { ...base, id: 'swap-0', targetHouse: 'primary', createdAt: 500, resolvedAt: 1000 };
      const swaps = [older, base];

      const details = getCustodyDayDetails('2026-10-06', schedule, swaps, 'Emma');
      expect(details.hasSwap).toBe(true);
      expect(details.house).toBe('secondary');
      expect(details.summaryLabel).toContain('Swap');

      // Makeup date returns the child to the opposite house.
      const makeup = getCustodyDayDetails('2026-10-13', schedule, swaps, 'Emma');
      expect(makeup.hasSwap).toBe(true);
      expect(makeup.house).toBe('primary');

      // Another child's day is untouched by Emma's swap.
      const leo = getCustodyDayDetails('2026-10-06', schedule, swaps, 'Leo');
      expect(leo.hasSwap).toBe(false);
      expect(leo.house).toBe('primary');
    });

    it('returns an empty breakdown for an invalid or reversed overnight range', () => {
      const schedule: CustodySchedule = { ...DEFAULT_CUSTODY_SCHEDULE, pattern: 'alternating_weeks', startDate: '2026-10-05' };
      expect(calculateOvernights('junk', '2026-01-02', schedule)).toEqual({
        primary: 0, secondary: 0, total: 0, primaryPercent: 50, secondaryPercent: 50,
        splitDaysCount: 0, secondaryAfterSchoolVisits: 0, primaryAfterSchoolVisits: 0,
      });
      expect(calculateOvernights('2026-01-10', '2026-01-05', schedule).total).toBe(0);
    });

    it('counts primary after-school visits when the primary parent covers after-school', () => {
      const schedule: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        pattern: 'split_day_alternating_weekends',
        startDate: '2026-10-05',
        customConfig: { ...DEFAULT_NON_TRADITIONAL_CONFIG, afterSchoolParent: 'primary' },
      };
      // Mon-Thu 2026-10-05..08 are all split weekdays.
      const result = calculateOvernights('2026-10-05', '2026-10-08', schedule);
      expect(result.splitDaysCount).toBe(4);
      expect(result.primaryAfterSchoolVisits).toBe(4);
      expect(result.secondaryAfterSchoolVisits).toBe(0);
    });

    it('self-heals an inverted stored schedule and backfills the first-choice policy', () => {
      const customPolicy: RightOfFirstChoiceConfig = { ...DEFAULT_FIRST_CHOICE_CONFIG, triggerHours: 8 };
      const stored: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        firstChoicePolicy: undefined as unknown as RightOfFirstChoiceConfig,
        primaryParentName: 'Mom',
        secondaryParentName: 'Dad',
        customConfig: {
          ...DEFAULT_NON_TRADITIONAL_CONFIG,
          morningSchoolParent: 'secondary',
          bedtimeOvernightParent: 'secondary',
          firstChoicePolicy: customPolicy,
        },
      };
      mockLocalStorage.setItem(KEYS.custodySchedule, JSON.stringify(stored));

      const loaded = loadCustodySchedule();
      expect(loaded.primaryParentName).toBe('Dad');
      expect(loaded.secondaryParentName).toBe('Mom');
      expect(loaded.primaryHouseName).toBe("Dad's House");
      expect(loaded.secondaryHouseName).toBe("Mom's House");
      expect(loaded.customConfig?.morningSchoolParent).toBe('primary');
      expect(loaded.customConfig?.bedtimeOvernightParent).toBe('primary');
      expect(loaded.customConfig?.afterSchoolParent).toBe('secondary');
      expect(loaded.customConfig?.firstWeekendParent).toBe('primary');
      expect(loaded.firstChoicePolicy).toEqual(customPolicy);

      // The migration is persisted, so a second load returns the healed schedule.
      expect(loadCustodySchedule().primaryParentName).toBe('Dad');
    });

    it('keeps an existing first-choice policy instead of backfilling', () => {
      const stored: CustodySchedule = {
        ...DEFAULT_CUSTODY_SCHEDULE,
        firstChoicePolicy: { ...DEFAULT_FIRST_CHOICE_CONFIG, triggerHours: 2 },
      };
      mockLocalStorage.setItem(KEYS.custodySchedule, JSON.stringify(stored));
      expect(loadCustodySchedule().firstChoicePolicy?.triggerHours).toBe(2);
    });
  });
});
