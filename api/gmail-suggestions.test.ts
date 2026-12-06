import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('./_db.js', () => ({ resolveHouseholdId: vi.fn() }));
vi.mock('./_aiKeys.js', () => ({ resolveAiKeys: vi.fn() }));
vi.mock('./_rateLimit.js', () => ({ checkRateLimit: vi.fn() }));
vi.mock('./_cheapModel.js', () => ({ tryCheapModel: vi.fn() }));
vi.mock('./_subscriptionBridge.js', () => ({ tryBridge: vi.fn() }));

import handler from './gmail-suggestions';
import { resolveHouseholdId } from './_db.js';
import { resolveAiKeys } from './_aiKeys.js';
import { checkRateLimit } from './_rateLimit.js';
import { tryCheapModel } from './_cheapModel.js';
import { tryBridge } from './_subscriptionBridge.js';

function req(body: unknown) {
  return new Request('https://example.com/api/gmail-suggestions', {
    method: 'POST',
    headers: { authorization: 'Bearer valid-token', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function gmailList(messages: Array<{ id: string }>) {
  return { ok: true, json: async () => ({ messages }) } as Response;
}

function gmailMessage(subject: string, from: string, snippet: string) {
  return {
    ok: true,
    json: async () => ({
      snippet,
      payload: { headers: [
        { name: 'Subject', value: subject },
        { name: 'Date', value: 'Fri, 05 Dec 2026 08:00:00 -0600' },
        { name: 'From', value: from },
      ] },
    }),
  } as Response;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  vi.mocked(resolveHouseholdId).mockResolvedValue('household-1');
  vi.mocked(checkRateLimit).mockResolvedValue({ allowed: true });
  vi.mocked(tryBridge).mockResolvedValue(null);
  vi.mocked(tryCheapModel).mockResolvedValue(null);
  vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: 'sk-ant-1', geminiKey: undefined });
});

describe('POST /api/gmail-suggestions', () => {
  it('returns structured suggestions from the subscription bridge without calling Claude', async () => {
    vi.mocked(tryBridge).mockResolvedValue('[{"type":"bill","text":"Pay the power bill","person":"Dad","priority":"High"}]');
    vi.mocked(fetch)
      .mockResolvedValueOnce(gmailList([{ id: 'm1' }]))
      .mockResolvedValueOnce(gmailMessage('Payment due: power bill', 'Power Co <billing@power.example>', 'Your bill is due Dec 10.'))
      .mockResolvedValueOnce(gmailList([]))
      .mockResolvedValueOnce(gmailList([]));

    const res = await handler(req({ accessToken: 'gmail-tok', person: 'Dad' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.emailsScanned).toBe(1);
    expect(body.suggestions).toEqual([
      { type: 'bill', text: 'Pay the power bill', person: 'Dad', priority: 'High' },
    ]);
    // The bridge answered, so no provider fetch happened after the Gmail reads.
    expect(fetch).toHaveBeenCalledTimes(4);
  });

  it('falls through to the cheap model when the bridge misses', async () => {
    vi.mocked(tryCheapModel).mockResolvedValue('[{"type":"task","text":"Confirm the Amazon delivery","person":"Dad"}]');
    vi.mocked(fetch)
      .mockResolvedValueOnce(gmailList([{ id: 'm1' }]))
      .mockResolvedValueOnce(gmailMessage('Your order has shipped', 'Amazon <ship@amazon.com>', 'Order #123 is on its way.'))
      .mockResolvedValueOnce(gmailList([]))
      .mockResolvedValueOnce(gmailList([]));

    const res = await handler(req({ accessToken: 'gmail-tok', person: 'Dad' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.suggestions).toEqual([
      { type: 'task', text: 'Confirm the Amazon delivery', person: 'Dad' },
    ]);
  });

  it('parses suggestions from Claude when neither the bridge nor the cheap model answers', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(gmailList([{ id: 'm1' }]))
      .mockResolvedValueOnce(gmailMessage('Dentist appointment reminder', 'Clinic <hello@clinic.example>', 'See you Tuesday at 9am.'))
      .mockResolvedValueOnce(gmailList([]))
      .mockResolvedValueOnce(gmailList([]))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          content: [{ type: 'text', text: '[{"type":"appointment","text":"Dentist Tuesday 9am","person":"Dad"}]' }],
        }),
      } as Response);

    const res = await handler(req({ accessToken: 'gmail-tok', person: 'Dad' }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.emailsScanned).toBe(1);
    expect(body.suggestions).toEqual([
      { type: 'appointment', text: 'Dentist Tuesday 9am', person: 'Dad' },
    ]);
    expect(String(vi.mocked(fetch).mock.calls[4][0])).toContain('anthropic');
  });

  it('returns an empty suggestion list when Gmail has nothing actionable', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(gmailList([]))
      .mockResolvedValueOnce(gmailList([]))
      .mockResolvedValueOnce(gmailList([]));

    const res = await handler(req({ accessToken: 'gmail-tok', person: 'Dad' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ suggestions: [] });
    expect(tryBridge).not.toHaveBeenCalled();
  });
});
