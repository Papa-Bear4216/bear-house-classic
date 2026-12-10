/**
 * Server-side execution of one Hermes chat tool call:
 * validate, authorize, check the run, claim the step, write, re-read, record.
 *
 * Nothing calls this yet. Only the tools in KEY_BY_TOOL write data; any other
 * allowed tool returns unsupported_server_tool.
 *
 * Fix before wiring it into chat:
 * - A step stays 'executing' if the process dies, or the last step update
 *   fails. Its key then answers execution_in_progress forever.
 * - New items go to the end of the list. The browser puts them first, and some
 *   screens show only the first entries.
 * - Unlike the browser executor it does not merge near-duplicates.
 */
import { dbGet } from './_db.js';
import {
  dbFamilyDataRemoveItem,
  dbFamilyDataUpsertItem,
  dbGetHermesChatRun,
  dbGetHermesRunStepByIdempotency,
  dbInsertHermesAction,
  dbInsertHermesRunStep,
  dbUpdateHermesRunStep,
} from './_hermesDb.js';
import {
  HERMES_TOOLS,
  NON_ADMIN_ALLOWED_TOOLS,
  isValidCall,
  sanitizeToolParams,
} from './_hermesTools.js';
import {
  HERMES_CHAT_ORIGIN,
  type HermesActionRow,
  type HermesChatRunRow,
  type HermesRunStepRow,
} from './_hermesTypes.js';
import { inferDateFromText, parseHouseholdDate } from '../src/lib/householdDates.js';
import { normalizeShoppingCategory } from '../src/lib/shoppingCategories.js';

export interface HermesCallerContext {
  householdId: string;
  memberId: string;
  /** Used when the model does not say who an item is for. */
  memberName?: string;
  role: string;
  canControlDevices: boolean;
}

export interface HermesToolRequest {
  name: string;
  input: Record<string, unknown>;
}

export type HermesExecutionDecision = 'executed' | 'proposal' | 'denied' | 'failed';

// A type alias, not an interface, so it can be stored in the step's jsonb result.
export type HermesToolExecutionResult = {
  decision: HermesExecutionDecision;
  ok: boolean;
  verified: boolean;
  actionId: string | null;
  stepId: string | null;
  targetKey: string | null;
  targetItemId: string | null;
  result: Record<string, unknown>;
  errorCode?: string;
};

export interface ExecuteChatToolOptions {
  runId: string;
  stepIndex: number;
  idempotencyKey: string;
  now?: () => number;
}

export interface HermesExecDeps {
  getKey?: (key: string, householdId: string) => Promise<unknown>;
  upsertItem?: (
    householdId: string,
    key: string,
    item: Record<string, unknown>,
    ownerMemberId?: string | null,
  ) => Promise<unknown[]>;
  removeItem?: (householdId: string, key: string, itemId: string) => Promise<unknown[]>;
  getRun?: (householdId: string, runId: string) => Promise<HermesChatRunRow | null>;
  getStepByIdempotency?: (householdId: string, key: string) => Promise<HermesRunStepRow | null>;
  insertStep?: (
    row: Omit<HermesRunStepRow, 'id' | 'created_at'>,
  ) => Promise<{ row: HermesRunStepRow; created: boolean }>;
  updateStep?: (
    householdId: string,
    stepId: string,
    patch: Partial<HermesRunStepRow>,
  ) => Promise<HermesRunStepRow | null>;
  insertAction?: (
    row: Omit<HermesActionRow, 'id' | 'created_at' | 'updated_at'>,
  ) => Promise<HermesActionRow>;
  generateId?: () => string;
}

const ADMIN_ROLES = new Set(['admin', 'superadmin']);
const ADMIN_TOOLS = new Set(['addBill', 'updateBill', 'markBillPaid', 'manageMember', 'notifyPerson', 'clearWeekMeals']);
const PROPOSAL_TOOLS = new Set([...ADMIN_TOOLS, 'deleteTask']);
const DEVICE_TOOLS = new Set(['controlDevice', 'discoverSmartHome']);

