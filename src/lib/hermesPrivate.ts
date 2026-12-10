/**
 * Browser side of private Hermes items (api/hermes-private.ts).
 * They live in `<list>:owner:<memberId>` rows, never in the shared lists.
 */
import { apiUrl } from './api';
import { getAccessToken } from './householdAuth';
import { loadJSON } from './familyos';

export const PRIVATE_TOOLS = new Set(['addTask', 'addShopping', 'addAppointment', 'addPromise', 'logEmotion']);

export const PRIVATE_LISTS = [
  { list: 'household_tasks', label: 'Task', canFinish: true },
  { list: 'familyos_shopping', label: 'Shopping', canFinish: true },
  { list: 'familyos_appointments', label: 'Appointment', canFinish: false },
  { list: 'family_promises', label: 'Promise', canFinish: true },
  { list: 'emotion_logs', label: 'Mood', canFinish: false },
];

export const PRIVATE_CHANGED_EVENT = 'hermes-private-changed';

// A backstop for when the AI forgets to mark the item. Kept narrow so that
// "private lesson" or "split chores between me and Sam" still save normally.
const PRIVACY_ASK = new RegExp([
  /\bprivately\b/,
  /\bkeep\s+(?:it|this|that|these|those|them)\b[^.?!\n]{0,30}\b(?:private|secret)\b/,
  /\bkeep\b[^.?!\n]{0,40}\b(?:private|secret)(?=\s*(?:[.,;:!?]|$))/,
  /\bmake\s+(?:it|this|that|these|those|them)\s+private\b/,
  /\bprivate\s+(?:task|reminder|note|item|appointment|promise)\b/,
  /\b(?:just|only)\s+for\s+me\b/,
  /\b(?:keep|just)\b[^.?!\n]{0,30}\bbetween\s+(?:us|me\s+and|you\s+and\s+me)\b/,
  /\bonly\s+(?:i|me)\s+(?:can\s+|should\s+)?see\b/,
  /\b(?:don['’]?t|do not)\s+(?:tell|show)\s+(?:anyone|anybody|the family|the kids)\b/,
].map((pattern) => pattern.source).join('|'), 'i');

/** True if the person asked for privacy, or any action in the reply is marked private. */
export function hasPrivateRequest(actions: { params?: Record<string, unknown> }[] | undefined, userText = ''): boolean {
  return PRIVACY_ASK.test(userText) || !!actions?.some((action) => action.params?.private || action.params?.shareWith);
}

export interface PrivateResult {
  ok: boolean;
  error?: string;
  /** The item may or may not have been saved. */
  uncertain?: boolean;
  sharedWith?: string | null;
}

export interface PrivateItem {
  id: string;
  text?: string;
  title?: string;
  name?: string;
  feeling?: string;
  date?: string | null;
  completed?: boolean;
  deletedAt?: number;
  sharedByName?: string;
  sharedWithName?: string;
  ownerMemberId?: string;
  sharedBy?: string;
}

const UNSURE = 'Could not reach the server. Check your private list before trying again.';

async function send(body: unknown): Promise<PrivateResult> {
  try {
    const token = await getAccessToken();
    const res = await fetch(apiUrl('/api/hermes-private'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      // Only an error message from our own route says for sure what happened.
      const error = typeof data?.error === 'string' ? data.error : '';
      return error && !data.uncertain ? { ok: false, error } : { ok: false, uncertain: true, error: error || UNSURE };
    }
    // Local cache only. saveJSON would try to push these, and the server
    // refuses client writes to private rows.
    for (const [key, rows] of Object.entries(data.lists ?? {})) localStorage.setItem(key, JSON.stringify(rows));
    globalThis.window?.dispatchEvent(new Event(PRIVATE_CHANGED_EVENT));
    return { ok: true, sharedWith: data.sharedWith };
  } catch {
    // The request may have reached the server before the connection dropped.
    return { ok: false, uncertain: true, error: UNSURE };
  }
}

export function addPrivate(tool: string, params: Record<string, unknown>): Promise<PrivateResult> {
  return send({ op: 'add', tool, params });
}

export function changePrivate(op: 'complete' | 'delete', list: string, itemId: string): Promise<PrivateResult> {
  return send({ op, list, itemId });
}

export function loadPrivateItems(memberId: string) {
  return PRIVATE_LISTS.flatMap((kind) =>
    loadJSON<PrivateItem[]>(`${kind.list}:owner:${memberId}`, [])
      .filter((item) => !item.deletedAt)
      .map((item) => ({ ...kind, item })),
  );
}
