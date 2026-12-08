export const config = { runtime: 'edge' };

import { randomUnit } from '../src/lib/random';
import { dbGet, dbSet, resolveHouseholdIdByWebhookToken } from './_db.js';
import { filterVisibleFamilyItems } from './_hermesPrivacy.js';
import { checkRateLimit } from './_rateLimit.js';
import { parseBody, CalendarSyncBodySchema } from './_schemas.js';
import { json as j, serverError } from './_responseHelpers.js';

import { handleCorsPreflight } from './_cors.js';
import { webhookToken } from './_webhookToken.js';
function uid() {
  return `${Date.now()}-${randomUnit().toString(36).slice(2, 9)}`;
}

// Map Google Calendar event to bear-house appointment
function googleEventToAppointment(event: Record<string, any>, person: string) {
  const start = event.start?.dateTime || event.start?.date;
  return {
    id: `gcal-${event.id}`,
    person,
    type: 'Calendar',
    doctor: event.location || '',
    date: start ? new Date(start).getTime() : null,
    notes: event.description || '',
    title: event.summary || 'Untitled event',
    createdAt: Date.now(),
    source: 'google_calendar',
    gcalId: event.id,
  };
}

async function fetchCalendarEvents(accessToken: string, calendarId = 'primary') {
  const now = new Date().toISOString();
  const future = new Date(Date.now() + 60 * 24 * 60 * 60 * 1000).toISOString(); // 60 days ahead
  const url = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events?timeMin=${now}&timeMax=${future}&singleEvents=true&orderBy=startTime&maxResults=50`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) throw new Error(`Calendar API error: ${res.status}`);
  const data = await res.json();
  return data.items || [];
}

export default async function handler(req: Request): Promise<Response> {
  const preflight = handleCorsPreflight(req);
  if (preflight) return preflight;

  if (req.method === 'GET') return j({ ok: true, message: 'Bear House calendar sync endpoint.' });
  if (req.method !== 'POST') return j({ error: 'Method not allowed' }, 405);

  const rawBody = await req.json().catch(() => ({})) as any;
  const token = webhookToken(req, rawBody?.token, 'calendar-sync');
  const householdId = await resolveHouseholdIdByWebhookToken(token);
  if (!householdId) return j({ error: 'Unauthorized' }, 401);

  const rl = await checkRateLimit(householdId, 'calendar-sync', 20);
  if (!rl.allowed) return j({ error: `Rate limit exceeded, try again in ${rl.retryAfterSeconds}s` }, 429);

  const parsed = parseBody(CalendarSyncBodySchema, rawBody);
  if (!parsed.ok) return j({ error: parsed.error }, 400);
  const { accessToken, person, calendarId } = parsed.data;

  try {
    const events = await fetchCalendarEvents(accessToken, calendarId);
    const existing: any[] = filterVisibleFamilyItems((await dbGet('familyos_appointments', householdId)) || [], null);
    // Replace only THIS person+calendar's previously-synced events — a
    // bare `source !== 'google_calendar'` filter would wipe every other
    // household member's imported calendar on every sync.
    const keep = existing.filter((a: any) => !(a.source === 'google_calendar' && a.person === person && a.calendarId === calendarId));
    const newAppointments = events.map((e: any) => ({ ...googleEventToAppointment(e, person), calendarId }));
    await dbSet('familyos_appointments', householdId, [...newAppointments, ...keep]);
    return j({ ok: true, synced: newAppointments.length });
  } catch (e: any) {
    return serverError(e?.message || 'Sync failed', 'calendar-sync', e);
  }
}
