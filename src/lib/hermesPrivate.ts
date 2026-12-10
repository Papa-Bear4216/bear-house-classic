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

/** True if any action in one reply asks for privacy. */
export function hasPrivateRequest(actions: { params?: Record<string, unknown> }[] | undefined): boolean {
  return !!actions?.some((action) => action.params?.private || action.params?.shareWith);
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
