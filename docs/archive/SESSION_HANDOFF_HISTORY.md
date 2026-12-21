# B09 local pilot ops & T14 engine verified — live pilot remains BLOCKED (checkpoint 3ed19fa + uncommitted 0035)

## Current B09 checkpoint — 2026-12-21T18:26:00Z

- Active ticket: `B09` (approved via `b09_implementation_plan.md`). Clean pre-B09 rollback checkpoint committed at **`3ed19fa`** (`B08` `0033`–`0034`).
- Status: **Local `B09` engineering (`0035`, `T14`, kill-switch, cost ledger, `/admin/pilot`, runbook) VERIFIED.** **`B09` live controlled pilot enrollment remains strictly `BLOCKED` / `CLOSED`** pending explicit founder authorization, live external providers, legal/privacy sign-off, real device tests, and 2 distinct named `MF-182` build-SHA approvals.
- New migration: `db/migrations/0035_b09_pilot_ops.sql` (schema `mf_pilot`, 6 RLS-enforced tables; total `96 tables, 819 columns, 78 definers, 0 exceptions`).
- New module, API, UI & runbook: `packages/pilot/*`, `openapi/pilot.json`, mounted at `/api/v1/pilot/` in `apps/api/src/bootstrap.ts` + allow-listed in `apps/web/app/api/proxy/[...path]/route.ts`, `/admin/pilot` (`36` Next.js routes), and [B09_PILOT_RUNBOOK.md](docs/pilot/B09_PILOT_RUNBOOK.md).
- Verified commands (all PASS): `node tools/audit-schema.mjs` (`96 tables, 819 columns, 78 definers, 0 exceptions`), `node --test packages/pilot/pilot.test.mjs` (`2/2`), `node --test db/b09-pilot.integration.mjs db/b08-governance.integration.mjs db/b07-engagements.integration.mjs db/b06-hiring-vault.integration.mjs` (`5/5`), `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`0001`–`0035`), `node tools/local.mjs --studio-check` (`Studio PASS 1280` & `375`), `pnpm lint`, `pnpm --filter @manfund/web typecheck`, `pnpm --filter @manfund/api build`, `pnpm --filter @manfund/web build` (`36` routes), `pnpm security:scan` (`0` findings, `312` SBOM), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns).
- Local DB note: `%LOCALAPPDATA%\MAN-FUND\local-db` untouched. Stop `studio.ps1` and run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` to back up and apply `0031`–`0035`.
- Exact recovery check: `node --test packages/pilot/pilot.test.mjs db/b09-pilot.integration.mjs`. Next step: review & commit this `B09` slice over `3ed19fa`, then complete external runbook gates in `docs/pilot/B09_PILOT_RUNBOOK.md` before authorizing any real cohort.

# B08 implemented locally — REVIEW (checkpoint d4aa0d3 + uncommitted 0033–0034 B08 slice; beta gate CLOSED)

## Current B08 checkpoint — 2026-12-21T18:11:00Z

- Active ticket: `B08` (approved via `b08_implementation_plan.md`). Clean pre-B08 rollback checkpoint committed at **`d4aa0d3`** (`B07` `0031`–`0032`).
- Status: All `15/15` `B08` rows (`B08`, `MF-013`, `016`, `055`, `056`, `123`, `149`, `151`, `172`, `174`, `176`, `178`, `181`, `182`, `183`) moved to **`REVIEW`** locally. **Beta enrollment defaults `CLOSED` (`MF-182`). `B09` remains `BLOCKED`.** Zero new dependencies. Zero AGPL/GPL code copied.
- New migrations: `db/migrations/0033_b08_privacy_safety_ratelimit.sql` & `db/migrations/0034_b08_incidents_budgets_release.sql` (schema `mf_governance`, 13 RLS-enforced tables; total `90 tables, 771 columns, 70 definers, 0 exceptions`).
- New module & API: `packages/governance/*`, `openapi/governance.json`, mounted at `/api/v1/governance/` in `apps/api/src/bootstrap.ts` + allow-listed in `apps/web/app/api/proxy/[...path]/route.ts`.
- New Studio UI routes (`35` Next.js routes): `/transparency` (public policy v1.0 + confidential report + 16-digit receipt lookup), `/admin/governance` (web-only privileged surface, beta gate, budget watermark, conflict-filtered queue, leak incidents), `<PrivacyRightsCard />` in `/settings/security`, and whistleblower route link in `/safety`.
- Evidence & docs: [B08_RELEASE_READINESS.md](docs/audit/B08_RELEASE_READINESS.md), `docs/evidence/B08-load-benchmark.json`, `docs/evidence/B02-docker-parity.json`.
- Verified commands (all PASS): `node tools/audit-schema.mjs` (`90 tables, 771 columns, 70 definers, 0 exceptions`), `node --test packages/governance/governance.test.mjs` (`4/4`), `node --test db/b08-governance.integration.mjs db/backup-restore.integration.mjs` (`2/2`, `RTO=2099ms`), `node --test db/b07-engagements.integration.mjs db/b06-hiring-vault.integration.mjs` (`3/3`), `node tools/load-test-b08.mjs` (`0 errors`, `warm10 p95=7.13ms`, `warm30 p95=21.22ms`), `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`0001`–`0034`), `node tools/local.mjs --studio-check` (`Studio PASS 1280` & `375`), `pnpm lint`, `pnpm --filter @manfund/web typecheck`, `pnpm --filter @manfund/api build`, `pnpm --filter @manfund/web build` (`35` routes), `pnpm security:scan` (`0` findings, `312` SBOM), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns).
- Local DB / migration risk: `%LOCALAPPDATA%\MAN-FUND\local-db` untouched. Stop `studio.ps1` and run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` to back up and apply `0031`–`0034`.
- Remaining gates before `B09` pilot: human review/commit of `B08` over `d4aa0d3`, `DEF-004`/`REC-10`/`REC-11`/`REC-13`, live Cloudflare/R2/SMTP/DLT SMS, legal/privacy sign-off, clean staging VM, hosted CI, and 2 distinct named `MF-182` release approvals matching the exact build SHA. Exact recovery check: `node --test packages/governance/governance.test.mjs db/b08-governance.integration.mjs`.

# B07 implemented locally — REVIEW (checkpoint 481846e + uncommitted 0031–0032 B07 slice)

## Current B07 checkpoint — 2026-12-21T17:45:00Z

- Active ticket: `B07` (approved via `b07_implementation_plan.md`). Clean pre-B07 rollback checkpoint committed at **`481846e`** (`Checkpoint B06 recovery (0028-0030), phase123 completion, and Studio UI`).
- Status: All `15/15` `B07` rows (`B07`, `MF-015`, `MF-092`, `MF-093`, `MF-094`, `MF-100`, `MF-125`, `MF-128`, `MF-129`, `MF-133`, `MF-136`, `MF-137`, `MF-147`, `MF-148`, `MF-155`) moved to **`REVIEW`** locally. Zero `B08`/`B09` started. Zero new dependencies. Zero AGPL/GPL code copied.
- New migrations: `db/migrations/0031_b07_offers_onboarding.sql` & `db/migrations/0032_b07_vault_docs_board.sql` (schema `mf_engagements`, 15 tables with `ENABLE + FORCE ROW LEVEL SECURITY`, all `SECURITY DEFINER` RPCs pinned to `search_path = pg_catalog`, durable `DENY` audit returns instead of rolling back).
- New module & API: `packages/engagements/*`, `openapi/engagements.json`, mounted at `/api/v1/engagements/` in `apps/api/src/bootstrap.ts` + allow-listed in `apps/web/app/api/proxy/[...path]/route.ts` forwarding `if-match`, `idempotency-key`, `x-safeexambrowser-requesthash`, `x-mf-lockdown-hash`.
- New Studio UI routes (`33` Next.js routes): `/engagements`, `/engagements/[id]` (8-step wizard + deadline review), `/offers/[id]` (side-by-side range + exact `termsHash` acceptance), upgraded `/vault` (`VaultB07Workspace`: Dashboard/Tasks, Folders/Watermarked Previews, Roster, Hash-Chained Audit Log), `Draft / open offer` wired in `/applications`.
- Verified commands (all PASS): `node tools/audit-schema.mjs` (`77 tables, 661 columns, 51 definers, 0 exceptions`), `node --test packages/engagements/engagements.test.mjs` (`5/5`), `node --test db/b07-engagements.integration.mjs` (`1/1`, `T08/T09/T10/T12`), `node --test db/b06-hiring-vault.integration.mjs` (`2/2`), `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`0001`–`0032` + 15 B07 RLS tables + DAG cycle trigger), `node tools/local.mjs --studio-check` (`Studio PASS 1280` & `375`), `pnpm lint`, `pnpm --filter @manfund/web typecheck`, `pnpm --filter @manfund/api build`, `pnpm --filter @manfund/web build` (`33` routes), `pnpm security:scan` (`0` findings, `312` SBOM), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns).
- Local DB / migration risk: `%LOCALAPPDATA%\MAN-FUND\local-db` untouched. Stop `studio.ps1` and run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` to back up and apply `0031`+`0032`.
- Remaining gates (honestly held open): human review & commit of this `B07` slice over `481846e`, real SEB/lockdown client attestation, paid e-sign providers (interface port only), live R2/SMTP/SMS, hosted CI, and `B06` policy gates (`DEF-004`, `REC-10`, `REC-11`, `REC-13` provenance). Next wave after review: `B08` (release hardening, whistleblower, privacy export, DR, beta gate). Exact recovery check: `node --test packages/engagements/engagements.test.mjs db/b07-engagements.integration.mjs`.

# B06 recovery checkpoint — BLOCKED (HOLD / NOT READY for beta or production; 0028 verified locally)

## Active continuation of phases 1 through 3

Final update UTC 2026-12-21T14:42:40Z. `pnpm verify:b021` exit 0 with all builds, lint/typecheck, 190 unit, 15 database, 4 contract, 3 client, 5 scaffold and 2 E2E tests plus startup/tracker. Real provider and multi-account fixtures PASS 2/2, including recovery code use/reuse rejection and cross-tab logout. Security scan PASS with 0 findings and 312 SBOM components. ASVS configured checks PASS 11. No code test remains running. See docs/audit/PHASES_1_3_RESULTS.md for exact scope and historical failures. Phases 1 through 3 remain partially implemented. Next work is a failing MF-087 fixture for agreed opening-level interview plans, logged migration notice and grandfathered applicants. Exact focused command is `node --test db/b06-hiring-vault.integration.mjs`. Keep phases 4 through 7 closed until remaining phase 1 through 3 acceptance is addressed. Earlier progress text below is superseded by this final checkpoint.

UTC 2026-12-21T14:34:16Z. Active B06 stabilization, base revision 198a650ace83812a88fede85d5ff63d745f4bded with preserved working changes. Implemented stale-refresh suppression, cross-tab session revalidation, session-bound Keycloak recovery-code enrollment and migration 0029 draft versioning. Draft editors must pass expectedVersion for existing drafts and retain their local text on 409. No dependencies or owner database changes. No B07 or phases 4 through 7 work started.

Latest completed commands are pnpm test (190 PASS), pnpm lint (exit 0), pnpm build (exit 0), pnpm typecheck (exit 0), node db/docker-parity.mjs (PASS through 0029), pnpm test:integration (15 PASS), and the stopped local upgrade/draft concurrency suite (2 PASS). Multi-account browser test including cross-tab logout passed. Enhanced recovery-code use/replay fixture is still running. Broad phase acceptance remains incomplete. See docs/audit/PHASES_1_3_RESULTS.md for evidence and remaining cases.

Changed in this continuation are apps/web/lib/auth-context.tsx, apps/web/lib/session-refresh.mjs, tools/session-refresh.test.mjs, tools/oidc-flow.test.mjs, apps/web/app/api/auth/oidc/start/route.ts, apps/web/app/api/auth/callback/route.ts, apps/web/app/settings/security/page.tsx, tools/local-reviewer-provider.mjs, tools/reviewer-mfa-browser.py, packages/opportunities/postgres-opportunities.mjs, apps/web/app/opportunities/[id]/page.tsx, apps/web/lib/api.ts, db/migrations/0029_draft_versions.sql, db/local-postgres.mjs, db/docker-parity.mjs, db/b05-opportunities.integration.mjs, tools/multi-account-e2e.py, openapi/opportunities.json and continuity/reuse records. No generated client changes. Saved clusters need a stopped backup-first upgrade before use with 0029. Keep the additive column during reversal or use a compatible stopped backup. Exact next command is node --test db/reviewer-mfa.integration.mjs with pinned Node/Python/PostgreSQL. Lost-device credential lifecycle, complete opening-level plan migrations and trusted reusable credentials remain open. Do not advance to phases 4 through 7 on this evidence alone.

## 2026-12-21 phase 0 baseline

Final update UTC 2026-12-21T14:15:02Z. Docker enabled by owner. Real B04 scanner regression PASS. Full pnpm verify:b021 exit 0 with 189 unit and 15 database tests plus contract/client/scaffold/E2E/local startup. pnpm security:scan PASS with 0 findings and 312 components. Keycloak lifecycle PASS and authentication matrix PASS on sequential retry after a concurrent readiness timeout. Baseline complete locally. Remaining phases 1 through 7 are incomplete. Exact next focused command is node --test db/auth-matrix.integration.mjs in the pinned Node/Python/PostgreSQL environment. No production readiness claim. See docs/audit/PHASE_0_BASELINE.md. Earlier blocker text below is superseded by this final update.

Active B06 stabilization. Current revision 198a650ace83812a88fede85d5ff63d745f4bded plus user working changes. The requested phases 0 through 7 are incomplete. See docs/audit/PHASE_0_BASELINE.md for exact observed results. Changed by this slice are eslint.config.mjs, package.json, tools/run-unit-tests.mjs, tools/security-scan.mjs, tools/security-scan.test.mjs, packages/uploads/postgres-worker.mjs, packages/uploads/clamav-result.test.mjs, db/backup-restore.integration.mjs and continuity records. Build/typecheck passed, 189 unit tests passed, restore drill passed, 14/15 database regressions passed, contract/client/scaffold/E2E/local startup passed. The aggregate verify command has not passed. Current failure is the B04 real upload scanner acceptance. Docker engine pipe is absent. Fixed classification so infrastructure errors remain pending instead of recording malware. Exact next command with pinned environment is node --test db/b04-api.integration.mjs after the local Docker engine and cached scanner image are available. Auth lifecycle, real scanner rerun, restoration replay and phases 1 through 7 are NOT RUN here. No saved owner database, dependencies, migration or generated client changes. Preserve all prior edits and reference files.

## Current recovery slice — 2026-12-21T04:24:13Z (`0028_b06_delegation_outbox.sql` + Keycloak SMTP/Mailpit + Auth Lifecycle PASS)

- Active ticket: `B06` only. Rollback checkpoint commit: **`198a650`** (`Checkpoint B01-B06 recovery baseline (0021-0027, auth matrix, MFA hardening)`). Current tree has uncommitted **`0028`** slice (5 untracked seed refs preserved; **zero `B07` started**).
- Status: **`REC-08`, `REC-09`, and `REC-14` verified locally; `REC-12` at `20/30` scoped `PASS`; `REC-13` column-level `internal_notes` tightened (`decide_application` RPC).** Overall **`B06` remains `BLOCKED` (`HOLD / NOT READY` for production or external beta)** pending `DEF-004`, `REC-10`, `REC-11`, `REC-13` provenance review, remaining `10/30` `AUTH-*` scenarios, hosted CI (user-deferred), live providers, clean VM, load/backup restore, and manual accessibility review.
- Current UI/MFA update (`2026-12-21T06:37:39Z`): rebuilt frontend with Apple Studio Porcelain `design-system.css`, `motion@15.0.3` (`MIT`, `<MotionConfig reducedMotion="user">`), calm 6-item frosted segmented bar + contextual workflow sub-bars, progressive `<Disclosure>` panels on Home/Login/Applications, Google post-broker TOTP MFA flow (`manfund-google-post-broker-mfa` bound live on `google` IdP), and distinct `/reviews` missing-grant vs expired-MFA messages. All `77` proxy routes confirmed used by `apps/web` (`UNUSED_BY_WEB=[]`). Verified: `pnpm lint`, `@manfund/web` build/typecheck, `studio-check` (`1280`/`375` + `axe-core`), `multi-account` (`1/1`), `security:scan` (`0` findings, `312` SBOM), `pnpm audit` (`0` vulns).
- Exact commands and results (Node `v26.15.1`, PG `19.0`, Docker `postgres:19`, `quay.io/keycloak/keycloak:26.8.3`, `axllent/mailpit:latest`):
  - `node tools/configure-local-keycloak-smtp.mjs` → EXIT `0` (`manfund` realm SMTP → `host.docker.internal:1025`, 2 recovery executions enabled)
  - `node --test db/b06-hiring-vault.integration.mjs` → PASS `2/2`
  - `node tools/audit-schema.mjs` → PASS (`58 tables, 451 columns, 24 definers, 0 exceptions`)
  - `WRITE_EVIDENCE=1 node db/docker-parity.mjs` → PASS (`0001`–`0028`)
  - `node --test db/auth-lifecycle.integration.mjs` → PASS `1/1` (`45.2s`, `AUTH-014/016/017/020/021`)
  - `pnpm verify:b021` (clean `apps/web/.next`) → PASS exit `0` (`186/186` unit, `15/15` PG 19, 30 route entries)
  - `node --test db/multi-account.integration.mjs` → PASS `1/1` (`34.7s`)
  - `node tools/local.mjs --studio-check` → PASS (`1280` & `375`)
  - `pnpm security:scan` (`0` findings, `308` SBOM), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns)
