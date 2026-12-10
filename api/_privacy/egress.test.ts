import { describe, expect, it } from 'vitest';
import {
  isMinorOrClinicalText,
  maskForCloud,
  planPrivacyEgress,
  rehydrateObject,
  verifyQuoteAgainstOriginal,
} from './egress.js';
import { HERMES_HOUSEHOLD_DEFAULTS, HERMES_MEMBER_DEFAULTS } from '../_hermesSettings.js';

const members = [
  { id: 'm-parent-a', name: 'TEST Parent A', role: 'admin' },
  { id: 'm-kid-1', name: 'TEST Kid', role: 'child' },
];

describe('PR 6: Privacy egress & masking (A22, P11)', () => {
  it('A22: masks TEST Kid and school before cloud, rehydrates JSON locally, and checks quote against original', () => {
    const original =
      'TEST Oak Elementary School: TEST Kid has picture day Thursday at 9:00 AM. Contact nurse@example.org or 555-123-4567.';
    expect(isMinorOrClinicalText(original, members)).toBe(true);

    const decision = planPrivacyEgress({
      text: original,
      isMinorOrClinical: true,
      householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, minorsCloud: 'masked' },
      memberSettings: HERMES_MEMBER_DEFAULTS,
      maskContext: {
        members,
        schools: ['TEST Oak Elementary School'],
      },
    });

    expect(decision.mode).toBe('cloud_masked');
    expect(decision.allowCloud).toBe(true);
    expect(decision.textForModel).not.toContain('TEST Kid');
    expect(decision.textForModel).not.toContain('TEST Oak Elementary School');
    expect(decision.textForModel).toContain('[KID_1]');
    expect(decision.textForModel).toContain('[SCHOOL_1]');
    expect(decision.textForModel).toContain('[EMAIL_1]');
    expect(decision.textForModel).toContain('[PHONE_1]');

    const modelJson = {
      title: 'Picture day for [KID_1] at [SCHOOL_1]',
      quote: '[SCHOOL_1]: [KID_1] has picture day Thursday at 9:00 AM.',
    };
    const rehydrated = rehydrateObject(modelJson, decision.session!);
    expect(rehydrated.title).toBe('Picture day for TEST Kid at TEST Oak Elementary School');
    expect(verifyQuoteAgainstOriginal(rehydrated.quote, original)).toBe(true);
  });

  it('keeps listed and pattern-detected school and doctor placeholders unique for rehydration', () => {
    const original =
      'TEST Oak Elementary School and Westwood Elementary School; Dr. TEST Smith and Dr. Jones.';
    const { maskedText, session } = maskForCloud(original, {
      members,
      schools: ['TEST Oak Elementary School'],
      doctors: ['Dr. TEST Smith'],
    });

    expect(maskedText).toContain('[SCHOOL_1]');
    expect(maskedText).toContain('[SCHOOL_2]');
    expect(maskedText).toContain('[DOCTOR_1]');
    expect(maskedText).toContain('[DOCTOR_2]');
    expect(rehydrateObject(maskedText, session)).toBe(original);
  });

  it('P11: minors_cloud local_only and off never send minors text to the cloud', () => {
    const text = 'TEST Kid has a dentist appointment at TEST Bright Smiles.';

    const localOnlyNoModel = planPrivacyEgress({
      text,
      isMinorOrClinical: true,
      householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, minorsCloud: 'local_only', localModelEnabled: false },
      memberSettings: HERMES_MEMBER_DEFAULTS,
      maskContext: { members },
      localModelAvailable: false,
    });
    expect(localOnlyNoModel.allowCloud).toBe(false);

    const localOnlyWithModel = planPrivacyEgress({
      text,
      isMinorOrClinical: true,
      householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, minorsCloud: 'local_only', localModelEnabled: true },
      memberSettings: HERMES_MEMBER_DEFAULTS,
      maskContext: { members },
      localModelAvailable: true,
    });
    expect(localOnlyWithModel.allowCloud).toBe(false);
    expect(localOnlyWithModel.allowLocal).toBe(true);
    expect(localOnlyWithModel.mode).toBe('local_only');

    const off = planPrivacyEgress({
      text,
      isMinorOrClinical: true,
      householdSettings: { ...HERMES_HOUSEHOLD_DEFAULTS, minorsCloud: 'off' },
      memberSettings: HERMES_MEMBER_DEFAULTS,
      maskContext: { members },
    });
    expect(off.allowCloud).toBe(false);
    expect(off.allowLocal).toBe(false);
    expect(off.mode).toBe('blocked_off');

    // Direct maskForCloud also masks doctors, addresses, DOBs, and IDs.
    const clinical = 'Dr. TEST Smith at 123 Main St, DOB: 2018-05-01, ID 123-45-6789';
    const { maskedText } = maskForCloud(clinical, { members, doctors: ['Dr. TEST Smith'] });
    expect(maskedText).toContain('[DOCTOR_1]');
    expect(maskedText).toContain('[ADDRESS_1]');
    expect(maskedText).toContain('[DOB_1]');
    expect(maskedText).toContain('[ID_1]');
  });
});

describe('street address masking', () => {
  it.each(['123 Main St', '4 N. Oak Ridge Drive', '55555 Martin Luther King Jr Blvd', '9 Elm  Court.'])(
    'masks %s',
    (address) => {
      const { maskedText } = maskForCloud(`Meet at ${address} today`, { members: [] });
      expect(maskedText).toContain('[ADDRESS_1]');
    },
  );

  it('stays fast on a long run of words that never ends in a street suffix', () => {
    const start = performance.now();
    maskForCloud(`1 ${'a '.repeat(20_000)}`, { members: [] });
    expect(performance.now() - start).toBeLessThan(1000);
  });
});

describe('long street names', () => {
  it.each(['1200 N W Dr Martin Luther King Jr Blvd', '3 at the office on 1500 St James Avenue'])(
    'masks through the last street suffix in %s',
    (input) => {
      const { maskedText } = maskForCloud(`Appt at ${input}`, { members: [] });
      expect(maskedText).toBe('Appt at [ADDRESS_1]');
    },
  );
});
