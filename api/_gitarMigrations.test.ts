import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';

const migration = (name: string) =>
  readFileSync(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');

const roles = 'create role anon; create role authenticated; create role service_role;';

describe('rate limit and source upsert functions', () => {
  it('counts hits atomically and resets an expired window', async () => {
    const db = new PGlite();
    await db.exec(roles);
    await db.exec(migration('20261209120000_create_ip_rate_limits.sql'));
    await db.exec(migration('20261210000000_hit_ip_rate_limit.sql'));
    const hit = async (now: number) => {
      const res = await db.query<{ count: number; window_start: number }>(
        `select count, window_start::int as window_start from public.hit_ip_rate_limit('b', $1, $2, 1000)`,
        ['a'.repeat(64), now],
      );
      return res.rows[0];
    };
    expect(await hit(100)).toEqual({ count: 1, window_start: 100 });
    expect(await hit(500)).toEqual({ count: 2, window_start: 100 });
    expect(await hit(1100)).toEqual({ count: 1, window_start: 1100 });
    await db.close();
  }, 30_000);

  it('updates the same source on a second write, including a null owner', async () => {
    const db = new PGlite();
    await db.exec(roles);
    await db.exec(`
      create table public.hermes_sources (
        id uuid primary key default gen_random_uuid(),
        household_id uuid not null,
        source_key text not null,
        owner_member_id uuid,
        status text not null default 'ok',
        label text,
        blurb text,
        risk_ceiling text not null default 'standard',
        updated_at timestamptz not null default now()
      );
      create unique index hermes_sources_identity_idx on public.hermes_sources
        (household_id, source_key, coalesce(owner_member_id, '00000000-0000-0000-0000-000000000000'::uuid));
    `);
    await db.exec(migration('20261210000100_hermes_source_upsert.sql'));
    const house = '11111111-1111-1111-1111-111111111111';
    const upsert = (status: string, label: string | null) =>
      db.query(`select * from public.hermes_upsert_source($1, 'gmail', null, $2, $3, null, null)`, [house, status, label]);
    await upsert('ok', 'Email');
    await upsert('needs_reconnect', null);
    const { rows } = await db.query('select status, label, risk_ceiling from public.hermes_sources');
    expect(rows).toEqual([{ status: 'needs_reconnect', label: 'Email', risk_ceiling: 'standard' }]);
    await db.close();
  }, 30_000);
});
