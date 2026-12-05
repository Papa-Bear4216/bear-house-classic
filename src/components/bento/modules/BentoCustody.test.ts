// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BentoCustodyPreview, BentoCustodyExpanded } from './BentoCustody';
import { buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  schedule: {
    pattern: 'week_on_week_off',
    primaryParentName: 'Michael',
    secondaryParentName: 'Gwen',
    transitionTime: '6:00 PM',
    firstChoicePolicy: { enabled: true, triggerHours: 4 },
  } as any,
  swaps: [] as any[],
  dayDetails: { isSplitDay: false, summaryLabel: 'With Michael tonight' } as any,
}));

vi.mock('@/lib/custody', () => ({
  loadCustodySchedule: () => deps.schedule,
  loadCustodySwaps: () => deps.swaps,
  getCustodyDayDetails: () => deps.dayDetails,
  formatLocalDateKey: (d: Date) => d.toISOString().slice(0, 10),
}));
vi.mock('@/components/familyos/sections/CustodyCalendar', () => ({
  default: () => createElement('div', null, 'Custody calendar stub'),
}));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.schedule = {
    pattern: 'week_on_week_off',
    primaryParentName: 'Michael',
    secondaryParentName: 'Gwen',
    transitionTime: '6:00 PM',
    firstChoicePolicy: { enabled: true, triggerHours: 4 },
  };
  deps.swaps = [];
  deps.dayDetails = { isSplitDay: false, summaryLabel: 'With Michael tonight' };
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('BentoCustodyPreview', () => {
  it('shows today and tonight with the transition time and ROFR policy', async () => {
    await renderEl(h, createElement(BentoCustodyPreview));
    expect(h.host.textContent).toContain('Today & Tonight');
    expect(h.host.textContent).toContain('With Michael tonight');
    expect(h.host.textContent).toContain('Transition time: 6:00 PM');
    expect(h.host.textContent).toContain('First Choice (ROFR)');
    expect(h.host.textContent).toContain('4h+ / Overnight');
    expect(h.host.textContent).toContain('Holidays');
    expect(h.host.textContent).toContain('Working out mutually');
  });

  it('shows a split-day routine with handoff details', async () => {
    deps.dayDetails = {
      isSplitDay: true,
      summaryLabel: 'Split day',
      afterSchoolHandoff: { endTime: '19:30' },
    };
    await renderEl(h, createElement(BentoCustodyPreview));
    expect(h.host.textContent).toContain('Today (Split Routine)');
    expect(h.host.textContent).toContain('Michael (School & Bed) · Gwen (After-School)');
    expect(h.host.textContent).toContain('Handoff at 19:30 back to Michael');
  });

  it('badges pending swaps', async () => {
    deps.swaps = [
      { id: 's1', status: 'pending' },
      { id: 's2', status: 'pending' },
      { id: 's3', status: 'approved' },
    ];
    await renderEl(h, createElement(BentoCustodyPreview));
    expect(h.host.textContent).toContain('2 swap pending');
  });

  it('shows ROFR as disabled when the policy is off', async () => {
    deps.schedule = { ...deps.schedule, firstChoicePolicy: { enabled: false, triggerHours: 4 } };
    await renderEl(h, createElement(BentoCustodyPreview));
    expect(h.host.textContent).toContain('Disabled');
  });

  it('refreshes when custody data changes', async () => {
    await renderEl(h, createElement(BentoCustodyPreview));
    expect(h.host.textContent).toContain('With Michael tonight');
    deps.dayDetails = { isSplitDay: false, summaryLabel: 'With Gwen tonight' };
    deps.schedule = { ...deps.schedule, pattern: 'custom' };
    await act(async () => {
      window.dispatchEvent(new Event('familyos:sync-updated'));
    });
    expect(h.host.textContent).toContain('With Gwen tonight');
  });
});

describe('BentoCustodyExpanded', () => {
  it('renders the custody calendar', async () => {
    await renderEl(h, createElement(BentoCustodyExpanded));
    expect(h.host.textContent).toContain('Custody calendar stub');
  });
});
