import type { HermesHouseholdSettings, HermesMemberSettings } from '../_hermesSettings.js';

export interface MaskMember {
  id: string;
  name: string;
  role: string;
}

export interface MaskContext {
  members: MaskMember[];
  schools?: string[];
  doctors?: string[];
}

export interface MaskSession {
  placeholderToOriginal: Map<string, string>;
}

const SCHOOL_RE = /\b(school|teacher|classroom|homework|iep|principal|academy|elementary|middle school|high school|preschool|kindergarten)\b/i;
const CLINICAL_RE = /\b(doctor|dr\.|clinic|dentist|pediatric|therapy|therapist|prescription|diagnosis|rx|hospital|medical|orthodontist|bright smiles)\b/i;

export function isMinorOrClinicalText(text: string, members: readonly MaskMember[]): boolean {
  if (!text) return false;
  if (SCHOOL_RE.test(text) || CLINICAL_RE.test(text)) return true;
  const lower = text.toLowerCase();
  return members.some((m) => m.role === 'child' && m.name && lower.includes(m.name.toLowerCase()));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function nextPlaceholder(prefix: string, map: Map<string, string>): string {
  let n = 1;
  for (const key of map.keys()) if (key.startsWith(`[${prefix}_`)) n++;
  return `[${prefix}_${n}]`;
}

function replaceAllLiterals(
  text: string,
  candidates: readonly string[],
  prefix: string,
  map: Map<string, string>,
): string {
  let out = text;
  const sorted = [...new Set(candidates.filter((c) => c && c.trim().length > 0))].sort(
    (a, b) => b.length - a.length,
  );
  for (const original of sorted) {
    const re = new RegExp(escapeRegExp(original), 'gi');
    if (re.test(out)) {
      const placeholder = nextPlaceholder(prefix, map);
      map.set(placeholder, original);
      out = out.replace(re, placeholder);
    }
  }
  return out;
}

function replacePattern(
  text: string,
  re: RegExp,
  prefix: string,
  map: Map<string, string>,
): string {
  const seen = new Map<string, string>();
  return text.replace(re, (match) => {
    const existing = seen.get(match);
    if (existing) return existing;
    const placeholder = nextPlaceholder(prefix, map);
    seen.set(match, placeholder);
    map.set(placeholder, match);
    return placeholder;
  });
}

/**
 * Replace member names, schools, doctors, emails, phones, addresses, IDs, and
 * birth dates with placeholders. The map stays in memory only.
 */
export function maskForCloud(
  text: string,
  context: MaskContext,
): { maskedText: string; session: MaskSession } {
  const map = new Map<string, string>();
  let out = text;

  const kids = context.members.filter((m) => m.role === 'child').map((m) => m.name);
  const adults = context.members.filter((m) => m.role !== 'child').map((m) => m.name);

  out = replaceAllLiterals(out, kids, 'KID', map);
  out = replaceAllLiterals(out, adults, 'MEMBER', map);
  out = replaceAllLiterals(out, context.schools ?? [], 'SCHOOL', map);
  out = replaceAllLiterals(out, context.doctors ?? [], 'DOCTOR', map);

  // Also catch common "X Elementary/Middle/High School" or "Dr. X" phrases not explicitly listed.
  out = replacePattern(
    out,
    /\b(?:TEST\s+)?[A-Z][A-Za-z0-9'&-]+(?:\s+[A-Z][A-Za-z0-9'&-]+){0,2}\s+(?:Elementary|Middle|High)\s+School\b/g,
    'SCHOOL',
    map,
  );
  out = replacePattern(
    out,
    /\bDr\.\s+[A-Z][A-Za-z'-]+(?:\s+[A-Z][A-Za-z'-]+)?\b/g,
    'DOCTOR',
    map,
  );

  // Emails, phones, street addresses, IDs/SSNs, birth dates.
  out = replacePattern(out, /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, 'EMAIL', map);
  out = replacePattern(out, /(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]?\d{3}[-.\s]?\d{4}\b/g, 'PHONE', map);
  out = replacePattern(
    out,
    // Words and the gaps between them use disjoint character classes, so this cannot backtrack badly.
    /\b\d{1,5}\s+(?:[A-Za-z0-9.]{1,30}\s+){1,15}(?:St|Street|Ave|Avenue|Rd|Road|Ln|Lane|Dr|Drive|Blvd|Way|Ct|Court)\b\.?/gi,
    'ADDRESS',
    map,
  );
  out = replacePattern(out, /\b\d{3}-\d{2}-\d{4}\b/g, 'ID', map);
  out = replacePattern(
    out,
    /\b(?:DOB|Birth\s*Date|Born)\s*[:=]?\s*(?:\d{1,2}\/\d{1,2}\/\d{2,4}|\d{4}-\d{2}-\d{2})\b/gi,
    'DOB',
    map,
  );

  return { maskedText: out, session: { placeholderToOriginal: map } };
}

