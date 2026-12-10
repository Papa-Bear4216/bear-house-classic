/**
 * Server-side Gmail scan for a household member — uses their stored
 * refresh token (api/_gmail.ts), NOT a client-passed access token. Callable
 * from background jobs (api/daily-brain.ts) or Hermes routes without that
 * member's browser being open. Read-only (gmail.readonly scope only).
 *
 * Deliberately narrow: same subject-line query shape as
 * api/gmail-suggestions.ts, but this file has no HTTP handler of its own —
 * it's imported and called directly, same pattern as daily-brain.ts's
 * relationship to finance-sync.ts.
 *
 * PRIVACY BOUNDARY — read this before wiring scanMemberGmail() into anything:
 * Results are PER-MEMBER, not household-shared. household_memory (see
 * _db.ts dbAddHouseholdMemory) and every other household-scoped table is
 * visible to EVERY member's Hermes session. Never write scanMemberGmail()
 * output (subjects, senders, snippets, or anything derived from them) into
 * household_memory or any other household-wide store — that would leak one
 * member's inbox contents to the rest of the family. If a caller needs to
 * surface something to the household (e.g. "a bill is due"), it must first
 * be stripped down to the non-identifying fact itself (amount, due date) —
 * never the source email's subject/sender/snippet — and even then, prefer
 * writing it to the connecting member's own task/reminder rather than a
 * shared table. If genuinely household-wide action is needed, ask the
 * connecting member to confirm first rather than auto-sharing silently.
 */
import { getMemberGmailAccessToken } from './_gmail.js';
import { dbGetMemberGmailToken } from './_db.js';

const GMAIL_QUERIES = [
  'subject:(payment due OR bill due OR invoice OR amount due) newer_than:14d',
  'subject:(appointment OR reminder OR confirmation OR scheduled) newer_than:14d',
];

export interface GmailHit { id: string; subject: string; date: string; from: string; snippet: string; }

export type GmailScanStatus = 'ok' | 'not_connected' | 'needs_reconnect';

export interface GmailScanResult {
  status: GmailScanStatus;
  hits: GmailHit[];
}

/** Gmail also answers 403 when a quota is hit. That grant is still valid. */
async function isQuotaError(res: Response): Promise<boolean> {
  const body = await res.text().catch(() => '');
  return /rateLimitExceeded|dailyLimitExceeded|quotaExceeded/i.test(body);
}

async function fetchGmailMessages(accessToken: string, query: string, maxResults = 5): Promise<{ hits: GmailHit[]; unauthorized: boolean }> {
  const listRes = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=${encodeURIComponent(query)}&maxResults=${maxResults}`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (listRes.status === 401) return { hits: [], unauthorized: true };
  if (listRes.status === 403) return { hits: [], unauthorized: !(await isQuotaError(listRes)) };
  if (!listRes.ok) return { hits: [], unauthorized: false };
  const list = await listRes.json() as any;
  if (!list.messages?.length) return { hits: [], unauthorized: false };

  const messages = await Promise.all(
    list.messages.slice(0, maxResults).map(async (m: { id: string }) => {
      const msgRes = await fetch(
        `https://gmail.googleapis.com/gmail/v1/users/me/messages/${m.id}?format=metadata&metadataHeaders=Subject&metadataHeaders=Date&metadataHeaders=From`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!msgRes.ok) return null;
      const msg = await msgRes.json() as any;
      const hdrs: Record<string, string> = {};
      (msg.payload?.headers || []).forEach((h: { name: string; value: string }) => { hdrs[h.name] = h.value; });
      return { id: m.id, subject: hdrs.Subject || '', date: hdrs.Date || '', from: hdrs.From || '', snippet: msg.snippet || '' };
    })
  );
  return { hits: messages.filter(Boolean) as GmailHit[], unauthorized: false };
}

/**
 * Detailed per-member Gmail scan that distinguishes "never connected" from
 * "grant revoked / needs reconnect" for Hermes Pickups.
 */
export async function scanMemberGmailDetailed(memberId: string): Promise<GmailScanResult> {
  const stored = await dbGetMemberGmailToken(memberId);
  if (!stored) return { status: 'not_connected', hits: [] };

  const accessToken = await getMemberGmailAccessToken(memberId);
  if (!accessToken) return { status: 'needs_reconnect', hits: [] };

  const all: GmailHit[] = [];
  for (const query of GMAIL_QUERIES) {
    const res = await fetchGmailMessages(accessToken, query);
    if (res.unauthorized) return { status: 'needs_reconnect', hits: [] };
    all.push(...res.hits);
  }
  return {
    status: 'ok',
    hits: Array.from(new Map(all.map(h => [h.id, h])).values()),
  };
}

/** Returns recent bill/appointment-shaped emails for this member, or null
 * if they haven't connected Gmail / the grant was revoked. */
export async function scanMemberGmail(memberId: string): Promise<GmailHit[] | null> {
  const result = await scanMemberGmailDetailed(memberId);
  if (result.status !== 'ok') return null;
  return result.hits;
}
