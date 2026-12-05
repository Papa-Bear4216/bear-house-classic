// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WebhookTokenControl } from './WebhookTokenControl';
import { buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

const deps = vi.hoisted(() => ({ authed: vi.fn() }));

vi.mock('@/lib/householdAuth', () => ({ authedFetch: deps.authed }));

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('WebhookTokenControl', () => {
  it('offers rotation when a token already exists', async () => {
    deps.authed.mockResolvedValue(Response.json({ hasToken: true }));
    await renderEl(h, createElement(WebhookTokenControl));
    expect(buttonByText(h.host, 'Rotate webhook token')).toBeTruthy();
    expect(h.host.textContent).not.toContain('No token set yet.');
  });

  it('offers generation and an empty-state note when no token exists', async () => {
    deps.authed.mockResolvedValue(Response.json({ hasToken: false }));
    await renderEl(h, createElement(WebhookTokenControl));
    expect(buttonByText(h.host, 'Generate webhook token')).toBeTruthy();
    expect(h.host.textContent).toContain('No token set yet.');
  });

  it('shows the new token once after generating it without a confirm', async () => {
    deps.authed
      .mockResolvedValueOnce(Response.json({ hasToken: false }))
      .mockResolvedValueOnce(Response.json({ token: 'whsec_fixture_123' }));
    await renderEl(h, createElement(WebhookTokenControl));
    await click(buttonByText(h.host, 'Generate webhook token'));
    expect(h.host.textContent).toContain('Copy this now. It will not be shown again.');
    expect(h.host.querySelector('code')?.textContent).toBe('whsec_fixture_123');
    expect(h.host.textContent).not.toContain('No token set yet.');
  });

  it('asks for confirmation before rotating an existing token', async () => {
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    deps.authed.mockResolvedValue(Response.json({ hasToken: true }));
    await renderEl(h, createElement(WebhookTokenControl));
    await click(buttonByText(h.host, 'Rotate webhook token'));
    expect(confirm).toHaveBeenCalledOnce();
    expect(deps.authed).toHaveBeenCalledTimes(1); // status only, no rotate
    confirm.mockReturnValue(true);
    await click(buttonByText(h.host, 'Rotate webhook token'));
    expect(deps.authed).toHaveBeenCalledTimes(2);
    expect(deps.authed).toHaveBeenLastCalledWith('/api/webhook-token', {
      method: 'POST', body: JSON.stringify({ action: 'rotate' }),
    });
  });

  it('shows an error when rotation fails', async () => {
    deps.authed
      .mockResolvedValueOnce(Response.json({ hasToken: false }))
      .mockResolvedValueOnce(new Response(JSON.stringify({ error: 'rate limited' }), { status: 500 }));
    await renderEl(h, createElement(WebhookTokenControl));
    await click(buttonByText(h.host, 'Generate webhook token'));
    expect(h.host.textContent).toContain('rate limited');
    expect(h.host.querySelector('code')).toBeNull();
  });

  it('keeps the generate label when the status check fails', async () => {
    deps.authed.mockRejectedValueOnce(new Error('offline'));
    await renderEl(h, createElement(WebhookTokenControl));
    expect(buttonByText(h.host, 'Generate webhook token')).toBeTruthy();
  });
});
