import { afterEach, describe, expect, it, vi } from 'vitest';
import { dbInsertHermesRunStep, dbUpdateHermesChatRun } from './_hermesDb';

const reply = (rows: unknown[]) => new Response(JSON.stringify(rows), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe('Hermes chat-run database helpers', () => {
  it('returns the existing step when the idempotency key is already taken', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([{ id: 'step-old' }]));
    vi.stubGlobal('fetch', fetchMock);

    const result = await dbInsertHermesRunStep({ household_id: 'house-a', idempotency_key: 'key 1' } as never);

    expect(result).toEqual({ row: { id: 'step-old' }, created: false });
    expect(fetchMock.mock.calls[1][0]).toContain('household_id=eq.house-a&idempotency_key=eq.key%201');
  });

  it('scopes a run update to the household, the run, and the expected status', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(reply([]));
    vi.stubGlobal('fetch', fetchMock);

    expect(await dbUpdateHermesChatRun('house-a', 'run-1', { status: 'completed' }, 'active')).toBeNull();
    expect(fetchMock.mock.calls[0][0]).toContain('hermes_chat_runs?household_id=eq.house-a&id=eq.run-1&status=eq.active');
  });
});
