// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HealthHub, { MedsTab, daysUntilLocal } from './HealthHub';
import {
  buttonByText, click, renderEl, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  medsEnabled: true,
}));

const MEMBERS = [
  { id: 'u1', name: 'Michael', role: 'admin' },
  { id: 'k1', name: 'Abriana', role: 'child' },
  { id: 'k2', name: 'Julia', role: 'child' },
  { id: 'p1', name: 'Lucy', role: 'pet' },
];

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({ currentUser: MEMBERS[0], currentRole: deps.role, householdMembers: MEMBERS }),
}));
vi.mock('@/lib/featureFlags', () => ({ useFeatureFlag: (key: string) => (key === 'med_tracker' ? deps.medsEnabled : false) }));
vi.mock('@/lib/sync', () => ({ onSyncUpdate: () => () => {} }));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.medsEnabled = true;
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('HealthHub shell', () => {
  it('opens on Medications when enabled and shows the pet tab', async () => {
    await renderEl(h, createElement(HealthHub));
    expect(h.host.textContent).toContain('Health Hub');
    expect(h.host.textContent).toContain('Medications');
    expect(h.host.textContent).toContain('Appointments');
    expect(h.host.textContent).toContain('Lucy');
    expect(h.host.textContent).toContain('No medications tracked.');
  });

  it('falls back to Appointments when the med tracker flag is off', async () => {
    deps.medsEnabled = false;
    await renderEl(h, createElement(HealthHub));
    expect(h.host.textContent).not.toContain('Medications');
    expect(h.host.textContent).toContain('No appointments yet.');
  });

  it('switches to the pet tab and shows Lucy history', async () => {
    localStorage.setItem('familyos_lucy', JSON.stringify([
      { id: 'l1', type: 'flea', date: '2026-11-15', notes: 'Applied', nextDue: '2026-12-15', createdAt: 1 },
      { id: 'l2', type: 'heartworm', date: '2026-11-01', notes: '', createdAt: 2 },
    ]));
    await renderEl(h, createElement(HealthHub));
    await click(buttonByText(h.host, 'Lucy'));
    expect(h.host.textContent).toContain('Last flea: 2026-11-15 · Next: 2026-12-15');
    expect(h.host.textContent).toContain('Last heartworm: 2026-11-01');
    expect(h.host.textContent).toContain('Flea Med');
    expect(h.host.textContent).toContain('Heartworm Med');
  });

  it('logs a Lucy entry through the form', async () => {
    await renderEl(h, createElement(HealthHub));
    await click(buttonByText(h.host, 'Lucy'));
    await click(buttonByText(h.host, 'Log'));
    const dateInput = h.host.querySelector('input[type="date"]') as HTMLInputElement;
    await typeInto(dateInput, '2026-12-05');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('Vet Visit');
    expect(h.host.textContent).toContain('2026-12-05');
  });
});

describe('MedsTab', () => {
  it('lists medications with refill warnings and logs a dose', async () => {
    const soon = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    localStorage.setItem('familyos_medications', JSON.stringify([
      { id: 'm1', person: 'Abriana', name: 'Metformin', dosage: '500mg', frequency: 'Daily', nextRefill: soon, notes: 'With food', createdAt: 1 },
    ]));
    await renderEl(h, createElement(MedsTab, { isAdm: true, people: ['Michael', 'Abriana'] }));
    expect(h.host.textContent).toContain('Metformin');
    expect(h.host.textContent).toContain('500mg · Daily');
    expect(h.host.textContent).toContain('Refill due:');
    expect(h.host.textContent).toContain('(soon!)');
    expect(h.host.textContent).toContain('No doses recorded yet');
    await click(buttonByText(h.host, 'Log Dose'));
    expect(h.host.textContent).toContain('Log Dose Given: Metformin for Abriana');
    await click(buttonByText(h.host, 'Confirm Dose Given'));
    expect(h.host.textContent).toContain('Last dose:');
    expect(h.host.textContent).toContain('Recent Dosing History (Both Co-Parents)');
    expect(h.host.textContent).toContain('given by Michael');
  });

  it('adds a medication and deletes it as admin', async () => {
    await renderEl(h, createElement(MedsTab, { isAdm: true, people: ['Michael', 'Abriana'] }));
    expect(h.host.textContent).toContain('No medications tracked.');
    await click(buttonByText(h.host, 'Add Med'));
    await typeInto(h.host.querySelector('input[placeholder="e.g. Metformin"]') as HTMLInputElement, 'Vitamin D');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('Vitamin D');
    // Delete via the trash button in the med card.
    const card = Array.from(h.host.querySelectorAll('div')).find((d) => d.textContent?.includes('Vitamin D') && d.querySelector('button'));
    expect(card).toBeTruthy();
    const trash = h.host.querySelectorAll('button');
    expect(trash.length).toBeGreaterThan(0);
    // The med card's delete button is the last button in the card row.
    const medRow = Array.from(h.host.querySelectorAll('.space-y-2 > div')).find((d) => d.textContent?.includes('Vitamin D'));
    await click(medRow?.querySelectorAll('button')[1] || medRow?.querySelector('button'));
    expect(h.host.textContent).toContain('No medications tracked.');
  });

  it('warns on a double dose and respects a declined confirm', async () => {
    const confirm = vi.fn((_msg: string) => false);
    vi.stubGlobal('confirm', confirm);
    const now = Date.now();
    localStorage.setItem('familyos_medications', JSON.stringify([
      { id: 'm1', person: 'Abriana', name: 'Metformin', dosage: '500mg', frequency: 'Daily', nextRefill: '', notes: '', createdAt: 1 },
    ]));
    localStorage.setItem('familyos_med_doses', JSON.stringify([
      { id: 'd1', medicationId: 'm1', medicationName: 'Metformin', person: 'Abriana', dosage: '500mg', givenBy: 'Michael', timestamp: now - 10 * 60000 },
    ]));
    await renderEl(h, createElement(MedsTab, { isAdm: true, people: ['Michael', 'Abriana'] }));
    await click(buttonByText(h.host, 'Log Dose'));
    await click(buttonByText(h.host, 'Confirm Dose Given'));
    expect(confirm).toHaveBeenCalledOnce();
    expect(confirm.mock.calls[0][0]).toContain('already recorded a dose');
    // Declined: no second dose recorded.
    const doses = JSON.parse(localStorage.getItem('familyos_med_doses') || '[]');
    expect(doses).toHaveLength(1);
    confirm.mockReturnValue(true);
    await click(buttonByText(h.host, 'Log Dose'));
    await click(buttonByText(h.host, 'Confirm Dose Given'));
    const doses2 = JSON.parse(localStorage.getItem('familyos_med_doses') || '[]');
    expect(doses2).toHaveLength(2);
  });

  it('filters by person', async () => {
    localStorage.setItem('familyos_medications', JSON.stringify([
      { id: 'm1', person: 'Abriana', name: 'Med A', dosage: '1', frequency: 'Daily', nextRefill: '', notes: '', createdAt: 1 },
      { id: 'm2', person: 'Michael', name: 'Med B', dosage: '2', frequency: 'Daily', nextRefill: '', notes: '', createdAt: 2 },
    ]));
    await renderEl(h, createElement(MedsTab, { isAdm: false, people: ['Michael', 'Abriana'] }));
    await click(buttonByText(h.host, 'Michael'));
    expect(h.host.textContent).toContain('Med B');
    expect(h.host.textContent).not.toContain('Med A');
  });
});