// Must match the keys the app reads (KEYS in src/lib/familyos.ts).
export const KEY_BY_TOOL: Record<string, string> = {
  addTask: 'household_tasks',
  addShopping: 'familyos_shopping',
  addAppointment: 'familyos_appointments',
  addPromise: 'family_promises',
  logEmotion: 'emotion_logs',
};

function isAdmin(caller: HermesCallerContext): boolean {
  return ADMIN_ROLES.has(caller.role);
}

export function toolsAllowedForCaller(caller: HermesCallerContext): Set<string> {
  if (isAdmin(caller)) return new Set(HERMES_TOOLS.map((tool) => tool.name));
  const allowed = new Set<string>(NON_ADMIN_ALLOWED_TOOLS);
  if (caller.canControlDevices && caller.role !== 'child') {
    for (const tool of DEVICE_TOOLS) allowed.add(tool);
  }
  return allowed;
}

export interface AuthorizationResult {
  allowed: boolean;
  requiresApproval: boolean;
  reason?: string;
}

export function authorizeChatTool(
  caller: HermesCallerContext,
  name: string,
  input: Record<string, unknown>,
): AuthorizationResult {
  if (!toolsAllowedForCaller(caller).has(name)) {
    return { allowed: false, requiresApproval: false, reason: 'tool_not_allowed' };
  }
  // Toggling a cover can open a garage door.
  const opensSomething = name === 'controlDevice' && (
    input.service === 'unlock'
    || input.service === 'open_cover'
    || (input.domain === 'cover' && input.service === 'toggle')
  );
  const clearsList = name === 'genericAction' && input.op === 'clear';
  return { allowed: true, requiresApproval: opensSomething || clearsList || PROPOSAL_TOOLS.has(name) };
}

function fail(errorCode: string, stepId: string | null = null): HermesToolExecutionResult {
  const broke = errorCode === 'execution_failed' || errorCode === 'verification_failed';
  return {
    decision: broke ? 'failed' : 'denied',
    ok: false,
    verified: false,
    actionId: null,
    stepId,
    targetKey: null,
    targetItemId: null,
    result: errorCode === 'execution_failed' ? { message: 'Execution failed' } : {},
    errorCode,
  };
}

/** JSON with sorted keys: the database does not keep key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) => (
    v && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)))
      : v
  ));
}

/** Answer a repeated idempotency key from the stored step. Never runs anything. */
function replayStep(
  step: HermesRunStepRow,
  caller: HermesCallerContext,
  options: ExecuteChatToolOptions,
  toolName: string,
  input: Record<string, unknown>,
): HermesToolExecutionResult {
  const sameCall = step.run_id === options.runId
    && step.owner_member_id === caller.memberId
    && step.step_index === options.stepIndex
    && step.tool_name === toolName
    && canonical(step.tool_input) === canonical(input);
  if (!sameCall) return fail('idempotency_scope_mismatch');
  const finished = step.status === 'verified' || step.status === 'awaiting_approval';
  if (finished && step.result) {
    return { ...(step.result as HermesToolExecutionResult), stepId: step.id };
  }
  return fail(step.status === 'failed' ? 'previous_attempt_failed' : 'execution_in_progress', step.id);
}

