/**
 * Durable Hermes chat runs: creation and allowed status changes.
 * Household and member ids come from the verified caller, never from the model.
 */
import {
  dbGetHermesChatRun,
  dbInsertHermesChatRun,
  dbUpdateHermesChatRun,
} from './_hermesDb.js';
import type {
  HermesChatRunRow,
  HermesChatRunStatus,
  HermesChatRunWaitReason,
  HermesVisibility,
} from './_hermesTypes.js';

export interface HermesRunCaller {
  householdId: string;
  memberId: string;
  role: string;
}

export interface CreateHermesChatRunInput {
  caller: HermesRunCaller;
  goal: string;
  visibility?: HermesVisibility;
}

const TERMINAL = new Set<HermesChatRunStatus>(['completed', 'failed', 'cancelled']);

const ALLOWED_TRANSITIONS: Record<HermesChatRunStatus, Set<HermesChatRunStatus>> = {
  active: new Set(['waiting', 'completed', 'failed', 'cancelled']),
  waiting: new Set(['active', 'failed', 'cancelled']),
  completed: new Set(),
  failed: new Set(),
  cancelled: new Set(),
};

export async function createHermesChatRun(
  input: CreateHermesChatRunInput,
): Promise<HermesChatRunRow> {
  const goal = input.goal.trim();
  if (!goal || goal.length > 4000) {
    throw new Error('Hermes chat run goal must be 1..4000 characters');
  }
  const visibility = input.visibility ?? 'owner';
  if (visibility !== 'owner' && input.caller.role === 'child') {
    throw new Error('Child callers may create owner-visible runs only');
  }
  return dbInsertHermesChatRun({
    household_id: input.caller.householdId,
    owner_member_id: input.caller.memberId,
    visibility,
    goal,
    status: 'active',
    wait_reason: null,
    current_step: 0,
    pending_work: [],
    blocker: null,
    resume_after: null,
    iteration_count: 0,
    tool_call_count: 0,
    last_error: null,
    completed_at: null,
  });
}

export interface TransitionHermesChatRunInput {
  caller: HermesRunCaller;
  runId: string;
  status: HermesChatRunStatus;
  waitReason?: HermesChatRunWaitReason | null;
  pendingWork?: unknown[];
  blocker?: Record<string, unknown> | null;
  resumeAfter?: string | null;
  lastError?: string | null;
  currentStep?: number;
  iterationCount?: number;
  toolCallCount?: number;
}

export async function transitionHermesChatRun(
  input: TransitionHermesChatRunInput,
): Promise<HermesChatRunRow> {
  const current = await dbGetHermesChatRun(input.caller.householdId, input.runId);
  if (!current) throw new Error('Hermes chat run not found');
  if (current.owner_member_id !== input.caller.memberId) {
    throw new Error('Hermes chat run owner mismatch');
  }
  if (!ALLOWED_TRANSITIONS[current.status].has(input.status)) {
    throw new Error(`Invalid run transition ${current.status} -> ${input.status}`);
  }
  if (input.status === 'waiting' && !input.waitReason) {
    throw new Error('Waiting runs require a wait reason');
  }
  if (input.status !== 'waiting' && input.waitReason) {
    throw new Error('Only waiting runs may have a wait reason');
  }
  if (TERMINAL.has(input.status) && input.resumeAfter) {
    throw new Error('Terminal runs cannot have resume_after');
  }

  const updated = await dbUpdateHermesChatRun(
    input.caller.householdId,
    input.runId,
    {
      status: input.status,
      wait_reason: input.status === 'waiting' ? input.waitReason ?? null : null,
      pending_work: input.pendingWork ?? current.pending_work,
      blocker: input.blocker === undefined ? current.blocker : input.blocker,
      resume_after: input.status === 'waiting' ? input.resumeAfter ?? null : null,
      last_error: input.lastError === undefined ? current.last_error : input.lastError,
      current_step: input.currentStep ?? current.current_step,
      iteration_count: input.iterationCount ?? current.iteration_count,
      tool_call_count: input.toolCallCount ?? current.tool_call_count,
      completed_at: TERMINAL.has(input.status) ? new Date().toISOString() : null,
    },
    // Another request may have changed the run since the read above.
    current.status,
  );
  if (!updated) throw new Error('Hermes chat run transition updated no row');
  return updated;
}
