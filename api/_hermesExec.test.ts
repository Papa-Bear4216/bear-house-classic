import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  authorizeChatTool,
  executeChatTool,
  toolsAllowedForCaller,
  type HermesCallerContext,
  type HermesExecDeps,
} from './_hermesExec';
import type { HermesActionRow, HermesChatRunRow, HermesRunStepRow } from './_hermesTypes';
import { KEYS } from '../src/lib/familyos';
import { HERMES_SNAPSHOT_KEYS } from './_familyKeys';
import { chicagoNoon } from '../src/lib/householdDates';

const NOW = '2026-12-10T18:00:00.000Z';

const admin: HermesCallerContext = {
  householdId: 'house-a',
  memberId: 'member-admin',
  memberName: 'Alex',
  role: 'admin',
  canControlDevices: true,
};

const child: HermesCallerContext = {
  householdId: 'house-a',
  memberId: 'member-child',
  role: 'child',
  canControlDevices: false,
};

function step(overrides: Partial<HermesRunStepRow> = {}): HermesRunStepRow {
  return {
    id: 'step-1',
    run_id: 'run-1',
    household_id: 'house-a',
    owner_member_id: 'member-admin',
    step_index: 0,
    attempt: 1,
    idempotency_key: 'idem-1',
    tool_name: 'addTask',
    tool_input: { text: 'Take out trash' },
    status: 'executing',
    action_id: null,
    result: null,
    error_code: null,
    error_message: null,
    started_at: NOW,
    finished_at: null,
    created_at: NOW,
    ...overrides,
  };
}

function chatRun(overrides: Partial<HermesChatRunRow> = {}): HermesChatRunRow {
  return {
    id: 'run-1',
    household_id: 'house-a',
    owner_member_id: 'member-admin',
    visibility: 'owner',
    goal: 'Take out the trash',
    status: 'active',
    wait_reason: null,
    current_step: 0,
    pending_work: [],
    blocker: null,
    resume_after: null,
    iteration_count: 0,
    tool_call_count: 0,
    last_error: null,
    created_at: NOW,
    updated_at: NOW,
    completed_at: null,
    ...overrides,
  };
}

function makeDeps() {
  const storage = new Map<string, Record<string, unknown>[]>();
  const at = (householdId: string, key: string) => storage.get(`${householdId}:${key}`) ?? [];
  return {
    storage,
    getKey: vi.fn(async (key: string, householdId: string): Promise<unknown> => at(householdId, key)),
    upsertItem: vi.fn(async (householdId: string, key: string, item: Record<string, unknown>, _owner?: string | null) => {
      storage.set(`${householdId}:${key}`, [...at(householdId, key).filter((row) => row.id !== item.id), item]);
      return at(householdId, key);
    }),
    removeItem: vi.fn(async (householdId: string, key: string, itemId: string) => {
      storage.set(`${householdId}:${key}`, at(householdId, key).filter((row) => row.id !== itemId));
      return at(householdId, key);
    }),
    getRun: vi.fn(async (): Promise<HermesChatRunRow | null> => chatRun()),
    getStepByIdempotency: vi.fn(async (): Promise<HermesRunStepRow | null> => null),
    insertStep: vi.fn(async (row: Omit<HermesRunStepRow, 'id' | 'created_at'>) => ({
      created: true,
      row: step({ ...row }),
    })),
    updateStep: vi.fn(async (_h: string, _s: string, _p: Partial<HermesRunStepRow>): Promise<HermesRunStepRow | null> => step()),
    insertAction: vi.fn(async (row: Omit<HermesActionRow, 'id' | 'created_at' | 'updated_at'>): Promise<HermesActionRow> => ({
      ...row,
      id: 'action-1',
      created_at: NOW,
      updated_at: NOW,
    })),
    generateId: () => 'item-1',
  } satisfies HermesExecDeps & { storage: Map<string, Record<string, unknown>[]> };
}

