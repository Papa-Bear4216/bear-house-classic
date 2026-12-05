# Bear House Classic SonarCloud remediation plan

**Baseline** `master` at `6fcec56f678778e53ce2429b881fa6c514e6a74f`, analyzed December 4, 2026. Keep the current SonarCloud thresholds throughout these batches. [Quality gate](https://sonarcloud.io/project/quality_gate?id=Papa-Bear4216_bear-house-classic) · [Passing Node 22 CI](https://github.com/Papa-Bear4216/bear-house-classic/actions/runs/47426682972)

## Why the gate failed

| New-code condition | Observed | Required | Evidence |
|---|---:|---:|---|
| Reliability | C | A | 21 bug findings. Eighteen unhandled promises, two numeric JSX conditions, and one identical conditional. |
| Security | B | A | One finding at `src/main.tsx:12` where the parental-consent return writes a URL parameter into session storage. |
| Coverage | 0.0% | ≥80% | CI passed 1,052 tests. The manual analysis imported no LCOV and classified tests as source. Sonar counted 14,820 lines to cover, including test files. |
| Duplicated lines | 4.8% | ≤3% | Sonar counted 2,577 duplicated lines across 54,195 new lines and reported 170 duplicate blocks. |

The project uses a previous-version baseline dated September 10, 2026. Sonar classifies all 63 open findings and 54,195 lines as new against that baseline. Thirty-three findings carry over from the October report. The maintainability and hotspot-review conditions passed. [Open findings](https://sonarcloud.io/project/issues?id=Papa-Bear4216_bear-house-classic) · [Sonar quality gate definitions](https://docs.sonarsource.com/sonarqube-cloud/standards/managing-quality-gates/introduction-to-quality-gates)

## Execution plan

### December 5 checkpoint

- SonarCloud analysis `ec11d940-5e1b-41c6-a5be-52e46f618cbd` imported LCOV for the published `6fcec56` revision and classified Vitest files as tests. SonarCloud recalculated the previous-version baseline to October 8. The gate measured 33.76% new-code coverage and 1.82% duplication. Security remained B and reliability remained C in that baseline. [Published quality gate](https://sonarcloud.io/project/quality_gate?id=Papa-Bear4216_bear-house-classic)
- Skip the duplication refactors in steps 4.2 and 4.3 while duplication remains below 3%. Keep the existing static policy pages and stream parsing behavior.
- The implementation branch adds coverage reporting, applies the reviewed fixes across the report, and tests consent returns, native auth, realtime cleanup, camera ownership, URL normalization, and Hermes action behavior. Node 22 passed 1,078 tests across 115 files, with 31.75% repository line coverage. The mobile wheel preview passed initial focus, arrow navigation, Enter activation, and focus return.
- Measure the branch in SonarCloud and compare issue IDs to the published report before merging. Continue coverage work using the remaining uncovered lines, starting with Hermes action and prompt paths, the server data helpers, and the subscription bridge.

### 1. Establish a comparable baseline

- [ ] Reproduce the existing CI on Node 22 in a fresh checkout of `6fcec56` with `npm ci --ignore-scripts`. Record the test count, typecheck, lint, API validation, and build results. Use this checkout as the comparison point for every batch.
- [ ] Add `@vitest/coverage-v8@4.1.12` to `package.json` and the lockfile. In `vitest.config.ts`, define production coverage for `src`, `api`, and `middleware.ts` and generate text and LCOV reports. Set an explicit production include so untouched files count. Retain the current test patterns and mock environment.
- [ ] Configure the scanner to classify the 112 discovered test files as tests and import `coverage/lcov.info` via `sonar.javascript.lcov.reportPaths`. Preserve production, CI, public policy pages, and Android analysis scope. Verify that the scanner imported LCOV, resolved its paths, and stopped counting `api/chat.test.ts` and `src/lib/custody.test.ts` as uncovered production source. Record the new denominators, exact open IDs, and duplicate blocks before product changes.
- [ ] Use the same project key, scanner settings, quality profile, and new-code baseline for subsequent scans. Review changes in small PRs. If a PR analysis is unavailable while the project is unbound, verify the PR locally and scan the resulting master revision promptly after merge. [Sonar LCOV setup](https://docs.sonarsource.com/sonarqube-cloud/analyzing-source-code/test-coverage/javascript-typescript-test-coverage) · [Sonar source and test scope](https://docs.sonarsource.com/sonarqube-cloud/managing-your-projects/project-analysis/setting-analysis-scope/setting-initial-scope)

### 2. Close the parental-consent security finding

- [ ] Trace `src/main.tsx` through `SettingsModal.tsx` to `api/setup.ts` and `api/_coppaConsent.ts`. The server already checks the guardian, household, child, completed checkout, and single-use verification. Preserve those checks and the existing pending-invite storage contract.
- [ ] Add a focused test for the client return handler and keep `api/_coppaConsent.test.ts` and `api/setup.test.ts` as server regression checks. Cover valid test and live Checkout Session ID formats, absent and invalid IDs, malformed or unavailable storage, and an existing pending invite. Verify that an invalid return leaves a previously valid pending invite intact. Keep payments and auth mocked.
- [ ] Validate the returned identifier before persisting it. Isolate the small storage transformation if needed for testing. Preserve the intended redirect cleanup and valid invite resume. Smoke-test the child invite return in a preview and confirm S8475 closes on the next scan.

### 3. Close the 21 reliability findings

- [ ] First address `src/App.tsx`, `src/lib/householdAuth.ts`, and `src/lib/sync.ts`. Handle rejected listener registration and removal, session loading, and realtime channel cleanup. Test unmount before registration finishes, stale auth results, a household change, reconnect, and a newer queued edit. Preserve the existing household and role checks, and the queue's ordering and conflict behavior.
- [ ] Group the remaining S9383 findings by feature across `BillingPanel`, `CoParentingPanel`, `FinanceHub`, `ChoreScanner`, `ReceiptScanner`, `MealPlanner`, and `WelcomeBackModal`. Trace which function owns errors and loading state. Await actions whose completion drives UI state. For background actions, make error handling explicit and preserve existing cancellation and disabled-state behavior. Smoke-test rejected saves, camera stop and resume, duplicate submission prevention, and retry.
- [ ] Fix the two zero-value JSX conditions in `AdhdFocusHero.tsx` and `RoutinesHub.tsx`. Simplify the routine streak calculation while keeping it reactive to both local and synced routine runs. Verify zero and positive durations, household member changes, and streak refresh after a completed run.
- [ ] Close the two URL-parser performance findings in `api/_urlAllowlist.ts` using one bounded trailing-dot normalization path. Run `api/_urlAllowlist.test.ts` and add a long-input assertion if missing. Preserve the existing host and port policies, IP handling, and allowlist decisions. Rescan and require reliability and security ratings of A before wider cleanup.

### 4. Improve measured coverage and reduce verified duplication

- [ ] Use the corrected baseline to select missing production branches. Start with consent and auth, offline sync, API and outbound URL boundaries, and stream parsing. Add small groups of behavior tests for success, failure, cleanup, and retry. Compare LCOV after each batch. Use the measured gap to size subsequent work toward 80%.
- [ ] Start duplication work with the confirmed shared header and CSS blocks in `public/privacy.html`, `public/terms.html`, and `public/delete-account.html`. Extract the smallest shared static pieces. Verify all three URLs, policy text, anchors and links, dark mode, mobile layout, and direct loading without JavaScript. Rescan before choosing another duplicate family.
- [ ] If the corrected scan still exceeds 3%, take the next largest safe block. The confirmed overlap in `api/_streamBody.ts` is a candidate once `api/_streamBody.test.ts` covers both providers, chunk boundaries, cancellation, failures, and timeout. Preserve provider-specific parsing and response behavior. Recheck the measured duplication gap before considering data or fixture deduplication.

### 5. Close the remaining cleanup and verify each release

- [ ] Apply the 36 S7773 numeric built-in changes with a reviewed mechanical diff. Preserve call arguments, radix, coercion, and numeric sentinel behavior. Run finance, billing, custody, and URL tests.
- [ ] Close the two label findings in `CoParentAddressForm.tsx` and `SettingsModal.tsx` with explicit accessible names. Preserve confidentiality semantics, the same controls and layout, and the existing tab order. Fix the focus target in `MobileActionWheel.tsx` while retaining arrow keys, Enter, Escape, pointer operation, and focus return.
- [ ] Before each merge, pass `npm run typecheck`, `npx --no-install tsc --noEmit`, `npm test`, `npm run lint`, `npm run check:api`, and `npm run build` from locked dependencies. Exercise the changed user flows in a preview. Use an Android debug or device smoke check for auth deep links and camera lifecycle changes.
- [ ] Compare issue IDs and affected files to the previous scan with matching scope. If a batch introduces a finding or regresses an existing flow, correct that batch before moving on. Keep each batch independently revertible. Completion is a SonarCloud scan of the published commit with both ratings at A, coverage at least 80%, duplication at most 3%, and no new open findings introduced by these batches.

**Sizing** Allow 45–90 minutes for the measurement baseline and 2–4 hours for the first security and reliability batches. Size coverage and duplication work from the first corrected scan. Today's 0% coverage cannot establish the actual test gap.
