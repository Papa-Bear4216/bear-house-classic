import { describe, expect, it, vi } from 'vitest';
import { classifyObservationLane, routeModelCall, type RouterDeps } from './index.js';
import type { HermesCircuitRow } from '../_hermesTypes.js';

function makeMemoryDeps(overrides: Partial<RouterDeps> = {}) {
  let circuit: HermesCircuitRow | null = null;
  const calls: Array<Record<string, unknown>> = [];
  let dailyUsage = 0;

  const deps: RouterDeps = {
    getCircuit: async () => circuit,
    upsertCircuit: async (row) => {
      circuit = { ...row, updated_at: new Date().toISOString() };
    },
    insertModelCall: async (row) => {
      calls.push(row);
    },
    getDailyTokenUsage: async () => dailyUsage,
    now: () => 1_700_000_000_000,
    ...overrides,
  };

  return {
    deps,
    calls,
    getCircuitState: () => circuit,
    setDailyUsage: (n: number) => {
      dailyUsage = n;
    },
  };
}

describe('PR 6: Router lanes, strikes, circuit breaker, budget, and call ledger (R1-R8)', () => {
  it('R1: rules-only house_checks make zero model calls', async () => {
    const lane = classifyObservationLane([{ sourceKey: 'house_checks', title: 'TEST Milk low' }]);
    expect(lane.lane).toBe('micro');

    const { deps, calls } = makeMemoryDeps();
    const res = await routeModelCall(
      { householdId: 'hh-1', lane: lane.lane, prompt: 'ignored' },
      deps,
    );
    expect(res.status).toBe('micro');
    expect(res.attempts).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('R2 & R8: normal batch goes to Haiku 5.5 low and logs hermes_model_calls with no prompt text', async () => {
    const lane = classifyObservationLane([
      { sourceKey: 'gmail', title: 'TEST Soccer practice', body: 'Practice Thursday at 5 PM' },
    ]);
    expect(lane.lane).toBe('standard');
    expect(lane.forceProposal).toBe(false);

    const { deps, calls } = makeMemoryDeps({
      callModel: vi.fn(async () => ({
        text: '{"items":[]}',
        usage: { input: 120, output: 30 },
        tokenSource: 'reported' as const,
        status: 'ok' as const,
      })),
    });

    const res = await routeModelCall(
      { householdId: 'hh-1', runId: 'run-1', lane: lane.lane, prompt: 'SECRET_PROMPT_TEXT' },
      deps,
    );
    expect(res.status).toBe('ok');
    expect(res.model).toBe('anthropic/claude-haiku-5.5');
    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toHaveProperty('prompt');
    expect(JSON.stringify(calls[0])).not.toContain('SECRET_PROMPT_TEXT');
  });

  it('R3: risky words escalate to careful lane with forceProposal = true', () => {
    const lane = classifyObservationLane([
      { sourceKey: 'gmail', title: 'TEST Electric bill $142.18 due Dec 18' },
    ]);
    expect(lane.lane).toBe('careful');
    expect(lane.forceProposal).toBe(true);
  });

  it('R4 & R5: strike 1 retries one step up, strike 2 stops, and strikes persist across nights', async () => {
    const callModel = vi.fn(async () => ({
      text: null,
      usage: { input: 50, output: 0 },
      tokenSource: 'estimated' as const,
      status: 'timeout' as const,
    }));
    const { deps, getCircuitState } = makeMemoryDeps({ callModel });

    const night1 = await routeModelCall(
      { householdId: 'hh-1', lane: 'standard', prompt: 'p' },
      deps,
    );
    expect(night1.status).toBe('stopped');
    expect(night1.attempts).toBe(2);
    expect(getCircuitState()?.strikes).toBe(2);

    // Next night sees persisted strikes >= 2 and stops without calling the model.
    callModel.mockClear();
    const night2 = await routeModelCall(
      { householdId: 'hh-1', lane: 'standard', prompt: 'p' },
      deps,
    );
    expect(night2.status).toBe('stopped');
    expect(callModel).not.toHaveBeenCalled();
  });

  it('retries the only step after one persisted strike, then stops after the second strike', async () => {
    const callModel = vi.fn(async () => ({
      text: null,
      usage: { input: 50, output: 0 },
      tokenSource: 'estimated' as const,
      status: 'timeout' as const,
    }));
    const { deps, getCircuitState } = makeMemoryDeps({ callModel });

    const first = await routeModelCall(
      { householdId: 'hh-1', lane: 'deep_risky', prompt: 'p' },
      deps,
    );
    expect(first.status).toBe('error');
    expect(first.attempts).toBe(1);
    expect(first.strikes).toBe(1);

    const second = await routeModelCall(
      { householdId: 'hh-1', lane: 'deep_risky', prompt: 'p' },
      deps,
    );
    expect(second.status).toBe('stopped');
    expect(second.attempts).toBe(1);
    expect(second.strikes).toBe(2);
    expect(callModel).toHaveBeenCalledTimes(2);
    expect(getCircuitState()?.strikes).toBe(2);
  });

  it('R6: limit (429) opens circuit breaker for 30 minutes', async () => {
    let now = 1_700_000_000_000;
    const callModel = vi.fn(async () => ({
      text: null,
      usage: null,
      tokenSource: 'estimated' as const,
      status: 'limit' as const,
    }));
    const { deps, getCircuitState } = makeMemoryDeps({ callModel, now: () => now });

    const first = await routeModelCall(
      { householdId: 'hh-1', lane: 'standard', prompt: 'p' },
      deps,
    );
    expect(first.status).toBe('circuit_open');
    expect(Date.parse(getCircuitState()!.open_until!)).toBe(now + 30 * 60_000);

    // 10 minutes later: still open, 0 model calls.
    now += 10 * 60_000;
    callModel.mockClear();
    const blocked = await routeModelCall(
      { householdId: 'hh-1', lane: 'standard', prompt: 'p' },
      deps,
    );
    expect(blocked.status).toBe('circuit_open');
    expect(callModel).not.toHaveBeenCalled();
  });

  it('R7: drops expensive step at 80% of cap and pauses at 100%', async () => {
    const callModel = vi.fn(async () => ({
      text: null,
      usage: { input: 10, output: 0 },
      tokenSource: 'estimated' as const,
      status: 'error' as const,
    }));
    const { deps, setDailyUsage } = makeMemoryDeps({ callModel });

    setDailyUsage(48000); // 80% of 60000
    const at80 = await routeModelCall(
      { householdId: 'hh-1', lane: 'careful', prompt: 'p', dailyTokenCap: 60000 },
      deps,
    );
    // Careful has 2 steps, but at 80% the expensive Sonnet step is dropped -> only 1 attempt.
    expect(at80.attempts).toBe(1);

    setDailyUsage(60000); // 100% of 60000
    callModel.mockClear();
    const at100 = await routeModelCall(
      { householdId: 'hh-1', lane: 'careful', prompt: 'p', dailyTokenCap: 60000 },
      deps,
    );
    expect(at100.status).toBe('paused');
    expect(callModel).not.toHaveBeenCalled();
  });
});
