import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dbUpsertHermesSource } from './_hermesDb';

beforeEach(() => {
  vi.unstubAllGlobals();
  process.env.SUPABASE_SERVICE_KEY = 'test-service-key';
});

const row = { household_id: 'h', source_key: 'gmail', owner_member_id: null, status: 'needs_reconnect' as const };

describe('dbUpsertHermesSource', () => {
  it('writes through the RPC that can target the expression index', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{"id":"s1"}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(dbUpsertHermesSource(row)).resolves.toEqual({ id: 's1' });
    expect(fetchMock.mock.calls[0][0]).toContain('rpc/hermes_upsert_source');
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toMatchObject({
      p_status: 'needs_reconnect', p_label: null, p_risk_ceiling: null,
    });
  });

  it('throws on a failed write', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 500 })));
    await expect(dbUpsertHermesSource(row)).rejects.toThrow('500');
  });
});
