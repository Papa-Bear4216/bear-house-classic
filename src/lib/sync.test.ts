import { describe, it, expect, vi, beforeEach } from 'vitest';
import { pullFromCloud, pushToCloud, isWriteQueued, getOfflineSyncStatus, getOfflineSyncSnapshot, subscribeOfflineSyncStatus, retryOfflineWrites, clearLocalHouseholdCache, setSyncMemberId, subscribeToRealtime, getSyncConflicts } from './sync';

const realtime = vi.hoisted(() => ({
  on: vi.fn(),
  removeChannel: vi.fn(),
}));

// pullFromCloud goes through the Supabase JS client, not fetch — stub the
// client's query chain so pushToCloud has a currentHouseholdId to work with
// without a real network call.
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    from: () => ({
      select: () => ({
        eq: () => Promise.resolve({ data: [], error: null }),
      }),
    }),
    channel: () => ({ on: realtime.on }),
    removeChannel: realtime.removeChannel,
    auth: {
      getSession: () => Promise.resolve({ data: { session: { access_token: 'test-access-token' } } }),
    },
  }),
}));

function deferred<T>() {
  let resolve!: (v: T) => void;
  const promise = new Promise<T>((r) => { resolve = r; });
  return { promise, resolve };
}

// environment: 'node' in vitest.config.ts means there's no DOM localStorage;
// sync.ts calls it directly, so stub a minimal in-memory version for tests.
const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (k: string) => store.get(k) ?? null,
  setItem: (k: string, v: string) => { store.set(k, v); },
  removeItem: (k: string) => { store.delete(k); },
  key: (i: number) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
});

describe('realtime cleanup', () => {
  it('ignores a late update after the household subscription is disposed', () => {
    const channel = {};
    realtime.on.mockReturnValue({ subscribe: () => channel });
    realtime.removeChannel.mockResolvedValue('ok');
    const key = 'late-realtime-test';
    store.delete(key);

    const dispose = subscribeToRealtime('previous-household');
    const handleUpdate = realtime.on.mock.lastCall![2];
    dispose();
    handleUpdate({ new: { key, value: ['late value'] } });

    expect(realtime.removeChannel).toHaveBeenCalledWith(channel);
    expect(store.has(key)).toBe(false);
  });

  it('keeps owner-only items belonging to the resolved viewer in realtime updates', () => {
    realtime.on.mockReturnValue({ subscribe: () => ({}) });
    realtime.removeChannel.mockResolvedValue('ok');
    setSyncMemberId('member-a');
    const key = 'owner-visibility-test';
    const dispose = subscribeToRealtime('household-1');
    const handleUpdate = realtime.on.mock.lastCall![2];

    handleUpdate({ new: { key, value: [
      { id: 'own', visibility: 'owner', ownerMemberId: 'member-a' },
      { id: 'foreign', visibility: 'owner', ownerMemberId: 'member-b' },
      { id: 'shared', visibility: 'household' },
    ] } });

    expect(JSON.parse(store.get(key)!)).toEqual([
      { id: 'own', visibility: 'owner', ownerMemberId: 'member-a' },
      { id: 'shared', visibility: 'household' },
    ]);
    dispose();
    setSyncMemberId(null);
    store.delete(key);
  });
});

describe('private lists on a shared device', () => {
  it("drops another member's private lists when someone else signs in", () => {
    store.set('household_tasks:owner:member-a', '[]');
    store.set('emotion_logs:owner:member-b', '[]');
    store.set('household_tasks', '[]');

    setSyncMemberId('member-b');

    expect(store.has('household_tasks:owner:member-a')).toBe(false);
    expect(store.has('emotion_logs:owner:member-b')).toBe(true);
    expect(store.has('household_tasks')).toBe(true);
    setSyncMemberId(null);
    store.delete('emotion_logs:owner:member-b');
    store.delete('household_tasks');
  });
});

