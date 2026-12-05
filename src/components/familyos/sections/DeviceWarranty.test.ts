// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import DeviceWarranty, { DEVICES_STORAGE_KEY } from './DeviceWarranty';
import {
  buttonByText, click, renderEl, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({ role: 'admin' as string | null }));

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: { id: 'u1', name: 'Michael' },
    currentRole: deps.role,
    householdMembers: [
      { id: 'u1', name: 'Michael', role: 'admin' },
      { id: 'k1', name: 'Julia', role: 'child' },
    ],
  }),
}));
vi.mock('@/lib/sync', () => ({ onSyncUpdate: () => () => {} }));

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

function futureDate(days: number): string {
  return new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
}
function pastDate(days: number): string {
  return new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
}

function seedDevices() {
  localStorage.setItem(DEVICES_STORAGE_KEY, JSON.stringify([
    {
      id: 'd1', name: "Julia's Galaxy Tab", category: 'Tablet', owner: 'Julia',
      purchaseDate: '2025-06-01', warrantyExpires: pastDate(5), carePlanExpires: futureDate(400),
      serialOrImei: 'SN123', notes: 'School tablet', createdAt: 1,
    },
    {
      id: 'd2', name: 'Living Room TV', category: 'TV', owner: '',
      purchaseDate: '2024-01-15', warrantyExpires: futureDate(10), carePlanExpires: '',
      serialOrImei: '', notes: '', createdAt: 2,
    },
    {
      id: 'd3', name: 'Old Phone', category: 'Phone', owner: 'Michael',
      purchaseDate: '2023-01-01', warrantyExpires: futureDate(300), carePlanExpires: '',
      serialOrImei: '', notes: '', createdAt: 3,
    },
  ]));
}

describe('DeviceWarranty', () => {
  it('shows the empty state when no devices exist', async () => {
    await renderEl(h, createElement(DeviceWarranty));
    expect(h.host.textContent).toContain('Device Warranty');
    expect(h.host.textContent).toContain('No devices yet. Add one to track its warranty expiration.');
  });

  it('sorts soonest-expiring first and badges overdue and soon warranties', async () => {
    seedDevices();
    await renderEl(h, createElement(DeviceWarranty));
    const text = h.host.textContent || '';
    // Overdue tablet (warranty 5 days ago) surfaces before the TV (10 days out).
    expect(text.indexOf("Julia's Galaxy Tab")).toBeLessThan(text.indexOf('Living Room TV'));
    expect(text).toContain('Warranty:');
    expect(text).toContain('5 days overdue');
    expect(text).toContain('10 days left');
    expect(text).toContain('Care plan:');
  });

  it('adds a device through the form and persists it', async () => {
    await renderEl(h, createElement(DeviceWarranty));
    await click(buttonByText(h.host, 'Add Device'));
    await typeInto(h.host.querySelector('input[placeholder="Julia\'s Galaxy Tab"]') as HTMLInputElement, 'Kitchen Echo');
    await click(buttonByText(h.host, 'Add Device', 1));
    expect(h.host.textContent).toContain('Kitchen Echo');
    const stored = JSON.parse(localStorage.getItem(DEVICES_STORAGE_KEY) || '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0].category).toBe('Phone');
  });

  it('refuses to add a device without a name', async () => {
    await renderEl(h, createElement(DeviceWarranty));
    await click(buttonByText(h.host, 'Add Device'));
    await click(buttonByText(h.host, 'Add Device', 1));
    // The form stays open and nothing was persisted.
    expect(h.host.textContent).toContain('Device name');
    expect(localStorage.getItem(DEVICES_STORAGE_KEY)).toBeNull();
  });

  it('expands a device to show purchase, serial and notes, then collapses', async () => {
    seedDevices();
    await renderEl(h, createElement(DeviceWarranty));
    await click(h.host.querySelector('button[aria-label="Julia\'s Galaxy Tab"]'));
    expect(h.host.textContent).toContain('Purchased 2025-06-01');
    expect(h.host.textContent).toContain('S/N or IMEI: SN123');
    expect(h.host.textContent).toContain('School tablet');
    await click(h.host.querySelector('button[aria-label="Julia\'s Galaxy Tab"]'));
    expect(h.host.textContent).not.toContain('S/N or IMEI: SN123');
  });

  it('deletes a device as admin and hides delete controls for non-admins', async () => {
    seedDevices();
    await renderEl(h, createElement(DeviceWarranty));
    // Delete the TV via the trash button in its own header row.
    const header = h.host.querySelector('button[aria-label="Living Room TV"]')?.closest('div.relative');
    await click(header?.querySelectorAll('button')[1]);
    expect(h.host.textContent).not.toContain('Living Room TV');
    const stored = JSON.parse(localStorage.getItem(DEVICES_STORAGE_KEY) || '[]');
    expect(stored.find((d: any) => d.id === 'd2')?.deletedAt).toBeTruthy();

    deps.role = 'member';
    await renderEl(h, createElement(DeviceWarranty));
    expect(h.host.innerHTML).not.toContain('lucide-trash2');
  });
});