- Local DB / migration risk: `%LOCALAPPDATA%\MAN-FUND\local-db` untouched. Stop `studio.ps1` and run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` to back up and apply `0027`+`0028`.
- Next safe action (still inside `B06`, do **NOT** start `B07`): review & commit the `0028` slice over `198a650` (keeping 5 seed refs untracked), then decide `DEF-004` / `REC-10` / `REC-11` before any beta or `B07` authorization. Exact recovery command: `node --test db/b06-hiring-vault.integration.mjs`.

## Previous recovery slice — 2026-12-21T03:47:21Z (`0027_b06_hardening.sql` + `auth-matrix.integration.mjs` verified locally)

- Active ticket: `B06` only. Current Git revision: `fe25fafb0e487db86078d2ee1188dbd007fd534b` plus uncommitted working tree (5 untracked seed refs preserved). **B07 remains closed.**
- Status: `0027_b06_hardening.sql` and full local regression rerun are **complete and verified locally**; **`B06` overall remains `BLOCKED` (`HOLD / NOT READY` for production or controlled beta)** pending delegated coordinator identity, `REC-09`–`REC-14`, `DEF-004`, remaining `15/30` `AUTH-*` scenarios, and manual/live/CI gates.
- Changed in this slice: `db/migrations/0027_b06_hardening.sql`, `packages/hiring/postgres-hiring.mjs`, `db/local-postgres.mjs`, `db/docker-parity.mjs`, `apps/web/lib/api.ts`, `apps/web/app/applications/page.tsx`, `db/b06-hiring-vault.integration.mjs`, `db/auth-matrix.integration.mjs`, `docs/audit/B06_ER_DIAGRAM.mmd`, `docs/evidence/B02-docker-parity.json`, `docs/evidence/B06-acceptance.json`, `docs/audit/DEFECT_REGISTER.md`, `docs/audit/B06_TEST_MATRIX.md`, `docs/audit/B06_REGRESSION_RESULTS.md`, `docs/audit/B06_PRODUCTION_READINESS.md`, `TESTS.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`. (Prior uncommitted OIDC/MFA/B06 recovery files preserved.)
- Exact commands and results (Node `v26.15.1`, PG `19.0`, Docker `postgres:19`, `quay.io/keycloak/keycloak:26.8.3`):
  - `node --test db/b06-hiring-vault.integration.mjs db/local-reviewer-upgrade.integration.mjs tools/local-lock.test.mjs` → PASS `4/4`
  - `node tools/audit-schema.mjs` → PASS (`56 tables, 432 columns, 16 definers, 0 exceptions`)
  - `WRITE_EVIDENCE=1 node db/docker-parity.mjs` → PASS (`0001`–`0027` + RLS + `INTERVIEW_SLOT_CONFLICT` + `IMMUTABLE_REVISION_LEDGER`)
  - `node --test db/auth-matrix.integration.mjs` → PASS `1/1` (`56.5s`, scoped `AUTH-003/010/013/015/018/019/027/030` + helper/discovery `009`/`017`)
  - `pnpm verify:b021` (clean `apps/web/.next`) → PASS exit `0` (`eslint`, 3 builds / 30 Next.js route entries, `typecheck`, `183/183` unit, `14/14` PG `19.0`, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, `test:local`, `check-tracker`)
  - `node --test db/multi-account.integration.mjs` → PASS `1/1` (`32.4s`, 3 Chromium contexts)
  - `node tools/local.mjs --studio-check` → PASS (`Studio PASS 1280` & `375`)
  - `pnpm security:scan` → PASS (`0` findings, `SBOM components=308`); `pnpm check:asvs` → PASS (`11` controls); `pnpm audit --audit-level=low` → PASS (`0` vulns)
- Known NOT RUN / BLOCKED: `db/reviewer-mfa.integration.mjs` not re-executed in this final pass (prior `2026-12-21` pass `72.35s`), `15/30` remaining `AUTH-*` scenarios (recovery codes, live Google linking, provider-side TOTP removal, live expired TOTP prompt, browser provider-side logout completion, multi-tab refresh, refresh-token rotation, SMTP email delivery — Keycloak `VERIFY_EMAIL`/forgot-password needs SMTP pointed at `manfund-mailpit` port `1025`), `REC-09`–`REC-14`, `DEF-004`, hosted CI (user-deferred), clean Windows VM, physical devices, load/backup restore, manual acceptance.
- Local DB / migration risk: `%LOCALAPPDATA%\MAN-FUND\local-db` was **not** modified. Applying `0027` requires stopping `studio.ps1` and running `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` (backup-first, forward-repair only).
- Next safe action (inside `B06`, do **NOT** start `B07`): design and test delegated non-owner coordinator identity + interviewer availability windows for `MF-087`/`MF-088` (`REC-08` remainder), or review & commit the verified `0021`–`0027` working tree checkpoint (keeping the 5 seed refs untracked). Exact next command: `node --test db/b06-hiring-vault.integration.mjs`.

## Previous recovery slice — 2026-12-21T03:01:25Z

- Active ticket: B06 only. Current Git revision: `fe25fafb0e487db86078d2ee1188dbd007fd534b` plus uncommitted working tree. B07 remains closed.
- Status: interrupted/partial, not a release approval. The stale-lock failure is fixed and local interview scheduling controls are implemented and tested. The revision-ledger API population and provider-owned/manual production gates remain incomplete.
- Changed in this slice: `tools/local-lock.mjs`, `tools/local-lock.test.mjs`, `tools/setup-local-reviewer.mjs`, `db/migrations/0026_interview_plans.sql`, `db/local-postgres.mjs`, `db/docker-parity.mjs`, `packages/hiring/postgres-hiring.mjs`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/lib/api.ts`, `db/b06-hiring-vault.integration.mjs`, `FEATURE_TRACKER.csv`, `TESTS.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.
- Last commands and exact results: `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` → `Saved local database upgraded with backup. No reviewer or credential created.` / exit 0; `node --test tools/local-lock.test.mjs db/b06-hiring-vault.integration.mjs db/local-reviewer-upgrade.integration.mjs` → 4 pass, 0 fail; `node tools/check-tracker.mjs` → PASS; `node tools/check-handoff.mjs` → PASS; `pnpm lint` → exit 0; `git diff --check` → exit 0. The earlier aggregate `pnpm verify:b021` also passed (183 unit, 14 PostgreSQL, 4 contract, 3 client, 5 scaffold, 2 E2E).
- Tests not run in this slice: hosted CI, live Google/Keycloak provider switching, clean Windows VM, owner physical-authenticator enrollment, full restore, load/performance and manual acceptance. Marked BLOCKED/NOT RUN rather than PASS.
- Current known failure/gap: the 0026 revision-ledger table/function exists, but API insertion is deliberately not active after the local grant boundary rejected it; `plan_version` on the interview round is authoritative and tested. No external services or credentials were used.
- Current known gap: the 0026 revision-ledger API is now active and tested; schedule/reschedule/cancel write immutable snapshots and the party-scoped revisions endpoint returns them. No external services or credentials were used.
- Exact next command: `node --test db/b06-hiring-vault.integration.mjs`.
- Migration/generated-file risk: 0026 must follow synthetic schema v25 and is backup-first on a stopped saved cluster. Preserve the generated stopped-cluster backup; use forward repair for the revision ledger, never a destructive downgrade. No generated client or lockfile changes were made by this slice.

UTC 2026-12-21T02:42:31Z. Active B06. Local main fe25fafb0e487db86078d2ee1188dbd007fd534b plus uncommitted working tree. No B07. Preserve prior B05 MFA and B06 changes and the unrelated five reference files. No staging, reset or owner database update.

Changed files are listed individually in docs/audit/B06_RECOVERY_SHA256.txt plus docs/audit reports, FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv, DEVELOPER_NOTES.md and SESSION_HANDOFF.md. New migrations 0024 and 0025 need a stopped saved database and explicit backup upgrade. Never run setup against shared data. Application qualifications now require reviewed evidence. No passwords in Git.

Last browser command node tools/local.mjs --studio-check exited 0, Studio PASS 1280 and Studio PASS 375. Final pnpm verify:b021 exit 0, 181 unit, 14 database, 4 contract, 3 client, 5 scaffold and 2 E2E. Real Keycloak, multi-account, Docker 19 parity through 25, focused 15/15 and expanded hiring 1/1 passed. See docs/audit/B06_REGRESSION_RESULTS.md. Earlier failed direct applicant update denial and provider timeout resolved locally. Final metadata checks on 2026-12-21T02:42:39Z passed. pnpm lint exited 0, node tools/check-tracker.mjs reported PASS FEATURE_TRACKER.csv and TESTS.csv, node tools/check-handoff.mjs reported PASS with activeTicket B06, pnpm security:scan found 0 patterns and 308 SBOM components, pnpm check:asvs passed 11 controls. Last validation command git diff --check exited 0.

NOT RUN or BLOCKED: remaining auth cases in docs/audit/B06_TEST_MATRIX.md, delegated reviewer plans and overlaps, reusable credentials, inbox delegation, protected client, mail recovery, live providers, owner physical enrollment, clean VM and bundle, hosted CI, load testing, full restore, manual acceptance. Read docs/audit/B06_PRODUCTION_READINESS.md. No release approval.

Next action: use the pinned environment from docs/audit/B06_REGRESSION_RESULTS.md and run node --test db/b06-hiring-vault.integration.mjs first. Next failing case MF-087/088 should preserve the original interview plan and reject competing coordinator reservations for the same reviewer. Review reviewer identity and scheduling rules before schema changes. Do not advance to B07.

Historical records follow.

# B05 / MF-004 MFA and reviewer setup follow-up verified locally

Operational recovery UTC 2026-12-20T14:27:31Z: reviewer setup was blocked by a stale launcher.lock for PID 16860. That process was absent; PostgreSQL 19 pg_ctl status against the saved data directory printed "no server running"; no postmaster.pid existed. Archived only the lock to launcher.lock.stale-20261220T142731413Z in the same local data directory. Verified active lock absent and data/PG_VERSION retained. No SQL, credentials, account creation or database reset performed. Next exact owner command: .\tools\setup-local-reviewer.ps1. Owner manual acceptance remains BLOCKED / NOT RUN until setup and authenticator enrollment complete. No application code changed or regression tests rerun for this operational repair.

UTC 2026-12-20T14:16:35.729985+00:00. Active ticket for this session B05 / MF-004. Current Git revision fe25fafb0e487db86078d2ee1188dbd007fd534b, uncommitted working tree. Concurrent B06 work and its REVIEW checkpoint below are preserved. User committed fe25faf during this work; inspect its intervening changes before any commit. This session did not stage/commit, implement B06 or start B07. Preserve the five unrelated untracked references.

Current change complete locally: Security authenticator setup/verification, account/session-bound OIDC step-up, trusted provider MFA assertion persistence, private timed local reviewer assignment, credential-generation/setup command and safe explicit saved-data upgrade with backup. No global admin account or password is shipped. Owner operational setup remains NOT RUN until the saved launcher is stopped and the owner runs .\tools\setup-local-reviewer.ps1, saves its generated password privately and enrolls their own authenticator. Login username local-reviewer through the app Keycloak button. See docs/local-reviewer-login.md.

Changed files in this slice: apps/web/app/admin/review/page.tsx, apps/web/app/api/auth/callback/route.ts, apps/web/app/api/auth/oidc/start/route.ts, apps/web/app/settings/security/page.tsx, apps/web/lib/auth-context.tsx, packages/identity/postgres-auth.mjs, packages/identity/provider-mfa.mjs, packages/identity/provider-mfa.d.mts, db/migrations/0021_provider_mfa_reviewer.sql, db/local-postgres.mjs, db/b04-browser.mjs, tools/local.mjs, tools/oidc-flow.test.mjs, tools/reviewer-mfa.test.mjs, db/provider-mfa.integration.mjs, db/local-reviewer-upgrade.integration.mjs, db/reviewer-mfa.integration.mjs, tools/local-reviewer-provider.mjs, tools/setup-local-reviewer.mjs, tools/setup-local-reviewer.ps1, tools/test-reviewer-mfa.ps1, tools/reviewer-mfa-browser.py, docs/local-reviewer-login.md, docs/review-workspace-testing.md, FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv, DEVELOPER_NOTES.md, SESSION_HANDOFF.md, docs/evidence/B05-reviewer-mfa.json. Preserve all concurrent user B06 files and edits, existing migration 0020 and references CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv, TEAM.txt. No dependency/lockfile or generated health-client change by this slice.

Last completed functional command node tools/local.mjs --studio-check exited 0, Studio PASS 1280 and Studio PASS 375. Final pnpm verify:b021 exited 0: 173 unit, 14 PostgreSQL, contract/client/scaffold/E2E/local startup, lint/build/typecheck. node --test tools/reviewer-mfa.test.mjs tools/oidc-flow.test.mjs db/provider-mfa.integration.mjs db/local-reviewer-upgrade.integration.mjs exited 0, 7/7. node --test db/reviewer-mfa.integration.mjs exited 0, 1/1, real enrollment/wrong-code rejection/fresh step-up/independent project approval. Setup JavaScript/PowerShell syntax checks passed. No known current local functional failure. Earlier missing .next build during concurrent verification was resolved by a full successful rerun.

Migration risk: new additive 0021. Saved-data setup refuses running launchers, makes a sibling backup before explicit upgrade and does not replay seeds. The shared launcher also has user-authored 0022-0023; preserve those and their checkpoint. No existing owner's database or provider account was changed in this session. Test fixtures were disposable.

NOT RUN / BLOCKED: owner's actual reviewer creation/login/physical authenticator; real Google/production-provider acceptance; hosted CI user-deferred; clean Windows VM and regenerated offline bundle. No external provider contacted. The setup uses existing local bootstrap administration in memory and shows only a newly generated reviewer password; no password, seed, token or real identity evidence is stored in Git.

Next action: owner stops saved launcher, runs .\tools\setup-local-reviewer.ps1, starts .\tools\studio.ps1, signs in with local-reviewer and the terminal-generated password, enrolls authenticator and chooses Security -> Verify MFA -> Open review workspace. Exact recovery test command: node --test tools/reviewer-mfa.test.mjs tools/oidc-flow.test.mjs db/provider-mfa.integration.mjs db/local-reviewer-upgrade.integration.mjs. Do not begin another ticket from this handoff. Review and commit this slice together with the preserved concurrent checkpoint only when appropriate; no reset.

Historical and concurrent handoff follows.

Final metadata checks passed: node tools/check-tracker.mjs, node tools/check-handoff.mjs, pnpm security:scan (0 findings; 308 components in the concurrently changing lockfile), pnpm check:asvs (11 controls), and git diff --check. Concurrent user changes after the functional test snapshot include unrelated UI/dependency work; those are preserved and are not a new acceptance claim by this MFA slice. The complete functional command results and code hashes are recorded in docs/evidence/B05-reviewer-mfa.json. The actual owner's reviewer setup and physical authenticator remain NOT RUN.

# B06 progressive workflow & multi-account social flow complete — REVIEW (fe25faf base)

UTC `2026-12-20T14:25:30Z`. Active ticket **`B06`**. Branch `main`. Base commit **`fe25faf`** (`fe25faf-wt-b06`; preserved pre-existing `0021_provider_mfa_reviewer.sql`/OIDC MFA edits + 5 untracked seed refs). **No `B07` started.**
- **Major workflow & state-management upgrades (MIT reuse recorded in `REUSE.csv`):**
  - `@tanstack/react-query@5.108.9` (`QueryProvider` keyed strictly by `accountId`, wiped on sign-out/account switch in `auth-context.tsx`).
  - `apps/web/lib/workflow-machine.ts` (`XState v5`): strict URL-step guards for `/opportunities` (redirects to `/projects?reason=create_project_first` with 0 projects), `/applications` (`?step=interviews` locked until `SHORTLISTED`/`INTERVIEWING`, redirects to `?step=review`), `/vault` (`?step=grants` locked until owned Vault exists, redirects to `?step=create`), and `/opportunities/[id]` (`1. Draft & basis` → `2. Consent & formal B06 submit` into `mf_hiring.application`).
  - `apps/web/components/home-dashboard.tsx`: live cross-account **Live role calls** & **Community creators** feeds + live unread notification badge.
  - Added 3-context Chromium E2E: `db/multi-account.integration.mjs` + `tools/multi-account-e2e.py`.
- **Tracker hygiene:** verified `82/82` `B01`–`B06` rows at `REVIEW` (`0` stale `"Write a failing case..."` entries); `B07`–`B09` untouched; 3 honest external/manual `B05` gates stay `NOT RUN`/`BLOCKED` in `TESTS.csv`.
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node --test apps/web/lib/workflow-machine.test.mjs apps/web/lib/onboarding-machine.test.mjs` (`11/11 PASS`)
  - `STUDIO_PYTHON=... node --test db/multi-account.integration.mjs` (`PASS`, 3 isolated Chromium contexts A/B/C)
  - `pnpm verify:b021` (`PASS`, `178/178` unit, `14/14` PG 19 RLS, 28 web routes, lint, typecheck, contract/client/scaffold/E2E/`test:local`/`check-tracker`)
  - `./tools/studio.ps1 -Check` (`Studio PASS 1280` & `375`, full `axe-core`, URL guards, live feeds, `DEF-006` CSRF `403`)
  - `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`PASS`, `0001`–`0023` + RLS + B06 `CHECK`/unique)
  - `pnpm security:scan` (`0` findings, `SBOM components=308`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns).
- **Evidence:** `docs/evidence/B06-acceptance.json`, `docs/evidence/B02-docker-parity.json`.
- **NOT RUN / Human Gates:** commit `B06` checkpoint, separate review of pre-existing `0021_provider_mfa_reviewer.sql` local-reviewer edits, live external providers, hosted CI (user-deferred), clean Windows VM, physical phones.
- **Next safe action:** Human review & commit of `B06` over `fe25faf` (keeping the 5 untracked seed refs untracked). Do **NOT** start `B07`.

Historical handoff follows.

# B06 complete locally — REVIEW (fe25faf base; 0022–0023, hiring API, Vault, notifications & UI verified)

UTC `2026-12-20T14:08:00Z`. Active ticket **`B06`**. Branch `main`. Base commit **`fe25faf`** (`fe25faf-wt-b06`; uncommitted `B06` + preserved pre-existing `0021_provider_mfa_reviewer.sql`/OIDC MFA edits + 5 untracked seed refs). **No `B07` started.**
- **Scope delivered & moved to `REVIEW` (`17` rows: `B06` + `MF-037`, `MF-052`, `MF-083`, `MF-084`, `MF-085`, `MF-086`, `MF-087`, `MF-088`, `MF-096`, `MF-097`, `MF-098`, `MF-119`, `MF-121`, `MF-122`, `MF-124`, `MF-166`):**
  - Migrations: `db/migrations/0022_b06_applications.sql` & `db/migrations/0023_b06_vault.sql` (preserving pre-existing `0021_provider_mfa_reviewer.sql`). Includes least-privilege `SECURITY DEFINER` helpers `published_opportunity_owner`, `list_my_applications`, `enqueue_notification`, and `list_my_vaults`.
  - Backend/API: `packages/hiring/{hiring,hiring.test,postgres-hiring,hiring-http}.mjs`, `hiring-http.d.mts`, `openapi/hiring.json`, mounted at `/api/v1/hiring/` in `apps/api/src/bootstrap.ts`, allowlisted in `apps/web/app/api/proxy/[...path]/route.ts`, guarded in `apps/web/proxy.ts` & `apps/web/lib/onboarding-machine.ts`.
  - Frontend UI: `apps/web/app/applications/page.tsx`, `apps/web/app/vault/page.tsx`, `apps/web/app/settings/notifications/page.tsx`, plus `/opportunities/[id]` link, bell icon & `en`/`te`/`hi` nav labels (`app-shell.tsx`, `i18n.tsx`, `api.ts`, `design-system.css`).
  - Tests: `db/b06-hiring-vault.integration.mjs` (added to `test:integration`), `db/docker-parity.mjs` (`0001`–`0023`), `tools/studio-check.py` (B06 routes + locked mandatory alerts).
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node --test packages/hiring/hiring.test.mjs db/b06-hiring-vault.integration.mjs` (`5/5 PASS`)
  - `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`PASS`, `0001`–`0023` + RLS + B06 CHECK/unique)
  - `pnpm verify:b021` (`PASS`, `173/173` unit, `14/14` PG 19 RLS, 28 web routes, lint, typecheck, contract/client/scaffold/E2E/`test:local`/`check-tracker`)
  - `./tools/studio.ps1 -Check` (`Studio PASS 1280` & `375`, full `axe-core` incl. `color-contrast` & `aria-valid-attr-value`)
  - `.\tools\test-reviews.ps1` (`PASS 1280/375`, `AT-B05-PG 1/1 PASS`)
  - `.\tools\test-returning-users.ps1` (`13/13 PASS 1280/375`; earlier run hit transient `375px` redirect timeout)
  - `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns).