describe('pushToCloud write serialization', () => {
  beforeEach(async () => {
    await pullFromCloud('household-1');
    vi.restoreAllMocks();
  });

  it('coalesces a second push into the latest value instead of racing it', async () => {
    const first = deferred<Response>();
    const calls: any[] = [];
    const fetchMock = vi.fn().mockImplementation((_url, opts) => {
      calls.push(JSON.parse(opts.body));
      if (calls.length === 1) return first.promise;
      return Promise.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T2' }), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const p1 = pushToCloud('shopping', ['a']);
    const p2 = pushToCloud('shopping', ['a', 'b']);

    // doPush awaits the session lookup before calling fetch — flush that
    // microtask before asserting the request landed.
    await Promise.resolve();
    await Promise.resolve();

    // Only one request should be in flight at this point — the second edit
    // is queued, not sent as a competing concurrent write.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    first.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T1' }), { status: 200 }));
    await p1;
    await p2;

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(calls[0].value).toEqual(['a']);
    expect(calls[1].value).toEqual(['a', 'b']);
    // The second, queued push must carry the version the first push just
    // established (T1) — not the stale pre-push version both edits started
    // from. Otherwise the server sees it as a stale write and 409s it.
    expect(calls[1].expectedUpdatedAt).toBe('T1');
    // Transitional field for the pre-65be63d server, which still requires
    // householdId in the body — the new server ignores it. Must not be
    // silently dropped in a future refactor before every server is upgraded.
    expect(calls[0].householdId).toBe('household-1');
  });

  it('A15: keeps a local task edit and a server-added TEST Dentist item', async () => {
    const base = [{ id: 't1', title: 'TEST Soccer practice', updatedAt: 1 }];
    const local = [{ id: 't1', title: 'TEST Soccer practice moved', updatedAt: 2 }];
    const dentist = { id: 't2', title: 'TEST Dentist', updatedAt: 3 };
    const server = [base[0], dentist];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, updatedAt: '2026-12-08T00:00:00.000Z' }), { status: 200 }),
    ));
    expect(await pushToCloud('household_tasks', base)).toBe(true);

    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push(body);
      if (calls.length === 1) {
        return new Response(JSON.stringify({
          error: 'Version conflict', current: server, currentUpdatedAt: '2026-12-08T06:00:00.000Z',
        }), { status: 409 });
      }
      return new Response(JSON.stringify({ ok: true, updatedAt: '2026-12-08T06:01:00.000Z' }), { status: 200 });
    }));

    expect(await pushToCloud('household_tasks', local)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0].expectedUpdatedAt).toBe('2026-12-08T00:00:00.000Z');
    expect(calls[0].value).toEqual(local);
    expect(calls[1].expectedUpdatedAt).toBe('2026-12-08T06:00:00.000Z');
    expect(calls[1].value).toEqual([local[0], dentist]);
    expect(JSON.parse(localStorage.getItem('household_tasks')!)).toEqual([local[0], dentist]);
    expect(getSyncConflicts()).toEqual([]);
  });

  it('keeps a server add when realtime updates the merge base during an in-flight push', async () => {
    const base = [{ id: 't1', title: 'TEST Soccer practice', updatedAt: 1 }];
    const local = [{ id: 't1', title: 'TEST Soccer practice moved', updatedAt: 2 }];
    const dentist = { id: 't2', title: 'TEST Dentist', updatedAt: 3 };
    const server = [base[0], dentist];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, updatedAt: 'T1' }), { status: 200 }),
    ));
    expect(await pushToCloud('household_tasks', base)).toBe(true);

    realtime.on.mockReturnValue({ subscribe: () => ({}) });
    const dispose = subscribeToRealtime('household-1');
    const handleUpdate = realtime.on.mock.lastCall![2];
    const conflict = deferred<Response>();
    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_url, opts) => {
      calls.push(JSON.parse(opts.body));
      return calls.length === 1
        ? conflict.promise
        : Promise.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T3' }), { status: 200 }));
    }));

    const push = pushToCloud('household_tasks', local);
    await Promise.resolve();
    await Promise.resolve();
    expect(calls).toHaveLength(1);

    handleUpdate({ new: { key: 'household_tasks', value: server, updated_at: 'T2' } });
    conflict.resolve(new Response(JSON.stringify({
      error: 'Version conflict', current: server, currentUpdatedAt: 'T2',
    }), { status: 409 }));

    expect(await push).toBe(true);
    dispose();
    expect(calls[1].value).toEqual([local[0], dentist]);
    expect(JSON.parse(localStorage.getItem('household_tasks')!)).toEqual([local[0], dentist]);
  });

  it('retries a mergeable 409 only once, then adopts the newer server array', async () => {
    const base = [{ id: 't1', title: 'TEST Soccer practice', updatedAt: 1 }];
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, updatedAt: 'T1' }), { status: 200 }),
    ));
    expect(await pushToCloud('household_tasks', base)).toBe(true);

    const firstServer = [base[0], { id: 't2', title: 'TEST Dentist', updatedAt: 3 }];
    const secondServer = [{ id: 't9', title: 'TEST Later edit', updatedAt: 9 }];
    const bodies = [firstServer, secondServer];
    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, opts) => {
      const body = JSON.parse(opts.body);
      calls.push(body);
      const current = bodies[calls.length - 1];
      return new Response(JSON.stringify({
        error: 'Version conflict', current, currentUpdatedAt: `T${calls.length + 1}`,
      }), { status: 409 });
    }));

    expect(await pushToCloud('household_tasks', [{ id: 't1', title: 'TEST Soccer practice moved', updatedAt: 2 }])).toBe(false);
    expect(calls).toHaveLength(2);
    expect(calls[1].value).toEqual([
      { id: 't1', title: 'TEST Soccer practice moved', updatedAt: 2 },
      firstServer[1],
    ]);
    expect(JSON.parse(localStorage.getItem('household_tasks')!)).toEqual(secondServer);
    expect(isWriteQueued('household_tasks')).toBe(false);
  });

  it('saves a review note when both sides changed an item that has no updatedAt', async () => {
    const base = [{ id: 't1', title: 'TEST Soccer practice' }];
    const localItem = { id: 't1', title: 'TEST Soccer practice local' };
    const added = { id: 't4', title: 'TEST Pack lunch' };
    const serverItem = { id: 't1', title: 'TEST Soccer practice server' };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, updatedAt: 'T1' }), { status: 200 }),
    ));
    expect(await pushToCloud('household_tasks', base)).toBe(true);
    store.delete('sync_conflicts');

    const calls: any[] = [];
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async (_url, opts) => {
      calls.push(JSON.parse(opts.body));
      if (calls.length === 1) {
        return new Response(JSON.stringify({
          error: 'Version conflict', current: [serverItem], currentUpdatedAt: 'T2',
        }), { status: 409 });
      }
      return new Response(JSON.stringify({ ok: true, updatedAt: 'T3' }), { status: 200 });
    }));

    expect(await pushToCloud('household_tasks', [localItem, added])).toBe(true);
    expect(calls[1].value).toEqual([serverItem, added]);
    const notes = getSyncConflicts();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({
      key: 'household_tasks',
      itemId: 't1',
      local: localItem,
      server: serverItem,
      resolution: 'server',
    });
    expect(notes[0].note).toContain('review');
  });

  it('still adopts the server value when a merge key is not an id-bearing array', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, updatedAt: 'T1' }), { status: 200 }),
    ));
    expect(await pushToCloud('household_tasks', ['local-text'])).toBe(true);

    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({
        error: 'Version conflict', current: ['server-text'], currentUpdatedAt: 'T2',
      }), { status: 409 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    expect(await pushToCloud('household_tasks', ['local-text', 'more'])).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(localStorage.getItem('household_tasks')!)).toEqual(['server-text']);
  });

  it('only sends the latest of several edits queued during one in-flight push', async () => {
    const first = deferred<Response>();
    const calls: any[] = [];
    const fetchMock = vi.fn().mockImplementation((_url, opts) => {
      calls.push(JSON.parse(opts.body));
      if (calls.length === 1) return first.promise;
      return Promise.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T2' }), { status: 200 }));
    });
    vi.stubGlobal('fetch', fetchMock);

    const p1 = pushToCloud('tasks', [1]);
    void pushToCloud('tasks', [1, 2]);
    const p3 = pushToCloud('tasks', [1, 2, 3]);

    first.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T1' }), { status: 200 }));
    await p1;
    await p3;

    // Three calls queued, but only two network requests: the in-flight one
    // plus a single follow-up carrying the final value — the middle edit
    // was superseded, never sent on its own.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(calls[1].value).toEqual([1, 2, 3]);
  });

  it('on a 409 conflict, adopts the cloud value instead of keeping the local one', async () => {
    const cloudValue = ['from-other-device'];
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Version conflict', current: cloudValue, currentUpdatedAt: 'T9' }), { status: 409 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const ok = await pushToCloud('bills', ['local-edit']);

    expect(ok).toBe(false);
    expect(JSON.parse(localStorage.getItem('bills')!)).toEqual(cloudValue);

    // The next push for this key must carry the version we just adopted,
    // not the stale one the losing push started from.
    const fetchMock2 = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, updatedAt: 'T10' }), { status: 200 })
    );
    vi.stubGlobal('fetch', fetchMock2);
    await pushToCloud('bills', ['retry']);
    expect(JSON.parse(fetchMock2.mock.calls[0][1].body).expectedUpdatedAt).toBe('T9');
  });
});

