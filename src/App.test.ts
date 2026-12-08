// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { BillingPanel } from './components/familyos/BillingPanel';
import { CoParentAddressForm } from './components/familyos/CoParentAddressForm';
import { CoParentingPanel } from './components/familyos/CoParentingPanel';

const deps = vi.hoisted(() => ({
  addListener: vi.fn(),
  observeAuth: vi.fn(),
  loadHousehold: vi.fn(),
  getSession: vi.fn(),
  getToken: vi.fn(),
  pull: vi.fn(),
  subscribe: vi.fn(),
  request: vi.fn<typeof fetch>(),
  authed: vi.fn<typeof fetch>(),
  context: vi.fn(),
}));

vi.mock('@capacitor/app', () => ({ App: { addListener: deps.addListener } }));
vi.mock('@/lib/householdAuth', () => ({
  initNativeAuthRedirect: () => () => {},
  onAuthStateChange: deps.observeAuth,
  getHouseholdSession: deps.loadHousehold,
  getAccessToken: deps.getToken,
  getHouseholdRoster: async () => [],
  authedFetch: deps.authed,
}));
vi.mock('@/lib/sync', () => ({
  pullFromCloud: deps.pull,
  setSyncMemberId: vi.fn(),
  subscribeToRealtime: deps.subscribe,
  supabase: { auth: { getSession: deps.getSession } },
}));
vi.mock('@/lib/googleHomeLink', () => ({ readPendingLink: () => null, stashLinkParams: () => {} }));
vi.mock('@/contexts/AppContext', () => ({ AppProvider: ({ children }) => children, useAppContext: deps.context }));
vi.mock('@/components/theme-provider', () => ({ ThemeProvider: ({ children }) => children }));
vi.mock('@/components/ui/toaster', () => ({ Toaster: () => null }));
vi.mock('@/components/ui/sonner', () => ({ Toaster: () => null }));
vi.mock('@/pages/Index', () => ({ default: () => 'Household dashboard' }));
vi.mock('@/pages/Welcome', () => ({ default: () => 'Welcome screen' }));
vi.mock('@/pages/CalmReply', () => ({ default: () => 'TEST Calm Reply screen' }));
vi.mock('@/pages/Setup', () => ({ default: () => 'Setup screen' }));
vi.mock('@/pages/Login', () => ({ default: () => 'Login screen' }));
vi.mock('@/pages/Privacy', () => ({ default: () => 'Privacy screen' }));
vi.mock('@/pages/Terms', () => ({ default: () => 'Terms screen' }));
vi.mock('@/pages/GoogleHomeLink', () => ({ default: () => 'Link screen' }));
vi.mock('@/pages/BillingLocked', () => ({ default: () => 'Billing locked' }));

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', deps.request);
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  deps.context.mockReturnValue({
    householdId: 'house-1', currentRole: 'admin', subscriptionStatus: 'active', bypassBilling: false,
  });
  deps.addListener.mockResolvedValue({ remove: vi.fn() });
  deps.observeAuth.mockReturnValue(vi.fn());
  deps.subscribe.mockReturnValue(vi.fn());
  deps.pull.mockResolvedValue(undefined);
  deps.getToken.mockResolvedValue('fixture-token');
  deps.getSession.mockResolvedValue({ data: { session: null } });
  deps.authed.mockImplementation(async () => Response.json({}));
  deps.loadHousehold.mockResolvedValue({ householdId: 'house-1' });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('app auth transitions', () => {
  it('refreshes the household when visible and ignores a native resume after teardown', async () => {
    let register: (handle: { remove: () => Promise<void> }) => void;
    const remove = vi.fn().mockRejectedValue(new Error('Native listener absent'));
    deps.addListener.mockImplementation(() => new Promise((resolve) => { register = resolve; }));
    await act(async () => root.render(createElement(App)));
    expect(host.textContent).toContain('Household dashboard');
    const resume = deps.addListener.mock.calls[0][1];
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(deps.loadHousehold).toHaveBeenCalledTimes(2);
    vi.mocked(Object.getOwnPropertyDescriptor(document, 'visibilityState').get).mockReturnValue('hidden');
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(deps.loadHousehold).toHaveBeenCalledTimes(2);

    await act(async () => root.render(null));
    resume();
    await act(async () => register({ remove }));
    expect(deps.loadHousehold).toHaveBeenCalledTimes(2);
    expect(remove).toHaveBeenCalledOnce();
  });

  it('claims an invite once and reloads the joined household', async () => {
    deps.loadHousehold.mockResolvedValueOnce(null);
    deps.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'fixture-user' } } } });
    deps.request.mockResolvedValueOnce(Response.json({ ok: true }));
    await act(async () => root.render(createElement(App)));
    expect(host.textContent).toContain('Household dashboard');
    expect(deps.request).toHaveBeenCalledOnce();
    expect(deps.request.mock.calls[0][1]?.body).toBe(JSON.stringify({ action: 'claimInvite' }));
    expect(deps.loadHousehold).toHaveBeenCalledTimes(2);
  });

  it('does not claim an invite after a newer sign-in supersedes the pending token lookup', async () => {
    let finishToken: (token: string) => void;
    deps.loadHousehold.mockResolvedValueOnce(null);
    deps.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'fixture-user' } } } });
    deps.getToken.mockImplementation(() => new Promise((resolve) => { finishToken = resolve; }));
    await act(async () => root.render(createElement(App)));
    expect(host.textContent).toContain('Welcome screen');
    await act(async () => deps.observeAuth.mock.calls[0][0](true));
    await act(async () => finishToken('fixture-token'));
    expect(deps.request).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Household dashboard');
  });

  it('keeps the signed-out screen available when session discovery rejects', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    deps.loadHousehold.mockResolvedValueOnce(null);
    deps.getSession.mockRejectedValueOnce(new Error('offline'));
    await act(async () => root.render(createElement(App)));
    expect(host.textContent).toContain('Welcome screen');
    expect(warn).toHaveBeenCalledWith('Could not load the sign-in session.');
  });

  it('routes a signed-in account with no matching invite to setup', async () => {
    deps.loadHousehold.mockResolvedValueOnce(null);
    deps.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'fixture-user' } } } });
    deps.request.mockResolvedValueOnce(new Response(null, { status: 404 }));
    await act(async () => root.render(createElement(App)));
    expect(deps.request).toHaveBeenCalledOnce();
    expect(host.textContent).toContain('Setup screen');
  });

  it('keeps browser visibility refresh available if native listener registration fails', async () => {
    deps.addListener.mockRejectedValueOnce(new Error('Native resume unsupported'));
    await act(async () => root.render(createElement(App)));
    await act(async () => document.dispatchEvent(new Event('visibilitychange')));
    expect(deps.loadHousehold).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Household dashboard');
  });

  it('ignores the result of an invite claim after another sign-in loads a household', async () => {
    let finishClaim: (response: Response) => void;
    deps.loadHousehold.mockResolvedValueOnce(null);
    deps.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'fixture-user' } } } });
    deps.request.mockImplementationOnce(() => new Promise((resolve) => { finishClaim = resolve; }));
    await act(async () => root.render(createElement(App)));
    expect(deps.request).toHaveBeenCalledOnce();
    await act(async () => deps.observeAuth.mock.calls[0][0](true));
    await act(async () => finishClaim(Response.json({ ok: true })));
    expect(deps.loadHousehold).toHaveBeenCalledTimes(2);
    expect(host.textContent).toContain('Household dashboard');
  });

  it('skips the invite claim if the access token is absent', async () => {
    deps.loadHousehold.mockResolvedValueOnce(null);
    deps.getSession.mockResolvedValueOnce({ data: { session: { user: { id: 'fixture-user' } } } });
    deps.getToken.mockResolvedValueOnce(null);
    await act(async () => root.render(createElement(App)));
    expect(deps.request).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Setup screen');
  });
});

