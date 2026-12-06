// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import CarMaintenance, { CARS_STORAGE_KEY } from './CarMaintenance';
import {
  buttonByText, click, renderEl, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({ role: 'admin' as string | null, log: vi.fn() }));

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({ currentUser: { id: 'u1', name: 'Michael' }, currentRole: deps.role, householdMembers: [] }),
}));
vi.mock('@/lib/sync', () => ({ onSyncUpdate: () => () => {} }));
vi.mock('@/lib/householdActivity', () => ({ logActivity: deps.log }));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function seedCars() {
  localStorage.setItem(CARS_STORAGE_KEY, JSON.stringify([
    {
      id: 'car1', name: 'The Truck', year: '1997', make: 'Chevy', model: 'C/K 1500',
      entries: [
        { id: 'e1', type: 'Oil Change', date: '2026-11-01', mileage: '182000', notes: 'Synthetic', createdAt: 1, nextDueDate: '2027-02-01' },
        { id: 'e2', type: 'Tire Rotation', date: '2026-10-15', mileage: '181000', notes: '', createdAt: 2 },
      ],
      createdAt: 1,
    },
    { id: 'car2', name: 'The Van', year: '2012', make: 'Ford', model: 'E-250', entries: [], createdAt: 2 },
  ]));
}

describe('CarMaintenance', () => {
  it('shows the empty state when no cars exist', async () => {
    await renderEl(h, createElement(CarMaintenance));
    expect(h.host.textContent).toContain('Car Maintenance');
    expect(h.host.textContent).toContain('No cars yet. Add one to start logging maintenance.');
  });

  it('lists cars with record counts and the last oil change', async () => {
    seedCars();
    await renderEl(h, createElement(CarMaintenance));
    expect(h.host.textContent).toContain('The Truck');
    expect(h.host.textContent).toContain('1997 Chevy C/K 1500 · 2 records');
    expect(h.host.textContent).toContain('Last oil change: 2026-11-01 @ 182000 mi');
    expect(h.host.textContent).toContain('The Van');
  });

  it('adds a car through the form and expands it', async () => {
    await renderEl(h, createElement(CarMaintenance));
    await click(buttonByText(h.host, 'Add Car'));
    await typeInto(h.host.querySelector('input[placeholder="Car nickname"]') as HTMLInputElement, 'The Traverse');
    await typeInto(h.host.querySelector('input[placeholder="2022"]') as HTMLInputElement, '2012');
    await typeInto(h.host.querySelector('input[placeholder="Toyota"]') as HTMLInputElement, 'Chevy');
    await typeInto(h.host.querySelector('input[placeholder="Tacoma"]') as HTMLInputElement, 'Traverse');
    await click(buttonByText(h.host, 'Add Car', 1));
    expect(h.host.textContent).toContain('The Traverse');
    expect(h.host.textContent).toContain('2012 Chevy Traverse · 0 records');
    expect(h.host.textContent).toContain('Maintenance History');
    const stored = JSON.parse(localStorage.getItem(CARS_STORAGE_KEY) || '[]');
    expect(stored).toHaveLength(1);
  });

  it('refuses to add a car without a nickname', async () => {
    await renderEl(h, createElement(CarMaintenance));
    await click(buttonByText(h.host, 'Add Car'));
    await click(buttonByText(h.host, 'Add Car', 1));
    // The form stays open and nothing was persisted.
    expect(h.host.textContent).toContain('Nickname');
    expect(localStorage.getItem(CARS_STORAGE_KEY)).toBeNull();
  });

  it('expands a car, shows its history and logs a service entry', async () => {
    seedCars();
    await renderEl(h, createElement(CarMaintenance));
    await click(h.host.querySelector('button[aria-label="The Truck"]'));
    expect(h.host.textContent).toContain('Maintenance History');
    expect(h.host.textContent).toContain('Oil Change');
    expect(h.host.textContent).toContain('Next due: 2027-02-01');
    await click(buttonByText(h.host, 'Log Service'));
    const dateInput = h.host.querySelector('input[type="date"]') as HTMLInputElement;
    await typeInto(dateInput, '2026-12-05');
    await typeInto(h.host.querySelector('input[placeholder="e.g. 45000"]') as HTMLInputElement, '183000');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('183000 mi');
    expect(deps.log).toHaveBeenCalledWith('Michael', 'logged Oil Change for The Truck');
    // Collapse again.
    await click(h.host.querySelector('button[aria-label="The Truck"]'));
    expect(h.host.textContent).not.toContain('Maintenance History');
  });

  it('deletes an entry and a car as admin, and hides delete controls for non-admins', async () => {
    seedCars();
    await renderEl(h, createElement(CarMaintenance));
    await click(h.host.querySelector('button[aria-label="The Truck"]'));
    const entries = Array.from(h.host.querySelectorAll('.space-y-2 > div'));
    const tireRow = entries.find((d) => d.textContent?.includes('Tire Rotation'));
    await click(tireRow?.querySelector('button'));
    expect(h.host.textContent).not.toContain('Tire Rotation');
    expect(h.host.textContent).toContain('Oil Change');
    // Delete the car itself: the trash button in the car's header row.
    const header = h.host.querySelector('button[aria-label="The Truck"]')?.closest('div.relative');
    const headerTrash = header?.querySelectorAll('button')[1];
    await click(headerTrash);
    expect(h.host.textContent).not.toContain('The Truck');
    expect(h.host.textContent).toContain('The Van');

    deps.role = 'member';
    await renderEl(h, createElement(CarMaintenance));
    expect(h.host.innerHTML).not.toContain('lucide-trash2');
  });
});
