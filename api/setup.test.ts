import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('./_coppaConsent.js', () => ({ startConsent: vi.fn(), consumeConsent: vi.fn() }));

import handler from './setup';
import { startConsent, consumeConsent } from './_coppaConsent.js';

function req(body: unknown, auth = 'Bearer valid-token') {
  return new Request('https://example.com/api/setup', {
    method: 'POST',
    headers: { authorization: auth, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

// setup.ts talks to Supabase via raw fetch calls (no _db.ts boundary — it
// runs before a household_members row is guaranteed to exist). Each test
// queues up the exact sequence of fetch responses the handler will make.
function jsonRes(body: unknown, ok = true) {
  return { ok, json: async () => body, text: async () => JSON.stringify(body) } as Response;
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal('fetch', vi.fn());
});

describe('POST /api/setup — setDevicePermission', () => {
  it('rejects with 401 when there is no bearer token', async () => {
    const res = await handler(req({ action: 'setDevicePermission', memberId: '11111111-1111-4111-8111-111111111111', canControlDevices: true }, ''));
    expect(res.status).toBe(401);
  });

  it('allows an admin to grant device-control access to a child', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' })) // getAuthUserId
      .mockResolvedValueOnce(jsonRes([{ id: 'admin-member-id', household_id: 'h1', role: 'admin' }])) // caller lookup
      .mockResolvedValueOnce(jsonRes([{ id: '11111111-1111-4111-8111-111111111111', role: 'child' }])) // target lookup
      .mockResolvedValueOnce(jsonRes({}, true)); // PATCH

    const res = await handler(req({ action: 'setDevicePermission', memberId: '11111111-1111-4111-8111-111111111111', canControlDevices: true }));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ok).toBe(true);

    const patchCall = fetchMock.mock.calls[3];
    expect(patchCall[1]?.method).toBe('PATCH');
    expect(JSON.parse(patchCall[1]!.body as string)).toEqual({ can_control_devices: true });
  });

  it('rejects with 403 when a child tries to grant device-control access', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'kid@example.com' }))
      .mockResolvedValueOnce(jsonRes([{ id: 'kid-member-id', household_id: 'h1', role: 'child' }]));

    const res = await handler(req({ action: 'setDevicePermission', memberId: '22222222-2222-4222-8222-222222222222', canControlDevices: true }));
    expect(res.status).toBe(403);
  });

  it('rejects with 404 when the target member is not in the caller\'s household', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' }))
      .mockResolvedValueOnce(jsonRes([{ id: 'admin-member-id', household_id: 'h1', role: 'admin' }]))
      .mockResolvedValueOnce(jsonRes([])); // target lookup — empty, not found

    const res = await handler(req({ action: 'setDevicePermission', memberId: '33333333-3333-4333-8333-333333333333', canControlDevices: true }));
    expect(res.status).toBe(404);
  });

  it('rejects with 400 when targeting an admin/superadmin member — the toggle is meaningless for them', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' }))
      .mockResolvedValueOnce(jsonRes([{ id: 'admin-member-id', household_id: 'h1', role: 'admin' }]))
      .mockResolvedValueOnce(jsonRes([{ id: '44444444-4444-4444-8444-444444444444', role: 'admin' }]));

    const res = await handler(req({ action: 'setDevicePermission', memberId: '44444444-4444-4444-8444-444444444444', canControlDevices: true }));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/setup — pre-household rate limit', () => {
  it('stops household creation when the atomic per-user limit is exhausted', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' }))
      .mockResolvedValueOnce(jsonRes(false));

    const res = await handler(req({ action: 'createHousehold', householdName: 'Home', memberName: 'Parent' }));
    expect(res.status).toBe(429);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(String(fetchMock.mock.calls[1][0])).toContain('/rpc/consume_setup_rate_limit');
  });

  it('fails closed if the rate-limit service is unavailable', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock.mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' }));
    fetchMock.mockRejectedValueOnce(new Error('network unavailable'));

    const res = await handler(req({ action: 'createHousehold', householdName: 'Home', memberName: 'Parent' }));
    expect(res.status).toBe(503);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('POST /api/setup — updateRole clears a stale device-control grant', () => {
  it('clears can_control_devices whenever a role change is applied', async () => {
    // Regression guard: a child granted device access, promoted to admin,
    // then demoted back to child should not silently keep the earlier grant.
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'super@example.com' }))
      .mockResolvedValueOnce(jsonRes([{ id: 'super-member-id', household_id: 'h1', role: 'superadmin' }]))
      .mockResolvedValueOnce(jsonRes([{ id: '11111111-1111-4111-8111-111111111111' }])) // target-in-household check
      .mockResolvedValueOnce(jsonRes({}, true)); // PATCH

    const res = await handler(req({ action: 'updateRole', memberId: '11111111-1111-4111-8111-111111111111', role: 'child' }));
    expect(res.status).toBe(200);

    const patchCall = fetchMock.mock.calls[3];
    expect(JSON.parse(patchCall[1]!.body as string)).toEqual({ role: 'child', can_control_devices: false });
  });
});