describe('billing seat refresh', () => {
  it('ignores a delayed response for the previous household', async () => {
    let finishSeats: (response: Response) => void;
    deps.request.mockImplementationOnce(() => new Promise((resolve) => { finishSeats = resolve; }))
      .mockResolvedValueOnce(Response.json({ seats: 4, extraSeats: 1 }));
    await act(async () => root.render(createElement(BillingPanel)));
    deps.context.mockReturnValue({ householdId: 'house-2', currentRole: 'admin', bypassBilling: false });
    await act(async () => root.render(createElement(BillingPanel)));
    expect(host.textContent).toContain('4 members (1 extra seat');
    await act(async () => finishSeats(Response.json({ seats: 9, extraSeats: 6 })));
    expect(host.textContent).toContain('4 members (1 extra seat');
  });

  it('keeps billing controls available when the refresh rejects', async () => {
    deps.getToken.mockRejectedValueOnce(new Error('offline'));
    await act(async () => root.render(createElement(BillingPanel)));
    expect(host.querySelector('button')?.textContent).toBe('Manage Billing');
    expect(deps.request).not.toHaveBeenCalled();
  });

  it('does not request seat data before there is a household and token', async () => {
    deps.context.mockReturnValue({ currentRole: 'admin', bypassBilling: false });
    await act(async () => root.render(createElement(BillingPanel)));
    expect(deps.getToken).not.toHaveBeenCalled();
    deps.context.mockReturnValue({ householdId: 'house-1', currentRole: 'admin', bypassBilling: false });
    deps.getToken.mockResolvedValueOnce(null);
    await act(async () => root.render(createElement(BillingPanel)));
    expect(deps.getToken).toHaveBeenCalledOnce();
    expect(deps.request).not.toHaveBeenCalled();
  });
});

