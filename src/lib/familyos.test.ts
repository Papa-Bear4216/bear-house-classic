import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('./householdAuth', () => ({ authedFetch: vi.fn(), getAccessToken: vi.fn() }));

import { voiceTriggersAdd, resolveClaim, RewardRedemption, callGeminiVision, tryParseJSON, getGeminiDailyUsage } from './familyos';
import { authedFetch, getAccessToken } from './householdAuth';

beforeEach(() => {
  vi.resetAllMocks();
  vi.mocked(getAccessToken).mockResolvedValue('test-token');
});

describe('voiceTriggersAdd', () => {
  it('returns the created trigger on success instead of throwing on an out-of-scope reference', async () => {
    // Regression guard: `data` was previously declared inside the !res.ok
    // branch and referenced again on the success path, throwing a
    // ReferenceError that the outer catch converted into a false failure —
    // every successful trigger creation looked like it had failed.
    vi.mocked(authedFetch).mockResolvedValue({
      ok: true,
      json: async () => ({ trigger: { id: 't1', trigger: 'lights off', deviceId: 'd1', action: 'turn_off' } }),
    } as Response);

    const result = await voiceTriggersAdd('lights off', 'd1', 'turn_off');

    expect(result.ok).toBe(true);
    expect(result.trigger).toEqual({ id: 't1', trigger: 'lights off', deviceId: 'd1', action: 'turn_off' });
  });

  it('returns the server error message on failure', async () => {
    vi.mocked(authedFetch).mockResolvedValue({
      ok: false,
      json: async () => ({ error: 'Trigger already exists' }),
    } as Response);

    const result = await voiceTriggersAdd('lights off', 'd1', 'turn_off');

    expect(result.ok).toBe(false);
    expect(result.error).toBe('Trigger already exists');
  });

  it('returns a network-error message when the fetch itself throws', async () => {
    vi.mocked(authedFetch).mockRejectedValue(new Error('offline'));

    const result = await voiceTriggersAdd('lights off', 'd1', 'turn_off');

    expect(result.ok).toBe(false);
    expect(result.error).toBe('offline');
  });
});

describe('resolveClaim', () => {
  const pendingEntry: RewardRedemption = {
    id: 'r1', memberId: 'm1', memberName: 'Kid', rewardId: 1, rewardTitle: 'Movie night',
    cost: 50, status: 'pending', requestedAt: Date.now(),
  };

  it('approves a pending redemption and deducts its cost once', () => {
    const result = resolveClaim([pendingEntry], { m1: 100 }, 'r1', 'approved', 'Parent');
    expect(result.redemptions[0].status).toBe('approved');
    expect(result.balance.m1).toBe(50);
  });

  it('is a no-op when the redemption is already resolved — prevents double-charge/approve', () => {
    // Regression guard: two devices (or a rapid double-click) resolving the
    // same redemption before either sees the other's result must not
    // double-deduct the balance or flip an already-resolved status.
    const alreadyApproved: RewardRedemption = { ...pendingEntry, status: 'approved', resolvedAt: Date.now(), resolvedBy: 'Parent' };
    const result = resolveClaim([alreadyApproved], { m1: 50 }, 'r1', 'approved', 'OtherParent');
    expect(result.redemptions[0]).toEqual(alreadyApproved);
    expect(result.balance.m1).toBe(50); // unchanged — not deducted a second time
  });

  it('is a no-op for a redemption id that does not exist', () => {
    const result = resolveClaim([pendingEntry], { m1: 100 }, 'nonexistent', 'approved', 'Parent');
    expect(result.redemptions).toEqual([pendingEntry]);
    expect(result.balance).toEqual({ m1: 100 });
  });
});

describe('getGeminiDailyUsage', () => {
  const store = new Map<string, string>();
  const todayPT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('starts at zero, returns the stored count for today, and resets on a stale date', () => {
    expect(getGeminiDailyUsage()).toMatchObject({ count: 0, limit: 1500 });
    store.set('gemini_daily_count', JSON.stringify({ date: todayPT, count: 42 }));
    expect(getGeminiDailyUsage()).toMatchObject({ count: 42, limit: 1500 });
    store.set('gemini_daily_count', JSON.stringify({ date: '2000-01-01', count: 42 }));
    expect(getGeminiDailyUsage()).toMatchObject({ count: 0 });
  });

  it('starts at zero on corrupt stored data', () => {
    store.set('gemini_daily_count', '{broken');
    expect(getGeminiDailyUsage()).toMatchObject({ count: 0, limit: 1500 });
  });
});

describe('callGeminiVision', () => {
  const store = new Map<string, string>();
  const todayPT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }).format(new Date());
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    store.clear();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('refuses without calling the server once the daily limit is reached', async () => {
    store.set('gemini_daily_count', JSON.stringify({ date: todayPT, count: 1500 }));
    await expect(callGeminiVision('base64', 'image/jpeg', 'What is this?'))
      .resolves.toEqual({
        ok: false,
        text: 'Gemini daily limit reached (1500 requests). Resets at midnight PT, or switch to Claude.',
      });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns the vision text and increments the daily count', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ text: 'Eggs, milk, bread' }));
    await expect(callGeminiVision('base64', 'image/jpeg', 'List the groceries'))
      .resolves.toEqual({ ok: true, text: 'Eggs, milk, bread' });
    expect(JSON.parse(store.get('gemini_daily_count')!)).toEqual({ date: todayPT, count: 1 });
    const [url, options] = fetchMock.mock.calls[0];
    expect(String(url)).toContain('/api/vision');
    expect(options).toMatchObject({
      method: 'POST',
      headers: { Authorization: 'Bearer test-token' },
    });
    expect(JSON.parse(String(options?.body))).toMatchObject({ mediaType: 'image/jpeg', provider: 'gemini' });
  });

  it('reports a rate limit and still counts the attempt', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Slow down' }, { status: 429 }));
    await expect(callGeminiVision('base64', 'image/jpeg', 'What is this?'))
      .resolves.toEqual({ ok: false, text: 'Rate limit hit. Slow down (or switch to Claude).' });
    expect(JSON.parse(store.get('gemini_daily_count')!).count).toBe(1);
  });

  it('reports other server errors with the status', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Bad image' }, { status: 500 }));
    await expect(callGeminiVision('base64', 'image/jpeg', 'What is this?'))
      .resolves.toEqual({ ok: false, text: 'Gemini 500: Bad image' });
  });

  it('reports a network failure', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(callGeminiVision('base64', 'image/jpeg', 'What is this?'))
      .resolves.toEqual({ ok: false, text: 'offline' });
  });
});

describe('tryParseJSON', () => {
  it('extracts JSON embedded in surrounding text', () => {
    expect(tryParseJSON('Here you go: {"a":1} done', null)).toEqual({ a: 1 });
    // Object-only by design: a bare array is not extracted.
    expect(tryParseJSON('[1, 2]', null)).toBeNull();
  });

  it('returns the fallback when there is no JSON or it is malformed', () => {
    expect(tryParseJSON('no json here', { fallback: true })).toEqual({ fallback: true });
    expect(tryParseJSON('{"a":}', 'fallback')).toBe('fallback');
    expect(tryParseJSON('', 42)).toBe(42);
  });
});