describe('POST /api/setup — removeMember deletes what belonged only to that member', () => {
  // The database blanks owner_member_id when a member is deleted, and a row
  // with no owner is readable by the whole household. That would include the
  // member's bank connection and transactions.
  const TARGET = '55555555-5555-4555-8555-555555555555';
  const remove = () => handler(req({ action: 'removeMember', memberId: TARGET }));
  const deletes = () => vi.mocked(fetch).mock.calls
    .filter(([, init]) => init?.method === 'DELETE')
    .map(([url]) => String(url).split('/rest/v1/')[1]);

  function asSuperadmin() {
    return vi.mocked(fetch)
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'super@example.com' }))
      .mockResolvedValueOnce(jsonRes([{ id: 'super-member-id', household_id: 'h1', role: 'superadmin' }]));
  }

  // No household filter: a household merge moves members but can leave their
  // rows under the old household.
  const ownedRows = `family_data?owner_member_id=eq.${TARGET}`;
  const leftovers = 'family_data?owner_member_id=is.null&key=in.('
    + `"simplefin_access_${TARGET}","familyos_expenses_${TARGET}","familyos_bills_${TARGET}",`
    + `"merchant_category_cache_${TARGET}","school_grades:${TARGET}")`;
  const privateLeftovers = `family_data?owner_member_id=is.null&key=like.*:owner:${TARGET}`;

  it('deletes the rows the member owns, then the member, then anything saved in between', async () => {
    asSuperadmin()
      .mockResolvedValueOnce(jsonRes([{ id: TARGET }]))
      .mockResolvedValueOnce(jsonRes({}))
      .mockResolvedValueOnce(jsonRes({}))
      .mockResolvedValueOnce(jsonRes({}))
      .mockResolvedValueOnce(jsonRes({}));

    const res = await remove();

    expect(res.status).toBe(200);
    expect(deletes()).toEqual([ownedRows, `household_members?id=eq.${TARGET}`, leftovers, privateLeftovers]);
  });

  it('keeps the member when their rows cannot be deleted', async () => {
    asSuperadmin()
      .mockResolvedValueOnce(jsonRes([{ id: TARGET }]))
      .mockResolvedValueOnce(jsonRes({ message: 'database unavailable' }, false));

    const res = await remove();

    expect(res.status).toBe(500);
    expect(deletes()).toEqual([ownedRows]);
  });

  it('still reports the removal when only the leftover sweeps fail', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    asSuperadmin()
      .mockResolvedValueOnce(jsonRes([{ id: TARGET }]))
      .mockResolvedValueOnce(jsonRes({}))
      .mockResolvedValueOnce(jsonRes({}))
      .mockResolvedValueOnce(jsonRes({ message: 'database unavailable' }, false))
      .mockResolvedValueOnce(jsonRes({ message: 'database unavailable' }, false));

    const res = await remove();

    expect(res.status).toBe(200);
    expect(logged).toHaveBeenCalledTimes(2);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining('leftover rows'), TARGET);
    logged.mockRestore();
  });

  it('refuses self-removal even when the id is sent in capitals', async () => {
    // The database matches ids in any case, so the check must too.
    const own = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
    vi.mocked(fetch)
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'super@example.com' }))
      .mockResolvedValueOnce(jsonRes([{ id: own, household_id: 'h1', role: 'superadmin' }]))
      .mockResolvedValueOnce(jsonRes([{ id: own }]))
      .mockResolvedValue(jsonRes({}));

    const res = await handler(req({ action: 'removeMember', memberId: own.toUpperCase() }));

    expect(res.status).toBe(400);
    expect(deletes()).toEqual([]);
  });

  it('deletes nothing when the member is not in the caller\'s household', async () => {
    asSuperadmin().mockResolvedValueOnce(jsonRes([]));

    const res = await remove();

    expect(res.status).toBe(404);
    expect(deletes()).toEqual([]);
  });
});

