import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYS } from './familyos';
import { buildSystemPrompt, extractClientSnapshot } from './hermesPrompt';

describe('Hermes client prompt', () => {
  const family = [{ id: 'member-1', name: 'Robin', role: 'admin' }];
  const data = new Map<string, string>();

  beforeEach(() => {
    data.clear();
    vi.stubGlobal('localStorage', { getItem: (key: string) => data.get(key) ?? null });
    data.set('familyos_bills', JSON.stringify([
      { name: 'Internet fixture', amount: 47, paid: false },
      { name: 'Paid fixture', amount: 5, paid: true },
    ]));
    data.set('familyos_expenses', JSON.stringify([
      { notes: 'Groceries fixture', amount: 13, date: '2026-10-22' },
    ]));
  });

  afterEach(() => vi.unstubAllGlobals());

  it.each(['admin', 'superadmin'])('includes unpaid bills and spending for %s', (role) => {
    const prompt = buildSystemPrompt(family, 'Robin', role);
    expect(prompt).toContain('Internet fixture $47');
    expect(prompt).toContain('Groceries fixture $13');
    expect(prompt).not.toContain('Paid fixture');
  });

  it.each(['child', 'pet', undefined])('omits billing and spending for %s', (role) => {
    const prompt = buildSystemPrompt(family, undefined, role);
    expect(prompt).toContain('BILLS UNPAID: not available to this account');
    expect(prompt).toContain('FINANCE: not available to this account');
    expect(prompt).not.toContain('Internet fixture');
    expect(prompt).not.toContain('Groceries fixture');
  });

  it('summarizes current tasks, open promises, and incomplete shopping', () => {
    data.set(KEYS.tasks, JSON.stringify([
      { id: 'task-0010', text: 'Pack lunch', person: 'Robin', priority: 'High', dueDate: 1 },
      { id: 'task-0020', text: 'Wash towels', person: 'Robin', priority: 'Medium' },
      { text: 'Archived fixture', priority: 'High', completed: true },
    ]));
    data.set(KEYS.promises, JSON.stringify([{ person: 'Robin', text: 'Read a story' }]));
    data.set('familyos_shopping', JSON.stringify([{ name: 'Oats', quantity: '2' }, { name: 'Tea', completed: true }]));

    const prompt = buildSystemPrompt(family, 'Robin', 'admin');
    expect(prompt).toContain('[0010] "Pack lunch"');
    expect(prompt).toContain('[0020] "Wash towels"');
    expect(prompt).toContain('OVERDUE: 1 tasks');
    expect(prompt).toContain('Robin: "Read a story"');
    expect(prompt).toContain('Oats ×2');
    expect(prompt).not.toContain('Archived fixture');
    expect(prompt).not.toContain('Tea ×');
  });

  it('forwards live data while removing identity, instructions, and cached memory', () => {
    const snapshot = extractClientSnapshot([
      'Persona fixture', 'LIVE DATA', '', 'SHOPPING: Oats', '', 'MY MEMORY',
      'Cached fixture', '', 'HOUSEHOLD BRAIN: Use the checklist', '', 'INSTRUCTIONS', 'Instruction fixture',
    ].join('\n'));
    expect(snapshot).toContain('SHOPPING: Oats');
    expect(snapshot).toContain('HOUSEHOLD BRAIN: Use the checklist');
    for (const phrase of ['Persona fixture', 'Cached fixture', 'Instruction fixture']) {
      expect(snapshot).not.toContain(phrase);
    }
    expect(extractClientSnapshot('LIVE DATA without an end marker')).toBe('');
  });
});
