import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { applyHermesAction, undoHermesAction, type ApplyDeps } from './_hermesApply.js';
import { filterVisibleFamilyItems } from './_hermesPrivacy.js';
import { HERMES_HOUSEHOLD_DEFAULTS } from './_hermesSettings.js';
import type { ExtractedCandidate } from './_hermesExtract.js';
import type { HermesActionRow } from './_hermesTypes.js';

const root = resolve(import.meta.dirname, '..');
const m1 = readFileSync(resolve(root, 'supabase/migrations/20261208120000_hermes_pickups_phase1.sql'), 'utf8');
const m2 = readFileSync(resolve(root, 'supabase/migrations/20261208130000_hermes_phase1_upsert_validation.sql'), 'utf8');
const m3 = readFileSync(resolve(root, 'supabase/migrations/20261208140000_hermes_owner_family_data_rls.sql'), 'utf8');

function makeMemoryDeps() {
  const familyData = new Map<string, unknown[]>();
  const actions = new Map<string, HermesActionRow>();
  const sharedLists: unknown[] = [];
  const activities: Array<{ actor: string; text: string }> = [];
  let seq = 1;

  const deps: ApplyDeps = {
    dbGetKey: async (key) => familyData.get(key) ?? null,
    upsertItem: async (_hh, key, item) => {
      const cur = [...(familyData.get(key) ?? [])] as Record<string, unknown>[];
      const idx = cur.findIndex((r) => r.id === item.id);
      if (idx >= 0) cur[idx] = item;
      else cur.push(item);
      familyData.set(key, cur);
      return cur;
    },
    removeItem: async (_hh, key, itemId) => {
      const cur = (familyData.get(key) ?? []) as Record<string, unknown>[];
      const next = cur.filter((r) => r.id !== itemId);
      familyData.set(key, next);
      return next;
    },
    insertAction: async (row) => {
      const saved: HermesActionRow = {
        ...row,
        id: `act-${seq++}`,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      };
      actions.set(saved.id, saved);
      return saved;
    },
    updateAction: async (id, patch) => {
      const cur = actions.get(id);
      if (!cur) return null;
      const next = { ...cur, ...patch };
      actions.set(id, next);
      return next;
    },
    insertSharedList: async (row) => {
      sharedLists.push(row);
    },
    addActivity: async (_hh, actor, text) => {
      activities.push({ actor, text });
    },
    now: () => Date.parse('2026-12-08T06:00:00Z'),
  };

  return { deps, familyData, actions, sharedLists, activities };
}

function makeCandidate(overrides: Partial<ExtractedCandidate> = {}): ExtractedCandidate {
  return {
    observationId: 'obs-1',
    ownerMemberId: 'm-parent-a',
    visibility: 'owner',
    actionType: 'addAppointment',
    decision: 'auto',
    confidence: 0.95,
    payload: {
      title: 'TEST Bright Smiles appointment',
      dueDate: '2026-12-10',
      noonTs: Date.parse('2026-12-10T18:00:00Z'),
      time: '15:30',
      amount: null,
      category: null,
      person: 'TEST Kid',
      notes: null,
    },
    evidence: {
      observation_id: 'obs-1',
      external_id: 'ext-1',
      quote: 'TEST Bright Smiles: appointment Thursday, December 10 at 3:30 PM',
      link: 'https://mail.google.com/mail/u/0/#inbox/ext-1',
    },
    ...overrides,
  };
}

