import { findNearMatch } from '../src/lib/hermesDedupe.js';
import { normalizeShoppingCategory } from '../src/lib/shoppingCategories.js';
import { dbAddHouseholdActivity, dbGet } from './_db.js';
import {
  dbFamilyDataRemoveItem,
  dbFamilyDataUpsertItem,
  dbInsertHermesAction,
  dbInsertHermesSharedList,
  dbUpdateHermesAction,
} from './_hermesDb.js';
import type { ExtractedCandidate } from './_hermesExtract.js';
import { ownerPrivateKey, safeActivityText } from './_hermesPrivacy.js';
import { mayAutoWrite, type HermesHouseholdSettings } from './_hermesSettings.js';
import type { HermesActionRow, HermesSharedListRow } from './_hermesTypes.js';

const BASE_KEY_BY_ACTION: Record<string, string> = {
  addTask: 'household_tasks',
  addShopping: 'familyos_shopping',
  addAppointment: 'familyos_appointments',
  addBill: 'familyos_bills',
  updateBill: 'familyos_bills',
};

const SHARED_LIST_NAME_BY_KEY: Record<string, HermesSharedListRow['list_key']> = {
  familyos_shopping: 'shopping',
  familyos_meals: 'meals',
  familyos_pantry: 'pantry',
};

const PROPOSAL_ONLY_TYPES = new Set(['addBill', 'updateBill', 'markBillPaid', 'notifyPerson', 'deleteTask']);

