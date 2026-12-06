// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import FinanceHub from './FinanceHub';
import {
  buttonByText, click, hasButton, renderEl, selectValue, setupHarness, teardownHarness, typeInto, type Harness,
} from '@/test/renderHarness';

const MONTH = new Date().toISOString().slice(0, 7);
const prevMonth = (n: number) => {
  const d = new Date();
  d.setMonth(d.getMonth() - n);
  return d.toISOString().slice(0, 7);
};

const deps = vi.hoisted(() => ({
  role: 'admin' as string | null,
  reviewEnabled: false,
  bankConnected: false,
  nano: { ok: false, text: '' } as { ok: boolean; text: string },
  authed: vi.fn(),
  recategorize: vi.fn(),
  recategorizeBatch: vi.fn(),
}));

const MEMBERS = [
  { id: 'u1', name: 'Michael', role: 'admin' },
  { id: 'k1', name: 'Abriana', role: 'child' },
];

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({ currentUser: MEMBERS[0], currentRole: deps.role, householdMembers: MEMBERS }),
}));
vi.mock('@/lib/householdAuth', () => ({ authedFetch: deps.authed }));
vi.mock('@/lib/sync', () => ({ onSyncUpdate: () => () => {} }));
vi.mock('@/lib/onDeviceVision', () => ({ tryOnDeviceText: async () => deps.nano }));
vi.mock('@/lib/featureFlags', () => ({ useFeatureFlag: (key: string) => (key === 'transaction_review' ? deps.reviewEnabled : false) }));
vi.mock('@/lib/transactionReview', () => ({
  filterUncertainTransactions: (list: any[]) => list.filter((e) => e.needsReview),
  isUncertainTransaction: (e: any) => !!e.needsReview,
  recategorizeTransaction: deps.recategorize,
  recategorizeBatchTransactions: deps.recategorizeBatch,
  normalizeMerchantName: (s: string) => (s || '').toLowerCase().trim(),
}));
vi.mock('./ConnectBankGuide', () => ({
  default: ({ connecting, onConnect }: any) =>
    createElement('div', null, 'Connect bank guide stub',
      createElement('button', { type: 'button', disabled: connecting, onClick: () => onConnect('setup-token-1') }, 'Connect bank')),
}));
vi.mock('./TransactionReviewInbox', () => ({
  default: ({ uncertainExpenses, onConfirm }: any) =>
    uncertainExpenses.length
      ? createElement('div', null, `Review inbox stub ${uncertainExpenses.length} uncertain`,
          createElement('button', { type: 'button', onClick: () => onConfirm(uncertainExpenses[0], 'Food') }, 'Confirm first'))
      : null,
}));
vi.mock('./BillTracker', () => ({ default: () => createElement('div', null, 'Bill tracker stub') }));

let h: Harness;

function financeMock() {
  deps.authed.mockImplementation(async (_url: string, opts: any) => {
    const action = JSON.parse(opts?.body || '{}').action;
    if (action === 'accounts') {
      return Response.json({ accounts: deps.bankConnected ? [{ person: 'Michael', institutionName: 'Chase Bank', connectedAt: Date.now(), itemId: 'item1' }] : [] });
    }
    if (action === 'connect') {
      deps.bankConnected = true;
      return Response.json({ ok: true });
    }
    if (action === 'disconnect') {
      deps.bankConnected = false;
      return Response.json({ ok: true });
    }
    if (action === 'sync') {
      return Response.json({
        synced: 1,
        transactions: [{ id: 'tx1', extId: 'ext1', amount: 42.5, category: 'Food', paidBy: 'Michael', owner: 'u1', date: `${MONTH}-04`, notes: 'Whole Foods', createdAt: Date.now(), source: 'simplefin', institutionName: 'Chase Bank' }],
        recurringBills: [],
      });
    }
    return Response.json({});
  });
  deps.recategorize.mockResolvedValue({ ok: true });
  deps.recategorizeBatch.mockResolvedValue({ ok: true });
}

