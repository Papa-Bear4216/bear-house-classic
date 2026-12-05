import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYS, loadJSON } from './familyos';
import { apiUrl } from './api';
import { executeAction, toDueTimestamp, type Action } from './hermesActionExecutor';

vi.mock('./householdAuth', () => ({ getAccessToken: async () => 'test-token' }));
vi.mock('./sync', () => ({ pushToCloud: async () => {} }));

describe('toDueTimestamp', () => {
  it('turns YYYY-MM-DD into end of that local day', () => {
    const ts = toDueTimestamp('2026-10-22')!;
    const d = new Date(ts);
    expect([d.getFullYear(), d.getMonth() + 1, d.getDate(), d.getHours()]).toEqual([2026, 10, 22, 23]);
  });
  it('accepts ISO strings and numbers, rejects junk', () => {
    expect(toDueTimestamp('2026-10-22T09:00:00Z')).not.toBeNull();
    expect(toDueTimestamp(1790000000000)).toBe(1790000000000);
    expect(toDueTimestamp('')).toBeNull();
    expect(toDueTimestamp('soonish')).toBeNull();
    expect(toDueTimestamp(undefined)).toBeNull();
  });
});

describe('executeAction', () => {
  const members = [{ id: 'member-1', name: 'Robin', role: 'adult' }];
  const fetchMock = vi.fn<typeof fetch>();
  const run = (type: Action['type'], params: Action['params']) =>
    executeAction({ type, params }, 'Robin', members, members[0].id);

  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('stores due dates and preserves unrelated tasks when changing completion', async () => {
    await run('addTask', { text: 'Water plants', dueDate: '2026-10-22' });
    await run('addTask', { text: 'Read library book' });
    await expect(run('completeTask', { match: 'WATER', person: 'Robin' })).resolves.toMatchObject({ ok: true });
    expect(loadJSON(KEYS.tasks, [])).toEqual([
      expect.objectContaining({ text: 'Read library book', completed: false }),
      expect.objectContaining({ text: 'Water plants', completed: true, completedBy: 'Robin', dueDate: toDueTimestamp('2026-10-22') }),
    ]);
    await expect(run('uncompleteTask', { match: 'water' })).resolves.toMatchObject({ ok: true });
    await expect(run('deleteTask', { match: 'water' })).resolves.toEqual({ ok: true, result: 'Removed 1 task(s)' });
    expect(loadJSON(KEYS.tasks, [])).toEqual([expect.objectContaining({ text: 'Read library book' })]);
  });

  it('reports missing open tasks and shopping items without writing them', async () => {
    await expect(run('completeTask', { match: 'unknown' })).resolves.toMatchObject({ ok: false });
    await expect(run('uncompleteTask', { match: 'unknown' })).resolves.toMatchObject({ ok: false });
    await expect(run('completeShoppingItem', { match: 'unknown' })).resolves.toMatchObject({ ok: false });
    expect(localStorage.getItem(KEYS.tasks)).toBeNull();
    expect(localStorage.getItem('familyos_shopping')).toBeNull();
  });

  it('completes a shopping item and a promise by name', async () => {
    await run('addShopping', { name: 'Oats', quantity: '2' });
    await expect(run('completeShoppingItem', { match: 'oats' })).resolves.toMatchObject({ ok: true });
    expect(loadJSON('familyos_shopping', [])).toEqual([
      expect.objectContaining({ name: 'Oats', quantity: '2', completed: true }),
    ]);
    await run('addPromise', { text: 'Call the library' });
    await expect(run('completePromise', { match: 'library' })).resolves.toMatchObject({ ok: true });
    expect(loadJSON(KEYS.promises, [])).toEqual([
      expect.objectContaining({ person: 'Robin', text: 'Call the library', completed: true }),
    ]);
  });

  it('preserves a decimal bill and only marks an unpaid bill once', async () => {
    await run('addBill', { name: 'Internet', amount: '47.95' });
    await expect(run('markBillPaid', { match: 'Internet' })).resolves.toMatchObject({ ok: true });
    await expect(run('markBillPaid', { match: 'Internet' })).resolves.toMatchObject({ ok: false });
    expect(loadJSON('familyos_bills', [])).toEqual([
      expect.objectContaining({ name: 'Internet', amount: 47.95, paid: true }),
    ]);
  });

  it.each([['7', 5], ['-4', 1], ['unknown', 3]])('stores intensity %s as %i', async (intensity, expected) => {
    await expect(run('logEmotion', { emotion: 'calm', intensity })).resolves.toMatchObject({ ok: true });
    expect(loadJSON(KEYS.emotions, [])).toEqual([
      expect.objectContaining({ emotion: 'calm', person: 'Robin', intensity: expected }),
    ]);
  });

  it('sends a targeted notification only for a matching household member', async () => {
    await expect(run('notifyPerson', { person: 'Unknown' })).resolves.toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(run('notifyPerson', { person: 'robin', message: 'Dinner is ready' }))
      .resolves.toEqual({ ok: true, result: 'Notified Robin' });
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe(apiUrl('/api/notify-person'));
    expect(options).toMatchObject({ method: 'POST', headers: { Authorization: 'Bearer test-token' } });
    expect(JSON.parse(String(options?.body))).toEqual({
      personId: 'member-1', title: 'Bear House', body: 'Dinner is ready',
    });
  });

  it('surfaces a rejected member role change from the server', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Forbidden' }, { status: 403 }));
    await expect(run('manageMember', { op: 'updateRole', person: 'Robin', role: 'child' }))
      .resolves.toEqual({ ok: false, result: "Couldn't update Robin's role: Forbidden" });
    expect(fetchMock).toHaveBeenCalledWith(apiUrl('/api/setup'), expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ action: 'updateRole', memberId: 'member-1', role: 'child' }),
    }));
  });

  it('returns a failure when a service request rejects', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'));
    await expect(run('discoverSmartHome', {})).resolves.toEqual({ ok: false, result: 'Error: offline' });
  });
});
