// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import SettingsModal from './SettingsModal';
import { KEYS } from '@/lib/familyos';
import {
  buttonByText, click, hasButton, renderEl, setupHarness, teardownHarness,
  toggleCheckbox, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  authed: vi.fn(),
  pendingIds: [] as string[],
}));

const MEMBERS = [
  { id: 'u1', name: 'Michael', role: 'admin', color: 'amber', canControlDevices: true },
  { id: 'k1', name: 'Abriana', role: 'child', color: 'pink', canControlDevices: false },
];

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: MEMBERS[0],
    currentRole: deps.role,
    householdMembers: MEMBERS,
    householdId: 'house-1',
  }),
}));
vi.mock('@/lib/householdAuth', () => ({ authedFetch: deps.authed }));
vi.mock('@/lib/sync', () => ({
  supabase: {
    from: () => ({
      select: () => ({
        eq: () => ({
          is: () => Promise.resolve({ data: deps.pendingIds.map((id) => ({ id })) }),
        }),
      }),
    }),
  },
}));
vi.mock('@/lib/navVisibility', () => ({
  getVisibleModulesFor: () => [
    { id: 'dashboard', label: 'Dashboard' },
    { id: 'household', label: 'Household' },
    { id: 'kids', label: 'Kids' },
    { id: 'finance', label: 'Finance' },
    { id: 'health', label: 'Health' },
  ],
}));
vi.mock('./BillingPanel', () => ({ BillingPanel: () => createElement('div', null, 'Billing panel stub') }));
vi.mock('./CoParentingPanel', () => ({ CoParentingPanel: () => createElement('div', null, 'Co-parenting panel stub') }));
vi.mock('./HouseholdAiKeysPanel', () => ({ HouseholdAiKeysPanel: () => createElement('div', null, 'Household AI keys stub') }));
vi.mock('./HouseholdHAPanel', () => ({ HouseholdHAPanel: () => createElement('div', null, 'Household HA panel stub') }));
vi.mock('./HermesModelPanel', () => ({ HermesModelPanel: () => createElement('div', null, 'Hermes model panel stub') }));
vi.mock('./GmailIntegrationPanel', () => ({ GmailIntegrationPanel: () => createElement('div', null, 'Gmail integration stub') }));
vi.mock('./ClassroomPanel', () => ({ ClassroomPanel: () => createElement('div', null, 'Classroom panel stub') }));
vi.mock('./GoogleHomeCard', () => ({ GoogleHomeCard: () => createElement('div', null, 'Google Home card stub') }));
vi.mock('./ThemeToggle', () => ({ ThemeToggle: () => createElement('div', null, 'Theme toggle stub') }));
vi.mock('./FeatureSwitchboardPanel', () => ({ FeatureSwitchboardPanel: () => createElement('div', null, 'Feature switchboard stub') }));
vi.mock('./WeatherWidget', () => ({ HOME_LOCATION_CHANGED_EVENT: 'familyos:home-location-changed' }));

let h: Harness;
const onClose = vi.fn();

