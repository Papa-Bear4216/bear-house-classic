import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PGlite } from '@electric-sql/pglite';

const root = resolve(import.meta.dirname, '..');
const read = (file: string) => readFileSync(resolve(root, 'supabase/migrations', file), 'utf8');

const HOUSE_A = '11111111-1111-4111-8111-111111111111';
const HOUSE_B = '22222222-2222-4222-8222-222222222222';
const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SUPER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OUTSIDER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const RUN = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';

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
  grant usage on schema auth to anon, authenticated;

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
  grant select on public.household_members to authenticated;
  create table public.family_data (
    key text not null,
    value jsonb,
    household_id uuid not null references public.households(id) on delete cascade,
    owner_member_id uuid references public.household_members(id) on delete set null,
    updated_at timestamptz not null default now(),
    primary key (key, household_id)
  );
`;

let db: PGlite;

beforeAll(async () => {
  db = new PGlite();
  await db.exec(prelude);
  await db.exec(read('20261208120000_hermes_pickups_phase1.sql'));
  await db.exec(read('20261210190000_hermes_chat_runs.sql'));
  await db.exec(`
    insert into public.households (id, name) values ('${HOUSE_A}', 'A'), ('${HOUSE_B}', 'B');
    insert into public.household_members (id, household_id, auth_user_id, name, role) values
      ('${OWNER}', '${HOUSE_A}', '${OWNER}', 'Owner', 'admin'),
      ('${SUPER}', '${HOUSE_A}', '${SUPER}', 'Super', 'superadmin'),
      ('${OUTSIDER}', '${HOUSE_B}', '${OUTSIDER}', 'Outsider', 'superadmin');
    insert into public.hermes_chat_runs (id, household_id, owner_member_id, goal)
      values ('${RUN}', '${HOUSE_A}', '${OWNER}', 'Plan dinner');
    insert into public.hermes_run_steps (run_id, household_id, owner_member_id, step_index, idempotency_key, status)
      values ('${RUN}', '${HOUSE_A}', '${OWNER}', 0, 'key-0', 'executing');
  `);
}, 60_000);

afterAll(async () => {
  await db?.close();
});

async function asUser<T>(userId: string, sql: string): Promise<T[]> {
  await db.exec(`set role authenticated; select set_config('request.jwt.claim.sub', '${userId}', false);`);
  try {
    return (await db.query<T>(sql)).rows;
  } finally {
    await db.exec('reset role');
  }
}

const countBoth = `
  select (select count(*)::int from public.hermes_chat_runs) as runs,
         (select count(*)::int from public.hermes_run_steps) as steps
`;

describe('Hermes chat-runs migration', () => {
  it('lets the owner read their own run and step', async () => {
    expect(await asUser(OWNER, countBoth)).toEqual([{ runs: 1, steps: 1 }]);
  });

  it('hides an owner-visible run and its steps from a superadmin in the same household', async () => {
    expect(await asUser(SUPER, countBoth)).toEqual([{ runs: 0, steps: 0 }]);
  });

  it('hides the run from another household', async () => {
    expect(await asUser(OUTSIDER, countBoth)).toEqual([{ runs: 0, steps: 0 }]);
  });

  it('does not let a signed-in user write, even to their own rows', async () => {
    await expect(asUser(OWNER, `update public.hermes_chat_runs set status = 'cancelled'`))
      .rejects.toThrow(/permission denied/);
    await expect(asUser(OWNER, `delete from public.hermes_run_steps`))
      .rejects.toThrow(/permission denied/);
  });

  it('rejects a step whose household or owner differs from its run', async () => {
    await expect(db.query(`
      insert into public.hermes_run_steps (run_id, household_id, owner_member_id, step_index, idempotency_key, status)
      values ('${RUN}', '${HOUSE_B}', '${OUTSIDER}', 1, 'key-1', 'executing')
    `)).rejects.toThrow(/foreign key/);
    await expect(db.query(`
      insert into public.hermes_run_steps (run_id, household_id, owner_member_id, step_index, idempotency_key, status)
      values ('${RUN}', '${HOUSE_A}', '${SUPER}', 2, 'key-2', 'executing')
    `)).rejects.toThrow(/foreign key/);
  });

  it('allows an idempotency key once per household', async () => {
    await expect(db.query(`
      insert into public.hermes_run_steps (run_id, household_id, owner_member_id, step_index, idempotency_key, status)
      values ('${RUN}', '${HOUSE_A}', '${OWNER}', 3, 'key-0', 'executing')
    `)).rejects.toThrow(/duplicate key/);
  });

  it('requires a wait reason exactly when a run is waiting', async () => {
    await expect(db.query(`update public.hermes_chat_runs set status = 'waiting'`))
      .rejects.toThrow(/hermes_chat_runs_wait_state/);
  });

  it('requires a completion time exactly when a run is finished', async () => {
    await expect(db.query(`update public.hermes_chat_runs set status = 'completed'`))
      .rejects.toThrow(/hermes_chat_runs_terminal_time/);
  });

  it('has no column for prompt, response, or reasoning text', async () => {
    const { rows } = await db.query<{ column_name: string }>(`
      select column_name from information_schema.columns
      where table_schema = 'public' and table_name in ('hermes_chat_runs', 'hermes_run_steps')
    `);
    expect(rows.length).toBeGreaterThan(0);
    for (const { column_name } of rows) {
      expect(column_name).not.toMatch(/prompt|response|reasoning|chain_of_thought/);
    }
  });
});
