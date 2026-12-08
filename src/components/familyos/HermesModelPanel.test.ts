// @vitest-environment jsdom
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HermesModelPanel } from './HermesModelPanel';
import { renderEl, setupHarness, teardownHarness, type Harness } from '@/test/renderHarness';

const deps = vi.hoisted(() => ({ tier: 'sonnet' as string }));

vi.mock('@/contexts/AppContext', () => ({
  useAppContext: () => ({ hermesModelTier: deps.tier }),
}));
vi.mock('@/lib/householdAuth', () => ({ authedFetch: vi.fn() }));

let h: Harness;

beforeEach(() => {
  deps.tier = 'sonnet';
  h = setupHarness();
});

afterEach(async () => {
  await teardownHarness(h);
});

describe('HermesModelPanel', () => {
  it('highlights the selected model and does not call Haiku the default when it is not selected', async () => {
    await renderEl(h, createElement(HermesModelPanel));
    const buttons = [...h.host.querySelectorAll('button')].map((b) => b.textContent);
    expect(buttons).toContain('Haiku');
    expect(buttons).not.toContain('Haiku (default)');
    expect(buttons).toEqual(expect.arrayContaining(['Sonnet', 'Gemini Flash', 'Gemini Pro']));
    const sonnet = [...h.host.querySelectorAll('button')].find((b) => b.textContent === 'Sonnet');
    expect(sonnet?.getAttribute('aria-pressed')).toBe('true');
  });

  it('labels Haiku as the default only while it is selected', async () => {
    deps.tier = 'haiku';
    await renderEl(h, createElement(HermesModelPanel));
    expect(h.host.textContent).toContain('Haiku (default)');
  });
});
