import {
  tryCheapModelDetailed,
  type CheapJsonSchema,
  type CheapModelDetailed,
} from '../_cheapModel.js';
import {
  dbGetDailyTokenUsage,
  dbGetHermesCircuit,
  dbInsertHermesModelCall,
  dbUpsertHermesCircuit,
} from '../_hermesDb.js';
import type { HermesCircuitRow } from '../_hermesTypes.js';
import { LANE_CHAINS, type RouteStep, type RouterLane } from './lanes.js';

export const CIRCUIT_OPEN_MS = 30 * 60_000;

export interface RouterDeps {
  callModel?: (prompt: string, opts: { model: string; effort: RouteStep['effort']; maxTokens?: number; jsonSchema?: CheapJsonSchema }) => Promise<CheapModelDetailed>;
  getCircuit?: (householdId: string, scope: string) => Promise<HermesCircuitRow | null>;
  upsertCircuit?: (row: { household_id: string; scope: string; strikes: number; open_until: string | null; last_status: string | null }) => Promise<void>;
  insertModelCall?: (row: {
    household_id: string;
    run_id: string | null;
    lane: string;
    model: string;
    status: string;
    input_tokens: number | null;
    output_tokens: number | null;
    token_source: 'reported' | 'estimated' | null;
  }) => Promise<void>;
  getDailyTokenUsage?: (householdId: string, sinceIso: string) => Promise<number>;
  now?: () => number;
}

export interface RouteCallInput {
  householdId: string;
  runId?: string | null;
  scope?: string;
  lane: RouterLane;
  prompt: string;
  maxTokens?: number;
  jsonSchema?: CheapJsonSchema;
  dailyTokenCap?: number;
  dayStartIso?: string;
}

export interface RouteCallResult {
  status: 'ok' | 'micro' | 'paused' | 'circuit_open' | 'stopped' | 'error';
  text: string | null;
  model: string | null;
  attempts: number;
  strikes: number;
}

export async function routeModelCall(
  input: RouteCallInput,
  deps: RouterDeps = {},
): Promise<RouteCallResult> {
  if (input.lane === 'micro') {
    return { status: 'micro', text: null, model: null, attempts: 0, strikes: 0 };
  }

  const nowMs = (deps.now ?? Date.now)();
  const scope = input.scope ?? 'pass';
  const cap = input.dailyTokenCap ?? 60000;
  const dayStartIso = input.dayStartIso ?? new Date(new Date(nowMs).setUTCHours(0, 0, 0, 0)).toISOString();

  const getUsage = deps.getDailyTokenUsage ?? dbGetDailyTokenUsage;
  const getCircuit = deps.getCircuit ?? dbGetHermesCircuit;
  const upsertCircuit = deps.upsertCircuit ?? dbUpsertHermesCircuit;
  const insertCall = deps.insertModelCall ?? dbInsertHermesModelCall;
  const callModel = deps.callModel ?? ((prompt, opts) =>
    tryCheapModelDetailed(prompt, {
      model: opts.model,
      effort: opts.effort,
      maxTokens: opts.maxTokens,
      jsonSchema: opts.jsonSchema,
    }));

  const usedTokens = await getUsage(input.householdId, dayStartIso);
  if (cap > 0 && usedTokens >= cap) {
    return { status: 'paused', text: null, model: null, attempts: 0, strikes: 0 };
  }

  const circuit = await getCircuit(input.householdId, scope);
  if (circuit?.open_until && Date.parse(circuit.open_until) > nowMs) {
    return { status: 'circuit_open', text: null, model: null, attempts: 0, strikes: circuit.strikes };
  }

  let strikes = circuit?.strikes ?? 0;
  if (strikes >= 2) {
    return { status: 'stopped', text: null, model: null, attempts: 0, strikes };
  }

  let chain = [...LANE_CHAINS[input.lane]];
  // At >=80% of daily cap, drop the expensive step(s) and keep only the cheapest step.
  if (cap > 0 && usedTokens >= cap * 0.8 && chain.length > 1) {
    chain = [chain[0]];
  }

  let attempts = 0;
  const startIndex = Math.min(strikes, Math.max(chain.length - 1, 0));
  for (let i = startIndex; i < chain.length; i++) {
    const step = chain[i];
    attempts++;
    const res = await callModel(input.prompt, {
      model: step.model,
      effort: step.effort,
      maxTokens: input.maxTokens,
      jsonSchema: input.jsonSchema,
    });

    await insertCall({
      household_id: input.householdId,
      run_id: input.runId ?? null,
      lane: input.lane,
      model: step.model,
      status: res.status,
      input_tokens: res.usage?.input ?? null,
      output_tokens: res.usage?.output ?? null,
      token_source: res.tokenSource,
    });

    if (res.status === 'ok' && res.text !== null) {
      if (strikes !== 0 || circuit?.open_until) {
        await upsertCircuit({
          household_id: input.householdId,
          scope,
          strikes: 0,
          open_until: null,
          last_status: 'ok',
        });
      }
      return { status: 'ok', text: res.text, model: step.model, attempts, strikes: 0 };
    }

    if (res.status === 'limit') {
      const openUntil = new Date(nowMs + CIRCUIT_OPEN_MS).toISOString();
      await upsertCircuit({
        household_id: input.householdId,
        scope,
        strikes,
        open_until: openUntil,
        last_status: 'limit',
      });
      return { status: 'circuit_open', text: null, model: step.model, attempts, strikes };
    }

    strikes++;
    await upsertCircuit({
      household_id: input.householdId,
      scope,
      strikes,
      open_until: null,
      last_status: res.status,
    });

    if (strikes >= 2) {
      return { status: 'stopped', text: null, model: step.model, attempts, strikes };
    }
  }

  return { status: 'error', text: null, model: null, attempts, strikes };
}

export * from './lanes.js';
