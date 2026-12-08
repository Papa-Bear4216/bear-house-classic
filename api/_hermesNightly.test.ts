import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  orderHouseholdsForNightlyPass,
  runHermesNightlyPass,
  type NightlyDeps,
} from './_hermesNightly.js';
import type { HermesDigestRow, HermesObservationRow, HermesRunRow } from './_hermesTypes.js';

const root = resolve(import.meta.dirname, '..');

function makeDeps(overrides: Partial<NightlyDeps> = {}) {
  const runs = new Map<string, HermesRunRow>();
  const sources: unknown[] = [];
  const digests: Array<Omit<HermesDigestRow, 'id' | 'created_at'>> = [];

  const deps: NightlyDeps = {
    getSettings: async () => null,
    getMemberSettings: async () => [],
    getMembers: async () => [{ id: 'm-parent-a', name: 'TEST Parent A', role: 'admin' }],
    getRun: async (hh, day) => runs.get(`${hh}:${day}`) ?? null,
    upsertRun: async (row) => {
      const saved: HermesRunRow = {
        ...row,
        id: 'run-1',
        started_at: row.started_at ?? new Date().toISOString(),
      };
      runs.set(`${row.household_id}:${row.local_day}`, saved);
      return saved;
    },
    upsertSource: async (row) => {
      sources.push(row);
      return null;
    },
    upsertDigest: async (row) => {
      digests.push(row);
      return { ...row, id: `dig-${digests.length}`, created_at: new Date().toISOString() };
    },
    plugins: [],
    now: () => Date.parse('2026-12-08T06:00:00Z'),
    ...overrides,
  };

  return { deps, runs, sources, digests };
}

describe('PR 9: Nightly pass (A9, A12, A19)', () => {
  it('A9: running the nightly pass twice for the same day exits early on the 2nd run with 1 hermes_runs row', async () => {
    const poll = vi.fn(async () => []);
    const { deps, runs } = makeDeps({
      plugins: [
        {
          key: 'test_src',
          label: 'TEST Source',
          blurb: 'TEST',
          riskCeiling: 'micro',
          perMember: false,
          poll,
        },
      ],
    });

    const first = await runHermesNightlyPass('hh-1', {}, deps);
    expect(first.status).toBe('ok');
    expect(poll).toHaveBeenCalledTimes(1);
    expect(runs.size).toBe(1);

    const second = await runHermesNightlyPass('hh-1', {}, deps);
    expect(second.status).toBe('skipped');
    expect(second.skippedReason).toBe('already_ran');
    expect(poll).toHaveBeenCalledTimes(1);
    expect(runs.size).toBe(1);
  });

  it('A12: revoked Gmail token sets source needs_reconnect, adds Reconnect email line, and marks run partial', async () => {
    const { deps, sources, digests } = makeDeps({
      plugins: [
        {
          key: 'gmail',
          label: 'Email (Gmail)',
          blurb: 'Gmail',
          riskCeiling: 'standard',
          perMember: true,
          poll: async () => [
            { status: 'needs_reconnect', ownerMemberId: 'm-parent-a', observations: [] },
          ],
        },
      ],
    });

    const res = await runHermesNightlyPass('hh-1', {}, deps);
    expect(res.status).toBe('partial');
    expect(sources).toHaveLength(1);
    expect((sources[0] as { status: string }).status).toBe('needs_reconnect');
    expect(digests).toHaveLength(1);
    expect(digests[0].lines).toEqual([{ kind: 'reconnect', text: 'Reconnect email' }]);
  });

  it('extracts newly ingested observations even when the run is partial', async () => {
    const observation: HermesObservationRow = {
      id: 'obs-1',
      household_id: 'hh-1',
      source_key: 'test_src',
      owner_member_id: 'm-parent-a',
      visibility: 'owner',
      external_id: 'external-1',
      title: 'Soccer practice',
      body: 'Soccer practice is planned for Friday.',
      link: null,
      observed_at: '2026-12-08T05:00:00Z',
      raw_purged_at: null,
      created_at: '2026-12-08T05:00:00Z',
    };
    const callModel = vi.fn(async (prompt: string) => {
      expect(prompt).toContain('OBSERVATION_ID: obs-1');
      return { text: '{"items":[]}', usage: null, tokenSource: 'estimated' as const, status: 'ok' as const };
    });
    const { deps } = makeDeps({
      plugins: [
        {
          key: 'gmail',
          label: 'Email (Gmail)',
          blurb: 'Gmail',
          riskCeiling: 'standard',
          perMember: true,
          poll: async () => [
            { status: 'needs_reconnect', ownerMemberId: 'm-parent-a', observations: [] },
          ],
        },
        {
          key: 'test_src',
          label: 'TEST Source',
          blurb: 'TEST',
          riskCeiling: 'micro',
          perMember: false,
          poll: async () => [{
            status: 'ok',
            ownerMemberId: null,
            observations: [{
              householdId: 'hh-1',
              sourceKey: 'test_src',
              ownerMemberId: 'm-parent-a',
              externalId: 'external-1',
              title: observation.title,
              body: observation.body,
              link: null,
            }],
          }],
        },
      ],
      ingestDeps: {
        insertObservation: async () => ({ row: observation, created: true }),
      },
      extractDeps: {
        purgeRaw: async () => {},
        routerDeps: {
          callModel,
          getDailyTokenUsage: async () => 0,
          getCircuit: async () => null,
          insertModelCall: async () => {},
        },
      },
    });

    const result = await runHermesNightlyPass('hh-1', {}, deps);

    expect(result.status).toBe('partial');
    expect(callModel).toHaveBeenCalledTimes(1);
  });

  it('orders resume_first households first on the next night', () => {
    expect(orderHouseholdsForNightlyPass(['hh-1', 'hh-2', 'hh-3'], ['hh-3'])).toEqual([
      'hh-3',
      'hh-1',
      'hh-2',
    ]);
  });

  it('A19: vercel.json cron list is unchanged (4 crons, no new cron added)', () => {
    const vercel = JSON.parse(readFileSync(resolve(root, 'vercel.json'), 'utf8')) as {
      crons: Array<{ path: string; schedule: string }>;
    };
    expect(vercel.crons).toEqual([
      { path: '/api/health-check', schedule: '0 7 * * *' },
      { path: '/api/preempt-refresh', schedule: '0 4 1 * *' },
      { path: '/api/finance-sync', schedule: '0 6 * * *' },
      { path: '/api/hermes-feedback', schedule: '0 13 * * 0' },
    ]);
  });
});
