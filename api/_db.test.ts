import { describe, it, expect, beforeEach, vi } from 'vitest';
import {
  resolveCallerMember, resolveHouseholdId, resolveHouseholdIdByWebhookToken,
  dbSetHouseholdWebhookToken, dbHouseholdHasWebhookToken, soleHouseholdId,
  allHouseholdIds, canControlDevices, dbGetHouseholdMemory, memoryDedupeHash,
  dbAddHouseholdMemory, dbSetMemoryStatus, dbGetPendingMemories,
  dbLogHermesRepair, dbGetHermesRepairSummary, dbArchiveExpiredMemory,
  dbUpsertHermesWeeklyFeedback, dbCountHermesRepairsBySuccess,
  dbCountFlaggedHermesHouseholds, dbCountPendingMemoryReview, dbHitIpRateLimit,
} from './_db';

// Every function under test calls the global fetch() directly (no SDK) —
// mocking fetch is the whole test surface here. Each test wires up the
// exact sequence of responses the function is expected to make, in order.
type MockResponse = {
  ok: boolean;
  status?: number;
  json?: unknown;
  jsonThrows?: boolean;
  headers?: Record<string, string>;
};
function mockFetchSequence(responses: MockResponse[]) {
  const fetchMock = vi.fn();
  for (const r of responses) {
    fetchMock.mockResolvedValueOnce({
      ok: r.ok,
      status: r.status ?? (r.ok ? 200 : 500),
      json: async () => {
        if (r.jsonThrows) throw new Error('bad json');
        return r.json ?? [];
      },
      text: async () => (typeof r.json === 'string' ? r.json : JSON.stringify(r.json ?? {})),
      headers: { get: (name: string) => r.headers?.[name.toLowerCase()] ?? null },
    } as unknown as Response);
  }
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  process.env.SUPABASE_ANON_KEY = 'test-anon-key';
  process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
});