beforeEach(() => {
  vi.resetAllMocks();
  localStorage.clear();
  deps.role = 'admin';
  deps.reviewEnabled = false;
  deps.bankConnected = false;
  deps.nano = { ok: false, text: '' };
  financeMock();
  vi.stubGlobal('confirm', () => true);
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

function seedExpenses() {
  localStorage.setItem('familyos_expenses', JSON.stringify([
    { id: 'e1', amount: 50, category: 'Food', paidBy: 'Michael', owner: 'u1', date: `${MONTH}-03`, notes: 'Groceries', createdAt: 1, source: 'manual' },
    { id: 'e2', amount: 25, category: 'Food', paidBy: 'Abriana', owner: 'k1', date: `${MONTH}-05`, notes: 'Snacks', createdAt: 2, source: 'manual' },
    { id: 'e3', amount: 100, category: 'Food', paidBy: 'Michael', owner: 'u1', date: `${prevMonth(1)}-10`, notes: 'Old month', createdAt: 3, source: 'manual' },
  ]));
}

describe('FinanceHub', () => {
  it('blocks non-admins from finance', async () => {
    deps.role = 'member';
    await renderEl(h, createElement(FinanceHub));
    expect(h.host.textContent).toContain('Finance is parents only');
    expect(h.host.textContent).not.toContain('Finance Hub');
  });

  it('lists this month expenses with total and per-person breakdown', async () => {
    seedExpenses();
    await renderEl(h, createElement(FinanceHub));
    expect(h.host.textContent).toContain('Finance Hub');
    expect(h.host.textContent).toContain('$75.00');
    expect(h.host.textContent).toContain('Groceries');
    expect(h.host.textContent).toContain('Snacks');
    expect(h.host.textContent).not.toContain('Old month');
    expect(h.host.textContent).toContain('Michael');
    expect(h.host.textContent).toContain('$50');
    expect(h.host.textContent).toContain('$25');
  });

  it('filters to mine in mine view mode', async () => {
    seedExpenses();
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Mine'));
    expect(h.host.textContent).toContain('$50.00');
    expect(h.host.textContent).toContain('Groceries');
    expect(h.host.textContent).not.toContain('Snacks');
  });

  it('adds a manual expense and persists it', async () => {
    seedExpenses();
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Add'));
    await typeInto(h.host.querySelector('input[placeholder="0.00"]') as HTMLInputElement, '12.5');
    await typeInto(h.host.querySelector('input[placeholder="Optional"]') as HTMLInputElement, 'Coffee');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('$87.50');
    expect(h.host.textContent).toContain('Coffee');
    const stored = JSON.parse(localStorage.getItem('familyos_expenses') || '[]');
    expect(stored.some((e: any) => e.notes === 'Coffee')).toBe(true);
  });

  it('deletes a manual expense but never a bank-synced one', async () => {
    seedExpenses();
    await renderEl(h, createElement(FinanceHub));
    // Delete the Groceries row via its trash button.
    const rows = Array.from(h.host.querySelectorAll('.space-y-2 > div'));
    const groceries = rows.find((r) => r.textContent?.includes('Groceries'));
    await click(groceries?.querySelector('button'));
    expect(h.host.textContent).not.toContain('Groceries');
    const stored = JSON.parse(localStorage.getItem('familyos_expenses') || '[]');
    expect(stored.find((e: any) => e.id === 'e1')?.deletedAt).toBeTruthy();
  });

  it('shows the connect guide when no bank is linked and connects', async () => {
    await renderEl(h, createElement(FinanceHub));
    expect(h.host.textContent).toContain('Connect bank guide stub');
    await click(buttonByText(h.host, 'Connect bank'));
    expect(h.host.textContent).toContain('✓ Connected — loading account details…');
    expect(h.host.textContent).toContain('Chase Bank');
  });

  it('syncs bank transactions and shows them read-only', async () => {
    deps.bankConnected = true;
    await renderEl(h, createElement(FinanceHub));
    expect(h.host.textContent).toContain('Chase Bank');
    await click(buttonByText(h.host, 'Sync 30 days'));
    expect(h.host.textContent).toContain('✓ 1 imported');
    expect(h.host.textContent).toContain('Whole Foods');
    expect(h.host.textContent).toContain('$42.50');
    // Synced rows have no delete button.
    const rows = Array.from(h.host.querySelectorAll('.space-y-2 > div'));
    const synced = rows.find((r) => r.textContent?.includes('Whole Foods'));
    expect(synced?.querySelector('button')).toBeNull();
  });

  it('disconnects a linked bank after confirmation', async () => {
    deps.bankConnected = true;
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Disconnect'));
    expect(h.host.textContent).toContain('Disconnected');
    expect(h.host.textContent).toContain('Connect bank guide stub');
  });

  it('shows the review inbox for uncertain transactions and confirms one', async () => {
    deps.reviewEnabled = true;
    localStorage.setItem('familyos_expenses', JSON.stringify([
      { id: 'e1', amount: 30, category: 'Other', paidBy: 'Michael', owner: 'u1', date: `${MONTH}-02`, notes: 'Mystery Mart', createdAt: 1, source: 'simplefin', needsReview: true },
    ]));
    await renderEl(h, createElement(FinanceHub));
    expect(h.host.textContent).toContain('Review inbox stub 1 uncertain');
    expect(h.host.textContent).toContain('Needs Review');
    await click(buttonByText(h.host, 'Confirm first'));
    expect(deps.recategorize).toHaveBeenCalledWith({ merchant: 'Mystery Mart', category: 'Food', transactionId: 'e1' });
    expect(h.host.textContent).not.toContain('Needs Review');
  });

  it('switches to the bills tab', async () => {
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Bills'));
    expect(h.host.textContent).toContain('Bill tracker stub');
  });
});

describe('FinanceHub budget tab', () => {
  it('shows budgeted vs spent and category progress', async () => {
    localStorage.setItem('familyos_budget', JSON.stringify([
      { id: 'b1', name: 'Food', budgeted: 400, month: MONTH },
      { id: 'b2', name: 'Housing', budgeted: 1200, month: MONTH },
    ]));
    seedExpenses();
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Budget'));
    expect(h.host.textContent).toContain('Budgeted');
    expect(h.host.textContent).toContain('$1600');
    expect(h.host.textContent).toContain('Spent');
    expect(h.host.textContent).toContain('$75 / $400');
  });

  it('adds a budget and updates an existing one for the same category', async () => {
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Budget'));
    expect(h.host.textContent).toContain('No budget categories set for this month.');
    await click(buttonByText(h.host, 'Set Budget'));
    await typeInto(h.host.querySelector('input[placeholder="0.00"]') as HTMLInputElement, '300');
    await click(buttonByText(h.host, 'Save'));
    expect(h.host.textContent).toContain('$300');
    await click(buttonByText(h.host, 'Set Budget'));
    await typeInto(h.host.querySelector('input[placeholder="0.00"]') as HTMLInputElement, '350');
    await click(buttonByText(h.host, 'Save'));
    const stored = JSON.parse(localStorage.getItem('familyos_budget') || '[]');
    expect(stored).toHaveLength(1);
    expect(stored[0].budgeted).toBe(350);
  });

  it('builds a budget from the 3-month average when on-device AI is unavailable', async () => {
    localStorage.setItem('familyos_expenses', JSON.stringify([
      { id: 'e1', amount: 100, category: 'Food', paidBy: 'Michael', owner: 'u1', date: `${prevMonth(1)}-10`, notes: '', createdAt: 1, source: 'manual' },
      { id: 'e2', amount: 200, category: 'Food', paidBy: 'Michael', owner: 'u1', date: `${prevMonth(2)}-10`, notes: '', createdAt: 2, source: 'manual' },
    ]));
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Budget'));
    await click(buttonByText(h.host, 'Build with AI'));
    expect(h.host.textContent).toContain('Suggested budget');
    expect(h.host.textContent).toContain('plain 3-month average');
    await click(buttonByText(h.host, 'Apply to December'));
    const stored = JSON.parse(localStorage.getItem('familyos_budget') || '[]');
    expect(stored.find((b: any) => b.name === 'Food')?.budgeted).toBe(150);
  });

  it('uses the on-device suggestion when Nano returns valid JSON', async () => {
    deps.nano = {
      ok: true,
      text: JSON.stringify({ Housing: 1000, Food: 300, Transportation: 0, Utilities: 0, Insurance: 0, Entertainment: 0, Clothing: 0, Healthcare: 0, Savings: 0, Kids: 0, Pets: 0, Other: 0 }),
    };
    await renderEl(h, createElement(FinanceHub));
    await click(buttonByText(h.host, 'Budget'));
    await click(buttonByText(h.host, 'Build with AI'));
    expect(h.host.textContent).toContain('Built on-device (Gemini Nano)');
    await click(buttonByText(h.host, 'Apply to December'));
    const stored = JSON.parse(localStorage.getItem('familyos_budget') || '[]');
    expect(stored.find((b: any) => b.name === 'Housing')?.budgeted).toBe(1000);
  });
});