- **Evidence:** `docs/evidence/B06-acceptance.json`, `docs/evidence/B02-docker-parity.json`.
- **Important local DB notice:** Existing `%LOCALAPPDATA%\MAN-FUND\local-db` (pre-`0022`) was left untouched. `db/local-postgres.mjs` supports explicit `upgradeLocal: true` with automatic backup for `0021`–`0023`.
- **NOT RUN / Human Gates before `B07` or Live:** human review & commit of `B06` (+ separate review of pre-existing uncommitted `0021_provider_mfa_reviewer.sql`/OIDC MFA edits), live external providers (SMTP/SMS/R2/ClamAV/Google OAuth), hosted CI (user-deferred), clean Windows VM, physical phones.
- **Next safe action:** Human review & commit of `B06` over `fe25faf` (keeping the 5 untracked seed refs untracked). Do **NOT** start `B07` until explicitly authorized.

Historical handoff follows.

# B05 final hardening complete — REVIEW (c1b7978 committed; DEF-007/012/015, MF-023/040 & persistent DB verified)

UTC `2026-12-20T13:40:30Z`. Active ticket **`B05`**. Branch `main`. Base commit **`c1b7978`** (uncommitted `c1b7978-wt-final-hardening`; 5 untracked seed refs preserved). **No `B06` started.**
- **Checkpoint committed:** `c1b7978` (`41 files changed, +1475/-146`, preserving all 5 untracked seed refs).
- **All `B01`–`B05` technical defects resolved & verified locally (`14/15` verified; `DEF-004` policy gate documented in `DECISIONS.md`):**
  - `DEF-007`: fail-closed `OIDC_COOKIE_SECRET`/`SEARCH_CURSOR_SECRET` in `MANFUND_MODE=live`, shared per-launch secrets in `tools/local.mjs`, `x-correlation-id` + redacted `application/problem+json` fallback in `apps/api/src/bootstrap.ts`, `apps/worker` `--poll` mode (`mf_processor`).
  - `DEF-012`: mandatory positive integer `expectedVersion` on `opportunities/transition` (`400`/`409`).
  - `DEF-015`: removed unused `services.postgres` from `.github/workflows/ci.yml`.
  - `DEF-001` extended: revoked MFA `403` verified on `b04_admin` and `review_badge` as well as `b05_admin`.
  - `MF-023` & `MF-040` moved `BLOCKED` → **`REVIEW`** (`PASS` locally in `TESTS.csv`, PG 19 + Chromium `1280/375`).
- **Verification observed (Node `v26.15.1`, PG `19.0`):** `pnpm verify:b021` (`PASS`, `167/167` unit, `13/13` PG 19), `MANFUND_B04_BROWSER=1 node --test db/b04-api.integration.mjs` (`PASS 1280/375`), `.\tools\test-returning-users.ps1` (`12/12 PASS 1280/375`), `./tools/studio.ps1 -Check` (`Studio PASS 1280/375`), `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns).
- **Evidence:** `docs/evidence/B05-final-hardening.json`, `docs/evidence/B05-hardening.json`, `docs/evidence/B02-docker-parity.json`, `docs/audit/DEFECT_REGISTER.md`.
- **Important local DB notice:** Existing `%LOCALAPPDATA%\MAN-FUND\local-db` (with `launcher.lock`) was preserved untouched. Restarting against that pre-`0020` folder will safely refuse to mutate it — back up/export or start a fresh persistent directory via `MANFUND_LOCAL_DATA`.
- **NOT RUN / Human Gates before `B06` or Live:** `DEF-004` policy decision (global-by-capability vs per-case `officer_grant`), sign-off on `0020_audit_hardening.sql`, hosted CI (user-deferred), live external providers, clean Windows VM, physical phones.
- **Next safe action:** Human review & commit of `c1b7978-wt-final-hardening`, confirm `DEF-004` + `0020` sign-off, then explicitly authorize **`B06`**.

Historical handoff follows.

# B05 returning-user login and persistence repair verified locally

UTC 2026-12-20T13:24:36.004251+00:00. Active ticket B05. Current Git revision fc953b27e145f24033ec70d0b93d3f82770bf3d9; uncommitted working tree with pre-existing user hardening changes and staged runner rename preserved. No new commit or staging performed. No B06 started.

Current change complete locally: existing completed identity returns home; new/incomplete identity resumes its own gates; normal launcher retains local PostgreSQL data between starts; saved profile/craft/languages/skills/availability/credentials survive complete DB restart. Login and me share saved stage reads. Expired identity assertions renew on fresh trusted login. Provider requests ask for Google account selection or fresh Keycloak login, and UI follows provider logout after revocation/cookie clearing. No implicit account linking or bypass of contact/consent gates.

Changed files for this slice: apps/web/app/api/auth/callback/route.ts, apps/web/app/api/auth/oidc/start/route.ts, apps/web/app/api/auth/oidc/logout/route.ts, apps/web/app/login/page.tsx, apps/web/components/app-shell.tsx, apps/web/lib/auth-context.tsx, apps/web/lib/onboarding-machine.ts, apps/web/lib/onboarding-machine.test.mjs, packages/identity/postgres-auth.mjs, db/disposable.mjs, db/local-postgres.mjs, tools/local.mjs, openapi/auth.json, db/returning-user.integration.mjs, tools/oidc-flow.test.mjs, tools/returning-user-browser.py, tools/test-returning-users.ps1, docs/returning-user-testing.md, FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv, DEVELOPER_NOTES.md, SESSION_HANDOFF.md, docs/evidence/B05-returning-login.json. Pre-existing unrelated changes remain untouched, including migration 0020 and review/opportunity hardening. Preserve CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt.

Last completed functional command: node tools/local.mjs --studio-check, exit 0, Studio PASS 1280 and Studio PASS 375. Final focused command: node --test apps/web/lib/onboarding-machine.test.mjs tools/oidc-flow.test.mjs tools/logout-session.test.mjs db/returning-user.integration.mjs, with MANFUND_RETURNING_BROWSER=1 and pinned Node/PG/Python, exit 0, tests 12 pass 12 fail 0, Returning/new account browser PASS 1280 and PASS 375. pnpm verify:b021 exit 0 (167 unit, 13 PostgreSQL, contract/client/scaffold/E2E/local startup checks). pnpm security:scan exit 0, zero findings; pnpm check:asvs exit 0, 11 controls. Current known local failure: none. Earlier duplicate cleanup failure was repaired. Exact evidence: docs/evidence/B05-returning-login.json.

Tests NOT RUN / blockers: live Google/Keycloak realm account switching BLOCKED under no-live-provider constraint; hosted CI user-deferred; separate clean Windows VM, rebuilt offline bundle and import of old disposable-instance data NOT RUN. Existing B05 audit acceptance blockers remain; this is not production signoff. Current user server was left running untouched. Do not stop an old disposable launcher containing needed data before preserving/exporting it. New saved data defaults outside Git to %LOCALAPPDATA%\MAN-FUND\local-db. Existing directory mismatch must fail without reseeding; review forward migration rather than deleting it.

Next action: inspect this repair alongside the preserved user diff; rerun .\tools\test-returning-users.ps1 if necessary. No new ticket. Exact recovery command: .\tools\test-returning-users.ps1. No new dependency, lockfile, migration or generated-client change in this slice. Rollback only these auth/launcher edits while retaining saved data and user hardening.

Final documentation validation: node tools/check-tracker.mjs and node tools/check-handoff.mjs printed PASS, pnpm security:scan printed PASS with zero findings and 306 components, and git diff --check exited 0. Generated health client and lockfile have no diff. The existing staged runner rename remains the only staged change. Last command before this handoff receipt was git diff --cached --name-status, exit 0, showing only that preserved rename.

Historical handoff follows.

# B05 final hardening complete — REVIEW (c1b7978 committed; DEF-007/012/015, MF-023/040 & persistent DB verified)

UTC `2026-12-20T13:40:30Z`. Active ticket **`B05`**. Branch `main`. Base commit **`c1b7978`** (uncommitted `c1b7978-wt-final-hardening`; 5 untracked seed refs preserved). **No `B06` started.**
- **Checkpoint committed:** `c1b7978` (`41 files changed, +1475/-146`, preserving all 5 untracked seed refs).
- **All `B01`–`B05` technical defects resolved & verified locally (`14/15` verified; `DEF-004` policy gate documented in `DECISIONS.md`):**
  - `DEF-007`: fail-closed `OIDC_COOKIE_SECRET`/`SEARCH_CURSOR_SECRET` in `MANFUND_MODE=live`, shared per-launch secrets in `tools/local.mjs`, `x-correlation-id` + redacted `application/problem+json` fallback in `apps/api/src/bootstrap.ts`, `apps/worker` `--poll` mode (`mf_processor`).
  - `DEF-012`: mandatory positive integer `expectedVersion` on `opportunities/transition` (`400`/`409`).
  - `DEF-015`: removed unused `services.postgres` from `.github/workflows/ci.yml`.
  - `DEF-001` extended: revoked MFA `403` verified on `b04_admin` and `review_badge` as well as `b05_admin`.
  - `MF-023` & `MF-040` moved `BLOCKED` → **`REVIEW`** (`PASS` locally in `TESTS.csv`, PG 19 + Chromium `1280/375`).
- **Verification observed (Node `v26.15.1`, PG `19.0`):** `pnpm verify:b021` (`PASS`, `167/167` unit, `13/13` PG 19), `MANFUND_B04_BROWSER=1 node --test db/b04-api.integration.mjs` (`PASS 1280/375`), `.\tools\test-returning-users.ps1` (`12/12 PASS 1280/375`), `./tools/studio.ps1 -Check` (`Studio PASS 1280/375`), `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns).
- **Evidence:** `docs/evidence/B05-final-hardening.json`, `docs/evidence/B05-hardening.json`, `docs/evidence/B02-docker-parity.json`, `docs/audit/DEFECT_REGISTER.md`.
- **Important local DB notice:** Existing `%LOCALAPPDATA%\MAN-FUND\local-db` (with `launcher.lock`) was preserved untouched. Restarting against that pre-`0020` folder will safely refuse to mutate it — back up/export or start a fresh persistent directory via `MANFUND_LOCAL_DATA`.
- **NOT RUN / Human Gates before `B06` or Live:** `DEF-004` policy decision (global-by-capability vs per-case `officer_grant`), sign-off on `0020_audit_hardening.sql`, hosted CI (user-deferred), live external providers, clean Windows VM, physical phones.
- **Next safe action:** Human review & commit of `c1b7978-wt-final-hardening`, confirm `DEF-004` + `0020` sign-off, then explicitly authorize **`B06`**.

Historical handoff follows.

# B01–B05 security remediation & hardening cycle 1 complete — REVIEW (0020_audit_hardening.sql, P0/P1 verified locally)

UTC `2026-12-20T12:29:30Z`. Active ticket **`B05`** (hardening `B01`–`B05`). Branch `main`. Base HEAD **`fc953b2`** (uncommitted `fc953b2-wt-hardening`; 5 untracked seed refs preserved). **No `B06` started.**
- **All P0 defects & core P1 ownership/CSRF/tracker defects fixed and verified locally:** `DEF-001` (`m.revoked_at IS NULL` in `review_badge`/`b04_admin`/`b05_admin`), `DEF-002` (required `expectedVersion` + `409 REVISION_CONFLICT` + UI payload), `DEF-003` (split `attempt` RLS + immutable trigger), `DEF-005` (`TESTS.csv` / `FEATURE_TRACKER.csv` / `asvs-threat-model.md` reconciled), `DEF-006` (CSRF rejects mismatched `Origin` even with `x-mf-csrf: 1`), `DEF-008` (self-evaluation `403`), `DEF-009` (`assessments/tasks` owner check `404`), `DEF-010` (`room-invite` owner check `404`), `DEF-011` (`drafts/submit` duplicate `409`), `DEF-013` (`submit_appeal` `SECURITY DEFINER`), `DEF-014` (`tools/review-flow-runner.mjs`, 0 recursive warnings).
- **Additive migration:** `db/migrations/0020_audit_hardening.sql` (disposable PG 19 + Docker `postgres:19` only; **never executed on production/shared DB**).
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `29.10.2`):**
  - `node --test db/b05-opportunities.integration.mjs` (`1/1 PASS`, red `200 !== 400` → green)
  - `pnpm verify:b021` (`PASS`, `163/163` unit with 0 warnings, `13/13` PG 19 RLS, 25 web routes, contract/client/scaffold/E2E/`test:local`/`check-tracker`)
  - `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`PASS`, `0001`–`0020` + RLS)
  - `.\tools\test-reviews.ps1` (`PASS`, `1280` & `375`, `AT-B05-PG 1/1 PASS`)
  - `./tools/studio.ps1 -Check` (`Studio PASS 1280 & 375` incl. `DEF-006` CSRF `403` + full `axe-core` `color-contrast`)
  - `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns)