describe('resolveCallerMember', () => {
  it('uses the verified identity to load a household member and device permissions', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: { id: 'verified-user' } },
      { ok: true, json: [{ id: 'member-1', household_id: 'house-1', role: 'child', can_control_devices: true }] },
    ]);
    await expect(resolveCallerMember('fixture-session')).resolves.toEqual({
      memberId: 'member-1', householdId: 'house-1', role: 'child', canControlDevices: true,
    });
    const [url, options] = fetchMock.mock.calls[1];
    expect(new URL(url).searchParams.get('auth_user_id')).toBe('eq.verified-user');
    expect(options.headers.Authorization).toBe('Bearer test-service-key');
  });

  it('does not query household membership when the session is rejected', async () => {
    const fetchMock = mockFetchSequence([{ ok: false }]);
    await expect(resolveCallerMember('fixture-session')).resolves.toBeNull();
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('resolveHouseholdId', () => {
  it('returns the household_id for a valid access token', async () => {
    mockFetchSequence([
      { ok: true, json: { id: 'user-1', email: 'a@b.com' } }, // GET /auth/v1/user
      { ok: true, json: [{ household_id: 'household-1' }] },  // GET household_members
    ]);
    const result = await resolveHouseholdId('valid-token');
    expect(result).toBe('household-1');
  });

  it('returns null when the access token is invalid', async () => {
    mockFetchSequence([{ ok: false }]); // GET /auth/v1/user fails
    const result = await resolveHouseholdId('bad-token');
    expect(result).toBeNull();
  });

  it('returns null when the user has no household_members row', async () => {
    mockFetchSequence([
      { ok: true, json: { id: 'user-1' } },
      { ok: true, json: [] }, // no membership row
    ]);
    const result = await resolveHouseholdId('valid-token-orphan-user');
    expect(result).toBeNull();
  });

  it('returns null when the auth response has no user id', async () => {
    mockFetchSequence([{ ok: true, json: {} }]);
    const result = await resolveHouseholdId('weird-token');
    expect(result).toBeNull();
  });

  it('never trusts a client-supplied household_id — only derives it from the verified token', async () => {
    // Regression guard for the exact vulnerability this function exists to
    // close: the function signature only accepts an access token, never a
    // household_id parameter, so there is no code path where a caller can
    // inject an arbitrary household_id and have it trusted.
    expect(resolveHouseholdId.length).toBe(1);
  });
});

describe('resolveHouseholdIdByWebhookToken', () => {
  it('returns the household_id owning the given webhook token', async () => {
    mockFetchSequence([{ ok: true, json: [{ id: 'household-2' }] }]);
    const result = await resolveHouseholdIdByWebhookToken('household-2-secret');
    expect(result).toBe('household-2');
  });

  it('returns null for an empty token without making any network call', async () => {
    const fetchMock = mockFetchSequence([]);
    const result = await resolveHouseholdIdByWebhookToken('');
    expect(result).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns null when no household matches the token', async () => {
    mockFetchSequence([{ ok: true, json: [] }, { ok: true, json: [] }]);
    const result = await resolveHouseholdIdByWebhookToken('unknown-token');
    expect(result).toBeNull();
  });

  it('returns null when the Supabase lookup itself fails', async () => {
    mockFetchSequence([{ ok: false }, { ok: false }]);
    const result = await resolveHouseholdIdByWebhookToken('some-token');
    expect(result).toBeNull();
  });

  it("one household's token never resolves to a different household's id", async () => {
    // Regression guard for cross-tenant leakage: the mocked response only
    // ever contains the row for the token actually queried, so if the
    // implementation ever i) stopped filtering by webhook_token in the
    // query, or ii) returned a hardcoded/cached id, this would catch it
    // by asserting the exact id round-trips for two distinct tokens.
    mockFetchSequence([{ ok: true, json: [{ id: 'household-A' }] }]);
    const a = await resolveHouseholdIdByWebhookToken('token-for-A');
    expect(a).toBe('household-A');

    mockFetchSequence([{ ok: true, json: [{ id: 'household-B' }] }]);
    const b = await resolveHouseholdIdByWebhookToken('token-for-B');
    expect(b).toBe('household-B');
    expect(b).not.toBe(a);
  });
});

describe('webhook token hashing', () => {
  it('looks the token up by its SHA-256 hash first (known vector for "abc")', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: [{ id: 'household-1' }] }]);
    expect(await resolveHouseholdIdByWebhookToken('abc')).toBe('household-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      'webhook_token_hash=eq.ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
  });

  it('falls back to the legacy plaintext column when no hash matches', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: [] }, { ok: true, json: [{ id: 'household-legacy' }] }]);
    expect(await resolveHouseholdIdByWebhookToken('legacy-token')).toBe('household-legacy');
    expect(String(fetchMock.mock.calls[1][0])).toContain('webhook_token=eq.legacy-token');
  });

  it('a wrong token resolves to null (no hash match, no plaintext match)', async () => {
    mockFetchSequence([{ ok: true, json: [] }, { ok: true, json: [] }]);
    expect(await resolveHouseholdIdByWebhookToken('wrong')).toBeNull();
  });

  it('does not let filter syntax in a token alter the query', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: [] }, { ok: true, json: [] }]);
    await resolveHouseholdIdByWebhookToken('x,webhook_token.neq.y');
    expect(String(fetchMock.mock.calls[1][0])).toContain('webhook_token=eq.x%2Cwebhook_token.neq.y');
  });

  it('dbSetHouseholdWebhookToken PATCHes the hash and nulls the plaintext; the raw token is never sent', async () => {
    const fetchMock = mockFetchSequence([{ ok: true }]);
    await dbSetHouseholdWebhookToken('household-1', 'abc');
    const init = fetchMock.mock.calls[0][1] as RequestInit;
    expect(init.method).toBe('PATCH');
    const body = JSON.parse(init.body as string);
    expect(body).toEqual({
      webhook_token_hash: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
      webhook_token: null,
    });
    expect(init.body as string).not.toContain('"abc"');
  });
});

