// Real Supabase fixture helpers. No mocks, no stubs: every call below hits the
// real Supabase project (auth admin + PostgREST with the service key) and the
// deployed /api backend. Fixture data is created only for the test run and
// deleted in teardown — never touches the user's real household.
// Credentials come from E2E_* env vars (CI secrets) or, locally, the repo's
// .env.local. Values are never logged.
// Transport is curl (subprocess, no shell): Playwright's APIRequestContext
// proved flaky through this VM's egress proxy (socket hang-ups) and prints
// request headers into failure logs/traces. curl is reliable here and its
// arguments are never printed.
import { readFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { Page } from '@playwright/test';

const execFileAsync = promisify(execFile);

export const API_BASE = process.env.E2E_API_BASE_URL || 'https://www.hotmessexpress.lol';

function readLocalEnv(): Record<string, string> {
  try {
    const out: Record<string, string> = {};
    for (const line of readFileSync('.env.local', 'utf8').split('\n')) {
      const t = line.trim();
      if (!t || t.startsWith('#') || !t.includes('=')) continue;
      const i = t.indexOf('=');
      out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
    }
    return out;
  } catch {
    return {};
  }
}

const localEnv = readLocalEnv();
export const SB_URL = process.env.E2E_SUPABASE_URL || localEnv.VITE_SUPABASE_URL || '';
export const SB_ANON = process.env.E2E_SUPABASE_ANON_KEY || localEnv.VITE_SUPABASE_ANON_KEY || '';
export const SB_SERVICE = process.env.E2E_SUPABASE_SERVICE_KEY || localEnv.SUPABASE_SERVICE_KEY || '';
export const WRITE_SECRET = process.env.E2E_DATA_WRITE_SECRET || localEnv.VITE_DATA_WRITE_SECRET || '';
export const SB_REF = SB_URL ? new URL(SB_URL).hostname.split('.')[0] : '';

export function envReady(): boolean {
  return Boolean(SB_URL && SB_ANON && SB_SERVICE);
}

async function curlJson(method: string, url: string, headers: Record<string, string>, body?: unknown) {
  const args = ['-s', '-m', '60', '-X', method, url, '-w', '\n%{http_code}'];
  for (const [k, v] of Object.entries(headers)) args.push('-H', `${k}: ${v}`);
  if (body !== undefined) args.push('-H', 'Content-Type: application/json', '-d', JSON.stringify(body));
  let lastError = '';
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const { stdout } = await execFileAsync('curl', args, { timeout: 70_000 });
      const idx = stdout.lastIndexOf('\n');
      const status = Number(stdout.slice(idx + 1).trim());
      const text = stdout.slice(0, idx);
      if (!Number.isFinite(status) || status === 0) throw new Error('no HTTP status');
      let json: unknown = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* empty / non-JSON is fine */ }
      if (status >= 500 && status < 600 && attempt < 3) {
        await new Promise((r) => setTimeout(r, 2000 * attempt));
        continue;
      }
      return { status, json };
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
      if (attempt < 3) await new Promise((r) => setTimeout(r, 2000 * attempt));
    }
  }
  throw new Error(`HTTP ${method} failed after 3 attempts: ${lastError}`);
}

export interface TestUser {
  email: string;
  password: string;
  authId: string;
  accessToken: string;
  refreshToken: string;
  user: Record<string, unknown>;
}

export interface TestHousehold {
  householdId: string;
  adult: TestUser; // superadmin, created the household
  member: TestUser; // admin, joined via invite + claimInvite
  child?: TestUser; // child-role member row, created directly (consent flow is Stripe-gated, see matrix)
}

async function sbAdmin(method: string, path: string, body?: unknown) {
  return curlJson(method, `${SB_URL}${path}`, {
    apikey: SB_SERVICE,
    Authorization: `Bearer ${SB_SERVICE}`,
  }, body);
}

export async function createAuthUser(email: string, password: string): Promise<string> {
  const { status, json } = await sbAdmin('POST', '/auth/v1/admin/users', {
    email, password, email_confirm: true, user_metadata: { e2e_probe: true },
  });
  const id = (json as { id?: string } | null)?.id;
  if (status !== 200 || !id) throw new Error(`admin create user failed: HTTP ${status}`);
  return id;
}

export async function signIn(email: string, password: string): Promise<TestUser> {
  const { status, json } = await curlJson('POST', `${SB_URL}/auth/v1/token?grant_type=password`,
    { apikey: SB_ANON }, { email, password });
  const j = json as { access_token?: string; refresh_token?: string; user?: Record<string, unknown> };
  if (status !== 200 || !j?.access_token || !j?.refresh_token || !j?.user) {
    throw new Error(`password sign-in failed: HTTP ${status}`);
  }
  return { email, password, authId: j.user.id as string, accessToken: j.access_token, refreshToken: j.refresh_token, user: j.user };
}

export async function apiSetup(token: string, body: Record<string, unknown>) {
  const { status, json } = await curlJson('POST', `${API_BASE}/api/setup`,
    { Authorization: `Bearer ${token}` }, body);
  return { status, json: (json ?? {}) as Record<string, unknown> };
}

