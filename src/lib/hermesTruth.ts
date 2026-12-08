import { isNearMatch } from './hermesDedupe';

export interface ActionOutcome {
  ok: boolean;
  result: string;
  type?: string;
  /** write: a normal save. read: a lookup. report: the result string is already the full accounting. */
  kind?: 'write' | 'read' | 'report';
}

const CLAIM = /(?:✅|✓|✔|\bgot it\b|\bupdated the household\b|\ball set\b|\bi(?:'ve| have)?\s+(?:just\s+)?(?:added|saved|created|updated|scheduled|completed|marked)\b|\b(?:task|chore|item|bill|appointment|event)\s+(?:added|saved|created|updated)\b)/i;
const HONEST_MISS = /\b(did not|didn't|could not|couldn't|cannot|can't|unable|failed|not saved|nothing was|wasn't saved|no open)\b/i;
const LISTING = /\b(task|chore|shopping|grocery|list|appointment|routine|to-?do|need to|still need|you have|open)\b/i;

function sentences(text: string): string[] {
  return text.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
}

export function isUnverifiedClaim(sentence: string): boolean {
  if (HONEST_MISS.test(sentence)) return false;
  return CLAIM.test(sentence);
}

function quotesIn(sentence: string): string[] {
  const found: string[] = [];
  const re = /"([^"]{2,80})"|“([^”]{2,80})”|'([^']{2,80})'/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(sentence))) {
    found.push(match[1] || match[2] || match[3]);
  }
  return found;
}

function quoteIsKnown(quote: string, known: string[]): boolean {
  return known.some((label) => label && isNearMatch(label, quote));
}

/** Drop sentences that name chores or items the household data does not contain. */
export function stripInventedQuotes(text: string, knownLabels: string[]): { text: string; removed: string[] } {
  const removed: string[] = [];
  const kept = sentences(text).filter((sentence) => {
    if (!LISTING.test(sentence)) return true;
    const quotes = quotesIn(sentence);
    if (!quotes.length) return true;
    const unknown = quotes.filter((quote) => !quoteIsKnown(quote, knownLabels));
    if (!unknown.length) return true;
    removed.push(...unknown);
    return false;
  });
  return { text: kept.join(' '), removed };
}

export function stripUnverifiedClaims(text: string): string {
  return sentences(text).filter((sentence) => !isUnverifiedClaim(sentence)).join(' ').trim();
}

export function verifiedSummary(outcomes: ActionOutcome[]): string {
  if (!outcomes.length) return '';
  const lines: string[] = ['Verified:'];
  for (const outcome of outcomes) {
    if (outcome.kind === 'read' || outcome.kind === 'report') {
      lines.push(outcome.result);
      continue;
    }
    lines.push(`${outcome.ok ? 'Saved' : 'Not saved'}: ${outcome.result}`);
  }
  const writes = outcomes.filter((outcome) => outcome.kind !== 'read');
  if (writes.length && writes.every((outcome) => !outcome.ok && outcome.kind !== 'report')) {
    lines.push('Nothing was saved.');
  }
  return lines.join('\n');
}

/**
 * Keep the model's real answer, drop success claims and invented quoted items,
 * then append what the writes actually did.
 */
export function composeHermesReply(
  modelText: string,
  outcomes: ActionOutcome[],
  knownLabels: string[] = [],
): string {
  const savedLabels = outcomes.filter((outcome) => outcome.ok).map((outcome) => outcome.result);
  const known = [...knownLabels, ...savedLabels];
  const invented = stripInventedQuotes(modelText.trim(), known);
  const prose = outcomes.length ? stripUnverifiedClaims(invented.text) : invented.text.trim();
  const summary = verifiedSummary(outcomes);
  if (prose && summary) return `${prose}\n\n${summary}`;
  return prose || summary;
}
