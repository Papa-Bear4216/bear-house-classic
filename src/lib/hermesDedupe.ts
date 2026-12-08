/** Near-match for household names so "TEST Soccer" is not added twice. */

export function normalizeLabel(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const cur = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(cur[j - 1] + 1, prev[j] + 1, prev[j - 1] + cost);
    }
    for (let j = 0; j < prev.length; j++) prev[j] = cur[j];
  }
  return prev[b.length];
}

export function isNearMatch(a: string, b: string): boolean {
  const x = normalizeLabel(a);
  const y = normalizeLabel(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const shorter = Math.min(x.length, y.length);
  const longer = Math.max(x.length, y.length);
  if (shorter >= 5 && (x.includes(y) || y.includes(x)) && shorter / longer >= 0.72) return true;
  if (shorter < 5 || Math.abs(x.length - y.length) > 1) return false;
  return levenshtein(x, y) <= 1;
}

export function findNearMatch<T>(items: T[], label: string, read: (item: T) => string): T | undefined {
  const wanted = normalizeLabel(label);
  if (!wanted) return undefined;
  return items.find((item) => normalizeLabel(read(item)) === wanted)
    ?? items.find((item) => isNearMatch(read(item), label));
}

/** Fields the caller actually received. Empty values are ignored. */
export function changedFields(
  existing: Record<string, unknown>,
  provided: Record<string, unknown>,
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(provided)) {
    if (value == null || value === '') continue;
    if (existing[key] !== value) patch[key] = value;
  }
  return patch;
}
