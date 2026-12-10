// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HermesChat from './HermesChat';
import {
  buttonByText, click, hasButton, renderEl, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  voiceUnlocked: false,
  tier: 'haiku' as string,
  neutralFlag: false,
  brief: [] as { emoji: string; text: string }[],
  memoryNotes: [] as string[],
  clearMemory: vi.fn(),
  executeAction: vi.fn(),
  parseReply: { text: '', actions: [] as any[] },
  request: vi.fn(),
  voice: {
    supported: false,
    speak: vi.fn(),
    stopListening: vi.fn(),
    startListening: vi.fn(),
    stopSpeaking: vi.fn(),
  },
}));

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: { id: 'u1', name: 'Michael', canControlDevices: true },
    currentRole: deps.role,
    householdMembers: [{ id: 'u1', name: 'Michael', role: 'admin' }, { id: 'k1', name: 'Abriana', role: 'child' }],
    voiceUnlocked: deps.voiceUnlocked,
    hermesModelTier: deps.tier,
  }),
}));
vi.mock('@/components/bento/BentoGridContext', () => ({ useOptionalBentoGrid: () => null }));
vi.mock('@/lib/featureFlags', () => ({ useFeatureFlag: (key: string) => (key === 'hermes_neutral' ? deps.neutralFlag : false) }));
vi.mock('@/lib/hermesReply', () => ({ parseHermesReply: () => deps.parseReply }));
vi.mock('@/lib/hermesPrompt', () => ({ buildSystemPrompt: () => 'system prompt', extractClientSnapshot: () => ({}) }));
vi.mock('@/lib/hermesActionExecutor', () => ({ executeAction: deps.executeAction }));
vi.mock('@/lib/householdAuth', () => ({ getAccessToken: async () => 'fixture-token' }));
vi.mock('@/components/familyos/sections/mealPlannerShared', () => ({
  defaultPlan: {}, MEALS_STORAGE_KEY: 'meals', applyMealCooked: () => ({}),
}));
vi.mock('@/components/familyos/sections/carMaintenanceKeys', () => ({ CARS_STORAGE_KEY: 'cars' }));
vi.mock('@/lib/hermesActions', () => ({ runGenericAction: vi.fn(), setMealPlanAction: vi.fn() }));
vi.mock('@/lib/api', () => ({ apiUrl: (p: string) => p }));
vi.mock('@/lib/voice', () => ({ getVoiceProvider: () => deps.voice }));
vi.mock('@/lib/hermesMemory', () => ({
  loadHermesMemory: async () => deps.memoryNotes,
  ensureHermesMemoryLoaded: async () => {},
  cachedHermesMemory: () => deps.memoryNotes,
  addHermesMemory: async () => true,
  clearHermesMemory: deps.clearMemory,
}));
vi.mock('@/lib/hermesWeather', () => ({ loadHermesWeather: async () => {} }));
vi.mock('@/lib/morningBrief', () => ({ buildMorningBrief: () => deps.brief }));
vi.mock('./sections/BiffToneCheckModal', () => ({ default: () => null }));
vi.mock('@/components/calm-reply/CalmReplyModal', () => ({
  default: ({ open, initialText }: { open: boolean; initialText?: string }) =>
    open ? createElement('div', null, `TEST_CALM_MODAL:${initialText || ''}`) : null,
}));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.voiceUnlocked = false;
  deps.tier = 'haiku';
  deps.neutralFlag = false;
  deps.brief = [];
  deps.memoryNotes = [];
  deps.parseReply = { text: '', actions: [] };
  deps.voice.supported = false;
  deps.request.mockResolvedValue(Response.json({ text: 'Hello from Hermes' }));
  vi.stubGlobal('fetch', deps.request);
  vi.stubGlobal('confirm', () => true);
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

async function openChat() {
  await renderEl(h, createElement(HermesChat));
  await click(h.host.querySelector('button[title="Ask Hermes"]'));
}

async function sendMessage(text: string) {
  const input = h.host.querySelector('input[placeholder="Ask or tell Hermes anything…"]') as HTMLInputElement;
  await typeInto(input, text);
  const sendBtn = h.host.querySelector('svg.lucide-send')?.closest('button') as HTMLButtonElement;
  await click(sendBtn);
}

