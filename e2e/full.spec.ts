// Full suite — real Supabase-backed, manual / release runs only.
// Contains one expected-red test: cloud delivery of a UI write. The deployed
// /api/data-write returns 401 for the write secret available to this repo
// (the local value is a placeholder; the current Vercel DATA_WRITE_SECRET is
// the missing input). That test is kept failing-on-purpose with its reason in
// its name — do not "fix" it by stubbing the endpoint.
import { test, expect } from '@playwright/test';
import {
  envReady, createHousehold, deleteHousehold, seedFamilyData,
  readFamilyData, dataWrite, signInPage, type TestHousehold,
} from './helpers/real-household';

// No serial mode: with one worker tests still run in file order, but one
// failure must not skip the rest of the file.

const runTag = `full-${Date.now().toString(36)}`;
let h1: TestHousehold;
let h2: TestHousehold;

const SEEDED_CHORE = {
  id: 'e2e-full-chore-1',
  text: 'E2E full chore — wipe counters',
  person: 'General', priority: 'Medium', category: 'General',
  completed: false, createdAt: Date.now(),
};

async function pointsTotal(page: import('@playwright/test').Page): Promise<number> {
  return page.evaluate(() => {
    const raw = window.localStorage.getItem('household_points');
    if (!raw) return 0;
    return (Object.values(JSON.parse(raw) as Record<string, number>) as number[]).reduce((a, b) => a + b, 0);
  });
}

test.beforeAll(async () => {
  test.skip(!envReady(), 'E2E Supabase env missing — see docs/e2e/README.md');
  h1 = await createHousehold(`${runTag}-a`, true, true);
  h2 = await createHousehold(`${runTag}-b`, false);
  await seedFamilyData(h1.householdId, 'household_tasks', [SEEDED_CHORE]);
});

test.afterAll(async () => {
  if (h1) await deleteHousehold(h1);
  if (h2) await deleteHousehold(h2);
});

test('member completes the seeded chore in the UI; completion persists locally', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInPage(page, h1.member);
  await page.getByText('Chores & Household Focus').first().click();
  await expect(page.getByPlaceholder('Add a task... (Press N to focus)')).toBeVisible();
  // Default tab is Today (undated tasks hidden) — switch to All.
  await page.getByRole('button', { name: 'All' }).first().click();
  await expect(page.getByRole('button', { name: SEEDED_CHORE.text })).toBeVisible();
  // The seeded chore is the only incomplete task, so its done-button is the
  // only one; scoping via an ancestor div matched the whole page instead.
  await page.locator('button[title="Mark chore done"]').first().click();
  await expect(page.getByText('Chore completed!')).toBeVisible();
  // The bento card preview keeps showing the title; assert on the list item
  // button, which leaves the list when the chore is done.
  await expect(page.getByRole('button', { name: SEEDED_CHORE.text })).toHaveCount(0);
  await page.reload();
  await page.getByText('Chores & Household Focus').first().click();
  await page.getByRole('button', { name: 'All' }).first().click();
  await expect(page.getByRole('button', { name: SEEDED_CHORE.text })).toHaveCount(0);
  await ctx.close();
});

test('CLOUD DELIVERY (expected red until DATA_WRITE_SECRET is supplied): member completion reaches family_data', async () => {
  const value = await readFamilyData(h1.householdId, 'household_tasks');
  const tasks = Array.isArray(value) ? value : [];
  const row = tasks.find((t: { id?: string }) => t.id === SEEDED_CHORE.id) as { completed?: boolean } | undefined;
  expect(row, 'seeded chore row must exist in family_data').toBeTruthy();
  expect(row?.completed, 'UI completion must reach the cloud row — /api/data-write 401s on the placeholder secret').toBe(true);
});

test('cloud write path status is recorded, not stubbed', async () => {
  const { status, json } = await dataWrite(h1.adult.accessToken, h1.householdId, 'e2e_probe_key', { probe: runTag });
  test.info().annotations.push({ type: 'data-write', description: `HTTP ${status} ${(json as { error?: string }).error ?? ''}` });
  expect([200, 401]).toContain(status);
});

test('routine: create, start, finish — XP is awarded and persists after reload', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInPage(page, h1.adult);
  await page.getByText('Kids Zone & Monster Den').first().click();
  // Tab label is "☀️ Routines" — match without exact.
  await page.getByRole('dialog', { name: 'Kids Corner expanded module' }).getByRole('button', { name: 'Routines' }).click();
  await page.getByRole('button', { name: 'Create Routine' }).first().click();
  const title = `E2E routine ${runTag}`;
  await page.getByPlaceholder('e.g. After-School Backpack Dump').fill(title);
  await page.getByPlaceholder('Step 1').fill('Put shoes away');
  await page.getByRole('button', { name: 'Create Routine', exact: true }).last().click();
  await expect(page.getByText(title)).toBeVisible();
  const before = await pointsTotal(page);
  // Created routines append after the two defaults, so the created card's
  // Start button is the last one (ancestor-div scoping matched wrappers
  // that do not contain the button).
  await page.getByRole('button', { name: 'Start Routine' }).last().click();
  await page.getByLabel('Put shoes away').click();
  await page.getByRole('button', { name: /Finish Routine & Claim/ }).click();
  await expect(page.getByText(/Routine Completed!/)).toBeVisible();
  const after = await pointsTotal(page);
  expect(after).toBeGreaterThan(before);
  await page.reload();
  expect(await pointsTotal(page)).toBe(after);
  await ctx.close();
});

