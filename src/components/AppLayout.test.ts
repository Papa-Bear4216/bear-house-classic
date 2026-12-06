// @vitest-environment jsdom
import { act, createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import AppLayout from './AppLayout';
import {
  buttonByText, click, hasButton, renderEl, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  logout: vi.fn(),
  autobrief: { should: false, days: 0, reason: 'offline' as 'offline' | 'location', miles: undefined as number | undefined },
  syncSnapshot: { online: true, syncing: false, pendingWrites: 0, unassignedWrites: 0 },
  retry: vi.fn(),
  bulletinNotes: [] as { id: string; category: string; pinned: boolean }[],
  settingsIntent: null as { tab: string; integration?: string } | null,
}));

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: { id: 'u1', name: 'Michael', color: 'indigo' },
    currentRole: deps.role,
    householdMembers: [],
    logout: deps.logout,
  }),
}));
vi.mock('@/lib/presenceTracker', () => ({
  recordVisit: vi.fn(),
  recordLocation: vi.fn(),
  checkAutobrief: () => deps.autobrief,
}));
vi.mock('@/lib/brainBattery', () => ({
  getBrainBattery: () => 'high',
  BATTERY_LEVELS: {
    high: { emoji: '🔋', label: 'Full', badgeClass: 'battery-high' },
    medium: { emoji: '🪫', label: 'Okay', badgeClass: 'battery-medium' },
    low: { emoji: '🪫', label: 'Low', badgeClass: 'battery-low' },
    fried: { emoji: '🧠', label: 'Fried', badgeClass: 'battery-fried' },
  },
}));
vi.mock('@/lib/sync', () => ({
  getOfflineSyncSnapshot: () => deps.syncSnapshot,
  subscribeOfflineSyncStatus: () => () => {},
  retryOfflineWrites: deps.retry,
}));
vi.mock('@/lib/connectionHealth', () => ({
  OPEN_SETTINGS_EVENT: 'familyos:open-settings',
  resolveSettingsOpenRequest: () => deps.settingsIntent,
}));
vi.mock('@/lib/bulletinBoard', () => ({ loadBulletinNotes: () => deps.bulletinNotes }));
vi.mock('@/components/bento/BentoGridContext', () => ({
  BentoGridProvider: ({ children }: any) => children,
}));
vi.mock('@/components/bento/BentoGridShell', () => ({
  BentoGridShell: () => createElement('div', null, 'Bento grid shell stub'),
}));
vi.mock('@/components/familyos/BrainBatteryModal', () => ({
  default: ({ open }: any) => (open ? createElement('div', null, 'Brain battery modal') : null),
}));
vi.mock('@/components/familyos/HermesChat', () => ({ default: () => createElement('div', null, 'Hermes chat stub') }));
vi.mock('@/components/familyos/SettingsModal', () => ({
  default: ({ open, initialTab, onClose }: any) =>
    open
      ? createElement('div', null, `Settings modal tab=${initialTab || 'none'}`, createElement('button', { type: 'button', onClick: onClose }, 'Close settings'))
      : null,
}));
vi.mock('@/components/familyos/HistoryModal', () => ({
  default: ({ open, onClose }: any) =>
    open ? createElement('div', null, 'History modal', createElement('button', { type: 'button', onClick: onClose }, 'Close history')) : null,
}));
vi.mock('@/components/familyos/WelcomeBackModal', () => ({
  default: ({ days, reason, miles, onClose }: any) =>
    createElement('div', null, `Welcome back stub ${days} days ${reason} ${miles ?? ''}`, createElement('button', { type: 'button', onClick: onClose }, 'Close welcome')),
}));
vi.mock('@/components/familyos/BulletinBoardModal', () => ({
  default: ({ open, onClose }: any) =>
    open ? createElement('div', null, 'Bulletin board modal', createElement('button', { type: 'button', onClick: onClose }, 'Close bulletin')) : null,
}));
vi.mock('@/components/familyos/kids-world/KidsWorldShell', () => ({
  KidsWorldShell: ({ onExitKidMode }: any) =>
    createElement('div', null, 'Kids world shell', createElement('button', { type: 'button', onClick: onExitKidMode }, 'Exit kid mode')),
}));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.autobrief = { should: false, days: 0, reason: 'offline', miles: undefined };
  deps.syncSnapshot = { online: true, syncing: false, pendingWrites: 0, unassignedWrites: 0 };
  deps.bulletinNotes = [];
  deps.settingsIntent = null;
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('AppLayout', () => {
  it('renders the header, grid shell and Hermes chat for an admin', async () => {
    await renderEl(h, createElement(AppLayout));
    expect(h.host.textContent).toContain('HotMessExpress');
    expect(h.host.textContent).toContain('Michael');
    expect(h.host.textContent).toContain('Bento grid shell stub');
    expect(h.host.textContent).toContain('Hermes chat stub');
    expect(h.host.textContent).toContain('Full');
    expect(hasButton(h.host, 'Kids World')).toBe(true);
  });

  it('launches straight into Kids World for child accounts and exits via logout', async () => {
    deps.role = 'child';
    await renderEl(h, createElement(AppLayout));
    expect(h.host.textContent).toContain('Kids world shell');
    expect(h.host.textContent).not.toContain('Bento grid shell stub');
    await click(buttonByText(h.host, 'Exit kid mode'));
    expect(deps.logout).toHaveBeenCalledOnce();
  });

  it('opens Kids World from the header button and exits back to the grid', async () => {
    await renderEl(h, createElement(AppLayout));
    await click(buttonByText(h.host, 'Kids World'));
    expect(h.host.textContent).toContain('Kids world shell');
    await click(buttonByText(h.host, 'Exit kid mode'));
    expect(h.host.textContent).toContain('Bento grid shell stub');
    expect(deps.logout).not.toHaveBeenCalled();
  });

  it('opens settings for admins and hides the button for non-admins', async () => {
    await renderEl(h, createElement(AppLayout));
    const settingsBtn = h.host.querySelector('button[title="Settings"]') || Array.from(h.host.querySelectorAll('button')).find((b) => b.querySelector('svg.lucide-settings'));
    await click(settingsBtn);
    expect(h.host.textContent).toContain('Settings modal tab=none');
    await click(buttonByText(h.host, 'Close settings'));
    expect(h.host.textContent).not.toContain('Settings modal');

    deps.role = 'member';
    await renderEl(h, createElement(AppLayout));
    expect(h.host.innerHTML).not.toContain('lucide-settings');
  });

  it('opens settings with the requested intent from the open-settings event', async () => {
    deps.settingsIntent = { tab: 'integrations', integration: 'ha' };
    await renderEl(h, createElement(AppLayout));
    await act(async () => {
      window.dispatchEvent(new CustomEvent('familyos:open-settings', { detail: { tab: 'integrations', integration: 'ha' } }));
    });
    expect(h.host.textContent).toContain('Settings modal tab=integrations');
  });

  it('badges the settings button with the overdue count', async () => {
    localStorage.setItem('household_tasks', JSON.stringify([
      { id: 't1', text: 'Late chore', person: 'Michael', priority: 'High', dueDate: Date.now() - 86400000, completed: false, createdAt: 1 },
    ]));
    await renderEl(h, createElement(AppLayout));
    const settingsBtn = Array.from(h.host.querySelectorAll('button')).find((b) => b.querySelector('svg.lucide-settings'));
    expect(settingsBtn?.textContent).toContain('1');
  });

  it('searches chores and promises and clears on selection', async () => {
    localStorage.setItem('household_tasks', JSON.stringify([
      { id: 't1', text: 'Take out trash', person: 'Michael', completed: false, createdAt: 1 },
      { id: 't2', text: 'Mop floors', person: 'Julia', completed: false, createdAt: 2 },
    ]));
    localStorage.setItem('family_promises', JSON.stringify([
      { id: 'p1', text: 'Call mom about trash day', person: 'Gwen', completed: false },
    ]));
    await renderEl(h, createElement(AppLayout));
    const search = h.host.querySelector('input[placeholder="Search chores, promises..."]') as HTMLInputElement;
    await typeInto(search, 'trash');
    expect(h.host.textContent).toContain('Take out trash');
    expect(h.host.textContent).toContain('Call mom about trash day');
    expect(h.host.textContent).toContain('Chores');
    expect(h.host.textContent).toContain('Promises');
    await click(buttonByText(h.host, 'Take out trash'));
    expect((h.host.querySelector('input[placeholder="Search chores, promises..."]') as HTMLInputElement).value).toBe('');
  });

  it('shows the offline pill and banner when offline', async () => {
    deps.syncSnapshot = { online: false, syncing: false, pendingWrites: 2, unassignedWrites: 0 };
    await renderEl(h, createElement(AppLayout));
    expect(h.host.textContent).toContain('Offline');
    expect(h.host.textContent).toContain('Offline. Changes are saved on this device and will sync when connected.');
    await click(buttonByText(h.host, 'Offline'));
    expect(deps.retry).not.toHaveBeenCalled();
  });

  it('retries pending writes when online with a pending count', async () => {
    deps.syncSnapshot = { online: true, syncing: false, pendingWrites: 3, unassignedWrites: 0 };
    await renderEl(h, createElement(AppLayout));
    expect(h.host.textContent).toContain('3 Pending');
    expect(h.host.textContent).toContain('3 saved changes waiting to sync.');
    await click(buttonByText(h.host, '3 Pending'));
    expect(deps.retry).toHaveBeenCalledOnce();
  });

  it('shows the syncing state while a sync is in flight', async () => {
    deps.syncSnapshot = { online: true, syncing: true, pendingWrites: 0, unassignedWrites: 0 };
    await renderEl(h, createElement(AppLayout));
    expect(h.host.textContent).toContain('Syncing…');
  });

  it('opens the bulletin board with an urgent count badge', async () => {
    deps.bulletinNotes = [{ id: 'n1', category: 'urgent', pinned: false }];
    await renderEl(h, createElement(AppLayout));
    expect(buttonByText(h.host, 'Bulletin').textContent).toContain('1');
    await click(buttonByText(h.host, 'Bulletin'));
    expect(h.host.textContent).toContain('Bulletin board modal');
    await click(buttonByText(h.host, 'Close bulletin'));
    expect(h.host.textContent).not.toContain('Bulletin board modal');
  });

  it('opens the brain battery modal from the header pill', async () => {
    await renderEl(h, createElement(AppLayout));
    await click(buttonByText(h.host, 'Full'));
    expect(h.host.textContent).toContain('Brain battery modal');
  });

  it('opens and closes the history modal', async () => {
    await renderEl(h, createElement(AppLayout));
    const historyBtn = h.host.querySelector('button[title="History"]');
    await click(historyBtn);
    expect(h.host.textContent).toContain('History modal');
    await click(buttonByText(h.host, 'Close history'));
    expect(h.host.textContent).not.toContain('History modal');
  });

  it('shows the welcome-back modal when an autobrief fires', async () => {
    deps.autobrief = { should: true, days: 4, reason: 'location', miles: 30 };
    await renderEl(h, createElement(AppLayout));
    expect(h.host.textContent).toContain('Welcome back stub 4 days location 30');
    await click(buttonByText(h.host, 'Close welcome'));
    expect(h.host.textContent).not.toContain('Welcome back stub');
  });

  it('signs out from the header button', async () => {
    await renderEl(h, createElement(AppLayout));
    await click(h.host.querySelector('button[title="Sign Out"]'));
    expect(deps.logout).toHaveBeenCalledOnce();
  });
});
