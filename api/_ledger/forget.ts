import { normalizeClaim } from './normalize.js';
import type { ForgetResult, ForgetRule } from './types.js';

function randomId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createForgetArtifacts(
  claim: string,
  actorMemberId: string,
  now: number = Date.now(),
  reason?: string,
): ForgetResult {
  const iso = new Date(now).toISOString();
  const normalizedClaim = normalizeClaim(claim);
  return {
    tombstone: {
      id: randomId('tomb'),
      claim,
      normalizedClaim,
      forgottenByMemberId: actorMemberId,
      forgottenAt: iso,
      ...(reason ? { reason } : {}),
    },
    rule: {
      id: randomId('frule'),
      normalizedPattern: normalizedClaim,
      createdByMemberId: actorMemberId,
      createdAt: iso,
    },
  };
}

export function matchesForgetRule(candidateClaim: string, rules: readonly ForgetRule[]): boolean {
  const normalized = normalizeClaim(candidateClaim);
  if (!normalized) return false;
  return rules.some((rule) => rule.normalizedPattern && normalized === rule.normalizedPattern);
}