describe('HermesChat', () => {
  it('toggles the panel with starters and an empty state', async () => {
    await renderEl(h, createElement(HermesChat));
    expect(h.host.textContent).not.toContain('Hermes Copilot');
    await click(h.host.querySelector('button[title="Ask Hermes"]'));
    expect(h.host.textContent).toContain('Hermes Copilot');
    expect(h.host.textContent).toContain('Active & learning…');
    expect(h.host.textContent).toContain("What's on my plate today?");
    expect(h.host.textContent).toContain('Add: take out trash');
    await click(h.host.querySelector('button[title="Ask Hermes"]'));
    expect(h.host.textContent).not.toContain('Hermes Copilot');
  });

  it('greets with the morning brief once per day on first open', async () => {
    deps.brief = [{ emoji: '⚠️', text: 'Trash is overdue' }];
    await openChat();
    expect(h.host.textContent).toContain("Hey Michael. Here's the lay of the land today:");
    expect(h.host.textContent).toContain('Trash is overdue');
    expect(h.host.textContent).toContain('Want me to dive into any of these?');
    // A fresh mount later the same day does not repeat the greeting.
    await renderEl(h, createElement(HermesChat));
    await click(h.host.querySelector('button[title="Ask Hermes"]'));
    expect(h.host.textContent).not.toContain("Here's the lay of the land today:");
  });

  it('sends a message and shows the reply', async () => {
    await openChat();
    await sendMessage('What is for dinner?');
    expect(deps.request).toHaveBeenCalledWith('/api/chat', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('What is for dinner?'),
    }));
    expect(JSON.parse(deps.request.mock.calls[0][1].body).model).toBe('claude-haiku-5-5');
    expect(h.host.textContent).toContain('What is for dinner?');
    expect(h.host.textContent).toContain('Hello from Hermes');
  });

  it('sends a starter chip prompt', async () => {
    await openChat();
    await click(buttonByText(h.host, 'Any overdue tasks?'));
    expect(deps.request).toHaveBeenCalledOnce();
    expect(h.host.textContent).toContain('Any overdue tasks?');
  });

  it('executes actions from the reply and shows their results', async () => {
    deps.request.mockResolvedValue(Response.json({
      text: 'Working on it.',
      actions: [{ type: 'addTask', params: { text: 'Take out trash' } }],
    }));
    deps.executeAction.mockResolvedValue({ result: 'Task added', ok: true });
    await openChat();
    await sendMessage('add a task');
    expect(deps.executeAction).toHaveBeenCalledWith(
      { type: 'addTask', params: { text: 'Take out trash' } }, 'Michael',
      expect.anything(), 'u1', { allowMoney: true, privateTurn: false }
    );
    expect(h.host.textContent).toContain('📋 Task added');
  });

  it('tells the executor when any action in the reply is private', async () => {
    deps.request.mockResolvedValue(Response.json({
      text: 'Working on it.',
      actions: [
        { type: 'updateMemory', params: { note: 'ring size 6' } },
        { type: 'addTask', params: { text: 'Buy the ring', private: true } },
      ],
    }));
    deps.executeAction.mockResolvedValue({ result: 'ok', ok: true });
    await openChat();
    await sendMessage('do both of these');
    expect(deps.executeAction.mock.calls.map((call) => call[4].privateTurn)).toEqual([true, true]);
  });

  it('treats the reply as private when the person asked, even if the AI forgot to mark it', async () => {
    deps.request.mockResolvedValue(Response.json({
      text: 'Working on it.',
      actions: [{ type: 'addTask', params: { text: 'Buy the ring' } }],
    }));
    deps.executeAction.mockResolvedValue({ result: 'ok', ok: true });
    await openChat();
    await sendMessage('keep this private: buy the ring');
    expect(deps.executeAction.mock.calls[0][4].privateTurn).toBe(true);
  });

  it('denies admin-only actions for child roles', async () => {
    deps.role = 'member';
    deps.request.mockResolvedValue(Response.json({
      text: 'Working on it.',
      actions: [{ type: 'addBill', params: { name: 'Electric', amount: 50 } }],
    }));
    await openChat();
    await sendMessage('add a bill');
    expect(deps.executeAction).not.toHaveBeenCalled();
    expect(h.host.textContent).toContain('Permission denied (admin required)');
  });

  it('sends the selected Gemini model', async () => {
    deps.tier = 'gemini-flash';
    await openChat();
    await sendMessage('Plan three dinners');
    expect(JSON.parse(deps.request.mock.calls[0][1].body).model).toBe('gemini-3.6-flash');
  });

  it('shows the server error text instead of a generic failure', async () => {
    deps.request.mockResolvedValueOnce(Response.json(
      { error: 'Claude is out of quota or rate-limited, and no Gemini key is configured.' },
      { status: 429 },
    ));
    await openChat();
    await sendMessage('plan dinners');
    expect(h.host.textContent).toContain('Claude is out of quota or rate-limited');
  });

  it('reports a server error and a network error in the chat', async () => {
    deps.request.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await openChat();
    await sendMessage('hello');
    expect(h.host.textContent).toContain('Hermes could not complete that request. Try again.');
    deps.request.mockRejectedValueOnce(new Error('offline'));
    await sendMessage('hello again');
    expect(h.host.textContent).toContain('Network error. Check your connection.');
  });

  it('clears the chat', async () => {
    await openChat();
    await sendMessage('hello');
    expect(hasButton(h.host, 'clear chat')).toBe(true);
    await click(buttonByText(h.host, 'clear chat'));
    expect(h.host.textContent).not.toContain('Hello from Hermes');
    expect(h.host.textContent).toContain('I coordinate tasks, meals, shopping, and home devices.');
  });

  it('toggles neutral co-parent mode when the flag is on', async () => {
    deps.neutralFlag = true;
    await openChat();
    expect(hasButton(h.host, 'Neutral')).toBe(true);
    await click(buttonByText(h.host, 'Neutral'));
    expect(h.host.textContent).toContain('BIFF Neutral Mode Active');
    expect(hasButton(h.host, 'Tone Check Draft')).toBe(true);
    await click(buttonByText(h.host, 'Neutral'));
    expect(h.host.textContent).not.toContain('BIFF Neutral Mode Active');
  });

  it('shows the memory count and clears household memory for admins', async () => {
    deps.memoryNotes = ['likes tacos', 'allergic to peanuts', 'bedtime 8pm'];
    await openChat();
    expect(h.host.textContent).toContain('3 memories learned');
    await click(buttonByText(h.host, 'forget'));
    expect(deps.clearMemory).toHaveBeenCalledOnce();
    expect(h.host.textContent).toContain('Active & learning…');
  });

  it('toggles voice output and persists the preference', async () => {
    await openChat();
    const voiceBtn = h.host.querySelector('button[title="Voice replies off"]');
    expect(voiceBtn).toBeTruthy();
    await click(voiceBtn);
    expect(localStorage.getItem('hermes_voice_output')).toBe('1');
    expect(h.host.querySelector('button[title="Voice replies on"]')).toBeTruthy();
    await click(h.host.querySelector('button[title="Voice replies on"]'));
    expect(localStorage.getItem('hermes_voice_output')).toBe('0');
    expect(deps.voice.stopSpeaking).toHaveBeenCalled();
  });

  it('opens the voice unlock panel and rejects a bad code', async () => {
    await openChat();
    await click(buttonByText(h.host, 'upgrade'));
    const codeInput = h.host.querySelector('input[placeholder="6-digit code"]') as HTMLInputElement;
    expect(codeInput).toBeTruthy();
    await typeInto(codeInput, '12345');
    expect((buttonByText(h.host, 'Unlock') as HTMLButtonElement).disabled).toBe(true);
    await typeInto(codeInput, '123456');
    expect((buttonByText(h.host, 'Unlock') as HTMLButtonElement).disabled).toBe(false);
    deps.request.mockResolvedValueOnce(new Response(null, { status: 403 }));
    await click(buttonByText(h.host, 'Unlock'));
    expect(codeInput.className).toContain('border-rose-500');
  });

  it('listens by voice and sends the transcript', async () => {
    deps.voice.supported = true;
    deps.voice.startListening.mockImplementation((onTranscript: (t: string) => void) => {
      onTranscript('take out the trash');
    });
    await openChat();
    const micBtn = h.host.querySelector('button[title="Speak to Hermes"]');
    expect(micBtn).toBeTruthy();
    await click(micBtn);
    expect(deps.voice.startListening).toHaveBeenCalledOnce();
    expect(deps.request).toHaveBeenCalledOnce();
    expect(h.host.textContent).toContain('take out the trash');
  });

  it('offers Calm Reply from chat even when hermes_neutral is OFF', async () => {
    deps.neutralFlag = false;
    await openChat();
    expect(hasButton(h.host, 'Calm Reply')).toBe(true);

    await sendMessage('TEST Help me reply calmly to this: TEST_TENSE_DRAFT');
    expect(hasButton(h.host, 'Open Calm Reply')).toBe(true);

    await click(buttonByText(h.host, 'Open Calm Reply'));
    expect(h.host.textContent).toContain('TEST_CALM_MODAL:TEST_TENSE_DRAFT');
  });
});
