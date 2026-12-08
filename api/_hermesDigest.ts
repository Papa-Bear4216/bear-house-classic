import { timestampInZone } from './_hermesDates.js';
import {
  pageOpenForRole,
  type HermesMemberSettings,
  type HouseholdRole,
} from './_hermesSettings.js';
import type { HermesActionRow, HermesDigestRow } from './_hermesTypes.js';

export interface DigestMemberInfo {
  id: string;
  name: string;
  role: HouseholdRole | string;
}

export interface DigestLine {
  kind: 'action' | 'reconnect';
  actionId?: string;
  actionType?: string;
  decision?: HermesActionRow['decision'];
  visibility?: HermesActionRow['visibility'];
  text: string;
  canShare?: boolean;
  evidence?: {
    quote?: string;
    link?: string | null;
  };
}

export function canMemberSeeAction(
  member: Pick<DigestMemberInfo, 'id' | 'role'>,
  memberSettings: Pick<HermesMemberSettings, 'ownPageAccess'>,
  action: Pick<HermesActionRow, 'owner_member_id' | 'visibility'>,
): boolean {
  const role = member.role as HouseholdRole;
  if (!pageOpenForRole(role, memberSettings.ownPageAccess)) return false;
  if (action.visibility === 'owner') return action.owner_member_id === member.id;
  if (action.visibility === 'parents') return role === 'admin' || role === 'superadmin';
  return action.visibility === 'household';
}

export function computePushAfterUtc(localDay: string, localTime: string, timeZone: string): string {
  const [y, m, d] = localDay.split('-').map(Number);
  const [hh, mm] = localTime.split(':').map(Number);
  const utcMs = timestampInZone(y, m, d, hh || 0, mm || 0, timeZone);
  return new Date(utcMs).toISOString();
}

export function shouldReceiveMorningPush(
  member: Pick<DigestMemberInfo, 'role'>,
  memberSettings: Pick<HermesMemberSettings, 'morningPush'>,
  visibleLineCount: number,
): boolean {
  if (visibleLineCount <= 0) return false;
  if (member.role === 'child' || member.role === 'pet') {
    return memberSettings.morningPush === true;
  }
  return memberSettings.morningPush === true;
}

function formatActionLine(action: HermesActionRow): DigestLine {
  const payload = action.payload as { title?: string; canShare?: boolean };
  const title = typeof payload?.title === 'string' && payload.title ? payload.title : action.action_type;
  const ev = action.evidence as { quote?: string; link?: string | null } | undefined;
  return {
    kind: 'action',
    actionId: action.id,
    actionType: action.action_type,
    decision: action.decision,
    visibility: action.visibility,
    text: title,
    canShare: !!payload?.canShare && action.visibility === 'owner',
    evidence: ev ? { quote: ev.quote, link: ev.link ?? null } : undefined,
  };
}

export function buildMemberDigest(input: {
  householdId: string;
  runId: string | null;
  member: DigestMemberInfo;
  memberSettings: HermesMemberSettings;
  timeZone: string;
  localDay: string;
  actions: HermesActionRow[];
  reconnectNotice?: boolean;
}): Omit<HermesDigestRow, 'id' | 'created_at'> | null {
  const visible = input.actions.filter(
    (a) =>
      (a.decision === 'auto' || a.decision === 'proposal') &&
      canMemberSeeAction(input.member, input.memberSettings, a),
  );

  const lines: DigestLine[] = [];
  if (input.reconnectNotice) {
    lines.push({ kind: 'reconnect', text: 'Reconnect email' });
  }
  for (const action of visible) {
    if (lines.length >= 3) break;
    lines.push(formatActionLine(action));
  }

  if (lines.length === 0) return null;

  const autoCount = visible.filter((a) => a.decision === 'auto').length;
  const proposalCount = visible.filter((a) => a.decision === 'proposal').length;
  const headline = input.reconnectNotice && visible.length === 0
    ? 'Hermes needs your email reconnected'
    : `Hermes picked up ${visible.length} thing${visible.length === 1 ? '' : 's'} overnight` +
      (autoCount && proposalCount ? ` (${autoCount} done, ${proposalCount} to review)` : '');

  const pushEligible = shouldReceiveMorningPush(input.member, input.memberSettings, lines.length);

  return {
    household_id: input.householdId,
    member_id: input.member.id,
    run_id: input.runId,
    local_day: input.localDay,
    headline,
    lines,
    push_after: pushEligible
      ? computePushAfterUtc(input.localDay, input.memberSettings.morningPushLocalTime, input.timeZone)
      : null,
    push_attempts: 0,
    pushed_at: null,
  };
}