- **Evidence:** `docs/evidence/B05-hardening.json`, `docs/evidence/B02-docker-parity.json`, `docs/audit/DEFECT_REGISTER.md`.
- **B05 readiness decision:** **`NOT READY` for production / `B06`** pending human review of `0020_audit_hardening.sql`, open `DEF-004`/`DEF-007`/`DEF-012`/`DEF-015`, `MF-023`/`MF-040` acceptance (`BLOCKED`), hosted CI, live providers, and clean Windows VM.
- **Next safe action:** Human review & commit of this hardened `B01`–`B05` checkpoint over `fc953b2`, then resolve `DEF-004`/`DEF-007`/`DEF-012`/`DEF-015` and `MF-023`/`MF-040` before authorizing `B06`.

Historical handoff follows.

# B05 permission-based review workflow

Implementation checkpoint committed locally as 588251b311fbd796af7e83d6c2b6ac342cea0262. Last checkpoint command git commit -m 'Use permission-based review workspaces and test ordinary reviewers' exited 0. Tracked working tree is clean at that checkpoint; the five unrelated untracked references remain preserved. This receipt changes continuity metadata only.

UTC 2026-12-20T10:59:59.573109+00:00. Active ticket B05. Base Git revision 46e5964fe3f1720d44f5548551c1116d6284ad54. Current change implemented in the working tree; final review rerun recorded in docs/evidence/B05-permission-review.json. No B06 started. Preserve five unrelated untracked reference files CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt.

Changed files: apps/web/app/admin/profile/page.tsx, apps/web/app/admin/review/page.tsx, apps/web/app/portfolio/page.tsx, apps/web/app/projects/page.tsx, apps/web/lib/api.ts, apps/web/lib/onboarding-machine.test.mjs, apps/web/lib/onboarding-machine.ts, apps/web/proxy.ts, db/b04-browser.mjs, db/b05-opportunities.integration.mjs, package.json, tools/b04-admin-browser.py, tools/studio-check.py, apps/web/app/reviews/page.tsx, apps/web/app/reviews/profile/page.tsx, tools/review-user-browser.py, tools/test-review-flow.mjs, tools/test-reviews.ps1, FEATURE_TRACKER.csv, TESTS.csv, DEVELOPER_NOTES.md, DECISIONS.md, SESSION_HANDOFF.md and docs/evidence/B05-permission-review.json.

Last successful recovery command .\tools\test-reviews.ps1 exited 0: three application builds passed, Permission-based reviewer browser PASS 1280 and PASS 375, PostgreSQL integration tests 1 pass 1 fail 0. The unauthenticated canonical review route now returns 307 to login. Earlier failure was HTTP 200 instead of 307, repaired in proxy matcher. Other observed regression results: node tools/local.mjs --studio-check exit 0, Studio PASS 1280 and Studio PASS 375; pnpm lint and pnpm typecheck exit 0; pnpm test 164/164; pnpm test:integration 13/13. Last documentation checks node tools/check-tracker.mjs, node tools/check-handoff.mjs and git diff --check exited 0.

Next action: inspect checkpoint and test locally with .\tools\test-reviews.ps1 (optional -ShowBrowser). Review workspace is /reviews; craft/reel workspace is /reviews/profile. Legacy /admin URLs work. Ordinary permitted users with active MFA review others; current user is not implicitly granted access. Self-review stays prohibited. No global admin or Studio Vault required.

Known blockers and NOT RUN: hosted CI deferred by user; live providers, completed separate Windows environment verification and headed browser mode NOT RUN. No new dependencies, migrations, generated clients or credentials. No current known functional failure after green review rerun. Rollback this slice only; existing schema and API remain compatible. No further ticket authorized.

Historical handoff follows.

# B05 onboarding recovery verified locally

Implementation committed locally as 6e704b32dffd2f9d3cfebff214c676f7a5d0cff9. This receipt update changes metadata only. Five unrelated reference files remain untracked and preserved.
Next safe action is to inspect that checkpoint and resume only the recorded ticket. No B06 work is authorized in this continuation.

UTC 2026-12-20T09:33:41.231535+00:00. Active ticket B05. Base Git revision 5fe0d5b101ed883f95554bb0bbeab9ffce4bae80. Existing user B05 working changes are preserved. No B06 work started. Local commit authorized; GitHub publication and hosted CI deferred by user.

The reported handle dead-end is repaired. Wizard substeps recover from stored completion/skip records. Optional fields have explicit skips, and craft must be selected from the active catalogue. Reserved handles advance to profile creation and cannot reopen reservation by URL or refresh.

Last completed command was node tools/local.mjs --studio-check. Exact result was Studio PASS 1280 and Studio PASS 375, exit 0. pnpm verify:b021 also passed. Evidence and source hashes are in docs/evidence/B05-onboarding-recovery.json. Final tracker, handoff and whitespace checks passed, and pnpm test passed 163/163. Last checkpoint command was git commit -m "Fix persisted onboarding progression and checkpoint local B05 work", exit 0, implementation revision 6e704b32dffd2f9d3cfebff214c676f7a5d0cff9.

NOT RUN are hosted CI (user-deferred), live providers and completed clean Windows Sandbox verification. The prior interrupted Sandbox run has no final PASS marker. No credentials or live application integrations were added.

Next recovery command is node --test apps/web/lib/onboarding-machine.test.mjs packages/profile/onboarding.test.mjs using the pinned Node runtime. No new ticket starts in this continuation. Preserve existing migrations, dependency changes and unrelated reference files. No generated client change or new migration was required by this repair.

Historical handoff follows

# B05 progressive XState v5 auth gates, proxy.ts redirects, clean logged-out entry — REVIEW (160/160 unit, 13/13 PG 19, Studio 1280/375 PASS)

UTC 2026-12-20T08:56:00Z. Active ticket B05. Branch `main`. Base HEAD **`5fe0d5b`** (uncommitted `5fe0d5b-wt-b05-gates`; 5 untracked seed refs preserved). No `B06` work started.
- **Installed & recorded (`REUSE.csv` `R40`, MIT, `0` vulns):** `xstate@5.33.5` in `@manfund/web`.
- **Progressive gatekeeping & UX fixes (Instagram/LinkedIn-style screen-by-screen unlocking):**
  - `packages/identity/postgres-auth.mjs`: `GET /api/v1/auth/me` returns server-authoritative `handle`, `hasHandle`, `hasProfile`, and `stage` (inside a `SAVEPOINT` for backward compatibility with pre-`0007` DBs).
  - `apps/web/lib/onboarding-machine.ts` (+ `onboarding-machine.test.mjs`, `3/3 PASS`): XState v5 state machine (`CHECKING` → `UNAUTHENTICATED` → `NEEDS_EMAIL_VERIFY` → `NEEDS_PHONE_OTP` → `NEEDS_CONSENT` → `NEEDS_ONBOARDING` → `NEEDS_PROFILE` → `READY`) with safe `sanitizeNextPath()`.
  - `apps/web/proxy.ts`: Next.js 16 edge guard (`R26`, MIT; replaces deprecated `middleware.ts` with zero warnings) returning `307` redirects to `/login?next=<path>` before rendering protected page HTML when unauthenticated.
  - `apps/web/lib/auth-context.tsx`: wired directly to XState v5 actor synced to server-authoritative `auth/me`.
  - `apps/web/components/app-shell.tsx`: hides all workspace nav links while logged out or mid-onboarding; shows centered `Step X of 5 · <Label>` pill during onboarding; unlocks full nav only at `READY`; wraps `<RouteGuardSync>` in `<Suspense>` using `useSearchParams()` so soft `?step=` syncs never stall; hard-navigates `window.location.replace('/login')` on logout to clear client memory and avoid stale `?next=`.
  - `apps/web/components/home-entry.tsx` & `apps/web/app/page.tsx`: clean split Sign-in/Welcome entry screen while logged out (preserving `data-ready` + `en`/`te`/`hi` SSR status strings for `tools/local.mjs` and `db/b021.integration.mjs`); shows full `HomeDashboard` only when `READY`.
  - `apps/web/app/design-system.css`: fixed header button wrapping (`white-space: nowrap; flex-shrink: 0`), added `.mf-step-pill` & responsive `.mf-auth-split` layout.
  - `apps/web/app/signup/page.tsx`, `login/page.tsx`, `onboarding/page.tsx`, `profile/edit/page.tsx`, `social-auth.tsx`, `home-dashboard.tsx`: removed dev jargon, added **Resend token** recovery button on Step 2 (`/signup?step=email`), auto-advanced URL params and called `refresh()` on handle reserve & profile save so nav unlocks instantaneously.
  - Cleaned stale notes in `FEATURE_TRACKER.csv` (`0016-0019`, `/admin/review` & `/admin/profile` accurate status; all 200 MF rows + `B09` preserved for `check-tracker.mjs`).
- **Verification observed (Node `v26.15.1`, PG `19.0`):**
  - `pnpm verify:b021` → **PASS exit `0`** (`lint`, `3` builds incl. `23` Next.js routes & `ƒ Proxy (Middleware)`, strict `typecheck`, **`160/160` unit**, **`13/13` PG 19 RLS**, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, `test:local`, `check-tracker`).
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (proves clean logged-out `/`, zero leaked nav links, 1-line header buttons, all 7 `proxy.ts` unauthenticated redirects, Gates 1–5 bounce redirects, resend email token recovery, instant nav unlock at profile save, hard logout redirect, `B03`–`B05` E2E, and full `axe-core` incl. `color-contrast`).
  - `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns), `node tools/check-tracker.mjs` (`PASS`), `git diff --check` (`PASS`).
  - `node db/docker-parity.mjs`: unchanged SQL (`0001`–`0019` + RLS PASS from prior run; no SQL edits this slice).
- **Evidence:** `docs/evidence/B05-acceptance.json`, `docs/evidence/B02-docker-parity.json`.
- **NOT RUN:** `B06` Vault/applications review/interviews/offers, hosted CI, live external providers, physical phones, and separate clean Windows VM.
- **Next safe action:** Human review & commit of this complete `B05` checkpoint over `5fe0d5b`, then open **`B06`**.

# B05 connected end-to-end workflow complete — REVIEW (0001-0019 RLS, b05_admin MFA console, dual-entity search, Studio 1280/375 PASS)

UTC 2026-12-20T08:23:08Z. Active ticket B05. Branch `main`. Base HEAD **`5fe0d5b`** (uncommitted `5fe0d5b-wt-b05`; 5 untracked seed refs preserved). No `B06` work started.
- **All 12 `B05` MF cards + parent `B05` → `REVIEW` (`AT-MF-*` → `PASS` locally):** `MF-079`, `MF-080`, `MF-081`, `MF-082`, `MF-089`, `MF-090`, `MF-091`, `MF-120`, `MF-150`, `MF-156`, `MF-157`, `MF-158`.
- **Connected workflow upgrade (`0016`–`0019`):**
  - `db/migrations/0019_b05_review_and_profile_search.sql`: `mf_opportunities.b05_admin` (`SECURITY DEFINER`, MFA + timed `'opportunities'` grant + self-approval denied), `mf_profile.public_search_profiles`, and `task_visible` RLS policy for invited confidential-room applicants.
  - Wired full APIs: `detail`, `drafts`, `drafts/submit`, `admin/review`, `assessments/{attempt,evaluate,appeal,room-open}`, plus dual-entity `search` (`items` + `profiles`).
  - Upgraded UI (`23` Next.js routes): `/` Guided Workspace readiness hub (with `role="progressbar"`), `/projects` → `+ Draft role call` deep link, `/opportunities` → `₹2,000–3,000 per day` + links, `/opportunities/[id]` detail + `MF-080` draft preservation, `/search` (`Role Calls` & `Creators` tabs), `/assessments` (sharp watermark lab), `/admin/review` (MFA reviewer console).
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `29.10.2`):**
  - `pnpm test` (`157/157 PASS`), `node --test db/b05-opportunities.integration.mjs` (`1/1 PASS`, full `b05_admin` MFA lifecycle + evidence withdrawal + draft preservation + attempt→evaluate→appeal→room-open).
  - `node db/docker-parity.mjs` (`WRITE_EVIDENCE=1`) → **PASS** (`0001`–`0019` + RLS on `postgres:19`).
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (full `B03`–`B05` E2E incl. `/` dashboard, `/search` Creators tab, `/admin/review` `403` gate, dual `sharp` watermarks + full `axe-core` incl. `color-contrast`).
  - `pnpm security:scan` (`0` findings, `components=305`), `pnpm check:asvs` (`11` controls), `node tools/check-tracker.mjs` (`PASS`).
- **Evidence:** `docs/evidence/B05-acceptance.json`, `docs/evidence/B02-docker-parity.json`.
- **NOT RUN:** `B06` Vault/applications review/interviews/offers, hosted CI, live external providers, physical phones, and separate clean Windows VM.
- **Next safe action:** Human review & commit of this complete `B05` slice over `5fe0d5b`, then open **`B06`**.

# B05 local slices 1-4 complete — REVIEW (157/157 unit, 13/13 PG 19 RLS, Docker 0001-0018, Studio 1280/375 PASS)

UTC 2026-12-20T07:56:15Z. Active ticket B05. Branch `main`. Base HEAD **`5fe0d5b`** (uncommitted `5fe0d5b-wt-b05`; 5 untracked seed refs preserved). No `B06` work started.
- **All 12 `B05` MF cards + parent `B05` → `REVIEW` (`AT-MF-*` → `PASS` locally):** `MF-079`, `MF-080`, `MF-081`, `MF-082`, `MF-089`, `MF-090`, `MF-091`, `MF-120`, `MF-150`, `MF-156`, `MF-157`, `MF-158`.
- **Built & tested:**
  - Migrations `0016_b05_opportunities.sql`, `0017_b05_assessments.sql`, `0018_b05_search.sql` (`mf_opportunities`, `mf_assessments`, forced RLS, column-level least privilege, `tsvector` + GIN, security-barrier search view).
  - Domain & PostgreSQL adapters: `packages/opportunities/{opportunities,assessments,search}.{mjs,test.mjs}`, `postgres-opportunities.mjs`, `opportunities-http.{mjs,d.mts}`, `openapi/opportunities.json`, `db/b05-opportunities.integration.mjs`.
  - Real `sharp@0.35.6` (`R18`) per-evaluator SVG PNG watermark compositing (`originalUrl: null`).
  - Next.js routes: `/projects`, `/opportunities`, `/search`, `/assessments` (added to `AppShell` nav + `en`/`te`/`hi` labels).
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `29.10.2`):**
  - `pnpm verify:b021` → **PASS exit `0`** (`157/157` unit, `13/13` PG 19 RLS, `21` Next.js routes, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, `test:local`, `check-tracker`).
  - `node db/docker-parity.mjs` (`WRITE_EVIDENCE=1`) → **PASS** (`0001`–`0018` + RLS on `postgres:19`).
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (incl. `/projects`, `/opportunities`, `/search`, `/assessments` dual `sharp` watermarks + full `axe-core` incl. `color-contrast`).
  - `pnpm security:scan` → **`0` findings** (`components=305`) · `pnpm check:asvs` → **`11` controls PASS**.
- **Evidence:** `docs/evidence/B05-acceptance.json`, `docs/evidence/B02-docker-parity.json`.
- **NOT RUN:** trusted reviewer approval UI for `project.publisher_verified`/`evidence_status`, `B06` Vault/applications/interviews/offers, hosted CI, live external providers, physical phones, and separate clean Windows VM.
- **Next safe action:** Human review & commit of this `B05` slice over `5fe0d5b`, then open **`B06`** (applications, interview plans, review, owner-only Vault creation).

# B04 local processing verified; full B04 acceptance remains blocked

UTC 2026-12-20T04:55:23.358810+00:00. Active ticket B04. Current Git revision f50a2a05abe145ffd9945ce1b346b6d57fef195b. Working tree remains uncommitted. B05 is closed.

Implemented automatic PostgreSQL quarantine processing and approved public PNG previews, persistent MFA/assignment-authorized claim issuance and withdrawal, organizational expiry, protected review history, and a format 2 offline bundle. Tests passed with 144 unit cases, 12 PostgreSQL cases and browser widths 1280/375 including real offline scanning and decoded public images. Fresh-cache bundle restore passed with 262 reused packages and zero downloads.

Exact observed commands, failures, repairs, environment and source hashes are in docs/evidence/B04-completion.json. The requirement audit is docs/evidence/B01-B04-acceptance.csv. Bundle is C:/manfund-artifacts/B04-offline-20261220 and full restore log is C:/manfund-artifacts/B04-restore-20261220.log. Last completed recovery command was node --test db/b04-api.integration.mjs, exit 0, 1/1 PASS. Existing-role migration replay and the focused persistent test also passed after the compatibility repair. Final tracker/hash checks follow this documentation update.

Known blockers are MF-040 administrative taxonomy UI, unverified video/showreel approval, hosted CI, live providers and a separate clean Windows VM. Hosted CI, live provider, separate VM and admin-UI tests are NOT RUN. Do not convert model-test coverage into full feature acceptance.

Next action is to scope and implement the MF-040 administrative editing interface within B04, followed by showreel acceptance verification. Do not start B05. Smallest recovery command follows.

```powershell
$env:Path = 'C:\ProgramData\nvm\v26.15.1;' + $env:Path
$env:PG_BIN = 'C:\Program Files\PostgreSQL\19\bin'
$env:COREPACK_ENABLE_NETWORK = '0'
$env:PNPM_CONFIG_OFFLINE = 'true'
node --test db/b04-api.integration.mjs
```

Migration risk is additive migration 0014. Do not rewrite earlier migrations or remove audit data. Rollback is application-level disablement of the scheduler and new review route. Generated Docker evidence covers replay through 0014. Final bundle refresh may update documentation and independently tested source changes after the clean-cache proof; dependency lock and content store remain unchanged.

Changed and preserved working files

```text
 M .env.example
 M DECISIONS.md
 M DEVELOPER_NOTES.md
 M FEATURE_TRACKER.csv
 M REUSE.csv
 M SESSION_HANDOFF.md
 M TESTS.csv
 M apps/web/app/login/page.tsx
 M apps/web/app/signup/page.tsx
 M apps/web/app/studio/studio-client.tsx
 M apps/web/app/u/[handle]/page.tsx
 M apps/web/components/app-shell.tsx
 M apps/web/lib/api.ts
 M apps/web/lib/auth-context.tsx
 M db/b03-api.integration.mjs
 M db/b04-api.integration.mjs
 M db/docker-parity.mjs
 M db/local-postgres.mjs
 M openapi/profile.json
 M package.json
 M packages/identity/auth-http.mjs
 M packages/identity/postgres-auth.mjs
 M packages/profile/postgres-profile.mjs
 M pnpm-lock.yaml
 M tools/local.mjs
 M tools/offline-bundle.integration.mjs
 M tools/offline-bundle.mjs
 M tools/offline-bundle.test.mjs
 M tools/offline-workspace.integration.mjs
 M tools/studio-check.py
 M tools/studio.ps1
