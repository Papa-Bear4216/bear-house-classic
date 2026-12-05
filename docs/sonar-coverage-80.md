# SonarCloud new-code coverage → 80%

Branch: `test/sonar-coverage-80` (from master `1b137f8d`, rebased to `532da59`,
pushed as `095125b`, draft PR #72). **Status Dec 5: Sonar has NOT confirmed
80%.** The Sonar bot's "Quality Gate passed" on PR #72 is hollow — it reports
from a duplicate project `…_classic2` with 0.0% new-code coverage, and the
real project `Papa-Bear4216_bear-house-classic` has no PR #72 analysis at all.
Root cause and the fix are in `docs/sonar-binding-fix.md`: a CI scanner step
was added in this branch, but it needs a `SONAR_TOKEN` repo secret (user-only
click) before it can produce a real PR analysis. Do not merge on the bot's
word. The numbers below are local measurements plus two independent
projections of Sonar's new-code metric. Sonar is the arbiter.

## Baseline (master 1b137f8d, verified live Dec 5 via SonarCloud API)

- Sonar project `Papa-Bear4216_bear-house-classic`, master quality gate **ERROR**.
  Sole failing condition: `new_coverage` **49.6%** vs **80%** required.
  Everything else OK: bugs 0, vulnerabilities 0, code smells 0,
  reliability/security/maintainability rating 1, new duplication 1.6% vs 3%,
  hotspots 100% reviewed. Overall coverage 35.0%, 58,803 LOC.
- Sonar new-code set: **140 files, 1,840 lines to cover, 905 uncovered**
  (935 covered). To hit 80% needs 1,472 covered — **+537 lines**.
- Local `npm run test:coverage` on master: **1,123 tests**, lines **38.1%**
  (6,003/15,752), statements 36.06%, branches 33.58%, functions 24.73%.

## After (this branch)

- **1,497 tests pass** (+374), 149 test files (was 120).
- Local coverage: lines **52.92%** (8,419/15,907), statements **50.59%**,
  branches **45.29%**, functions **40.98%**.
- Local-diff new-uncovered lines (added since Oct 7 base `04aa8e7`, vs local
  LCOV): **1,131 → 387**.
- Projected Sonar new-code coverage, two methods:
  - **80.9%** — per-file local overall coverage weighted by Sonar's
    `new_lines_to_cover` per file (1,488/1,840).
  - **86.4%** — local uncovered new-diff lines, capped per file at Sonar's
    `new_lines_to_cover` (1,590/1,840).
  - Both clear 80%. The weighted figure is the more conservative one for
    files whose new lines were not specifically targeted; the diff figure
    counts JSX/comments Sonar does not count as coverable. True Sonar value
    is expected between them, most likely at/above 80%.

## What was added (tests only, except the two product fixes below)

- `api/_db.ts` — all 94 listed new lines (webhook-token, household memory
  dedupe/cap/archive, repair logging, feedback upsert, repair summary).
- `api/setup`, `_urlAllowlist`, `briefing`, `gmail-suggestions`, `finance`,
  `_gmailAccess`, `walmart`, `_postChat`, `chat`, `_hermesContext`, `memory`
  — remaining new-code branches incl. error paths.
- `src/lib/hermesActionExecutor` (59 lines), `hermesMemory` (17), `sync`
  (15), `custody` (19), `familyos`, `hermesPrompt`, `triadFusion`, `audio`,
  `monsterDenAudio`, `householdMemory`, `confetti`.
- `scripts/subscription-bridge.mjs` — was 0% and unimportable (top-level
  `process.exit` + server listen). Made the CLI entry main-guarded and
  exported `isAuthed`/`childEnv`/`lastJsonLine`/`run`/`startBridge`/
  `printStatus`/`signedIn` with no CLI behaviour change (verified: `status`
  exits 0, no-token exits 1, authed `/status` 200, unauthed 401, bad
  provider 400). Added `scripts/**/*.mjs` to the Vitest coverage include
  — it is tested, not excluded. 24 tests, 50/97 lines covered.
- UI components rendered via the jsdom + `createRoot` pattern from
  `src/App.test.ts` (shared harness `src/test/renderHarness.ts`): KidsHub,
  AppLayout, BentoHermesChat, MemoryReviewList, WebhookTokenControl,
  BentoGridShell, MobileDailyDeck, HealthHub, HermesChat, Dashboard,
  CarMaintenance, KidsWorldShell, DeviceWarranty, CosmicClutterGame,
  WelcomeBackModal, SettingsModal, BentoCard, BentoCustody,
  MobileActionWheel, FinanceHub — 181 tests.

## Product fixes found by the new tests (2, both one-liners)

- `api/chat.ts:461,524` — "1 tool action **were** rejected" → "was" when
  exactly 1 action dropped, "were" otherwise (Claude + Gemini paths).
- `src/components/familyos/WelcomeBackModal.tsx:102` — location branch
  rendered "Away 1 days" (hard-coded plural); now singularises like the
  offline branch.

## Remaining gaps (labelled, not mocked as passed)

- `scripts/subscription-bridge.mjs` `complete()` claude/codex/agy branches —
  spawn live CLIs; untestable in unit tests without them. Main-guard CLI
  lines are covered behaviourally by subprocess tests, not by LCOV.
- `api/_urlAllowlist.ts:209–218` — `parseIpv6` dotted-IPv4-tail branch is
  unreachable: WHATWG `URL` normalises `[::ffff:127.0.0.1]` to hex before
  it runs. Defensive dead code (10 lines).
- `src/components/familyos/BulletinBoardModal.tsx` — 78 local new-uncovered
  lines, but it does **not** appear in Sonar's new-code file list, so it
  does not count against the gate; still uncovered overall, follow-up
  render test wanted.
- `CosmicClutterGame` Claim button / game-over overlay — canvas
  `getContext()` returns null in jsdom; needs a canvas stub or refactor.
- `SettingsModal` CopyButton (`navigator.clipboard`), Export All Data
  (`URL.createObjectURL`), card-verification redirect — need jsdom stubs.
- `CustodyCalendar` (52 local new-unc, but Sonar new = 1 — mostly
  pre-period lines), `SettingsModal` (17), `KidsHub` (16), `HealthHub`
  (12), `MobileActionWheel` (10) — largest remaining new-code remainders.

## Checks (all green, Node 22.18.0)

- `npm test` — 1,497 passed
- `npm run test:coverage` — lines 52.92% (see above)
- `npm run typecheck` — 0 (fixed 2 errors in new UI tests)
- `npm run lint` — 0 (removed stray untracked `playwright-report/` +
  `test-results/` generated by the E2E branch — they are not part of this
  branch and broke lint on master; regenerable by rerunning E2E)
- `npm run check:api` — 0
- `npm run build` — 0 (15.4s; pre-existing chunk-size warning only)

## Rerun

```bash
export PATH="$HOME/workspace/tools/node22/bin:$PATH"
cd ~/workspace/bear-house-classic   # branch test/sonar-coverage-80
npm run test:coverage
```

## Still blocked (user input)

- **GitHub auth** — `gh` is not logged in on this VM. Push the branch and
  open a PR to get Sonar Automatic Analysis to re-measure and confirm the
  gate flips green. Until then the 80%+ figure is a projection, not a
  Sonar verdict.
- No gate change, no exclusions: the gate stays at 80% and no file was
  excluded from coverage to game it.
