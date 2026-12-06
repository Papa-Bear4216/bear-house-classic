// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HealthHub, { MedsTab } from './HealthHub';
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

describe('ApptTab (via shell)', () => {
  it('lists upcoming and past appointments and adds one', async () => {
    // Freeze the clock: HealthHub labels an appointment with
    // Math.round((date - Date.now()) / day), so a hard-coded '2d away'
    // flips to '3d away' depending on the time of day the test runs.
    // Freeze Date.now() at noon UTC and derive the expected label from
    // the same frozen instant, so the assertion holds on any run date.
    const frozenNow = new Date('2026-12-06T12:00:00.000Z').getTime();
    vi.spyOn(Date, 'now').mockReturnValue(frozenNow);
    const future = new Date(frozenNow + 3 * 86400000).toISOString().slice(0, 10);
    const past = new Date(frozenNow - 10 * 86400000).toISOString().slice(0, 10);
    const daysUntil = Math.round((new Date(future).getTime() - frozenNow) / 86400000);
    const label = daysUntil === 0 ? 'Today!' : daysUntil === 1 ? 'Tomorrow' : `${daysUntil}d away`;
    localStorage.setItem('familyos_appointments', JSON.stringify([
      { id: 'a1', person: 'Abriana', type: 'Dentist', doctor: 'Dr. Smith', date: future, notes: '', createdAt: 1 },
      { id: 'a2', person: 'Michael', type: 'Doctor', doctor: '', date: past, notes: '', createdAt: 2 },
    ]));
    await renderEl(h, createElement(HealthHub));
    await click(buttonByText(h.host, 'Appointments'));
    expect(h.host.textContent).toContain('1 upcoming');
    expect(h.host.textContent).toContain('Dentist');
    expect(h.host.textContent).toContain(label);
    expect(h.host.textContent).toContain('Past');
    await click(buttonByText(h.host, 'Add Appt'));
    const dateInput = h.host.querySelector('input[type="date"]') as HTMLInputElement;
    await typeInto(dateInput, future);
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('2 upcoming');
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