?? CROSSWALK.csv
?? EARLIER.md
?? Model.mmd
?? SOURCES.csv
?? TEAM.txt
?? apps/web/app/api/auth/
?? apps/web/components/social-auth.tsx
?? apps/web/lib/logout-session.ts
?? apps/web/lib/oidc-server.ts
?? db/migrations/0013_local_oidc_lookup.sql
?? db/migrations/0014_b04_processing_review.sql
?? docker-compose.local-services.yml
?? docs/B04-LOCAL-COMPLETION.md
?? docs/EXTERNAL_SERVICES_SETUP.md
?? docs/evidence/B01-B04-acceptance.csv
?? docs/evidence/B01-B04-stabilization.json
?? docs/evidence/B04-completion.json
?? docs/evidence/R37-mailpit-trial.json
?? infra/
?? packages/identity/sms-transport.mjs
?? packages/identity/sms-transport.test.mjs
?? packages/identity/smtp-transport.mjs
?? packages/identity/smtp-transport.test.mjs
?? packages/uploads/clamd-client.mjs
?? packages/uploads/clamd-client.test.mjs
?? packages/uploads/postgres-worker.mjs
?? packages/uploads/postgres-worker.test.mjs
?? packages/uploads/r2-config.mjs
?? packages/uploads/r2-config.test.mjs
?? tools/environment-example.test.mjs
?? tools/health-types-isolation.test.mjs
?? tools/logout-session.test.mjs
?? tools/mailpit-trial.mjs
?? tsconfig.health-client.json
```

Historical handoff follows

# Active B04 stabilization remains incomplete

UTC 2026-12-20T04:11:37.254866+00:00. Current Git revision f50a2a05abe145ffd9945ce1b346b6d57fef195b. Working tree remains uncommitted. B05 is closed.

Completed repairs and exact observed verification appear in docs/evidence/B01-B04-stabilization.json and DEVELOPER_NOTES.md. Unit tests 139/139 PASS, disposable PostgreSQL 12/12 PASS, offline working-source reproduction PASS, Docker migration replay through 0013 PASS, browser journeys at 1280 and 375 PASS.

Last verification commands were node tools/check-tracker.mjs, node tools/check-handoff.mjs and git diff --check. All returned exit 0. Last command then inspected git status --short and returned exit 0. This documentation save follows those checks.

Current failure is incomplete lifecycle acceptance, not a claimed passing production release. Tests NOT RUN include hosted CI, live providers, fresh export/restore of the current offline bundle, and automatic persistent upload-worker acceptance.

Next action is B04 persistent quarantine worker integration. Smallest recovery command follows with process environment PG_BIN and pinned Node PATH from the evidence file.

```powershell
$env:Path = 'C:\ProgramData\nvm\v26.15.1;' + $env:Path
$env:PG_BIN = 'C:\Program Files\PostgreSQL\19\bin'
node --test db/b04-api.integration.mjs
```

Migration risk is unchanged source migrations. Generated Docker evidence now covers 0013. Do not export an offline bundle that omits required untracked source.

Blockers and remaining implementation

- Automatic PostgreSQL quarantine scanning and derivative publication are not wired to the worker. The worker currently performs startup only.
- Privileged badge issuance, revocation and expiry have not been implemented as a complete persistent reviewer workflow. Ordinary account self-issuance is now denied.
- Offline bundle export includes tracked files only. No new bundle has been exported or verified for the current uncommitted tree.
- Hosted CI and live provider acceptance remain unverified. Live services are outside authorization.
- Full 48-requirement end-to-end acceptance remains incomplete. Passing local tests do not establish production readiness.

Changed and preserved working files at verification time

```text
 M .env.example
 M DEVELOPER_NOTES.md
 M REUSE.csv
 M SESSION_HANDOFF.md
 M apps/web/app/login/page.tsx
 M apps/web/app/signup/page.tsx
 M apps/web/app/studio/studio-client.tsx
 M apps/web/components/app-shell.tsx
 M apps/web/lib/api.ts
 M apps/web/lib/auth-context.tsx
 M db/b03-api.integration.mjs
 M db/b04-api.integration.mjs
 M db/docker-parity.mjs
 M db/local-postgres.mjs
 M openapi/profile.json
 M package.json
 M packages/identity/auth-http.mjs
 M packages/identity/postgres-auth.mjs
 M packages/profile/postgres-profile.mjs
 M pnpm-lock.yaml
 M tools/local.mjs
 M tools/offline-workspace.integration.mjs
 M tools/studio-check.py
 M tools/studio.ps1
?? CROSSWALK.csv
?? EARLIER.md
?? Model.mmd
?? SOURCES.csv
?? TEAM.txt
?? apps/web/app/api/auth/
?? apps/web/components/social-auth.tsx
?? apps/web/lib/logout-session.ts
?? apps/web/lib/oidc-server.ts
?? db/migrations/0013_local_oidc_lookup.sql
?? docker-compose.local-services.yml
?? docs/EXTERNAL_SERVICES_SETUP.md
?? docs/evidence/R37-mailpit-trial.json
?? infra/
?? packages/identity/sms-transport.mjs
?? packages/identity/sms-transport.test.mjs
?? packages/identity/smtp-transport.mjs
?? packages/identity/smtp-transport.test.mjs
?? packages/uploads/clamd-client.mjs
?? packages/uploads/clamd-client.test.mjs
?? packages/uploads/r2-config.mjs
?? packages/uploads/r2-config.test.mjs
?? tools/environment-example.test.mjs
?? tools/logout-session.test.mjs
?? tools/mailpit-trial.mjs
```

Previous handoff retained below as historical evidence

# Current handoff — `f50a2a0` committed; local external-services pack (Mailpit `R37`, ClamAV `R19`, Keycloak Google broker `R01`, R2 `MF-130`, SMS `MF-003`) PASS

UTC 2026-12-19T11:25:00Z. Branch `main`. Base HEAD **`f50a2a0`** (`B03`/`B04` checkpoint committed cleanly; 5 untracked seed reference files preserved). Current slice is uncommitted over `f50a2a0` (zero `B05` code started, zero credentials, zero live calls).
- **Completed this slice:**
  - Committed verified `B03`/`B04` checkpoint as **`f50a2a0`** (`61 files changed, +8596/-150`).
  - Installed `nodemailer@10.6.7` (MIT, `0` audit advisories, `SBOM components=305`), recorded in `REUSE.csv`.
  - Added `docker-compose.local-services.yml` (`axllent/mailpit`, `quay.io/keycloak/keycloak:26.8.3`, optional `--profile clamav`), `infra/keycloak/manfund-realm.json` (PKCE `S256` + `${env.GOOGLE_CLIENT_ID}` / `${env.GOOGLE_CLIENT_SECRET}` placeholder with `enabled: false`, `trustEmail: false`), and documented `.env.example`.
  - Added 4 tested pluggable adapters: `packages/uploads/clamd-client.mjs` (`zINSTREAM\0`, fails closed `PENDING_SCAN`), `packages/uploads/r2-config.mjs` (separate quarantine/derivatives buckets, `region: 'auto'`, TTL `<= 300s`), `packages/identity/smtp-transport.mjs` (`SANDBOX` `@example.invalid` only), `packages/identity/sms-transport.mjs` (`SANDBOX` `+91000000XXXX` only + DLT guard).
  - Wrote click-by-click setup guide: `docs/EXTERNAL_SERVICES_SETUP.md`.
- **Verification observed (Node `v26.15.1`, Docker `29.10.2`):**
  - `node --test` adapters: `4/4 PASS` (after red `ERR_MODULE_NOT_FOUND`) · full `pnpm test`: **`136/136 PASS`**
  - `docker compose -f docker-compose.local-services.yml --profile clamav config --quiet`: exit `0`
  - `node tools/mailpit-trial.mjs` (`WRITE_EVIDENCE=1`): **`PASS R37 Mailpit local SMTP trial`** (`docs/evidence/R37-mailpit-trial.json`)
  - `pnpm lint` PASS · `pnpm audit --audit-level=low` `0` vulns · `pnpm security:scan` `0` findings (`components=305`)
- **NOT RUN:** optional ClamAV daemon container pull/scan, live Google OAuth/SMTP/DLT SMS/Cloudflare R2 accounts (intentionally unconfigured), hosted CI, and `B05+`.
- **Next safe action:** Human review & commit of this external-services pack over `f50a2a0`, follow `docs/EXTERNAL_SERVICES_SETUP.md` when ready to connect live providers in `.env.local`, and open **`B05`** (Verified Projects, Role Calls & Multilingual FTS Search).

# Previous handoff — Full multi-page B03/B04 product UX, MIT/MPL stack, HttpOnly BFF, and migration `0012` PASS locally

UTC 2026-12-19T11:05:00Z. Branch `main`. Base HEAD **`e543cb6`** (uncommitted over `B04` taxonomy slice; 5 untracked reference files preserved).
- **What was built (user-approved full upgrade):**
  - Installed & audited **`MIT`/`ISC`/`MPL-2.0` packages (`0` vulnerabilities, `SBOM components=304`):** `@radix-ui/react-{dialog,label,slot,switch,tabs}`, `lucide-react@1.94.0`, `react-hook-form@7.93.0`, `zod@4.6.7`, `@uppy/core@6.4.0`, `@uppy/xhr-upload@6.0.1` (`R29`), `axe-core@4.14.1` (`R62`, devDependency). Recorded in `REUSE.csv`.
  - Additive backend + `db/migrations/0012_b04_public_handle_view.sql`: `GET /api/v1/auth/me`, `POST /api/v1/profile/handles/rename` (`30`-day cooldown + retired alias), `GET /api/v1/profile/public?handle=<h>` (unauthenticated, blocked-user isolated, zero private leakage), and enriched `GET /api/v1/profile/me` (`availability`, `skills`, `credentials`, `badges`, `blockedAccounts`, `uploadBytes`, `uploadQuotaBytes`).
  - **HttpOnly session BFF + CSRF guard:** `apps/web/app/api/proxy/[...path]/route.ts` and `apps/web/app/api/upload/route.ts` (sets/clears `mf_session` cookie automatically; refreshes survive!).
  - **Multi-page `en`/`te`/`hi` Next.js UX:** `/`, `/signup`, `/login`, `/onboarding`, `/profile/edit`, `/portfolio` (Uppy XHRUpload), `/u/[handle]`, `/settings/security`, `/help`, `/safety`, and `/studio` developer hub. Fixed `375px` mobile header overflow by moving auth buttons into the Radix drawer.
- **Last verified results (Node `v26.15.1` LTS, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`):**
  - `pnpm lint`, `pnpm build` (api, worker, web 12 routes), `pnpm typecheck` → **PASS**
  - `pnpm test` → **`132/132 PASS`** · `pnpm test:integration` → **`11/11 PASS`** (incl. `0012`) · `pnpm test:e2e` → **`2/2 PASS`**
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (full multi-page E2E + HttpOnly reload persistence + Visakhapatnam/HYBRID reload + Uppy quarantine PNG + anonymous `/u/[handle]` isolation + `axe-core` zero serious/critical violations)
  - `pnpm security:scan` → **`0 findings`**, SBOM `components=304` · `pnpm check:asvs` → **`11 controls PASS`** · `pnpm audit --audit-level=low` → **`0 vulnerabilities`**
  - `pnpm contract:check` (`4/4`), `pnpm client:check` (`3/3`), `pnpm test:scaffold` (`5/5`), `node tools/check-tracker.mjs` → **PASS**
- **Docker, `axe-core` contrast & Keycloak PKCE (2026-12-19, all PASS):**
  - `node db/docker-parity.mjs` (`WRITE_EVIDENCE=1`, `0001`–`0012` + RLS) → **PASS** on `postgres:19` (`19.0`, zero leftover containers; fixed `initdb` restart race in `waitForPostgres`).
  - `./tools/studio.ps1 -Check` (**full `axe-core` incl. `color-contrast`**) → **`Studio PASS 1280` & `Studio PASS 375`**.
  - `node tools/keycloak-pkce-check.mjs` (`WRITE_EVIDENCE=1`, `R01` Keycloak `26.8.3` PKCE `S256` + RS256 JWKS + logout) → **PASS** (`coldStartMs: 48318`, `sigValid: true`, zero leftover containers).
- **Evidence:** `docs/evidence/B04-ux-upgrade.json`, `docs/evidence/B02-docker-parity.json`, `docs/evidence/R01-keycloak-pkce.json`.
- **NOT RUN:** hosted GitHub Actions CI, real Google OAuth/social broker, Keycloak MFA enrollment, live ClamAV/FFmpeg/S3/R2/SMTP/SMS providers, `MF-030` publish-gate UI (awaits `B05` verified projects), `MF-040` admin taxonomy edit UI, `sharp` live upload worker wiring (awaiting ClamAV), and `B05+`.
- **To run & click through locally:** `./tools/studio.ps1` (prints live loopback URL; open `/`, `/signup`, `/onboarding`, `/profile/edit`, `/portfolio`, `/settings/security`, `/help`, `/safety`, or `/studio`).
- **Next safe action:** Human review & commit of this `B03`/`B04` UX + Docker `0012` + Keycloak PKCE checkpoint, then start **`B05`** (verified projects, moderated publishing, search, assessments & secure-room contract) and configure live external providers when ready.

# Previous handoff — Full 11-department / 55-role craft taxonomy, RLS `SELECT` fix, dynamic `/studio` forms, and Docker `0001`–`0011` parity PASS

UTC 2026-12-19T10:23:51Z. Branch `main`. Base HEAD **`e543cb6`** (uncommitted `e543cb6-wt-b04-taxonomy`).
- **Completed Slices 1–4:**
  1. `packages/profile/craft-schemas.{mjs,test.mjs}` (red → green `2/2 PASS`): **11 film departments, 55 roles** (preserving `actor`/`producer`/`editor`/`sound`), `en`/`te`/`hi` labels, aliases, strict allowlisted department fields defaulting to `PRIVATE`.
  2. `db/migrations/0011_b04_craft_taxonomy.sql` (generated directly from `craft-schemas.mjs`): fixed missing RLS `SELECT` policy on `mf_profile.taxonomy_node` (writes locked), seeded all **55** roles, added `mf_profile.profile_craft_detail` (forced RLS) and `mf_profile.public_craft_details` security-barrier view.
  3. Wired `GET /api/v1/profile/taxonomy` and `GET/POST /api/v1/profile/crafts/details` into `postgres-profile.mjs`, `profile-http.mjs`, `openapi/profile.json`, `db/local-postgres.mjs`, and `apps/web/app/api/proxy/[...path]/route.ts`. Upgraded `activePersona` check to accept all 55 roles (`INVALID_PERSONA` `400` on unknown). Tightened `mf_auth` to read-only on `taxonomy_node`.
  4. Upgraded `apps/web/app/studio/studio-client.tsx` with a searchable 11-department `<optgroup>` picker + dynamic per-department form fields with per-field public/private toggles.
  5. Extended `db/docker-parity.mjs` to **`0001`–`0011` + RLS** (verified `55` roles / `11` departments under `NOBYPASSRLS mf_auth`, writes denied, `profile_craft_detail` RLS isolated).