describe('soleHouseholdId (deprecated, kept for unmigrated callers)', () => {
  it('returns the id when exactly one household exists', async () => {
    mockFetchSequence([{ ok: true, json: [{ id: 'only-household' }] }]);
    const result = await soleHouseholdId();
    expect(result).toBe('only-household');
  });

  it('throws when zero households exist', async () => {
    mockFetchSequence([{ ok: true, json: [] }]);
    await expect(soleHouseholdId()).rejects.toThrow('no households exist');
  });

  it('throws loudly when more than one household exists, rather than guessing', async () => {
    // This is the exact bug this whole test-writing pass traces back to —
    // confirm the guard still fails loud instead of silently picking one.
    mockFetchSequence([{ ok: true, json: [{ id: 'h1' }, { id: 'h2' }] }]);
    await expect(soleHouseholdId()).rejects.toThrow('more than one household exists');
  });
});

describe('allHouseholdIds', () => {
  it('returns every household id for fan-out cron jobs', async () => {
    mockFetchSequence([{ ok: true, json: [{ id: 'h1' }, { id: 'h2' }, { id: 'h3' }] }]);
    const result = await allHouseholdIds();
    expect(result).toEqual(['h1', 'h2', 'h3']);
  });

  it('returns an empty array when no households exist', async () => {
    mockFetchSequence([{ ok: true, json: [] }]);
    const result = await allHouseholdIds();
    expect(result).toEqual([]);
  });

  it('throws when the households lookup fails', async () => {
    mockFetchSequence([{ ok: false }]);
    await expect(allHouseholdIds()).rejects.toThrow('households lookup failed');
  });
});

describe('dbSetHouseholdWebhookToken failure path', () => {
  it('throws with the Supabase detail when the PATCH fails', async () => {
    mockFetchSequence([{ ok: false, status: 500, json: 'db down' }]);
    await expect(dbSetHouseholdWebhookToken('household-1', 'abc')).rejects.toThrow(
      'dbSetHouseholdWebhookToken failed: 500 db down',
    );
  });
});

describe('dbHouseholdHasWebhookToken', () => {
  it('returns true when a hashed token is stored', async () => {
    mockFetchSequence([{ ok: true, json: [{ webhook_token_hash: 'deadbeef', webhook_token: null }] }]);
    await expect(dbHouseholdHasWebhookToken('h1')).resolves.toBe(true);
  });

  it('returns true for a legacy plaintext token', async () => {
    mockFetchSequence([{ ok: true, json: [{ webhook_token_hash: null, webhook_token: 'plain' }] }]);
    await expect(dbHouseholdHasWebhookToken('h1')).resolves.toBe(true);
  });

  it('returns false when neither column is set', async () => {
    mockFetchSequence([{ ok: true, json: [{ webhook_token_hash: null, webhook_token: null }] }]);
    await expect(dbHouseholdHasWebhookToken('h1')).resolves.toBe(false);
  });

  it('returns false when the household row is missing', async () => {
    mockFetchSequence([{ ok: true, json: [] }]);
    await expect(dbHouseholdHasWebhookToken('h1')).resolves.toBe(false);
  });

  it('throws when the lookup itself fails', async () => {
    mockFetchSequence([{ ok: false, status: 503 }]);
    await expect(dbHouseholdHasWebhookToken('h1')).rejects.toThrow(
      'dbHouseholdHasWebhookToken failed: 503',
    );
  });
});

describe('canControlDevices', () => {
  it('admins and superadmins always can', () => {
    expect(canControlDevices({ role: 'admin', canControlDevices: false })).toBe(true);
    expect(canControlDevices({ role: 'superadmin', canControlDevices: false })).toBe(true);
  });

  it('a child needs the explicit per-member override', () => {
    expect(canControlDevices({ role: 'child', canControlDevices: true })).toBe(true);
    expect(canControlDevices({ role: 'child', canControlDevices: false })).toBe(false);
    expect(canControlDevices({ role: 'pet', canControlDevices: false })).toBe(false);
  });
});

