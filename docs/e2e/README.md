# Bear House Classic E2E — real verification only

Real Supabase-backed Playwright suite. A simulated/stubbed pass does not count.
Every test runs the local preview build (this commit) against the real Supabase
project and the deployed `/api` backend, with isolated test households created
via the service key and deleted in teardown. Nothing is written to the user's
real household.

## What is real, what is blocked

Real today (verified by probe, Dec 5, 2026, against master `1b137f8d`):

- Auth admin create + email/password sign-in (200 + token). The app UI only
  offers Google OAuth; sign-in in tests uses the Supabase password grant
  directly, then seeds the browser session. UI Google sign-in itself is
  blocked (needs a Google test account) — see matrix.
- `/api/setup` createHousehold / inviteMember / claimInvite (all 200).
- `family_data` RLS read: same-household member reads a row, outsider reads 0.
- `/api/chat` with an empty body returns 400 "Missing prompt or messages",
  proving server-side household resolution works for a valid session.

Blocked / real-failed (do not stub around these):

- **Cloud write delivery — real-failed.** `/api/data-write` returns 401
  `Unauthorized` for a valid, household-resolved session with the write
  secret available to this repo. The local `VITE_DATA_WRITE_SECRET` is a
  2-character placeholder, not the server secret. Household resolution is
  proven working (chat 400 above), so this is the write-secret guard. The
  full suite keeps one expected-red test for it. Missing input: the current
  `DATA_WRITE_SECRET` from Vercel (server) / `VITE_DATA_WRITE_SECRET`
  (build-time). Until then, UI writes persist locally + queue offline, but
  never reach `family_data` — cross-user write propagation is broken with
  the credentials on hand.
- **Billing + COPPA parental consent — blocked.** Stripe keys on hand are
  LIVE only. Needs Stripe TEST secret/publishable keys + test price IDs.
  Consent is a Stripe Checkout $0.50 hold (cancelled, never charged) — same
  test keys needed. No live Stripe call is made by any test.
- **Home Assistant — blocked.** The HA URL/token on hand point at the prod
  home. Needs a sandbox/test HA instance URL + token.
- **Hermes chat send — one-off only.** Zero model calls in routine runs.
  A real Hermes send is a first-validation run only, not in the suite.
  Note: creating a chore in the UI triggers the product's own AI-categorize
  call to `/api/chat`; the test does not depend on its result, and the call
  count is recorded as a test annotation.
- **Android — blocked.** VM has no Android SDK. Galaxy Book has the SDK +
  `emulator.exe` but no AVD and no system image (`emulator -list-avds`
  empty, `adb devices` empty, Dec 5, 2026). Needs an AVD or a test phone.
- **GitHub push / PR / CI verification — blocked.** `gh` is not logged in
  on this VM. Branch is committed locally only.

## Run

Prereqs: Node 22 (`~/workspace/tools/node22/bin` on this VM, or `nvm use`),
Playwright Chromium (installed on this VM Dec 5, 2026:
`~/.cache/ms-playwright/chromium-1187` + headless shell; the playwright.dev
download approval timed out but the download completed, so no reinstall is
needed — `E2E_CHROME_PATH` still overrides the browser binary), and
Supabase creds (`.env.local` locally, or `E2E_*` env vars / repo secrets
in CI).

**VM browser network:** Chromium cannot use this VM's egress proxy directly
(it will not send `Proxy-Authorization` pre-emptively, so CONNECT tunnels
fail with `ERR_TUNNEL_CONNECTION_FAILED`; without a proxy Chromium has no
external network at all). Run the local forwarding proxy first — it adds the
auth upstream and listens unauthenticated on 127.0.0.1:18080:

```bash
# start once (survives the shell; re-run only if the check below fails)
setsid nohup node ~/workspace/tools/local-proxy.mjs > /tmp/local-proxy.log 2>&1 < /dev/null &
curl -s -o /dev/null -w "proxy:%{http_code}\n" --proxy http://127.0.0.1:18080 https://example.com/
export E2E_BROWSER_PROXY="http://127.0.0.1:18080"
```

CI runners have direct internet and leave `E2E_BROWSER_PROXY` unset.

```bash
export PATH="$HOME/workspace/tools/node22/bin:$PATH"
export E2E_BROWSER_PROXY="http://127.0.0.1:18080"  # this VM only
npm ci --ignore-scripts
npm run build
npm run test:e2e:smoke    # PR suite: e2e/smoke.spec.ts — 5/5 twice consecutive, Dec 5 2026
npm run test:e2e:full     # manual/release: e2e/full.spec.ts — 10/11, only the expected-red cloud-delivery test fails
npm run test:e2e:android  # skipped: Android blocked (see matrix)
TRACE_MODE=all npm run test:e2e:full  # retain every trace
```

Reports: `playwright-report/` (HTML) + `test-results/` (traces on failure,
all traces with `TRACE_MODE=all`). Both are gitignored.

## Known test-environment quirks (not product bugs)

- Sign-out can transiently land on the Setup page instead of Welcome: the
  `signed_out` effect re-reads the session and flips to `needs_setup` if it
  is still there. The smoke test polls for Welcome and uses Setup's own
  Sign out button when Setup sticks. Seen in both directions across runs.
- The offline sync queue lives in IndexedDB, not localStorage
  (`sync_offline_queue` in localStorage is only the fallback when IndexedDB
  is unavailable). Tests use the header "Pending" pill as the queued signal.
- The HouseholdBrain default tab is Today, so undated tasks are hidden
  until the All tab is clicked; the bento card preview also shows task
  titles, so assertions scope to the list-item button to avoid strict-mode
  duplicates.

## CI

`.github/workflows/e2e.yml`: smoke on PRs touching `src/`, `api/`, `e2e/`;
full suite on manual dispatch (`suite: smoke|full`, `traces: true|false`).
Needs repo secrets `E2E_SUPABASE_URL`, `E2E_SUPABASE_ANON_KEY`,
`E2E_SUPABASE_SERVICE_KEY`, `E2E_DATA_WRITE_SECRET`. Existing `ci.yml`
(typecheck, `test:coverage` + LCOV upload, lint, `check:api`, build) and
SonarCloud scope are untouched.

## Fixtures

`e2e/helpers/real-household.ts`: creates two isolated households per run
(adult superadmin + member admin via real invite/claim; optional child
member row), seeds `family_data` only for the run, deletes households,
families, links, and auth users in teardown. Synthetic users are
`e2e-<role>-<runTag>@example.com` with random passwords. No fixture data
ever touches a real household.