export async function activateHousehold(householdId: string): Promise<void> {
  // Fixture only: a household created via /api/setup starts at
  // subscription_status='none' and the app then redirects to Stripe checkout.
  // Activating it here simulates a paid household without touching Stripe.
  const { status } = await sbAdmin('PATCH', `/rest/v1/households?id=eq.${householdId}`, { subscription_status: 'active' });
  if (status !== 204 && status !== 200) throw new Error(`activate household failed: HTTP ${status}`);
}

export async function seedFamilyData(householdId: string, key: string, value: unknown): Promise<void> {
  const { status } = await sbAdmin('POST', '/rest/v1/family_data', { household_id: householdId, key, value });
  if (status !== 201 && status !== 200) throw new Error(`seed family_data ${key} failed: HTTP ${status}`);
}

export async function readFamilyData(householdId: string, key: string): Promise<unknown> {
  const { status, json } = await sbAdmin('GET', `/rest/v1/family_data?household_id=eq.${householdId}&key=eq.${key}&select=value`);
  if (status !== 200 || !Array.isArray(json)) throw new Error(`read family_data ${key} failed: HTTP ${status}`);
  return json[0]?.value ?? null;
}

export async function dataWrite(token: string, householdId: string, key: string, value: unknown) {
  const { status, json } = await curlJson('POST', `${API_BASE}/api/data-write`,
    { Authorization: `Bearer ${token}`, 'x-write-secret': WRITE_SECRET },
    { key, value, householdId });
  return { status, json: (json ?? {}) as Record<string, unknown> };
}

export async function createHousehold(runTag: string, withMember = true, withChild = false): Promise<TestHousehold> {
  const mkEmail = (role: string) => `e2e-${role}-${runTag}@example.com`;
  const password = `E2e-${runTag}-x9!`;
  const adultId = await createAuthUser(mkEmail('adult'), password);
  const adult = await signIn(mkEmail('adult'), password);
  adult.authId = adultId;
  const { status, json } = await apiSetup(adult.accessToken, {
    action: 'createHousehold', householdName: `E2E ${runTag}`, memberName: 'E2E Adult',
  });
  const householdId = json.householdId as string | undefined;
  if (status !== 200 || !householdId) throw new Error(`createHousehold failed: HTTP ${status}`);
  await activateHousehold(householdId);
  const out: TestHousehold = { householdId, adult, member: adult };
  if (withMember) {
    const memberId = await createAuthUser(mkEmail('member'), password);
    const member = await signIn(mkEmail('member'), password);
    member.authId = memberId;
    const inv = await apiSetup(adult.accessToken, {
      action: 'inviteMember', memberName: 'E2E Member', email: mkEmail('member'), role: 'admin', color: 'blue',
    });
    if (inv.status !== 200 || !inv.json.ok) throw new Error(`inviteMember failed: HTTP ${inv.status}`);
    const claim = await apiSetup(member.accessToken, { action: 'claimInvite' });
    if (claim.status !== 200 || !claim.json.ok) throw new Error(`claimInvite failed: HTTP ${claim.status}`);
    out.member = member;
  }
  if (withChild) {
    const childId = await createAuthUser(mkEmail('child'), password);
    const child = await signIn(mkEmail('child'), password);
    child.authId = childId;
    // Fixture only: child member row linked directly. The real consent flow
    // (Stripe $0.50 hold) is blocked on Stripe TEST keys — see matrix.
    const { status: mStatus } = await sbAdmin('POST', '/rest/v1/household_members', {
      household_id: householdId, auth_user_id: childId, name: 'E2E Kid', email: mkEmail('child'), role: 'child', color: 'pink',
    });
    if (mStatus !== 201 && mStatus !== 200) throw new Error(`create child member failed: HTTP ${mStatus}`);
    out.child = child;
  }
  return out;
}

export async function deleteHousehold(h: TestHousehold): Promise<void> {
  const id = h.householdId;
  await sbAdmin('DELETE', `/rest/v1/family_data?household_id=eq.${id}`);
  await sbAdmin('DELETE', `/rest/v1/household_members?household_id=eq.${id}`);
  const { json } = await sbAdmin('GET', `/rest/v1/household_family_link?household_id=eq.${id}&select=family_id`);
  const fams = Array.isArray(json) ? (json as { family_id: string }[]).map((r) => r.family_id) : [];
  await sbAdmin('DELETE', `/rest/v1/household_family_link?household_id=eq.${id}`);
  await sbAdmin('DELETE', `/rest/v1/households?id=eq.${id}`);
  for (const fid of fams) await sbAdmin('DELETE', `/rest/v1/families?id=eq.${fid}`);
  for (const u of [h.adult, h.member, h.child]) {
    if (u && u.authId) await sbAdmin('DELETE', `/auth/v1/admin/users/${u.authId}`);
  }
}

/** Seed a real Supabase session into a fresh browser context, then load the app. */
export async function signInPage(page: Page, user: TestUser): Promise<void> {
  const session = {
    access_token: user.accessToken,
    refresh_token: user.refreshToken,
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    user: user.user,
  };
  await page.addInitScript(
    ({ key, value }) => window.localStorage.setItem(key, value),
    { key: `sb-${SB_REF}-auth-token`, value: JSON.stringify(session) },
  );
  await page.goto('/');
  // Readiness signal: adult dashboard header says HotMessExpress; a child
  // role lands straight in Kids World (MONSTER DEN) with no such text.
  await page.getByText(/HotMessExpress|MONSTER DEN/).first().waitFor();
}
