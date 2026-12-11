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

## 2026-12-10 — Claude Code — Hermes server executor foundation
**Metrics:** claude-sonnet-5-5 · tokens `not metered` · wall time `not metered` · 17 files
- Added `hermes_chat_runs` and `hermes_run_steps` (`20261210190000_hermes_chat_runs.sql`, **not applied to any live database**), a run status service, and a server executor for addTask, addShopping, addAppointment, addPromise and logEmotion. Nothing calls the executor yet. The non-admin tool list now has one definition.
- Changed from the orchestrator handoff: promises and moods use the keys the app reads (`family_promises`, `emotion_logs`), and items go on the shared list with no row owner, because a row owner would hide the whole list from everyone else.
- The pickups approval path only understands email pickups, so chat records are left out of the pickups card and approving a chat proposal returns 409. Chat approvals still have to be built.
- Independent review (Claude subagent) found no cross-household or cross-member access. Fixed: key reuse with different input, writes to inactive runs, garage-cover toggle without approval, mood field names, chat rows on the pickups card.
- Open before wiring into chat: a step left `executing` has no recovery; server items append while screens expect newest first; no near-duplicate merge. The browser executor still saves moods under field names the screen does not read. Node 22: 1718 tests pass; 4 that failed before this work still fail (subscription-bridge, DeviceWarranty, two FinanceHub).

## 2026-12-10 — Claude Code — Private Hermes items
**Metrics:** claude-sonnet-5-5 · tokens `not metered` · wall time `not metered` · 18 files
- Adults can tell Hermes to keep a new task, shopping item, appointment, promise or mood private, or private plus one named household member. Each holder gets a copy in their own `<list>:owner:<memberId>` row through the new `/api/hermes-private` route. The owner-only RLS rule (`20261208140000`) was confirmed applied on the linked database, so no migration is needed. No per-item flag on shared lists: others could read the row, and their next save would delete the item.
- Children cannot create private items (`PRIVATE_ITEM_ROLES`). A "Private to you" list in both chat views shows them.
- A reply with anything private, or a user message that asks for privacy, holds back every other write (memory, batch save, other adds, notifications). The message check is a narrow phrase list, so an unusual wording that the model also fails to mark would still save to the shared list.
- Independent review (Claude subagent) found no direct leak and no way to reach another member's item. Fixed from it and from the advisor: shared writes in a private reply, a failed re-read blanking the cached list, "Nothing was saved" after a timeout, another member's cached private lists surviving an expired session.
- Open: Hermes cannot read private lists back or edit them. The not-yet-connected server executor refuses private requests and needs the same hold-back rule before it is wired in. Node 22: 1793 tests pass; the same 4 older tests still fail.

## 2026-12-10 — Claude Code — Kid journal survives sign-out
**Metrics:** claude-sonnet-5-5 · tokens `not metered` · wall time `not metered` · 2 files
- Sign-out and household switches deleted `familyos_kid_journal_*`. The journal is never uploaded, so that erased the only copy. It is now kept.
- Hermes private items stay adults-only. Child accounts only get Kids World, whose Hermes calls send no tools, so a child cannot save anything through Hermes. If that changes, COPPA (16 CFR 312.6(a)(3)) requires a way for a parent to review and delete what an under-13 saved on the server, and `public/privacy.html` section 9 already promises it.
- Open: `removeMember` in `api/setup.ts` does not delete the member's `<list>:owner:<memberId>` rows. `family_data.owner_member_id` is set to null, so the rows stay in the database where no member can read them.

## 2026-12-11 — Claude Code — Removing a member deletes their own data
**Metrics:** claude-sonnet-5-5 · tokens `not metered` · wall time `not metered` · 2 files
- Closes the open item above, which understated it. Removal blanked `family_data.owner_member_id`, and ownerless rows are household-readable: a removed member's SimpleFIN connection, transactions and school grades became visible to everyone.
- `removeMember` now deletes the member's rows first (and keeps the member if that fails), then sweeps their per-member keys and `:owner:` private rows in case one was saved in between. A per-member key added later without `:owner:` in it must be added to that sweep list.
- Checked 2026-12-11: the owner ran a read-only count on the live database and it found no ownerless per-member rows, so earlier removals need no cleanup.