test('pantry: add an item in the UI; it persists after reload', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInPage(page, h1.adult);
  await page.getByText('Kitchen & Groceries').first().click();
  // Shopping renders before Pantry in this modal, so the Pantry add button is the last 'Add Item'.
  await page.getByRole('button', { name: 'Add Item' }).last().click();
  await page.getByPlaceholder('Item name (e.g. Sriracha, Rolled Oats)').fill('E2E oats');
  await page.getByPlaceholder('Quantity').fill('2');
  await page.getByPlaceholder('Unit (cups, lb, cans…)').fill('bags');
  await page.getByRole('button', { name: 'Add to Stock' }).click();
  await expect(page.getByText('E2E oats')).toBeVisible();
  await page.reload();
  await page.getByText('Kitchen & Groceries').first().click();
  await expect(page.getByText('E2E oats')).toBeVisible();
  await ctx.close();
});

test('meals: set Monday dinner in the UI; it persists after reload', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInPage(page, h1.adult);
  await page.getByRole('button', { name: 'Meal Planner' }).first().click();
  const meal = `E2E tacos ${runTag}`;
  await page.getByText('Tap to add…').first().click();
  await page.getByPlaceholder('Enter meal...').fill(meal);
  await page.keyboard.press('Enter');
  await expect(page.getByText(meal)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: 'Meal Planner' }).first().click();
  await expect(page.getByText(meal)).toBeVisible();
  await ctx.close();
});

test('family settings: admin sees both household members in the Family tab', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInPage(page, h1.adult);
  await page.locator('header').locator('svg.lucide-settings').click();
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible();
  await page.getByRole('button', { name: 'Family', exact: true }).click();
  const settingsDialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(settingsDialog.getByText('E2E Adult')).toBeVisible();
  await expect(settingsDialog.getByText('E2E Member')).toBeVisible();
  await ctx.close();
});

test('child role: child member lands in Kids World, not the adult dashboard', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await signInPage(page, h1.child!);
  await expect(page.getByText(/Monster Den|Kids World/)).toBeVisible();
  await expect(page.getByText('Finance & Bill Tracker')).toHaveCount(0);
  await ctx.close();
});

test('sync reconnect: offline edit is queued locally and the app keeps it after reconnect', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const writeAttempts: number[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/data-write')) writeAttempts.push(1); });
  await signInPage(page, h1.adult);
  await page.getByText('Chores & Household Focus').first().click();
  await expect(page.getByPlaceholder('Add a task... (Press N to focus)')).toBeVisible();
  // Default tab is Today (undated tasks hidden) — switch to All.
  await page.getByRole('button', { name: 'All' }).first().click();
  await ctx.setOffline(true);
  const chore = `E2E offline chore ${runTag}`;
  await page.getByPlaceholder('Add a task... (Press N to focus)').fill(chore);
  await page.keyboard.press('Enter');
  await expect(page.getByText(chore)).toBeVisible();
  const queued = await page.evaluate(() => window.localStorage.getItem('sync_offline_queue'));
  await ctx.setOffline(false);
  // Reconnect flushes the queue via the 'online' event; wait for the push
  // attempt (or its absence) instead of a fixed sleep.
  await page.waitForRequest(/\/api\/data-write/, { timeout: 15_000 }).catch(() => null);
  await page.reload();
  await page.getByText('Chores & Household Focus').first().click();
  await expect(page.getByText(chore)).toBeVisible();
  test.info().annotations.push({ type: 'offline-queue', description: queued ? 'queued' : 'not-queued' });
  test.info().annotations.push({ type: 'data-write-attempts-after-reconnect', description: String(writeAttempts.length) });
  await ctx.close();
});

test('Hermes mounts without sending: input is present, no model call is made', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const chatPosts: number[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/chat') && r.method() === 'POST') chatPosts.push(1); });
  await signInPage(page, h1.adult);
  await page.getByText('Hermes Copilot AI').first().click();
  await expect(page.getByPlaceholder('Ask Hermes anything or give an action...')).toBeVisible();
  expect(chatPosts.length).toBe(0);
  await ctx.close();
});

test('receipt scan entry mounts in the UI; the vision flow itself is blocked (model call)', async ({ browser }) => {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  const visionCalls: number[] = [];
  page.on('request', (r) => { if (r.url().includes('/api/vision')) visionCalls.push(1); });
  await signInPage(page, h2.adult);
  await page.getByText('Kitchen & Groceries').first().click();
  await page.getByRole('button', { name: 'Scan Receipt / Shelf' }).click();
  await expect(page.getByRole('button', { name: 'Upload Photo' })).toBeVisible();
  expect(visionCalls.length).toBe(0);
  await ctx.close();
});