const options = {
  runId: 'run-1',
  stepIndex: 0,
  idempotencyKey: 'idem-1',
  now: () => Date.parse(NOW),
};

let deps: ReturnType<typeof makeDeps>;
beforeEach(() => {
  deps = makeDeps();
});

const run = (name: string, input: Record<string, unknown>, caller = admin) =>
  executeChatTool(caller, { name, input }, options, deps);

const saved = (key: string) => deps.storage.get(`house-a:${key}`)?.[0];

describe('Hermes executor authorization', () => {
  it('does not expose admin tools to a child', () => {
    const allowed = toolsAllowedForCaller(child);
    expect(allowed.has('addTask')).toBe(true);
    expect(allowed.has('addBill')).toBe(false);
    expect(allowed.has('notifyPerson')).toBe(false);
    expect(allowed.has('manageMember')).toBe(false);
    expect(allowed.has('controlDevice')).toBe(false);
  });

  it('never gives a child device control, even with the device flag set', () => {
    expect(toolsAllowedForCaller({ ...child, canControlDevices: true }).has('controlDevice')).toBe(false);
  });

  it('requires an approval for unlock and collection clear', () => {
    expect(authorizeChatTool(admin, 'controlDevice', {
      domain: 'lock', service: 'unlock', entityId: 'lock.front_door',
    })).toEqual({ allowed: true, requiresApproval: true });
    expect(authorizeChatTool(admin, 'genericAction', {
      domain: 'shopping', op: 'clear',
    })).toEqual({ allowed: true, requiresApproval: true });
  });

  it.each(['addBill', 'updateBill', 'markBillPaid', 'notifyPerson', 'manageMember', 'clearWeekMeals'])(
    'denies %s to a child even when passed directly',
    (name) => {
      expect(authorizeChatTool(child, name, {})).toMatchObject({ allowed: false });
    },
  );

  it.each(['addBill', 'updateBill', 'markBillPaid', 'notifyPerson', 'manageMember', 'clearWeekMeals', 'deleteTask'])(
    'requires an approval for %s from an admin',
    (name) => {
      expect(authorizeChatTool(admin, name, {})).toEqual({ allowed: true, requiresApproval: true });
    },
  );
});

describe('Hermes garage-door safety', () => {
  it('requires an approval to toggle a cover, which can open a garage', () => {
    expect(authorizeChatTool(admin, 'controlDevice', { domain: 'cover', service: 'toggle', entityId: 'cover.garage' }))
      .toEqual({ allowed: true, requiresApproval: true });
    expect(authorizeChatTool(admin, 'controlDevice', { domain: 'light', service: 'toggle', entityId: 'light.porch' }))
      .toEqual({ allowed: true, requiresApproval: false });
  });
});

describe('executeChatTool input safety', () => {
  const expectNothingTouched = () => {
    expect(deps.getStepByIdempotency).not.toHaveBeenCalled();
    expect(deps.insertStep).not.toHaveBeenCalled();
    expect(deps.upsertItem).not.toHaveBeenCalled();
  };

  it.each(['household_id', 'householdId', '_household_id', 'owner', 'created_by', 'createdAt', 'updatedAt'])(
    'rejects a forged %s field before any write',
    async (field) => {
      expect(await run('addTask', { text: 'X', [field]: 'attacker' })).toMatchObject({ ok: false, errorCode: 'invalid_tool_call' });
      expectNothingTouched();
    },
  );

  it.each(['__proto__', 'prototype', 'constructor'])('rejects a %s key before any write', async (key) => {
    expect(await run('addTask', JSON.parse(`{"text":"X","${key}":{"admin":true}}`))).toMatchObject({ errorCode: 'invalid_tool_call' });
    expectNothingTouched();
  });

  it('rejects an invalid Home Assistant entity before any dependency call', async () => {
    expect(await run('controlDevice', { domain: 'lock', service: 'unlock', entityId: 'light.porch' }))
      .toMatchObject({ errorCode: 'invalid_tool_call' });
    expectNothingTouched();
  });

  it('does not execute a child money request', async () => {
    expect(await run('addBill', { name: 'Rent', amount: 1000 }, child)).toMatchObject({ ok: false, errorCode: 'invalid_tool_call' });
    expectNothingTouched();
  });

  it('rejects a child collection clear', async () => {
    expect(await run('genericAction', { domain: 'shopping', op: 'clear' }, child)).toMatchObject({ errorCode: 'invalid_tool_call' });
    expectNothingTouched();
  });
});