describe('POST /api/setup — startChildConsent', () => {
  it('returns the Stripe checkout URL for a superadmin starting parental consent', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' })) // getAuthUserId
      .mockResolvedValueOnce(jsonRes(true)) // rate limit: allowed
      .mockResolvedValueOnce(jsonRes([{ household_id: 'h1', role: 'superadmin' }])); // caller lookup
    vi.mocked(startConsent).mockResolvedValue('https://checkout.stripe.test/session-1');

    const res = await handler(req({ action: 'startChildConsent', memberName: 'Kid' }));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ url: 'https://checkout.stripe.test/session-1' });
    expect(startConsent).toHaveBeenCalledWith({
      authUserId: 'auth-1', householdId: 'h1', childName: 'Kid', origin: 'https://example.com',
    });
  });

  it('rejects with 403 when a non-admin tries to start consent', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'kid@example.com' }))
      .mockResolvedValueOnce(jsonRes(true))
      .mockResolvedValueOnce(jsonRes([{ household_id: 'h1', role: 'child' }]));

    const res = await handler(req({ action: 'startChildConsent', memberName: 'Kid' }));
    expect(res.status).toBe(403);
    expect(startConsent).not.toHaveBeenCalled();
  });

  it('returns 500 when starting the consent session throws', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' }))
      .mockResolvedValueOnce(jsonRes(true))
      .mockResolvedValueOnce(jsonRes([{ household_id: 'h1', role: 'admin' }]));
    vi.mocked(startConsent).mockRejectedValue(new Error('Stripe is down'));

    const res = await handler(req({ action: 'startChildConsent', memberName: 'Kid' }));
    expect(res.status).toBe(500);
  });
});

describe('POST /api/setup — inviteMember child consent gate', () => {
  it('rejects a child invite with 403 when no consent session is supplied', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' }))
      .mockResolvedValueOnce(jsonRes(true)) // rate limit: allowed
      .mockResolvedValueOnce(jsonRes([{ household_id: 'h1', role: 'admin' }])) // caller lookup
      .mockResolvedValueOnce(jsonRes([])); // email not already a member

    const res = await handler(req({ action: 'inviteMember', memberName: 'Kid', email: 'kid@example.com', role: 'child' }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Parental consent verification is required to add a child.' });
    expect(consumeConsent).not.toHaveBeenCalled();
  });

  it('rejects a child invite with 403 when the consent session does not verify', async () => {
    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce(jsonRes({ id: 'auth-1', email: 'parent@example.com' }))
      .mockResolvedValueOnce(jsonRes(true))
      .mockResolvedValueOnce(jsonRes([{ household_id: 'h1', role: 'superadmin' }]))
      .mockResolvedValueOnce(jsonRes([]));
    vi.mocked(consumeConsent).mockResolvedValue({ ok: false, error: 'Parental consent verification not found.' });

    const res = await handler(req({
      action: 'inviteMember', memberName: 'Kid', email: 'kid@example.com', role: 'child',
      consentSessionId: 'cs_test_123',
    }));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual({ error: 'Parental consent verification not found.' });
    expect(consumeConsent).toHaveBeenCalledWith({
      sessionId: 'cs_test_123', authUserId: 'auth-1', householdId: 'h1', childName: 'Kid',
    });
  });
});
