import { runDailyBrainChecks } from '../daily-brain.js';
import type { DailyBrainSummary, RawObservationInput, SourcePlugin, SourcePollContext, SourcePollResult } from './types.js';

function pickPrimaryAdminId(ctx: SourcePollContext): string | null {
  const admin = ctx.members.find((m) => m.role === 'superadmin' || m.role === 'admin');
  return admin?.id ?? ctx.members[0]?.id ?? null;
}

function normalizeIdPart(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 64);
}

export const houseChecksSourcePlugin: SourcePlugin = {
  key: 'house_checks',
  label: 'House checks',
  blurb: 'Turns nightly pantry, bill, and car maintenance checks into structured reminders.',
  riskCeiling: 'micro',
  perMember: false,

  async poll(ctx: SourcePollContext): Promise<SourcePollResult[]> {
    const ownerMemberId = pickPrimaryAdminId(ctx);
    if (!ownerMemberId) return [{ status: 'off', ownerMemberId: null, observations: [] }];

    const summary: DailyBrainSummary | { error: string } =
      ctx.dailyBrainResult ?? (await runDailyBrainChecks(ctx.householdId));

    if ('error' in summary) {
      return [{ status: 'off', ownerMemberId: null, observations: [] }];
    }

    const observations: RawObservationInput[] = [];
    const pushItem = (kind: string, text: string) => {
      observations.push({
        householdId: ctx.householdId,
        sourceKey: 'house_checks',
        ownerMemberId,
        externalId: `house_checks:${ctx.localDay}:${kind}:${normalizeIdPart(text)}`,
        title: text,
        body: text,
        link: null,
        observedAt: new Date().toISOString(),
        visibility: 'household',
        sourceType: 'house_checks',
      });
    };

    for (const item of summary.shoppingAdded) pushItem('shopping', item);
    for (const item of summary.tasksAdded) pushItem('task', item);
    for (const item of summary.carMaintenanceAdded) pushItem('car', item);

    return [{ status: 'ok', ownerMemberId: null, observations }];
  },
};