/** Build the item in the same shape the browser executor saves. */
export function makeItem(
  caller: HermesCallerContext,
  name: string,
  input: Record<string, unknown>,
  nowMs: number,
  id: string,
): Record<string, unknown> {
  const text = (value: unknown, fallback = '') => String(value || fallback);
  const base = { id, createdAt: nowMs, source: 'hermes' };
  const person = text(input.person, caller.memberName || 'General');

  if (name === 'addTask') {
    const title = text(input.text);
    const due = input.dueDate ? parseHouseholdDate(input.dueDate, nowMs) : inferDateFromText(title, nowMs);
    return {
      ...base,
      completed: false,
      text: title,
      person,
      priority: text(input.priority, 'Medium'),
      category: text(input.category, 'General'),
      dueEstimate: text(input.dueEstimate, due ? 'This Week' : 'No Deadline'),
      dueDate: due?.noonTs ?? null,
    };
  }
  if (name === 'addShopping') {
    const itemName = text(input.name);
    return {
      ...base,
      completed: false,
      name: itemName,
      category: normalizeShoppingCategory(input.category, itemName),
      quantity: text(input.quantity, '1'),
      assignedTo: text(input.assignedTo, 'General'),
    };
  }
  if (name === 'addAppointment') {
    const title = text(input.title, 'Appointment');
    const date = parseHouseholdDate(input.date, nowMs)
      ?? inferDateFromText(`${title} ${text(input.notes)} ${text(input.time)}`, nowMs);
    return {
      ...base,
      person,
      title,
      type: text(input.type, 'General'),
      doctor: text(input.doctor),
      date: date?.date ?? null,
      dateTs: date?.noonTs ?? null,
      time: text(input.time, date?.time),
      notes: text(input.notes),
    };
  }
  if (name === 'addPromise') {
    return {
      ...base,
      completed: false,
      person,
      text: text(input.text),
      dueDate: parseHouseholdDate(input.dueDate, nowMs)?.noonTs ?? null,
      priority: text(input.priority, 'Medium'),
    };
  }
  // The mood screen reads feeling/context on a 1-10 scale; the tool takes 1-5.
  const strength = Math.round(Number(input.intensity));
  return {
    ...base,
    person,
    feeling: text(input.emotion, 'neutral'),
    context: text(input.note),
    intensity: strength ? Math.min(5, Math.max(1, strength)) * 2 : 5,
  };
}

