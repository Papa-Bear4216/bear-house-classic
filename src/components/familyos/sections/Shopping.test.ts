// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Shopping from './Shopping';
import {
  buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness,
} from '@/test/renderHarness';

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({
    currentUser: { id: 'u1', name: 'Michael' },
    currentRole: 'admin',
    householdMembers: [
      { id: 'u1', name: 'Michael', role: 'admin' },
      { id: 'k1', name: 'Julia', role: 'child' },
    ],
  }),
}));
vi.mock('@/lib/sync', () => ({
  onSyncUpdate: () => () => {},
  isWriteQueued: () => false,
}));

let h: Harness;

beforeEach(() => {
  localStorage.clear();
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
});

function tabCount(label: string): string {
  return (buttonByText(h.host, label).textContent || '').replace(/\s+/g, '');
}

describe('Shopping tabs', () => {
  it('shows every unpurchased item in exactly one tab, including unknown categories', async () => {
    localStorage.setItem('familyos_shopping', JSON.stringify([
      { id: '1', name: 'Milk', category: 'Groceries', completed: false },
      { id: '2', name: 'Bread', category: 'Groceries', completed: false },
      { id: '3', name: 'Soap', category: 'Household', completed: false },
      { id: '4', name: 'Detergent', category: 'Household', completed: false },
      { id: '5', name: 'Pencils', category: 'School', completed: false },
      { id: '6', name: 'Batteries', category: 'Other', completed: false },
      { id: '7', name: 'TEST gemini check', category: 'General', completed: false },
      { id: '8', name: 'Shampoo', category: 'Personal', completed: false },
      { id: '9', name: 'Calculator', category: 'school', completed: false },
      { id: '10', name: 'Eggs', category: 'Groceries', completed: true },
      { id: '11', name: 'Gone', category: 'Other', deletedAt: Date.now(), completed: false },
    ]));

    await renderEl(h, createElement(Shopping));

    // 9 unpurchased rows. Eggs is bought. Gone is deleted. Those stay out of the badges.
    expect(tabCount('Groceries')).toBe('Groceries2');
    expect(tabCount('Household')).toBe('Household3');
    expect(tabCount('School')).toBe('School2');
    expect(tabCount('Other')).toBe('Other2');

    expect(h.host.textContent).toContain('Milk');
    expect(h.host.textContent).not.toContain('TEST gemini check');
    expect(h.host.textContent).not.toContain('Shampoo');

    await click(buttonByText(h.host, 'Other'));
    expect(h.host.textContent).toContain('TEST gemini check');
    expect(h.host.textContent).toContain('Batteries');
    expect(h.host.textContent).not.toContain('Milk');
    expect(h.host.textContent).not.toContain('Shampoo');

    await click(buttonByText(h.host, 'Household'));
    expect(h.host.textContent).toContain('Shampoo');
    expect(h.host.textContent).toContain('Soap');
    expect(h.host.textContent).not.toContain('TEST gemini check');

    await click(buttonByText(h.host, 'School'));
    expect(h.host.textContent).toContain('Calculator');
    expect(h.host.textContent).toContain('Pencils');
    expect(h.host.textContent).not.toContain('Shampoo');
  });
});
