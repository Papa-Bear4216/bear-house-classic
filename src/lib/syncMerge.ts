/**
 * Three-way merge for family_data values that are arrays of id-bearing
 * records. Used when a whole-array push loses compare-and-set (409): the
 * last pulled array is the base, the queued edit is local, and the 409 body
 * is the server. Non-array keys never reach this.
 */

export const MERGEABLE_ARRAY_KEYS = new Set([
  'household_tasks',
  'familyos_shopping',
  'familyos_bills',
  'familyos_appointments',
  'familyos_meals',
  'familyos_pantry',
  'familyos_cars',
]);

export interface SyncMergeConflict {
  itemId: string;
  local: unknown;
  server: unknown;
}

function itemId(item: unknown): string | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const id = (item as { id?: unknown }).id;
  if (typeof id === 'string' && id.trim()) return id;
  if (typeof id === 'number' && Number.isFinite(id)) return String(id);
  return null;
}

export function isIdBearingArray(value: unknown): value is unknown[] {
  return Array.isArray(value) && value.every((item) => itemId(item) !== null);
}

function indexById(items: unknown[]): Map<string, unknown> {
  const map = new Map<string, unknown>();
  for (const item of items) {
    const id = itemId(item);
    if (id && !map.has(id)) map.set(id, item);
  }
  return map;
}

function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    return `{${Object.keys(obj).sort((a, b) => a.localeCompare(b)).map((key) => `${JSON.stringify(key)}:${canonical(obj[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function same(a: unknown, b: unknown): boolean {
  return canonical(a) === canonical(b);
}

/** Epoch milliseconds, when the item carries updatedAt / updated_at. */
function itemTime(item: unknown): number | null {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
  const raw = (item as { updatedAt?: unknown; updated_at?: unknown }).updatedAt
    ?? (item as { updated_at?: unknown }).updated_at;
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

/**
 * Merge rules:
 * - Changed only locally → local wins (including a local add).
 * - Changed only on the server → server wins (including a server add).
 * - Changed on both, and both items have updatedAt → the newer one wins.
 * - Changed on both otherwise → server wins, and the local copy is returned
 *   as a conflict for a review note.
 * - Deleted locally → stays deleted unless the server copy differs from base.
 * - Identical on both sides → kept once (no conflict), so a retry is stable.
 */
export function mergeIdArrays(
  base: unknown[],
  local: unknown[],
  server: unknown[],
): { merged: unknown[]; conflicts: SyncMergeConflict[] } {
  const baseMap = indexById(base);
  const localMap = indexById(local);
  const serverMap = indexById(server);
  const conflicts: SyncMergeConflict[] = [];
  const merged: unknown[] = [];
  const placed = new Set<string>();

  const consider = (id: string) => {
    if (placed.has(id)) return;
    placed.add(id);
    const b = baseMap.get(id);
    const l = localMap.get(id);
    const s = serverMap.get(id);
    const inB = b !== undefined;
    const inL = l !== undefined;
    const inS = s !== undefined;

    if (inL && inS && same(l, s)) {
      merged.push(s);
      return;
    }

    if (!inL && inB) {
      // Deleted locally. A server edit after the base snapshot keeps the
      // server copy; an unchanged (or also-deleted) item stays deleted.
      if (inS && !same(b, s)) merged.push(s);
      return;
    }

    if (!inS && inB) {
      // Deleted on the server. A local edit is a both-sides change with no
      // server timestamp to compare, so the deletion stands and the local
      // copy is kept for review.
      if (inL && !same(b, l)) conflicts.push({ itemId: id, local: l, server: null });
      return;
    }

    if (inL && !inS) {
      merged.push(l);
      return;
    }
    if (inS && !inL) {
      merged.push(s);
      return;
    }
    if (!inL || !inS) return;

    const localChanged = !inB || !same(b, l);
    const serverChanged = !inB || !same(b, s);
    if (localChanged && !serverChanged) {
      merged.push(l);
      return;
    }
    if (serverChanged && !localChanged) {
      merged.push(s);
      return;
    }
    if (!localChanged && !serverChanged) {
      merged.push(s);
      return;
    }

    const localTime = itemTime(l);
    const serverTime = itemTime(s);
    if (localTime !== null && serverTime !== null && localTime !== serverTime) {
      merged.push(localTime > serverTime ? l : s);
      return;
    }
    merged.push(s);
    conflicts.push({ itemId: id, local: l, server: s });
  };

  for (const id of serverMap.keys()) consider(id);
  for (const id of localMap.keys()) consider(id);
  for (const id of baseMap.keys()) consider(id);

  return { merged, conflicts };
}