export function rehydrateText(text: string, session: MaskSession): string {
  let out = text;
  for (const [placeholder, original] of session.placeholderToOriginal.entries()) {
    out = out.split(placeholder).join(original);
  }
  return out;
}

export function rehydrateObject<T>(value: T, session: MaskSession): T {
  if (typeof value === 'string') {
    return rehydrateText(value, session) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => rehydrateObject(item, session)) as unknown as T;
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = rehydrateObject(v, session);
    }
    return out as T;
  }
  return value;
}

export function verifyQuoteAgainstOriginal(quote: string, originalText: string): boolean {
  if (!quote || !originalText) return false;
  return originalText.includes(quote);
}

export type EgressDecision =
  | { mode: 'cloud_direct'; allowCloud: true; allowLocal: false; textForModel: string; session: null }
  | { mode: 'cloud_masked'; allowCloud: true; allowLocal: false; textForModel: string; session: MaskSession }
  | { mode: 'local_only'; allowCloud: false; allowLocal: true; textForModel: string; session: null }
  | { mode: 'blocked_off'; allowCloud: false; allowLocal: false; textForModel: null; session: null };

export function planPrivacyEgress(input: {
  text: string;
  isMinorOrClinical: boolean;
  householdSettings: Pick<HermesHouseholdSettings, 'minorsCloud' | 'localModelEnabled'>;
  memberSettings: Pick<HermesMemberSettings, 'onDeviceUnsure'>;
  maskContext: MaskContext;
  localModelAvailable?: boolean;
}): EgressDecision {
  const { text, isMinorOrClinical, householdSettings, memberSettings, maskContext, localModelAvailable } = input;

  if (isMinorOrClinical) {
    if (householdSettings.minorsCloud === 'off') {
      return { mode: 'blocked_off', allowCloud: false, allowLocal: false, textForModel: null, session: null };
    }
    if (householdSettings.minorsCloud === 'local_only') {
      if (householdSettings.localModelEnabled && localModelAvailable) {
        return { mode: 'local_only', allowCloud: false, allowLocal: true, textForModel: text, session: null };
      }
      return { mode: 'blocked_off', allowCloud: false, allowLocal: false, textForModel: null, session: null };
    }
    const { maskedText, session } = maskForCloud(text, maskContext);
    return { mode: 'cloud_masked', allowCloud: true, allowLocal: false, textForModel: maskedText, session };
  }

  if (householdSettings.localModelEnabled && localModelAvailable) {
    return { mode: 'local_only', allowCloud: false, allowLocal: true, textForModel: text, session: null };
  }
  if (memberSettings.onDeviceUnsure === 'never' || memberSettings.onDeviceUnsure === 'ask') {
    if (householdSettings.localModelEnabled) {
      return { mode: 'blocked_off', allowCloud: false, allowLocal: false, textForModel: null, session: null };
    }
  }
  return { mode: 'cloud_direct', allowCloud: true, allowLocal: false, textForModel: text, session: null };
}