describe('executeChatTool writes', () => {
  it('claims, writes, re-reads, records the action, and marks the step verified', async () => {
    expect(await run('addTask', { text: 'Take out trash' })).toEqual({
      decision: 'executed',
      ok: true,
      verified: true,
      actionId: 'action-1',
      stepId: 'step-1',
      targetKey: 'household_tasks',
      targetItemId: 'item-1',
      result: { changed: true },
    });
    expect(deps.insertAction).toHaveBeenCalledWith(expect.objectContaining({
      household_id: 'house-a',
      owner_member_id: 'member-admin',
      visibility: 'owner',
      verified: true,
      decision: 'auto',
      undo_payload: { targetKey: 'household_tasks', itemId: 'item-1', mode: 'remove', previousItem: null },
    }));
    expect(deps.updateStep).toHaveBeenCalledWith('house-a', 'step-1', expect.objectContaining({ status: 'verified', action_id: 'action-1' }));
  });

  it('saves to the shared family list without making the whole list private', async () => {
    await run('addTask', { text: 'Take out trash' });
    expect(deps.upsertItem).toHaveBeenCalledWith('house-a', 'household_tasks', expect.any(Object), null);
    expect(saved('household_tasks')).not.toHaveProperty('visibility');
    expect(saved('household_tasks')).not.toHaveProperty('ownerMemberId');
  });

  it.each([
    ['addTask', { text: 'Take out trash' }, KEYS.tasks],
    ['addShopping', { name: 'Milk' }, HERMES_SNAPSHOT_KEYS.shopping],
    ['addAppointment', { person: 'Sam', title: 'Dentist' }, HERMES_SNAPSHOT_KEYS.appointments],
    ['addPromise', { person: 'Sam', text: 'Go to the park' }, KEYS.promises],
    ['logEmotion', { person: 'Sam', emotion: 'happy' }, KEYS.emotions],
  ])('%s writes to the list the app reads', async (name, input, key) => {
    expect(await run(name, input)).toMatchObject({ ok: true, verified: true, targetKey: key });
    expect(saved(key)).toMatchObject({ id: 'item-1', source: 'hermes' });
  });

  it('stores a task due date as the timestamp the app expects', async () => {
    await run('addTask', { text: 'Pay the sitter', dueDate: '2026-12-15' });
    expect(saved('household_tasks')).toMatchObject({
      dueDate: chicagoNoon(2026, 12, 15),
      dueEstimate: 'This Week',
      person: 'Alex',
      completed: false,
    });
  });

  it('stores an appointment with both the calendar day and its timestamp', async () => {
    await run('addAppointment', { person: 'Sam', title: 'Dentist', date: '2026-12-15', time: '14:30' });
    expect(saved('familyos_appointments')).toMatchObject({
      date: '2026-12-15',
      dateTs: chicagoNoon(2026, 12, 15),
      time: '14:30',
    });
  });

  it('saves a mood with the field names and 1-10 scale the screen reads', async () => {
    await run('logEmotion', { person: 'Sam', emotion: 'happy', intensity: 4, note: 'Good day' });
    expect(saved('emotion_logs')).toMatchObject({ feeling: 'happy', context: 'Good day', intensity: 8 });
  });

  it('uses the middle of the scale when no mood strength is given', async () => {
    await run('logEmotion', { person: 'Sam', emotion: 'happy' });
    expect(saved('emotion_logs')).toMatchObject({ intensity: 5 });
  });

  it('files a shopping item under a real shopping tab', async () => {
    await run('addShopping', { name: 'Milk' });
    expect(saved('familyos_shopping')).toMatchObject({ category: 'Groceries', quantity: '1', assignedTo: 'General' });
  });
});

