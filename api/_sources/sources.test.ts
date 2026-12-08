import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import {
  SOURCE_PLUGINS,
  ingestObservation,
  listSourceDescriptors,
  type SourcePlugin,
} from './index.js';
import type { HermesObservationRow } from '../_hermesTypes.js';

vi.mock('../_db.js', () => ({
  resolveCallerMember: vi.fn(async () => ({
    householdId: 'hh-test-1',
    memberId: 'm-parent-a',
    role: 'admin',
    canControlDevices: true,
  })),
  dbGetMemberGmailToken: vi.fn(async () => null),
  supabaseRestUrl: (p: string) => `https://example.invalid/rest/v1/${p}`,
  supabaseServiceHeaders: () => ({}),
}));

vi.mock('../_rateLimit.js', () => ({
  checkRateLimit: vi.fn(async () => ({ allowed: true, retryAfterSeconds: 0 })),
}));

const root = resolve(import.meta.dirname, '../..');
const migration = readFileSync(resolve(root, 'supabase/migrations/20261208120000_hermes_pickups_phase1.sql'), 'utf8');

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

describe('PR 4: Sources registry & ingestion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('A2: adding a fake source plugin to SOURCE_PLUGINS exposes it in GET /api/hermes-sources', async () => {
    const testEcho: SourcePlugin = {
      key: 'testEcho',
      label: 'TEST Echo',
      blurb: 'Echoes TEST fixtures.',
      riskCeiling: 'micro',
      perMember: false,
      poll: async () => [],
    };

    SOURCE_PLUGINS.push(testEcho);
    try {
      const { default: handler } = await import('../hermes-sources.js');
      const req = new Request('https://example.test/api/hermes-sources', {
        method: 'GET',
        headers: { Authorization: 'Bearer test-token' },
      });
      const res = await handler(req);
      expect(res.status).toBe(200);
      const body = (await res.json()) as { sources: ReturnType<typeof listSourceDescriptors> };
      const echo = body.sources.find((s) => s.key === 'testEcho');
      expect(echo).toEqual({
        key: 'testEcho',
        label: 'TEST Echo',
        blurb: 'Echoes TEST fixtures.',
        riskCeiling: 'micro',
        perMember: false,
      });
    } finally {
      SOURCE_PLUGINS.pop();
    }
  });

  it('A3: ingesting the same Gmail fixture twice gives 1 hermes_observations row with owner visibility by default', async () => {
    const db = new PGlite();
    await db.exec(prelude);
    await db.exec(migration);

    const hhRes = await db.query<{ id: string }>(
      `insert into public.households (name) values ('TEST Household') returning id`,
    );
    const householdId = hhRes.rows[0].id;
    const memberRes = await db.query<{ id: string }>(
      `insert into public.household_members (household_id, name, role) values ($1, 'TEST Parent A', 'admin') returning id`,
      [householdId],
    );
    const parentAId = memberRes.rows[0].id;

    const insertIntoPglite = async (input: {
      household_id: string;
      source_key: string;
      owner_member_id: string;
      visibility: 'owner' | 'household' | 'parents';
      external_id: string;
      title: string | null;
      body: string | null;
      link: string | null;
      observed_at?: string;
    }): Promise<{ row: HermesObservationRow; created: boolean }> => {
      const res = await db.query<HermesObservationRow>(
        `insert into public.hermes_observations
          (household_id, source_key, owner_member_id, visibility, external_id, title, body, link)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (household_id, source_key, owner_member_id, external_id) do nothing
         returning *`,
        [
          input.household_id,
          input.source_key,
          input.owner_member_id,
          input.visibility,
          input.external_id,
          input.title,
          input.body,
          input.link,
        ],
      );
      if (res.rows[0]) return { row: res.rows[0], created: true };
      const existing = await db.query<HermesObservationRow>(
        `select * from public.hermes_observations
         where household_id = $1 and source_key = $2 and owner_member_id = $3 and external_id = $4`,
        [input.household_id, input.source_key, input.owner_member_id, input.external_id],
      );
      return { row: existing.rows[0], created: false };
    };

    const fixture = {
      householdId,
      sourceKey: 'gmail',
      ownerMemberId: parentAId,
      externalId: 'gmail-msg-test-1',
      title: 'TEST Bright Smiles',
      body: 'TEST Bright Smiles: appointment Thursday, December 10 at 3:30 PM',
      link: 'https://mail.google.com/mail/u/0/#inbox/gmail-msg-test-1',
      sourceType: 'email' as const,
    };

    const first = await ingestObservation(fixture, {
      insertObservation: insertIntoPglite,
      getMemberEmailVisibility: async () => 'owner',
    });
    const second = await ingestObservation(fixture, {
      insertObservation: insertIntoPglite,
      getMemberEmailVisibility: async () => 'owner',
    });

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(first.id).toBe(second.id);
    expect(first.visibility).toBe('owner');

    const countRes = await db.query<{ n: number }>(
      `select count(*)::int as n from public.hermes_observations where household_id = $1`,
      [householdId],
    );
    expect(countRes.rows[0].n).toBe(1);

    await db.close();
  });
});
