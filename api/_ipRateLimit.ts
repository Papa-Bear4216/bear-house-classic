import { dbGetIpRateLimit, dbSetIpRateLimit } from './_db.js';
import { sha256Hex } from './_secureCompare.js';

interface IpRateState {
  count: number;
  windowStart: number;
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

export async function checkIpRateLimit(
  ip: string,
  bucket: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<{ allowed: true } | { allowed: false; retryAfterSeconds: number }> {
  const hashedIp = await sha256Hex(ip || 'unknown');
  const state = await dbGetIpRateLimit(bucket, hashedIp);

  if (!state || now - state.windowStart >= windowMs) {
    await dbSetIpRateLimit(bucket, hashedIp, { count: 1, windowStart: now });
    return { allowed: true };
  }

  if (state.count >= limit) {
    const retryAfterSeconds = Math.max(1, Math.ceil((windowMs - (now - state.windowStart)) / 1000));
    return { allowed: false, retryAfterSeconds };
  }

  await dbSetIpRateLimit(bucket, hashedIp, { count: state.count + 1, windowStart: state.windowStart });
  return { allowed: true };
}
