import { sha256Hex } from './_secureCompare.js';

interface IpRateState {
  count: number;
  windowStart: number;
}

const ipBuckets = new Map<string, IpRateState>();
const MAX_BUCKETS = 5000;
const PRUNE_THRESHOLD = 1000;

export function extractClientIp(req: Request): string {
  const vercel = req.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim();
  if (vercel) return vercel;
  const forwarded = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  if (forwarded) return forwarded;
  const realIp = req.headers.get('x-real-ip')?.trim();
  if (realIp) return realIp;
  const cfIp = req.headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  return 'unknown';
}

function pruneExpired(windowMs: number, now: number): void {
  if (ipBuckets.size <= PRUNE_THRESHOLD) return;
  for (const [key, state] of ipBuckets.entries()) {
    if (now - state.windowStart >= windowMs) {
      ipBuckets.delete(key);
    }
  }
  while (ipBuckets.size >= MAX_BUCKETS) {
    const oldestKey = ipBuckets.keys().next().value;
    if (!oldestKey) break;
    ipBuckets.delete(oldestKey);
  }
}

export async function checkIpRateLimit(
  ip: string,
  bucket: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  pruneExpired(windowMs, now);
  const hashedIp = await sha256Hex(ip || 'unknown');
  const key = `${bucket}:${hashedIp}`;
  const state = ipBuckets.get(key);

  if (!state || now - state.windowStart >= windowMs) {
    ipBuckets.set(key, { count: 1, windowStart: now });
    return { allowed: true };
  }

  if (state.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - state.windowStart)) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  ipBuckets.set(key, { count: state.count + 1, windowStart: state.windowStart });
  return { allowed: true };
}

export function resetIpRateLimits(): void {
  ipBuckets.clear();
}