- **Last verification observed (Node `v26.15.1` Lithium LTS, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`):**
  - `pnpm verify:b021` → **PASS exit `0`** (`lint`, `3` builds incl. `/studio`, strict `typecheck`, **`132/132` unit**, **`11/11` DB** incl. `0011`, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, local startup/cleanup, tracker)
  - `node db/docker-parity.mjs` (`WRITE_EVIDENCE=1`) → **PASS** (`0001`–`0011` + RLS on `postgres:19`, zero leftover containers)
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (Chromium)
  - `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`
  - `pnpm check:asvs` → **`11 controls PASS`** · `pnpm audit --audit-level=low` → **`0 vulnerabilities`**
- **Evidence:** `docs/evidence/B04-craft-taxonomy.json`, `docs/evidence/B02-docker-parity.json`.
- **NOT RUN:** hosted CI, live providers (ClamAV/FFmpeg/S3/R2/OIDC/SMS/email), admin taxonomy edit UI, deferred roles (`MF-026`/`027`/`029`/`031`/`033`) and excluded role (`MF-032`, `ADR-012`).
- **Next safe action:** Human review & commit of this `B04` taxonomy + Studio slice, then start **`B05`** (Verified Projects, Moderated Publishing, Search, Assessments & Secure Room Contract).

# B04 Studio and portfolio review

2026-12-19T10:01:48+00:00 Active B04 only, REVIEW. HEAD e543cb61678d5503e398bb4ce4a910024c9708a0, dirty snapshot e543cb6-wt-092b1191b988.
See docs/evidence/B04-studio-review.json and DEVELOPER_NOTES.md for files, exact commands and limits.
Studio, proxy, profile adapter and contract, migration 0009, disposable grants, uploads, launcher,
Playwright checks, Sharp pin, tracking records and evidence updated. Uncommitted user work preserved.
pnpm verify:b021 exit 0 including 130 default, 11 DB, 2 health E2E. B04 local model tests 23/23.
node tools/local.mjs --studio-check observed Studio PASS 1280 and Studio PASS 375. Offline cached
reproduction 1/1. AT-B04, AT-B04-PG and AT-B04-STUDIO PASS for local scope only.
Run ./tools/studio.ps1 from C:\manfund and open the printed web URL with /studio. This selects the
pinned Node and Python 3.14 without altering system PATH. A previously running server may be stale.
No current local regression failure. User PNGs stay pending in private quarantine. Live malware scanner,
storage delivery, physical devices, hosted CI, Docker parity for 7-9 and clean bundle restore NOT RUN.
Next action: review the B04 policy migration and untracked sources before accepting this wave.
No B05 work. Live operations disabled.

# B04 policy and discovery completion slice

Added migration 0010 and PostgreSQL routes for availability, normalized skills, self-reported
credentials, expiring badges and safety blocks. Added the Studio save action for skills and
availability. Focused red testing exposed missing persistence and then passed after migration and
adapter wiring. `node --test db/b04-api.integration.mjs` passed 1/1. `pnpm verify:b021` passed
130/130 unit and 11/11 database, with all builds, contracts, scaffolds, health E2E, local startup
and tracker checks passing. `tools/studio.ps1 -Check` passed at 1280 and 375 widths.
Hosted CI, provider/scanner/storage integrations, Docker parity for migrations 0007-0010, fresh
bundle restore and parent AT-B04 remain NOT RUN. Keep B05 unopened.

# PAUSED HANDOFF — B04 DB-backed profile API + visual Next.js `/studio` UI (COMPLETE, uncommitted)

UTC 2026-12-19T05:19:31Z. Branch `main`. Base HEAD **`e543cb6`** (committed `B04` slice).
- **Change state:** **COMPLETE** (paused cleanly after full verification; no interrupted edits, no `B05` work started).
- **Changed tracked files (uncommitted):** `apps/api/src/bootstrap.ts`, `apps/web/app/page.tsx`, `db/local-postgres.mjs`, `package.json`, `packages/profile/profile-http.d.mts`, `packages/profile/profile-http.mjs`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.
- **New untracked files added this slice:** `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/app/studio/page.tsx`, `apps/web/app/studio/studio-client.tsx`, `apps/web/app/studio/studio.css`, `db/b04-api.integration.mjs`, `packages/profile/postgres-profile.mjs`.
- **Preserved pre-existing untracked seed reference files (DO NOT COMMIT/MODIFY):** `CROSSWALK.csv`, `EARLIER.md`, `Model.mmd`, `SOURCES.csv`, `TEAM.txt`.
- **Last successful test run (Node `v26.15.1` at `C:\ProgramData\nvm\v26.15.1`, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`):**
  - `pnpm lint`, `pnpm build` (`/` + `/studio` + `/api/proxy/[...path]` + `api` + `worker`), `pnpm typecheck` → **PASS**
  - `pnpm test` → **`128/128 PASS`**
  - `pnpm test:integration` → **`11/11 PASS`** (incl. `AT-B03-PG`, `AT-B04-PG`, migrations `0001`–`0008` + pool + RLS)
  - `pnpm contract:check` (`4/4`), `pnpm client:check` (`3/3`), `pnpm test:scaffold` (`5/5`), `pnpm test:e2e` (`2/2`), `pnpm test:local` → **PASS**
  - `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`
  - `pnpm check:asvs` → **`11 controls PASS`**
- **Current failure:** **None** (0 failing checks in local suite).
- **Incomplete / NOT RUN tests:** interactive browser click-through / Playwright E2E on `/studio`, Docker `postgres:19` parity for `0007`–`0008` (currently covers `0001`–`0006` + RLS), hosted GitHub Actions CI, live external providers (OIDC/SMS/email/R2/ClamAV/FFmpeg), parent rollups `AT-B01`/`AT-B02`/`AT-B04`, and fresh offline bundle rebuild (`manfund-offline-b021-complete-v2` still snapshots `84bcf99`).
- **Migration / generated-file risk:** **Low.** Zero new SQL migrations added in this slice (reuses `0007`–`0008`). Generated `apps/web/.next`, `apps/web/.generated`, and `apps/*/dist` remain git-ignored. Existing PostgreSQL service on port `5432` untouched. Global `C:\Program Files\nodejs\node.exe` remains `v27.0.0-alpha.0.4.0` (always prepend `C:\ProgramData\nvm\v26.15.1` to PATH).
- **Exact next command (to visually test in browser right now):**
  ```powershell
  Set-Location C:\manfund; $env:Path = 'C:\ProgramData\nvm\v26.15.1;' + $env:Path; $env:PG_BIN = 'C:\Program Files\PostgreSQL\19\bin'; $env:API_PORT = '3001'; $env:WEB_PORT = '3000'; $env:NEXT_TELEMETRY_DISABLED = '1'; pnpm local
  ```
  Then open `http://127.0.0.1:3000/studio` (and `http://127.0.0.1:3001/api/v1/docs`).
- **Next ticket/action after review:** commit this `/studio` + DB-backed `B04` slice, then resume with **`B05`** only when authorized.

## Previous handoff and retained history

# Current handoff — `B01`–`B04` all locally `REVIEW`; `128/128` unit & `10/10` DB (`0001`–`0008` + RLS) PASS

UTC 2026-12-19T05:03:47Z. Branch main. Base HEAD **9dbf636** (committed `B03` Auth `0.2.1`).
Current slice is uncommitted (`9dbf636-wt-20261219`). Five untracked seed reference files preserved.
Waves in `REVIEW`: **B01**, **B02**, **B03**, **B04** (all `19` `B04` MF cards in `REVIEW`). No `B05`
work started.

## Completed this slice
- **`B03` polish + Docker RLS:** `caseId` `400` validation fix (`postgres-auth.mjs` + `b03-api.integration.mjs`); `db/docker-parity.mjs` extended to **`0001`–`0006` + RLS** across all 10 `mf_identity` tables on `postgres:19` (`PASS`, zero leftover containers).
- **All `19` `B04` MF cards (red → green, `AT-MF-*` → `PASS`):** `MF-008`, `MF-011`, `MF-012`, `MF-019`–`025`, `MF-028`, `MF-030`, `MF-038`, `MF-040`, `MF-126`, `MF-130`–`132`, `MF-171` in `packages/profile/` and `packages/uploads/`.
- **Migrations `0007` & `0008` (RLS forced):** `db/migrations/0007_b04_handles.sql` + `0008_b04_profile_uploads.sql` + integration tests wired into `package.json` `test:integration`.
- **Local `B04` OpenAPI & HTTP preview routes:** `openapi/profile.json`, `packages/profile/profile-http.{mjs,d.mts,test.mjs}`, mounted at `/api/v1/profile/*` in `apps/api/src/bootstrap.ts`.
- **Evidence:** `docs/evidence/B04-acceptance.json`, `docs/evidence/MF-008/acceptance.json`, `docs/evidence/B02-docker-parity.json`.

## Last verification observed (Node `v26.15.1`, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)
- `pnpm lint`, `pnpm build` (api, web `16.5.3`, worker), `pnpm typecheck` → **PASS**
- `pnpm test` → **`128/128 PASS`** · `pnpm test:integration` → **`10/10 PASS`** (`0001`–`0008` + pool + RLS)
- `pnpm contract:check` (`4/4`), `pnpm client:check` (`3/3`), `pnpm test:scaffold` (`5/5`), `pnpm test:e2e` (`2/2`), `pnpm test:local` → **PASS**
- `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585` · `pnpm check:asvs` → **`11 controls PASS`**

## Remaining items & next safe action
- **NOT RUN:** DB persistence adapter for `/api/v1/profile/*` (synthetic preview handler is in-memory today), Next.js UI screens for `B03`/`B04` (only health page exists in `apps/web`), live external services (OIDC/SMS/email/R2/ClamAV/FFmpeg), hosted CI, parent rollups `AT-B01`/`AT-B02`/`AT-B04`.
- **Next safe action:** Human review & commit of `9dbf636-wt-20261219`, then start **`B05`** (or build Next.js UI screens + DB persistence adapter for `B03`/`B04` first so you can click through them in the browser).

## Previous handoff and retained history

# Current handoff — `9dbf636` committed; `caseId` 400 fix, Docker `0003`–`0006`+RLS, and `MF-008` (`B04`) ready for review

UTC 2026-12-19T04:54:50Z. Branch main. Base HEAD **9dbf636** (committed `B03` Auth `0.2.1`).
Current slice is uncommitted (`9dbf636-wt-20261219`). Five untracked seed reference files preserved.
Active waves: **B03** (`REVIEW`), **B04** (`IN_PROGRESS` — `MF-008` in `REVIEW`).

## Completed this slice
- **Committed `B03` Auth `0.2.1`:** `9dbf636` (`54 files, +3403 / -58`).
- **`caseId` `400` validation fix (`B03`):** `packages/identity/postgres-auth.mjs` + `db/b03-api.integration.mjs` (red `403` → green `400 INVALID_CASE`, `2/2 PASS`).
- **Docker `postgres:19` parity extended (`0001`–`0006` + RLS):** `db/docker-parity.mjs` + `docs/evidence/B02-docker-parity.json` (`PASS`, all 10 `mf_identity` tables RLS active under `NOBYPASSRLS mf_auth`, zero leftover containers).
- **`MF-008` (`B04`, red → green, `AT-MF-008` → `PASS`):** `packages/profile/handles.{mjs,test.mjs}` (`2/2 PASS`), `db/migrations/0007_b04_handles.sql` (version `7`, RLS forced), `db/b04-handles.integration.mjs` (`1/1 PASS` under `mf_prof_app`), `docs/evidence/MF-008/acceptance.json`.

## Last verification observed (Node `v26.15.1`, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)
- `node db/docker-parity.mjs` → **PASS** (`0001`–`0006` + RLS on `postgres:19`, zero leftover containers)
- `pnpm lint` → **PASS** · `pnpm test` → **`109/109 PASS`**
- `node --test db/b03-api.integration.mjs` → **`2/2 PASS`** · `node --test db/b04-handles.integration.mjs` → **`1/1 PASS`** (prior combined run passed other `8/8` DB tests)
- `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`

## Remaining items & next safe action
- **NOT RUN:** browser PKCE/MFA, `R02`/`R03` comparison, live providers, hosted CI, fresh bundle restore, HTTP profile routes for `MF-008`, and remaining `B04` cards.
- **Next safe action:** Human review & commit of `9dbf636-wt-20261219`, then continue `B04` (`MF-011`, `MF-012`, `MF-019`–`MF-025`, `MF-028`, `MF-030`, `MF-038`, `MF-040`, `MF-126`, `MF-130`–`MF-132`, `MF-171`).

# B03 PostgreSQL authentication API - REVIEW

2026-12-19T04:44:23+00:00 Active B03 only. HEAD 6f7fa6a1474885f0449d13bc61f0fb09259f14e7 plus dirty snapshot 6f7fa6a-wt-f4f86c3542ed.
Changed Nest bootstrap, db/local-postgres.mjs, tools/local.mjs, package.json, auth-http module
and types, openapi/auth.json, migration 0006, postgres-auth adapter, b03-api integration test,
docs/evidence/B03-postgres.json, tracker, tests and continuity documents. Pre-existing uncommitted files retained.
node --test db/b03-api.integration.mjs 2/2 PASS after API build. pnpm verify:b021 exit 0 including
107/107 default, 8/8 database and 2/2 health E2E. pnpm test:reproduce 1/1 offline.
No pending local test failure. This supersedes earlier in-memory Nest notes. Auth 0.2.1 requires
the dedicated disposable auth pool. Data survives API and PostgreSQL restarts in that fixture only.
pnpm local creates a fresh synthetic cluster and removes it at shutdown. No persistent live data.
NOT RUN: browser PKCE/MFA, live providers, hosted CI, fresh bundle restore or production migrations.
Next action: human review of migration 0006, synthetic role grants and all untracked B03 sources
before commit. Keep live disabled. No other ticket started.

# B03 cross-feature review - REVIEW