describe('co-parent address confidentiality', () => {
  it('toggles confidentiality through its label and saves it with no address', async () => {
    deps.authed.mockImplementation(async () => Response.json({ ok: true }));
    const onSaved = vi.fn();
    await act(async () => root.render(createElement(CoParentAddressForm, { isCoparent: true, onSaved })));

    const label = host.querySelector<HTMLLabelElement>('label[aria-label="Keep my address confidential"]');
    const checkbox = label?.control as HTMLInputElement;
    expect(checkbox.type).toBe('checkbox');
    expect(document.getElementById(checkbox.getAttribute('aria-describedby')).textContent)
      .toContain('Address fields become optional.');
    await act(async () => label.click());
    expect(checkbox.checked).toBe(true);
    await act(async () => host.querySelector('button').click());
    expect(deps.authed).toHaveBeenCalledWith(expect.stringContaining('/api/coparent-address'), {
      method: 'POST', body: JSON.stringify({ confidential: true }),
    });
    expect(onSaved).toHaveBeenCalledOnce();
  });
});

describe('co-parent status refresh', () => {
  it('renders the active mode from the current household status', async () => {
    deps.authed.mockImplementation(async (url) => Response.json(String(url).endsWith('/api/coparent-merge-consent')
      ? { ok: true, mode: 'coparent', ready: true, primaryHouseholdId: 'house-1', secondaryHouseholdId: 'house-2', consentedHouseholdIds: ['house-1', 'house-2'] }
      : { ok: true }));
    await act(async () => root.render(createElement(CoParentingPanel)));
    expect(host.textContent).toContain('Two-home mode active');
  });

  it('contains a rejected status token lookup and retries when the household changes', async () => {
    deps.getToken.mockRejectedValueOnce(new Error('offline'));
    await act(async () => root.render(createElement(CoParentingPanel)));
    expect(host.textContent).toContain('Loading…');
    expect(deps.authed).not.toHaveBeenCalled();
    deps.context.mockReturnValue({ householdId: 'house-2', currentRole: 'admin', bypassBilling: false });
    await act(async () => root.render(createElement(CoParentingPanel)));
    expect(deps.authed).toHaveBeenCalledWith(expect.stringContaining('/api/coparent-merge-consent'), expect.objectContaining({
      body: JSON.stringify({ action: 'status' }),
    }));
  });
});

describe('public /calm-reply route', () => {
  it('renders Calm Reply immediately when logged out on /calm-reply', async () => {
    deps.loadHousehold.mockResolvedValueOnce(null);
    window.history.pushState({}, '', '/calm-reply');
    try {
      await act(async () => root.render(createElement(App)));
      expect(host.textContent).toContain('TEST Calm Reply screen');
    } finally {
      window.history.pushState({}, '', '/');
    }
  });
});
