import { describe, expect, it } from 'vitest';
import {
  computeFreshness,
  containsSecret,
  createForgetArtifacts,
  validateEvidence,
  validateFact,
  normalizeClaim,
  matchesForgetRule,
} from './index.js';

const baseEvidence = {
  observation_id: 'obs-test-1',
  external_id: 'ext-test-1',
  quote: 'TEST Bright Smiles: appointment Thursday, December 10 at 3:30 PM',
  link: 'https://mail.google.com/mail/u/0/#inbox/ext-test-1',
};

describe('PR 5: Fact ledger rules (F1-F5, F7)', () => {
  it('F1: rejects a fact without evidence or with quote > 200 bytes', () => {
    const missing = validateFact({
      claim: 'TEST Dentist appointment on Dec 10',
      sourceKey: 'gmail',
      observedAt: '2026-12-08T00:00:00Z',
      evidence: null,
    });
    expect(missing.ok).toBe(false);

    const longQuote = 'x'.repeat(201);
    const overBytes = validateEvidence({ ...baseEvidence, quote: longQuote });
    expect(overBytes.ok).toBe(false);

    // Multibyte UTF-8: 67 * 3 = 201 bytes
    const utf8Over = validateEvidence({ ...baseEvidence, quote: '€'.repeat(67) });
    expect(utf8Over.ok).toBe(false);
  });

  it('F2: rejects multi-line claims and claims over 300 bytes', () => {
    const multiline = validateFact({
      claim: 'TEST Line 1\nTEST Line 2',
      sourceKey: 'house_checks',
      observedAt: '2026-12-08T00:00:00Z',
      evidence: baseEvidence,
    });
    expect(multiline.ok).toBe(false);

    const over300 = validateFact({
      claim: 'a'.repeat(301),
      sourceKey: 'house_checks',
      observedAt: '2026-12-08T00:00:00Z',
      evidence: baseEvidence,
    });
    expect(over300.ok).toBe(false);
  });

  it('F3: rejects secret patterns in claim or quote', () => {
    expect(containsSecret('sk-ant-api03-1234567890abcdef123456').hasSecret).toBe(true);
    expect(containsSecret('password=supersecret123').hasSecret).toBe(true);
    expect(containsSecret('SSN 123-45-6789').hasSecret).toBe(true);

    const rejected = validateFact({
      claim: 'TEST Use key sk-proj-1234567890abcdef123456',
      sourceKey: 'gmail',
      observedAt: '2026-12-08T00:00:00Z',
      evidence: baseEvidence,
    });
    expect(rejected.ok).toBe(false);
  });

  it('F4: computes fresh, stale, and expired statuses', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');
    expect(computeFreshness('2026-12-07T12:00:00Z', now)).toBe('fresh');
    expect(computeFreshness('2026-11-20T12:00:00Z', now)).toBe('stale');
    expect(computeFreshness('2026-09-01T12:00:00Z', now)).toBe('expired');
  });

  it('rejects an unparseable observedAt instead of substituting the current time', () => {
    const result = validateFact({
      claim: 'TEST Dentist appointment on Dec 10',
      sourceKey: 'house_checks',
      observedAt: 'not-a-date',
      evidence: baseEvidence,
    });

    expect(result).toEqual({ ok: false, error: 'observedAt must be a valid date' });
  });

  it('normalizes compatibility forms while preserving Unicode letters and digits', () => {
    expect(normalizeClaim('ＣＡＦÉ 東京 １２!')).toBe('café 東京 12');
    expect(normalizeClaim('بّ')).not.toBe(normalizeClaim('ب'));

    const { rule } = createForgetArtifacts('café 東京', 'm-parent-a');
    expect(matchesForgetRule('ＣＡＦÉ 東京!', [rule])).toBe(true);
    expect(matchesForgetRule('caf 東京', [rule])).toBe(false);
  });

  it('F5: forces email facts to asserted tier even if checked is requested', () => {
    const res = validateFact({
      claim: 'TEST Bright Smiles appointment Dec 10 at 3:30 PM',
      sourceKey: 'gmail',
      sourceType: 'email',
      tier: 'checked',
      observedAt: '2026-12-08T00:00:00Z',
      evidence: baseEvidence,
    });
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.fact.tier).toBe('asserted');
    }
  });

  it('F7: forget leaves a tombstone and a rule that blocks re-adding the claim', () => {
    const { tombstone, rule } = createForgetArtifacts(
      'TEST Soccer practice on Thursday',
      'm-parent-a',
      Date.parse('2026-12-08T00:00:00Z'),
      'user requested',
    );
    expect(tombstone.claim).toBe('TEST Soccer practice on Thursday');
    expect(rule.normalizedPattern).toBe('test soccer practice on thursday');

    const blocked = validateFact(
      {
        claim: '  TEST   Soccer   practice on Thursday! ',
        sourceKey: 'gmail',
        observedAt: '2026-12-08T00:00:00Z',
        evidence: baseEvidence,
      },
      [rule],
    );
    expect(blocked.ok).toBe(false);
  });
});
