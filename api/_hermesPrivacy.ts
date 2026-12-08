/**
 * Per-item visibility helpers for family_data arrays and activity logs.
 * Owner-only items are hidden from every other member, superadmin included.
 */

export function ownerPrivateKey(baseKey: string, ownerMemberId: string): string {
  return `${baseKey}:owner:${ownerMemberId}`;
}

export function isOwnerPrivateKey(key: string): boolean {
  return key.includes(':owner:');
}

export function filterVisibleFamilyItems<T>(items: T[], viewerMemberId: string | null): T[] {
  if (!Array.isArray(items)) return items;
  return items.filter((item) => {
    if (!item || typeof item !== 'object') return true;
    const row = item as { visibility?: unknown; ownerMemberId?: unknown };
    if (row.visibility !== 'owner') return true;
    if (!viewerMemberId) return false;
    return row.ownerMemberId === viewerMemberId;
  });
}

export function safeActivityText(
  action: { visibility: string; action_type?: string; payload?: Record<string, unknown> },
  verb: string,
): string {
  if (action.visibility === 'owner') {
    return `${verb} a private Hermes pickup`;
  }
  const title = typeof action.payload?.title === 'string' ? action.payload.title : 'Hermes item';
  return `${verb} "${title}"`;
}
