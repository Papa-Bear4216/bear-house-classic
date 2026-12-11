// api/setup.ts — creates a new household + its first (superadmin) member.
export const config = { runtime: 'edge' };

import { parseBody, SetupBodySchema } from './_schemas.js';
import { json as j, serverError } from './_responseHelpers.js';
import { startConsent, consumeConsent } from './_coppaConsent.js';

import { handleCorsPreflight } from './_cors.js';
const SUPABASE_URL = 'https://zjialvdolbkccduuwsck.supabase.co';

// Resolve the caller's auth.users id from their Supabase access token.
// Never trust a client-supplied auth_user_id directly.
async function getAuthUserId(accessToken: string): Promise<{ id: string; email: string | null } | null> {
  const anonKey = process.env.SUPABASE_ANON_KEY!;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${accessToken}` },
  });
  if (!res.ok) return null;
  const user = await res.json() as any;
  return user?.id ? { id: user.id, email: user.email ?? null } : null;
}
// Note: this duplicates api/_db.ts's resolveHouseholdId() auth-token verification
// step by design — setup.ts runs BEFORE a household_members row exists, so it
// can't reuse resolveHouseholdId() (which looks one up and returns null if missing).

export default async function handler(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method !== 'POST') return j({ error: 'Method not allowed' }, 405);

  const authHeader = req.headers.get('authorization') || '';
  const accessToken = authHeader.replace(/^Bearer\s+/i, '');
  if (!accessToken) return j({ error: 'Missing Authorization bearer token' }, 401);

  const authUser = await getAuthUserId(accessToken);
  if (!authUser) return j({ error: 'Invalid or expired session' }, 401);

  const rawBody = await req.json().catch(() => ({}));
  const parsed = parseBody(SetupBodySchema, rawBody);
  if (!parsed.ok) return j({ error: parsed.error }, 400);
  const body = parsed.data;
  const { action } = body;

  if (action === 'createHousehold' || action === 'inviteMember' || action === 'startChildConsent') {
    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    let rateLimitRes: Response;
    try {
      rateLimitRes = await fetch(`${SUPABASE_URL}/rest/v1/rpc/consume_setup_rate_limit`, {
        method: 'POST',
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ p_user_id: authUser.id, p_limit: 10, p_window_seconds: 600 }),
      });
    } catch {
      return j({ error: 'Setup is temporarily unavailable' }, 503);
    }
    if (!rateLimitRes.ok) return j({ error: 'Setup is temporarily unavailable' }, 503);
    const allowed = await rateLimitRes.json().catch(() => false);
    if (allowed !== true) return j({ error: 'Too many setup requests. Try again in 10 minutes.' }, 429);
  }

  if (action === 'createHousehold') {
    const { householdName, memberName } = body;

    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };

    // Guard: this auth user shouldn't already belong to a household.
    const existingRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?auth_user_id=eq.${authUser.id}&select=id`,
      { headers }
    );
    const existing = existingRes.ok ? await existingRes.json() as any[] : [];
    if (existing.length > 0) return j({ error: 'You already belong to a household' }, 409);

    const householdRes = await fetch(`${SUPABASE_URL}/rest/v1/households`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({ name: householdName, subscription_status: 'none' }),
    });
    if (!householdRes.ok) {
      const detail = await householdRes.text().catch(() => '');
      return serverError(`Failed to create household: ${detail}`, 'setup:household', detail);
    }
    const [household] = await householdRes.json() as any[];

    // Every household needs a family + link so resolveFamilyId can find it.
    const familyRes = await fetch(`${SUPABASE_URL}/rest/v1/families`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({ mode: 'single' }),
    });
    if (!familyRes.ok) {
      await fetch(`${SUPABASE_URL}/rest/v1/households?id=eq.${household.id}`, { method: 'DELETE', headers });
      const detail = await familyRes.text().catch(() => '');
      return serverError(`Failed to create family: ${detail}`, 'setup:family', detail);
    }
    const [family] = await familyRes.json() as any[];

    const linkRes = await fetch(`${SUPABASE_URL}/rest/v1/household_family_link`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ household_id: household.id, family_id: family.id, role_in_family: 'primary' }),
    });
    if (!linkRes.ok) {
      await fetch(`${SUPABASE_URL}/rest/v1/families?id=eq.${family.id}`, { method: 'DELETE', headers });
      await fetch(`${SUPABASE_URL}/rest/v1/households?id=eq.${household.id}`, { method: 'DELETE', headers });
      const detail = await linkRes.text().catch(() => '');
      return serverError(`Failed to link household to family: ${detail}`, 'setup:link', detail);
    }

    const memberRes = await fetch(`${SUPABASE_URL}/rest/v1/household_members`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        household_id: household.id,
        auth_user_id: authUser.id,
        name: memberName,
        email: authUser.email,
        role: 'superadmin',
        color: 'indigo',
      }),
    });
    if (!memberRes.ok) {
      const detail = await memberRes.text().catch(() => '');
      // Roll back the orphaned household so retries don't pile up dead rows.
      await fetch(`${SUPABASE_URL}/rest/v1/households?id=eq.${household.id}`, { method: 'DELETE', headers });
      return serverError(`Failed to create member: ${detail}`, 'setup:member', detail);
    }

    return j({ ok: true, householdId: household.id });
  }

  if (action === 'startChildConsent') {
    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
    const callerRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?auth_user_id=eq.${authUser.id}&select=household_id,role`,
      { headers }
    );
    const caller = (callerRes.ok ? await callerRes.json() as any[] : [])[0];
    if (!caller || (caller.role !== 'superadmin' && caller.role !== 'admin')) {
      return j({ error: 'Only superadmin/admin can grant parental consent' }, 403);
    }
    try {
      const url = await startConsent({
        authUserId: authUser.id, householdId: caller.household_id,
        childName: body.memberName, origin: new URL(req.url).origin,
      });
      return j({ url });
    } catch (err: any) {
      return serverError(err?.message || 'Failed to start consent verification', 'setup:coppa-start', err);
    }
  }

  if (action === 'inviteMember') {
    const { memberName, email, role, color, consentSessionId } = body;

    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };

    // Caller must be a superadmin/admin of a real household.
    const callerRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?auth_user_id=eq.${authUser.id}&select=household_id,role`,
      { headers }
    );
    const callerRows = callerRes.ok ? await callerRes.json() as any[] : [];
    const caller = callerRows[0];
    if (!caller || (caller.role !== 'superadmin' && caller.role !== 'admin')) {
      return j({ error: 'Only superadmin/admin can invite members' }, 403);
    }

    // Guard: email not already a member of this household.
    const existingRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?household_id=eq.${caller.household_id}&email=eq.${encodeURIComponent(email)}&select=id`,
      { headers }
    );
    const existing = existingRes.ok ? await existingRes.json() as any[] : [];
    if (existing.length > 0) return j({ error: 'That email is already a member of this household' }, 409);

    // Under-13 accounts need verified parental consent (single-use card verification).
    if (role === 'child') {
      if (!consentSessionId) return j({ error: 'Parental consent verification is required to add a child.' }, 403);
      const consent = await consumeConsent({
        sessionId: consentSessionId, authUserId: authUser.id,
        householdId: caller.household_id, childName: memberName,
      });
      if (!consent.ok) return j({ error: consent.error }, 403);
    }

    // Pending row: no auth_user_id yet — claimed on the invitee's first sign-in.
    const memberRes = await fetch(`${SUPABASE_URL}/rest/v1/household_members`, {
      method: 'POST',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({
        household_id: caller.household_id,
        auth_user_id: null,
        name: memberName,
        email,
        role,
        color,
      }),
    });
    if (!memberRes.ok) {
      const detail = await memberRes.text().catch(() => '');
      return serverError(`Failed to create invite: ${detail}`, 'setup:invite', detail);
    }

    const inviteRes = await fetch(`${SUPABASE_URL}/auth/v1/invite`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ email }),
    });
    if (!inviteRes.ok) {
      if (inviteRes.status === 422) {
        // Already a confirmed Supabase Auth user elsewhere — no invite email
        // needed, they can just sign in with Google and the app will claim
        // this pending row on their next sign-in via claimInvite.
        return j({ ok: true, note: 'This person already has an account — they can sign in directly to join.' });
      }
      const detail = await inviteRes.text().catch(() => '');
      return j({ error: `Member added, but the invite email failed to send: ${detail}` }, 502);
    }

    return j({ ok: true });
  }

  if (action === 'claimInvite') {
    if (!authUser.email) return j({ error: 'Your account has no email to match against' }, 400);

    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };

    const pendingRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?email=eq.${encodeURIComponent(authUser.email)}&auth_user_id=is.null&select=id,household_id`,
      { headers }
    );
    const pendingRows = pendingRes.ok ? await pendingRes.json() as any[] : [];
    const pending = pendingRows[0];
    if (!pending) return j({ error: 'No pending invite found for your email' }, 404);

    const claimRes = await fetch(`${SUPABASE_URL}/rest/v1/household_members?id=eq.${pending.id}`, {
      method: 'PATCH',
      headers: { ...headers, Prefer: 'return=representation' },
      body: JSON.stringify({ auth_user_id: authUser.id }),
    });
    if (!claimRes.ok) {
      const detail = await claimRes.text().catch(() => '');
      return serverError(`Failed to claim invite: ${detail}`, 'setup:claim', detail);
    }

    return j({ ok: true, householdId: pending.household_id });
  }

  if (action === 'removeMember') {
    const { memberId } = body;

    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };

    // Held to a tighter bar than inviteMember (superadmin/admin) — removal is
    // more destructive.
    const callerRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?auth_user_id=eq.${authUser.id}&select=id,household_id,role`,
      { headers }
    );
    const callerRows = callerRes.ok ? await callerRes.json() as any[] : [];
    const caller = callerRows[0];
    if (!caller || caller.role !== 'superadmin') {
      return j({ error: 'Only superadmin can remove members' }, 403);
    }

    // The database matches ids in any case, so compare them the same way.
    if (caller.id.toLowerCase() === memberId.toLowerCase()) {
      return j({ error: 'Cannot remove yourself' }, 400);
    }

    // Cross-tenant guard: target must belong to the caller's own household.
    const targetRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?id=eq.${memberId}&household_id=eq.${caller.household_id}&select=id`,
      { headers }
    );
    const targetRows = targetRes.ok ? await targetRes.json() as any[] : [];
    if (targetRows.length === 0) {
      return j({ error: 'No member with that id in your household' }, 404);
    }

    // Delete the rows this member owns first: private items, bank connection
    // and transactions. Deleting the member only blanks owner_member_id, and
    // a row with no owner is readable by the whole household. If this fails,
    // keep the member so their data stays private and removal can be retried.
    // Filtered by owner only: the member is confirmed to be in this household,
    // and a household merge can leave their rows under the old one.
    const dataRes = await fetch(
      `${SUPABASE_URL}/rest/v1/family_data?owner_member_id=eq.${memberId}`,
      { method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' } }
    );
    if (!dataRes.ok) {
      const detail = await dataRes.text().catch(() => '');
      return serverError(`Failed to delete member data: ${detail}`, 'setup:removeMember', detail);
    }

    const deleteRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?id=eq.${memberId}`,
      { method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' } }
    );
    if (!deleteRes.ok) {
      const detail = await deleteRes.text().catch(() => '');
      return serverError(`Failed to remove member: ${detail}`, 'setup:removeMember', detail);
    }

    // A bank sync, school sync or private item can be saved between the two
    // deletes above, and that row now has no owner. Nothing new can be saved
    // for a deleted member.
    const id = memberId.toLowerCase();
    const memberKeys = [
      `simplefin_access_${id}`,
      `familyos_expenses_${id}`,
      `familyos_bills_${id}`,
      `merchant_category_cache_${id}`,
      `school_grades:${id}`,
    ].map((key) => `"${key}"`).join(',');
    for (const filter of [`key=in.(${memberKeys})`, `key=like.*:owner:${id}`]) {
      const sweepRes = await fetch(
        `${SUPABASE_URL}/rest/v1/family_data?owner_member_id=is.null&${filter}`,
        { method: 'DELETE', headers: { ...headers, Prefer: 'return=minimal' } }
      );
      // The member is already gone, so reporting a failure would be wrong.
      if (!sweepRes.ok) console.error('setup:removeMember could not check for leftover rows', memberId);
    }

    return j({ ok: true });
  }

  if (action === 'updateRole') {
    const { memberId, role } = body;

    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };

    const callerRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?auth_user_id=eq.${authUser.id}&select=id,household_id,role`,
      { headers }
    );
    const callerRows = callerRes.ok ? await callerRes.json() as any[] : [];
    const caller = callerRows[0];
    if (!caller || caller.role !== 'superadmin') {
      return j({ error: 'Only superadmin can change member roles' }, 403);
    }

    if (caller.id === memberId) {
      return j({ error: 'Cannot change your own role' }, 400);
    }

    const targetRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?id=eq.${memberId}&household_id=eq.${caller.household_id}&select=id`,
      { headers }
    );
    const targetRows = targetRes.ok ? await targetRes.json() as any[] : [];
    if (targetRows.length === 0) {
      return j({ error: 'No member with that id in your household' }, 404);
    }

    const updateRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?id=eq.${memberId}`,
      {
        method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' },
        // Any role change clears a prior device-control grant rather than
        // letting it silently survive — e.g. child -> admin -> child should
        // not leave the member with the earlier explicit grant intact;
        // admin/superadmin get device access from their role directly, so
        // this only matters when landing back on child/pet.
        body: JSON.stringify({ role, can_control_devices: false }),
      }
    );
    if (!updateRes.ok) {
      const detail = await updateRes.text().catch(() => '');
      return serverError(`Failed to update role: ${detail}`, 'setup:updateRole', detail);
    }

    return j({ ok: true });
  }

  if (action === 'setDevicePermission') {
    const { memberId, canControlDevices: grant } = body;

    const serviceKey = process.env.SUPABASE_SERVICE_KEY!;
    const headers = {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': 'application/json',
    };

    const callerRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?auth_user_id=eq.${authUser.id}&select=id,household_id,role`,
      { headers }
    );
    const callerRows = callerRes.ok ? await callerRes.json() as any[] : [];
    const caller = callerRows[0];
    if (!caller || (caller.role !== 'admin' && caller.role !== 'superadmin')) {
      return j({ error: 'Only an admin can change device-control permission' }, 403);
    }

    const targetRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?id=eq.${memberId}&household_id=eq.${caller.household_id}&select=id,role`,
      { headers }
    );
    const targetRows = targetRes.ok ? await targetRes.json() as any[] : [];
    const target = targetRows[0];
    if (!target) {
      return j({ error: 'No member with that id in your household' }, 404);
    }
    if (target.role === 'admin' || target.role === 'superadmin') {
      return j({ error: 'This toggle only applies to child/pet accounts — admins already have full access' }, 400);
    }

    const updateRes = await fetch(
      `${SUPABASE_URL}/rest/v1/household_members?id=eq.${memberId}&household_id=eq.${caller.household_id}`,
      { method: 'PATCH', headers: { ...headers, Prefer: 'return=minimal' }, body: JSON.stringify({ can_control_devices: grant }) }
    );
    if (!updateRes.ok) {
      const detail = await updateRes.text().catch(() => '');
      return serverError(`Failed to update device permission: ${detail}`, 'setup:setDevicePermission', detail);
    }

    return j({ ok: true });
  }

  return j({ error: 'Unknown action. Use: createHousehold | inviteMember | claimInvite | removeMember | updateRole | setDevicePermission' }, 400);
}
