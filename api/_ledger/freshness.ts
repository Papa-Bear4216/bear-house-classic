import type { FreshnessStatus } from './types.js';

export interface FreshnessOptions {
  staleAfterDays?: number;
  expireAfterDays?: number;
}

const DAY_MS = 86_400_000;

export function computeFreshness(
  observedAt: string | number | Date,
  now: number = Date.now(),
  options: FreshnessOptions = {},
): FreshnessStatus {
  const staleAfterDays = options.staleAfterDays ?? 14;
  const expireAfterDays = options.expireAfterDays ?? 60;
  const ts = observedAt instanceof Date ? observedAt.getTime() : new Date(observedAt).getTime();
  if (!Number.isFinite(ts)) return 'expired';
  const ageDays = (now - ts) / DAY_MS;
  if (ageDays >= expireAfterDays) return 'expired';
  if (ageDays >= staleAfterDays) return 'stale';
  return 'fresh';
}
