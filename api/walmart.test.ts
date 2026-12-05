import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('./_db.js', () => ({
  dbGet: vi.fn(),
  dbSet: vi.fn(),
  resolveHouseholdIdByWebhookToken: vi.fn(),
}));
vi.mock('./_aiKeys.js', () => ({ resolveAiKeys: vi.fn() }));
vi.mock('./_rateLimit.js', () => ({ checkRateLimit: vi.fn() }));

import handler from './walmart';
import { dbGet, dbSet, resolveHouseholdIdByWebhookToken } from './_db.js';
import { resolveAiKeys } from './_aiKeys.js';
import { checkRateLimit } from './_rateLimit.js';

function postReq(body: unknown) {
  return new Request('https://example.com/api/walmart', {
    method: 'POST',
    headers: { 'x-webhook-token': 'household-token', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  vi.mocked(resolveHouseholdIdByWebhookToken).mockResolvedValue('household-1');
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true });
});

describe('POST /api/walmart — action:add', () => {
  it('adds new voice-assistant items with generated ids, skipping duplicates', async () => {
    vi.mocked(dbGet).mockResolvedValue([{ id: 'old-1', name: 'Milk' }]);
    vi.mocked(dbSet).mockResolvedValue(undefined);

    const res = await handler(postReq({ token: 'household-token', action: 'add', items: ['milk', 'Bread', 'Eggs'], person: 'Dad' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.added).toBe(2);
    expect(body.items.map((i: any) => i.name)).toEqual(['Bread', 'Eggs']);
    for (const item of body.items) {
      expect(item.id).toMatch(/^\d+-[a-z0-9]{7}$/);
      expect(item).toMatchObject({ category: 'General', assignedTo: 'Dad', quantity: '1', completed: false, source: 'voice_assistant' });
    }
    expect(dbSet).toHaveBeenCalledWith('familyos_shopping', 'household-1', expect.arrayContaining(body.items));
  });

  it('accepts a single item string as well as an array', async () => {
    vi.mocked(dbGet).mockResolvedValue([]);
    vi.mocked(dbSet).mockResolvedValue(undefined);

    const res = await handler(postReq({ token: 'household-token', action: 'add', items: 'Butter' }));
    expect(res.status).toBe(200);
    expect((await res.json()).added).toBe(1);
  });
});

describe('POST /api/walmart — Gmail scan', () => {
  it('parses restock suggestions from Walmart order emails via Claude', async () => {
    vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: 'sk-ant-1', geminiKey: undefined });
    vi.mocked(fetch)
      .mockResolvedValueOnce({ // query 1 list
        ok: true,
        json: async () => ({ messages: [{ id: 'wm-1' }] }),
      } as Response)
      .mockResolvedValueOnce({ // message metadata
        ok: true,
        json: async () => ({
          snippet: 'Your Walmart order was delivered.',
          payload: { headers: [{ name: 'Subject', value: 'Your Walmart order has been delivered' }] },
        }),
      } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [] }) } as Response) // query 2 list
      .mockResolvedValueOnce({ // Claude parse
        ok: true,
        json: async () => ({
          content: [{ type: 'text', text: '[{"name":"Milk","category":"Groceries","quantity":"1","reason":"ordered 2 weeks ago"}]' }],
        }),
      } as Response);

    const res = await handler(postReq({ token: 'household-token', accessToken: 'gmail-tok', person: 'Dad' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body).toEqual({
      ok: true,
      suggestions: [{ name: 'Milk', category: 'Groceries', quantity: '1', reason: 'ordered 2 weeks ago' }],
      emailsScanned: 1,
    });
    expect(String(vi.mocked(fetch).mock.calls[3][0])).toContain('anthropic');
  });

  it('returns no suggestions when Gmail has no Walmart orders', async () => {
    vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: 'sk-ant-1', geminiKey: undefined });
    vi.mocked(fetch)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [] }) } as Response)
      .mockResolvedValueOnce({ ok: true, json: async () => ({ messages: [] }) } as Response);

    const res = await handler(postReq({ token: 'household-token', accessToken: 'gmail-tok' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, suggestions: [], emailsScanned: 0 });
  });

  it('answers GET with the service description', async () => {
    const res = await handler(new Request('https://example.com/api/walmart', { method: 'GET' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, service: 'Bear House Walmart + Voice Assistant bridge' });
  });
});
