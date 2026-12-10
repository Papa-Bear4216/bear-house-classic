export const config = { runtime: 'edge' };

import { z } from 'zod';
import { zonedParts } from '../src/lib/householdDates.js';
import { handleCorsPreflight } from './_cors.js';
import {
  dbAddHouseholdActivity,
  dbGet,
  dbGetHouseholdMemberById,
  resolveCallerMember,
} from './_db.js';
import { applyHermesAction, undoHermesAction, type ApplyDeps } from './_hermesApply.js';
import {
  dbFamilyDataRemoveItem,
  dbFamilyDataUpsertItem,
  dbGetHermesActionById,
  dbGetHermesDigest,
  dbGetHermesMemberSettings,
  dbGetHermesSettings,
  dbInsertHermesSharedList,
  dbListHermesActions,
  dbMarkHermesDigestPushed,
  dbUpdateHermesAction,
} from './_hermesDb.js';
import {
  buildMemberDigest,
  canMemberSeeAction,
  shouldReceiveMorningPush,
} from './_hermesDigest.js';
import { isOwnerPrivateKey, safeActivityText } from './_hermesPrivacy.js';
import {
  HERMES_HOUSEHOLD_DEFAULTS,
  HERMES_MEMBER_DEFAULTS,
  defaultMorningPush,
  resolveHermesTimezone,
  type HermesHouseholdSettings,
  type HermesMemberSettings,
  type HouseholdRole,
} from './_hermesSettings.js';
import { HERMES_CHAT_ORIGIN, type HermesActionRow, type HermesDigestRow, type HermesSharedListRow } from './_hermesTypes.js';
import { checkRateLimit } from './_rateLimit.js';
import {
  error as errJson,
  forbidden,
  json as j,
  methodNotAllowed,
  notFound,
  rateLimitExceeded,
  unauthorized,
} from './_responseHelpers.js';

const ActionOpSchema = z.object({
  op: z.enum(['undo', 'approve', 'reject', 'share']),
  actionId: z.string().min(1),
});

const SHARED_LIST_BY_BASE_KEY: Record<string, HermesSharedListRow['list_key']> = {
  familyos_shopping: 'shopping',
  familyos_meals: 'meals',
  familyos_pantry: 'pantry',
};

export interface HermesActionsDeps {
  resolveCaller?: typeof resolveCallerMember;
  rateLimit?: typeof checkRateLimit;
  getSettings?: typeof dbGetHermesSettings;
  getMemberSettings?: typeof dbGetHermesMemberSettings;
  getMemberById?: typeof dbGetHouseholdMemberById;
  listActions?: typeof dbListHermesActions;
  getActionById?: typeof dbGetHermesActionById;
  getDigest?: typeof dbGetHermesDigest;
  markDigestPushed?: typeof dbMarkHermesDigestPushed;
  updateAction?: typeof dbUpdateHermesAction;
  dbGetKey?: typeof dbGet;
  upsertItem?: typeof dbFamilyDataUpsertItem;
  removeItem?: typeof dbFamilyDataRemoveItem;
  insertSharedList?: typeof dbInsertHermesSharedList;
  addActivity?: typeof dbAddHouseholdActivity;
  applyDeps?: ApplyDeps;
  now?: () => number;
}

