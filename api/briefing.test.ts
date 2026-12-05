import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('./_db.js', () => ({
  dbGet: vi.fn(),
  resolveHouseholdIdByWebhookToken: vi.fn(),
}));
vi.mock('./_aiKeys.js', () => ({ resolveAiKeys: vi.fn() }));
vi.mock('./_cheapModel.js', () => ({ tryCheapModel: vi.fn() }));
vi.mock('./_subscriptionBridge.js', () => ({ tryBridge: vi.fn() }));

import handler from './briefing';
import { dbGet, resolveHouseholdIdByWebhookToken } from './_db.js';
import { resolveAiKeys } from './_aiKeys.js';
import { tryCheapModel } from './_cheapModel.js';
import { tryBridge } from './_subscriptionBridge.js';

function postReq(body: unknown, token = 'household-token') {
  return new Request('https://example.com/api/briefing', {
    method: 'POST',
    headers: { 'x-webhook-token': token, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function claudeText(text: string) {
  return { ok: true, json: async () => ({ content: [{ type: 'text', text }] }) } as Response;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn());
  vi.mocked(resolveHouseholdIdByWebhookToken).mockResolvedValue('household-1');
  vi.mocked(dbGet).mockResolvedValue([]);
  vi.mocked(tryBridge).mockResolvedValue(null);
  vi.mocked(tryCheapModel).mockResolvedValue(null);
});

describe('POST /api/briefing', () => {
  it('returns a plain-text morning briefing from Claude', async () => {
    vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: 'sk-ant-1', geminiKey: undefined });
    vi.mocked(fetch).mockResolvedValueOnce(claudeText('Good morning, Dad. Sunny, 72F.'));

    const res = await handler(postReq({ token: 'household-token', person: 'Dad' }));
    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toContain('text/plain');
    expect(await res.text()).toBe('Good morning, Dad. Sunny, 72F.');
    expect(dbGet).toHaveBeenCalledWith('household_tasks', 'household-1');
  });

  it('returns a plain-text evening wrap-up with the extra evening data loaded', async () => {
    vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: 'sk-ant-1', geminiKey: undefined });
    vi.mocked(fetch).mockResolvedValueOnce(claudeText('Goodnight. You finished three tasks today.'));

    const res = await handler(postReq({ token: 'household-token', person: 'Dad', type: 'evening' }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Goodnight. You finished three tasks today.');
    // Evening path pulls emotion logs on top of the five morning keys.
    expect(dbGet).toHaveBeenCalledWith('emotion_logs', 'household-1');
  });

  it('returns 500 when Claude fails and no Gemini key is configured', async () => {
    vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: 'sk-ant-1', geminiKey: undefined });
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false, status: 500,
      json: async () => ({ error: { message: 'Claude is down' } }),
    } as Response);

    const res = await handler(postReq({ token: 'household-token', person: 'Dad' }));
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Claude is down' });
  });

  it('returns 500 when the Gemini fallback fails', async () => {
    vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: undefined, geminiKey: 'gemini-1' });
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: false, status: 503, text: async () => 'Gemini overloaded',
    } as unknown as Response);

    const res = await handler(postReq({ token: 'household-token', person: 'Dad' }));
    expect(res.status).toBe(500);
    const body = await res.json();
    expect(body.error).toContain('Gemini 503');
  });

  it('falls back to Gemini when Claude fails and a Gemini key is configured', async () => {
    vi.mocked(resolveAiKeys).mockResolvedValue({ anthropicKey: 'sk-ant-1', geminiKey: 'gemini-1' });
    vi.mocked(fetch)
      .mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ candidates: [{ content: { parts: [{ text: 'Gemini briefing.' }] } }] }),
      } as Response);

    const res = await handler(postReq({ token: 'household-token', person: 'Dad' }));
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('Gemini briefing.');
  });
});
