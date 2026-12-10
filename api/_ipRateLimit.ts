import { dbHitIpRateLimit } from './_db.js';
import { sha256Hex } from './_secureCompare.js';

interface IpRateState {
  count: number;
  windowStart: number;
}

export const MAX_FALLBACK_BUCKETS = 5000;
const fallbackBuckets = new Map<string, IpRateState>();

export function fallbackBucketCount(): number {
  return fallbackBuckets.size;
}

/** Drop expired entries, then the oldest ones, so the map stays under its cap. */
function makeRoom(windowMs: number, now: number): void {
  if (fallbackBuckets.size < MAX_FALLBACK_BUCKETS) return;
  for (const [key, state] of fallbackBuckets) {
    if (now - state.windowStart >= windowMs) fallbackBuckets.delete(key);
  }
  for (const key of fallbackBuckets.keys()) {
    if (fallbackBuckets.size < MAX_FALLBACK_BUCKETS) break;
    fallbackBuckets.delete(key);
  }
}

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

function checkMemoryFallback(
  key: string,
  limit: number,
  windowMs: number,
  now: number,
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const state = fallbackBuckets.get(key);
  if (!state || now - state.windowStart >= windowMs) {
    if (!state) makeRoom(windowMs, now);
    fallbackBuckets.set(key, { count: 1, windowStart: now });
    return { allowed: true };
  }
  if (state.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - state.windowStart)) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  fallbackBuckets.set(key, { count: state.count + 1, windowStart: state.windowStart });
  return { allowed: true };
}

export async function checkIpRateLimit(
  ip: string,
  bucket: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  const hashedIp = await sha256Hex(ip || 'unknown');
  try {
    const state = await dbHitIpRateLimit(bucket, hashedIp, now, windowMs);
    if (state.count <= limit) return { allowed: true };
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - state.windowStart)) / 1000));
    return { allowed: false, retryAfterSeconds };
  } catch {
    return checkMemoryFallback(`${bucket}:${hashedIp}`, limit, windowMs, now);
  }
}
