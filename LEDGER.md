# LEDGER.md — Bear House Classic

Append-only cross-agent ledger. Rules: see `AGENTS.md` → "Session ledger".
Newest entries at the bottom. Never edit or delete entries; corrections are new
entries referencing the original date. Metrics are tool-reported or `not metered`.

---

## 2026-12-02 — Kimi (orchestrator) — Agent contract + ledger adopted
**Metrics:** Kimi K3, web session · tokens `not metered` · ~15 min · 3 files (AGENTS.md, LEDGER.md, .github/copilot-instructions.md)
- Added canonical `AGENTS.md`; existing `CLAUDE.md` kept as the deep architecture
  document and referenced from AGENTS.md; Copilot pointer added. (PR pending)
- Next agents: read `AGENTS.md`, then the last ~20 entries of this file before
  starting work.

## 2026-12-08 — Grok 4.7 (Cursor cloud) — Shopping tabs dropped uncategorized items
**Metrics:** Grok 4.7, standard effort · tokens `not metered` · wall time `not metered` · 15 files
- Pantry tabs kept only an exact category match (`Groceries` / `Household` / `School` / `Other`). Hermes stored `General` when the model omitted a category, and the tool enum offered `Personal` instead of `School`, so those rows never appeared. The Kitchen card counted `bought`, while the list uses `completed`.
- Every unpurchased item now maps to one tab. Blank, `General`, or unknown labels use a keyword guess, otherwise Other. `Personal` maps to Household. Tab badges and the "to buy" count share that rule.
- Claude and Gemini `addShopping` (and a shopping `genericAction`) sanitize the category onto a real tab before the client saves it. School replaced Personal in the tool enum. Aliases such as `groceries` or `Personal` are kept instead of dropping the action.

## 2026-12-08 — Grok 4.7 (Cursor cloud) — Hermes verifies writes and shops from the meal plan
**Metrics:** Grok 4.7, high effort · tokens `not metered` · wall time `not metered` · 32 files
- Hermes claimed success from its own sentence. The chat now keeps the model's real answer and appends a verified summary from the write result and a local readback. Empty tool-only replies (Claude and Gemini) get one text follow-up so a question still gets answered.
- Live context lists open tasks, shopping, the week of meals, pantry, and Kids Corner routines, and tells Hermes to mention only items in that data. Quoted chores that are not in the data are stripped.
- Meals can store ingredients (including Suggest Whole Week). Meal Planner "Add to shopping" and the `planMeals` / `addMealsToShopping` tools subtract the pantry and skip duplicates. New shopping writes still go through `normalizeShoppingCategory` from PR #76.
- `updateBill`, `updateAppointment`, `updateTask`, and `updateShopping` edit saved records. Dates are America/Chicago calendar days, so bill badges are not "Due in NaNd" and date-only values do not shift back a day. Near-matches update or skip instead of duplicating. No database migration.

## 2026-12-08 — Grok 4.7 (Cursor cloud) — Sonar reliability gate on meal quantity text
**Metrics:** Grok 4.7, high effort · tokens `not metered` · wall time `not metered` · 2 files
- PR #77 quality gate failed on new-code reliability. Sonar flagged `quantityText` in `src/lib/mealShopping.ts` because both sides of the integer check returned the same string. The quantity is now formatted once.

## 2026-12-08 — Grok 4.7 (Cursor cloud) — Three-way merge when an id-array push conflicts
**Metrics:** Grok 4.7, high effort · tokens `not metered` · wall time `not metered` · 6 files
- A 409 on `household_tasks`, `familyos_shopping`, `familyos_bills`, `familyos_appointments`, `familyos_meals`, `familyos_pantry`, or `familyos_cars` now merges by item id (base = last acknowledged array, kept on the device and on the offline queue entry) and retries once. Local-only and server-only edits both stay. Both-changed items follow `updatedAt` when both have one; otherwise the server copy stays and the local copy is stored in `sync_conflicts` (`getSyncConflicts()`).
- `api/data-write.ts` compare-and-set is unchanged. Keys that are not id-bearing arrays still adopt the server value. A15 covered. Hermes Pickups phase 1, PR 1.

