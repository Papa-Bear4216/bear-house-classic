import { utf8ByteLength } from './normalize.js';
import type { FactEvidence } from './types.js';

export const MAX_QUOTE_BYTES = 200;

export function validateEvidence(
  evidence: FactEvidence | null | undefined,
): { ok: true; evidence: FactEvidence } | { ok: false; error: string } {
  if (!evidence || typeof evidence !== 'object') {
    return { ok: false, error: 'Evidence is required' };
  }
  if (!evidence.observation_id || !evidence.observation_id.trim()) {
    return { ok: false, error: 'evidence.observation_id is required' };
  }
  if (!evidence.external_id || !evidence.external_id.trim()) {
    return { ok: false, error: 'evidence.external_id is required' };
  }
  if (typeof evidence.quote !== 'string' || !evidence.quote.trim()) {
    return { ok: false, error: 'evidence.quote is required' };
  }
  if (utf8ByteLength(evidence.quote) > MAX_QUOTE_BYTES) {
    return { ok: false, error: `evidence.quote exceeds ${MAX_QUOTE_BYTES} bytes` };
  }
  if (evidence.link !== null && evidence.link !== undefined) {
    if (typeof evidence.link !== 'string' || !/^https?:\/\//i.test(evidence.link)) {
      return { ok: false, error: 'evidence.link must be null or an http(s) URL' };
    }
  }
  return {
    ok: true,
    evidence: {
      observation_id: evidence.observation_id.trim(),
      external_id: evidence.external_id.trim(),
      quote: evidence.quote,
      link: evidence.link ?? null,
    },
  };
}
