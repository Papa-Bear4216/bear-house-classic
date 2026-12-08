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

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Standalone Calm Reply checker & public /calm-reply
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 24 files
- Extracted BIFF tone checking into shared `src/lib/calmReplyCore.ts` + `src/components/calm-reply/CalmReplyChecker.tsx` / `CalmReplyModal.tsx`; `BiffToneCheckModal.tsx` now delegates to `CalmReplyModal` (`variant="coparent"`).
- Made Calm Reply reachable in-app with co-parenting flags OFF via the `AppLayout` header, `FamilyHub`, and `HermesChat` (header button, starter, and automatic chat offer via `src/lib/calmReplyIntent.ts`).
- Added public `/calm-reply` page (`src/pages/CalmReply.tsx` + Welcome/Hero links) backed by `POST /api/calm-reply` (`api/calm-reply.ts`, `api/_calmReply.ts`, `api/_ipRateLimit.ts`) using `tryCheapModelDetailed` with per-IP rate limiting (8/10m), nonce-delimited prompt-injection defense, `Cache-Control: no-store`, and zero persistence/logging of pasted text.
- Verified `npm run typecheck`, `npm run lint`, `npm run check:api`, `npm test`, and `npm run build` all pass.

## 2026-12-09 — Gitar — Shared public rate limits and stale rewrite cancellation
**Metrics:** Gitar · tokens `not metered` · wall time `not metered` · 5 files
- Moved public IP rate-limit counters from isolate memory to shared `family_data`, keyed by the hashed IP; updated calm-reply API tests to model the shared store without retaining message text.
- Recipient changes now invalidate in-flight rewrites and clear loading; added a regression test that a stale response cannot render after the recipient changes.
- Validation was unavailable in this session because shell execution was unavailable.

## 2026-12-09 — Gitar — Corrected shared IP storage scope
**Metrics:** Gitar · tokens `not metered` · wall time `not metered` · 7 files
- Correction to the preceding entry: `family_data.household_id` is a UUID foreign key, so an `ip:<hash>` pseudo-household would fail. Public IP counters now use a dedicated `ip_rate_limits` table and API helpers, storing only the hashed IP, bucket, counter, and window start; access is restricted to `service_role` by migration.
- Updated the calm-reply test backing store to model the dedicated shared counter helpers. The stale rewrite cancellation fix and regression test remain as described above.
- The focused tests, typecheck, lint, API sanity check, full test suite, and build could not run: shell execution returned `NOT AVAILABLE` for each attempted validation command.

## 2026-12-08 — Antigravity (Gemini 4 Neon, High) — Fix Calm Reply CI tests, fallback rate limit, and route coverage
**Metrics:** Gemini 4 Neon, high effort · tokens `not metered` · wall time `not metered` · 7 files
- Fixed `CalmReplyChecker.test.ts` to use `typeIntoTextarea` and `hasButton`, added `setLoading(false)` on draft/clear/recipient changes in `CalmReplyChecker.tsx`, and added `/calm-reply` route + Hermes Chat offer tests in `App.test.ts` and `HermesChat.test.ts`.
- Added in-memory fallback in `api/_ipRateLimit.ts` if `ip_rate_limits` is unavailable, and verified `vitest`, `typecheck`, `lint`, `check:api`, and `build` all pass.