describe('PR 8: Applying actions, undo, and owner privacy (A4, A10, A17, A21, A25)', () => {
  it('A4 & A10: applies verified appointment with undo, logs activity, and returns 409 on 2nd undo', async () => {
    const { deps, familyData, activities } = makeMemoryDeps();
    const action = await applyHermesAction(
      {
        householdId: 'hh-1',
        candidate: makeCandidate(),
        householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, autonomy: 'safe_auto' },
        defaultPersonName: 'TEST Parent A',
      },
      deps,
    );

    expect(action.decision).toBe('auto');
    expect(action.verified).toBe(true);
    expect(action.target_key).toBe('familyos_appointments:owner:m-parent-a');
    expect(familyData.get('familyos_appointments:owner:m-parent-a')).toHaveLength(1);

    const firstUndo = await undoHermesAction(action, 'TEST Parent A', deps);
    expect(firstUndo.status).toBe(200);
    if (firstUndo.status === 200) {
      expect(firstUndo.action.decision).toBe('undone');
    }
    expect(familyData.get('familyos_appointments:owner:m-parent-a')).toHaveLength(0);
    expect(activities).toHaveLength(1);
    expect(activities[0].text).not.toContain('Bright Smiles');

    const secondUndo = await undoHermesAction(
      { ...action, decision: 'undone' },
      'TEST Parent A',
      deps,
    );
    expect(secondUndo.status).toBe(409);
  });

  it('throws a clear error when an existing action id is missing', async () => {
    const { deps } = makeMemoryDeps();

    await expect(applyHermesAction(
      {
        householdId: 'hh-1',
        candidate: makeCandidate(),
        householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, autonomy: 'safe_auto' },
        defaultPersonName: 'TEST Parent A',
        existingActionId: 'act-missing',
      },
      deps,
    )).rejects.toThrow('hermes action act-missing not found');
  });

  it('A21: safe_auto writes tasks automatically, but bills stay proposals', async () => {
    const { deps, familyData } = makeMemoryDeps();
    const taskAction = await applyHermesAction(
      {
        householdId: 'hh-1',
        candidate: makeCandidate({ actionType: 'addTask', payload: { ...makeCandidate().payload, title: 'TEST Sign form' } }),
        householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, autonomy: 'safe_auto' },
        defaultPersonName: 'TEST Parent A',
      },
      deps,
    );
    expect(taskAction.decision).toBe('auto');

    const billAction = await applyHermesAction(
      {
        householdId: 'hh-1',
        candidate: makeCandidate({
          actionType: 'addBill',
          decision: 'auto', // even if caller tries auto, bills stay proposal
          payload: { ...makeCandidate().payload, title: 'TEST Electric bill', amount: 142.18 },
        }),
        householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, autonomy: 'safe_auto' },
        defaultPersonName: 'TEST Parent A',
      },
      deps,
    );
    expect(billAction.decision).toBe('proposal');
    expect(familyData.get('familyos_bills:owner:m-parent-a')).toBeUndefined();
  });

  it('A25: shared_lists_from_private_sources false keeps shopping owner-only; true writes shared list labeled added by Hermes', async () => {
    const { deps: depsFalse, familyData: fdFalse } = makeMemoryDeps();
    const privateShop = await applyHermesAction(
      {
        householdId: 'hh-1',
        candidate: makeCandidate({
          actionType: 'addShopping',
          payload: { ...makeCandidate().payload, title: 'TEST Milk', category: 'Groceries' },
        }),
        householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, sharedListsFromPrivateSources: false },
        defaultPersonName: 'TEST Parent A',
      },
      depsFalse,
    );
    expect(privateShop.visibility).toBe('owner');
    expect(fdFalse.get('familyos_shopping')).toBeUndefined();
    expect(fdFalse.get('familyos_shopping:owner:m-parent-a')).toHaveLength(1);

    const { deps: depsTrue, familyData: fdTrue, sharedLists } = makeMemoryDeps();
    const sharedShop = await applyHermesAction(
      {
        householdId: 'hh-1',
        candidate: makeCandidate({
          actionType: 'addShopping',
          payload: { ...makeCandidate().payload, title: 'TEST Milk', category: 'Groceries' },
        }),
        householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, sharedListsFromPrivateSources: true },
        defaultPersonName: 'TEST Parent A',
      },
      depsTrue,
    );
    expect(sharedShop.visibility).toBe('household');
    const list = fdTrue.get('familyos_shopping') as Array<Record<string, unknown>>;
    expect(list).toHaveLength(1);
    expect(list[0].addedBy).toBe('added by Hermes');
    expect(sharedLists).toHaveLength(1);
  });

  it('A17: PGlite RLS and server read filtering hide Parent A owner rows from Parent B even as superadmin', async () => {
    const db = new PGlite();
    await db.exec(`
      create role anon nologin;
      create role authenticated nologin;
      create role service_role nologin bypassrls;
      grant anon to current_user;
      grant authenticated to current_user;
      grant service_role to current_user;
      create schema if not exists auth;
      create or replace function auth.uid() returns uuid
      language sql stable as $$
        select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid;
      $$;
      create table public.households (id uuid primary key default gen_random_uuid(), name text not null, created_at timestamptz not null default now());
      create table public.household_members (
        id uuid primary key default gen_random_uuid(),
        household_id uuid not null references public.households(id) on delete cascade,
        auth_user_id uuid,
        name text not null,
        email text,
        role text not null check (role in ('superadmin', 'admin', 'child', 'pet')),
        color text not null default 'slate',
        pin_hash text,
        created_at timestamptz not null default now()
      );
      create table public.family_data (
        key text not null,
        value jsonb,
        household_id uuid not null references public.households(id) on delete cascade,
        owner_member_id uuid references public.household_members(id) on delete set null,
        updated_at timestamptz not null default now(),
        primary key (key, household_id)
      );
      alter table public.family_data enable row level security;
      grant select on public.family_data to authenticated;
      grant select on public.household_members to authenticated;
    `);
    await db.exec(m1);
    await db.exec(m2);
    await db.exec(m3);

    const hh = (await db.query<{ id: string }>(`insert into public.households (name) values ('TEST HH') returning id`)).rows[0].id;
    const authA = '11111111-1111-4111-8111-111111111111';
    const authB = '22222222-2222-4222-8222-222222222222';
    const parentA = (await db.query<{ id: string }>(
      `insert into public.household_members (household_id, auth_user_id, name, role) values ($1, $2, 'TEST Parent A', 'admin') returning id`,
      [hh, authA],
    )).rows[0].id;
    await db.query(
      `insert into public.household_members (household_id, auth_user_id, name, role) values ($1, $2, 'TEST Parent B', 'superadmin')`,
      [hh, authB],
    );

    await db.query(
      `select public.family_data_upsert_item($1, $2, $3::jsonb, $4)`,
      [hh, `household_tasks:owner:${parentA}`, JSON.stringify({ id: 't1', text: 'TEST Secret' }), parentA],
    );

    await db.exec(`begin; set local role authenticated; select set_config('request.jwt.claim.sub', '${authB}', true);`);
    const parentBRows = await db.query(`select key from public.family_data where household_id = $1`, [hh]);
    expect(parentBRows.rows).toHaveLength(0);
    await db.exec(`commit;`);

    // Server read filtering also strips owner-only items from Parent B.
    const mixed = [
      { id: '1', visibility: 'owner', ownerMemberId: parentA, text: 'TEST Private' },
      { id: '2', visibility: 'household', text: 'TEST Shared' },
    ];
    expect(filterVisibleFamilyItems(mixed, 'm-parent-b')).toHaveLength(1);
    expect(filterVisibleFamilyItems(mixed, parentA)).toHaveLength(2);

    await db.close();
  });
});