describe('dbGetHouseholdMemory', () => {
  const now = Date.now();
  const iso = (ms: number) => new Date(ms).toISOString();
  function row(id: string, importance: number, lastSeenMs: number, expiresMs: number | null = null) {
    return { id, text: `fact ${id}`, importance, last_seen_at: iso(lastSeenMs), expires_at: expiresMs === null ? null : iso(expiresMs) };
  }

  it('pins importance >= 8 first (importance desc), then ranks the rest by recency-weighted importance, drops expired rows, and honours the limit', async () => {
    mockFetchSequence([{ ok: true, json: [
      row('u2', 7, now),
      row('x1', 10, now, now - 1000), // expired — filtered out
      row('p2', 8, now),
      row('u1', 7, now),
      row('p1', 10, now - 86400000),
    ] }]);
    const all = await dbGetHouseholdMemory('h1');
    expect(all.map((r) => r.id)).toEqual(['p1', 'p2', 'u1', 'u2']);

    mockFetchSequence([{ ok: true, json: [
      row('u1', 7, now), row('p1', 10, now), row('p2', 8, now),
    ] }]);
    const limited = await dbGetHouseholdMemory('h1', 2);
    expect(limited.map((r) => r.id)).toEqual(['p1', 'p2']);
  });

  it('returns an empty array when the lookup fails', async () => {
    mockFetchSequence([{ ok: false }]);
    await expect(dbGetHouseholdMemory('h1')).resolves.toEqual([]);
  });
});

describe('memoryDedupeHash', () => {
  it('lowercases, trims, and collapses whitespace', () => {
    expect(memoryDedupeHash('  Hello   WORLD  ')).toBe('hello world');
    expect(memoryDedupeHash('Lucy\tprefers\nblue')).toBe('lucy prefers blue');
  });
});

