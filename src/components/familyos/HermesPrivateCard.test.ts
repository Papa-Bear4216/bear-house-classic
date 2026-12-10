// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HermesPrivateCard from './HermesPrivateCard';
import { buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

const changePrivate = vi.fn(async () => ({ ok: true as const }));
vi.mock('@/lib/hermesPrivate', async (original) => ({
  ...(await original<typeof import('@/lib/hermesPrivate')>()),
  changePrivate: (...args: unknown[]) => changePrivate(...(args as [])),
}));
vi.mock('@/lib/sync', () => ({ onSyncUpdate: () => () => {}, pushToCloud: async () => {} }));

let h: Harness;

beforeEach(() => {
  localStorage.clear();
  changePrivate.mockClear();
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
});

describe('HermesPrivateCard', () => {
  it('shows nothing when there are no private items', async () => {
    await renderEl(h, createElement(HermesPrivateCard, { memberId: 'me' }));
    expect(h.host.firstChild).toBeNull();
  });

  it('lists my private items and not another person\'s', async () => {
    localStorage.setItem('household_tasks:owner:me', JSON.stringify([{ id: '1', text: 'Buy the ring', sharedWithName: 'Sam' }]));
    localStorage.setItem('familyos_shopping:owner:me', JSON.stringify([{ id: '2', name: 'Candles', sharedByName: 'Alex' }]));
    localStorage.setItem('household_tasks:owner:someone-else', JSON.stringify([{ id: '3', text: 'Not mine' }]));
    localStorage.setItem('household_tasks', JSON.stringify([{ id: '4', text: 'Family chore' }]));

    await renderEl(h, createElement(HermesPrivateCard, { memberId: 'me' }));

    const text = h.host.textContent ?? '';
    expect(text).toContain('Buy the ring');
    expect(text).toContain('Shared with Sam');
    expect(text).toContain('Candles');
    expect(text).toContain('From Alex');
    expect(text).not.toContain('Not mine');
    expect(text).not.toContain('Family chore');
  });

  it('deletes through the private route', async () => {
    localStorage.setItem('household_tasks:owner:me', JSON.stringify([{ id: '1', text: 'Buy the ring' }]));
    await renderEl(h, createElement(HermesPrivateCard, { memberId: 'me' }));
    await click(buttonByText(h.host, 'Delete'));
    expect(changePrivate).toHaveBeenCalledWith('delete', 'household_tasks', '1');
  });
});
