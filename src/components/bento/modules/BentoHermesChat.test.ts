// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BentoHermesChatPreview, BentoHermesChatExpanded } from './BentoHermesChat';
import {
  buttonByText, click, renderEl, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  tier: 'haiku' as string,
  hydrate: [] as { role: string; text: string; ts: number }[],
  persist: vi.fn(),
  purge: vi.fn(),
  pipeline: vi.fn(),
  executeAction: vi.fn(),
  getToken: vi.fn(),
  userName: 'Michael',
}));

const SCOPE = { householdId: 'house-1', memberId: 'u1', memberName: 'Michael', role: 'admin', subscriptionStatus: 'active', bypassBilling: false, timestamp: 0 };

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: { id: 'u1', name: deps.userName, canControlDevices: true },
    currentRole: deps.role,
    householdMembers: [{ id: 'u1', name: 'Michael', role: 'admin' }, { id: 'k1', name: 'Abriana', role: 'child' }],
    hermesModelTier: deps.tier,
  }),
}));
vi.mock('../BentoGridContext', () => ({
  useBentoGrid: () => ({ scope: SCOPE, expandedModule: 'hermes-chat' }),
}));
vi.mock('@/lib/householdAuth', () => ({ getAccessToken: deps.getToken }));
vi.mock('@/lib/api', () => ({ apiUrl: (p: string) => p }));
vi.mock('@/lib/hermesPrompt', () => ({ buildSystemPrompt: () => 'system prompt', extractClientSnapshot: () => ({}) }));
vi.mock('@/lib/hermesActionExecutor', () => ({ executeAction: deps.executeAction }));
vi.mock('@/lib/triadFusion', () => ({
  hydrateScopedChat: () => deps.hydrate,
  persistScopedChat: deps.persist,
  purgeChatSession: deps.purge,
  executeTriadJsonPipeline: deps.pipeline,
}));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.tier = 'haiku';
  deps.hydrate = [];
  deps.userName = 'Michael';
  deps.getToken.mockResolvedValue('fixture-token');
  deps.pipeline.mockResolvedValue({ ok: true, data: { text: 'Done — task added.', actions: [] }, rawText: '' });
  deps.executeAction.mockResolvedValue({ result: 'Task added', ok: true });
  vi.stubGlobal('confirm', () => true);
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('BentoHermesChatPreview', () => {
  it('shows the copilot status, tier and the default greeting when empty', async () => {
    await renderEl(h, createElement(BentoHermesChatPreview));
    expect(h.host.textContent).toContain('Hermes Copilot Active');
    expect(h.host.textContent).toContain('Tier: haiku');
    expect(h.host.textContent).toContain("Hey! I'm Hermes, your family copilot.");
    expect(h.host.textContent).toContain("What's on my plate?");
    expect(h.host.textContent).toContain('Any overdue chores?');
    expect(h.host.textContent).toContain('Dinner ideas');
  });

  it('shows the latest scoped message when chat exists', async () => {
    deps.hydrate = [
      { role: 'user', text: 'What is for dinner?', ts: 1 },
      { role: 'assistant', text: 'Tacos tonight.', ts: 2 },
    ];
    await renderEl(h, createElement(BentoHermesChatPreview));
    expect(h.host.textContent).toContain('Tacos tonight.');
    expect(h.host.textContent).not.toContain("Hey! I'm Hermes");
  });
});

