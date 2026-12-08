export const config = { runtime: 'edge' };

import { handleCorsPreflight } from './_cors.js';
import { resolveCallerMember } from './_db.js';
import { checkRateLimit } from './_rateLimit.js';
import { json as j, methodNotAllowed, rateLimitExceeded, unauthorized } from './_responseHelpers.js';
import { listSourceDescriptors } from './_sources/index.js';

export default async function handler(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'GET') return methodNotAllowed();

  const authHeader = req.headers.get('authorization') || '';
  const accessToken = authHeader.replace(/^Bearer\s+/i, '');
  const caller = accessToken ? await resolveCallerMember(accessToken) : null;
  if (!caller) return unauthorized();

  const rl = await checkRateLimit(caller.householdId, 'hermes-sources', 60);
  if (!rl.allowed) return rateLimitExceeded(rl.retryAfterSeconds);

  return j({ sources: listSourceDescriptors() });
}
