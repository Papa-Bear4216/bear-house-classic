// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYS, loadJSON } from '@/lib/familyos';
import { ThemeProvider } from '@/components/theme-provider';
import SettingsModal from './SettingsModal';
import FinanceHub from './sections/FinanceHub';
import RoutinesHub from './sections/RoutinesHub';

const fixtures = vi.hoisted(() => ({
  context: vi.fn(),
  request: vi.fn<typeof fetch>(),
  budget: vi.fn(),
}));

vi.mock('@/contexts/AppContext', () => ({ useAppContext: fixtures.context }));
vi.mock('@/lib/sync', () => ({
  pushToCloud: async () => {},
  onSyncUpdate: () => () => {},
  supabase: {},
}));
vi.mock('@/lib/householdAuth', () => ({
  authedFetch: fixtures.request,
  getAccessToken: async () => null,
}));
vi.mock('@/lib/onDeviceVision', () => ({ tryOnDeviceText: fixtures.budget }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.clear();
  sessionStorage.clear();
  fixtures.request.mockReset().mockImplementation(async () => Response.json({ accounts: [] }));
  fixtures.budget.mockReset();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function click(label: string | RegExp) {
  const region = document.querySelector('[role="dialog"]') ?? host;
  const button = Array.from(region.querySelectorAll('button')).find((item) =>
    typeof label === 'string' ? item.textContent.trim() === label : label.test(item.textContent.trim()));
  if (!button) throw new Error(`Missing button ${label}`);
  await act(async () => button.click());
}

async function setInput(selector: string, value: string) {
  const input = document.querySelector<HTMLInputElement>(selector);
  if (!input) throw new Error(`Missing input ${selector}`);
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  await act(async () => {
    setter.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('general settings', () => {
  it('persists the AI toggle, numeric defaults, and a new presence zone', async () => {
    fixtures.context.mockReturnValue({ currentRole: 'child', householdMembers: [] });
    const onClose = vi.fn();
    await act(async () => root.render(createElement(ThemeProvider, {
      defaultTheme: 'dark',
      children: createElement(SettingsModal, { open: true, onClose }),
    })));
    const ai = host.querySelector<HTMLLabelElement>('label[aria-label="AI Features"]');
    expect(ai?.control).toMatchObject({ checked: true });
    await act(async () => ai.click());
    expect(ai.control).toMatchObject({ checked: false });
    await setInput('input[id$="-overdue-after-days-3"]', '5');
    await setInput('input[id$="-overdue-after-days-3"]', '');
    await setInput('input[id$="-reminder-before-event-min-4"]', '');
    await setInput('input[id$="-reminder-before-event-min-4"]', '45');
    await setInput('input[placeholder="Zone name"]', 'After school');
    await setInput('input[placeholder="Start hr"]', '');
    await setInput('input[placeholder="End hr"]', '19');
    await setInput('input[placeholder="Days (0-6)"]', '1,3,skip');
    await click('Add Zone');
    await click('Save Settings');
    expect(loadJSON(KEYS.settings, {})).toMatchObject({
      aiEnabled: false, overdueThreshold: 3, preActivityReminder: 45,
    });
    expect(loadJSON(KEYS.presenceZones, [])).toContainEqual(expect.objectContaining({
      name: 'After school', startHour: 0, endHour: 19, days: [1, 3],
    }));
    expect(onClose).toHaveBeenCalledOnce();
  });
});

describe('routine editor and runner', () => {
  it('preserves valid XP and time input and falls back for blank values', async () => {
    const member = { id: 'member-1', name: 'Robin', role: 'superadmin', color: 'indigo' };
    fixtures.context.mockReturnValue({ currentRole: 'superadmin', currentUser: member, householdMembers: [member] });
    await act(async () => root.render(createElement(RoutinesHub)));
    await click('Create Routine');
    await setInput('[role="dialog"] input[type="number"]', '35');
    await setInput('[role="dialog"] input[type="number"]', '');
    await setInput('[role="dialog"] input', 'After dinner');
    await setInput('[role="dialog"] input[placeholder="Step 1"]', 'Put dishes away');
    await setInput('[role="dialog"] input[placeholder="min"]', '');
    await setInput('[role="dialog"] input[placeholder="min"]', '8');
    await click('Create Routine');
    expect(loadJSON(KEYS.routines, [])).toContainEqual(expect.objectContaining({
      title: 'After dinner', completionPoints: 25,
      steps: [expect.objectContaining({ title: 'Put dishes away', durationMinutes: 8 })],
    }));
  });

  it('shows a timed step and leaves a zero-duration step without a time badge', async () => {
    const member = { id: 'member-1', name: 'Robin', role: 'child', color: 'indigo' };
    fixtures.context.mockReturnValue({ currentRole: 'child', currentUser: member, householdMembers: [member] });
    localStorage.setItem(KEYS.routines, JSON.stringify([{
      id: 'routine-1', title: 'Evening routine', type: 'custom', targetMemberIds: [],
      completionPoints: 25, createdAt: Date.now(),
      steps: [{ id: 'step-1', title: 'Put book away', durationMinutes: 0 },
        { id: 'step-2', title: 'Read', durationMinutes: 8 }],
    }]));
    await act(async () => root.render(createElement(RoutinesHub)));
    expect(host.textContent).toContain('Evening routine');
    await click('Start Routine');
    expect(host.querySelector('button[aria-label="Put book away"]')?.parentElement.textContent).not.toContain('0m');
    expect(host.querySelector('button[aria-label="Read"]')?.parentElement.textContent).toContain('8m');
  });
});

describe('household finances', () => {
  it('stores decimal expenses and updates an existing monthly budget', async () => {
    const member = { id: 'member-1', name: 'Robin', role: 'admin' };
    fixtures.context.mockReturnValue({ currentRole: 'admin', currentUser: member, householdMembers: [member] });
    await act(async () => root.render(createElement(FinanceHub)));
    expect(fixtures.request).toHaveBeenCalledWith('/api/finance', expect.objectContaining({
      body: JSON.stringify({ action: 'accounts' }),
    }));
    await click('Add');
    await setInput('input[id$="-amount-1"]', '12.75');
    await click('Save');
    expect(loadJSON('familyos_expenses', [])).toEqual([expect.objectContaining({ amount: 12.75, owner: member.id })]);

    await click('Budget');
    await click('Set Budget');
    await setInput('input[id$="-budget-7"]', '175.50');
    await click('Save');
    await click('Set Budget');
    await setInput('input[id$="-budget-7"]', '180.25');
    await click('Save');
    expect(loadJSON('familyos_budget', [])).toEqual([expect.objectContaining({ name: 'Housing', budgeted: 180.25 })]);
  });

  it('saves only positive budget suggestions after the user applies them', async () => {
    const member = { id: 'member-1', name: 'Robin', role: 'admin' };
    fixtures.context.mockReturnValue({ currentRole: 'admin', currentUser: member, householdMembers: [member] });
    fixtures.budget.mockResolvedValueOnce({ ok: true, text: '{"Food":125,"Utilities":0}' });
    await act(async () => root.render(createElement(FinanceHub)));
    await click('Budget');
    await click('Build with AI');
    expect(host.textContent).toContain('Suggested budget');
    expect(localStorage.getItem('familyos_budget')).toBeNull();
    await click(/^Apply to /);
    expect(loadJSON('familyos_budget', [])).toEqual([expect.objectContaining({ name: 'Food', budgeted: 125 })]);
  });
});
