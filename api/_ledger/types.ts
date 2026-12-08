export type FactTier = 'checked' | 'asserted';
export type FreshnessStatus = 'fresh' | 'stale' | 'expired';

export interface FactEvidence {
  observation_id: string;
  external_id: string;
  quote: string;
  link: string | null;
}

export interface FactCandidate {
  claim: string;
  sourceKey: string;
  sourceType?: 'email' | 'house_checks' | 'other';
  tier?: FactTier;
  observedAt: string | number | Date;
  evidence?: FactEvidence | null;
}

export interface ValidatedFact {
  claim: string;
  normalizedClaim: string;
  tier: FactTier;
  freshness: FreshnessStatus;
  evidence: FactEvidence;
  observedAt: string;
}

export interface ForgetTombstone {
  id: string;
  claim: string;
  normalizedClaim: string;
  forgottenByMemberId: string;
  forgottenAt: string;
  reason?: string;
}

export interface ForgetRule {
  id: string;
  normalizedPattern: string;
  createdByMemberId: string;
  createdAt: string;
}

export interface ForgetResult {
  tombstone: ForgetTombstone;
  rule: ForgetRule;
}