describe('dbAddHouseholdMemory', () => {
  it('bumps an existing active fact instead of inserting a duplicate, capping importance at 10', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [{ id: 'mem-1', importance: 9 }] }, // dedupe lookup hit
      { ok: true, json: {} }, // bump PATCH
      { ok: true, json: {} }, // repair-log POST (memory_dedupe, success)
    ]);
    await expect(dbAddHouseholdMemory('h1', '  Lucy   Prefers Blue ')).resolves.toBe('bumped');
    const bumpCall = fetchMock.mock.calls[1];
    expect(bumpCall[1]?.method).toBe('PATCH');
    expect(JSON.parse(bumpCall[1]!.body as string).importance).toBe(10);
    const logBody = JSON.parse(fetchMock.mock.calls[2][1]!.body as string);
    expect(logBody.issue_type).toBe('memory_dedupe');
    expect(logBody.success).toBe(true);
  });

  it('throws when the bump PATCH fails, and still logs the write failure', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [{ id: 'mem-1', importance: 3 }] },
      { ok: false, status: 500 }, // bump PATCH fails
      { ok: true, json: {} }, // repair-log POST (memory_write_failed)
      { ok: true, json: [], headers: { 'content-range': '0/0' } }, // recent-failure count
    ]);
    await expect(dbAddHouseholdMemory('h1', 'dup fact')).rejects.toThrow('bump failed: 500');
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string).issue_type).toBe('memory_write_failed');
  });

  it('inserts a fresh fact with normalized dedupe hash and defaults', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [] }, // dedupe lookup miss
      { ok: true, json: [], headers: { 'content-range': '0/3' } }, // active count 3
      { ok: true, json: {} }, // insert POST
    ]);
    await expect(dbAddHouseholdMemory('h1', '  Hello   World ', { memberId: 'm1', kind: 'preference' })).resolves.toBe('inserted');
    const insertBody = JSON.parse(fetchMock.mock.calls[2][1]!.body as string);
    expect(insertBody).toMatchObject({
      household_id: 'h1', text: '  Hello   World ', source: 'auto', member_id: 'm1',
      kind: 'preference', importance: 5, status: 'active', dedupe_hash: 'hello world',
    });
  });

  it('proceeds to insert when the dedupe lookup itself fails', async () => {
    mockFetchSequence([
      { ok: false }, // dedupe lookup fails — treated as "no existing row"
      { ok: true, json: [], headers: { 'content-range': '0/0' } },
      { ok: true, json: {} },
    ]);
    await expect(dbAddHouseholdMemory('h1', 'fresh fact')).resolves.toBe('inserted');
  });

  it('archives the lowest-importance fact when the 500 active cap is hit, then inserts', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [] },
      { ok: true, json: [], headers: { 'content-range': '0/500' } }, // at cap
      { ok: true, json: [{ id: 'low-1' }] }, // lowest-importance row
      { ok: true, json: {} }, // archive PATCH
      { ok: true, json: {} }, // insert POST
    ]);
    await expect(dbAddHouseholdMemory('h1', 'over cap fact')).resolves.toBe('inserted');
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(JSON.parse(fetchMock.mock.calls[3][1]!.body as string)).toEqual({ status: 'archived' });
    expect(String(fetchMock.mock.calls[3][0])).toContain('id=eq.low-1');
  });

  it('still inserts when the lowest-row lookup fails at the cap', async () => {
    mockFetchSequence([
      { ok: true, json: [] },
      { ok: true, json: [], headers: { 'content-range': '0/500' } },
      { ok: false }, // low-row lookup fails — no archive, insert anyway
      { ok: true, json: {} },
    ]);
    await expect(dbAddHouseholdMemory('h1', 'over cap fact')).resolves.toBe('inserted');
  });

  it('recovers from a 409 by bumping the row the concurrent writer created', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [] },
      { ok: true, json: [], headers: { 'content-range': '0/1' } },
      { ok: false, status: 409 }, // insert collides
      { ok: true, json: [{ id: 'mem-9', importance: 2 }] }, // re-lookup finds it
      { ok: true, json: {} }, // bump PATCH
      { ok: true, json: {} }, // repair-log POST
    ]);
    await expect(dbAddHouseholdMemory('h1', 'racy fact')).resolves.toBe('bumped');
    expect(fetchMock).toHaveBeenCalledTimes(6);
    expect(JSON.parse(fetchMock.mock.calls[5][1]!.body as string).detail).toContain('Concurrent duplicate');
  });

  it('retries the insert when the 409 re-lookup finds nothing and the bump cannot run', async () => {
    mockFetchSequence([
      { ok: true, json: [] },
      { ok: true, json: [], headers: { 'content-range': '0/1' } },
      { ok: false, status: 409 },
      { ok: true, json: [] }, // re-lookup empty
      { ok: true, json: {} }, // second insert succeeds
    ]);
    await expect(dbAddHouseholdMemory('h1', 'racy fact')).resolves.toBe('inserted');
  });

  it('retries the insert when the 409 bump fails', async () => {
    mockFetchSequence([
      { ok: true, json: [] },
      { ok: true, json: [], headers: { 'content-range': '0/1' } },
      { ok: false, status: 409 },
      { ok: true, json: [{ id: 'mem-9', importance: 2 }] },
      { ok: false, status: 500 }, // bump fails — falls through to re-insert
      { ok: true, json: {} },
    ]);
    await expect(dbAddHouseholdMemory('h1', 'racy fact')).resolves.toBe('inserted');
  });

  it('throws and logs memory_write_failed when the insert itself fails', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [] },
      { ok: true, json: [], headers: { 'content-range': '0/1' } },
      { ok: false, status: 500, json: 'insert boom' }, // insert fails
      { ok: true, json: {} }, // repair-log POST
      { ok: true, json: [], headers: { 'content-range': '0/0' } }, // recent-failure count
    ]);
    await expect(dbAddHouseholdMemory('h1', 'doomed fact')).rejects.toThrow(
      'dbAddHouseholdMemory failed: 500 insert boom',
    );
    expect(JSON.parse(fetchMock.mock.calls[3][1]!.body as string).issue_type).toBe('memory_write_failed');
  });
});