describe('BentoHermesChatExpanded', () => {
  it('welcomes the user by name and persists the greeting when empty', async () => {
    await renderEl(h, createElement(BentoHermesChatExpanded));
    expect(h.host.textContent).toContain("Hey Michael! I'm Hermes. What can I help you tackle today?");
    expect(h.host.textContent).toContain('Triad Fusion Copilot Stream');
    expect(h.host.textContent).toContain('(1 messages scoped)');
    expect(deps.persist).toHaveBeenCalled();
  });

  it('hydrates existing messages instead of greeting', async () => {
    deps.hydrate = [{ role: 'user', text: 'Hello', ts: 1 }];
    await renderEl(h, createElement(BentoHermesChatExpanded));
    expect(h.host.textContent).toContain('Hello');
    expect(h.host.textContent).toContain('(1 messages scoped)');
    expect(h.host.textContent).not.toContain('What can I help you tackle today?');
  });

  it('sends a message and shows the assistant reply', async () => {
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'Add take out trash');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(h.host.textContent).toContain('Add take out trash');
    expect(h.host.textContent).toContain('Done — task added.');
    expect(deps.pipeline).toHaveBeenCalledWith('/api/chat', expect.objectContaining({
      surface: 'bento-copilot',
      model: 'claude-haiku-5-5',
    }), expect.objectContaining({ headers: { Authorization: 'Bearer fixture-token' } }));
  });

  it('uses the Gemini Flash model when that tier is selected', async () => {
    deps.tier = 'gemini-flash';
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'plan dinners');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(deps.pipeline.mock.calls[0][1].model).toBe('gemini-3.6-flash');
    expect(deps.pipeline.mock.calls[0][2].timeoutMs).toBe(70_000);
  });

  it('uses the sonnet model for the sonnet tier', async () => {
    deps.tier = 'sonnet';
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'hi');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(deps.pipeline.mock.calls[0][1].model).toBe('claude-sonnet-5-5');
  });

  it('shows an error when the pipeline fails', async () => {
    deps.pipeline.mockResolvedValue({ ok: false, error: 'Hermes is down', data: undefined, rawText: '' });
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'hello');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(h.host.textContent).toContain('Hermes is down');
  });

  it('executes returned actions and appends their results', async () => {
    deps.pipeline.mockResolvedValue({
      ok: true,
      data: { text: 'Working on it.', actions: [{ type: 'addTask', params: { text: 'Take out trash' } }] },
      rawText: '',
    });
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'add a task');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(deps.executeAction).toHaveBeenCalledWith(
      { type: 'addTask', params: { text: 'Take out trash' } }, 'Michael',
      expect.anything(), 'u1', { allowMoney: true, privateTurn: false }
    );
    expect(h.host.textContent).toContain('Working on it.');
    expect(h.host.textContent).toContain('Saved: Task added');
    expect(h.host.textContent).not.toContain("I've updated the household stream");
  });

  it('tells the executor when any action in the reply is private', async () => {
    deps.pipeline.mockResolvedValue({
      ok: true,
      data: { text: 'Working on it.', actions: [
        { type: 'updateMemory', params: { note: 'ring size 6' } },
        { type: 'addTask', params: { text: 'Buy the ring', private: true } },
      ] },
      rawText: '',
    });
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'do both of these');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(deps.executeAction.mock.calls.map((call) => call[4].privateTurn)).toEqual([true, true]);
  });

  it('treats the reply as private when the person asked, even if the AI forgot to mark it', async () => {
    deps.pipeline.mockResolvedValue({
      ok: true,
      data: { text: 'Working on it.', actions: [{ type: 'addTask', params: { text: 'Buy the ring' } }] },
      rawText: '',
    });
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'keep this private: buy the ring');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(deps.executeAction.mock.calls[0][4].privateTurn).toBe(true);
  });

  it('denies admin actions for non-admin roles', async () => {
    deps.role = 'member';
    deps.pipeline.mockResolvedValue({
      ok: true,
      data: { text: 'Working on it.', actions: [{ type: 'manageMember', params: {} }] },
      rawText: '',
    });
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const input = h.host.querySelector('input') as HTMLInputElement;
    await typeInto(input, 'add a member');
    const form = h.host.querySelector('form') as HTMLFormElement;
    const { act } = await import('react');
    await act(async () => {
      form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    expect(deps.executeAction).not.toHaveBeenCalled();
    expect(h.host.textContent).toContain('Permission denied (admin required): manageMember');
  });

  it('clears the chat after confirmation and resets with the cleared message', async () => {
    deps.hydrate = [{ role: 'user', text: 'old chat', ts: 1 }];
    await renderEl(h, createElement(BentoHermesChatExpanded));
    await click(buttonByText(h.host, 'Clear Chat'));
    expect(deps.purge).toHaveBeenCalledWith('house-1', 'u1');
    expect(h.host.textContent).toContain('Chat history cleared. What should we organize next?');
    expect(h.host.textContent).not.toContain('old chat');
  });

  it('does not clear the chat when confirmation is declined', async () => {
    vi.stubGlobal('confirm', () => false);
    deps.hydrate = [{ role: 'user', text: 'old chat', ts: 1 }];
    await renderEl(h, createElement(BentoHermesChatExpanded));
    await click(buttonByText(h.host, 'Clear Chat'));
    expect(deps.purge).not.toHaveBeenCalled();
    expect(h.host.textContent).toContain('old chat');
  });

  it('disables send while the input is empty', async () => {
    await renderEl(h, createElement(BentoHermesChatExpanded));
    const submit = h.host.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(submit.disabled).toBe(true);
  });
});