describe('offline queue', () => {
  beforeEach(async () => {
    // Drain any queued writes left by a previous test before this one starts
    // — otherwise a leftover item sits ahead of this test's own key and
    // swallows its replay attempt.
    vi.stubGlobal('fetch', vi.fn().mockImplementation(() =>
      Promise.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T0' }), { status: 200 }))));
    await pullFromCloud('household-1');
    await vi.waitFor(() => expect(getOfflineSyncStatus()).toMatchObject({ syncing: false, pendingWrites: 0 }));

    store.clear();
    await pullFromCloud('household-1'); // syncEnabled = true, currentHouseholdId set
    vi.restoreAllMocks();
  });

  it('queues a write when the network fetch throws — value is durable even though the push reports false', async () => {
    // Start offline: first send throws (network down), second send succeeds.
    let call = 0;
    const fetchMock = vi.fn().mockImplementation(async () => {
      call += 1;
      if (call === 1) throw new Error('Network Error');
      return new Response(JSON.stringify({ ok: true, updatedAt: 'T9' }), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    // First push hits the network-failure branch. pushToCloud resolves
    // false (the server never confirmed), but the value is queued — the
    // caller's local edit is durable, not lost.
    const ok = await pushToCloud('shopping', ['milk']);
    expect(ok).toBe(false);
    expect(isWriteQueued('shopping')).toBe(true);

    // A second push on the (now-up) network succeeds. Success supersedes
    // the queued write — the server now has the newer full-blob value, so
    // replaying the older queued one would clobber it.
    const ok2 = await pushToCloud('shopping', ['milk', 'eggs']);
    expect(ok2).toBe(true);
    expect(isWriteQueued('shopping')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).value).toEqual(['milk', 'eggs']);
  });

  it('keeps a queued write if the next push also fails — survives until flush', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);

    const ok = await pushToCloud('tasks', [1]);
    expect(ok).toBe(false);
    expect(isWriteQueued('tasks')).toBe(true);

    // Still offline on the follow-up push — the queue keeps the latest
    // value (superseding the older queued one), nothing is dropped.
    const ok2 = await pushToCloud('tasks', [1, 2]);
    expect(ok2).toBe(false);
    expect(isWriteQueued('tasks')).toBe(true);
  });

  it('queues a write on 401 instead of dropping it — expired/refreshing tokens are transient, not permanent', async () => {
    // Before the auth fix, /api/data-write never returned 401. Now that a
    // real auth check exists, an expired-token or refresh-race 401 must not
    // permanently discard the user's edit the way a genuine 409/400 would.
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const ok = await pushToCloud('chores', ['sweep']);
    expect(ok).toBe(false);
    expect(isWriteQueued('chores')).toBe(true);
  });

  it('queues a write on 429 instead of dropping it — rate-limit bursts are transient', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: 'Rate limit exceeded' }), { status: 429 })
    );
    vi.stubGlobal('fetch', fetchMock);

    const ok = await pushToCloud('chores', ['mop']);
    expect(ok).toBe(false);
    expect(isWriteQueued('chores')).toBe(true);
  });

  it('persists the household owner and never replays a queued value into another household', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fetchMock);
    await pushToCloud('private-notes', ['household one']);

    const saved = JSON.parse(store.get('sync_offline_queue')!);
    expect(saved.find((item: any) => item.key === 'private-notes').householdId).toBe('household-1');
    expect(getOfflineSyncStatus().pendingWrites).toBeGreaterThan(0);

    await pullFromCloud('household-2');
    expect(isWriteQueued('private-notes')).toBe(false);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const matchingCallsBeforeReplay = fetchMock.mock.calls.filter((call: any[]) =>
      JSON.parse(call[1].body).key === 'private-notes').length;
    await pullFromCloud('household-1');
    expect(isWriteQueued('private-notes')).toBe(true);
    await vi.waitFor(() => expect(fetchMock.mock.calls.filter((call: any[]) =>
      JSON.parse(call[1].body).key === 'private-notes').length).toBeGreaterThan(matchingCallsBeforeReplay));
  });

  it('runs only one queue replay at a time', async () => {
    await vi.waitFor(() => expect(getOfflineSyncStatus().syncing).toBe(false));
    const fail = vi.fn().mockRejectedValue(new Error('offline'));
    vi.stubGlobal('fetch', fail);
    await pushToCloud('single-flight-key', 'saved');

    const replayResponse = deferred<Response>();
    const replayFetch = vi.fn().mockImplementation((_url, options) => {
      const request = JSON.parse(options.body);
      return request.key === 'single-flight-key'
        ? replayResponse.promise
        : Promise.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T10' }), { status: 200 }));
    });
    vi.stubGlobal('fetch', replayFetch);
    const one = retryOfflineWrites();
    const two = retryOfflineWrites();
    await vi.waitFor(() => expect(replayFetch.mock.calls.some((call: any[]) =>
      JSON.parse(call[1].body).key === 'single-flight-key')).toBe(true));
    replayResponse.resolve(new Response(JSON.stringify({ ok: true, updatedAt: 'T11' }), { status: 200 }));
    await Promise.all([one, two]);
    expect(replayFetch.mock.calls.filter((call: any[]) =>
      JSON.parse(call[1].body).key === 'single-flight-key')).toHaveLength(1);
    expect(isWriteQueued('single-flight-key')).toBe(false);
  });

  it('A15: replays an offline task edit without dropping a server-added TEST Dentist', async () => {
    const base = [{ id: 't1', title: 'TEST Soccer practice', updatedAt: 1 }];
    const local = [{ id: 't1', title: 'TEST Soccer practice moved', updatedAt: 2 }];
    const dentist = { id: 't2', title: 'TEST Dentist', updatedAt: 3 };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ ok: true, updatedAt: 'T1' }), { status: 200 }),
    ));
    expect(await pushToCloud('household_tasks', base)).toBe(true);

    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')));
    expect(await pushToCloud('household_tasks', local)).toBe(false);
    expect(isWriteQueued('household_tasks')).toBe(true);
    const queued = JSON.parse(store.get('sync_offline_queue')!);
    expect(queued.find((item: { key: string }) => item.key === 'household_tasks').base).toEqual(base);

    let call = 0;
    vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => {
      call += 1;
      if (call === 1) {
        return new Response(JSON.stringify({
          error: 'Version conflict',
          current: [base[0], dentist],
          currentUpdatedAt: 'T2',
        }), { status: 409 });
      }
      return new Response(JSON.stringify({ ok: true, updatedAt: 'T3' }), { status: 200 });
    }));
    await retryOfflineWrites();
    await vi.waitFor(() => expect(isWriteQueued('household_tasks')).toBe(false));
    expect(call).toBe(2);
    expect(JSON.parse(store.get('household_tasks')!)).toEqual([local[0], dentist]);
  });
});