## 2026-12-08 — Grok 4.7 (Cursor cloud) — Detailed cheap-model results
**Metrics:** Grok 4.7, high effort · tokens `not metered` · wall time `not metered` · 3 files
- `tryCheapModelDetailed()` returns text, usage, `tokenSource` (`reported` or `estimated`), and status (`ok`, `invalid`, `limit`, `timeout`, `empty`, `error`). 429 is `limit`, an abort/timeout is `timeout`, and unparseable JSON is `invalid`. Optional `response_format.json_schema` and `reasoning_effort`. `tryCheapModel` stays a thin wrapper; briefing, secretary, and Gmail suggestions are unchanged.
- The default model id was already `anthropic/claude-haiku-5.5`. AI Gateway Chat Completions uses `reasoning_effort` when only effort is needed. `reasoning.effort` is the same setting nested, and must not be combined with `reasoning.max_tokens`. `output_config.effort` is the Anthropic Messages API name on a different endpoint, so this client does not send it. A16 covered. Stacked on the sync-merge PR.

## 2026-12-08 — Grok 4.7 (Cursor cloud) — Hermes Pickups phase 1 schema
**Metrics:** Grok 4.7, high effort · tokens `not metered` · wall time `not metered` · 8 files
- Added hermes_settings, hermes_member_settings, sources, cursors, observations (with raw_purged_at and hermes_purge_raw), runs, actions (visibility default owner, shared_at, shared_by), digests (push_after, push_attempts), model calls with no prompt column, circuit, shared lists, hermes_can_see, and family_data_upsert_item. RLS is select-only for authenticated. Owner rows are hidden from everyone else, superadmin included. New households and members get the public defaults, with morning push on for adults and off for children and pets.
- There is no household timezone column today (the app hardcodes America/Chicago in a few callers). hermes_settings.timezone null means the caller uses a stored household zone if it has one, otherwise UTC. Not applied to production. A1 and A23 ran on local PGlite because this app's Supabase project is not in the connected account. Stacked on the cheap-model PR.

