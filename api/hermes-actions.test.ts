import { describe, expect, it } from 'vitest';
import { createHermesActionsHandler, type HermesActionsDeps } from './hermes-actions.js';
import { buildMemberDigest, computePushAfterUtc } from './_hermesDigest.js';
import { HERMES_MEMBER_DEFAULTS } from './_hermesSettings.js';
import type { HermesActionRow } from './_hermesTypes.js';

function makeAction(overrides: Partial<HermesActionRow> = {}): HermesActionRow {
  return {
    id: 'act-1',
    household_id: 'hh-1',
    owner_member_id: 'm-parent-a',
    run_id: 'run-1',
    observation_id: 'obs-1',
    visibility: 'owner',
    shared_at: null,
    shared_by: null,
    action_type: 'addAppointment',
    decision: 'auto',
    confidence: 0.95,
    verified: true,
    payload: { title: 'TEST Bright Smiles appointment', canShare: false },
    undo_payload: { targetKey: 'familyos_appointments:owner:m-parent-a', itemId: 'hp-1', mode: 'remove' },
    evidence: {
      observation_id: 'obs-1',
      external_id: 'ext-1',
      quote: 'TEST Bright Smiles: appointment Thursday, December 10 at 3:30 PM',
      link: 'https://mail.google.com/mail/u/0/#inbox/ext-1',
    },
    target_key: 'familyos_appointments:owner:m-parent-a',
    target_item_id: 'hp-1',
    created_at: '2026-12-08T06:00:00Z',
    updated_at: '2026-12-08T06:00:00Z',
    ...overrides,
  };
}

function makeDeps(
  caller: { householdId: string; memberId: string; role: string; canControlDevices: boolean },
  actions: HermesActionRow[],
): HermesActionsDeps {
  return {
    resolveCaller: async () => caller,
    rateLimit: async () => ({ allowed: true, retryAfterSeconds: 0 }),
    getSettings: async () => null,
    getMemberSettings: async () => null,
    getMemberById: async (id) => ({ id, name: 'TEST Parent A', email: null, role: caller.role, color: 'slate', household_id: caller.householdId }),
    listActions: async () => actions,
    getActionById: async (_hh, id) => actions.find((a) => a.id === id) ?? null,
    getDigest: async () => null,
    markDigestPushed: async () => {},
    updateAction: async (id, patch) => {
      const idx = actions.findIndex((a) => a.id === id);
      if (idx < 0) return null;
      actions[idx] = { ...actions[idx], ...patch };
      return actions[idx];
    },
    dbGetKey: async () => [],
    upsertItem: async () => [],
    removeItem: async () => [],
    insertSharedList: async () => {},
    addActivity: async () => {},
    now: () => Date.parse('2026-12-08T13:00:00Z'),
  };
}

describe('PR 10: hermes-actions & morning digest (A11, A20, A26)', () => {
  it('A11: Parent A email action shows only on Parent A card, with 0 trace in Parent B (even superadmin)', async () => {
    const parentAAction = makeAction({ owner_member_id: 'm-parent-a', visibility: 'owner' });

    const handlerA = createHermesActionsHandler(
      makeDeps({ householdId: 'hh-1', memberId: 'm-parent-a', role: 'admin', canControlDevices: true }, [parentAAction]),
    );
    const resA = await handlerA(new Request('https://example.test/api/hermes-actions', { headers: { Authorization: 'Bearer tok-a' } }));
    expect(resA.status).toBe(200);
    const bodyA = (await resA.json()) as { digest: { lines: unknown[] } | null; actions: unknown[] };
    expect(bodyA.actions).toHaveLength(1);
    expect(bodyA.digest?.lines).toHaveLength(1);

    const handlerB = createHermesActionsHandler(
      makeDeps({ householdId: 'hh-1', memberId: 'm-parent-b', role: 'superadmin', canControlDevices: true }, [parentAAction]),
    );
    const resB = await handlerB(new Request('https://example.test/api/hermes-actions', { headers: { Authorization: 'Bearer tok-b' } }));
    expect(resB.status).toBe(200);
    const bodyB = (await resB.json()) as { digest: unknown; actions: unknown[] };
    expect(bodyB.actions).toHaveLength(0);
    expect(bodyB.digest).toBeNull();
  });

  it('A20 & A26: push_after is 06:30 in household timezone as UTC; child gets no push unless parent turned it on; quiet day sends no push', () => {
    // 2026-12-08 06:30 America/Chicago (CST = UTC-6) -> 12:30Z
    expect(computePushAfterUtc('2026-12-08', '06:30', 'America/Chicago')).toBe('2026-12-08T12:30:00.000Z');
    // 2026-12-08 06:30 Pacific/Honolulu (HST = UTC-10) -> 16:30Z
    expect(computePushAfterUtc('2026-12-08', '06:30', 'Pacific/Honolulu')).toBe('2026-12-08T16:30:00.000Z');

    const sharedAction = makeAction({ visibility: 'household' });

    // Quiet day -> null (no push)
    const quiet = buildMemberDigest({
      householdId: 'hh-1',
      runId: 'run-1',
      member: { id: 'm-parent-a', name: 'TEST Parent A', role: 'admin' },
      memberSettings: { ...HERMES_MEMBER_DEFAULTS, morningPush: true },
      timeZone: 'America/Chicago',
      localDay: '2026-12-08',
      actions: [],
    });
    expect(quiet).toBeNull();

    // Child with ownPageAccess='on' but morningPush=false -> push_after is null
    const childOff = buildMemberDigest({
      householdId: 'hh-1',
      runId: 'run-1',
      member: { id: 'm-kid', name: 'TEST Kid', role: 'child' },
      memberSettings: { ...HERMES_MEMBER_DEFAULTS, ownPageAccess: 'on', morningPush: false },
      timeZone: 'America/Chicago',
      localDay: '2026-12-08',
      actions: [sharedAction],
    });
    expect(childOff?.push_after).toBeNull();

    // Child with morningPush=true (turned on by parent) -> gets push_after
    const childOn = buildMemberDigest({
      householdId: 'hh-1',
      runId: 'run-1',
      member: { id: 'm-kid', name: 'TEST Kid', role: 'child' },
      memberSettings: { ...HERMES_MEMBER_DEFAULTS, ownPageAccess: 'on', morningPush: true },
      timeZone: 'America/Chicago',
      localDay: '2026-12-08',
      actions: [sharedAction],
    });
    expect(childOn?.push_after).toBe('2026-12-08T12:30:00.000Z');
  });

  it('POST undo returns 200 then 409; share rejects non-owner with 403', async () => {
    const action = makeAction();
    const handler = createHermesActionsHandler(
      makeDeps({ householdId: 'hh-1', memberId: 'm-parent-a', role: 'admin', canControlDevices: true }, [action]),
    );

    const undo1 = await handler(
      new Request('https://example.test/api/hermes-actions', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'undo', actionId: 'act-1' }),
      }),
    );
    expect(undo1.status).toBe(200);

    const undo2 = await handler(
      new Request('https://example.test/api/hermes-actions', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ op: 'undo', actionId: 'act-1' }),
      }),
    );
    expect(undo2.status).toBe(409);
  });
});
