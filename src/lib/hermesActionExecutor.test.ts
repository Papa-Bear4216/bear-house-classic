import { composeHermesReply } from './hermesTruth';
import { hasPrivateRequest } from './hermesPrivate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEYS, loadJSON } from './familyos';
import { apiUrl } from './api';
import { MEALS_STORAGE_KEY, defaultPlan } from '@/components/familyos/sections/mealPlannerShared';
import { CARS_STORAGE_KEY } from '@/components/familyos/sections/carMaintenanceKeys';
import { executeAction, toDueTimestamp, type Action } from './hermesActionExecutor';
import { calendarKeyFromUnknown } from './householdDates';

vi.mock('./householdAuth', () => ({ getAccessToken: async () => 'test-token' }));
vi.mock('./sync', () => ({ pushToCloud: async () => {} }));

describe('toDueTimestamp', () => {
  it('turns YYYY-MM-DD into noon on that Chicago calendar day', () => {
    const ts = toDueTimestamp('2026-10-22')!;
    expect(calendarKeyFromUnknown(ts)).toBe('2026-10-22');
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

  it('stores a shopping tab when Hermes omits the category', async () => {
    await run('addShopping', { name: 'TEST gemini check' });
    expect(loadJSON<any[]>('familyos_shopping', [])[0].category).toBe('Other');
  });

  it('maps Hermes category aliases onto a real shopping tab', async () => {
    await run('addShopping', { name: 'Shampoo', category: 'Personal' });
    await run('addShopping', { name: 'Milk', category: 'groceries' });
    await run('addShopping', { name: 'Pencils', category: 'school' });
    const items = loadJSON<any[]>('familyos_shopping', []);
    expect(items.map((item) => [item.name, item.category])).toEqual([
      ['Pencils', 'School'],
      ['Milk', 'Groceries'],
      ['Shampoo', 'Household'],
    ]);
  });

  it('guesses a shopping tab from the item name when the category is blank', async () => {
    await run('addShopping', { name: 'Oat milk' });
    expect(loadJSON<any[]>('familyos_shopping', [])[0].category).toBe('Groceries');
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

  it('stores an appointment with a date, and without one', async () => {
    await expect(run('addAppointment', { title: 'Dentist', type: 'Dental', date: '2026-12-25', person: 'Robin' }))
      .resolves.toMatchObject({ ok: true });
    await expect(run('addAppointment', { type: 'Checkup' })).resolves.toMatchObject({ ok: true });
    const appts = loadJSON<any[]>('familyos_appointments', []);
    expect(appts).toHaveLength(2);
    expect(appts[1]).toMatchObject({ title: 'Dentist', date: '2026-12-25' });
    expect(calendarKeyFromUnknown(appts[1].dateTs)).toBe('2026-12-25');
    expect(appts[0]).toMatchObject({ title: 'Checkup', date: null });
  });

  it('clears the week meal plan back to the default', async () => {
    const plan = defaultPlan();
    plan.Monday.Dinner = 'Leftover tacos';
    localStorage.setItem(MEALS_STORAGE_KEY, JSON.stringify(plan));
    await expect(run('clearWeekMeals', {})).resolves.toEqual({ ok: true, result: "Cleared the week's meal plan" });
    expect(loadJSON(MEALS_STORAGE_KEY, null)).toEqual(defaultPlan());
  });

  it('sets a meal plan entry and rejects an invalid day', async () => {
    await expect(run('setMealPlan', {
      day: 'Monday', meal: 'Dinner', name: 'Tacos', cook: 'Robin',
      ingredients: [{ name: 'Tortillas', quantity: 8, unit: 'pcs' }],
    })).resolves.toMatchObject({ ok: true });
    expect(loadJSON(MEALS_STORAGE_KEY, null).Monday.Dinner).toBe('Tacos');
    await expect(run('setMealPlan', { day: 'Funday', meal: 'Dinner', name: 'Tacos' }))
      .resolves.toMatchObject({ ok: false });
  });

  it('marks a planned meal cooked and decrements the pantry, or reports no recipe', async () => {
    await expect(run('markMealCooked', { day: 'Monday', meal: 'Dinner' }))
      .resolves.toEqual({ ok: false, result: 'No recipe recorded for Monday Dinner — plan it from the Meals tab first' });

    const plan = defaultPlan();
    plan.Monday.cookedIngredients = { Dinner: [{ name: 'Eggs', quantity: 2, unit: 'pcs' }] };
    localStorage.setItem(MEALS_STORAGE_KEY, JSON.stringify(plan));
    localStorage.setItem('familyos_pantry', JSON.stringify([
      { id: 'p1', name: 'Eggs', quantity: 5, unit: 'pcs', category: 'Dairy' },
      { id: 'p2', name: 'Milk', quantity: 1, unit: 'gal', category: 'Dairy' },
    ]));
    await expect(run('markMealCooked', { day: 'Monday', meal: 'Dinner' }))
      .resolves.toEqual({ ok: true, result: 'Marked Dinner cooked for Monday and updated the pantry' });
    const pantry = loadJSON<any[]>('familyos_pantry', []);
    expect(pantry.find((i) => i.id === 'p1').quantity).toBe(3);
    expect(pantry.find((i) => i.id === 'p2').quantity).toBe(1);
    expect(loadJSON(MEALS_STORAGE_KEY, null).Monday.cookedAt.Dinner).toEqual(expect.any(Number));
  });

  it('logs a car maintenance entry only for a matching car', async () => {
    await expect(run('addCarMaintenanceEntry', { carMatch: 'traverse', type: 'Oil change' }))
      .resolves.toMatchObject({ ok: false });
    localStorage.setItem(CARS_STORAGE_KEY, JSON.stringify([
      { id: 'car-1', name: 'Traverse', entries: [] },
    ]));
    await expect(run('addCarMaintenanceEntry', { carMatch: 'TRAVERSE', type: 'Oil change', mileage: '120000' }))
      .resolves.toEqual({ ok: true, result: 'Logged Oil change for Traverse' });
    const cars = loadJSON<any[]>(CARS_STORAGE_KEY, []);
    expect(cars[0].entries).toHaveLength(1);
    expect(cars[0].entries[0]).toMatchObject({ type: 'Oil change', mileage: '120000' });
  });

  it('runs a generic domain action and rejects an unknown domain', async () => {
    await expect(run('genericAction', { domain: 'shopping', op: 'add', params: { name: 'Milk' } }))
      .resolves.toMatchObject({ ok: true });
    expect(loadJSON('familyos_shopping', [])).toEqual([
      expect.objectContaining({ name: 'Milk', source: 'hermes' }),
    ]);
    await expect(run('genericAction', { domain: 'nope', op: 'add' }))
      .resolves.toMatchObject({ ok: false });
  });

  it('controls a device and reports the service result', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(run('controlDevice', { domain: 'light', service: 'turn_on', entityId: 'light.kitchen' }))
      .resolves.toEqual({ ok: true, result: 'turn on: light.kitchen' });
    expect(fetchMock).toHaveBeenCalledWith(apiUrl('/api/ha-control'), expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ domain: 'light', service: 'turn_on', entityId: 'light.kitchen' }),
    }));
  });

  it('surfaces a device-control failure, falling back to the status text when the body is not JSON', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'HA down' }, { status: 500 }));
    await expect(run('controlDevice', { service: 'turn_on', entityId: 'light.kitchen' }))
      .resolves.toEqual({ ok: false, result: "Couldn't control light.kitchen: HA down" });

    fetchMock.mockResolvedValueOnce(new Response('not-json', { status: 500, statusText: 'Server Broke' }));
    await expect(run('controlDevice', { service: 'turn_on', entityId: 'light.kitchen' }))
      .resolves.toEqual({ ok: false, result: "Couldn't control light.kitchen: Server Broke" });
  });

  it('lists discovered devices, reports none found, and surfaces discovery failures', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({
      count: 2,
      entities: [
        { friendly_name: 'Kitchen Light', entity_id: 'light.kitchen', state: 'on' },
        { friendly_name: 'Thermostat', entity_id: 'climate.main', state: 'heat' },
      ],
    }));
    await expect(run('discoverSmartHome', {})).resolves.toEqual({
      ok: true,
      result: 'Found 2 device(s): Kitchen Light (light.kitchen, on), Thermostat (climate.main, heat)',
    });

    fetchMock.mockResolvedValueOnce(Response.json({ count: 0, entities: [] }));
    await expect(run('discoverSmartHome', {})).resolves.toEqual({ ok: true, result: 'No controllable devices found' });

    fetchMock.mockResolvedValueOnce(Response.json({ error: 'nope' }, { status: 503 }));
    await expect(run('discoverSmartHome', {})).resolves.toEqual({ ok: false, result: "Couldn't list devices: nope" });
  });

  it('surfaces a notification failure from the server', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ error: 'push failed' }, { status: 500 }));
    await expect(run('notifyPerson', { person: 'Robin', body: 'Hi' }))
      .resolves.toEqual({ ok: false, result: "Couldn't notify Robin: push failed" });
  });

  it('removes a member, reports a failed removal, and skips unknown members', async () => {
    await expect(run('manageMember', { op: 'remove', person: 'Unknown' }))
      .resolves.toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();

    fetchMock.mockResolvedValueOnce(Response.json({ error: 'Forbidden' }, { status: 403 }));
    await expect(run('manageMember', { op: 'remove', person: 'Robin' }))
      .resolves.toEqual({ ok: false, result: "Couldn't remove Robin: Forbidden" });
    expect(fetchMock).toHaveBeenCalledWith(apiUrl('/api/setup'), expect.objectContaining({
      body: JSON.stringify({ action: 'removeMember', memberId: 'member-1' }),
    }));

    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(run('manageMember', { op: 'remove', person: 'robin' }))
      .resolves.toEqual({ ok: true, result: 'Removed Robin from the family' });
  });

  it('updates a member role on success and rejects an unknown operation', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(run('manageMember', { op: 'updateRole', person: 'Robin', role: 'child' }))
      .resolves.toEqual({ ok: true, result: "Updated Robin's role to child" });
    await expect(run('manageMember', { op: 'updateRole', person: 'Unknown', role: 'child' }))
      .resolves.toMatchObject({ ok: false });

    await expect(run('manageMember', { op: 'explode', person: 'Robin' }))
      .resolves.toEqual({ ok: false, result: 'Unknown member management operation: "explode"' });
  });

  it('saves memory, queues it when the write fails, and requires text', async () => {
    await expect(run('updateMemory', { memory: '   ' }))
      .resolves.toEqual({ ok: false, result: 'Memory text is required' });

    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await expect(run('updateMemory', { memory: 'Robin likes tea' }))
      .resolves.toEqual({ ok: true, result: 'Memory saved' });

    fetchMock.mockResolvedValueOnce(new Response('', { status: 503 }));
    await expect(run('updateMemory', { memory: 'Robin likes coffee' }))
      .resolves.toEqual({ ok: false, result: 'Memory write queued on this device for retry' });
  });

  it('supersedes the closest memory on a correction for a known member', async () => {
    const notes = [
      { id: 'old-1', text: 'Robin likes tea in the morning', status: 'active', subject_member_id: 'member-1', created_at: '2026-01-01T00:00:00Z' },
      { id: 'old-2', text: 'Robin drinks coffee every morning', status: 'active', subject_member_id: 'member-1', created_at: '2026-02-01T00:00:00Z' },
      { id: 'old-3', text: 'Robin drinks coffee every morning', status: 'superseded', subject_member_id: 'member-1', created_at: '2026-03-01T00:00:00Z' },
      { id: 'other', text: 'Someone drinks coffee every morning', status: 'active', subject_member_id: 'member-2', created_at: '2026-02-01T00:00:00Z' },
    ];
    const setStatusBodies: any[] = [];
    fetchMock.mockImplementation(async (_url, init) => {
      const body = init?.body ? JSON.parse(String(init.body)) : {};
      if (init?.method === 'GET') return Response.json({ notes });
      if (body.action === 'setStatus') {
        setStatusBodies.push(body);
        return Response.json({ ok: true });
      }
      return Response.json({ ok: true });
    });
    await expect(run('updateMemory', {
      memory: 'Robin drinks coffee in the morning', kind: 'correction', subject: 'Robin',
    })).resolves.toEqual({ ok: true, result: 'Memory saved' });
    // old-2 shares the most words with the replacement; old-3 is already
    // superseded and the other member's note must never be touched.
    expect(setStatusBodies).toEqual([{ action: 'setStatus', id: 'old-2', status: 'superseded' }]);
  });

  it('does not supersede on a correction with no matching member', async () => {
    fetchMock.mockResolvedValue(Response.json({ ok: true }));
    await expect(run('updateMemory', { memory: 'Someone likes tea', kind: 'correction', subject: 'Nobody' }))
      .resolves.toEqual({ ok: true, result: 'Memory saved' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('skips a duplicate activity and updates a bill due date in Chicago', async () => {
    await run('saveHouseholdBatch', {
      activities: [{ name: 'TEST Soccer', kid: 'Alex', day: 'Saturday' }],
    });
    const again = await run('saveHouseholdBatch', {
      activities: [{ name: 'test soccer', kid: 'Alex', day: 'Saturday' }],
    });
    expect(again.ok).toBe(true);
    expect(again.result).toMatch(/Skipped 1 already listed/);
    expect(loadJSON<any[]>('familyos_activities_kids', [])).toHaveLength(1);

    await run('addBill', { name: 'Electric', amount: 80, dueDate: '2026-12-15' });
    await run('updateBill', { match: 'Electric', dueDate: '2026-12-20' });
    const bill = loadJSON<any[]>('familyos_bills', [])[0];
    expect(calendarKeyFromUnknown(bill.dueDate)).toBe('2026-12-20');
  });

  it('saves every task in one brain dump and keeps the date from the sentence', async () => {
    const saved = await run('saveHouseholdBatch', {
      tasks: [
        { text: 'Pack lunch' },
        { text: 'Water plants on Friday' },
        { text: 'Call the school' },
      ],
    });
    expect(saved.ok).toBe(true);
    const tasks = loadJSON<any[]>(KEYS.tasks, []);
    expect(tasks).toHaveLength(3);
    const plants = tasks.find((task) => task.text === 'Water plants on Friday');
    expect(plants.dueDate).toEqual(expect.any(Number));
    expect(calendarKeyFromUnknown(plants.dueDate)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('rejects an unknown action type', async () => {
    await expect(run('bogus' as Action['type'], {}))
      .resolves.toEqual({ ok: false, result: 'Unknown action: bogus' });
  });
});

describe('executeAction private items', () => {
  const fetchMock = vi.fn<typeof fetch>();
  const storage = new Map<string, string>();
  const run = (type: Action['type'], params: Action['params']) => executeAction({ type, params }, 'Robin', [], 'member-1');
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

  beforeEach(() => {
    storage.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => vi.unstubAllGlobals());

  it('saves through the private route and never touches the shared list', async () => {
    fetchMock.mockResolvedValue(reply({ ok: true, sharedWith: null, lists: { 'household_tasks:owner:member-1': [{ id: 'p1', text: 'Buy the ring' }] } }));

    await expect(run('addTask', { text: 'Buy the ring', private: true })).resolves.toMatchObject({
      ok: true,
      result: 'Saved "Buy the ring" privately. Only you can see it.',
    });

    expect(fetchMock).toHaveBeenCalledWith(apiUrl('/api/hermes-private'), expect.objectContaining({ method: 'POST' }));
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]!.body))).toEqual({ op: 'add', tool: 'addTask', params: { text: 'Buy the ring', private: true } });
    expect(storage.has(KEYS.tasks)).toBe(false);
    expect(loadJSON('household_tasks:owner:member-1', [])).toHaveLength(1);
  });

  it('names the other person who can see it', async () => {
    fetchMock.mockResolvedValue(reply({ ok: true, sharedWith: 'Sam Rivera', lists: {} }));
    await expect(run('addShopping', { name: 'Candles', shareWith: 'Sam' })).resolves.toMatchObject({
      result: 'Saved "Candles" privately. Only you and Sam Rivera can see it.',
    });
    expect(storage.has('familyos_shopping')).toBe(false);
  });

  it('reports a failed private save and still writes nothing shared', async () => {
    fetchMock.mockResolvedValue(reply({ error: 'Only adults can keep items private right now. Nothing was saved.' }, 403));
    await expect(run('addTask', { text: 'X', private: true })).resolves.toEqual({
      ok: false,
      result: 'Only adults can keep items private right now. Nothing was saved.',
    });
    expect(storage.size).toBe(0);
  });

  it.each([
    ['the connection drops', () => fetchMock.mockRejectedValue(new Error('offline'))],
    ['the server times out', () => fetchMock.mockResolvedValue(new Response('Gateway Timeout', { status: 504 }))],
    ['the server cannot undo a half save', () => fetchMock.mockResolvedValue(reply({ error: 'Check your private list.', uncertain: true }, 502))],
  ])('does not say nothing was saved when %s', async (_why, arrange) => {
    arrange();
    const outcome = await run('addTask', { text: 'X', private: true });

    expect(outcome).toMatchObject({ ok: false, kind: 'report' });
    expect(composeHermesReply('', [outcome])).toContain('Check your private list');
    expect(composeHermesReply('', [outcome])).not.toContain('Nothing was saved');
    expect(storage.size).toBe(0);
  });

  it.each([
    ['updateMemory', { note: 'The ring size is 6' }],
    ['saveHouseholdBatch', { tasks: [{ text: 'Call the jeweler' }] }],
    ['addTask', { text: 'Call the jeweler' }],
    ['notifyPerson', { person: 'Sam', message: 'Ring size is 6' }],
  ] as const)('holds back %s in a message that also has something private', async (type, params) => {
    await expect(
      executeAction({ type, params }, 'Robin', [], 'member-1', { privateTurn: true }),
    ).resolves.toMatchObject({ ok: false, result: expect.stringContaining('separate message') });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storage.size).toBe(0);
  });

  it('still saves the private item itself in that message', async () => {
    fetchMock.mockResolvedValue(reply({ ok: true, sharedWith: null, lists: {} }));
    await expect(
      executeAction({ type: 'addTask', params: { text: 'X', private: true } }, 'Robin', [], 'member-1', { privateTurn: true }),
    ).resolves.toMatchObject({ ok: true });
  });

  it.each([
    'Keep this private: buy the ring',
    'keep it a secret',
    'Privately add milk',
    'add a private task to call the jeweler',
    'remind me to call the jeweler, just for me',
    'keep this between me and Sam',
    "don't tell anyone, I need to buy the ring",
    'keep the surprise party private.',
    'only I can see this one',
    'make that private please',
  ])('hears the privacy request in "%s"', (text) => {
    expect(hasPrivateRequest([], text)).toBe(true);
  });

  it.each([
    'add private school tuition to the bills',
    'schedule a private lesson Friday',
    'split the chores between me and Sam',
    "add the Victoria's Secret return to my tasks",
    'add milk to the list',
  ])('does not treat "%s" as a privacy request', (text) => {
    expect(hasPrivateRequest([], text)).toBe(false);
  });

  it('says "Saved" only once', async () => {
    fetchMock.mockResolvedValue(reply({ ok: true, sharedWith: null, lists: {} }));
    const outcome = await run('addTask', { text: 'Buy the ring', private: true });
    expect(composeHermesReply('', [outcome])).toBe('Verified:\nSaved "Buy the ring" privately. Only you can see it.');
  });

  it('knows when a message has something private in it', () => {
    expect(hasPrivateRequest([{ params: { text: 'a' } }, { params: { shareWith: 'Sam' } }])).toBe(true);
    expect(hasPrivateRequest([{ params: { text: 'a' } }])).toBe(false);
    expect(hasPrivateRequest(undefined)).toBe(false);
  });

  it('refuses a private request on an action that cannot be private', async () => {
    await expect(run('saveHouseholdBatch', { tasks: [{ text: 'X' }], private: true })).resolves.toMatchObject({ ok: false });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storage.size).toBe(0);
  });
});