export function createHermesActionsHandler(deps: HermesActionsDeps = {}) {
  const resolveCaller = deps.resolveCaller ?? resolveCallerMember;
  const rateLimit = deps.rateLimit ?? checkRateLimit;
  const getSettings = deps.getSettings ?? dbGetHermesSettings;
  const getMemberSettings = deps.getMemberSettings ?? dbGetHermesMemberSettings;
  const getMemberById = deps.getMemberById ?? dbGetHouseholdMemberById;
  const listActions = deps.listActions ?? dbListHermesActions;
  const getActionById = deps.getActionById ?? dbGetHermesActionById;
  const getDigest = deps.getDigest ?? dbGetHermesDigest;
  const markDigestPushed = deps.markDigestPushed ?? dbMarkHermesDigestPushed;
  const updateAction = deps.updateAction ?? dbUpdateHermesAction;
  const dbGetKey = deps.dbGetKey ?? dbGet;
  const upsertItem = deps.upsertItem ?? dbFamilyDataUpsertItem;
  const removeItem = deps.removeItem ?? dbFamilyDataRemoveItem;
  const insertSharedList = deps.insertSharedList ?? dbInsertHermesSharedList;
  const addActivity = deps.addActivity ?? dbAddHouseholdActivity;
  const nowFn = deps.now ?? Date.now;

  return async function handler(req: Request): Promise<Response> {
    const preflight = handleCorsPreflight(req);
    if (preflight) return preflight;

    if (req.method !== 'GET' && req.method !== 'POST') return methodNotAllowed();

    const authHeader = req.headers.get('authorization') || '';
    const accessToken = authHeader.replace(/^Bearer\s+/i, '');
    const caller = accessToken ? await resolveCaller(accessToken) : null;
    if (!caller) return unauthorized();

    const rl = await rateLimit(caller.householdId, 'hermes-actions', 60);
    if (!rl.allowed) return rateLimitExceeded(rl.retryAfterSeconds);

    const [settingsRow, memberSettingsRow] = await Promise.all([
      getSettings(caller.householdId),
      getMemberSettings(caller.memberId),
    ]);

    const householdSettings: HermesHouseholdSettings = settingsRow
      ? {
          timezone: settingsRow.timezone,
          passCadence: settingsRow.pass_cadence,
          autonomy: settingsRow.autonomy,
          minorsCloud: settingsRow.minors_cloud,
          sharedListsFromPrivateSources: settingsRow.shared_lists_from_private_sources,
          localModelEnabled: settingsRow.local_model_enabled,
          dailyTokenCap: settingsRow.daily_token_cap,
        }
      : { ...HERMES_HOUSEHOLD_DEFAULTS };

    const memberSettings: HermesMemberSettings = memberSettingsRow
      ? {
          emailVisibility: memberSettingsRow.email_visibility,
          morningPush: memberSettingsRow.morning_push,
          morningPushLocalTime: memberSettingsRow.morning_push_local_time,
          privateMode: memberSettingsRow.private_mode,
          onDeviceUnsure: memberSettingsRow.on_device_unsure,
          rawEmailRetention: memberSettingsRow.raw_email_retention,
          ownPageAccess: memberSettingsRow.own_page_access,
        }
      : {
          ...HERMES_MEMBER_DEFAULTS,
          morningPush: defaultMorningPush(caller.role as HouseholdRole),
        };

    const nowMs = nowFn();
    const tz = resolveHermesTimezone(householdSettings.timezone, null);
    const p = zonedParts(nowMs, tz);
    const localDay = `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;

    if (req.method === 'GET') {
      const allActions = await listActions(caller.householdId, 50);
      // This feeds the overnight pickups card. Chat records have no pickup
      // title and cannot be approved there.
      const visibleActions = allActions.filter((a) =>
        a.evidence?.origin !== HERMES_CHAT_ORIGIN
        && canMemberSeeAction({ id: caller.memberId, role: caller.role }, memberSettings, a),
      );

      let digest: (Omit<HermesDigestRow, 'id' | 'created_at'> & { id?: string }) | null =
        await getDigest(caller.memberId, localDay);

      if (!digest) {
        digest = buildMemberDigest({
          householdId: caller.householdId,
          runId: null,
          member: { id: caller.memberId, name: '', role: caller.role },
          memberSettings,
          timeZone: tz,
          localDay,
          actions: visibleActions,
        });
      }

      const pushDue =
        !!digest?.id &&
        !!digest.push_after &&
        Date.parse(digest.push_after) <= nowMs &&
        !digest.pushed_at &&
        shouldReceiveMorningPush(
          { role: caller.role },
          memberSettings,
          Array.isArray(digest.lines) ? digest.lines.length : 0,
        );

      const url = new URL(req.url);
      if (url.searchParams.get('deliver') === '1' && pushDue && digest?.id) {
        await markDigestPushed(digest.id, (digest.push_attempts ?? 0) + 1, new Date(nowMs).toISOString());
      }

      return j({ digest, actions: visibleActions, pushDue });
    }

    // POST: undo | approve | reject | share
    const rawBody = await req.json().catch(() => ({}));
    const parsed = ActionOpSchema.safeParse(rawBody);
    if (!parsed.success) return errJson('Invalid action request', 400);

    const { op, actionId } = parsed.data;
    const action = await getActionById(caller.householdId, actionId);
    if (!action || !canMemberSeeAction({ id: caller.memberId, role: caller.role }, memberSettings, action)) {
      return notFound('Action not found');
    }
    if ((op === 'approve' || op === 'reject') && action.decision !== 'proposal') {
      return errJson('Action is no longer pending review', 409);
    }

    const memberRow = await getMemberById(caller.memberId).catch(() => null);
    const actorName = memberRow?.name ?? 'Member';

    if (op === 'undo') {
      const undoRes = await undoHermesAction(action, actorName, {
        removeItem,
        upsertItem,
        updateAction,
        addActivity,
        ...deps.applyDeps,
      });
      if (undoRes.status === 409) return errJson(undoRes.error, 409);
      return j({ action: undoRes.action });
    }

    if (op === 'reject') {
      const updated = await updateAction(action.id, { decision: 'rejected' });
      return j({ action: updated ?? { ...action, decision: 'rejected' } });
    }

    if (op === 'approve') {
      // applyHermesAction only understands email pickups. It would turn a chat
      // proposal (an unlock, a deletion) into a placeholder task.
      if (action.evidence?.origin === HERMES_CHAT_ORIGIN) {
        return errJson('This request cannot be approved here yet', 409);
      }
      const payload = action.payload as {
        title?: string;
        dueDate?: string | null;
        noonTs?: number | null;
        time?: string;
        amount?: number | null;
        category?: string | null;
        person?: string | null;
        notes?: string | null;
      };
      const ev = action.evidence as {
        observation_id?: string;
        external_id?: string;
        quote?: string;
        link?: string | null;
      };
      const applied = await applyHermesAction(
        {
          householdId: caller.householdId,
          runId: action.run_id,
          existingActionId: action.id,
          forceApprove: true,
          householdSettings,
          defaultPersonName: actorName,
          candidate: {
            observationId: action.observation_id ?? '',
            ownerMemberId: action.owner_member_id,
            visibility: action.visibility,
            actionType: action.action_type as 'addTask' | 'addShopping' | 'addAppointment' | 'addBill' | 'updateBill',
            decision: 'proposal',
            confidence: action.confidence ?? 0.9,
            payload: {
              title: payload.title ?? 'Hermes item',
              dueDate: payload.dueDate ?? null,
              noonTs: payload.noonTs ?? null,
              time: payload.time ?? '',
              amount: payload.amount ?? null,
              category: payload.category ?? null,
              person: payload.person ?? null,
              notes: payload.notes ?? null,
            },
            evidence: {
              observation_id: ev.observation_id ?? action.observation_id ?? '',
              external_id: ev.external_id ?? '',
              quote: ev.quote ?? '',
              link: ev.link ?? null,
            },
          },
        },
        {
          dbGetKey,
          upsertItem,
          removeItem,
          updateAction,
          insertSharedList,
          addActivity,
          ...deps.applyDeps,
        },
      );
      return j({ action: applied });
    }

    // op === 'share'
    if (action.owner_member_id !== caller.memberId) {
      return forbidden('Only the owner can share a private pickup');
    }

    const nowIso = new Date(nowMs).toISOString();
    let nextTargetKey = action.target_key;
    if (action.target_key && isOwnerPrivateKey(action.target_key) && action.target_item_id) {
      const baseKey = action.target_key.split(':owner:')[0];
      const listName = SHARED_LIST_BY_BASE_KEY[baseKey];
      const ownerArr = (await dbGetKey(action.target_key, caller.householdId)) as Array<Record<string, unknown>> | null;
      const item = Array.isArray(ownerArr)
        ? ownerArr.find((r) => r.id === action.target_item_id)
        : undefined;
      if (item) {
        await upsertItem(
          caller.householdId,
          baseKey,
          { ...item, visibility: 'household', addedBy: 'added by Hermes' },
          null,
        );
        await removeItem(caller.householdId, action.target_key, action.target_item_id);
        nextTargetKey = baseKey;
        if (listName) {
          await insertSharedList({
            household_id: caller.householdId,
            list_key: listName,
            item_id: action.target_item_id,
            owner_member_id: caller.memberId,
            source_action_id: action.id,
            added_by: 'added by Hermes',
          });
        }
      }
    }

    const prevUndo = (action.undo_payload ?? null) as Record<string, unknown> | null;
    const shared = await updateAction(action.id, {
      visibility: 'household',
      shared_at: nowIso,
      shared_by: caller.memberId,
      target_key: nextTargetKey,
      undo_payload: prevUndo && nextTargetKey !== action.target_key
        ? { ...prevUndo, targetKey: nextTargetKey }
        : action.undo_payload,
    });
    await addActivity(
      caller.householdId,
      actorName,
      safeActivityText({ ...action, visibility: 'household' } as HermesActionRow, 'Shared'),
    );
    return j({ action: shared ?? { ...action, visibility: 'household', shared_at: nowIso, shared_by: caller.memberId } });
  };
}

export default createHermesActionsHandler();