describe('daysUntilLocal', () => {
  const realTZ = process.env.TZ;
  afterEach(() => {
    if (realTZ === undefined) delete process.env.TZ; else process.env.TZ = realTZ;
  });

  it('counts calendar days in UTC', () => {
    process.env.TZ = 'UTC';
    const now = Date.parse('2026-12-06T12:00:00Z');
    expect(daysUntilLocal('2026-12-06', now)).toBe(0);
    expect(daysUntilLocal('2026-12-07', now)).toBe(1);
    expect(daysUntilLocal('2026-12-09', now)).toBe(3);
    expect(daysUntilLocal('2026-12-05', now)).toBe(-1);
  });

  it('counts calendar days in local time on a US Central evening', () => {
    // 7 pm Dec 6 in Chicago is already 01:00 Dec 7 in UTC.
    process.env.TZ = 'America/Chicago';
    const now = Date.parse('2026-12-07T01:00:00Z');
    expect(daysUntilLocal('2026-12-06', now)).toBe(0);
    expect(daysUntilLocal('2026-12-07', now)).toBe(1);
    expect(daysUntilLocal('2026-12-09', now)).toBe(3);
    expect(daysUntilLocal('2026-12-05', now)).toBe(-1);
  });

  it('is not thrown off by a DST change', () => {
    // US DST ends 2026-11-01, so that local day has 25 hours.
    process.env.TZ = 'America/Chicago';
    const now = Date.parse('2026-10-31T23:00:00Z'); // 6 pm Oct 31 local
    expect(daysUntilLocal('2026-11-02', now)).toBe(2);
  });
});

describe('ApptTab (via shell)', () => {
  const realTZ = process.env.TZ;
  afterEach(() => {
    vi.useRealTimers();
    if (realTZ === undefined) delete process.env.TZ; else process.env.TZ = realTZ;
  });

  it('lists upcoming and past appointments by local calendar day and adds one', async () => {
    // Freeze the whole Date object (Date.now() and new Date()) at 7 pm on
    // Dec 6 in US Central time, which is 01:00 Dec 7 in UTC. The old
    // UTC-based maths put today's appointment under "Past" at this hour.
    process.env.TZ = 'America/Chicago';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-07T01:00:00.000Z'));
    localStorage.setItem('familyos_appointments', JSON.stringify([
      { id: 'a1', person: 'Abriana', type: 'Dentist', doctor: 'Dr. Smith', date: '2026-12-09', notes: '', createdAt: 1 },
      { id: 'a2', person: 'Michael', type: 'Doctor', doctor: '', date: '2026-11-26', notes: '', createdAt: 2 },
      { id: 'a3', person: 'Julia', type: 'Checkup', doctor: '', date: '2026-12-06', notes: '', createdAt: 3 },
      { id: 'a4', person: 'Michael', type: 'Eye exam', doctor: '', date: '2026-12-07', notes: '', createdAt: 4 },
    ]));
    await renderEl(h, createElement(HealthHub));
    await click(buttonByText(h.host, 'Appointments'));
    expect(h.host.textContent).toContain('3 upcoming');
    expect(h.host.textContent).toContain('2026-12-09 · 3d away');
    expect(h.host.textContent).toContain('2026-12-06 · Today!');
    expect(h.host.textContent).toContain('2026-12-07 · Tomorrow');
    expect(h.host.textContent).toContain('Past');
    expect(h.host.textContent).toContain('Michael · Doctor');
    await click(buttonByText(h.host, 'Add Appt'));
    const dateInput = h.host.querySelector('input[type="date"]') as HTMLInputElement;
    await typeInto(dateInput, '2026-12-20');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('4 upcoming');
  });

  it('shows the empty state and requires a date', async () => {
    await renderEl(h, createElement(HealthHub));
    await click(buttonByText(h.host, 'Appointments'));
    expect(h.host.textContent).toContain('No appointments yet.');
    await click(buttonByText(h.host, 'Add Appt'));
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('No appointments yet.');
  });
});
