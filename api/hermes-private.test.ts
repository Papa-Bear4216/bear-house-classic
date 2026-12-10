import { describe, expect, it } from 'vitest';
import { createHermesPrivateHandler, type HermesPrivateDeps } from './hermes-private';

type Item = Record<string, unknown>;

const members = [
  { id: 'm-alex', name: 'Alex Rivera', role: 'admin' },
  { id: 'm-sam', name: 'Sam Rivera', role: 'child' },
  { id: 'm-jo', name: 'Jo Park', role: 'superadmin' },
  { id: 'm-jo2', name: 'Jo Lee', role: 'admin' },
  { id: 'm-rex', name: 'Rex', role: 'pet' },
];

function setup(store = new Map<string, Item[]>()) {
  const rowOwners = new Map<string, string | null | undefined>();
  const as = (memberId: string, overrides: Partial<HermesPrivateDeps> = {}) => {
    const role = members.find((m) => m.id === memberId)!.role;
    const handler = createHermesPrivateHandler({
      resolveCaller: async () => ({ householdId: 'hh-1', memberId, role, canControlDevices: false }),
      rateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
      getMembers: async () => members,
      getKey: async (key) => store.get(key) ?? [],
      upsertItem: async (_h, key, item, owner) => {
        rowOwners.set(key, owner);
        store.set(key, [...(store.get(key) ?? []).filter((r) => r.id !== item.id), item]);
        return store.get(key)!;
      },
      removeItem: async (_h, key, id) => {
        store.set(key, (store.get(key) ?? []).filter((r) => r.id !== id));
        return store.get(key)!;
      },
      generateId: () => 'item-1',
      now: () => Date.parse('2026-12-10T18:00:00Z'),
      ...overrides,
    });
    return (body: unknown) => handler(new Request('https://example.test/api/hermes-private', {
      method: 'POST',
      headers: { Authorization: 'Bearer t', 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }));
  };
  /** Every list that currently holds something. */
  const keysInUse = () => [...store].filter(([, rows]) => rows.length).map(([key]) => key).sort();
  return { store, rowOwners, as, keysInUse };
}

const add = (params: Item, tool = 'addTask') => ({ op: 'add', tool, params });

describe('saving a private item', () => {
  it('saves only to the locked list of the person who asked', async () => {
    const { store, rowOwners, as, keysInUse } = setup();
    const res = await as('m-alex')(add({ text: 'Buy the ring', private: true }));

    expect(res.status).toBe(200);
    expect(keysInUse()).toEqual(['household_tasks:owner:m-alex']);
    expect(rowOwners.get('household_tasks:owner:m-alex')).toBe('m-alex');
    expect(store.get('household_tasks:owner:m-alex')![0]).toMatchObject({
      text: 'Buy the ring', visibility: 'owner', ownerMemberId: 'm-alex', person: 'Alex Rivera',
    });
    expect(await res.json()).toMatchObject({
      ok: true,
      sharedWith: null,
      lists: { 'household_tasks:owner:m-alex': [expect.objectContaining({ id: 'item-1' })] },
    });
  });

  it.each([
    ['addTask', { text: 'X' }, 'household_tasks'],
    ['addShopping', { name: 'X' }, 'familyos_shopping'],
    ['addAppointment', { person: 'Alex', title: 'X' }, 'familyos_appointments'],
    ['addPromise', { person: 'Alex', text: 'X' }, 'family_promises'],
    ['logEmotion', { person: 'Alex', emotion: 'X' }, 'emotion_logs'],
  ])('works for %s', async (tool, params, base) => {
    const { as, keysInUse } = setup();
    expect((await as('m-alex')(add({ ...params, private: true }, tool))).status).toBe(200);
    expect(keysInUse()).toEqual([`${base}:owner:m-alex`]);
  });

  it('also shows it to a named person, and to nobody else', async () => {
    const { store, rowOwners, as, keysInUse } = setup();
    const res = await as('m-alex')(add({ text: 'Plan the party', private: true, shareWith: 'sam' }));

    expect(await res.json()).toMatchObject({ ok: true, sharedWith: 'Sam Rivera' });
    expect(keysInUse()).toEqual(['household_tasks:owner:m-alex', 'household_tasks:owner:m-sam']);
    expect(rowOwners.get('household_tasks:owner:m-sam')).toBe('m-sam');
    expect(store.get('household_tasks:owner:m-sam')![0]).toMatchObject({
      text: 'Plan the party', ownerMemberId: 'm-sam', sharedBy: 'm-alex', sharedByName: 'Alex Rivera',
    });
  });

  it('accepts a full name when two people share a first name', async () => {
    const { as, keysInUse } = setup();
    await as('m-alex')(add({ text: 'X', private: true, shareWith: 'Jo Park' }));
    expect(keysInUse()).toContain('household_tasks:owner:m-jo');
    expect(keysInUse()).not.toContain('household_tasks:owner:m-jo2');
  });

  it.each([
    ['Taylor', 404],
    ['Jo', 409],
    ['Rex', 400],
  ])('saves nothing when sharing with %s is not possible', async (name, status) => {
    const { as, keysInUse } = setup();
    const res = await as('m-alex')(add({ text: 'X', private: true, shareWith: name }));
    expect(res.status).toBe(status);
    expect((await res.json() as { error: string }).error).toContain('Nothing was saved');
    expect(keysInUse()).toEqual([]);
  });

  it('keeps it to the caller when they name themselves', async () => {
    const { as, keysInUse } = setup();
    const res = await as('m-alex')(add({ text: 'X', private: true, shareWith: 'Alex' }));
    expect(await res.json()).toMatchObject({ sharedWith: null });
    expect(keysInUse()).toEqual(['household_tasks:owner:m-alex']);
  });

  it('is for adults only for now', async () => {
    const { as, keysInUse } = setup();
    expect((await as('m-sam')(add({ text: 'X', private: true }))).status).toBe(403);
    expect(keysInUse()).toEqual([]);
  });

  it.each(['household_id', 'ownerMemberId', 'owner', 'sharedWith'])('rejects a forged %s field', async (field) => {
    const { as, keysInUse } = setup();
    expect((await as('m-alex')(add({ text: 'X', private: true, [field]: 'm-jo' }))).status).toBe(400);
    expect(keysInUse()).toEqual([]);
  });

  it('refuses kinds of items that cannot be private', async () => {
    const { as, keysInUse } = setup();
    expect((await as('m-alex')(add({ name: 'Rent', amount: 5 }, 'addBill'))).status).toBe(400);
    expect(keysInUse()).toEqual([]);
  });

  it('refuses a caller who is not signed in', async () => {
    const { as } = setup();
    expect((await as('m-alex', { resolveCaller: async () => null })(add({ text: 'X', private: true }))).status).toBe(401);
  });

  it('removes your copy if the other person\'s copy cannot be saved', async () => {
    const { store, as, keysInUse } = setup();
    const post = as('m-alex', {
      upsertItem: async (_h, key, item) => {
        if (key.endsWith('m-sam')) throw new Error('database unavailable');
        store.set(key, [item]);
        return [item];
      },
    });
    const res = await post(add({ text: 'X', private: true, shareWith: 'Sam' }));
    expect(res.status).toBe(502);
    expect(keysInUse()).toEqual([]);
  });

  it('does not blank your list when a later read fails', async () => {
    const store = new Map<string, Item[]>([['household_tasks:owner:m-alex', [{ id: 'old', text: 'Earlier' }]]]);
    const { as } = setup(store);
    let reads = 0;
    const res = await as('m-alex', { getKey: async (key) => (++reads === 1 ? store.get(key) : null) })(add({ text: 'X', private: true }));

    expect(res.status).toBe(200);
    expect((await res.json() as { lists: Record<string, Item[]> }).lists['household_tasks:owner:m-alex'].map((r) => r.id)).toEqual(['old', 'item-1']);
  });

  it('does not claim nothing was saved when it cannot undo a half-finished save', async () => {
    const { store, as } = setup();
    const res = await as('m-alex', {
      upsertItem: async (_h, key, item) => {
        if (key.endsWith('m-sam')) throw new Error('database unavailable');
        store.set(key, [item]);
        return [item];
      },
      removeItem: async () => { throw new Error('database unavailable'); },
    })(add({ text: 'X', private: true, shareWith: 'Sam' }));
    const body = await res.json() as { error: string; uncertain?: boolean };

    expect(res.status).toBe(502);
    expect(body.uncertain).toBe(true);
    expect(body.error).toContain('Check your private list');
  });

  it('reports failure when the saved item cannot be read back', async () => {
    const { as, keysInUse } = setup();
    const res = await as('m-alex', { getKey: async () => [] })(add({ text: 'X', private: true }));
    expect(res.status).toBe(502);
    expect(keysInUse()).toEqual([]);
  });
});

describe('finishing or deleting a private item', () => {
  const shared = async () => {
    const world = setup();
    await world.as('m-alex')(add({ text: 'X', private: true, shareWith: 'Sam' }));
    return world;
  };
  const change = (op: 'complete' | 'delete') => ({ op, list: 'household_tasks', itemId: 'item-1' });

  it('marks both copies done', async () => {
    const { store, as } = await shared();
    expect((await as('m-sam')(change('complete'))).status).toBe(200);
    expect(store.get('household_tasks:owner:m-alex')![0]).toMatchObject({ completed: true, ownerMemberId: 'm-alex' });
    expect(store.get('household_tasks:owner:m-sam')![0]).toMatchObject({ completed: true, ownerMemberId: 'm-sam' });
  });

  it.each(['complete', 'delete'] as const)('returns the right list after %s even if a later read fails', async (op) => {
    const { store, as } = await shared();
    const key = 'household_tasks:owner:m-alex';
    store.set(key, [...store.get(key)!, { id: 'keep', text: 'Another' }]);
    const seen = new Set<string>();
    const res = await as('m-alex', {
      getKey: async (k) => {
        if (seen.has(k)) return null;
        seen.add(k);
        return store.get(k) ?? [];
      },
    })(change(op));
    const rows = (await res.json() as { lists: Record<string, Item[]> }).lists[key];

    expect(rows.map((r) => r.id)).toEqual(op === 'delete' ? ['keep'] : ['item-1', 'keep']);
    if (op === 'complete') expect(rows[0].completed).toBe(true);
  });

  it('removes both copies when the creator deletes it', async () => {
    const { as, keysInUse } = await shared();
    await as('m-alex')(change('delete'));
    expect(keysInUse()).toEqual([]);
  });

  it('removes only their own copy when the other person deletes it', async () => {
    const { as, keysInUse } = await shared();
    await as('m-sam')(change('delete'));
    expect(keysInUse()).toEqual(['household_tasks:owner:m-alex']);
  });

  it('does not let anyone else touch it', async () => {
    const { as, keysInUse } = await shared();
    expect((await as('m-jo')(change('delete'))).status).toBe(404);
    expect(keysInUse()).toHaveLength(2);
  });
});