describe('executeChatTool proposals', () => {
  it('turns an admin bill call into a proposal without changing family data', async () => {
    expect(await run('addBill', { name: 'Rent', amount: 1000 })).toMatchObject({
      decision: 'proposal',
      ok: true,
      verified: false,
      actionId: 'action-1',
    });
    expect(deps.upsertItem).not.toHaveBeenCalled();
    expect(deps.insertAction).toHaveBeenCalledWith(expect.objectContaining({
      decision: 'proposal',
      verified: false,
      evidence: { origin: 'hermes_chat' },
    }));
    expect(deps.updateStep).toHaveBeenCalledWith('house-a', 'step-1', expect.objectContaining({ status: 'awaiting_approval' }));
  });

  it('turns an unlock into a proposal', async () => {
    expect(await run('controlDevice', { domain: 'lock', service: 'unlock', entityId: 'lock.front_door' }))
      .toMatchObject({ decision: 'proposal', verified: false });
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });

  it('marks the step failed when the proposal cannot be recorded', async () => {
    deps.insertAction.mockRejectedValue(new Error('database unavailable'));
    expect(await run('addBill', { name: 'Rent', amount: 1000 })).toMatchObject({ decision: 'failed', errorCode: 'execution_failed' });
    expect(deps.updateStep).toHaveBeenCalledWith('house-a', 'step-1', expect.objectContaining({ status: 'failed' }));
  });
});

describe('executeChatTool replay', () => {
  const stored = {
    decision: 'executed',
    ok: true,
    verified: true,
    actionId: 'action-existing',
    stepId: 'step-existing',
    targetKey: 'household_tasks',
    targetItemId: 'item-existing',
    result: { changed: true },
  };

  it('returns a completed result without running again', async () => {
    deps.getStepByIdempotency.mockResolvedValue(step({ id: 'step-existing', status: 'verified', result: stored }));
    expect(await run('addTask', { text: 'Take out trash' })).toEqual(stored);
    expect(deps.insertStep).not.toHaveBeenCalled();
    expect(deps.upsertItem).not.toHaveBeenCalled();
    expect(deps.insertAction).not.toHaveBeenCalled();
  });

  it.each([
    ['run', { run_id: 'run-other' }],
    ['member', { owner_member_id: 'member-other' }],
    ['tool', { tool_name: 'addShopping' }],
    ['input', { tool_input: { text: 'Wash the car' } }],
    ['step number', { step_index: 3 }],
  ])('fails closed when the same key belongs to another %s', async (_label, difference) => {
    deps.getStepByIdempotency.mockResolvedValue(step({ status: 'verified', result: stored, ...difference }));
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({ ok: false, errorCode: 'idempotency_scope_mismatch' });
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });

  it('replays when the stored input has the same fields in another order', async () => {
    deps.getStepByIdempotency.mockResolvedValue(
      step({ id: 'step-existing', status: 'verified', result: stored, tool_input: { priority: 'High', text: 'Take out trash' } }),
    );
    expect(await run('addTask', { text: 'Take out trash', priority: 'High' })).toEqual(stored);
  });

  it.each([
    ['executing', 'execution_in_progress'],
    ['failed', 'previous_attempt_failed'],
  ] as const)('does not rerun a step that is %s', async (status, errorCode) => {
    deps.getStepByIdempotency.mockResolvedValue(step({ status }));
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({ ok: false, errorCode });
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });

  it('does not write when another request claimed the key first', async () => {
    deps.insertStep.mockResolvedValue({ created: false, row: step() });
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({ errorCode: 'execution_in_progress' });
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });
});