2026-12-19T04:36:05+00:00 Active B03, HEAD 6f7fa6a1474885f0449d13bc61f0fb09259f14e7, uncommitted snapshot 6f7fa6a-wt-830a656b80c3.
All 12 local requirement fixtures and AT-B03 reviewed. See docs/evidence/B03-review.json and developer notes for files,
commands, failures before fixes and rollback. Identity policies, tests, auth contract and tracking updated.
Auth 0.2.0 requires a synthetic bearer after registration. No default staff privileges.
node --test packages/identity/*.test.mjs 33/33. pnpm verify:b021 exit 0 including 107/107 default
and 6/6 DB. pnpm test:reproduce 1/1 with a temporary index. Local Nest smoke 201/401/200.
No pending local regression failure. NOT RUN: provider browser flow, hosted CI, online audits,
fresh bundle restore and live operations. HTTP state is in-memory. No migration changes.
Next action: human review of B03 including all untracked sources, evidence and API compatibility before commit.
Keep live disabled. No subsequent ticket started.

# B03 review - MF-007

2026-12-19T04:27:01+00:00 HEAD 6f7fa6a1474885f0449d13bc61f0fb09259f14e7 plus uncommitted 6f7fa6a-wt-c0f96748.
Draft store and test, MF-007 evidence, tracker, tests and continuity docs updated. Other dirty work preserved.
node --test packages/identity/draft-resume.test.mjs 2/2 PASS after expired read failed red.
pnpm verify:b021 exit 0. node --test 99/99. No current local failure. Browser and app integration
NOT RUN. Synthetic only. Existing HTTP demos still trust caller IDs. No migrations or generated changes.
Next action: human review of B03 including untracked sources before commit. Keep live off.

# B03 local acceptance - REVIEW

2026-12-19T04:22:20+00:00. Active B03 only. HEAD 6f7fa6a1474885f0449d13bc61f0fb09259f14e7 plus dirty working tree
6f7fa6a-wt-3ebee27a. See DEVELOPER_NOTES.md section B03 local acceptance for exact files and evidence.
New synthetic-proof and b03.test, seven identity policy edits and four tracking documents. User edits
and untracked B03 source, evidence, migration and API work remain uncommitted. No dependency or schema edits.
AT-B03 PASS locally (node --test packages/identity/b03.test.mjs 8/8). pnpm verify:b021 exit 0,
98 default, 6 DB, 2 health E2E. pnpm test:reproduce 1/1 with temporary index including untracked B03 work.
No pending local test failure. Synthetic proof is internal only. Demo HTTP trusts caller IDs.
NOT RUN: fresh bundle restore, hosted CI, registry audit, browser PKCE/MFA and live providers.
Next action: review B03 untracked files together with the diff before committing or relying on a clone.
Keep live off. No other ticket started.

## Earlier handoff

# Current handoff — All 12 `B03` MF cards, `/api/v1/auth/*` + OpenAPI/Docs, and `R01` Keycloak `26.8.3` trial PASS locally

UTC 2026-12-19T04:13:11Z. Branch main. Base HEAD **6f7fa6a** (committed `MF-002`/`003`/`004`).
Current slice is uncommitted in the working tree (`6f7fa6a-wt-20261219`). Five untracked seed
reference files preserved (`CROSSWALK.csv`, `EARLIER.md`, `Model.mmd`, `SOURCES.csv`,
`TEAM.txt`). Active wave: **B03** (`REVIEW` — all 12 `B03` MF cards in `REVIEW`). No `B04`
work started.

## Completed this slice
- **8 remaining `B03` MF cards (red → green, `AT-MF-*` → `PASS`):** `MF-006`, `MF-007`, `MF-009`,
  `MF-010`, `MF-014`, `MF-018`, `MF-034`, `MF-163` in `packages/identity/` +
  `docs/evidence/MF-{006,007,009,010,014,018,034,163}/acceptance.json`.
- **Additive migration `0005`:** `db/migrations/0005_b03_governance.sql` (version `5`) +
  `db/b03-governance.integration.mjs` wired into `package.json` `test:integration`.
- **Local NestJS API + OpenAPI + Docs:** `openapi/auth.json`,
  `packages/identity/auth-http.{mjs,d.mts,test.mjs}`, mounted in `apps/api/src/bootstrap.ts`
  at `/api/v1/auth/*`, `/api/v1/auth/openapi.json`, and offline `/api/v1/docs` (leaving
  `/api/v1/health/*` contract untouched).
- **`R01` Keycloak `26.8.3` local trial (`ADR-008`):** `tools/keycloak-trial.mjs` +
  `docs/evidence/R01-keycloak-trial.json` (`sha256:d4b6ba7b…bc222`, `52179ms` cold start,
  `643.6MiB / 6.736GiB` RAM, 4 discovery endpoints, `2` JWKS keys, zero leftover containers).

## Last verification observed (Node `v26.15.1` at `C:\ProgramData\nvm\v26.15.1`, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)
- `pnpm lint`, `pnpm build` (api, web, worker), `pnpm typecheck`, `pnpm contract:check` (`4/4`) → **PASS**
- `pnpm test` → **`90/90 PASS`** · `pnpm test:integration` → **`6/6 PASS`** (migrations `0001`–`0005` + pool)
- `pnpm test:e2e` → **`2/2 PASS`** · `pnpm test:local` → **PASS**
- `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`
- `pnpm check:asvs` → **`11 controls PASS`**

## Remaining items & next safe action
- **NOT RUN:** full browser PKCE + MFA login inside Keycloak realm, `R02`/`R03` comparison,
  live SMS/email providers, hosted GitHub Actions CI, and parent rollups `AT-B01`/`AT-B02`/`AT-B03`.
- **Next safe action:** Human review & commit of this `B03` completion slice (`6f7fa6a-wt-20261219`),
  test endpoints via `pnpm local` → `http://127.0.0.1:3001/api/v1/docs` (or Postman importing
  `openapi/auth.json`), then choose whether to run `R02`/`R03` or open `B04`.

## Previous handoff and retained history

# Current handoff — `d3e32b3` committed; `MF-002`, `MF-003`, `MF-004` + migration `0004` ready for review

UTC 2026-12-19T03:53:49Z. Branch main. Base HEAD **d3e32b3** (committed Step B/C/D slice).
`MF-002`, `MF-003`, `MF-004`, and `0004_b03_auth_controls.sql` are uncommitted in the working
tree (`d3e32b3-wt-20261219`). Five untracked seed reference files preserved (`CROSSWALK.csv`,
`EARLIER.md`, `Model.mmd`, `SOURCES.csv`, `TEAM.txt`). Active wave: **B03** (`IN_PROGRESS` —
`MF-001`, `MF-002`, `MF-003`, `MF-004` in `REVIEW`).

## Completed this slice
- **Committed Step B/C/D:** `d3e32b3` (`15 files, +796 / -23`).
- **`MF-002` (`AT-MF-002` → `PASS`):** `packages/identity/oidc-linking.{mjs,test.mjs}` +
  `docs/evidence/MF-002/acceptance.json`. Unique `(issuer, subject)`, authenticated session,
  fresh proof of both identities, matching display emails never merge portfolios.
- **`MF-003` (`AT-MF-003` → `PASS`):** `packages/identity/mobile-otp.{mjs,test.mjs}` +
  `docs/evidence/MF-003/acceptance.json`. Hashed phone/code, `REGISTRATION` vs `STEP_UP`,
  resend invalidation, retry cap (`3`), zero phone disclosure.
- **`MF-004` (`AT-MF-004` → `PASS`):** `packages/identity/totp-mfa.{mjs,test.mjs}` +
  `docs/evidence/MF-004/acceptance.json`. Provider-issued session-bound MFA assertions (no
  local TOTP seeds), closes on missing/cross-session/expired/revoked assertion.
- **Migration `0004` + PG 19.0 bugfix:** `db/migrations/0004_b03_auth_controls.sql`
  (fixed `array_length(ARRAY[], 1)` `NULL` check bypass → `cardinality(amr) >= 1`) +
  `db/b03-auth-controls.integration.mjs` wired into `package.json` `test:integration`.

## Last verification observed (Node `v26.15.1` at `C:\ProgramData\nvm\v26.15.1`, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)
- Focused `AT-MF-002/003/004` → `4/4 PASS` · `pnpm lint` → PASS · `pnpm test` → `81/81 PASS`
- `node --test db/b03-auth-controls.integration.mjs` (post-fix) → `1/1 PASS` (other 4 DB tests passed in prior run)
- `pnpm security:scan` → `PASS secret scan (0 findings), SBOM components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`

## Remaining items & next safe action
- **NOT RUN:** live OIDC (`R01`/`R02`/`R03`), live SMS provider, hosted GitHub Actions CI,
  parent rollups `AT-B01`/`AT-B02`/`AT-B03`.
- **Next safe action:** Human review & commit of `MF-002`/`MF-003`/`MF-004`, then choose the
  next `B03` ticket (`MF-006`, `MF-007`, `MF-009`, `MF-010`, `MF-014`, `MF-018`, `MF-034`, or
  `R01` local Keycloak trial).

## Previous handoff and retained history

# Current handoff — Steps A–D complete (`9530f12`, Docker `postgres:19` parity, Node `v26.15.1` LTS, `MF-001`)

UTC 2026-12-19T03:47:16Z. Branch main. Base HEAD **9530f12** (committed `B01`/`B02` slice).
Step B/C/D changes are uncommitted in the working tree (`9530f12-wt-20261219`). Five untracked
seed reference files preserved (`CROSSWALK.csv`, `EARLIER.md`, `Model.mmd`, `SOURCES.csv`,
`TEAM.txt`). Active tickets: **B01** (`REVIEW`), **B02** (`REVIEW`), **B03** (`IN_PROGRESS` —
`MF-001` in `REVIEW`).

## Completed this slice (Steps A → B → C → D)
- **A — Committed `B01`/`B02` checkpoint:** `9530f12` (54 files, +2728/-123; 5 seed refs kept untracked).
- **B — Docker `postgres:19` parity (`R23`/`R60`):** pulled
  `postgres@sha256:d11f64f5fe04413b7d4bf43d18aca59096bc6150926f310ee2b2dea9cfea8ba3`
  (`linux/amd64`); `db/docker-parity.mjs` passed on `19.0 (Debian 19.0-2.pgdg13+1)` in an
  isolated `--network none` disposable container (zero leftover containers). Saved
  `docs/evidence/B02-docker-parity.json`.
- **C — Node.js `v26.15.1` (`Lithium` Active LTS) install & repin (`AT-B01.2-LTS` → `PASS`):**
  verified SHA-256 `d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e`,
  installed to `C:\ProgramData\nvm\v26.15.1` (leaving global `C:\Program Files\nodejs` alpha
  untouched), repinned `package.json`, `tools/toolchain.json`, and
  `docs/evidence/B01-toolchain.txt`. Full `check-lts`, `check:tools` (8/8), `pnpm audit`
  (0 advisories), and `verify:b021` passed under `v26.15.1`.
- **D — `MF-001` email signup & verification (red → green, `AT-MF-001` → `PASS`):** added
  `packages/identity/email-verification.{mjs,test.mjs}`, additive
  `db/migrations/0003_b03_identity.sql` (`mf_identity`, version `3`),
  `db/b03-identity.integration.mjs` (wired into `test:integration`), and
  `docs/evidence/MF-001/acceptance.json`. Passed `3/3` focused, `77/77` unit, `4/4` disposable
  PostgreSQL `19.0` integration tests, ESLint, and `security:scan` (0 findings).

## Last verification observed (Node `v26.15.1` at `C:\ProgramData\nvm\v26.15.1`, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)
- `node db/docker-parity.mjs` → PASS (`19.0 (Debian 19.0-2.pgdg13+1)`, zero leftover containers)
- `node tools/check-lts.mjs` → `PASS Node pin and LTS label v26.15.1 Lithium`
- `pnpm run check:tools` → `8/8 PASS` · `pnpm audit --audit-level=low` → `0 advisories`
- `pnpm verify:b021` → PASS exit `0` (prior to Step D addition)
- `node --test packages/identity/email-verification.test.mjs` → `3/3 PASS`
- `pnpm lint` → PASS · `pnpm test` → `77/77 PASS` · `pnpm test:integration` → `4/4 PASS`
- `pnpm security:scan` → `PASS secret scan (0 findings), SBOM components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`

## Honest remaining items & next safe action
- **NOT RUN:** Hosted GitHub Actions CI run for `.github/workflows/ci.yml`; parent rollups
  `AT-B01`, `AT-B02`, `AT-B03`; live OIDC/SMTP (synthetic only).
- **Environment notes:** Global `C:\Program Files\nodejs\node.exe` is still
  `v27.0.0-alpha.0.4.0` (prepend `C:\ProgramData\nvm\v26.15.1` to PATH or replace globally).
  Offline bundle `manfund-offline-b021-complete-v2` still snapshots `84bcf99` (`26.5.0`).
  `pg@8.23.1` `CVE-2026-142201` tracked/mitigated (static loopback only).
- **Next safe action:** Human review & commit of this Step B/C/D working tree, run hosted CI,
  and pick the next `B03` ticket (`R01` local Keycloak OIDC trial, `MF-002`, or `MF-003`).

## Previous handoff and retained history

# Current handoff — B01/B02 local completion slice (awaiting review, host Node LTS, CI & Docker parity)

UTC 2026-12-19T03:34:49Z. Branch main. Base HEAD 8904baf75af49b2175118014218f1fbcb32509e9.
Changes are uncommitted in the working tree (`8904baf-wt-20261219`). Five untracked seed
reference files preserved (`CROSSWALK.csv`, `EARLIER.md`, `Model.mmd`, `SOURCES.csv`, `TEAM.txt`).
Active tickets: **B01** (`BLOCKED` — host Node `v26.15.1` Active LTS install required) and
**B02** (`REVIEW` — all 14 `B02` MF cards, `0002_b02_platform.sql`, and CI workflow locally PASS).
No `B03` work started.

## Completed this slice
- **Dependency/security baseline:** `next` `16.5.3` + `nanoid: 3.3.20` override; **`pnpm audit`
  = 0 advisories** across 254 dependencies (`pg@8.23.1` `CVE-2026-142201` tracked & mitigated).
  Zero new external npm dependencies added.
- **B01 governance modules (3/3 MF cards → `REVIEW`, `AT-MF-*` → `PASS`):**
  - `MF-169`: `docs/security/asvs-threat-model.md`, `tools/check-asvs.mjs` (+ `.test.mjs`)
  - `MF-179`: `tools/check-evidence.mjs` (+ `.test.mjs`)
  - `MF-180`: `tools/check-handoff.mjs` (+ `.test.mjs`)
- **B02 platform modules (14/14 MF cards → `REVIEW`, `AT-MF-*` → `PASS`):**
  - `packages/platform/` (26 files: 13 modules + 13 unit tests) covering `MF-017`, `MF-039`,
    `MF-127` (+ `docs/security/key-custody.md`), `MF-160` (+ `openapi/problem-details.json`),
    `MF-161`, `MF-162`, `MF-164`, `MF-165`, `MF-167`, `MF-168`, `MF-173`, `MF-175`, `MF-177`.
  - `MF-170`: `tools/security-scan.mjs` (+ `.test.mjs`) — secret scan + reproducible SBOM.
- **Database & CI:**
  - `db/migrations/0002_b02_platform.sql` + `db/b02-platform.integration.mjs` (additive
    `mf_platform` schema, append-only `audit_event`, version `2`; tested on disposable PG 19.0).
  - `.github/workflows/ci.yml` (`permissions: contents: read`, `postgres:19` service, pinned SHAs).
- **Evidence & trackers updated:** `docs/evidence/B02-acceptance.json`, `FEATURE_TRACKER.csv`,
  `TESTS.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.
- **Untouched boundaries:** `apps/api/src/*`, `apps/web/app/*`, `apps/worker/src/*`,
  `db/migrations/0001_bootstrap.sql`, `db/seeds/synthetic.sql`, `openapi/health.json`,
  `clients/health.mts`, `tools/toolchain.json`, `docs/evidence/B01-toolchain.txt`, global
  `C:\Program Files\nodejs\node.exe`, and existing PostgreSQL on port `5432`.

## Last verification observed (bundled Node `v26.5.0` on process PATH, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)
- `pnpm lint` → PASS (ESLint 10.17.0)
- `pnpm build` → PASS (api, web Next.js 16.5.3, worker)
- `pnpm typecheck` → PASS (strict)
- `pnpm test` → PASS (74/74)
- `pnpm test:integration` → PASS (3/3 on disposable PostgreSQL 19.0)
- `pnpm contract:check` → PASS (4/4), `pnpm client:check` → PASS (3/3 + strict compile)
- `pnpm test:scaffold` → PASS (5/5), `pnpm test:e2e` → PASS (2/2), `pnpm test:local` → PASS
- `pnpm security:scan` → PASS (0 findings, SBOM `components=254`, `sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`)
- `pnpm check:asvs` → PASS (11 controls), `pnpm check:handoff` → PASS, `node tools/check-tracker.mjs` → PASS

## Honest remaining items & next safe action
- **FAIL / BLOCKED:** `AT-B01.2-LTS` / `B01` — host `C:\Program Files\nodejs\node.exe` is
  `v27.0.0-alpha.0.4.0` (non-LTS alpha) and bundled runtime is `v26.5.0` (pre-LTS). Install
  Node `v26.15.1` Active LTS (`Lithium`), repin toolchain, and rebuild offline bundle
  (`manfund-offline-b021-complete-v2` still snapshots `84bcf99`).
- **NOT RUN:** Hosted GitHub Actions CI run for `.github/workflows/ci.yml`, Docker `postgres:19`
  container pull/parity test (Docker Engine `29.10.2` running, 0 images pulled), and parent
  rollup rows `AT-B01` and `AT-B02`.
- **Next safe action:** Human review & commit of this working tree, install host Node `v26.15.1`
  LTS and repin, rebuild offline bundle, execute hosted CI + Docker `postgres:19` parity, then
  close `B01`/`B02` before opening `B03`.

## Previous handoff and retained history

# Current handoff — B01/B02 issues & dependencies fixed (no app code changed)

UTC 2026-12-19T03:21:16Z. Branch main. Base HEAD 8904baf75af49b2175118014218f1fbcb32509e9.
Changes are uncommitted in the working tree. Five untracked seed reference files preserved.

## Completed this slice
- Recorded **B02.1 human review complete** (`2026-12-19`) in `TESTS.csv`,
  `FEATURE_TRACKER.csv`, and `docs/evidence/B02.1-acceptance.json`.
- Upgraded `next` `16.2.11` → `16.5.3` (`apps/web/package.json`) and added `nanoid: 3.3.20`
  override (`pnpm-workspace.yaml`). **`pnpm audit` dropped from 21 advisories (5 crit / 5 high /
  10 mod / 1 low) to 0 advisories** across 254 total dependencies.
- Documented `CVE-2026-142201` (Medium, unpatched upstream) on `pg@8.23.1` / `pg-protocol@1.16.1`
  with static-loopback mitigation.
- Updated stale `docs/compatibility.md` and `REUSE.csv`; added
  `docs/evidence/B01-upstream-support-2026-12-19.md`. Kept `tools/toolchain.json` and
  `docs/evidence/B01-toolchain.txt` untouched.
- Confirmed Docker Desktop `4.103.0` / Engine `29.10.2` is now running locally (0 images).
- Observed `C:\Program Files\nodejs\node.exe` unexpectedly switched to `v27.0.0-alpha.0.4.0`
  (non-LTS alpha). Did NOT modify global Node. Used bundled `v26.5.0` on process PATH for checks.

## Last verification observed (with bundled Node `v26.5.0` on process PATH)
- `pnpm audit --json` → 0 advisories.
- `pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm verify:b021` → PASS exit 0
  (lint, 3 builds incl. Next.js `16.5.3`, strict typechecks, 54/54 unit, 2/2 DB, 4/4 contract,
  3/3 client, 5/5 scaffold, 2/2 e2e, local cleanup, tracker check).

## Remaining blockers & next safe actions
1. **B01 (BLOCKED):** Install **Node `v26.15.1` Active LTS (`Lithium`)** on host (replacing
   `v26.5.0` pre-LTS and unexpected `v27.0.0-alpha.0.4.0`), repin toolchain files, rebuild
   offline bundle, and finish `MF-169`, `MF-179`, `MF-180`, and `AT-B01`.
2. **B02 (IN_PROGRESS — next implementation):**
   - Add CI workflow (`.github/workflows/ci.yml`) with pinned `actions/checkout` SHA
     `d23441a48e516b6c34aea4fa41551a30e30af803` (`v6.1.0`) and `postgres:19` service.
   - Verify container/Testcontainers (`R23`) parity on Docker Engine `29.10.2`.
   - Complete the 14 `B02`-wave MF cards (`MF-017`, `MF-039`, `MF-127`, `MF-160`, `MF-161`,
     `MF-162`, `MF-164`, `MF-165`, `MF-167`, `MF-168`, `MF-170`, `MF-173`, `MF-175`, `MF-177`)
     and run full `AT-B02`.

## Previous handoff and retained history

# Closing handoff — B02.1 COMPLETE

UTC 2026-12-19T02:57:31.3508630Z.
Active/closing ticket B02.1. Implementation complete, human review pending.
Branch main. Current Git revision 8904baf75af49b2175118014218f1fbcb32509e9.
Last tested implementation 84bcf996e694403a15561dd018bb7a202c721cd5.
This closing update leaves only DEVELOPER_NOTES.md and SESSION_HANDOFF.md modified
and uncommitted. No code changed. No next ticket started.

Changed files in the completed slice since e0dce97:
.env.example
DEVELOPER_NOTES.md
FEATURE_TRACKER.csv
REUSE.csv
SESSION_HANDOFF.md
TESTS.csv
apps/api/package.json
apps/api/src/bootstrap.ts
apps/api/src/main.ts
apps/web/package.json
apps/worker/package.json
db/b021.integration.mjs
db/local-postgres.mjs
docs/B02.1-acceptance.md
docs/evidence/B02.1-acceptance.json
docs/evidence/B02.1-complete-sandbox.json
docs/offline-install.md
eslint.config.mjs
package.json
pnpm-lock.yaml
pnpm-workspace.yaml
tools/local.mjs
tools/offline-bundle.integration.mjs
tools/offline-bundle.mjs
tools/postgres-readiness.d.mts

Last inspection command: Get-Date -AsUTC -Format o.
Exact observed output: 2026-12-19T02:57:31.3508630Z.
Last development validation command observed: node tools/check-tracker.mjs.
Exact observed output: PASS FEATURE_TRACKER.csv and TESTS.csv.
Last aggregate acceptance command: pnpm verify:b021, observed exit 0.
Prior observed results: lint/build/typecheck success, 54/54 default tests, 2/2 DB
integrations, 4/4 contract, 3/3 client, 5/5 scaffold, 2/2 end-to-end and local cleanup.
Clean Windows Sandbox restore reported PASS, exitCode 0, completed at
2026-12-19T02:49:33.4103624Z. See docs/evidence/B02.1-acceptance.json and
docs/evidence/B02.1-complete-sandbox.json.

Tests not run during this closing update: all tests, marked NOT RUN for this update.
Full AT-B02, CI, second physical host and live deployment tests remain NOT RUN.
Current B02.1 implementation failure: none known from the observed checks.
Known outstanding work: human review, parent B02 CI, separate B01 supported-runtime
and security-advisory review. These do not change recorded B02.1 implementation completion.
Parent FEATURE_TRACKER.csv row B02 is IN_PROGRESS and explicitly records B02.1 COMPLETE.

Migration risk: no migration changed in this completion slice. Preserve existing PostgreSQL
5432 and real data. Generated-file risk: web .next/.generated/dist outputs remain ignored.
Offline bundle manfund-offline-b021-complete-v2 snapshots code 84bcf99 before the evidence
checkpoint. Older bundles are historical. Do not replace current progress with snapshots.
Preserve CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt untracked.

Next action: human review of the completed B02.1 evidence. No further command is authorized
by this closing instruction. If later asked to resume, first run git status -sb and inspect
both diffs. The exact recovery command is pnpm verify:b021 with the offline environment
and PG_BIN documented in docs/B02.1-acceptance.md.
Stop after this handoff. No credentials or live services used.

## Previous handoff and retained history

# Current handoff — B02.1 COMPLETE

Updated 2026-12-19T02:50Z. Branch main. Implementation COMPLETE, human review pending.
Last tested code 84bcf996e694403a15561dd018bb7a202c721cd5. Evidence checkpoint follows.
No active edit and no next ticket started. Parent B02 IN_PROGRESS because CI remains.
B01 supported-runtime/advisory review remains separate. Full AT-B02 NOT RUN.
The historical checkpoints below describe earlier incomplete states and are retained.

AT-B02.1 PASS via pnpm verify:b021. Host results are lint, three builds, strict types,
54 default tests, 2 DB integrations, 4 contract tests, 3 client tests, 5 scaffold checks,
2 full end-to-end checks and automatic local setup/cleanup. Actual Nest API now accepts
an explicit pool. Web reflects real PostgreSQL success, failure and recovery in three
languages. No credentials or existing database use. All disposable clusters removed.
Current failure in B02.1 implementation is none.
Clean Windows Sandbox also passed all dependency/app commands using the refreshed bundle.
Database tests ran on the host because PostgreSQL/Python are not bundled. CI NOT RUN.

Evidence docs/evidence/B02.1-acceptance.json and B02.1-complete-sandbox.json.
Guide docs/B02.1-acceptance.md. Updated tracker/tests/reuse records identify completion.
Bundle C:/Users/Admin/manfund-offline-b021-complete-v2, 203 packages, snapshot 84bcf99.
Manifest SHA256 ad61874b6d14f3c1c7b71c6a0d6907ca2282e4fd4fb5987054ebe8f657b374e8.
Older bundles, including the one named final, are historical snapshots.
No migrations changed. Generated web client/build outputs remain ignored.
Workspace pins brace-expansion 5.1.4 to preserve a verifiable local tarball.
Preserve untracked CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt.

Inspect git status -sb, git diff and git diff --cached before any new work.
Exact recovery/acceptance command in PowerShell from C:/manfund:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
pnpm verify:b021
```

For the working local path use pnpm local with the same environment. Open its printed
web URL and press Ctrl+C to stop. .env.local is optional and ignored.
Next parent B02 work is CI. Do not treat historical B02.1 BLOCKED notes as current.
No credentials or live services added. Preserve PostgreSQL 5432.

## Historical handoffs

# Session handoff

2026-12-18T19:46:43Z · main · B02.1 local scaffold · no active edit
Code eaf1029af16c842e6b340aab6e6b49386624956f followed by tracker, test, reuse and notes checkpoint.
Preserve CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt untracked.
Inspect git status -sb, git diff, git diff --cached and git diff eaf1029..HEAD.
First run node --test tools/scaffold.test.mjs tools/scaffold.integration.mjs after build.
See DEVELOPER_NOTES.md#b021-scaffold for offline cache settings and exact build commands.
PASS three builds, 5/5 scaffold, 49/49 default, 2/2 disposable integrations.
Web and Nest API bind loopback. Readiness stays 503 without a pool. Worker is one-shot.
AT-B02 NOT RUN. B01 support review and independent frozen installation BLOCKED.
Next B02.1 check requires verified dependency metadata for independent reproduction.
No live services or credentials. Preserve PostgreSQL 5432. No CI work started.

## Paused checkpoint — 2026-12-19T02:14:36Z

Current scaffold slice is complete and committed. B02.1 remains incomplete and paused.
Branch main. HEAD 84f4a4b. Last tested code eaf1029af16c842e6b340aab6e6b49386624956f.
Before this handoff, staged and unstaged tracked diffs were empty. This handoff is now
modified and uncommitted. Existing untracked files remain CROSSWALK.csv, EARLIER.md,
Model.mmd, SOURCES.csv and TEAM.txt. Preserve all five.

Files changed in the committed scaffold since be52678 are .gitignore, package.json,
pnpm-lock.yaml, pnpm-workspace.yaml, tools/health.mjs, tools/health.d.mts,
tools/scaffold.test.mjs, tools/scaffold.integration.mjs, all files under apps/api,
apps/web and apps/worker, plus FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv,
DEVELOPER_NOTES.md and SESSION_HANDOFF.md. Inspect git diff be52678..HEAD for details.

Last recorded successful test: node --test tools/scaffold.test.mjs tools/scaffold.integration.mjs
at eaf1029, 5/5 PASS. Prior full default suite was 49/49 PASS and disposable integration
was 2/2 PASS. Tests during this pause were NOT RUN. Full AT-B02 is NOT RUN.
Current failure: default offline frozen install could not find package metadata. It passed
with the temporary cache recorded in DEVELOPER_NOTES.md#b021-scaffold. B01 support and
advisory review and an independent installation remain BLOCKED.

Exact next command after resuming, assuming existing build outputs:
node --test tools/scaffold.test.mjs tools/scaffold.integration.mjs
If outputs are missing, use the offline cache environment and build commands recorded in
DEVELOPER_NOTES.md#b021-scaffold first. Check git status and this handoff before resuming.

Migration risk: no migration was changed in the scaffold slice. Existing PostgreSQL on
port 5432 must remain untouched. Generated-file risk: the web build creates ignored
apps/web/.generated and .next output and may update tracked Next configuration files.
Inspect the diff after rebuilding. pnpm-lock.yaml changed in the committed scaffold and
independent reproduction is unverified. No further ticket has been started.
Resumed B02.1 at 84f4a4b. Recovery 5/5 passed before edits. Active slice is fresh-directory offline dependency reproduction. First run uses an empty package cache and is expected to fail.

## Resumed checkpoint — 2026-12-19T02:17:31Z

Active ticket B02.1 only. Fresh-directory offline reproduction slice complete.
Code ae25196 followed by this evidence checkpoint. Historical pause entry above retained.
Changed package.json and tools/offline-workspace.integration.mjs, plus tracker, tests,
developer notes and handoff. Five untracked reference files preserved.
Recovery before editing passed 5/5. pnpm test:reproduce passed 1/1 with recorded cache.
It installed with no node_modules in a new directory, built three apps and ran smoke
tests without changing the lockfile. Existing pnpm executable and store were reused.
Contract 4/4, client 3/3 plus strict compilation, tracker validation and default 49/49 PASS.
Database integrations this slice NOT RUN. Full AT-B02 NOT RUN.
Empty metadata cache still fails. Support review and independent-machine install BLOCKED.
No migrations, schema, production API or generated-file changes. Temporary builds removed.

Exact next recovery command in PowerShell 7 from C:\manfund:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:PNPM_CONFIG_CACHE_DIR=Join-Path $env:TEMP 'mf-apps-cxsogl1m.nce'
pnpm test:reproduce
```

Inspect Git status and diff first. Preserve this history and existing PostgreSQL 5432.
Next B02.1 work needs independent dependency metadata and support evidence.
No new ticket, external service or credentials used.
Active B02.1 default cache repair. First frozen install failed on missing busboy metadata. Next test clears cache override before fresh-directory install.

## Standard-cache checkpoint — 2026-12-19T02:20:00Z

Active B02.1 only. Local dependency installation no longer requires temporary metadata.
Code 4daa693 followed by this evidence checkpoint. Changed reproduction runner, tracker,
tests, developer notes and handoff. Existing history preserved.
PASS frozen offline install, fresh-directory reproduction 1/1 with three builds and
five smoke checks, default 49/49 and tracker validation.
The runner removes PNPM_CONFIG_CACHE_DIR from its child environment.
110 missing records were copied into standard pnpm cache without overwriting existing
records. Support and advisory limitations of the original offline index still apply.
Independent-machine/empty-cache reproduction BLOCKED. Full AT-B02 NOT RUN.
Database integrations NOT RUN this slice. No migrations or generated source changed.

Exact next local verification commands in PowerShell from C:/manfund:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
Remove-Item Env:PNPM_CONFIG_CACHE_DIR -ErrorAction SilentlyContinue
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm test:reproduce
```

Inspect Git first. Next B02.1 work requires independent dependency/support evidence.
No live service, credentials or existing PostgreSQL access. Preserve five untracked references.
Active B02.1 offline bundle at e9da742. First run node --test tools/offline-bundle.test.mjs for missing exporter and tamper rejection. Scope bundle tools, guide, scripts and continuity. Isolated stores only.

## Offline bundle checkpoint — 2026-12-19T02:27:30Z

Active B02.1 only. Offline dependency bundle slice complete.
Implementation and last tested code 685b59438e6a167d520125d569e03c87a79b9d40.
Following checkpoint changes tracker, tests, reuse, developer notes and this handoff.
Preserve prior history and five untracked references.
Bundle C:/Users/Admin/manfund-offline-bundle-final, Windows x64, 129 locked archives.
Manifest SHA256 462caaa501c3a49643a14f069f6fc35cf8cd8c275756cfed3a5a1d33323957a8.
Bundle snapshot includes implementation, not this subsequent evidence entry.
Bundled Node/pnpm and isolated empty stores passed frozen install, three app builds and
five smoke tests. Bundle validation 3/3, isolation 1/1, default 52/52, contract/client PASS.
Second physical machine and database integrations NOT RUN this slice.
Full AT-B02 NOT RUN. B01 support review remains unresolved.
Changed bundle tools, package scripts, ignore rules, web tracing root, guide and records.
No migration, existing database or API changes. Build outputs remain ignored.
No credentials or live services contacted.

Inspect git status and diff first. Exact next local recovery commands:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:MANFUND_OFFLINE_BUNDLE='C:\Users\Admin\manfund-offline-bundle-final'
pnpm test:bundle
pnpm test:bundle:restore
```

Recipient steps are in docs/offline-install.md. Copy the whole bundle to a Windows x64
machine and use runtime/node.exe restore.mjs restore with a new destination.
Next evidence needed is the recipient result and supported-runtime review.
Preserve PostgreSQL 5432. No next ticket or CI work started.
Active B02.1 Windows Sandbox verification at 6052900. First test requires disabled networking and read-only bundle mapping. Scope sandbox scripts, guide and evidence. Sandbox feature already enabled.

## Clean Windows checkpoint — 2026-12-19T02:34:04Z

Active B02.1 only. Clean Windows Sandbox verification complete.
Implementation and last tested source 36adcee93795c5353d9943c26d69e9c14cde796f followed
by tracker, test, reuse and notes checkpoint. Prior history preserved.
AT-B02.1-SANDBOX PASS in fresh Windows 10.0.19041.0 AMD64 guest. No initial Node or pnpm.
Network disabled, read-only bundle. Hash matched the recorded final bundle.
Frozen offline install, three builds, 5/5 guest smoke tests PASS. Host default 54/54.
Evidence docs/evidence/B02.1-windows-sandbox.json and DEVELOPER_NOTES.md#b021-clean-windows.
Logs under user profile/manfund-sandbox-results-b021. Created guest closed afterward.
Changed Sandbox launcher/test/guest script, guide, sanitized evidence and records.
No migration, generated-client, API or database changes. Preserve PostgreSQL 5432.
Standalone client/contract and database integrations NOT RUN this slice.
Second physical host NOT RUN. Full AT-B02 NOT RUN. Runtime support review unresolved.
First recovery command is node --test tools/sandbox.test.mjs after Git inspection.
To repeat the guest verification, use a NEW results directory:

```powershell
.\tools\verify-windows-sandbox.ps1 -Bundle "$env:USERPROFILE\manfund-offline-bundle-final" -Results "$env:USERPROFILE\manfund-sandbox-results-repeat"
```

Only Windows Sandbox was used. No live services, credentials, feature changes or new ticket.
Next B02 work includes CI and supported-runtime review, subject to user scope.
Active B02.1 completion at e0dce97. Recovery scaffold 5/5 passed. First test requires Nest API startApi factory with real PostgreSQL readiness. Scope app wiring, fixture reuse, required scripts, config, guide, acceptance evidence.
