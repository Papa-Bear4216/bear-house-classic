import type { CheapEffort } from '../_cheapModel.js';

export type RouterLane = 'micro' | 'standard' | 'careful' | 'deep_risky';

export interface RouteStep {
  model: string;
  effort: CheapEffort;
}

export const LANE_CHAINS: Record<RouterLane, readonly RouteStep[]> = {
  micro: [],
  standard: [
    { model: 'anthropic/claude-haiku-5.5', effort: 'low' },
    { model: 'anthropic/claude-haiku-5.5', effort: 'medium' },
  ],
  careful: [
    { model: 'anthropic/claude-haiku-5.5', effort: 'medium' },
    { model: 'anthropic/claude-sonnet-5.5', effort: 'low' },
  ],
  deep_risky: [
    { model: 'anthropic/claude-sonnet-5.5', effort: 'medium' },
  ],
};

const DEEP_RISKY_RE = /\b(wire transfer|ssn|social security|password|legal|court|custody|delete all|purge all)\b/i;
const CAREFUL_RE = /\b(bill|invoice|payment|amount due|pay|bank|transfer|delete|remove|cancel|text|sms|send|email|notify|medical|prescription|diagnosis)\b/i;

export interface LaneClassification {
  lane: RouterLane;
  forceProposal: boolean;
}

export function classifyObservationLane(
  observations: ReadonlyArray<{ sourceKey: string; title?: string | null; body?: string | null }>,
): LaneClassification {
  if (!observations.length) return { lane: 'micro', forceProposal: false };

  const allHouseChecks = observations.every((o) => o.sourceKey === 'house_checks');
  const combinedText = observations.map((o) => `${o.title ?? ''} ${o.body ?? ''}`).join('\n');

  if (DEEP_RISKY_RE.test(combinedText)) {
    return { lane: 'deep_risky', forceProposal: true };
  }
  if (CAREFUL_RE.test(combinedText)) {
    return { lane: 'careful', forceProposal: true };
  }
  if (allHouseChecks) {
    return { lane: 'micro', forceProposal: false };
  }
  return { lane: 'standard', forceProposal: false };
}
