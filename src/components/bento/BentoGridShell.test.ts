// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BentoGridShell } from './BentoGridShell';
import { BentoGridProvider } from './BentoGridContext';
import {
  buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  custodyEnabled: false,
}));

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: { id: 'u1', name: 'Michael', color: 'indigo' },
    currentRole: deps.role,
    householdMembers: [
      { id: 'u1', name: 'Michael', role: 'admin' },
      { id: 'k1', name: 'Abriana', role: 'child' },
    ],
    householdId: 'house-1',
    subscriptionStatus: 'active',
    bypassBilling: false,
  }),
}));
vi.mock('@/lib/featureFlags', () => ({ useFeatureFlag: (key: string) => (key === 'custody_calendar' ? deps.custodyEnabled : false) }));
vi.mock('@/lib/custody', () => ({
  loadCustodySchedule: () => ({
    pattern: 'week_on_week_off', primaryParentName: 'Michael', secondaryParentName: 'Gwen',
    transitionTime: '6:00 PM', firstChoicePolicy: { enabled: true, triggerHours: 4 },
  }),
  loadCustodySwaps: () => [{ id: 's1', status: 'pending' }],
  getCustodyDayDetails: () => ({ isSplitDay: false, summaryLabel: 'With Michael tonight' }),
  formatLocalDateKey: (d: Date) => d.toISOString().slice(0, 10),
}));
vi.mock('@/components/familyos/sections/CustodyCalendar', () => ({ default: () => createElement('div', null, 'Custody calendar stub') }));

let h: Harness;

function seed() {
  localStorage.setItem('household_tasks', JSON.stringify([
    { id: 't1', text: 'Take out trash', person: 'Michael', priority: 'High', dueDate: Date.now() - 86400000, completed: false, createdAt: 1 },
    { id: 't2', text: 'Mop floors', person: 'Julia', priority: 'Low', dueDate: Date.now() + 7 * 86400000, completed: false, createdAt: 2 },
    { id: 't3', text: 'Done chore', person: 'Michael', priority: 'Low', completed: true, createdAt: 3 },
  ]));
  localStorage.setItem('family_promises', JSON.stringify([
    { id: 'p1', text: 'Movie night', person: 'Abriana', completed: false },
    { id: 'p2', text: 'Old promise', person: 'Michael', completed: true },
  ]));
  localStorage.setItem('familyos_shopping', JSON.stringify([
    { id: 's1', name: 'Milk', bought: false },
    { id: 's2', name: 'Bread', bought: false },
    { id: 's3', name: 'Eggs', bought: true },
  ]));
  localStorage.setItem('familyos_bills', JSON.stringify([
    { id: 'b1', name: 'Electric', amount: 25.5, paid: false, dueDate: '2026-12-10' },
    { id: 'b2', name: 'Water', amount: 20, paid: false, dueDate: '2026-12-12' },
    { id: 'b3', name: 'Internet', amount: 80, paid: true },
  ]));
  localStorage.setItem('quality_activities', JSON.stringify([
    { id: 'a1', name: 'Park day', person: 'Abriana', scheduledAt: Date.now() + 86400000, completed: false },
    { id: 'a2', name: 'Old event', person: 'Michael', scheduledAt: Date.now() - 86400000, completed: false },
  ]));
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.custodyEnabled = false;
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function renderShell() {
  return renderEl(h, createElement(BentoGridProvider, null, createElement(BentoGridShell)));
}

describe('BentoGridShell', () => {
  it('renders the main cards with live stats from storage', async () => {
    seed();
    await renderShell();
    expect(h.host.textContent).toContain('Chores & Household Focus');
    expect(h.host.textContent).toContain('1 Overdue');
    expect(h.host.textContent).toContain('Take out trash');
    expect(h.host.textContent).toContain('Schedule & Run of Show');
    expect(h.host.textContent).toContain('Park day');
    expect(h.host.textContent).toContain('1 upcoming');
    expect(h.host.textContent).toContain('Hermes Copilot AI');
    expect(h.host.textContent).toContain('Kitchen & Groceries');
    expect(h.host.textContent).toContain('2 to buy');
    expect(h.host.textContent).toContain('Milk, Bread');
    expect(h.host.textContent).toContain('Kids Zone & Monster Den');
    expect(h.host.textContent).toContain('2 members in squad');
    expect(h.host.textContent).toContain('1 active commitments');
    expect(h.host.textContent).toContain('Finance & Bill Tracker');
    expect(h.host.textContent).toContain('$45.50');
    expect(h.host.textContent).toContain('2 due');
    expect(h.host.textContent).toContain('Family OS Directory & Navigation');
    expect(h.host.textContent).toContain('HotMessExpress');
    expect(h.host.textContent).toContain('v2.1.0');
  });

  it('counts unpurchased shopping rows the same way the shopping tabs do', async () => {
    localStorage.setItem('familyos_shopping', JSON.stringify([
      { id: 's1', name: 'TEST gemini check', category: 'General', completed: false },
      { id: 's2', name: 'Milk', category: 'Groceries', completed: false },
      { id: 's3', name: 'Eggs', category: 'Groceries', completed: true },
      { id: 's4', name: 'Soap', category: 'Personal', bought: false },
      { id: 's5', name: 'Gone', category: 'Other', deletedAt: 1, completed: false },
    ]));
    await renderShell();
    expect(h.host.textContent).toContain('3 to buy');
    expect(h.host.textContent).toContain('TEST gemini check, Milk, Soap');
  });

  it('celebrates when all chores are complete and the pantry is stocked', async () => {
    await renderShell();
    expect(h.host.textContent).toContain('All chores complete! Enjoy your day.');
    expect(h.host.textContent).toContain('Pantry stocked');
    expect(h.host.textContent).toContain('All paid');
    expect(h.host.textContent).toContain('Open schedule');
    expect(h.host.textContent).toContain('0 upcoming');
  });

  it('shows the custody card only when the flag is on', async () => {
    seed();
    await renderShell();
    expect(h.host.textContent).not.toContain('Custody & Co-Parenting');
    deps.custodyEnabled = true;
    await renderShell();
    expect(h.host.textContent).toContain('Custody & Co-Parenting');
    expect(h.host.textContent).toContain('With Michael tonight');
    expect(h.host.textContent).toContain('1 swap pending');
  });

  it('hides finance for child roles', async () => {
    seed();
    deps.role = 'child';
    await renderShell();
    expect(h.host.textContent).not.toContain('Finance & Bill Tracker');
    expect(h.host.textContent).toContain('Kids Zone & Monster Den');
  });

  it('expands Hermes chat from the directory and collapses on Escape', async () => {
    seed();
    await renderShell();
    const directoryButtons = Array.from(h.host.querySelectorAll('button')).filter((b) => b.textContent?.includes('Hermes Copilot'));
    expect(directoryButtons.length).toBeGreaterThan(0);
    await click(directoryButtons[0]);
    expect(h.host.textContent).toContain('Triad Fusion Copilot Stream');
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(h.host.textContent).not.toContain('Triad Fusion Copilot Stream');
  });

  it('refreshes stats when storage changes', async () => {
    seed();
    await renderShell();
    expect(h.host.textContent).toContain('1 Overdue');
    localStorage.setItem('household_tasks', JSON.stringify([]));
    await act(async () => {
      window.dispatchEvent(new Event('storage'));
    });
    expect(h.host.textContent).toContain('All chores complete! Enjoy your day.');
  });
});
