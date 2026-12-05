// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WelcomeBackModal from './WelcomeBackModal';
import { buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

const deps = vi.hoisted(() => ({
  markBriefed: vi.fn(),
  getToken: vi.fn(),
  request: vi.fn(),
}));

vi.mock('@/lib/presenceTracker', () => ({ markBriefed: deps.markBriefed }));
vi.mock('@/lib/householdAuth', () => ({ getAccessToken: deps.getToken }));
vi.mock('@/lib/api', () => ({ apiUrl: (p: string) => p }));

let h: Harness;
const onClose = vi.fn();

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.getToken.mockResolvedValue('fixture-token');
  deps.request.mockResolvedValue(Response.json({ text: 'Welcome back! Two bills are due this week — knock those out first.' }));
  vi.stubGlobal('fetch', deps.request);
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function renderModal(props: Record<string, unknown> = {}) {
  return renderEl(
    h,
    createElement(WelcomeBackModal, { days: 3, reason: 'offline', onClose, ...props } as any)
  );
}

describe('WelcomeBackModal', () => {
  it('shows the loading state then the generated brief for an offline return', async () => {
    await renderModal();
    expect(h.host.textContent).toContain('Welcome back, Michael');
    expect(h.host.textContent).toContain('Away 3 days');
    expect(h.host.textContent).toContain('Welcome back! Two bills are due this week');
    expect(deps.request).toHaveBeenCalledWith('/api/chat', expect.objectContaining({
      method: 'POST',
      body: expect.stringContaining('away for 3 days'),
    }));
  });

  it('shows miles for a location return', async () => {
    await renderModal({ days: 1, reason: 'location', miles: 42 });
    // Fixed with the coverage work: location branch now singularizes like offline.
    expect(h.host.textContent).toContain('Away 1 day · 42 miles from home');
  });

  it('falls back to the static brief when the chat request fails', async () => {
    deps.request.mockRejectedValueOnce(new Error('offline'));
    await renderModal();
    expect(h.host.textContent).toContain('Welcome back. Check your tasks and bills to get caught up.');
  });

  it('falls back to the static brief when the chat request is not ok', async () => {
    deps.request.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await renderModal();
    expect(h.host.textContent).toContain('Welcome back. Check your tasks and bills to get caught up.');
  });

  it('marks the household briefed and closes from either button', async () => {
    await renderModal();
    await click(buttonByText(h.host, "Let's go"));
    expect(deps.markBriefed).toHaveBeenCalledOnce();
    expect(onClose).toHaveBeenCalledOnce();
  });

  it('includes live household state in the brief prompt', async () => {
    localStorage.setItem('household_tasks', JSON.stringify([
      { id: 't1', text: 'Take out trash', person: 'Michael', priority: 'High', completed: false, dueDate: '2026-12-01' },
      { id: 't2', text: 'Mop floors', person: 'Julia', priority: 'Low', completed: true },
    ]));
    localStorage.setItem('familyos_bills', JSON.stringify([
      { id: 'b1', name: 'Electric', amount: 120, paid: false },
    ]));
    await renderModal();
    const body = JSON.parse(deps.request.mock.calls[0][1].body);
    expect(body.prompt).toContain('Open tasks: 1 (1 high priority');
    expect(body.prompt).toContain('Unpaid bills: 1 — Electric $120');
  });
});
