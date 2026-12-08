import { validateEvidence } from './evidence.js';
import { matchesForgetRule } from './forget.js';
import { computeFreshness } from './freshness.js';
import { normalizeClaim, utf8ByteLength } from './normalize.js';
import { containsSecret } from './secrets.js';
import type { FactCandidate, FactTier, ForgetRule, ValidatedFact } from './types.js';

export const MAX_CLAIM_BYTES = 300;

export function resolveFactTier(candidate: Pick<FactCandidate, 'sourceKey' | 'sourceType' | 'tier'>): FactTier {
  if (candidate.sourceKey === 'gmail' || candidate.sourceType === 'email') {
    return 'asserted';
  }
  return candidate.tier ?? 'checked';
}

export function validateFact(
  candidate: FactCandidate,
  existingForgetRules: readonly ForgetRule[] = [],
  now: number = Date.now(),
): { ok: true; fact: ValidatedFact } | { ok: false; error: string } {
  const evidenceCheck = validateEvidence(candidate.evidence);
  if (!evidenceCheck.ok) return evidenceCheck;

  if (typeof candidate.claim !== 'string' || !candidate.claim.trim()) {
    return { ok: false, error: 'claim is required' };
  }
  if (/[\r\n]/.test(candidate.claim)) {
    return { ok: false, error: 'claim must be a single line' };
  }
  const trimmedClaim = candidate.claim.trim();
  if (utf8ByteLength(trimmedClaim) > MAX_CLAIM_BYTES) {
    return { ok: false, error: `claim exceeds ${MAX_CLAIM_BYTES} bytes` };
  }

  const claimSecret = containsSecret(trimmedClaim);
  if (claimSecret.hasSecret) {
    return { ok: false, error: `claim rejected: ${claimSecret.reason}` };
  }
  const quoteSecret = containsSecret(evidenceCheck.evidence.quote);
  if (quoteSecret.hasSecret) {
    return { ok: false, error: `quote rejected: ${quoteSecret.reason}` };
  }

  if (matchesForgetRule(trimmedClaim, existingForgetRules)) {
    return { ok: false, error: 'claim matches a forget rule' };
  }

  const observedTs =
    candidate.observedAt instanceof Date
      ? candidate.observedAt.getTime()
      : new Date(candidate.observedAt).getTime();
  if (!Number.isFinite(observedTs)) {
    return { ok: false, error: 'observedAt must be a valid date' };
  }

  return {
    ok: true,
    fact: {
      claim: trimmedClaim,
      normalizedClaim: normalizeClaim(trimmedClaim),
      tier: resolveFactTier(candidate),
      freshness: computeFreshness(candidate.observedAt, now),
      evidence: evidenceCheck.evidence,
      observedAt: new Date(observedTs).toISOString(),
    },
  };
}

export * from './types.js';
export * from './normalize.js';
export * from './secrets.js';
export * from './freshness.js';
export * from './evidence.js';
export * from './forget.js';
