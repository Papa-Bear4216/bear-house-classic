import { scanMemberGmailDetailed } from '../gmail-server-scan.js';
import type { RawObservationInput, SourcePlugin, SourcePollContext, SourcePollResult } from './types.js';

export const emailSourcePlugin: SourcePlugin = {
  key: 'gmail',
  label: 'Email (Gmail)',
  blurb: 'Reads recent bill, appointment, and reminder emails from your connected Gmail.',
  riskCeiling: 'standard',
  perMember: true,

  async poll(ctx: SourcePollContext): Promise<SourcePollResult[]> {
    const results: SourcePollResult[] = [];

    for (const member of ctx.members) {
      const settings = ctx.memberSettingsById.get(member.id);
      if (settings?.private_mode) {
        results.push({ status: 'off', ownerMemberId: member.id, observations: [] });
        continue;
      }

      const scan = await scanMemberGmailDetailed(member.id);
      if (scan.status === 'not_connected') {
        continue;
      }
      if (scan.status === 'needs_reconnect') {
        results.push({ status: 'needs_reconnect', ownerMemberId: member.id, observations: [] });
        continue;
      }

      const visibility = settings?.email_visibility ?? 'owner';
      const observations: RawObservationInput[] = scan.hits.map((hit) => ({
        householdId: ctx.householdId,
        sourceKey: 'gmail',
        ownerMemberId: member.id,
        externalId: hit.id,
        title: hit.subject || null,
        body: [hit.from ? `From: ${hit.from}` : '', hit.date ? `Date: ${hit.date}` : '', hit.snippet]
          .filter(Boolean)
          .join('\n') || null,
        link: `https://mail.google.com/mail/u/0/#inbox/${encodeURIComponent(hit.id)}`,
        observedAt: hit.date ? safeIso(hit.date) : new Date().toISOString(),
        visibility,
        sourceType: 'email',
      }));

      results.push({
        status: 'ok',
        ownerMemberId: member.id,
        observations,
      });
    }

    return results;
  },
};

function safeIso(raw: string): string {
  const ts = Date.parse(raw);
  return Number.isFinite(ts) ? new Date(ts).toISOString() : new Date().toISOString();
}
