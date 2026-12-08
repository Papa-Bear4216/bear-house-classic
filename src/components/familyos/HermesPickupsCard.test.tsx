// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HermesPickupsCard from './HermesPickupsCard';
import { buttonByText, click, renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';
import type { HermesPickupsResponse } from '@/lib/hermesPickups';

let h: Harness;

beforeEach(() => {
  vi.resetAllMocks();
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
  vi.restoreAllMocks();
});

describe('PR 10: HermesPickupsCard (A13)', () => {
  it('renders nothing when there are 0 items', async () => {
    await renderEl(h, createElement(HermesPickupsCard, { initialData: { digest: null, actions: [], pushDue: false } }));
    expect(h.host.firstChild).toBeNull();
  });

  it('renders headline, at most 3 next-up lines, Undo per auto item, Yes/Not now per proposal, and Source chip opening the quote', async () => {
    const onOp = vi.fn(async () => {});
    const initialData: HermesPickupsResponse = {
      pushDue: false,
      actions: [],
      digest: {
        headline: 'Hermes picked up 4 things overnight',
        push_after: null,
        pushed_at: null,
        lines: [
          {
            kind: 'action',
            actionId: 'a1',
            decision: 'auto',
            visibility: 'owner',
            text: 'TEST Bright Smiles appointment',
            evidence: { quote: 'TEST Bright Smiles: appointment Thursday, December 10 at 3:30 PM', link: null },
          },
          {
            kind: 'action',
            actionId: 'a2',
            decision: 'proposal',
            visibility: 'owner',
            text: 'TEST Electric bill $142.18',
            evidence: { quote: 'TEST Electric bill $142.18 due Dec 18', link: null },
          },
          { kind: 'action', actionId: 'a3', decision: 'auto', visibility: 'household', text: 'TEST Milk' },
          { kind: 'action', actionId: 'a4', decision: 'auto', visibility: 'household', text: 'TEST Fourth item hidden' },
        ],
      },
    };

    await renderEl(h, createElement(HermesPickupsCard, { initialData, onOp }));
    expect(h.host.textContent).toContain('Hermes picked up 4 things overnight');
    expect(h.host.textContent).toContain('TEST Bright Smiles appointment');
    expect(h.host.textContent).toContain('TEST Electric bill $142.18');
    expect(h.host.textContent).toContain('TEST Milk');
    expect(h.host.textContent).not.toContain('TEST Fourth item hidden');

    await click(buttonByText(h.host, 'Source'));
    expect(h.host.textContent).toContain('TEST Bright Smiles: appointment Thursday, December 10 at 3:30 PM');

    await click(buttonByText(h.host, 'Undo'));
    expect(onOp).toHaveBeenCalledWith('undo', 'a1');

    await click(buttonByText(h.host, 'Yes'));
    expect(onOp).toHaveBeenCalledWith('approve', 'a2');

    await click(buttonByText(h.host, 'Not now'));
    expect(onOp).toHaveBeenCalledWith('reject', 'a2');
  });
});
