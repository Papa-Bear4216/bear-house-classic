import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { HERMES_TABLES } from './_hermesTypes.js';
import {
  HERMES_HOUSEHOLD_DEFAULTS,
  HERMES_MEMBER_DEFAULTS,
  defaultMorningPush,
  mayAutoWrite,
  pageOpenForRole,
  resolveHermesTimezone,
} from './_hermesSettings.js';

const root = resolve(import.meta.dirname, '..');
const migration = readFileSync(resolve(root, 'supabase/migrations/20261208120000_hermes_pickups_phase1.sql'), 'utf8');
const upsertValidationMigration = readFileSync(resolve(root, 'supabase/migrations/20261208130000_hermes_phase1_upsert_validation.sql'), 'utf8');
const sourceCursorUpsertMigration = readFileSync(resolve(root, 'supabase/migrations/20261208150000_hermes_source_cursor_upsert.sql'), 'utf8');
const chatRunsMigration = readFileSync(resolve(root, 'supabase/migrations/20261210190000_hermes_chat_runs.sql'), 'utf8');
const rlsScript = readFileSync(resolve(root, 'supabase/tests/hermes_phase1_rls.sql'), 'utf8');

const prelude = `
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

  create table public.households (
    id uuid primary key default gen_random_uuid(),
    name text not null,
    created_at timestamptz not null default now()
  );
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
`;

describe('Hermes phase 1 migration', () => {
  it('A1 and A23: migration applies locally and RLS hides other households, parents rows, and owner rows', async () => {
    const db = new PGlite();
    await db.exec(prelude);
    await db.exec(migration);
    await db.exec(upsertValidationMigration);
    await db.exec(sourceCursorUpsertMigration);
    await db.exec(rlsScript);
    const actions = await db.query<{ n: number }>('select count(*)::int as n from public.hermes_actions');
    expect(actions.rows[0].n).toBe(4);
    await db.close();
  });

  it('upserts a household-level source cursor through its expression-index identity', async () => {
    const db = new PGlite();
    await db.exec(prelude);
    await db.exec(migration);
    await db.exec(upsertValidationMigration);
    await db.exec(sourceCursorUpsertMigration);
    await db.exec(`
      insert into public.households (id, name)
      values ('11111111-1111-4111-8111-111111111111', 'Test household');
      select public.hermes_upsert_source_cursor(
        '11111111-1111-4111-8111-111111111111', 'email', null, 'cursor-1'
      );
      select public.hermes_upsert_source_cursor(
        '11111111-1111-4111-8111-111111111111', 'email', null, 'cursor-2'
      );
    `);

    const result = await db.query<{ n: number; cursor: string }>(`
      select count(*)::int as n, max(cursor) as cursor
      from public.hermes_source_cursors
      where household_id = '11111111-1111-4111-8111-111111111111'
        and source_key = 'email'
    `);
    expect(result.rows[0]).toEqual({ n: 1, cursor: 'cursor-2' });
    await db.close();
  });

  it('lists every Hermes table in a migration and keeps prompt text off the call ledger', () => {
    for (const table of HERMES_TABLES) {
      expect(migration + chatRunsMigration).toContain(`create table public.${table} (`);
    }
    const calls = migration.slice(
      migration.indexOf('create table public.hermes_model_calls'),
      migration.indexOf('comment on table public.hermes_model_calls'),
    );
    expect(calls).not.toMatch(/prompt/i);
    expect(calls).not.toMatch(/\bbody\b/i);
    expect(migration).toContain('function public.hermes_can_see');
    expect(migration).toContain('function public.hermes_purge_raw');
    expect(migration).toContain('function public.family_data_upsert_item');
  });
});

describe('A23 settings are data', () => {
  it('uses the public defaults and changes the decision when the setting changes', () => {
    expect(HERMES_HOUSEHOLD_DEFAULTS).toEqual({
      timezone: null,
      passCadence: 'nightly',
      autonomy: 'safe_auto',
      minorsCloud: 'masked',
      sharedListsFromPrivateSources: false,
      localModelEnabled: false,
      dailyTokenCap: 60000,
    });
    expect(HERMES_MEMBER_DEFAULTS).toMatchObject({
      emailVisibility: 'owner',
      morningPushLocalTime: '06:30',
      privateMode: false,
      onDeviceUnsure: 'cloud',
      rawEmailRetention: 'purge_after_extract',
      ownPageAccess: 'by_role',
    });
    expect(defaultMorningPush('admin')).toBe(true);
    expect(defaultMorningPush('superadmin')).toBe(true);
    expect(defaultMorningPush('child')).toBe(false);
    expect(defaultMorningPush('pet')).toBe(false);
    expect(mayAutoWrite(HERMES_HOUSEHOLD_DEFAULTS)).toBe(true);
    expect(mayAutoWrite({ autonomy: 'ask_first' })).toBe(false);
    expect(mayAutoWrite({ autonomy: 'quiet' })).toBe(false);
    expect(resolveHermesTimezone(null, null)).toBe('UTC');
    expect(resolveHermesTimezone(null, 'Pacific/Honolulu')).toBe('Pacific/Honolulu');
    expect(resolveHermesTimezone('Europe/Paris', 'Pacific/Honolulu')).toBe('Europe/Paris');
    expect(pageOpenForRole('child', 'by_role')).toBe(false);
    expect(pageOpenForRole('child', 'on')).toBe(true);
    expect(pageOpenForRole('admin', 'by_role')).toBe(true);
  });
});
