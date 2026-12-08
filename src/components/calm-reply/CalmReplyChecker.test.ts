// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buttonByText,
  click,
  hasButton,
  renderEl,
  setupHarness,
  teardownHarness,
  typeIntoTextarea,
  type Harness,
} from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  getAccessToken: vi.fn(),
  flags: {
    custody_calendar: false,
    hermes_neutral: false,
  } as Record<string, boolean>,
  request: vi.fn(),
}));

vi.mock('@/lib/householdAuth', () => ({
  getAccessToken: deps.getAccessToken,
}));

vi.mock('@/lib/featureFlags', () => ({
  useFeatureFlag: (key: string) => !!deps.flags[key],
}));

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentRole: 'admin',
    householdMembers: [
      { id: 'TEST_U1', name: 'TEST_PARENT', role: 'admin' },
      { id: 'TEST_K1', name: 'TEST_CHILD', role: 'child' },
    ],
  }),
}));

vi.mock('@/components/familyos/sections/CustodyCalendar', () => ({
  default: () => createElement('div', null, 'TEST_CUSTODY_CALENDAR'),
}));
vi.mock('@/components/familyos/sections/HealthHub', () => ({
  MedsTab: () => createElement('div', null, 'TEST_MEDS_TAB'),
}));
vi.mock('@/components/familyos/sections/KidsHub', () => ({
  HomeworkTab: () => createElement('div', null, 'TEST_HOMEWORK_TAB'),
}));
vi.mock('@/components/familyos/sections/KidRoom', () => ({
  default: () => createElement('div', null, 'TEST_KID_ROOM'),
}));

import { CalmReplyChecker } from './CalmReplyChecker';
import { CoParentDeck } from '@/components/familyos/sections/CoParentDeck';

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.flags.custody_calendar = false;
  deps.flags.hermes_neutral = false;
  deps.getAccessToken.mockResolvedValue('TEST_TOKEN');
  vi.stubGlobal('fetch', deps.request);
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.unstubAllGlobals();
});

describe('CalmReplyChecker & CoParentDeck integration', () => {
  it('works in-app with co-parenting flags OFF', async () => {
    deps.request.mockResolvedValueOnce(
      Response.json({
        deescalated: 'TEST_CALM_TEACHER_REPLY',
        changesMade: ['Removed blame', 'Kept the question clear'],
        isFallback: false,
      }),
    );

    await renderEl(h, createElement(CalmReplyChecker, { surface: 'app' }));
    expect(h.host.textContent).toContain('Teacher / School');
    expect(h.host.textContent).toContain('Brief, Informative, Friendly, Firm');

    const textarea = h.host.querySelector('textarea') as HTMLTextAreaElement;
    await typeIntoTextarea(textarea, 'TEST_DRAFT You never reply to my emails!!!');
    await click(buttonByText(h.host, 'Make it calm'));

    expect(h.host.textContent).toContain('TEST_CALM_TEACHER_REPLY');
    expect(h.host.textContent).toContain('What changed');
    expect(buttonByText(h.host, 'Copy reply')).toBeTruthy();
  });

  it('ignores a rewrite response started for the previous recipient', async () => {
    let resolveResponse!: (response: Response) => void;
    deps.request.mockImplementationOnce(() => new Promise<Response>((resolve) => {
      resolveResponse = resolve;
    }));

    await renderEl(h, createElement(CalmReplyChecker, {
      surface: 'app',
      initialText: 'TEST_DRAFT Please send the update.',
    }));
    await click(buttonByText(h.host, 'Make it calm'));
    expect(buttonByText(h.host, 'Calming it down')).toBeTruthy();

    resolveResponse(Response.json({
      deescalated: 'TEST_STALE_REWRITE',
      changesMade: [],
      isFallback: false,
    }));
    await click(buttonByText(h.host, 'Landlord / Neighbor'));

    expect(buttonByText(h.host, 'Make it calm')).toBeTruthy();
    expect(h.host.textContent).not.toContain('TEST_STALE_REWRITE');
  });

  it('works on the public surface logged out without touching auth or localStorage, and shows 429 rate-limit message', async () => {
    deps.request.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'Too many checks right now. Try again in 45s.', retryAfterSeconds: 45 }), {
        status: 429,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await renderEl(h, createElement(CalmReplyChecker, { surface: 'public', showPrivacyNotice: true }));
    expect(h.host.textContent).toContain('nothing you paste is stored or logged');

    const textarea = h.host.querySelector('textarea') as HTMLTextAreaElement;
    await typeIntoTextarea(textarea, 'TEST_PUBLIC_DRAFT');
    await click(buttonByText(h.host, 'Make it calm'));

    expect(deps.getAccessToken).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
    expect(h.host.textContent).toContain('Too many checks right now. Try again in 45s.');
  });

  it('keeps the co-parenting BIFF path working via the shared component when hermes_neutral is ON', async () => {
    deps.flags.hermes_neutral = false;
    await renderEl(h, createElement(CoParentDeck));
    expect(hasButton(h.host, 'BIFF Tone Check')).toBe(false);

    deps.flags.hermes_neutral = true;
    await renderEl(h, createElement(CoParentDeck));
    expect(hasButton(h.host, 'BIFF Tone Check')).toBe(true);
    await click(buttonByText(h.host, 'BIFF Tone Check'));
    expect(document.body.textContent).toContain('BIFF Co-Parent Tone Assistant');
  });

  it('ignores a stale in-flight rewrite when the recipient changes mid-request', async () => {
    let resolvePending!: (value: Response) => void;
    deps.request.mockImplementationOnce(
      () =>
        new Promise<Response>((resolve) => {
          resolvePending = resolve;
        }),
    );

    await renderEl(h, createElement(CalmReplyChecker, { surface: 'app' }));
    const textarea = h.host.querySelector('textarea') as HTMLTextAreaElement;
    await typeIntoTextarea(textarea, 'TEST_DRAFT Why is this still broken?!');
    await click(buttonByText(h.host, 'Make it calm'));
    expect(h.host.textContent).toContain('Calming it down...');

    await click(buttonByText(h.host, 'Teacher / School'));
    expect(h.host.textContent).toContain('Make it calm');
    expect(h.host.textContent).not.toContain('Calming it down...');

    resolvePending(
      Response.json({
        deescalated: 'TEST_STALE_REWRITE',
        changesMade: ['TEST_STALE_CHANGE'],
        isFallback: false,
      }),
    );
    await Promise.resolve();
    await Promise.resolve();

    expect(h.host.textContent).not.toContain('TEST_STALE_REWRITE');
  });
});