describe('household data cache isolation', () => {
  beforeEach(() => { store.clear(); });

  it('wipes another household\'s cached data when a different household signs in', async () => {
    await pullFromCloud('household-A');
    store.set('familyos_messages', '[{"text":"A private"}]');
    store.set('familyos_bills', '[{"amount":100}]');
    await pullFromCloud('household-B');
    expect(store.has('familyos_messages')).toBe(false);
    expect(store.has('familyos_bills')).toBe(false);
    expect(store.get('sync_data_owner')).toBe('household-B');
  });

  it('keeps the cache when the same household pulls again', async () => {
    await pullFromCloud('household-A');
    store.set('familyos_messages', '[{"text":"mine"}]');
    await pullFromCloud('household-A');
    expect(store.get('familyos_messages')).toBe('[{"text":"mine"}]');
  });

  it('wipes a pre-fix cache with no recorded owner', async () => {
    store.set('familyos_medications', '[{"name":"someone else"}]');
    await pullFromCloud('household-A');
    expect(store.has('familyos_medications')).toBe(false);
  });

  it('keeps device-level keys through a switch', async () => {
    await pullFromCloud('household-A');
    store.set('theme', 'dark');
    store.set('sb-abc-auth-token', 'session');
    await pullFromCloud('household-B');
    expect(store.get('theme')).toBe('dark');
    expect(store.get('sb-abc-auth-token')).toBe('session');
  });

  it("keeps a child's device-only journal through sign-out and a household switch", async () => {
    const journal = '[{"id":"e1","body":"my secret"}]';
    await pullFromCloud('household-A');
    store.set('familyos_kid_journal_kid-1', journal);
    store.set('familyos_kid_rooms', '{}');

    clearLocalHouseholdCache();
    expect(store.get('familyos_kid_journal_kid-1')).toBe(journal);
    expect(store.has('familyos_kid_rooms')).toBe(false);

    await pullFromCloud('household-A');
    await pullFromCloud('household-B');
    expect(store.get('familyos_kid_journal_kid-1')).toBe(journal);
  });

  it('clears the cache and owner marker on sign-out', async () => {
    await pullFromCloud('household-A');
    store.set('familyos_messages', 'x');
    store.set('theme', 'dark');
    clearLocalHouseholdCache();
    expect(store.has('familyos_messages')).toBe(false);
    expect(store.has('sync_data_owner')).toBe(false);
    expect(store.get('theme')).toBe('dark');
  });
});