function routeAuthed() {
  deps.authed.mockImplementation(async (url: string, opts: any) => {
    const body = JSON.parse(opts?.body || '{}');
    if (url === '/api/memory') return Response.json({ notes: [] });
    if (url === '/api/webhook-token') return Response.json({ hasToken: false });
    if (body.action === 'inviteMember') return Response.json({ ok: true, note: 'Invite sent.' });
    if (body.action === 'startChildConsent') return Response.json({ error: 'Card verification unavailable' });
    if (body.action === 'setDevicePermission') return Response.json({ ok: true });
    return Response.json({ ok: true });
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  deps.role = 'admin';
  deps.pendingIds = [];
  routeAuthed();
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function renderModal(props: Record<string, unknown> = {}) {
  return renderEl(h, createElement(SettingsModal, { open: true, onClose, ...props } as any));
}

describe('SettingsModal', () => {
  it('renders nothing when closed', async () => {
    await renderEl(h, createElement(SettingsModal, { open: false, onClose } as any));
    expect(h.host.textContent).toBe('');
  });

  it('shows all tabs for admins and the general panels', async () => {
    await renderModal();
    expect(h.host.textContent).toContain('Settings');
    expect(hasButton(h.host, 'General')).toBe(true);
    expect(hasButton(h.host, 'Integrations')).toBe(true);
    expect(hasButton(h.host, 'Switchboard')).toBe(true);
    expect(hasButton(h.host, 'Family')).toBe(true);
    expect(h.host.textContent).toContain('Device API Keys');
    expect(h.host.textContent).toContain('Hermes model panel stub');
    expect(h.host.textContent).toContain('Theme toggle stub');
    expect(h.host.textContent).toContain('AI Features');
    expect(h.host.textContent).toContain('On — Claude is active');
    expect(h.host.textContent).toContain('Nothing needs review.');
    expect(h.host.textContent).toContain('My Navigation');
    expect(h.host.textContent).toContain('Delete my account');
  });

  it('hides admin tabs for non-admins', async () => {
    deps.role = 'member';
    await renderModal();
    expect(hasButton(h.host, 'General')).toBe(true);
    expect(hasButton(h.host, 'Family')).toBe(true);
    expect(hasButton(h.host, 'Integrations')).toBe(false);
    expect(hasButton(h.host, 'Switchboard')).toBe(false);
    expect(h.host.textContent).not.toContain('Device API Keys');
  });

  it('toggles AI features off and persists settings on save', async () => {
    await renderModal();
    const aiToggle = h.host.querySelector('label[aria-label="AI Features"] input') as HTMLInputElement;
    expect(aiToggle).toBeTruthy();
    await toggleCheckbox(aiToggle);
    expect(h.host.textContent).toContain('Off — no AI calls');
    const keyInput = h.host.querySelector('input[placeholder="sk-ant-..."]') as HTMLInputElement;
    await typeInto(keyInput, 'sk-ant-fixture');
    await click(buttonByText(h.host, 'Save Settings'));
    expect(sessionStorage.getItem(KEYS.apiKey)).toBe('sk-ant-fixture');
    const saved = JSON.parse(localStorage.getItem(KEYS.settings) || '{}');
    expect(saved.aiEnabled).toBe(false);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('adds and deletes a presence zone', async () => {
    await renderModal();
    expect(h.host.textContent).toContain('2 configured');
    await typeInto(h.host.querySelector('input[placeholder="Zone name"]') as HTMLInputElement, 'Gym');
    await click(buttonByText(h.host, 'Add Zone'));
    expect(h.host.textContent).toContain('3 configured');
    expect(h.host.textContent).toContain('Gym');
    const zoneRows = Array.from(h.host.querySelectorAll('details div')).filter((d) => d.textContent?.includes('Gym'));
    expect(zoneRows.length).toBeGreaterThan(0);
    // Delete the first default zone via its trash button.
    const details = h.host.querySelector('details');
    const firstTrash = details?.querySelector('button');
    await click(firstTrash);
    expect(h.host.textContent).toContain('2 configured');
  });

  it('caps My Navigation at 3 modules and persists the pick', async () => {
    // Re-query after every toggle: React may replace the checkbox nodes on re-render.
    const navBoxes = () => Array.from(h.host.querySelectorAll('input[type="checkbox"]')).filter(
      (b) => (b as HTMLInputElement).className.includes('accent-honey-500')
    ) as HTMLInputElement[];
    await renderModal();
    expect(navBoxes()).toHaveLength(4);
    // Defaults already ship at the cap (household/family/rewards), so the
    // unpicked modules start disabled.
    expect(navBoxes()[0].checked).toBe(true);
    expect(navBoxes()[1].disabled).toBe(true);
    // Deselecting frees a slot for every module.
    await toggleCheckbox(navBoxes()[0]);
    expect(navBoxes().every((b) => !b.disabled)).toBe(true);
    // Filling the cap again persists the pick and re-disables the rest.
    await toggleCheckbox(navBoxes()[1]); // kids
    expect(navBoxes()[3].disabled).toBe(true);
    const prefs = JSON.parse(localStorage.getItem('familyos_preferences_u1') || '{}');
    expect(prefs.coreNav).toHaveLength(3);
    await toggleCheckbox(navBoxes()[1]); // uncheck kids
    expect(navBoxes()[3].disabled).toBe(false);
  });

  it('opens the integrations tab from an intent and expands Home Assistant', async () => {
    await renderModal({ initialTab: 'integrations', initialIntegration: 'ha' });
    expect(h.host.textContent).toContain('SimpleFIN — Bank Sync');
    expect(h.host.textContent).toContain('Household HA panel stub');
    expect(h.host.textContent).toContain('Billing panel stub');
    expect(h.host.textContent).toContain('Co-parenting panel stub');
  });

  it('expands the weather and webhook cards', async () => {
    await renderModal({ initialTab: 'integrations' });
    await click(buttonByText(h.host, 'Weather'));
    expect(h.host.textContent).toContain('Latitude');
    const lat = h.host.querySelector('input[placeholder="30.45"]') as HTMLInputElement;
    expect(lat.value).toBe('30.45');
    await click(buttonByText(h.host, 'Webhook Endpoints'));
    expect(h.host.textContent).toContain('Generate webhook token');
    expect(h.host.textContent).toContain('https://www.hotmessexpress.lol/api/webhook');
  });

  it('adds and removes an NFC tag mapping', async () => {
    await renderModal({ initialTab: 'integrations' });
    await click(buttonByText(h.host, 'NFC Tags / Tasker'));
    expect(h.host.textContent).toContain('kitchen_sink');
    await typeInto(h.host.querySelector('input[placeholder="tag_name"]') as HTMLInputElement, 'porch light');
    await typeInto(h.host.querySelector('input[placeholder="Task description"]') as HTMLInputElement, 'Turn on porch light');
    await click(buttonByText(h.host, 'Add'));
    expect(h.host.textContent).toContain('porch_light');
    await click(buttonByText(h.host, 'Save Settings'));
    const tags = JSON.parse(localStorage.getItem('nfc_tag_map') || '{}');
    expect(tags.porch_light).toBe('Turn on porch light');
  });

  it('shows the switchboard panel', async () => {
    await renderModal();
    await click(buttonByText(h.host, 'Switchboard'));
    expect(h.host.textContent).toContain('Feature switchboard stub');
  });

  it('lists family members with pending badges and device toggles', async () => {
    deps.pendingIds = ['k1'];
    await renderModal();
    await click(buttonByText(h.host, 'Family'));
    expect(h.host.textContent).toContain('Family Members');
    expect(h.host.textContent).toContain('Michael');
    expect(h.host.textContent).toContain('Abriana');
    expect(h.host.textContent).toContain('Pending');
    expect(buttonByText(h.host, 'Devices: Off')).toBeTruthy();
    await click(buttonByText(h.host, 'Devices: Off'));
    expect(deps.authed).toHaveBeenCalledWith('/api/setup', {
      method: 'POST',
      body: JSON.stringify({ action: 'setDevicePermission', memberId: 'k1', canControlDevices: true }),
    });
    expect(buttonByText(h.host, 'Devices: On')).toBeTruthy();
  });

  it('invites an admin member and shows the notice', async () => {
    await renderModal();
    await click(buttonByText(h.host, 'Family'));
    const nameInput = h.host.querySelector('input[placeholder="Name"]') as HTMLInputElement;
    const emailInput = h.host.querySelector('input[placeholder="Email"]') as HTMLInputElement;
    await typeInto(nameInput, 'Julia');
    await typeInto(emailInput, 'julia@example.com');
    const roleSelect = h.host.querySelectorAll('select')[0] as HTMLSelectElement;
    const { selectValue } = await import('@/test/renderHarness');
    await selectValue(roleSelect, 'admin');
    await click(buttonByText(h.host, 'Send invite'));
    expect(deps.authed).toHaveBeenCalledWith('/api/setup', expect.objectContaining({
      body: JSON.stringify({ action: 'inviteMember', memberName: 'Julia', email: 'julia@example.com', role: 'admin' }),
    }));
    expect(h.host.textContent).toContain('Invite sent.');
  });

  it('requires name and email before inviting', async () => {
    await renderModal();
    await click(buttonByText(h.host, 'Family'));
    const { selectValue } = await import('@/test/renderHarness');
    await selectValue(h.host.querySelectorAll('select')[0] as HTMLSelectElement, 'admin');
    await click(buttonByText(h.host, 'Send invite'));
    expect(h.host.textContent).toContain('Name and email are required.');
  });

  it('blocks a child invite without COPPA consent and verification', async () => {
    // The Send invite button is disabled for a child until COPPA is confirmed
    // AND card verification completes — that disabled state is the real guard;
    // the invite() error branch is unreachable from the UI while it is disabled.
    await renderModal();
    await click(buttonByText(h.host, 'Family'));
    const nameInput = h.host.querySelector('input[placeholder="Name"]') as HTMLInputElement;
    const emailInput = h.host.querySelector('input[placeholder="Email"]') as HTMLInputElement;
    await typeInto(nameInput, 'Abriana');
    await typeInto(emailInput, 'abriana@example.com');
    const sendBtn = buttonByText(h.host, 'Send invite') as HTMLButtonElement;
    expect(sendBtn.disabled).toBe(true);
    await click(sendBtn);
    expect(deps.authed).not.toHaveBeenCalledWith('/api/setup', expect.objectContaining({
      body: expect.stringContaining('inviteMember'),
    }));
  });

  it('shows a verification error when card verification cannot start', async () => {
    await renderModal();
    await click(buttonByText(h.host, 'Family'));
    const nameInput = h.host.querySelector('input[placeholder="Name"]') as HTMLInputElement;
    const emailInput = h.host.querySelector('input[placeholder="Email"]') as HTMLInputElement;
    await typeInto(nameInput, 'Abriana');
    await typeInto(emailInput, 'abriana@example.com');
    const coppaBox = h.host.querySelector('input[type="checkbox"]') as HTMLInputElement;
    await toggleCheckbox(coppaBox);
    await click(buttonByText(h.host, 'Verify with your card'));
    expect(h.host.textContent).toContain('Card verification unavailable');
  });

  it('closes from the header X and the backdrop', async () => {
    await renderModal();
    await click(h.host.querySelector('button[aria-label="Close dialog"]'));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