## 2026-12-08 — Antigravity — Validate first-write upserts and fix Sonar S2871
**Metrics:** Gemini 4 Neon (High) · tokens `not metered` · wall time `not metered` · 5 files
- Added `supabase/migrations/20261208130000_hermes_phase1_upsert_validation.sql` so `family_data_upsert_item` routes first-write inserts through `family_data_merge_item(null, p_item)` (resolving Gitar's PR #81 edge-case suggestion) and re-asserts `revoke execute ... from public, anon, authenticated`.
- Updated `supabase/tests/hermes_phase1_rls.sql` and `api/_hermesPhase1.test.ts` to verify null, non-object, missing-id, and blank-id rejections on new keys plus `authenticated` privilege denial in PGlite.
- Fixed SonarCloud `typescript:S2871` in `src/lib/syncMerge.ts` (`canonical` now sorts object keys with `a.localeCompare(b)`).

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Hermes Pickups Phase 1 PR 4: Sources registry & ingestion
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 10 files
- Added `SourcePlugin` registry in `api/_sources/` (`email.ts` wrapping `scanMemberGmailDetailed` with per-member `email_visibility` privacy, `houseChecks.ts` wrapping `daily-brain.ts`, `ingest.ts` for idempotent observation writes).
- Added `GET /api/hermes-sources` (Edge route) and `api/_hermesDb.ts` service-role REST helpers using `supabaseRestUrl`/`supabaseServiceHeaders` from `api/_db.ts`.
- Verified A2 (adding `testEcho` to `SOURCE_PLUGINS` exposes it in `GET /api/hermes-sources`) and A3 (double Gmail fixture ingestion produces 1 `hermes_observations` row in PGlite).

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Hermes Pickups Phase 1 PR 5: Fact ledger rules
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 8 files
- Added pure fact-ledger validation in `api/_ledger/` (`types.ts`, `normalize.ts`, `secrets.ts`, `freshness.ts`, `evidence.ts`, `forget.ts`, `index.ts`).
- Enforced evidence required (<=200B quote), single-line claim (<=300B), secret-pattern rejection, freshness (`fresh`/`stale`/`expired`), `asserted` tier for email facts, and forget tombstones + rules.
- Verified F1-F5 and F7 in `api/_ledger/ledger.test.ts` (6/6 passing).

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Hermes Pickups Phase 1 PR 6: Routing & privacy egress
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 7 files
- Added `api/_privacy/egress.ts` (`maskForCloud`, `rehydrateObject`, `verifyQuoteAgainstOriginal`, `planPrivacyEgress`) keeping placeholder maps in memory only and enforcing `minors_cloud` (`masked`/`local_only`/`off`).
- Added `api/_router/` (`lanes.ts`, `index.ts`) with `micro`/`standard`/`careful`/`deep_risky` lanes, two-strike escalation persisted in `hermes_circuit`, 30m 429 circuit breaker, 80%/100% daily token cap enforcement, and `hermes_model_calls` logging with no prompt text.
- Verified R1-R8, A22, and P11 (`api/_router/router.test.ts`, `api/_privacy/egress.test.ts`, `api/_cheapModel.test.ts`, 15/15 passing).

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Hermes Pickups Phase 1 PR 7: Extraction pipeline
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 3 files
- Added `api/_hermesDates.ts` (`quoteStatesDate`) for timezone-aware date/time parsing parameterized by household IANA timezone (generalizing `src/lib/householdDates.ts`, which hardcodes `America/Chicago`).
- Added `api/_hermesExtract.ts` (`extractHermesActions`, `purgeExpiredObservations`) with batches of up to 10, `asUntrustedBlock`, JSON-schema-only output, exact-substring quote verification, `hermesDedupe` near-match dedupe, policy enforcement, and `raw_email_retention` purging.
- Verified A4-A8, A18, and A27 in `api/_hermesExtract.test.ts` (6/6 passing).

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Hermes Pickups Phase 1 PR 8: Applying actions & privacy audit
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 13 files
- Added `supabase/migrations/20261208140000_hermes_owner_family_data_rls.sql` (tightens `family_data` SELECT RLS so `*:owner:*` keys are hidden even from `superadmin`, plus `family_data_remove_item` RPC for atomic Undo).
- Added `api/_hermesPrivacy.ts` and `api/_hermesApply.ts` (server port of `addTask`, `addShopping`, `addAppointment`, `addBill`, `updateBill` with atomic writes, readback verification, `undoHermesAction`, and `shared_lists_from_private_sources` support).
- Hardened server reads (`api/_db.ts`, `api/_hermesContext.ts`, `api/chat.ts`, `api/briefing.ts`, `api/secretary.ts`, `api/walmart.ts`, `api/calendar-sync.ts`, `api/data-write.ts`) and `src/lib/sync.ts` pulls/realtime against owner-only item leaks.
- Verified A4, A10, A17 (PGlite RLS + server read filtering), A21, and A25 (`api/_hermesApply.test.ts` + 7 related suites, 80/80 passing).

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Hermes Pickups Phase 1 PR 9: Nightly pass in finance-sync
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 5 files
- Added `api/_hermesDigest.ts` (`canMemberSeeAction`, `computePushAfterUtc`, `shouldReceiveMorningPush`, `buildMemberDigest`) and `api/_hermesNightly.ts` (`runHermesNightlyPass`, `orderHouseholdsForNightlyPass`).
- Wired `runHermesNightlyPass` into `api/finance-sync.ts` (Edge runtime, no new cron, `vercel.json` untouched), with per-day `hermes_runs` idempotency + lease, wall-clock time budget, `needs_reconnect` handling, and skipping `maybeNotifyDailySummary` when Hermes digests are created.
- Verified A9, A12, A19, and `api/finance-sync.test.ts` (11/11 passing).

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Hermes Pickups Phase 1 PR 10: Actions API, morning digest & card UI
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 8 files
- Added `api/hermes-actions.ts` (`GET` visible digest/actions + `?deliver=1`, `POST` `undo`/`approve`/`reject`/`share`), `api/_hermesDb.ts` query helpers, `src/lib/hermesPickups.ts` (foreground delivery + Web/Capacitor local notification), and `src/components/familyos/HermesPickupsCard.tsx` mounted on `Dashboard.tsx` and `MobileDailyDeck.tsx`.
- Verified A11, A13, A20, A26, `Dashboard.test.ts`, and `MobileDailyDeck.test.ts` (20/20 passing); `typecheck`, `lint`, `build`, `check:api` all clean.
- Enabled `gitar auto-apply:on` on PRs #82-#90.

## 2026-12-08 — Gitar — Hermes Pickups lifecycle hardening
**Metrics:** Gitar · tokens `not metered` · wall time `not metered` · 4 files
- Removed the extra dashboard-level HermesPickupsCard mount; it remains inside MobileDailyDeck.
- Prevented approve/reject on actions no longer in `proposal`, limited push delivery to persisted digests, and kept shared-item undo targets aligned with moved items.
- Added focused API tests for stale decisions, fallback digest delivery, and shared-item undo behavior. Validation and commit were blocked because terminal execution was unavailable in this session.