describe('offline sync snapshot', () => {
  it('returns the cached snapshot while nothing changed and a fresh one when it does', () => {
    const first = getOfflineSyncSnapshot();
    expect(getOfflineSyncSnapshot()).toBe(first);

    const originalNavigator = (globalThis as any).navigator;
    vi.stubGlobal('navigator', { onLine: false });
    try {
      const offline = getOfflineSyncSnapshot();
      expect(offline).not.toBe(first);
      expect(offline.online).toBe(false);
      expect(getOfflineSyncSnapshot()).toBe(offline);
    } finally {
      if (originalNavigator === undefined) delete (globalThis as any).navigator;
      else vi.stubGlobal('navigator', originalNavigator);
    }

    const restored = getOfflineSyncSnapshot();
    expect(restored.online).toBe(first.online);
    expect(restored).not.toBe(first);
  });
});

describe('subscribeOfflineSyncStatus', () => {
  it('works without a window and unsubscribes cleanly', async () => {
    const callback = vi.fn();
    const unsubscribe = subscribeOfflineSyncStatus(callback);
    expect(typeof unsubscribe).toBe('function');
    unsubscribe();
    // A pull notifies sync listeners — the unsubscribed callback must not fire.
    await pullFromCloud('household-1');
    expect(callback).not.toHaveBeenCalled();
  });

  it('wires online/offline window events and removes them on unsubscribe', async () => {
    const listeners = new Map<string, Array<() => void>>();
    const addEventListener = vi.fn((event: string, cb: () => void) => {
      const list = listeners.get(event) ?? [];
      list.push(cb);
      listeners.set(event, list);
    });
    const removeEventListener = vi.fn((event: string, cb: () => void) => {
      listeners.set(event, (listeners.get(event) ?? []).filter((fn) => fn !== cb));
    });
    vi.stubGlobal('window', { addEventListener, removeEventListener });
    try {
      const callback = vi.fn();
      const unsubscribe = subscribeOfflineSyncStatus(callback);
      expect(addEventListener).toHaveBeenCalledWith('online', callback);
      expect(addEventListener).toHaveBeenCalledWith('offline', callback);

      listeners.get('online')!.forEach((fn) => fn());
      expect(callback).toHaveBeenCalledTimes(1);

      unsubscribe();
      expect(removeEventListener).toHaveBeenCalledWith('online', callback);
      expect(removeEventListener).toHaveBeenCalledWith('offline', callback);
      expect(listeners.get('online')).toHaveLength(0);

      // The sync-listener half is unsubscribed too.
      callback.mockClear();
      await pullFromCloud('household-1');
      expect(callback).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as any).window;
    }
  });
});

describe('realtime channel teardown failure', () => {
  it('warns instead of throwing when the channel cannot be removed, and only tries once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const channel = {};
      realtime.on.mockReturnValue({ subscribe: () => channel });
      realtime.removeChannel.mockClear();
      realtime.removeChannel.mockRejectedValueOnce(new Error('gone'));
      const dispose = subscribeToRealtime('household-1');
      dispose();
      await vi.waitFor(() =>
        expect(warn).toHaveBeenCalledWith('Could not remove the household realtime channel.'));
      expect(realtime.removeChannel).toHaveBeenCalledWith(channel);
      dispose();
      expect(realtime.removeChannel).toHaveBeenCalledTimes(1);
    } finally {
      warn.mockRestore();
    }
  });
});
