# AGENTS.md — Bear House Classic ("FamilyOS")

Household-management app: chores, pantry, AI "Hermes" assistant, Stripe billing.
Multi-tenant (multiple households, one deployment, strict data isolation).
Live: https://hotmessexpress.lol — this is an earning app.
Sibling repo: `hermes-api` (Express backend). Hosting: Vercel (Hobby — migration
to Railway is pending owner decision; tracked in Issues).

**Deep architecture notes (data layer, auth flow, billing internals) live in
`CLAUDE.md` — read it before touching `api/` or auth code.** AUDIT.md and
PLAN.md are point-in-time reviews; verify against current code before trusting
them.

## Stack
- `src/` — React 19 + Vite 6 SPA, TypeScript, Tailwind 3, Radix UI, TanStack
  Query, React Router. Feature components in `src/components/familyos/`.
- `api/` — Vercel serverless functions, one file per route; files prefixed `_`
  are shared server-only helpers, never routes.
- `supabase/migrations/` — the ONLY source of truth for schema.
- `android/` — Capacitor 8 shell. Node 22 (`engines`). Vitest for tests.

## Commands
- Dev: `npm run dev` · Build: `npm run build` · Lint: `npm run lint`
- Typecheck: `npm run typecheck` (three tsc passes: app, node, api)
- Test: `npm test` (vitest, single run) · API sanity: `npm run check:api`

## Definition of done
1. `npm run typecheck` clean. 2. ESLint clean. 3. `npm test` passes.
4. `npm run build` succeeds. 5. No secrets in the diff.
6. A `LEDGER.md` entry with metrics is appended (see "Session ledger").

## Hard rules (security-critical — this app handles family data and money)
- **Never trust a client-supplied `household_id`.** Every authenticated API
  route resolves it server-side via `resolveHouseholdId(accessToken)` in
  `api/_db.ts`. That resolved id is the ONLY tenant-isolation boundary —
  `api/` uses the service_role key, which bypasses row-level security.
- **Schema changes = new timestamped migration files only**, never hand-editing
  the database.
- **Admin-only UI is removed from the DOM** for other roles, never merely
  hidden with CSS. Follow this pattern for any new admin surface.
- **Stripe routes** (`api/billing-*.ts`, `api/stripe-webhook.ts`) are
  risky-tier — see Job routing.
- **Secrets in env vars only**; the service_role key never appears client-side.
- **Family data is private.** Do not send household data to external services;
  do not enable training/sharing modes in agent tools (Muse Contributor OFF).

## Job routing (which agent does what, at what effort)
- **Small and mechanical** (renames, boilerplate, simple tests, copy changes):
  cheapest capable runner — Copilot coding agent, Kimi Code fast mode, or Gemini
  Hydrogen-class. Low effort/thinking setting.
- **Quick triage / second opinion** (is this bug real, which file owns X): Grok —
  fast and cheap; never let it commit code directly.
- **Standard issues** (features, bug fixes with a clear reproduction): Claude Code,
  Codex, Antigravity (Gemini Neon-class), OpenCode, or Muse Code at default
  effort/thinking level.
- **Hands-on pairing with the owner** (live editing together at the keyboard):
  Cursor.
- **Deep or risky** (billing/Stripe, auth + `household_id` boundary, migrations,
  anything touching service_role, Home Assistant integration): Claude Code at
  max effort or Antigravity (Gemini Carbon-class) at high thinking — or stop
  and escalate (below).
- **Reviews:** Copilot auto-review plus the daily Kimi scan. No agent merges its
  own work.
- **Never agent-touched:** anything labeled `owner-action`, DNS, env vars/secrets,
  Stripe dashboard settings, hosting settings.
- **Two-strike rule:** after 2 failed attempts at the same problem, stop. Comment
  on the issue with what is blocking and mark it `needs-human`. Do not keep
  burning tokens.
- **Session start checklist:** read this file, read the last ~20 LEDGER.md entries,
  check open issues. State your model + effort level in your ledger entry.

## Session ledger (append-only)
- `LEDGER.md` in the repo root is the cross-agent memory AND the orchestration
  record. After any change to code, data, config, or deploy state, append one
  entry in the same commit.
- Entry format — a heading, a metrics line, then at most 5 bullets:
  ```
  ## YYYY-MM-DD — <agent/tool> — <short title>
  **Metrics:** <model/mode> · tokens in/out · wall time · files touched
  - What changed, why, links (issue/PR/commit), anything the next agent must know.
  ```
- **Metrics honesty:** if the tool exposes usage (Codex summary, Claude Code `/cost`,
  Muse JSONL event log, Copilot session log), copy the real numbers; otherwise write
  `not metered`. Never invent or estimate token counts.
- **Append-only:** never edit, reorder, or delete existing entries; corrections are
  new entries referencing the original date. Newest entries at the bottom.
- **Reading:** on session start, read this file, then only the last ~20 ledger
  entries — never the whole ledger. Once it passes ~2,000 lines, the oldest entries
  are moved to `LEDGER-<year>.md` via an owner-approved PR.
- The owner runs a periodic orchestration review over the ledger tails plus
  GitHub/Copilot usage data to re-tune agent routing; expect to be asked to
  summarize your own entries for it.