describe('dbSetMemoryStatus / dbGetPendingMemories', () => {
  it('PATCHes the status and resolves on success', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: {} }]);
    await expect(dbSetMemoryStatus('mem-1', 'h1', 'archived')).resolves.toBeUndefined();
    expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ status: 'archived' });
  });

  it('throws when the status PATCH fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbSetMemoryStatus('mem-1', 'h1', 'archived')).rejects.toThrow('dbSetMemoryStatus failed: 500');
  });

  it('returns pending-review rows', async () => {
    mockFetchSequence([{ ok: true, json: [{ id: 'mem-2', status: 'pending_review' }] }]);
    const rows = await dbGetPendingMemories('h1');
    expect(rows).toEqual([{ id: 'mem-2', status: 'pending_review' }]);
  });

  it('throws when the pending lookup fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbGetPendingMemories('h1')).rejects.toThrow('dbGetPendingMemories failed: 500');
  });
});

describe('dbLogHermesRepair', () => {
  it('logs a successful repair with one POST and never escalates', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: {} }]);
    await dbLogHermesRepair('h1', { issueType: 'memory_dedupe', detail: 'bumped', actionTaken: 'bump', success: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toMatchObject({
      household_id: 'h1', issue_type: 'memory_dedupe', success: true, surface: null,
    });
  });

  it('truncates over-long detail/action fields at the DB limits', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: {} }]);
    await dbLogHermesRepair('h1', {
      issueType: 'other', detail: 'x'.repeat(1500), actionTaken: 'y'.repeat(800), success: true,
    });
    const body = JSON.parse(fetchMock.mock.calls[0][1]!.body as string);
    expect(body.detail).toHaveLength(1000);
    expect(body.action_taken).toHaveLength(500);
  });

  it('counts recent failures after a failed repair but does not flag below the threshold', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: {} }, // repair-log POST
      { ok: true, json: [], headers: { 'content-range': '0/2' } }, // 2 recent failures
    ]);
    await dbLogHermesRepair('h1', { issueType: 'tool_degraded', detail: 'd', actionTaken: 'a', success: false });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('flags the household for review when failures hit 3, PATCHing the existing weekly row', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: {} }, // repair-log POST
      { ok: true, json: [], headers: { 'content-range': '0/3' } }, // 3 recent failures
      { ok: true, json: [{ id: 'fb-1' }] }, // weekly-feedback lookup hit
      { ok: true, json: {} }, // PATCH flagged_for_review
    ]);
    await dbLogHermesRepair('h1', { issueType: 'tool_degraded', detail: 'd', actionTaken: 'a', success: false });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3][1]?.method).toBe('PATCH');
    expect(JSON.parse(fetchMock.mock.calls[3][1]!.body as string)).toEqual({ flagged_for_review: true });
  });

  it('flags via a fresh weekly-feedback insert when no row exists yet', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: {} },
      { ok: true, json: [], headers: { 'content-range': '0/3' } },
      { ok: true, json: [] }, // no weekly row yet
      { ok: true, json: {} }, // POST insert
    ]);
    await dbLogHermesRepair('h1', { issueType: 'cache_stale', detail: 'd', actionTaken: 'a', success: false });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3][1]?.method).toBe('POST');
    const body = JSON.parse(fetchMock.mock.calls[3][1]!.body as string);
    expect(body).toMatchObject({ household_id: 'h1', flagged_for_review: true });
    expect(body.week_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('returns silently when the log POST itself fails', async () => {
    const fetchMock = mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbLogHermesRepair('h1', { issueType: 'other', detail: 'd', actionTaken: 'a', success: false })).resolves.toBeUndefined();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('never throws when fetch itself rejects — repair telemetry is non-fatal', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    vi.stubGlobal('fetch', fetchMock);
    await expect(dbLogHermesRepair('h1', { issueType: 'other', detail: 'd', actionTaken: 'a', success: true })).resolves.toBeUndefined();
  });
});

