# SonarCloud binding fix — PR #72

## Root cause (verified live Dec 5, 2026)

Two SonarCloud projects exist for this one repo, and they measure different things:

| Project | How it is fed | What it shows |
|---|---|---|
| `Papa-Bear4216_bear-house-classic` (public, the one in `sonar-project.properties` and the one the user watches) | Manual scanner runs only — e.g. from the Galaxy Book worktree `bear-house-classic-sonar-gate` (`.scannerwork/report-task.txt`, task `AaJHQWvqlz40UWWJbOeY`). No CI scan step, no Automatic Analysis PRs. Sonar API `project_pull_requests/list` returns `[]`; branches are only `master` and `fix/sonarcloud-gate`. | Master: quality gate **ERROR**, `new_coverage` **49.6%** vs 80% required, overall coverage 35.0%. Last master analysis 2026-12-05T17:25:59Z, commit `1b137f8d` (stale — master has since moved to `532da59`). |
| `Papa-Bear4216_bear-house-classic2` (not visible unauthenticated — API returns 404 "Project doesn't exist", dashboard 404; consistent with a private project) | SonarCloud Automatic Analysis, bound to the GitHub repo. It posts the `SonarCloud Code Analysis` check run and the `sonarqubecloud[bot]` PR comment on PR #69 and PR #72. | PR #72: "Quality Gate passed", **0.0% Coverage on New Code**, 0.9% duplication. |

That 0.0% is structural, not a coverage failure: Automatic Analysis never runs
tests and never sees the LCOV file CI uploads as a GitHub artifact, so it can
never report real coverage. Its gate also "passes" at 0% — it is not enforcing
the 80% new-code condition that the real project enforces. The bot's pass is
hollow, and the real project has no PR #72 analysis at all
(`qualitygates/project_status?pullRequest=72` → 404 "not found").

The repo's own plan doc already anticipated this:
"If a PR analysis is unavailable while the project is unbound, verify the PR
locally and scan the resulting master revision promptly after merge."
(`docs/superpowers/plans/2026-12-04-sonarcloud-quality-gate.md`).
No `SONAR_TOKEN` exists on record (verified Dec 4) and no SonarCloud login is
saved in the Secure Vault, so no CI scanner could have run until now.

## Fix in this branch (repo-side, $0, no merge)

`.github/workflows/ci.yml` (in the `test` job, after `test:coverage` + build,
so `coverage/lcov.info` exists):

1. Checkout now uses `fetch-depth: 0` — the scanner needs full history for
   PR new-code detection.
2. A `SonarCloud scan` step using `SonarSource/sonarqube-scan-action@v8.5.1`
   with `SONAR_TOKEN` / `SONAR_HOST_URL=https://sonarcloud.io`. The scanner
   reads `sonar-project.properties` (key `Papa-Bear4216_bear-house-classic`)
   and imports `coverage/lcov.info`, and auto-detects the PR from the
   GitHub Actions context, so a PR run creates a real PR analysis in the
   real project with a real new-code coverage number.
3. The step is gated on a `Check Sonar token` step: if the `SONAR_TOKEN`
   repo secret is absent, it prints a notice and skips — CI stays green.
   No token value is ever printed or committed.

## What the user must do (SonarCloud / GitHub clicks only — no agent can do these)

1. **Create a SonarCloud token** (logged in as the SonarCloud org owner):
   https://sonarcloud.io/account/security — generate a token, copy it once.
   This needs the GitHub login + mobile 2FA approval used on Dec 4.
2. **Add it as a GitHub repo secret** named `SONAR_TOKEN`:
   https://github.com/Papa-Bear4216/bear-house-classic/settings/secrets/actions
   (New repository secret).
3. **Trigger a re-analysis of PR #72**: push any commit to
   `test/sonar-coverage-80`, or re-run the failed/skipped CI job on PR #72.
   Then check the REAL project, not the bot link:
   https://sonarcloud.io/dashboard?id=Papa-Bear4216_bear-house-classic
   — open Pull Requests → #72. Expect a real `new_coverage` number
   (local projection 80.9–86.4%; see `docs/sonar-coverage-80.md`).
   The bot comment will still point at `…_classic2` until step 4.
4. **Only after the classic project shows PR #72 green**, consider removing
   the duplicate: in SonarCloud, open the `…_classic2` project (logged in)
   → Administration → Delete project. **Do not delete it before then** —
   it is currently the only project posting PR check runs, and deleting it
   is irreversible. No agent has deleted it.

## What this does NOT do

- Does not merge PR #72, does not lower the 80% gate, does not exclude
  files, does not change `sonar-project.properties` (key stays
  `Papa-Bear4216_bear-house-classic`), does not spend money, does not
  touch Stripe / Home Assistant / `.env` secrets.
- Binding the real project to GitHub / enabling Automatic Analysis on it
  alone would NOT fix coverage — Automatic Analysis still cannot import
  LCOV. The CI scanner step above is the part that makes coverage real.
