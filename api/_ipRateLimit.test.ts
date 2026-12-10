import { beforeEach, describe, expect, it, vi } from 'vitest';

const hit = vi.fn();
vi.mock('./_db.js', () => ({ dbHitIpRateLimit: (...args: unknown[]) => hit(...args) }));

import { MAX_FALLBACK_BUCKETS, checkIpRateLimit, fallbackBucketCount } from './_ipRateLimit';

beforeEach(() => {
  hit.mockReset();
});

describe('checkIpRateLimit', () => {
  it('allows up to the limit using the count returned by the atomic hit', async () => {
    hit.mockResolvedValue({ count: 8, windowStart: 1000 });
    await expect(checkIpRateLimit('192.0.2.1', 'b', 8, 60_000, 2000)).resolves.toEqual({ allowed: true });
  });

  it('blocks past the limit and says when to retry', async () => {
    hit.mockResolvedValue({ count: 9, windowStart: 1000 });
    await expect(checkIpRateLimit('192.0.2.1', 'b', 8, 60_000, 11_000)).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: 50,
    });
  });

  it('keeps the in-memory fallback under its size cap', async () => {
    hit.mockRejectedValue(new Error('table missing'));
    for (let i = 0; i < MAX_FALLBACK_BUCKETS + 25; i++) {
      await checkIpRateLimit(`ip-${i}`, 'cap', 8, 60_000, 1000);
    }
    expect(fallbackBucketCount()).toBeLessThanOrEqual(MAX_FALLBACK_BUCKETS);
  });

  it('sweeps expired fallback entries first', async () => {
    hit.mockRejectedValue(new Error('table missing'));
    await checkIpRateLimit('late', 'cap', 8, 60_000, 10_000_000);
    expect(fallbackBucketCount()).toBe(1);
  });

  it('still enforces the limit in the fallback', async () => {
    hit.mockRejectedValue(new Error('table missing'));
    await checkIpRateLimit('same', 'limit', 1, 60_000, 20_000_000);
    const second = await checkIpRateLimit('same', 'limit', 1, 60_000, 20_000_000);
    expect(second.allowed).toBe(false);
  });
});
