import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { HermesChatRunRow } from './_hermesTypes';

const insertRun = vi.fn();
const getRun = vi.fn();
const updateRun = vi.fn();

vi.mock('./_hermesDb.js', () => ({
  dbInsertHermesChatRun: (...args: unknown[]) => insertRun(...args),
  dbGetHermesChatRun: (...args: unknown[]) => getRun(...args),
  dbUpdateHermesChatRun: (...args: unknown[]) => updateRun(...args),
}));

const { createHermesChatRun, transitionHermesChatRun } = await import('./_hermesRuns');

const caller = { householdId: 'house-a', memberId: 'member-a', role: 'admin' };

function run(overrides: Partial<HermesChatRunRow> = {}): HermesChatRunRow {
  return {
    id: 'run-1',
    household_id: 'house-a',
    owner_member_id: 'member-a',
    visibility: 'owner',
    goal: 'Plan dinner',
    status: 'active',
    wait_reason: null,
    current_step: 0,
    pending_work: [],
    blocker: null,
    resume_after: null,
    iteration_count: 0,
    tool_call_count: 0,
    last_error: null,
    created_at: '2026-12-10T18:00:00.000Z',
    updated_at: '2026-12-10T18:00:00.000Z',
    completed_at: null,
    ...overrides,
  };
}

describe('Hermes chat runs', () => {
  beforeEach(() => vi.clearAllMocks());

  it('creates a run only from trusted caller identity', async () => {
    insertRun.mockResolvedValue(run());
    await createHermesChatRun({ caller, goal: '  Plan dinner  ' });
    expect(insertRun).toHaveBeenCalledWith(expect.objectContaining({
      household_id: 'house-a',
      owner_member_id: 'member-a',
      visibility: 'owner',
      goal: 'Plan dinner',
      status: 'active',
    }));
  });

  it('rejects empty and oversized goals', async () => {
    await expect(createHermesChatRun({ caller, goal: '   ' })).rejects.toThrow('1..4000');
    await expect(createHermesChatRun({ caller, goal: 'x'.repeat(4001) })).rejects.toThrow('1..4000');
    expect(insertRun).not.toHaveBeenCalled();
  });

  it('does not let a child create a run others can see', async () => {
    await expect(createHermesChatRun({ caller: { ...caller, role: 'child' }, goal: 'X', visibility: 'household' }))
      .rejects.toThrow('owner-visible');
    expect(insertRun).not.toHaveBeenCalled();
  });

  it('requires a reason when entering waiting state', async () => {
    getRun.mockResolvedValue(run());
    await expect(transitionHermesChatRun({ caller, runId: 'run-1', status: 'waiting' }))
      .rejects.toThrow('Waiting runs require a wait reason');
  });

  it('prevents another member from changing the run', async () => {
    getRun.mockResolvedValue(run({ owner_member_id: 'member-other' }));
    await expect(transitionHermesChatRun({ caller, runId: 'run-1', status: 'failed', lastError: 'x' }))
      .rejects.toThrow('owner mismatch');
    expect(updateRun).not.toHaveBeenCalled();
  });

  it('fails when the run is not in the caller household', async () => {
    getRun.mockResolvedValue(null);
    await expect(transitionHermesChatRun({ caller, runId: 'run-1', status: 'failed' }))
      .rejects.toThrow('not found');
    expect(getRun).toHaveBeenCalledWith('house-a', 'run-1');
  });

  it('prevents a finished run from being resumed', async () => {
    getRun.mockResolvedValue(run({ status: 'completed', completed_at: '2026-12-10T18:30:00.000Z' }));
    await expect(transitionHermesChatRun({ caller, runId: 'run-1', status: 'active' }))
      .rejects.toThrow('Invalid run transition');
  });

  it('updates only if the status has not changed since it was read', async () => {
    getRun.mockResolvedValue(run());
    updateRun.mockResolvedValue(null);
    await expect(transitionHermesChatRun({ caller, runId: 'run-1', status: 'completed' }))
      .rejects.toThrow('updated no row');
    expect(updateRun).toHaveBeenCalledWith(
      'house-a',
      'run-1',
      expect.objectContaining({ status: 'completed', completed_at: expect.any(String) }),
      'active',
    );
  });
});