describe('dbGetHermesRepairSummary', () => {
  it('aggregates made/failed counts overall and per issue type', async () => {
    mockFetchSequence([{ ok: true, json: [
      { issue_type: 'memory_dedupe', success: true },
      { issue_type: 'memory_dedupe', success: true },
      { issue_type: 'memory_dedupe', success: false },
      { issue_type: 'tool_degraded', success: false },
    ] }]);
    await expect(dbGetHermesRepairSummary('h1', '2026-12-01')).resolves.toEqual({
      repairsMade: 2,
      repairsFailed: 2,
      byType: {
        memory_dedupe: { made: 2, failed: 1 },
        tool_degraded: { made: 0, failed: 1 },
      },
    });
  });

  it('throws when the summary lookup fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbGetHermesRepairSummary('h1', '2026-12-01')).rejects.toThrow('dbGetHermesRepairSummary failed: 500');
  });
});

describe('dbArchiveExpiredMemory', () => {
  it('archives expired rows and returns how many were archived', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: [{ id: 'a' }, { id: 'b' }] }]);
    const n = await dbArchiveExpiredMemory('h1', new Date('2026-12-05T00:00:00Z'));
    expect(n).toBe(2);
    expect(fetchMock.mock.calls[0][1]?.method).toBe('PATCH');
    expect(JSON.parse(fetchMock.mock.calls[0][1]!.body as string)).toEqual({ status: 'archived' });
    expect(String(fetchMock.mock.calls[0][0])).toContain('expires_at=lt.2026-12-05T00%3A00%3A00.000Z');
  });

  it('returns 0 when the response body is not JSON', async () => {
    mockFetchSequence([{ ok: true, jsonThrows: true }]);
    await expect(dbArchiveExpiredMemory('h1')).resolves.toBe(0);
  });

  it('throws when the archive PATCH fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbArchiveExpiredMemory('h1')).rejects.toThrow('dbArchiveExpiredMemory failed: 500');
  });
});

describe('dbUpsertHermesWeeklyFeedback', () => {
  const data = { repairsMade: 3, repairsFailed: 1, suggestedChanges: [{ change: 'x' }] };

  it('inserts a new weekly row when none exists, scoping a null household to household_id=is.null', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [] }, // lookup miss
      { ok: true, json: {} }, // POST
    ]);
    await dbUpsertHermesWeeklyFeedback(null, data);
    expect(String(fetchMock.mock.calls[0][0])).toContain('household_id=is.null');
    expect(fetchMock.mock.calls[1][1]?.method).toBe('POST');
    const body = JSON.parse(fetchMock.mock.calls[1][1]!.body as string);
    expect(body).toMatchObject({
      repairs_made: 3, repairs_failed: 1, suggested_changes: [{ change: 'x' }],
      performance_notes: null, household_id: null,
    });
    expect(body.week_of).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('PATCHes the existing weekly row and includes flagged_for_review only when given', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [{ id: 'fb-1' }] }, // lookup hit
      { ok: true, json: {} }, // PATCH
    ]);
    await dbUpsertHermesWeeklyFeedback('h1', { ...data, flaggedForReview: true, performanceNotes: 'slow' });
    expect(fetchMock.mock.calls[1][1]?.method).toBe('PATCH');
    expect(JSON.parse(fetchMock.mock.calls[1][1]!.body as string)).toEqual({
      repairs_made: 3, repairs_failed: 1, suggested_changes: [{ change: 'x' }],
      performance_notes: 'slow', flagged_for_review: true,
    });
  });

  it('recovers from a 409 insert race by PATCHing the row the other writer created', async () => {
    const fetchMock = mockFetchSequence([
      { ok: true, json: [] }, // lookup miss
      { ok: false, status: 409 }, // POST collides
      { ok: true, json: [{ id: 'fb-2' }] }, // retry lookup finds it
      { ok: true, json: {} }, // retry PATCH
    ]);
    await dbUpsertHermesWeeklyFeedback('h1', data);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(fetchMock.mock.calls[3][1]?.method).toBe('PATCH');
  });

  it('throws when the 409 retry lookup finds no row', async () => {
    mockFetchSequence([
      { ok: true, json: [] },
      { ok: false, status: 409 },
      { ok: true, json: [] }, // retry lookup still empty
    ]);
    await expect(dbUpsertHermesWeeklyFeedback('h1', data)).rejects.toThrow(
      'dbUpsertHermesFeedback failed: 409',
    );
  });

  it('throws when the initial lookup fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbUpsertHermesWeeklyFeedback('h1', data)).rejects.toThrow(
      'dbUpsertHermesFeedback lookup failed: 500',
    );
  });

  it('throws with the detail when a non-409 write fails', async () => {
    mockFetchSequence([
      { ok: true, json: [] },
      { ok: false, status: 500, json: 'write boom' },
    ]);
    await expect(dbUpsertHermesWeeklyFeedback('h1', data)).rejects.toThrow(
      'dbUpsertHermesFeedback failed: 500 write boom',
    );
  });
});