export async function executeChatTool(
  caller: HermesCallerContext,
  request: HermesToolRequest,
  options: ExecuteChatToolOptions,
  deps: HermesExecDeps = {},
): Promise<HermesToolExecutionResult> {
  const getKey = deps.getKey ?? dbGet;
  const upsertItem = deps.upsertItem ?? dbFamilyDataUpsertItem;
  const removeItem = deps.removeItem ?? dbFamilyDataRemoveItem;
  const getRun = deps.getRun ?? dbGetHermesChatRun;
  const getStep = deps.getStepByIdempotency ?? dbGetHermesRunStepByIdempotency;
  const insertStep = deps.insertStep ?? dbInsertHermesRunStep;
  const updateStep = deps.updateStep ?? dbUpdateHermesRunStep;
  const insertAction = deps.insertAction ?? dbInsertHermesAction;
  const generateId = deps.generateId ?? (() => crypto.randomUUID());

  if (!isValidCall(request.name, request.input, toolsAllowedForCaller(caller), isAdmin(caller))) {
    return fail('invalid_tool_call');
  }
  const input = sanitizeToolParams(request.name, request.input);
  // This path writes to the shared lists. Private items go through
  // api/hermes-private.ts until this executor learns the same rule.
  if (input.private || input.shareWith) return fail('private_not_supported_yet');
  const auth = authorizeChatTool(caller, request.name, input);
  if (!auth.allowed) return fail(auth.reason ?? 'not_authorized');

  const nowMs = (options.now ?? Date.now)();
  const nowIso = new Date(nowMs).toISOString();

  let stepId: string;
  let visibility: HermesChatRunRow['visibility'];
  try {
    const existing = await getStep(caller.householdId, options.idempotencyKey);
    if (existing) return replayStep(existing, caller, options, request.name, input);

    const run = await getRun(caller.householdId, options.runId);
    if (!run || run.owner_member_id !== caller.memberId) return fail('run_not_found');
    if (run.status !== 'active') return fail('run_not_active');
    // The activity record is visible to the same people as the run and its steps.
    visibility = run.visibility;

    const claimed = await insertStep({
      run_id: options.runId,
      household_id: caller.householdId,
      owner_member_id: caller.memberId,
      step_index: options.stepIndex,
      attempt: 1,
      idempotency_key: options.idempotencyKey,
      tool_name: request.name,
      tool_input: input,
      status: auth.requiresApproval ? 'awaiting_approval' : 'executing',
      action_id: null,
      result: null,
      error_code: null,
      error_message: null,
      started_at: nowIso,
      finished_at: null,
    });
    if (!claimed.created) return replayStep(claimed.row, caller, options, request.name, input);
    stepId = claimed.row.id;
  } catch (error) {
    console.error('Hermes step claim failed:', error);
    return fail('execution_failed');
  }

  const failStep = async (errorCode: string, message: string) => {
    await updateStep(caller.householdId, stepId, {
      status: 'failed',
      error_code: errorCode,
      error_message: message.slice(0, 1000),
      finished_at: nowIso,
    }).catch((error) => console.error('Hermes step could not be marked failed:', error));
    return fail(errorCode, stepId);
  };

  const actionRow = {
    household_id: caller.householdId,
    owner_member_id: caller.memberId,
    run_id: null,
    observation_id: null,
    visibility,
    shared_at: null,
    shared_by: null,
    action_type: request.name,
    confidence: null,
    payload: input,
    evidence: { origin: HERMES_CHAT_ORIGIN },
  };

  const targetKey = KEY_BY_TOOL[request.name] ?? null;
  if (!auth.requiresApproval && !targetKey) {
    return failStep('unsupported_server_tool', request.name);
  }

  // Set while an item may be saved without an action record that can undo it.
  let unrecordedItemId: string | null = null;
  let outcome: HermesToolExecutionResult;
  try {
    if (auth.requiresApproval) {
      const action = await insertAction({
        ...actionRow,
        decision: 'proposal',
        verified: false,
        undo_payload: null,
        target_key: targetKey,
        target_item_id: null,
      });
      outcome = {
        decision: 'proposal',
        ok: true,
        verified: false,
        actionId: action.id,
        stepId,
        targetKey,
        targetItemId: null,
        result: { approvalRequired: true },
      };
    } else {
      const item = makeItem(caller, request.name, input, nowMs, generateId());
      const itemId = String(item.id);
      unrecordedItemId = itemId;
      // Row owner stays null: setting it on a shared key would hide the whole list.
      await upsertItem(caller.householdId, targetKey, item, null);
      const after = await getKey(targetKey, caller.householdId);
      if (!Array.isArray(after) || !after.some((row) => row?.id === itemId)) {
        await removeItem(caller.householdId, targetKey, itemId);
        return failStep('verification_failed', 'Target item missing after write');
      }
      const action = await insertAction({
        ...actionRow,
        decision: 'auto',
        verified: true,
        undo_payload: { targetKey, itemId, mode: 'remove', previousItem: null },
        target_key: targetKey,
        target_item_id: itemId,
      });
      unrecordedItemId = null;
      outcome = {
        decision: 'executed',
        ok: true,
        verified: true,
        actionId: action.id,
        stepId,
        targetKey,
        targetItemId: itemId,
        result: { changed: true },
      };
    }
  } catch (error) {
    if (unrecordedItemId && targetKey) {
      await removeItem(caller.householdId, targetKey, unrecordedItemId)
        .catch((cleanup) => console.error('Hermes item could not be removed after a failure:', cleanup));
    }
    return failStep('execution_failed', error instanceof Error ? error.message : String(error));
  }

  // The change is saved and recorded, so report it even if this update fails.
  await updateStep(caller.householdId, stepId, {
    status: auth.requiresApproval ? 'awaiting_approval' : 'verified',
    action_id: outcome.actionId,
    result: outcome,
    finished_at: nowIso,
  }).catch((error) => console.error('Hermes step could not be finalized:', error));
  return outcome;
}
