export const config = { runtime: 'edge' };

import { CORS_HEADERS, handleCorsPreflight } from './_cors.js';
import { resolveHouseholdId } from './_db.js';
import { checkIpRateLimit, extractClientIp } from './_ipRateLimit.js';
import { checkRateLimit } from './_rateLimit.js';
import { error as jError, methodNotAllowed } from './_responseHelpers.js';
import { parseBody } from './_schemas.js';
import { CalmReplyBodySchema, rewriteCalmReplyServer } from './_calmReply.js';

const PUBLIC_LIMIT = 8;
const PUBLIC_WINDOW_MS = 600_000; // 10 minutes
const AUTHED_LIMIT = 30; // per minute per household

const NO_STORE_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  'Cache-Control': 'no-store',
  ...CORS_HEADERS,
};

function noStoreJson(data: unknown, status = 200, extraHeaders?: Record<string, string>): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      ...NO_STORE_HEADERS,
      ...(extraHeaders ?? {}),
    },
  });
}

export default async function handler(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') {
    return methodNotAllowed();
  }

  const authHeader = req.headers.get('authorization') || '';
  const accessToken = authHeader.replace(/^Bearer\s+/i, '').trim();

  let householdId: string | null = null;
  if (accessToken) {
    try {
      householdId = await resolveHouseholdId(accessToken);
    } catch {
      householdId = null;
    }
  }

  if (householdId) {
    const rl = await checkRateLimit(householdId, 'calm-reply', AUTHED_LIMIT);
    if (!rl.allowed) {
      return noStoreJson(
        { error: `Too many checks right now. Try again in ${rl.retryAfterSeconds}s.`, retryAfterSeconds: rl.retryAfterSeconds },
        429,
        { 'Retry-After': String(rl.retryAfterSeconds) },
      );
    }
  } else {
    const clientIp = extractClientIp(req);
    const rl = await checkIpRateLimit(clientIp, 'calm-reply-public', PUBLIC_LIMIT, PUBLIC_WINDOW_MS);
    if (!rl.allowed) {
      return noStoreJson(
        { error: `Too many checks right now. Try again in ${rl.retryAfterSeconds}s.`, retryAfterSeconds: rl.retryAfterSeconds },
        429,
        { 'Retry-After': String(rl.retryAfterSeconds) },
      );
    }
  }

  const rawBody = await req.json().catch(() => null);
  if (!rawBody || typeof rawBody !== 'object') {
    return jError('Invalid JSON body', 400);
  }

  const parsed = parseBody(CalmReplyBodySchema, rawBody);
  if (!parsed.ok) {
    return jError(parsed.error, 400);
  }

  const result = await rewriteCalmReplyServer(parsed.data);
  return noStoreJson(result, 200);
}