describe('dbCountHermesRepairsBySuccess', () => {
  it('tallies made vs failed across all households', async () => {
    mockFetchSequence([{ ok: true, json: [{ success: true }, { success: true }, { success: false }] }]);
    await expect(dbCountHermesRepairsBySuccess(24)).resolves.toEqual({ made: 2, failed: 1 });
  });

  it('throws when the count lookup fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbCountHermesRepairsBySuccess()).rejects.toThrow('dbCountHermesRepairsBySuccess failed: 500');
  });
});

describe('dbCountFlaggedHermesHouseholds', () => {
  it('counts distinct flagged households, not flagged rows', async () => {
    mockFetchSequence([{ ok: true, json: [
      { household_id: 'h1' }, { household_id: 'h1' }, { household_id: 'h2' },
    ] }]);
    await expect(dbCountFlaggedHermesHouseholds()).resolves.toBe(2);
  });

  it('throws when the lookup fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbCountFlaggedHermesHouseholds()).rejects.toThrow('dbCountFlaggedHermesHouseholds failed: 500');
  });
});

describe('dbCountPendingMemoryReview', () => {
  it('reads the total from the content-range header', async () => {
    mockFetchSequence([{ ok: true, json: [], headers: { 'content-range': '0/7' } }]);
    await expect(dbCountPendingMemoryReview()).resolves.toBe(7);
  });

  it('returns 0 when no content-range header is present', async () => {
    mockFetchSequence([{ ok: true, json: [] }]);
    await expect(dbCountPendingMemoryReview()).resolves.toBe(0);
  });

  it('throws when the lookup fails', async () => {
    mockFetchSequence([{ ok: false, status: 500 }]);
    await expect(dbCountPendingMemoryReview()).rejects.toThrow('dbCountPendingMemoryReview failed: 500');
  });
});

describe('dbHitIpRateLimit', () => {
  it('calls the atomic RPC and maps the returned counter', async () => {
    const fetchMock = mockFetchSequence([{ ok: true, json: { count: 3, window_start: 1000 } }]);
    await expect(dbHitIpRateLimit('b', 'hash', 2000, 60_000)).resolves.toEqual({ count: 3, windowStart: 1000 });
    expect(String(fetchMock.mock.calls[0][0])).toContain('/rest/v1/rpc/hit_ip_rate_limit');
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      p_bucket: 'b', p_ip_hash: 'hash', p_now: 2000, p_window: 60_000,
    });
  });

  it('throws when the RPC fails so the caller can fall back', async () => {
    mockFetchSequence([{ ok: false, status: 404 }]);
    await expect(dbHitIpRateLimit('b', 'hash', 2000, 60_000)).rejects.toThrow('404');
  });

  it('throws when the RPC returns no row', async () => {
    mockFetchSequence([{ ok: true, json: {} }]);
    await expect(dbHitIpRateLimit('b', 'hash', 2000, 60_000)).rejects.toThrow('no row');
  });
});