describe('executeChatTool run checks', () => {
  it.each(['waiting', 'completed', 'failed', 'cancelled'] as const)('does not write for a run that is %s', async (status) => {
    deps.getRun.mockResolvedValue(chatRun({ status }));
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({ ok: false, errorCode: 'run_not_active' });
    expect(deps.insertStep).not.toHaveBeenCalled();
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });

  it.each([
    ['is missing', null],
    ['belongs to another member', chatRun({ owner_member_id: 'member-other' })],
  ])('does not write for a run that %s', async (_label, found) => {
    deps.getRun.mockResolvedValue(found);
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({ ok: false, errorCode: 'run_not_found' });
    expect(deps.getRun).toHaveBeenCalledWith('house-a', 'run-1');
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });

  it('gives the activity record the same visibility as its run', async () => {
    deps.getRun.mockResolvedValue(chatRun({ visibility: 'household' }));
    await run('addTask', { text: 'Take out trash' });
    expect(deps.insertAction).toHaveBeenCalledWith(expect.objectContaining({ visibility: 'household' }));
  });
});

describe('executeChatTool failures', () => {
  it('fails without writing when the step cannot be claimed', async () => {
    deps.insertStep.mockRejectedValue(new Error('violates foreign key constraint'));
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({ decision: 'failed', errorCode: 'execution_failed' });
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });

  it('reports verification failure, removes the item, and never records success', async () => {
    deps.getKey.mockResolvedValue(null);
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({
      decision: 'failed',
      ok: false,
      verified: false,
      errorCode: 'verification_failed',
    });
    expect(deps.removeItem).toHaveBeenCalledWith('house-a', 'household_tasks', 'item-1');
    expect(deps.insertAction).not.toHaveBeenCalled();
    expect(deps.updateStep).toHaveBeenCalledWith('house-a', 'step-1', expect.objectContaining({ status: 'failed', error_code: 'verification_failed' }));
  });

  it('records a database exception as a failed step', async () => {
    deps.upsertItem.mockRejectedValue(new Error('database unavailable'));
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({
      decision: 'failed',
      ok: false,
      errorCode: 'execution_failed',
      result: { message: 'Execution failed' },
    });
    expect(deps.updateStep).toHaveBeenCalledWith('house-a', 'step-1', expect.objectContaining({
      status: 'failed',
      error_code: 'execution_failed',
      error_message: 'database unavailable',
    }));
  });

  it('removes the item when its undo record cannot be saved', async () => {
    deps.insertAction.mockRejectedValue(new Error('database unavailable'));
    expect(await run('addTask', { text: 'Take out trash' })).toMatchObject({ errorCode: 'execution_failed' });
    expect(deps.storage.get('house-a:household_tasks')).toEqual([]);
  });

  it('keeps the item when only the final step update fails', async () => {
    deps.updateStep.mockRejectedValueOnce(new Error('timeout'));
    await run('addTask', { text: 'Take out trash' });
    expect(deps.removeItem).not.toHaveBeenCalled();
  });

  it('refuses a tool that has not been moved to the server yet', async () => {
    expect(await run('queryHousehold', { domain: 'tasks' })).toMatchObject({ ok: false, errorCode: 'unsupported_server_tool' });
    expect(deps.upsertItem).not.toHaveBeenCalled();
  });
});

describe('executeChatTool private requests', () => {
  it.each([[{ private: true }], [{ shareWith: 'Sam' }]])(
    'refuses %o instead of saving it to the shared list',
    async (privacy) => {
      expect(await run('addTask', { text: 'Buy the ring', ...privacy })).toMatchObject({ ok: false, errorCode: 'private_not_supported_yet' });
      expect(deps.insertStep).not.toHaveBeenCalled();
      expect(deps.upsertItem).not.toHaveBeenCalled();
    },
  );
});