function makeItemId(): string {
  return `hp-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export interface ApplyDeps {
  dbGetKey?: (key: string, householdId: string) => Promise<unknown>;
  upsertItem?: (householdId: string, key: string, item: Record<string, unknown>, ownerMemberId?: string | null) => Promise<unknown[]>;
  removeItem?: (householdId: string, key: string, itemId: string) => Promise<unknown[]>;
  insertAction?: (row: Omit<HermesActionRow, 'id' | 'created_at' | 'updated_at'>) => Promise<HermesActionRow>;
  updateAction?: (
    actionId: string,
    patch: Partial<Pick<HermesActionRow, 'decision' | 'verified' | 'visibility' | 'shared_at' | 'shared_by' | 'undo_payload' | 'target_key' | 'target_item_id'>>,
  ) => Promise<HermesActionRow | null>;
  insertSharedList?: (row: Omit<HermesSharedListRow, 'id' | 'created_at'>) => Promise<void>;
  addActivity?: (householdId: string, actorName: string, text: string) => Promise<void>;
  now?: () => number;
}

export interface ApplyInput {
  householdId: string;
  runId?: string | null;
  candidate: ExtractedCandidate;
  householdSettings: HermesHouseholdSettings;
  defaultPersonName: string;
  forceApprove?: boolean;
  existingActionId?: string;
}

export async function applyHermesAction(
  input: ApplyInput,
  deps: ApplyDeps = {},
): Promise<HermesActionRow> {
  const nowMs = (deps.now ?? Date.now)();
  const getKey = deps.dbGetKey ?? dbGet;
  const upsertItem = deps.upsertItem ?? dbFamilyDataUpsertItem;
  const insertAction = deps.insertAction ?? dbInsertHermesAction;
  const updateAction = deps.updateAction ?? dbUpdateHermesAction;
  const insertSharedList = deps.insertSharedList ?? dbInsertHermesSharedList;

  const { candidate, householdSettings } = input;
  const baseKey = BASE_KEY_BY_ACTION[candidate.actionType] ?? 'household_tasks';
  const sharedListName = SHARED_LIST_NAME_BY_KEY[baseKey];

  const isPrivateSource = candidate.visibility === 'owner';
  const promoteSharedList =
    isPrivateSource &&
    !!sharedListName &&
    householdSettings.sharedListsFromPrivateSources === true;

  const effectiveVisibility: HermesActionRow['visibility'] = promoteSharedList
    ? 'household'
    : candidate.visibility;

  const targetKey =
    effectiveVisibility === 'owner'
      ? ownerPrivateKey(baseKey, candidate.ownerMemberId)
      : baseKey;
  const rowOwnerId = effectiveVisibility === 'owner' ? candidate.ownerMemberId : null;

  const isProposalOnly = PROPOSAL_ONLY_TYPES.has(candidate.actionType);
  const shouldWriteNow =
    input.forceApprove === true ||
    (!isProposalOnly &&
      candidate.decision === 'auto' &&
      candidate.confidence >= 0.85 &&
      mayAutoWrite(householdSettings));

  if (!shouldWriteNow) {
    const proposalPayload = {
      ...candidate.payload,
      canShare: effectiveVisibility === 'owner' && !!sharedListName,
    };
    if (input.existingActionId) {
      const updated = await updateAction(input.existingActionId, {
        decision: 'proposal',
        verified: false,
        target_key: targetKey,
      });
      if (updated) return updated;
    }
    return insertAction({
      household_id: input.householdId,
      owner_member_id: candidate.ownerMemberId,
      run_id: input.runId ?? null,
      observation_id: candidate.observationId,
      visibility: effectiveVisibility,
      shared_at: null,
      shared_by: null,
      action_type: candidate.actionType,
      decision: 'proposal',
      confidence: candidate.confidence,
      verified: false,
      payload: proposalPayload,
      undo_payload: null,
      evidence: candidate.evidence,
      target_key: targetKey,
      target_item_id: null,
    });
  }

  const existingRaw = await getKey(targetKey, input.householdId);
  const existingArr = Array.isArray(existingRaw) ? (existingRaw as Record<string, unknown>[]) : [];
  const item = buildTargetItem(candidate, effectiveVisibility, promoteSharedList, input.defaultPersonName, nowMs, existingArr);
  const itemId = String(item.id);
  const previousItem = existingArr.find((r) => r.id === itemId) ?? null;

  await upsertItem(input.householdId, targetKey, item, rowOwnerId);

  // Verify by re-reading (PR #77 truth invariant).
  const afterRaw = await getKey(targetKey, input.householdId);
  const afterArr = Array.isArray(afterRaw) ? (afterRaw as Record<string, unknown>[]) : [];
  const verified = afterArr.some((r) => r.id === itemId);

  const decision: HermesActionRow['decision'] = input.forceApprove
    ? 'approved'
    : verified
      ? 'auto'
      : 'proposal';

  const undoPayload = verified
    ? {
        targetKey,
        itemId,
        mode: previousItem ? 'restore' : 'remove',
        previousItem,
      }
    : null;

  let savedAction: HermesActionRow;
  if (input.existingActionId) {
    const updated = await updateAction(input.existingActionId, {
      decision,
      verified,
      visibility: effectiveVisibility,
      undo_payload: undoPayload,
      target_key: targetKey,
      target_item_id: itemId,
    });
    if (!updated) throw new Error(`hermes action ${input.existingActionId} not found`);
    savedAction = updated;
  } else {
    savedAction = await insertAction({
      household_id: input.householdId,
      owner_member_id: candidate.ownerMemberId,
      run_id: input.runId ?? null,
      observation_id: candidate.observationId,
      visibility: effectiveVisibility,
      shared_at: promoteSharedList ? new Date(nowMs).toISOString() : null,
      shared_by: promoteSharedList ? candidate.ownerMemberId : null,
      action_type: candidate.actionType,
      decision,
      confidence: candidate.confidence,
      verified,
      payload: {
        ...candidate.payload,
        canShare: effectiveVisibility === 'owner' && !!sharedListName,
        ...(promoteSharedList ? { addedBy: 'added by Hermes' } : {}),
      },
      undo_payload: undoPayload,
      evidence: candidate.evidence,
      target_key: targetKey,
      target_item_id: itemId,
    });
  }

  if (verified && promoteSharedList && sharedListName) {
    await insertSharedList({
      household_id: input.householdId,
      list_key: sharedListName,
      item_id: itemId,
      owner_member_id: candidate.ownerMemberId,
      source_action_id: savedAction.id,
      added_by: 'added by Hermes',
    });
  }

  return savedAction;
}

function buildTargetItem(
  candidate: ExtractedCandidate,
  visibility: HermesActionRow['visibility'],
  promoteSharedList: boolean,
  defaultPersonName: string,
  nowMs: number,
  existingArr: Record<string, unknown>[],
): Record<string, unknown> {
  const p = candidate.payload;
  const baseMeta = {
    source: 'hermes',
    visibility,
    ownerMemberId: candidate.ownerMemberId,
    ...(promoteSharedList ? { addedBy: 'added by Hermes' } : {}),
  };

  if (candidate.actionType === 'addShopping') {
    return {
      id: makeItemId(),
      createdAt: nowMs,
      completed: false,
      name: p.title,
      category: normalizeShoppingCategory(p.category ?? undefined, p.title),
      quantity: '1',
      assignedTo: p.person || 'General',
      ...baseMeta,
    };
  }

  if (candidate.actionType === 'addAppointment') {
    return {
      id: makeItemId(),
      createdAt: nowMs,
      person: p.person || defaultPersonName,
      title: p.title,
      type: 'General',
      doctor: '',
      date: p.dueDate,
      dateTs: p.noonTs,
      time: p.time || '',
      notes: p.notes || '',
      ...baseMeta,
    };
  }

  if (candidate.actionType === 'addBill' || candidate.actionType === 'updateBill') {
    const existing = candidate.actionType === 'updateBill'
      ? findNearMatch(existingArr, p.title, (r) => String(r.name ?? ''))
      : undefined;
    return {
      ...(existing ?? {}),
      id: existing?.id ? String(existing.id) : makeItemId(),
      createdAt: existing?.createdAt ?? nowMs,
      name: p.title,
      amount: p.amount ?? existing?.amount ?? 0,
      dueDate: p.noonTs ?? existing?.dueDate ?? null,
      paid: false,
      recurring: existing?.recurring ?? false,
      category: p.category || existing?.category || 'Utilities',
      ...baseMeta,
    };
  }

  // Default: addTask
  return {
    id: makeItemId(),
    createdAt: nowMs,
    completed: false,
    text: p.title,
    person: p.person || defaultPersonName,
    priority: 'Medium',
    category: p.category || 'General',
    dueEstimate: p.dueDate ? 'This Week' : 'No Deadline',
    dueDate: p.noonTs,
    ...baseMeta,
  };
}

export async function undoHermesAction(
  action: HermesActionRow,
  actorName: string,
  deps: ApplyDeps = {},
): Promise<{ status: 200; action: HermesActionRow } | { status: 409; error: string }> {
  if (action.decision === 'undone') {
    return { status: 409, error: 'Action was already undone' };
  }

  const removeItem = deps.removeItem ?? dbFamilyDataRemoveItem;
  const upsertItem = deps.upsertItem ?? dbFamilyDataUpsertItem;
  const updateAction = deps.updateAction ?? dbUpdateHermesAction;
  const addActivity = deps.addActivity ?? dbAddHouseholdActivity;

  const undo = action.undo_payload as {
    targetKey?: string;
    itemId?: string;
    mode?: 'remove' | 'restore';
    previousItem?: Record<string, unknown> | null;
  } | null;

  if (undo?.targetKey && undo?.itemId) {
    if (undo.mode === 'restore' && undo.previousItem) {
      await upsertItem(
        action.household_id,
        undo.targetKey,
        undo.previousItem,
        action.visibility === 'owner' ? action.owner_member_id : null,
      );
    } else {
      await removeItem(action.household_id, undo.targetKey, undo.itemId);
    }
  }

  const updated = await updateAction(action.id, { decision: 'undone' });
  await addActivity(action.household_id, actorName, safeActivityText(action, 'Undid'));

  return {
    status: 200,
    action: updated ?? { ...action, decision: 'undone' },
  };
}
