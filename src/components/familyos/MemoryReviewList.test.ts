// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryReviewList } from './MemoryReviewList';
import { buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

const deps = vi.hoisted(() => ({ authed: vi.fn<typeof fetch>() }));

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

const NOTES = [
  { id: 'n1', text: 'Likes pizza on Fridays', kind: 'preference', subject_member_id: 'm1' },
  { id: 'n2', text: 'Bedtime is 8pm', kind: 'routine' },
];

function mockList(notes = NOTES) {
  deps.authed.mockResolvedValue(Response.json({ notes }));
}

describe('MemoryReviewList', () => {
  it('lists pending memories with kind and member-specific marker', async () => {
    mockList();
    await renderEl(h, createElement(MemoryReviewList));
    expect(h.host.textContent).toContain('Hermes is unsure about these — keep or drop');
    expect(h.host.textContent).toContain('Likes pizza on Fridays');
    expect(h.host.textContent).toContain('preference · member-specific');
    expect(h.host.textContent).toContain('Bedtime is 8pm');
    expect(deps.authed).toHaveBeenCalledWith('/api/memory', {
      method: 'POST', body: JSON.stringify({ action: 'listPending' }),
    });
  });

  it('keeps a memory and removes it from the list', async () => {
    mockList();
    deps.authed.mockResolvedValueOnce(Response.json({ notes: NOTES }));
    await renderEl(h, createElement(MemoryReviewList));
    const article = Array.from(h.host.querySelectorAll('article')).find((a) => a.textContent?.includes('Likes pizza'));
    await click(article?.querySelector('button'));
    expect(deps.authed).toHaveBeenLastCalledWith('/api/memory', {
      method: 'POST', body: JSON.stringify({ action: 'setStatus', id: 'n1', status: 'active' }),
    });
    expect(h.host.textContent).not.toContain('Likes pizza on Fridays');
    expect(h.host.textContent).toContain('Bedtime is 8pm');
  });

  it('drops a memory and removes it from the list', async () => {
    mockList();
    await renderEl(h, createElement(MemoryReviewList));
    const article = Array.from(h.host.querySelectorAll('article')).find((a) => a.textContent?.includes('Bedtime is 8pm'));
    const drop = Array.from(article?.querySelectorAll('button') || []).find((b) => b.textContent?.includes('Drop'));
    await click(drop);
    expect(deps.authed).toHaveBeenLastCalledWith('/api/memory', {
      method: 'POST', body: JSON.stringify({ action: 'setStatus', id: 'n2', status: 'archived' }),
    });
    expect(h.host.textContent).not.toContain('Bedtime is 8pm');
  });

  it('shows the empty state when nothing is pending', async () => {
    mockList([]);
    await renderEl(h, createElement(MemoryReviewList));
    expect(h.host.textContent).toContain('Nothing needs review.');
  });

  it('shows a load error when the list request fails', async () => {
    deps.authed.mockResolvedValueOnce(new Response(null, { status: 500 }));
    await renderEl(h, createElement(MemoryReviewList));
    expect(h.host.querySelector('[role="alert"]')?.textContent).toBe('Unable to load memory review items.');
    expect(h.host.textContent).not.toContain('Nothing needs review.');
  });

  it('shows an update error and keeps the note when setStatus fails', async () => {
    mockList();
    await renderEl(h, createElement(MemoryReviewList));
    expect(h.host.textContent).toContain('Likes pizza on Fridays');
    deps.authed.mockResolvedValueOnce(new Response(null, { status: 500 }));
    const article = Array.from(h.host.querySelectorAll('article')).find((a) => a.textContent?.includes('Likes pizza'));
    await click(article?.querySelector('button'));
    expect(h.host.querySelector('[role="alert"]')?.textContent).toBe('Unable to update this memory.');
    expect(h.host.textContent).toContain('Likes pizza on Fridays');
  });

  it('ignores a non-array notes payload', async () => {
    deps.authed.mockResolvedValueOnce(Response.json({ notes: 'nope' }));
    await renderEl(h, createElement(MemoryReviewList));
    expect(h.host.textContent).toContain('Nothing needs review.');
  });
});
