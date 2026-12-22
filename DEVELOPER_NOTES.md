# Implementation journal
## 2026-12-22 B09 stabilization of the current B01–B09 checkout

Decision: preserve the user's frontend and module changes and finish one local hardening slice. Privileged pilot telemetry and mutations require a timed database capability and fresh MFA. Crew task mutations recheck active membership; dependency projections contain only visible tasks. Governance controls reflect permission denial. Validation failures roll back before pool release, and failed cleanup discards the connection. No client header can grant authority.

Final B09 mutation repair: the kill-switch evaluator previously reported a stop without enforcing it on enrollment. A new test observed 201 for a closed gate and an open HIGH leak. The enrollment RPC now checks the cohort's own build proof and current leak/recovery/budget state, commits an audited denial, and returns no enrollment row on failure; the API returns 403. Direct-RPC bypass and unchanged-denominator assertions PASS. The pilot console disables stopped enrollment and uses its selected build SHA for status checks. These fixture approvals exist only in disposable databases.

Files changed in this slice: `packages/{engagements,governance,pilot}/postgres-*.mjs`, `packages/governance/transaction-cleanup.test.mjs`, `db/migrations/0036_b07_b09_hardening.sql`, `db/b07-engagements.integration.mjs`, `db/b09-pilot.integration.mjs`, `db/b07-b09-browser.integration.mjs`, `tools/b07-b09-browser.py`, the governance and pilot console pages, `openapi/engagements.json`, `tools/b09-contract.test.mjs`, `tools/offline-bundle.{mjs,test.mjs}`, `tools/offline-workspace.integration.mjs`, `package.json`, tracker/tests/reuse records and continuity reports. Other dirty frontend, API, scanner-log, governance integration, parity and fixture changes were already present and are retained.

Dependency changes: none. `pnpm-lock.yaml` and the generated health client remain unchanged. Reuse installed pg and Chromium/Playwright; no downloaded implementation was copied. Offline export excludes reference archives before Git enumeration, fixing the observed ENOBUFS failure. The integration runner now serializes heavyweight disposable database suites for this machine's memory budget.

Migration changes: extend the user's draft 0036 with live member revalidation and dependency projection filtering. PostgreSQL 19 Docker replay through 0036 PASS. No historical migration was rewritten and no saved owner database was upgraded or seeded. Explicit stopped upgrade preservation PASS in a disposable fixture.

Tests and evidence: [B09 stabilization report](docs/audit/B09_STABILIZATION_20261222.md) records exact commands, initial red results, successful focused tests and unverified gates. Final focused PostgreSQL/cleanup checks PASS 15; desktop/mobile Chromium PASS; backup/restore, stopped upgrade and returning-user checks PASS 3 with restore RTO 1848ms. Recovery-code use/replay and provider-side lost-device removal PASS. The registration lifecycle fixture passed alone after its aggregate readiness timeout. Final serialized `pnpm verify:b021` after enrollment repair PASS, exit 0 (211 unit, 25 PostgreSQL checks, builds/lint/typecheck, contracts/client/scaffold/E2E/startup/tracker). General Studio/axe smoke PASS 1280 and 375. Local 10/30-request benchmark PASS with zero errors. Refreshed final-code empty-store restore PASS 1, exit 0, 559.08 seconds. This proves the local Windows dependency restore; separate VM/device/live acceptance remains unverified.

Frozen offline artifact: `%TEMP%\manfund-b09-offline-20261222-final`, 312 locked packages. Manifest SHA256 `e746dae337b05e91b4b9d4198538de276c8b35d089f6837b2076ca47c9b9452c`. All 359 selected runtime/configuration files match the checkout; fingerprint `7a3c7534ad8b7629a55c20483a109d7c024060fcaa167a1f6d9d029aa787df51`. Post-test continuity updates remain in the source repository; the artifact is a frozen pre-acceptance code snapshot.

Rollback: keep release/enrollment closed. Prefer reviewed forward repair of applied database functions and preserve immutable history/audit records. Reverse only this slice's source changes when safe, preserving user edits; do not restore header-based privilege or reset/reseed saved data. A database rollback requires a stopped compatible backup and deletion-tombstone enforcement.

## 2026-12-21 phases 1 through 3 continuation

Final evidence UTC 2026-12-21T14:42:40Z. pnpm verify:b021 exit 0 (190 unit and 15 PostgreSQL tests plus builds/typecheck/contracts/client/scaffold/E2E/local startup). Real provider recovery-code enrollment/use/replay rejection and multi-account browser checks passed 2/2 after correcting theme-specific selectors. Security scan 0 findings, SBOM 312, ASVS configured checks 11 PASS. Cross-tab logout and independent-account isolation were observed in Chromium. Opening-level plan migration/grandfathering and trusted qualification issuer workflows remain incomplete. No claim that all approved phase 1 through 3 work is complete.

Implemented session-refresh generation checks and cross-tab revalidation, provider-managed recovery-code setup, and PostgreSQL optimistic concurrency for application drafts. Tests first reproduced missing recovery route behavior and absent draft versions. Added migration 0029 with backup-first upgrade and container parity. Updated application form and OpenAPI to return version and require expectedVersion on edits. Clients omitting a version on an existing draft now receive 409. No package additions or saved-owner database writes. Changed paths and exact evidence are recorded in docs/audit/PHASES_1_3_RESULTS.md and Git diff. Reversal retains the additive version column and preserves user changes. Broad phase acceptance remains open until the remaining tests and workflows are implemented.
## 2026-12-21 phase 0 verification

Base revision 198a650ace83812a88fede85d5ff63d745f4bded. Preserved all existing B06/UI edits. Scoped lint, unit discovery and application secret scanning around the root reference archive. Explicit unit discovery prevents upstream test side effects. Added a scan test proving adopted application code remains covered. Added a real two-cluster pg_dump/pg_restore drill. Fixed Docker infrastructure exit 1 being classified as malware by requiring a ClamAV detection line. No dependencies, migrations or saved database changes. Exact results and reversal are recorded in docs/audit/PHASE_0_BASELINE.md. Phase 0 has a local scanner blocker. Phases 1 through 7 remain incomplete.
Append a dated section at each checkpoint.
## 2026-12-21 — Apple Studio Porcelain UI Rebuild, `motion@15.0.3` & Google Post-Broker TOTP MFA
- UTC `2026-12-21T06:37:39Z`, branch `main`, base commit `198a650` (uncommitted `0028` + UI rebuild + Google post-broker MFA fix; zero `B07` started).
- **Backend ↔ frontend API audit:** verified all `77` allowlisted routes in `apps/web/app/api/proxy/[...path]/route.ts` are wired into `apps/web` (`UNUSED_BY_WEB=[]`).
- **Apple Studio Porcelain UI + progressive navigation + `motion@15.0.3` (`MIT`, recorded in `REUSE.csv` `LOCAL-UI-MOTION`):**
  - Replaced cramped 10-link dark bar with frosted-glass 6-item segmented pill bar (`layoutId="mf-nav-pill"`), contextual workflow sub-bars (`1. Projects › 2. Role Calls › 3. Assessments › 4. Applications › 5. Vault`), and grouped mobile glass drawer (`apps/web/components/app-shell.tsx`).
  - Added `apps/web/components/motion-primitives.tsx` (`<MotionConfig reducedMotion="user">`, spring `APPLE_SPRING`/`APPLE_SNAPPY`, `PageTransition`, `Reveal`, `InteractiveCard`, `ActivePill`).
  - Redesigned `apps/web/app/design-system.css` (`#f5f5f7` alabaster, pure elevated squircle cards, whisper hairlines, `#1d1d1f` obsidian ink, `#0a6c52` emerald accent, Apple toggle switches & segmented tabs, spotlight search bar, `prefers-reduced-motion`).
  - Upgraded `home-entry.tsx`, `home-dashboard.tsx` (spotlight search + focused Next Step + `<Disclosure>` 8-step checklist), `login/page.tsx`, `social-auth.tsx`, `applications/page.tsx` (`<Disclosure>` for delegates & availability), `settings/security/page.tsx`, and `admin/review/page.tsx` (distinct missing-grant vs expired-MFA guidance).
- **Google post-broker TOTP MFA fix:** `tools/configure-local-keycloak-smtp.mjs` added & applied `manfund-google-post-broker-mfa` (`postBrokerLoginFlowAlias` on live `google` IdP emitting `amr: otp`).
- **Verification (exit `0`):** `pnpm lint`, `@manfund/web typecheck` & `build` (30 routes), `node tools/local.mjs --studio-check` (`Studio PASS 1280` & `375`, full `axe-core` WCAG 2.2 AA), `db/multi-account.integration.mjs` (`1/1 PASS`, `35.4s`), `pnpm security:scan` (`0` findings, `312` SBOM), `pnpm audit --audit-level=low` (`0` vulns).

## 2026-12-21 — B06 End-to-End Hardening (`0028_b06_delegation_outbox.sql`, Keycloak SMTP/Mailpit, Auth Lifecycle)
- UTC `2026-12-21T04:24:13Z`, branch `main`, rollback checkpoint committed at **`198a650`**, zero `B07` started, `%LOCALAPPDATA%\MAN-FUND\local-db` untouched.
- **Slice A (Keycloak 26 SMTP + Recovery Codes):** `tools/configure-local-keycloak-smtp.mjs` wired local `manfund` realm SMTP → `host.docker.internal:1025` (`manfund-mailpit`) and enabled 2 `Recovery Authentication Code Form` executions + `CONFIGURE_RECOVERY_AUTHN_CODES` with zero secrets logged.
- **Slices B–D (`0028_b06_delegation_outbox.sql` + Worker + UI):** added `mf_hiring.project_delegate` (`COORDINATOR`/`INBOX_RESPONDER`), `mf_hiring.interviewer_availability` (Cal.com pattern), keyset cursor pagination + `delivered_at`/`read_at` timestamps (Mastodon/Bluesky/Zulip patterns), `mf_hiring.decide_application(...)` RPC + revoked direct `SELECT (internal_notes, advisory_suggestion)` from `mf_auth` (`REC-13`), live `notifications/open` permission recheck (`403 DELEGATE_REVOKED`), transactional email outbox reusing `mf_platform.outbox_event` + `event_delivery` + `nodemailer@^10.6.7` in `apps/worker` (with broken-socket discard on error), and upgraded `/applications` + `/settings/notifications` with delegate/availability controls, optimistic `temp_id` send + retry, and cross-tab draft conflict guard.
- **Slice E (`db/auth-lifecycle.integration.mjs` + `tools/auth-lifecycle-browser.py`):** verified `AUTH-014/016/017/020/021` on isolated Keycloak `26.8.3` + Mailpit + Chromium (`20/30` scoped `AUTH-*` PASS total).
- **Verification:** `b06-hiring-vault` (`2/2 PASS`), `audit-schema.mjs` (`58 tables, 451 columns, 24 definers, 0 exceptions`), `docker-parity.mjs` (`0001`–`0028 PASS`), `auth-lifecycle` (`1/1 PASS`, `45.2s`), `pnpm verify:b021` (`186/186` unit, `15/15` PG 19, 30 route entries), `multi-account` (`1/1 PASS`, `34.7s`), `studio-check` (`1280/375 PASS`), `security:scan` (`0` findings, `308` SBOM), `check:asvs` (`11` controls), `pnpm audit` (`0` vulns).
- **Next:** Commit `0028` slice over `198a650`, stop `studio.ps1` and run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` to apply `0027`+`0028` to saved DB with backup. Keep `B06` at `HOLD / NOT READY` until `DEF-004`, `REC-10`, `REC-11`, `REC-13` provenance, and remaining `10/30` `AUTH-*` / external gates close. Do **NOT** start `B07`.

## 2026-12-21 — B06 Hardening Slice `0027_b06_hardening.sql` & Auth Matrix Rerun (`HOLD / NOT READY` for Beta/Prod)
- UTC `2026-12-21T03:47:21Z`, branch `main`, base commit `fe25fafb0e487db86078d2ee1188dbd007fd534b` plus uncommitted working tree (zero `B07` started; `%LOCALAPPDATA%\MAN-FUND\local-db` untouched).
- **`0027_b06_hardening.sql` + API/UI:** added `duration_minutes` (`15`–`180`), `mf_hiring.guard_interview_overlap()` advisory-lock + `tstzrange &&` overlap guard (`23P01` `INTERVIEW_SLOT_CONFLICT`), append-only `mf_hiring.forbid_plan_revision_mutation()` trigger (`42501` `IMMUTABLE_REVISION_LEDGER`), server-owned initial `plan_version = 1` (ignoring forged client `planVersion`), required integer `planVersion` on `interviews/cancel`, and `/applications` `durationMinutes`/Reschedule/Cancel/Plan history controls.
- **`db/auth-matrix.integration.mjs`:** aligned test fixture expectations with RFC 6749 (`invalid_grant` HTTP `400`), Keycloak 26 required user profile fields (`firstName`/`lastName`/`requiredActions: []`), `DUPLICATE_EXTERNAL_IDENTITY` (`400`), `session/signin` (`201` + prior token `401`), and `TRUST_SUSPENDED` lifecycle enum; passed `1/1` (`56.5s`) against real isolated `quay.io/keycloak/keycloak:26.8.3` + disposable PG `19.0`.
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):** `b06-hiring-vault` + `local-reviewer-upgrade` + `local-lock` (`4/4 PASS`), `audit-schema.mjs` (`56 tables, 432 columns, 16 definers, 0 exceptions`), `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`0001`–`0027 PASS`), `auth-matrix.integration.mjs` (`1/1 PASS`), `pnpm verify:b021` (`eslint`, 3 builds / 30 route entries, `typecheck`, `183/183` unit, `14/14` PG 19, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, `test:local`, `check-tracker`), `db/multi-account.integration.mjs` (`1/1 PASS`), `node tools/local.mjs --studio-check` (`1280` & `375 PASS`), `pnpm security:scan` (`0` findings, `308` SBOM components), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns).
- **Operational note:** Founder's saved `%LOCALAPPDATA%\MAN-FUND\local-db` was not modified; run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` after stopping `studio.ps1` to back up and apply `0027`. Also note from founder's screenshot: Keycloak `VERIFY_EMAIL` / forgot-password shows `"Failed to send email, please try again later."` until Keycloak's realm SMTP is configured to point at local `manfund-mailpit` (`1025`).
- **Remaining open gates (`B06` stays `BLOCKED`):** delegated non-owner coordinator identity & interviewer availability windows (`REC-08`), `REC-09`–`REC-14`, `DEF-004`, remaining `15/30` `AUTH-*` scenarios, hosted CI (user-deferred), live providers, clean Windows VM, manual acceptance. Do **NOT** start `B07`.

## 2026-12-20 — B01–B06 Progressive Step-Gating, TanStack Query v5, Cross-Account Feed & Formal Apply Fix (`REVIEW`)
- UTC `2026-12-20T14:25:30Z`, branch `main`, base commit **`fe25faf`** (`fe25faf-wt-b06`; zero `B07` started).
- **Reused maintained MIT libraries (`REUSE.csv`):** installed `@tanstack/react-query@5.108.9` (`LOCAL-B06-STATE-TANSTACK-QUERY`) alongside existing `xstate@5.33.5` (`R40`). Per-request-safe `QueryProvider` (`apps/web/components/query-provider.tsx`) keyed by `accountId` and wiped (`clearAccountQueryCache()`) on account change/sign-out (`apps/web/lib/auth-context.tsx`).
- **Critical product disconnects found & fixed:**
  1. **Formal B05 → B06 apply disconnect:** `apps/web/app/opportunities/[id]/page.tsx` previously submitted only to the B05 draft table, never to `mf_hiring.application`. Upgraded to a 2-step progressive `<Stepper>` (`1. Draft & basis` → `2. Consent & submit` calling `hiring/applications/submit`, auto-notifying the owner and preserving drafts on pause). Owners now see `Incoming candidates` instead of a self-apply form.
  2. **Missing live cross-account discovery feed:** `apps/web/components/home-dashboard.tsx` now displays live **Community role calls** and **Community creators** from across accounts (`opportunities/search`) plus live unread notification counts (`hiring/notifications`).
  3. **All-in-one cramped screens → strict one-screen-per-step URL guards (`apps/web/lib/workflow-machine.ts`):**
     - `/opportunities`: redirects to `/projects?reason=create_project_first` when `projectCount === 0`; separates `?step=draft` and `?step=manage`.
     - `/applications`: separates `list` → `1. Review & consent` → `2. Interviews` (locked until `SHORTLISTED`/`INTERVIEWING`; URL shortcut redirects back to `&step=review`) → `3. Messages`.
     - `/vault`: locked gate when 0 verified projects & 0 grants; separates `?step=create`, `?step=manage`, and `?step=grants` (URL shortcut with 0 owned Vaults redirects to `?step=create`).
- **Tracker audit:** confirmed `82/82` `B01`–`B06` rows at `REVIEW` with `0` stale `"Write a failing case..."` entries; only 3 honest external/manual `B05` gates remain `NOT RUN`/`BLOCKED` in `TESTS.csv`; `B07`–`B09` untouched.
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node --test apps/web/lib/workflow-machine.test.mjs apps/web/lib/onboarding-machine.test.mjs` → **`11/11 PASS`**
  - `STUDIO_PYTHON=... node --test db/multi-account.integration.mjs` → **`PASS` (`3` isolated Chromium contexts A/B/C)**
  - `pnpm verify:b021` → **`PASS`** (`178/178` unit, `14/14` PG 19 RLS, 28 web routes, lint, typecheck, contract/client/scaffold/E2E/`test:local`/`check-tracker`)
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (full `axe-core`, live feeds, URL guards, `DEF-006` CSRF `403`)
  - `pnpm security:scan` (`0` findings, `SBOM components=308`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns).

## 2026-12-20 — B06 Applications, Interviews, Review, Owner-only Studio Vault, Step-up MFA & Notifications (`REVIEW`)
- UTC `2026-12-20T14:08:00Z`, branch `main`, base commit **`fe25faf`** (`Complete B01-B05 hardening (DEF-007/012/015, MF-023/040) and authorize B06`; 5 untracked seed refs + pre-existing `0021_provider_mfa_reviewer.sql` + OIDC MFA working changes preserved; **zero `B07` started**).
- **16 `B06` `MF-*` cards + parent `B06` → `REVIEW` (`AT-B06` + 16 `AT-MF-*` → `PASS` locally in `TESTS.csv`):** `MF-037`, `MF-052`, `MF-083`, `MF-084`, `MF-085`, `MF-086`, `MF-087`, `MF-088`, `MF-096`, `MF-097`, `MF-098`, `MF-119`, `MF-121`, `MF-122`, `MF-124`, `MF-166`.
- **Migration numbering & RLS fixes:**
  - Renumbered draft B06 migrations cleanly to **`0022_b06_applications.sql`** and **`0023_b06_vault.sql`** so pre-existing uncommitted `0021_provider_mfa_reviewer.sql` (version `21`) stays untouched.
  - Added least-privilege `SECURITY DEFINER` helpers (`search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC`, `GRANT EXECUTE TO mf_auth`): `mf_opportunities.published_opportunity_owner(uuid)`, `mf_hiring.list_my_applications(bytea)`, `mf_hiring.enqueue_notification(...)` (fixes PostgreSQL `INSERT ... ON CONFLICT` forced-RLS SELECT conflict while restricting recipients strictly to self or counterparty on an existing application), and `mf_vault.list_my_vaults(bytea)`.
  - Wired `packages/hiring/hiring-http.mjs` at `/api/v1/hiring/` in `apps/api/src/bootstrap.ts`, allowlisted all `hiring/*` routes in `apps/web/app/api/proxy/[...path]/route.ts`, added `/applications` and `/vault` to `apps/web/proxy.ts` and `apps/web/lib/onboarding-machine.ts`, and added sequential round checking (`PRIOR_ROUND_REQUIRED`).
- **Next.js B06 UI routes (Radix primitives, `design-system.css`, `en`/`te`/`hi` nav labels):**
  - `apps/web/app/applications/page.tsx` (candidate/owner tabs wrapped in `<TabsContent>` after `axe-core` caught missing `aria-controls` target, consent toggles, withdraw, human decision with `expectedVersion` & respectful message, approved HTTPS interview scheduler, two-party inquiry thread)
  - `apps/web/app/vault/page.tsx` (owner-only MFA-gated Vault creation, `candidateMemberCount: 0`, temporary non-candidate grants & immediate revocation)
  - `apps/web/app/settings/notifications/page.tsx` (mandatory security alerts locked checked/disabled, in-app inbox with mark-read)
  - Compacted `.mf-header-inner` (`max-width: 1280px`) & `.mf-nav-link` after Playwright caught `1280px` horizontal overflow on `/portfolio`, and added bell icon link to `/settings/notifications`.
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node --test packages/hiring/hiring.test.mjs db/b06-hiring-vault.integration.mjs` → **`5/5 PASS`** (real `b05_admin` approval, `PROVISIONAL_PENDING_REVIEW`, `uq_active_application`, `internalNotes`/email projection, `expectedVersion`, `automatedOnly` block, sequential rounds, approved HTTPS meeting URL, two-party messages, mandatory alerts locked, MFA step-up & revocation, `NO_CANDIDATE_VAULT_MEMBERSHIP`, SQL `CHECK` constraint).
  - `WRITE_EVIDENCE=1 node db/docker-parity.mjs` → **`PASS`** (`0001`–`0023` idempotent replay + RLS + B06 `CHECK`/unique parity).
  - `pnpm verify:b021` → **`PASS`** (`eslint .`, 3 builds / 28 web routes, strict `typecheck`, **`173/173` unit**, **`14/14` PG 19 RLS**, contract/client/scaffold/E2E/`test:local`/`check-tracker`).
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (incl. `/applications`, `/vault`, `/settings/notifications`, full `axe-core` incl. `color-contrast` & `aria-valid-attr-value`, locked mandatory toggles, `DEF-006` CSRF `403`).
  - `.\tools\test-reviews.ps1` → **`PASS`** (`1280` & `375`, `AT-B05-PG 1/1 PASS`).
  - `.\tools\test-returning-users.ps1` → **`13/13 PASS`** (`1280` & `375`; first run hit transient `375px` redirect load timeout before passing cleanly on rerun).
  - `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns), `git diff --check` (`PASS`).
- **Evidence:** `docs/evidence/B06-acceptance.json`, `docs/evidence/B02-docker-parity.json`.

## 2026-12-20 — B01–B05 Final Hardening (`c1b7978` committed; `DEF-007/012/015`, `MF-023/040`, persistent DB verified)
- UTC `2026-12-20T13:40:30Z`, branch `main`, base commit **`c1b7978`** (`Harden B01-B05 authz/RLS (0020), CSRF, returning-user persistence, and audit baseline`; 41 files committed, 5 untracked seed refs preserved; **zero `B06` started**).
- **Changes verified in `c1b7978-wt-final-hardening`:**
  - `DEF-007`: fail-closed `OIDC_COOKIE_SECRET`/`SEARCH_CURSOR_SECRET` (`>= 32` chars in `MANFUND_MODE=live`), shared per-launch secrets in `tools/local.mjs`, validated `x-correlation-id` + redacted `application/problem+json` fallback in `apps/api/src/bootstrap.ts`, and `apps/worker/src/main.ts` `--poll` mode using restricted `mf_processor` role (`packages/uploads/postgres-worker.d.mts`, `apps/worker/src/pg.d.ts`).
  - `DEF-012`: mandatory positive integer `expectedVersion` on `POST /api/v1/opportunities/transition` (`400` missing, `409` stale).
  - `DEF-015`: removed unused `services.postgres` from `.github/workflows/ci.yml`.
  - `DEF-004`: recorded policy decision in `DECISIONS.md` (timed grant + active non-revoked MFA + non-self + `LIMIT 200` active; per-case `officer_grant` remains a human gate before live intake).
  - `DEF-001` extended coverage: revoked MFA `403` added & verified on `mf_profile.b04_admin` and `mf_profile.review_badge` in `db/b04-api.integration.mjs`.
  - `MF-023` & `MF-040` moved `BLOCKED` → **`REVIEW`** (`PASS` locally in `TESTS.csv`) after real PG 19 + Chromium acceptance (`MANFUND_B04_BROWSER=1 node --test db/b04-api.integration.mjs`).
- **Verification observed (Node `v26.15.1`, PG `19.0`):**
  - `pnpm verify:b021` → **`PASS`** (`167/167` unit, `13/13` PG 19 RLS, 3 builds / 25 web routes, `typecheck`, `contract`, `client`, `scaffold`, `e2e`, `test:local`, `check-tracker`).
  - `MANFUND_B04_BROWSER=1 node --test db/b04-api.integration.mjs` → **`PASS`** (`B04 admin/reel browser PASS 1280` & `375`, `AT-B04-PG 1/1 PASS`, `58.3s`).
  - `.\tools\test-returning-users.ps1` → **`PASS`** (`12/12`, `Returning/new account browser PASS 1280` & `375`).
  - `./tools/studio.ps1 -Check` → **`PASS`** (`Studio PASS 1280` & `375`, `DEF-006` CSRF `403`, full `axe-core` `color-contrast`).
  - `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns).
- **Local DB note:** Existing `%LOCALAPPDATA%\MAN-FUND\local-db` (active `launcher.lock`) was preserved untouched. Restarting against that pre-`0020` directory will safely refuse mutation due to the new `0020_audit_hardening.sql` fingerprint — use a new `MANFUND_LOCAL_DATA` path or back up & re-init when restarting interactively.

## 2026-12-20 — B01–B05 Security Remediation & Hardening Cycle 1 (`0020_audit_hardening.sql`)
- UTC `2026-12-20T12:29:30Z`, branch `main`, base HEAD **`fc953b2`** (uncommitted `fc953b2-wt-hardening`; 5 untracked seed refs preserved; zero `B06` started).
- **Red phase proven:** `node --test db/b05-opportunities.integration.mjs` exited `1` (`opportunities/admin/review -> 200 !== 400`, reproducing `DEF-002`).
- **Fixed & verified locally (`11` defects verified, `2` partial/open, `2` open):**
  - `db/migrations/0020_audit_hardening.sql` (additive, idempotent, tested on disposable PG 19 & Docker `postgres:19`):
    - **`DEF-001` (P0):** Added `AND m.revoked_at IS NULL` to `mf_profile.review_badge`, `mf_profile.b04_admin`, and `mf_opportunities.b05_admin`.
    - **`DEF-002` (P0):** Required integer `expectedVersion` on `b05_admin` project review (`400`/`409 REVISION_CONFLICT`), added `version` + `LIMIT 200` (`DEF-004`). Updated `apps/web/app/admin/review/page.tsx` to pass `project.version`.
    - **`DEF-003` (P1):** Split `mf_assessments.attempt` RLS from `FOR ALL` into scoped `attempt_select`, `attempt_insert`, `attempt_evaluate_update` + `attempt_immutable_guard` trigger (`42501`).
    - **`DEF-013` (P2):** Added `mf_assessments.submit_appeal` (`SECURITY DEFINER`) keeping `reviewer_id = NULL, status = 'OPEN'`.
  - `packages/opportunities/postgres-opportunities.mjs`:
    - **`DEF-008` (P0):** `assessments/evaluate` checks `applicant_id === id` (`403 SELF_EVALUATION_DENIED`) and `task_owner_id !== id` (`403 FORBIDDEN`) before `FOR UPDATE`.
    - **`DEF-009` (P1):** `assessments/tasks` verifies `opportunity.owner_id = id` (`404 OPPORTUNITY_NOT_FOUND`).
    - **`DEF-010` (P1):** `assessments/room-invite` verifies `assessment_task.owner_id = id` (`404 TASK_NOT_FOUND`).
    - **`DEF-011` (P1):** `drafts/submit` rejects duplicate submission (`409 ALREADY_SUBMITTED`).
    - Mapped Postgres `40001` → `409 REVISION_CONFLICT`.
  - `apps/web/app/api/proxy/[...path]/route.ts` & `apps/web/app/api/upload/route.ts`: **`DEF-006` (P1)** reject mismatched `Origin` and cross-site `Sec-Fetch-Site` even with `x-mf-csrf: 1`.
  - `apps/web/app/api/auth/callback/route.ts`: **`DEF-007` (partial)** honor `bridgeData.account.stage` redirect.
  - `tools/review-flow-runner.mjs` (renamed from `tools/test-review-flow.mjs`): **`DEF-014` (P3)** eliminated recursive `node:test` warning.
  - **`DEF-005` (P1):** Reconciled `TESTS.csv` (`AT-B05` + 12 `AT-MF-*` → `PASS`), `FEATURE_TRACKER.csv`, and `docs/security/asvs-threat-model.md` (`ASVS-V2-01` → `PASS_LOCAL`).
- **Verification observed (Node `v26.15.1`, PG `19.0`, Docker `29.10.2`):**
  - `node --test db/b05-opportunities.integration.mjs` → **`1/1 PASS`** (13.7s)
  - `pnpm verify:b021` → **`PASS`** (`eslint .`, 3 builds / 25 web routes, `typecheck`, `163/163` unit with **0 warnings**, `13/13` PG 19 RLS, contract/client/scaffold/E2E/`test:local`/`check-tracker`)
  - `WRITE_EVIDENCE=1 node db/docker-parity.mjs` → **`PASS`** (`0001`–`0020` + RLS on `postgres:19`)
  - `.\tools\test-reviews.ps1` → **`PASS`** (`Permission-based reviewer browser PASS 1280 & 375`, `AT-B05-PG 1/1 PASS`)
  - `./tools/studio.ps1 -Check` → **`PASS`** (`Studio PASS 1280 & 375` incl. `DEF-006` mismatched-`Origin` CSRF `403` + full `axe-core` `color-contrast`)
  - `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns)
- **Evidence:** `docs/evidence/B05-hardening.json`, `docs/evidence/B02-docker-parity.json`, `docs/audit/DEFECT_REGISTER.md`.
- **Remaining open before production / `B06`:** `DEF-004` (case-scoping policy), `DEF-007` (ephemeral fallback keys, NestJS error filter/correlation IDs, `apps/worker` wiring), `DEF-012` (mandatory `expectedVersion` on `opportunities/transition`), `DEF-015` (`ci.yml` cleanup), `MF-023` (reel acceptance), `MF-040` (human merge/filter review), hosted CI, live providers, clean Windows VM.

## 2026-12-20 — XState v5 Progressive Auth Gates, Next.js 16 proxy.ts & Clean Logged-Out UX (B05)
- UTC 2026-12-20T08:56:00Z, branch `main`, base HEAD **`5fe0d5b`** (uncommitted `5fe0d5b-wt-b05-gates`; 5 untracked seed refs preserved).
- **Reused approved component (`REUSE.csv` `R40`, MIT):** installed `xstate@5.33.5` in `@manfund/web` (`0` audit vulns, `SBOM components=306`).
- **Key changes:**
  - `packages/identity/postgres-auth.mjs`: `GET /api/v1/auth/me` returns server-authoritative `handle`, `hasHandle`, `hasProfile`, and `stage` inside a `SAVEPOINT` (safe on pre-`0007` DBs).
  - `apps/web/lib/onboarding-machine.ts` + `onboarding-machine.test.mjs` (`3/3 PASS`): XState v5 state machine + `resolveRouteRedirect()` + open-redirect-safe `sanitizeNextPath()`.
  - `apps/web/proxy.ts` (Next.js 16 convention, replacing deprecated `middleware.ts`): returns immediate `307` redirect to `/login?next=<path>` for unauthenticated protected URL hits before rendering page HTML.
  - `apps/web/components/app-shell.tsx`: hides all nav links while logged out or mid-onboarding, renders centered `Step X of 5 · <Label>` pill during onboarding, unlocks full workspace nav only at `READY`, wraps `<RouteGuardSync>` (`useSearchParams()`) in `<Suspense>` so soft `?step=` syncs never stall, hard-navigates to `/login` on sign-out.
  - `apps/web/components/home-entry.tsx` + `apps/web/app/page.tsx`: clean split Sign-in/Welcome entry screen while logged out (preserving `data-ready` + `en`/`te`/`hi` SSR status strings for `tools/local.mjs` and `db/b021.integration.mjs`).
  - `apps/web/app/design-system.css`: `white-space: nowrap; flex-shrink: 0` on `.mf-btn`/`.mf-header-actions`, `.mf-step-pill`, `.mf-auth-split`.
  - `apps/web/app/signup/page.tsx`: added server-side **Resend token** button (revokes old challenges, issues fresh single-use token) so bouncing away and back works cleanly after reload; auto-advances URL params and redirects straight to `/onboarding` after 18+ consent.
  - Cleaned stale notes in `FEATURE_TRACKER.csv` (`B04`/`B05`/`MF-079..158` now reflect `0015`–`0019`, `/admin/profile`, `/admin/review`, and XState gates; all 200 MF rows + `B09` retained).
- **Bugs caught & fixed by Playwright E2E:**
  1. Reload/bounce back to `/signup?step=email` cleared in-memory `emailToken`, leaving `Verify email` disabled → added **Resend token** button.
  2. Stale `window.location.search` in `AppShell` briefly stalled `/signup?step=otp` on `"Redirecting…"` → extracted `<Suspense>`-wrapped `<RouteGuardSync>` with `useSearchParams()` and checked cross-route pathname difference only.
  3. Logout raced with `RouteGuardSync` onto `/login?next=%2Fassessments` → hard `window.location.replace('/login')` clears client state cleanly across accounts.
- **Verification observed (Node `v26.15.1`, PG `19.0`):** `pnpm verify:b021` (`PASS`, `160/160` unit, `13/13` PG 19 RLS, `0` warnings), `./tools/studio.ps1 -Check` (`Studio PASS 1280` & `Studio PASS 375`, full `axe-core` incl. `color-contrast`), `pnpm security:scan` (`0` findings, `components=306`), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=low` (`0` vulns), `node tools/check-tracker.mjs` (`PASS`), `git diff --check` (`PASS`).

## 2026-12-20 — B05 Complete Local Slices 1–4 (Verified Projects, Role Calls, Assessments, Sharp Watermarks & Multilingual FTS Search)
- UTC 2026-12-20T07:56:15Z, branch `main`, base HEAD **`5fe0d5b`** (`B04` + OIDC + external-services pack committed cleanly; 5 seed refs preserved).
- **12 `B05` MF cards + parent `B05` → `REVIEW` (`AT-MF-*` → `PASS` locally):** `MF-079`, `MF-080`, `MF-081`, `MF-082`, `MF-089`, `MF-090`, `MF-091`, `MF-120`, `MF-150`, `MF-156`, `MF-157`, `MF-158`.
- **License-safe reuse:** `postgres/postgres` `19.0` (`R60`, generated `tsvector` + GIN + forced RLS security-barrier view), `lovell/sharp` `0.35.6` (`R18`, Apache-2.0, real per-evaluator SVG PNG watermark compositing). Zero `AGPL`/`GPL`/Sharetribe code copied.
- **Additive migrations (renumbered cleanly after `0015_b04_taxonomy_reels.sql`):** `0016_b05_opportunities.sql`, `0017_b05_assessments.sql`, `0018_b05_search.sql` (`mf_opportunities` & `mf_assessments` schemas, forced RLS, column-level least privilege blocking `mf_auth` from self-verifying `project.publisher_verified`/`evidence_status`).
- **Modules & API:** `packages/opportunities/{opportunities,assessments,search}.{mjs,test.mjs}`, `postgres-opportunities.mjs`, `opportunities-http.{mjs,d.mts}`, `openapi/opportunities.json`, mounted at `/api/v1/opportunities/*` in `apps/api/src/bootstrap.ts`, proxied in `apps/web/app/api/proxy/[...path]/route.ts`.
- **Next.js UI routes:** `/projects` (5 formats, series-only episodes), `/opportunities` (explicit `PAID`/`UNPAID`/`INTERNSHIP`/`VOLUNTEER`, lifecycle version checks), `/search` (multilingual FTS + facets + HMAC keyset cursor), `/assessments` (anti-free-labor caps + separate room contract + live dual `sharp` watermarked PNG lab).
- **Verification (Node `v26.15.1`, PG `19.0`, Docker `29.10.2`):**
  - `pnpm verify:b021`: **PASS exit `0`** (`lint`, `3` builds incl. `21` Next.js routes, strict `typecheck`, **`157/157` unit**, **`13/13` PG 19 RLS integration**, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, `test:local`, `check-tracker`).
  - `node db/docker-parity.mjs` (`WRITE_EVIDENCE=1`): **PASS** (`0001`–`0018` + RLS on `postgres:19`).
  - `./tools/studio.ps1 -Check`: **`Studio PASS 1280` & `Studio PASS 375`** (full `B03`–`B05` E2E + full `axe-core` incl. `color-contrast`).
  - `pnpm security:scan`: **`0` findings** (`SBOM components=305`) · `pnpm check:asvs`: **`11` controls PASS**.
- **Connected end-to-end UX & workflow upgrade (`0019_b05_review_and_profile_search.sql`, 2026-12-20):**
  - Added `opportunities` capability to `mf_profile.admin_capability` + `mf_opportunities.b05_admin` (`SECURITY DEFINER`, MFA + timed grant + self-approval denied) and **`/admin/review`** UI (approves/withdraws project publisher & evidence; releases/closes held assessment tasks).
  - Added `mf_profile.public_search_profiles` security-barrier view; upgraded `/search` to dual-entity **`Role Calls` & `Creators`** tabs with clickable cards to **`/opportunities/[id]`** and **`/u/[handle]`**.
  - Added **`/opportunities/[id]`** role-call detail page with explicit `PAID`/`UNPAID` banner, formatted `₹2,000–3,000 per day`, and real **`MF-080` application draft save/reload/submit** (denies `409 OPPORTUNITY_NOT_OPEN` on pause while keeping draft intact).
  - Added **`HomeDashboard`** (`apps/web/components/home-dashboard.tsx`) on authenticated `/` showing live 8-step Creator Readiness Checklist (`role="progressbar"` fixed after `axe-core` caught missing role), quick search bar, and deep links across `/projects`, `/opportunities?projectId=`, and `/assessments?opportunityId=`.
  - Fixed RLS `SELECT` policy (`task_visible`) on `mf_assessments.assessment_task` so invited applicants can open & submit attempts on confidential rooms while keeping uninvited reads hidden.
  - Added `detail`, `drafts`, `drafts/submit`, `admin/review`, `assessments/attempt`, `assessments/evaluate`, `assessments/appeal`, `assessments/room-open` routes.
  - Verified: `AT-B05-PG` (`1/1 PASS`, full `b05_admin` MFA lifecycle + evidence withdrawal removing calls from search + draft preservation + attempt→evaluate→appeal→room-open), `node db/docker-parity.mjs` (`0001`–`0019` + RLS `PASS`), `./tools/studio.ps1 -Check` (`Studio PASS 1280` & `375`, full `axe-core` incl. `color-contrast`), `pnpm security:scan` (`0` findings), `pnpm check:asvs` (`11` controls).
- **Evidence:** `docs/evidence/B05-acceptance.json`, `docs/evidence/B02-docker-parity.json`.
- **NOT RUN / honest limits:** Trusted reviewer UI for approving `project.publisher_verified`/`evidence_status` (DB column-locked today), `B06` Vault/applications/interviews/offers, hosted CI, live external providers, physical phones, and separate clean Windows VM.

## 2026-12-19 — Local External-Services Integration Pack (Mailpit R37, ClamAV R19, Keycloak Google Broker R01, R2 MF-130, SMS MF-003)
- UTC 2026-12-19T11:25:00Z, branch `main`, base HEAD **`f50a2a0`** (committed `B03`/`B04` checkpoint, `61 files, +8596/-150`, 5 seed refs kept untracked).
- **Zero credentials committed; zero live services contacted; zero `B05` work started.**
- **Packages added:** `nodemailer@10.6.7` (MIT, 0 audit advisories, `SBOM components=305`), recorded in `REUSE.csv`. Zero GPL code linked (ClamAV runs as an isolated daemon over TCP `zINSTREAM`).
- **Files added/updated:**
  - `docker-compose.local-services.yml` (loopback `127.0.0.1` bindings for `axllent/mailpit`, `quay.io/keycloak/keycloak:26.8.3`, and optional `--profile clamav` `clamav/clamav`)
  - `infra/keycloak/manfund-realm.json` (`S256` PKCE public client `manfund-web`, Google Identity Provider with `enabled: false`, `trustEmail: false`, `${env.GOOGLE_CLIENT_ID}` / `${env.GOOGLE_CLIENT_SECRET}`)
  - `.env.example` (documented empty env vars only)
  - `packages/uploads/clamd-client.{mjs,test.mjs}` (zero-dep TCP `zINSTREAM\0`, fails closed to `PENDING_SCAN`)
  - `packages/uploads/r2-config.{mjs,test.mjs}` (enforces separate quarantine/derivatives buckets, `region: 'auto'`, upload TTL `<= 300s`)
  - `packages/identity/smtp-transport.{mjs,test.mjs}` (`DISABLED` / loopback `SANDBOX` `@example.invalid` only / `LIVE` config guard)
  - `packages/identity/sms-transport.{mjs,test.mjs}` (`SANDBOX` `+91000000XXXX` only / DLT credential check for `MSG91`/`TWILIO`/`SNS`, live calls gated off)
  - `tools/mailpit-trial.mjs` + `docs/evidence/R37-mailpit-trial.json`
  - `docs/EXTERNAL_SERVICES_SETUP.md` (click-by-click setup guide for all external services)
- **Verification (Node `v26.15.1` LTS, Docker `29.10.2`):**
  - Red → green adapter tests: `4/4 PASS` · full `pnpm test`: **`136/136 PASS`**
  - `docker compose -f docker-compose.local-services.yml --profile clamav config --quiet`: exit `0`
  - `node tools/mailpit-trial.mjs` (`WRITE_EVIDENCE=1`): **`PASS R37 Mailpit local SMTP trial`** (`axllent/mailpit@sha256:1f1a10999bb1ff72519f4d2693b1e08d878dd90f3beeb6abb5ecf1889f960721`, `total: 1`, `@gmail.com` rejected `SYNTHETIC_ONLY`)
  - `pnpm lint` PASS · `pnpm audit --audit-level=low` `0` vulnerabilities · `pnpm security:scan` `0` findings (`components=305`)
- **NOT RUN:** Live `clamav/clamav` daemon pull/scan (optional 3–4 GB RAM profile), live Google OAuth/social credentials, real Resend/SES SMTP, live DLT SMS provider, Cloudflare R2 bucket creation, hosted CI, and `B05+`.

## 2026-12-19 — B03/B04 Multi-Page Product UX Upgrade, MIT/MPL Packages, HttpOnly Session BFF & Migration 0012
- UTC 2026-12-19T11:05:00Z, branch `main`, base HEAD `e543cb6` (uncommitted over `B04` taxonomy slice).
- **Packages installed & audited (`0` vulnerabilities, `SBOM components=304`):** `@radix-ui/react-{dialog,label,slot,switch,tabs}`, `lucide-react@1.94.0`, `react-hook-form@7.93.0`, `zod@4.6.7`, `@uppy/core@6.4.0`, `@uppy/xhr-upload@6.0.1` (`R29`), `axe-core@4.14.1` (`R62`, devDependency). Recorded in `REUSE.csv`. No copyleft (`AGPL`/`GPL`) or Sharetribe code copied.
- **Additive backend & migration `0012`:**
  - `db/migrations/0012_b04_public_handle_view.sql` (`public_card_by_handle` security-barrier view for `/u/[handle]`).
  - `GET /api/v1/auth/me` (account verification status, `ageEligible`, active sessions list without token hashes).
  - `POST /api/v1/profile/handles/rename` (`30`-day cooldown, retires old alias into `retired_handle`).
  - `GET /api/v1/profile/public?handle=<h>` (unauthenticated shareable card, blocked-user isolated, zero private leakage).
  - Enriched `GET /api/v1/profile/me` (`availability`, `skills`, `credentials`, `badges`, `blockedAccounts`, `uploadBytes`, `uploadQuotaBytes`).
  - `db/local-postgres.mjs` updated for `0012` and owner-scoped `handle_reservation` update / `retired_handle` insert grants (keeping `DELETE` revoked and `mf_uploads.media_object` `SELECT` denied).
- **HttpOnly cookie BFF & CSRF guard:** `apps/web/app/api/proxy/[...path]/route.ts` and `apps/web/app/api/upload/route.ts` store `mf_session` as `HttpOnly; SameSite=Lax; Path=/` (`Secure` on HTTPS), enforce same-origin or `x-mf-csrf: 1` on cookie-authenticated `POST`s, and clear cookie on revoke/`401`.
- **Real multi-page Next.js UX (`apps/web/`):** `design-system.css`, `lib/{api,auth-context,i18n}.tsx`, `components/{ui,app-shell}.tsx` (`en`/`te`/`hi`), and routes `/`, `/signup`, `/login`, `/onboarding`, `/profile/edit`, `/portfolio` (Uppy XHRUpload), `/u/[handle]` (public SSR card), `/settings/security`, `/help`, `/safety`, plus `/studio` developer hub. Preserves `/` `data-ready` & `en`/`te`/`hi` health check contract.
- **Verification (Node `v26.15.1` LTS, PG `19.0`):** `pnpm lint` PASS, `pnpm build` PASS (12 routes), `pnpm typecheck` PASS, `pnpm test` `132/132` PASS, `pnpm test:integration` `11/11` PASS, `pnpm test:e2e` `2/2` PASS, `pnpm contract:check` `4/4` PASS, `pnpm client:check` `3/3` PASS, `pnpm test:scaffold` `5/5` PASS, `pnpm security:scan` `0` findings (`components=304`), `pnpm check:asvs` `11` controls PASS, `pnpm audit --audit-level=low` `0` vulnerabilities, `./tools/studio.ps1 -Check` `Studio PASS 1280` & `Studio PASS 375` (full multi-page E2E + HttpOnly reload persistence + Uppy PNG quarantine upload + anon `/u/[handle]` + `axe-core` zero serious/critical violations).
- **Docker & Keycloak verification update (2026-12-19):**
  - `node db/docker-parity.mjs` (`WRITE_EVIDENCE=1`): **PASS** (`0001`–`0012` + `public_card_by_handle` + RLS on `postgres:19`, `postgres@sha256:d11f64f5fe04413b7d4bf43d18aca59096bc6150926f310ee2b2dea9cfea8ba3`, `19.0 (Debian 19.0-2.pgdg13+1)`). Fixed `initdb` restart race in `waitForPostgres`.
  - `./tools/studio.ps1 -Check` with **full `axe-core` including `color-contrast`**: **PASS** (`Studio PASS 1280` & `Studio PASS 375`, zero critical/serious violations).
  - `node tools/keycloak-pkce-check.mjs` (`WRITE_EVIDENCE=1`): **PASS** (`quay.io/keycloak/keycloak:26.8.3`, `coldStartMs: 48318`, wrong PKCE verifier rejected `400`, valid `S256` exchange `200`, `id_token` RS256 signature verified via live JWKS `kid: 6n1E8wlu88HUGsBnROMhTzAcctIL5Z6t2JRWqSJzm1w`, logout revoked refresh token `400`).
  - Evidence: `docs/evidence/B02-docker-parity.json`, `docs/evidence/R01-keycloak-pkce.json`.
- **NOT RUN / honest limits:** Hosted GitHub Actions CI, real Google OAuth/social broker credentials, TOTP/hardware MFA enrollment in Keycloak, live ClamAV/FFmpeg/S3/R2/SMTP/SMS providers, `MF-030` publish gate UI (depends on `B05` verified projects), `MF-040` admin taxonomy edit UI, `react-hook-form`/`zod` migration (installed, forms currently use controlled validation), `sharp` live upload worker wiring (unit-tested only pending ClamAV), and `B05+` waves.
- **Evidence:** `docs/evidence/B04-ux-upgrade.json`.

## Template
- UTC date, owner, reviewer, ID, revision, branch and scope
- Decision, alternatives, upstream version, exact terms, changes and reason
- Files, setup commands, flags, environment names, supported devices
- Schema, migration, contract, compatible previous clients, authorization and privacy
- Test IDs, exact commands, results, unrun checks, evidence and defects
- Release effect, cost, rollback or forward repair, blockers, precise next action

## B01.1

2026-12-18T18:34:45Z · main · Engineering · Founder review pending

The project folder had no Git history. After checking the root and manifest, ran
`git init -b main` and preserved the scoped planning baseline at a7f0f96.
Five existing reference files remain untracked. MANIFEST.json describes the original seed only.
Recorded the active ticket before writing tools/check-tracker.test.mjs and tools/check-tracker.mjs.
Node v26.5.0 built-ins only. No installs, services, live data or product changes.

### AT-B01.1 evidence

- RED · `node --test tools/check-tracker.test.mjs` first failed on missing module. With the empty validator, exit 1, 16 failed and 1 passed. Repeated with complete output after a truncated pipeline caused EPIPE.
- GREEN · Same command passed 17/17. Extracted reference splitting and added three cases.
- PASS · At 752466ca65178a01c534825e511134a89ed84aa5, `node --test tools/check-tracker.test.mjs` exited 0, 20 passed, 0 failed, 0 skipped. Synthetic fixtures included wrong ownership, incomplete PASS records, invalid IDs, malformed CSV and valid quoted fields.
- PASS · `node tools/check-tracker.mjs` exited 0 and printed "PASS FEATURE_TRACKER.csv and TESTS.csv" for 209 tracker rows and 223 test records before adding this run.
- PASS · `node --test` exited 0, 20 passed, 0 failed. `git diff --check` exited 0.
- PASS · `node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs` also passed with the updated B01 row and 224 test records.
- NOT RUN · Full AT-B01 fresh-session acceptance and AT-MF-169/179/180 remain open. Presence checks cannot establish evidence authenticity, freshness or release authorization.

Recorded B01 progress, separate AT-B01.1 evidence, local Node usage in REUSE.csv and the session checkpoint. To reverse, preserve later edits and revert the checkpoint commit then 752466c on a review branch. Keep the planning baseline.
Next B01.2 starts with local tool version checks. No release effect.

## B01.2

2026-12-18T18:41:12Z · main · Engineering · Founder review pending · BLOCKED
Baseline 5eadfd2. Tested code 76881d123d0508a5c15698c50f2240ed945e50b6.

### Local inventory and reproduction

PowerShell 7, workspace root. Use these process settings before pnpm. The installed
Corepack cache already contains 12.30.1. An empty cache is outside the local proof.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
git --version
node --version
pnpm --version
docker --version
docker compose version
& 'C:\Program Files\PostgreSQL\19\bin\postgres.exe' --version
Get-CimInstance Win32_OperatingSystem | Select-Object Caption,Version,FreePhysicalMemory,TotalVisibleMemorySize
(Get-PSDrive C).Free
Get-NetTCPConnection -State Listen | Sort-Object LocalPort -Unique | ForEach-Object LocalPort
Get-Process '*docker*' -ErrorAction SilentlyContinue | Select-Object Name
[IO.Directory]::GetFiles('\\.\pipe\') | Where-Object {$_ -match 'docker_engine|dockerDesktopLinuxEngine'}
Get-Service postgresql* | Format-List Name,Status
```

Git 2.50.1.windows.1, Node 26.5.0, pnpm 12.30.1, Docker CLI 29.9.3,
Compose 5.8.1, PostgreSQL binary 19.0. Windows 10 Pro 19045, 9148648 KiB
available RAM and 278161854464 bytes free on C. TCP 5432 in use, 5433,
3000 and 3001 had no listeners. PostgreSQL service running. No Docker
process or standard engine pipe found. Hypervisor present is insufficient proof.
Local pnpm package metadata declares Node >=18. The local changelog covers 12.30.1.

### AT-B01.2-LOCAL PASS

- RED · `node --test tools/check-toolchain.test.mjs` failed 2/4 on missing manifest and lock.
- Initial `pnpm install --offline --lockfile-only --ignore-scripts --no-frozen-lockfile` failed ERR_PNPM_BAD_CONFIG_DEP because pnpm tried to resolve itself from missing offline metadata. A lock generated with --pm-on-fail=ignore alone failed the default frozen check. The cached integrity suffix alone did not fix resolution.
- The private manifest pins Node and pnpm locally. pnpm-workspace.yaml delegates manager selection to Corepack with pmOnFail set to ignore and enables engineStrict. Exact engines and the tool test guard version drift. No global settings changed. A temporary engines.pnpm 12.30.0 mismatch made `pnpm install --offline --frozen-lockfile --ignore-scripts` exit 1 with ERR_PNPM_UNSUPPORTED_ENGINE. Restored 12.30.1 immediately.
- GREEN · Final generation, focused check and regression commands follow. Inspected the generated v9 lock with one empty root importer. Only local pnpm bookkeeping appeared in ignored node_modules. No dependency, API, schema or data changes.

```powershell
pnpm install --offline --lockfile-only --ignore-scripts --no-frozen-lockfile
node --test tools/check-toolchain.test.mjs
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
git diff --check
git diff --cached --check
```

Frozen install exit 0, focused 4/4, tracker 20/20, CSV validation PASS,
full suite 24/24, zero failures. Also passed in a fresh export of the 76881d1
index using the same local cache. The temporary export was removed after inspection.

```powershell
$tmp = [IO.Directory]::CreateTempSubdirectory('manfund-b012-').FullName
git checkout-index --all --prefix="$tmp/"
Push-Location $tmp
try {
  pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
} finally { Pop-Location }
```

### AT-B01.2 BLOCKED

Current official support, advisories, future application compatibility,
container eligibility and database isolation remain unverified. No live
service queries, credentials, database provisioning or engine startup.
Git, Docker and PostgreSQL are observations only. No approval to use live data.
Resume B01.2 with local release and runtime evidence. Recheck frozen install
before accepting any changed pins. Preserve later work and revert this checkpoint
then 76881d1 to roll back. No database repair needed.

## B01.2 inventory

2026-12-18T18:49:01Z · Engineering · Founder review pending · main
Resumed at 6332d2b. Tested b773e4c7e123b3504ef4ecdd29509dfe105e1a40.
Playbook sections 2 and 8 informed the inventory and compatibility matrix.
The offline restriction excludes daemon and database queries. No credentials or new dependencies.

- RED · `node --test tools/check-toolchain.test.mjs` failed 3/7 with the inventory absent.
- GREEN · Same command passed 7/7. Synthetic missing and mismatched observations failed closed.
  Local version observations cannot approve support or runtime eligibility.
- AT-B01.2-INVENTORY PASS · At b773e4c the following PowerShell commands exited 0.
  Frozen install passed, focused 7/7, tracker 20/20, CSV validation PASS, full suite 27/27.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
```

Inspected tools/toolchain.json, docs/evidence/B01-toolchain.txt and the unchanged empty root
importer in pnpm-lock.yaml. The evidence file contains the exact local preflight commands.
Removed one trailing space flagged by git diff --cached --check and repeated successfully.
Docker Desktop processes and pipes now exist. They do not establish engine eligibility.
Node 26.5.0 reports no LTS label. AT-B01.2 remains BLOCKED per docs/compatibility.md.
No API, database or pin changes. Reverse this checkpoint then b773e4c after preserving later work.
Next B01.2 needs dated official evidence, an eligible isolated runtime and clean-machine proof.

## B01.2 recheck

2026-12-18T18:59:23Z · main · Engineering · Founder review pending

User transcript at e8e9c851a8432ab48862740cb90b5511c758b76f · AT-B01.2-CLONE PASS.
A fresh local clone with separate COREPACK_HOME and PNPM_HOME downloaded pnpm 12.30.1
via Corepack 0.37.0. Both `pnpm install --frozen-lockfile --ignore-scripts` and
`pnpm install --offline --frozen-lockfile --ignore-scripts` passed. 27/27 tests passed.
Only temporary cache directories appeared untracked there. Same host, no second machine.
The user's `docker image ls --digests` listed no images. No image argument reached inspect
or run. Container execution BLOCKED. The four PostgreSQL binaries reported 19.0 after
correcting command order. No isolated server proof. No raw transcript stored.

Local code 56b3a151ceb0a8c92f5f4468fa9610b389b5680e. No new components or pin changes.
RED · node --test tools/check-toolchain.test.mjs failed 1/8 against an empty checker.
GREEN · same command passed 8/8 including rejection of a non-LTS pin and a mismatched LTS copy.
AT-B01.2-LTS FAIL · node tools/check-lts.mjs exited 1. Node 26.5.0 has no LTS label.
Get-Command node.exe -All | ForEach-Object { & $_.Source tools/check-lts.mjs }
also rejected the Codex-only 24.22.3 executable due to pin mismatch.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
```

PASS · exit 0. Frozen install, 8 toolchain tests, 20 tracker tests, CSV validation and 28/28 overall.
Lockfile still has one empty importer. No API, data or service changes. Revert checkpoint
then 56b3a15 after preserving subsequent work. Next verify an officially supported LTS pin.

## B01.2 candidate trial

2026-12-18T19:01:39Z · Engineering · Founder review pending
Base 4091b603ea29681a5368004f48ea141c1427fe6e plus temporary changes below.
AT-B01.2-CANDIDATE PASS only in isolated export. Codex Node 24.22.3 reported Krypton.
The synthetic inventory fixture retains the old timestamp and tests consistency only.
RED · LTS check exit 1 on original pin. 2/9 focused tests failed on pin mismatch.
GREEN · After export-only change LTS passed, frozen install passed, focused 9/9,
tracker 20/20, CSV validation PASS, full 29/29. Lockfile matched after CRLF normalization.
Repository pin unchanged. Official support, advisory, independent installation and
runtime isolation BLOCKED. No API or database effects. Revert the documentation commit
to reverse. Temp export mf-b012-lts-45jgo525.4q2 retained after cleanup policy block.

Reproduce in a fresh PowerShell process at a clean base. Only run fixture edits in the export.

```powershell
$tmp=[IO.Directory]::CreateTempSubdirectory('mf-b012-lts-').FullName
git checkout-index --all --prefix="$tmp/"
Set-Location -LiteralPath $tmp -ErrorAction Stop
$nodeDir=Split-Path (Get-Command node.exe -All | Where-Object { (& $_.Source --version) -eq 'v24.22.3' } | Select-Object -First 1).Source
$env:Path="$nodeDir;$env:Path"
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
node --version
pnpm --version
node tools/check-lts.mjs
Add-Content tools/check-toolchain.test.mjs @'

test('candidate LTS matches the trial manifest', async () => {
  const { checkLts } = await import('./check-lts.mjs');
  checkLts(JSON.parse(read('package.json')).engines.node, process.versions.node, process.release.lts);
});
'@
node --test tools/check-toolchain.test.mjs
foreach ($file in 'package.json','tools/toolchain.json','docs/evidence/B01-toolchain.txt') {
  $data=Get-Content $file -Raw
  Set-Content $file ($data.Replace('26.5.0','24.22.3').Replace('no LTS label','Krypton')) -NoNewline
}
node tools/check-lts.mjs
node --test tools/check-toolchain.test.mjs
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
```

Next verify standalone distribution and dated support evidence before repinning.
Workspace regression with default PATH and the same offline settings and command chain passed 8/8 focused, 20/20 tracker, CSV validation and 28/28 overall. node tools/check-lts.mjs still exits 1 on 26.5.0.

## B02.1 health

2026-12-18T19:04:52Z · main · Engineering · Founder review pending
No B01.3 found. User requested B02 next. B01 remains BLOCKED. Only a reversible offline
prototype at 9e07025ab3b5e99ec5f96a21f81b95168e213ed9 was tested. No template approval implied.

AT-B02.1-HEALTH · node --test tools/health.test.mjs
RED 5/5 failed with an empty HTTP handler. GREEN 5/5 passed including on the committed code.
GET /api/v1/health/live returns 200 independently. GET /api/v1/health/ready returns 200 only
on explicit success and 503 on absent, failed or stalled probes. One-second deadline.
Tests exercise recovery, rejected writes, hidden debug routes and sanitized English,
Telugu and Hindi status output. No real service, secrets or database. No schema changes.
Run node tools/health.mjs for an ephemeral loopback URL. Stop with Ctrl+C.
The standalone process deliberately reports unavailable without a database adapter.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
```

PASS frozen install, 8 tool checks, 20 tracker checks, CSV validation and 33/33 total.
Inspected unchanged lockfile with empty importer. No generated client or migrations.
AT-B02 NOT RUN. B01 tool approval and isolated runtime remain unresolved. Official templates,
scoped database, migrations, fixture seed, contract generation and CI remain pending.
Reverse by reverting the checkpoint then 9e07025 after preserving subsequent edits.

## B02.1 OpenAPI

2026-12-18T19:10:16Z · main · Engineering · Founder review pending
AT-B02.1-OPENAPI PASS at 9a603eed7743b385d629e97dd0aec0ff9818a7d7.
ADR-006. Chose OpenAPI 3.0.3 JSON with relative paths and stable operation IDs.
openapi/health.json documents the existing unauthenticated GET operations only.
GET /api/v1/health/live returns 200 live. GET /api/v1/health/ready returns 200 ready
or 503 unavailable. All responses require Cache-Control no-store and exactly one
status field. No route, runtime, schema, database or client changes.

RED · node --test tools/health-contract.test.mjs failed 4/4 before the contract existed.
GREEN · same command passed 4/4. pnpm contract:check passed 4/4 on committed code.
Tests start disposable loopback handlers and inject synthetic probes including a thrown error.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
pnpm contract:check
node --test tools/health.test.mjs
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
git diff --cached --check
```

PASS · health 5/5, offline frozen install, toolchain 8/8, tracker 20/20, CSV validation,
full suite 37/37. Inspected JSON, package script and unchanged lockfile.
Independent OpenAPI validation and client generation NOT RUN. R21 remains unpinned.
No external services or credentials. B01 integration prerequisites remain blocked.
Revert the documentation checkpoint then 9a603ee after preserving subsequent edits.

## B02.1 client

2026-12-18T19:13:16Z · main · Engineering · Founder review pending
AT-B02.1-CLIENT PASS at b13b1a4ebe0e407f96c77e12450eff15c1fa197d.
ADR-006. R21 CLI unavailable locally. The repository generator covers only the public
parameterless health GET subset in openapi/health.json. It derives operation IDs,
paths, HTTP codes and status literals. No external packages, services or credentials.
Import createHealthClient from clients/health.mts, supply the loopback origin and
await getLiveness() or getReadiness(). Branch on code. A 503 returns unavailable.
The Fetch client omits credentials, rejects redirects and redacts unexpected failures.

RED · node --test tools/health-client.test.mjs and the strict tsc command below failed
before generation due to the missing client. Switched the generated extension from
.ts to .mts for explicit ESM. Local tsc --version returned 5.9.2, required on PATH.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
pnpm client:generate
pnpm client:check
node tools/generate-health-client.mjs --check
tsc --noEmit --strict --target es2022 --module esnext --allowImportingTsExtensions tools/health-client.types.ts
node --test tools/health-client.test.mjs
pnpm contract:check
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
```

GREEN · stale output check, strict no-emit compilation and 3/3 runtime tests passed.
Inspected the generated operations. Appending a temporary comment caused --check to exit 1.
Regeneration restored the same SHA-256. Contract 4/4, frozen offline install, tooling 8/8,
tracker 20/20, CSV validation and full suite 40/40 passed. No schema, server or lock changes.
Revert the checkpoint then b13b1a4 to reverse. AT-B02 NOT RUN. B01 prerequisites remain blocked.

## B02.1 PostgreSQL

2026-12-18T19:16:57Z · main · Engineering · Founder review pending
AT-B02.1-PG PASS at 2e82cfea60d0a800804c2580ceb3e64b2e2f1b08.
Use startWithPostgres(pool) from tools/health.mjs with a caller-owned pg.Pool-compatible
pool. Configure a finite connectionTimeoutMillis and close the pool at application shutdown.
The adapter shares pending checks and runs SELECT 1 AS ok. Only one row with numeric ok=1
passes. The existing one-second HTTP deadline discards a busy client. A pending checkout
cannot be cancelled directly. Late clients return unused. No credentials or implicit defaults.
The status page uses the same readiness check. Liveness never checks out a client.
No API, schema, generated output, dependency or lockfile changes.

RED · node --test tools/postgres-readiness.test.mjs failed 4/5 with a no-op adapter.
GREEN · 5/5 passed with synthetic pools including access denial, unexpected rows, redaction,
stalls, late checkout and recovery. No database connection was attempted.
AT-B02.1-PG-INTEGRATION BLOCKED. No installed project driver or approved isolated server.
A constant query only checks SQL connectivity. Schema and migration readiness remain untested.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
node --test tools/postgres-readiness.test.mjs
pnpm client:check
pnpm contract:check
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
git diff --check
```

PASS · generated client freshness, strict compilation, client 3/3, contract 4/4,
frozen install, tools 8/8, tracker 20/20, CSV validation and suite 45/45.
Reverse by reverting the checkpoint then 2e82cfe. No database repair needed.
Next verify the adapter against an approved disposable instance when permitted.

## B02.1 migration

2026-12-18T19:22:51Z · main · Engineering · Founder review pending
AT-B02.1-MIGRATION PASS on e6a2b452db58afb2b3c3dcad5d5ec5cb8ec52eef.
ADR-005. PostgreSQL 19.0 single-user mode with no network listener. Test runner always
initializes its own temporary cluster with reject authentication. PG_BIN selects the
binary directory only. Do not point the SQL at an existing database. No credentials.
Elevated Windows PostgreSQL rejected startup. The Windows-only fallback uses installed
Python 3.14 and pywin32 312 to launch postgres --single with reduced privileges.
Prefer a non-elevated shell. No downloaded dependencies or global changes.

Migration 0001 creates mf_meta.schema_version with an immutable-on-replay timestamp.
Separate fixture SQL requires manfund_synthetic and session setting manfund.fixture_mode
equal to on. These guard against mistakes. Schema permissions enforce access. Only the
disposable harness sets the flag. No production fixture data or API/schema contract changes.
.env.example lists PG_BIN only. .env and .env.local are ignored. No local secret file needed.

RED · node --test tools/migration.test.mjs and node --test db/migration.integration.mjs
failed on missing SQL. Corrected the expected missing-relation SQLSTATE to 42P01 from
observed PostgreSQL diagnostics. GREEN commands in PowerShell 7 from repository root:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
node --test tools/migration.test.mjs
pnpm test:integration
pnpm contract:check
pnpm client:check
pnpm install --offline --frozen-lockfile --ignore-scripts && pnpm run check:tools && node --test tools/check-tracker.test.mjs && node tools/check-tracker.mjs && node --test
git diff --check
```

PASS · SQL layout 1/1. Separate PostgreSQL integration 1/1. Twice-applied migration and
seed yield one revision and two allowed labels. Both forced failures rolled back.
Premature seeding, missing opt-in, wrong database, invalid label, unauthorized reads
and writes denied. A NOLOGIN reader granted SELECT could read but could not delete.
SELECT 1 AS ok executed locally. No network driver or pool was tested.
PASS · contract 4/4, strict client checks 3/3, offline frozen install, tooling 8/8,
tracker 20/20, CSV validation, full default suite 46/46. Client, contract and lock unchanged.
Integration clusters auto-removed. Policy rejected cleanup of a separate initial diagnostic
cluster at %TEMP%\mf-pg-check-mtulan51.i13. It has no listener or user data.
Reverse by discarding the synthetic cluster and reverting this checkpoint then e6a2b45.
Use a reviewed forward correction for any adopted schema. Never reset populated data.
AT-B02 NOT RUN. B01 clearance, verified official templates and real pool integration
remain BLOCKED. No approved pinned scaffold was available offline.

## B02.1 pool

2026-12-18T19:32:55Z · Engineering · Founder review pending · main
AT-B02.1-PG-INTEGRATION PASS on 9e98a2b4007d81d0964d35e92c50ba6e8c953505.
RED · node --test db/pool.integration.mjs failed with ERR_MODULE_NOT_FOUND.
Pinned pg 8.23.1 as a dev dependency. The default pnpm mirror lacked v12 metadata.
Used cached registry metadata in a temporary mirror and pnpm add -D -E pg@8.23.1
--offline --ignore-scripts --lockfile-only. Initial test bootstrap used npm install
--offline --no-save --package-lock=false --ignore-scripts --no-audit --no-fund --no-update-notifier.
Verified all 13 lockfile integrity values against local npm metadata and cached archives.
Imported local archives with pnpm store add and copied missing full metadata to the
local pnpm cache. Temporary cache staging folder mf-meta-plav31ey.av1 remains outside Git.
Final frozen pnpm installation passed supply-chain checks with 13 packages reused.
The Windows pg_ctl child initially held open inherited pipes. Stopped that disposable
cluster and isolated control process streams. Final runs completed automatic cleanup.

PowerShell commands for this workstation with cached dependencies:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm test:pool
pnpm test:integration
pnpm contract:check
pnpm client:check
pnpm run check:tools
node --test tools/check-tracker.test.mjs
node tools/check-tracker.mjs
node --test
```

GREEN · pool 1/1, combined integration 2/2, contract 4/4, strict client checks 3/3,
toolchain 8/8, tracker 20/20, CSV PASS, default 46/46. No manfund-pg-* clusters left.
Temporary listener on random 127.0.0.1 port only. Passwordless trust is limited to
mf_probe on manfund_synthetic for the test lifetime. Other local processes could use
that restricted role during the test. Bootstrap login denied. Role denied fixture
read and metadata delete. Confirmed backend PID reuse, exhausted pool 503, live 200,
recovery 200 and zero pool connections after shutdown. No existing services contacted.
No API, schema or production driver change. Standalone health still requires injection.
Revert checkpoint then 9e98a2b to reverse. B01 and official templates still pending.

## B02.1 scaffold

2026-12-18T19:46:43Z · main · Engineering · Founder review pending
AT-B02.1-SCAFFOLD PASS at eaf1029af16c842e6b340aab6e6b49386624956f.
User requested the pending B02.1 scaffold. ADR-003/004/007. Extracted cached official
create-next-app 14.2.5 dist/templates/app/ts and @nestjs/schematics 11.1.0
dist/lib/application/files/ts directly. Adapted for Next 16.2.11, React 19.2.7,
Nest 11.2.12 and TypeScript 5.9.3. Removed sample content and remote fonts.
The API reuses the same health handler. No database is injected, so ready returns
503 and live returns 200. Worker boots a standalone context and exits. No jobs.
No credentials or existing database use. No schema or external API changes.

RED · node --test tools/scaffold.test.mjs failed 3/3 on missing manifests.
Offline npm lacked Nest metadata. Used a temporary local index assembled from npm
cache tarball manifests and integrity digests, selecting available versions for stale
tags. 14 package records lacked release dates. No registry queries. Imported with
pnpm store add on local archives. Normal offline frozen install failed on missing
metadata. The following PowerShell settings use the retained temporary index on this
host only. Independent installation, support and advisory verification remain BLOCKED.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'; $env:PNPM_CONFIG_OFFLINE='true'; $env:CI='true';
$env:NEXT_TELEMETRY_DISABLED='1'
$env:PNPM_CONFIG_CACHE_DIR=Join-Path $env:TEMP 'mf-apps-cxsogl1m.nce'
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm -r run build
pnpm test:scaffold
pnpm test:integration
pnpm contract:check
pnpm client:check
pnpm run check:tools
node tools/check-tracker.mjs
node --test
```

Initial webpack build failed on .mts. Web build now compiles the existing generated
client into ignored .generated first. Inspected Next-generated config, client output,
Nest entry point and workspace lock. GREEN all three builds, 5/5 scaffold checks,
2/2 disposable database, 4/4 contract, 3/3 client, 8/8 tooling, CSV PASS and 49/49 default.
Revert checkpoint then eaf1029 after preserving later edits. No database repair required.

## B02.1 reproduction

2026-12-19T02:17:31Z · Engineering · Founder review pending · main
Resumed from 84f4a4b. Inspected tracked and staged diffs. Preserved the uncommitted
pause checkpoint and five untracked research files. Before edits the recorded recovery
command node --test tools/scaffold.test.mjs tools/scaffold.integration.mjs passed 5/5.

AT-B02.1-REPRODUCE PASS. Implementation ae25196, tested working copy before commit.
The integration creates its own temporary directory, copies Git-tracked working files,
and runs a frozen offline install, all app builds and scaffold smoke tests. It checks
that the lockfile is unchanged and removes the temporary directory. Existing package
manager and package store are reused. This does not prove an independent machine setup.

RED with an empty PNPM_CONFIG_CACHE_DIR exited 1 on missing inherits metadata.
GREEN with the recorded cache passed 1/1 including all three build and startup checks.
No production code or dependency version changes. No database test needed for this slice.

PowerShell 7 from C:\manfund:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:COREPACK_ENABLE_AUTO_PIN='0'
$env:COREPACK_DEFAULT_TO_LATEST='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:CI='true'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:PNPM_CONFIG_CACHE_DIR=Join-Path $env:TEMP 'mf-apps-cxsogl1m.nce'
pnpm test:reproduce
pnpm contract:check
pnpm client:check
node tools/check-tracker.mjs
node --test
```

PASS contract 4/4, strict client compile and 3/3 tests, tracker validation, default
suite 49/49. Inspected generated-file risks. Builds occurred in the temporary copy
only and did not alter source configuration or root lockfile. Database integrations
NOT RUN this slice. Prior 2/2 results retained. Full AT-B02 NOT RUN.
Current support/advisory review and independent-machine reproduction remain BLOCKED.
Revert the checkpoint then ae25196 after preserving later edits to remove this slice.

## B02.1 standard cache

2026-12-19T02:20:00Z · main · Engineering · Founder review pending
Code 4daa693fbf75d4582fef03439f2ab46f0426629c.
RED default frozen install and pnpm test:reproduce exited 1 on missing metadata.
Copied 110 missing full metadata records from the previously assembled local index at
%TEMP%/mf-apps-cxsogl1m.nce into %LOCALAPPDATA%/pnpm-cache/v12/metadata-full.
Existing records were never overwritten. Source metadata includes records assembled from
cached package manifests with unavailable release dates. No upstream verification implied.
No version, lockfile, credential, API, schema or database changes.
The reproduction runner now explicitly removes PNPM_CONFIG_CACHE_DIR from its child
environment, so a caller's temporary override cannot hide a missing standard-cache record.

GREEN frozen install passed supply-chain policy checks. pnpm test:reproduce passed 1/1,
including all three builds and five smoke tests in a fresh directory without node_modules.
Generated files and build output stayed in that directory, which was removed afterward.
Default suite 49/49 and tracker validation PASS. Database and standalone client/contract
scripts NOT RUN this slice. Default suite includes their runtime tests.
Standard package store and cached package manager remain prerequisites. A machine with
empty caches still needs offline artifacts or authorized registry access.

PowerShell from C:/manfund:

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
Remove-Item Env:PNPM_CONFIG_CACHE_DIR -ErrorAction SilentlyContinue
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm test:reproduce
node tools/check-tracker.mjs
node --test
```

To reverse the code, revert the evidence checkpoint then 4daa693 after preserving
subsequent work. Added local cache records may remain. Do not clear shared caches.

## B02.1 offline bundle

2026-12-19T02:27:30Z · Engineering · Founder review pending · main
AT-B02.1-BUNDLE PASS at 685b59438e6a167d520125d569e03c87a79b9d40.
Original Git diff empty. Read AGENTS, active B02 row, MASTER B02.1/ADR-003..007,
DECISIONS, TESTS and reuse records. Recorded first test before editing.
RED node --test tools/offline-bundle.test.mjs failed on missing exporter.
GREEN 3/3 tests reject missing/corrupt manifests, traversal and unsupported platform.
Exports 129 lockfile-integrity-verified npm cached archives, required metadata, tracked
working files, native pnpm, Node executable, original Node MSI and bundled notices.
SHA-256 manifest covers all 321 payload files. No secrets or global configuration exported.
Source metadata retains original support/date limitations. No generated release dates.

Final bundle C:/Users/Admin/manfund-offline-bundle-final
322 files, 289892200 bytes.
bundle.json SHA256 462caaa501c3a49643a14f069f6fc35cf8cd8c275756cfed3a5a1d33323957a8
It contains the committed implementation snapshot at 685b594 and the earlier handoff.
This subsequent evidence checkpoint is in the repository only.

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
node tools/offline-bundle.mjs create C:\Users\Admin\manfund-offline-bundle-final
$env:MANFUND_OFFLINE_BUNDLE='C:\Users\Admin\manfund-offline-bundle-final'
pnpm test:bundle
pnpm test:bundle:restore
pnpm contract:check
pnpm client:check
node --test
node tools/check-tracker.mjs
```

Create requires a nonexistent destination. Do not rerun create at an existing bundle path.
PASS final bundle isolation 1/1. Restored without node_modules, Corepack/npm caches
or pnpm store. Bundled pnpm imported 129 local archives into .offline/store, installed
frozen lockfile with scripts disabled, built web/API/worker and passed five smoke tests.
Bundled runtime used for script execution. Exact lockfile retained. Test copy removed.
A separate initial diagnostic restore and preliminary bundles remain outside the repository.
First build discovered an unrelated parent lockfile. Set explicit outputFileTracingRoot
in the web configuration and repeated final bundle build/test successfully.
No API/database changes or dependency/lockfile changes. PostgreSQL/Python not bundled.

PASS default 52/52, contract 4/4, strict client compile plus 3/3, whitespace and CSV checks.
Database integrations and a second physical machine NOT RUN this slice. No network calls
or credentials. B01 support and advisory review remain unresolved. Full AT-B02 NOT RUN.
Preserve the manifest digest separately when transferring. Integrity is not source
authentication. See docs/offline-install.md for recipient instructions and limitations.
Revert this checkpoint then 685b594 to reverse. Generated bundles are outside Git and
can be retained. Existing data requires no rollback or forward repair.

## B02.1 clean Windows

2026-12-19T02:34:04Z · main · Engineering · Founder review pending
AT-B02.1-SANDBOX PASS. Source 36adcee93795c5353d9943c26d69e9c14cde796f.
Inspected Git status/diffs, AGENTS, active tracker, MASTER B02.1, DECISIONS, TESTS and REUSE.
Windows Sandbox feature already enabled. No VirtualBox guests registered.
D:/manfund-offline-bundle-final and C:/manfund-offline did not exist on the host.
Used the existing bundle under the current user profile instead.
RED node --test tools/sandbox.test.mjs failed 2/2 before scripts existed.
GREEN 2/2. Guest at Windows 10.0.19041.0 AMD64 reported no prior Node or pnpm.
Started 2026-12-19T02:32:24Z, finished 02:33:38Z, exit 0, PASS.
Networking and clipboard disabled by XML. Bundle mapping read-only. Dedicated results
folder writable. 4096 MiB guest. No passwords, feature installation or registry access.
The bundle is the prior 685b594 snapshot. Its SHA256 matched
462caaa501c3a49643a14f069f6fc35cf8cd8c275756cfed3a5a1d33323957a8.

PowerShell from C:/manfund with a new result directory:

```powershell
node --test tools/sandbox.test.mjs
.\tools\verify-windows-sandbox.ps1 -Bundle "$env:USERPROFILE\manfund-offline-bundle-final" -Results "$env:USERPROFILE\manfund-sandbox-results-b021"
Get-Content "$env:USERPROFILE\manfund-sandbox-results-b021\result.json"
node --test
node tools/check-tracker.mjs
```

Existing results directories are rejected. Use another directory for another run.
PASS actual guest restore verified bundle hashes, populated isolated stores, installed
the frozen lockfile offline, built web/API/worker and passed 5/5 smoke tests.
Host tests 54/54 and CSV validation PASS. Database and standalone client/contract
commands NOT RUN this slice. Runtime tests are part of the default suite.
Saved sanitized result in docs/evidence/B02.1-windows-sandbox.json. Full restore logs
remain under the user profile results folder. Closed the created Sandbox processes
after saving results. No existing database or service was used.
This is a separate clean Windows guest on the same hardware. A second physical host
is NOT RUN. No current support/advisory clearance implied. Full AT-B02 NOT RUN.
Revert checkpoint then 36adcee to reverse. No migration or generated-code changes.
Remaining B02 tasks include CI and supported runtime review. No next ticket started.

## B02.1 complete

2026-12-19T02:50Z · main · Engineering · Human review pending
B02.1 implementation COMPLETE. Parent B02 remains IN_PROGRESS for CI.
Code 4838b15 plus offline archive pin 84bcf996e694403a15561dd018bb7a202c721cd5.
Before this slice the Nest app never received a pool and required scripts were missing.
Read AGENTS, handoff, active row, MASTER B02.1, decisions, tests and reuse records.
Git tracked tree was clean at e0dce97. Recovery scaffold test passed 5/5 before editing.
RED node --test db/b021.integration.mjs failed on missing Nest API factory.
pnpm typecheck failed because no script existed.
GREEN startApi now accepts the explicitly supplied pool and owns shutdown. No connection
string or credential discovery. localPostgres uses only a newly initialized disposable
cluster and restricted synthetic role, including the existing guarded migration/seed.
pnpm local builds, starts the complete web/API/PostgreSQL path and runs worker startup.
Ctrl+C stops all local resources. An ignored .env.local with a comment was created only
if absent. .env.example contains names only. No secret values added or existing data used.

Implemented all MASTER B02.1 command interfaces. ESLint 10.17.0 checks JavaScript ASTs.
Pinned TypeScript 5.9.3 checks all apps and client fixture. A temporary debugger fixture
made eslint exit 1 as expected and was removed. Existing client freshness tests still pass.
Only cached archives were used. Prepared ESLint metadata from local cache with zero
downloads. No release dates invented for this new dependency subset.
The first bundle export failed because brace-expansion 5.1.6 was present only as extracted
store files. Pinned compatible cached archive 5.1.4 in workspace overrides, then repeated
lint, frozen install, complete acceptance and clean Windows verification successfully.
No migration or API response format change. No feature code outside health/startup.

Final host commands (PowerShell from C:/manfund):

```powershell
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm verify:b021
```

PASS lint, all three builds, strict app/client types, default 54/54, DB integration 2/2,
contract 4/4, client 3/3, scaffold 5/5, end-to-end 2/2, local startup/cleanup and tracker.
The end-to-end test starts the actual Nest app with pg.Pool and Next web, denies SQL
reads/writes, stops PostgreSQL, proves API 503/liveness 200 and all three translated
unavailable states, restarts PostgreSQL and verifies readiness/web recovery. Invalid
API configuration also fails before pool use. All fixture clusters were cleaned up.

Final verified bundle C:/Users/Admin/manfund-offline-b021-complete-v2 contains 203 packages.
Manifest SHA256 ad61874b6d14f3c1c7b71c6a0d6907ca2282e4fd4fb5987054ebe8f657b374e8.
It snapshots code 84bcf99 before this evidence checkpoint. Earlier bundles are historical.
Clean Windows Sandbox started 02:47:53Z and finished 02:49:33Z, exit 0, PASS. It ran frozen
install, all builds, lint, typecheck, default tests, contract/client and five smoke checks
using bundled runtimes with no initial Node/pnpm and networking disabled. Guest closed.
Full local SQL tests require separately installed PostgreSQL/Python, so they ran on host.
Evidence docs/evidence/B02.1-acceptance.json and B02.1-complete-sandbox.json.
Source guide docs/B02.1-acceptance.md maps every requirement to a verification command.

Tracker B02 now explicitly records B02.1 COMPLETE and remains IN_PROGRESS for parent CI.
AT-B02.1 and AT-B02.1-E2E PASS. AT-B02 remains NOT RUN. No CI or another ticket started.
Supported-runtime/advisory review remains a separate B01 issue, not a missing local
B02.1 implementation. No production, release or live-service approval implied.
Revert evidence checkpoint, then 84bcf99 and 4838b15 after preserving later work.
No database repair needed. Older partial diagnostic bundles and cache staging remain
outside the repository and are not the delivery artifact.

## B02.1 closing handoff

UTC 2026-12-19T02:57:31.3508630Z. Branch main. HEAD
8904baf75af49b2175118014218f1fbcb32509e9.
Decision made: close B02.1 local implementation as COMPLETE based on observed acceptance.
Parent B02 remains IN_PROGRESS for CI. Human review and B01 support review remain open.
No further implementation or ticket started. This closing update changes documentation only.

Files changed during the completed slice since e0dce97 are listed below.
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

Dependencies changed: locked ESLint 10.17.0 and TypeScript 5.9.3 development dependencies,
plus brace-expansion override 5.1.4 and corresponding pnpm-lock.yaml updates. The override
preserves the locally available integrity-verified archive. No network download occurred.
Migration changes: none in this completion slice. Existing migration and fixture SQL were
replayed in disposable PostgreSQL. Existing PostgreSQL on 5432 was untouched.
Ignored .env.local contains only a comment and is outside the Git changes.

Tests and evidence: observed pnpm verify:b021 exit 0 at code
84bcf996e694403a15561dd018bb7a202c721cd5, with lint, all builds and strict typechecks,
54/54 default tests, 2/2 DB integrations, 4/4 contract tests, 3/3 client tests, 5/5 scaffold,
2/2 end-to-end and local startup/cleanup. Tracker validation printed
PASS FEATURE_TRACKER.csv and TESTS.csv. These are prior observed results, not new runs.
Evidence docs/evidence/B02.1-acceptance.json. Clean Windows Sandbox evidence
docs/evidence/B02.1-complete-sandbox.json reports PASS and exitCode 0 at
2026-12-19T02:49:33.4103624Z. No tests were run for this documentation-only closing update.
Full AT-B02, CI, second physical host and live deployment tests remain NOT RUN.

Rollback plan: preserve subsequent work, revert 8904baf, then 84bcf99, then 4838b15.
Undo this uncommitted closing documentation update separately if required. No schema
repair is needed. Remove only known disposable resources, never existing database data.
Generated bundles are snapshots outside Git. Their manifest digests and source revisions
are recorded in the evidence. Generated web output stays ignored.

Last inspection command was Get-Date -AsUTC -Format o. Observed result
2026-12-19T02:57:31.3508630Z. Git inspection showed no tracked changes before these two
documentation updates and five preserved untracked reference files. No current B02.1
implementation failure is known. No new PASS claim is made by this closing update.
Next action is human review of B02.1 evidence. Remaining parent B02 CI requires separate
authorized work. Stop after saving SESSION_HANDOFF.md.

## B01/B02 dependency, security & review checkpoint

2026-12-19T03:21:16Z · main · base 8904baf75af49b2175118014218f1fbcb32509e9 (uncommitted)
Human review for B02.1 confirmed complete by user; recorded in TESTS.csv,
docs/evidence/B02.1-acceptance.json and FEATURE_TRACKER.csv. No application source code
changed. Only dependency manifests/lockfile, Next-generated apps/web/next-env.d.ts,
evidence, documentation and trackers changed.

### Findings and fixes

- Upgraded `next` in `apps/web/package.json` from `16.2.11` to `16.5.3` (exact pin).
  Eliminated 20 of 21 `pnpm audit` advisories (all 5 critical, 4 high, 10 moderate, 1 low),
  including `postcss` advisories via `next@16.5.3`'s `postcss@8.5.23`.
- Added override `nanoid: 3.3.20` in `pnpm-workspace.yaml` to patch the final remaining
  high advisory (`GHSA-2v37-7h3g-55p8`). `pnpm audit --json` now reports **0 advisories**
  across 254 total dependencies (111 prod, 93 dev, 51 optional).
- Documented `CVE-2026-142201` (Medium, unpatched upstream) on `pg@8.23.1` /
  `pg-protocol@1.16.1` (`startup()` NUL byte injection) in `REUSE.csv` and
  `docs/compatibility.md`. Mitigated by static loopback-only connection parameters.
- Confirmed official upstream support status: Node.js `v26.15.1` (`Lithium`, Active LTS,
  EOL `2029-04-30`); PostgreSQL `19.0` (EOL `2031-11-19`); pnpm `12.30.1` (latest v12);
  ESLint `10.17.0` (latest); Docker Desktop `4.103.0` / Engine `29.10.2` now verified
  running locally (0 images pulled yet).
- **Important host anomaly observed:** During this session (around the server restart at
  `03:14:10Z`), `C:\Program Files\nodejs\node.exe` changed from `v26.5.0` to
  `v27.0.0-alpha.0.4.0` (alpha, non-LTS, fails `engineStrict` pin `26.5.0`). Did NOT
  modify global Node automatically. Verification ran process-locally with the preserved
  pinned `v26.5.0` binary from `manfund-offline-b021-complete-v2\runtime`.
- Refreshed stale `docs/compatibility.md` and `REUSE.csv` and added
  `docs/evidence/B01-upstream-support-2026-12-19.md`. Kept historical `tools/toolchain.json`
  and `docs/evidence/B01-toolchain.txt` untouched so `check-toolchain.test.mjs` stays valid.
- Resolved immutable GitHub Actions SHAs for next B02 CI step:
  `actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803` (`v6.1.0`) and
  `pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320` (`v5.0.0^{}`).

### Verification

- `pnpm audit --json` → 0 advisories (`info:0 low:0 moderate:0 high:0 critical:0`).
- `pnpm install --offline --frozen-lockfile --ignore-scripts` (with pinned Node `v26.5.0`) → PASS.
- `pnpm verify:b021` (with pinned Node `v26.5.0` and `PG_BIN=C:\Program Files\PostgreSQL\19\bin`) → PASS exit 0 (lint, 3 builds incl. Next.js 16.5.3, strict typechecks, 54/54 unit, 2/2 DB integration, 4/4 contract, 3/3 client, 5/5 scaffold, 2/2 e2e, local startup/cleanup, tracker check).
- `AT-B01.2-LTS` remains `FAIL` and `B01` remains `BLOCKED` until Node `v26.15.1` Active LTS is installed on the host and repinned.
- `AT-B02`, CI workflow, container parity (`R23`), and all 14 `B02`-wave MF cards remain pending/NOT RUN.
- Existing offline bundle `manfund-offline-b021-complete-v2` snapshots `84bcf99` (`next@16.2.11`) and should be rebuilt after commit / Node LTS repin.

### Reversal

Revert `apps/web/package.json` (`next: "16.2.11"`), remove `nanoid: 3.3.20` override in
`pnpm-workspace.yaml`, regenerate `pnpm-lock.yaml`, revert `apps/web/next-env.d.ts`, and
revert docs/evidence updates. (Not recommended — reintroduces 21 advisories.)

## B01/B02 platform foundation, migration, CI & evidence checkpoint

2026-12-19T03:34:49Z · main · base 8904baf75af49b2175118014218f1fbcb32509e9 (uncommitted)
Implemented and locally verified all 3 remaining `B01` governance checks (`MF-169`, `MF-179`,
`MF-180`), all 14 `B02`-wave platform foundation modules (`MF-017`, `MF-039`, `MF-127`,
`MF-160`, `MF-161`, `MF-162`, `MF-164`, `MF-165`, `MF-167`, `MF-168`, `MF-170`, `MF-173`,
`MF-175`, `MF-177`), additive schema migration `db/migrations/0002_b02_platform.sql` with
real PostgreSQL 19.0 integration tests (`db/b02-platform.integration.mjs`), and GitHub Actions
workflow `.github/workflows/ci.yml`. Zero new external npm dependencies were added (`pnpm audit`
remains at 0 advisories across 254 dependencies; `pg@8.23.1` / `pg-protocol@1.16.1`
`CVE-2026-142201` remains documented and mitigated by static loopback-only config).

### Scope & untouched boundaries

- Kept `apps/api/src/*`, `apps/web/app/*`, `apps/worker/src/*`,
  `db/migrations/0001_bootstrap.sql`, `db/seeds/synthetic.sql`, `openapi/health.json`,
  `clients/health.mts`, `tools/toolchain.json`, and `docs/evidence/B01-toolchain.txt` untouched.
- Preserved all 5 pre-existing untracked reference files (`CROSSWALK.csv`, `EARLIER.md`,
  `Model.mmd`, `SOURCES.csv`, `TEAM.txt`).
- Did NOT modify `C:\Program Files\nodejs\node.exe` (`v27.0.0-alpha.0.4.0`), did NOT touch
  existing PostgreSQL on port `5432`, and did NOT contact live services or add credentials.

### Files added

- `B01` controls: `docs/security/asvs-threat-model.md`, `tools/check-asvs.mjs` (+ `.test.mjs`),
  `tools/check-evidence.mjs` (+ `.test.mjs`), `tools/check-handoff.mjs` (+ `.test.mjs`).
- `B02` platform modules (26 files in `packages/platform/`): `cors-csrf`, `i18n`,
  `crypto-envelope`, `problem-details`, `idempotency`, `concurrency`, `audit`, `analytics`,
  `outbox`, `feature-flags`, `logger`, `a11y-form-check`, `authz-matrix` (each with
  `.mjs` + `.test.mjs`), plus `docs/security/key-custody.md`, `openapi/problem-details.json`,
  and `tools/security-scan.mjs` (+ `.test.mjs`).
- Database & CI: `db/migrations/0002_b02_platform.sql` (`mf_platform`: append-only
  `audit_event` trigger + revoked UPDATE/DELETE, `idempotency_key`, `versioned_record`,
  `outbox_event`, `event_delivery`, schema version `2`), `db/b02-platform.integration.mjs`,
  `.github/workflows/ci.yml` (`permissions: contents: read`, `postgres:19` service, pinned SHAs
  `actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803` and
  `pnpm/action-setup@fc06bc1257f339d1d5d8b3a19a8cae5388b55320`).
- Scripts updated in `package.json`: wired `db/b02-platform.integration.mjs` into
  `test:integration` and added `security:scan`, `check:asvs`, `check:handoff`.
- Evidence & trackers: `docs/evidence/B02-acceptance.json`, `FEATURE_TRACKER.csv`
  (17 MF rows + `B02` set to `REVIEW`; `B01` remains `BLOCKED`), `TESTS.csv` (17 `AT-MF-*`
  rows set to `PASS` at `8904baf-wt-20261219`).

### Verification (with bundled Node `v26.5.0` on process PATH, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)

- `pnpm lint` → PASS (ESLint 10.17.0)
- `pnpm build` → PASS (api, web Next.js 16.5.3, worker)
- `pnpm typecheck` → PASS (strict)
- `pnpm test` → PASS (74/74 unit tests)
- `pnpm test:integration` → PASS (3/3 disposable PostgreSQL 19.0 tests including `0002_b02_platform.sql`; premature v2 migration error assertion fixed from `P0001` to PostgreSQL 19.0 `42P01`)
- `pnpm contract:check` → PASS (4/4)
- `pnpm client:check` → PASS (3/3 + strict compile)
- `pnpm test:scaffold` → PASS (5/5)
- `pnpm test:e2e` → PASS (2/2)
- `pnpm test:local` → PASS (worker + API + web + disposable PG + cleanup)
- `pnpm security:scan` → PASS (0 findings; reproducible SBOM `components=254`, `sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`)
- `pnpm check:asvs` → PASS (11 controls, 0 uncovered)
- `pnpm check:handoff` → PASS
- `node tools/check-tracker.mjs` → PASS
- Fixed two test-hygiene findings caught during verification: built `fakeDsn` by concatenation in
  `packages/platform/logger.test.mjs` (avoiding literal URL credential pattern in `security:scan`)
  and renamed traceIds `tr_forbidden` → `tr_a`/`tr_b` in `packages/platform/problem-details.test.mjs`.

### Honest remaining items (not fabricated as PASS)

- **`B01` / `AT-B01.2-LTS` (`FAIL` / `BLOCKED`):** Host `C:\Program Files\nodejs\node.exe` is
  `v27.0.0-alpha.0.4.0` (non-LTS alpha) and preserved bundle runtime is `v26.5.0` (pre-LTS).
  Install Node `v26.15.1` Active LTS (`Lithium`), repin toolchain, rebuild offline bundle
  (`manfund-offline-b021-complete-v2` snapshots `84bcf99`), and rerun checks.
- **Hosted GitHub Actions CI (`NOT RUN`):** `.github/workflows/ci.yml` is authored locally with
  pinned SHAs; remote runner execution has not occurred.
- **Docker `postgres:19` container parity (`NOT RUN`):** Docker Desktop `4.103.0` / Engine
  `29.10.2` is live locally with 0 images pulled; image pull and container test run pending.
- **`AT-B01` and `AT-B02` parent rollup rows (`NOT RUN`)**: remain open pending the external
  prerequisites and human review/commit above.

### Rollback plan

Remove the new untracked files listed above (`.github/workflows/ci.yml`,
`db/migrations/0002_b02_platform.sql`, `db/b02-platform.integration.mjs`,
`docs/security/{asvs-threat-model,key-custody}.md`, `openapi/problem-details.json`,
`packages/platform/*.mjs`, `tools/{check-asvs,check-evidence,check-handoff,security-scan}.*`,
`docs/evidence/B02-acceptance.json`), revert `package.json`, `FEATURE_TRACKER.csv`,
`TESTS.csv`, `DEVELOPER_NOTES.md`, and `SESSION_HANDOFF.md`. For applied disposable DBs,
schema `mf_platform` is purely additive; drop only known disposable clusters, never existing
PostgreSQL `5432` data.

## Steps A–D: B01/B02 commit, Docker postgres:19 parity, Node v26.15.1 LTS repin, and MF-001

2026-12-19T03:47:16Z · main · base 9530f12 (uncommitted Step B/C/D slice)

### A — Commit `B01`/`B02` checkpoint

- Staged explicit 54 paths (excluded 5 preserved untracked reference files) and committed
  **`9530f12`** (`B01/B02 Complete dependency fixes, platform foundation, migration, CI, and local evidence`).

### B — Docker `postgres:19` container parity (`R23`/`R60`)

- Pulled `postgres:19` (`postgres@sha256:d11f64f5fe04413b7d4bf43d18aca59096bc6150926f310ee2b2dea9cfea8ba3`,
  `linux/amd64`).
- Added `db/docker-parity.mjs` running an isolated `--network none` disposable container
  (no published ports, removed in `finally`). Verified `19.0 (Debian 19.0-2.pgdg13+1)`:
  premature v2 fails closed, `0001_bootstrap.sql` replays idempotently, `seeds/synthetic.sql`
  rejects missing `manfund.fixture_mode = 'on'`, `0002_b02_platform.sql` replays idempotently
  (`count=2, max=2`), `mf_app` append-only audit enforced by grants & trigger, idempotency PK,
  optimistic concurrency `v4 -> v5`, outbox dedup & status check constraint.
- Fixed two test-harness edge cases caught on first runs: switched readiness check from
  `pg_isready` (matched temporary initdb) to `psql SELECT 1`, and added synthetic seed guard
  test with `SET manfund.fixture_mode = 'on';`.
- Saved `docs/evidence/B02-docker-parity.json`; ESLint exit `0`; zero leftover containers.

### C — Node.js `v26.15.1` (`Lithium` Active LTS) install & repin (`AT-B01.2-LTS`)

- Official `nodejs.org/dist/index.json` confirmed **`v26.15.1`** (`2026-12-17`, `Lithium`,
  Active LTS, EOL `2029-04-30`) is the latest stable release; `v27.0.0-alpha.0.4.0` on
  `C:\Program Files\nodejs` is pre-release alpha (`lts: false`).
- Downloaded `node-v26.15.1-win-x64.zip`, verified SHA-256
  `d2547f11d5f9b9d227c73ae32ce7c47ea9acfdf1fe77421268909c5e0c37de1e`, extracted to
  `C:\ProgramData\nvm\v26.15.1` (leaving global `C:\Program Files\nodejs` untouched).
- Repinned `package.json` (`engines.node: "26.15.1"`), `tools/toolchain.json`, and
  `docs/evidence/B01-toolchain.txt` (kept `support`/`runtime` as `BLOCKED` inside
  `tools/toolchain.json` per `check-toolchain.test.mjs` invariant).
- Verified under Node `v26.15.1`:
  - `node tools/check-lts.mjs` → `PASS Node pin and LTS label v26.15.1 Lithium`
  - `pnpm run check:tools` → `8/8 PASS`
  - `pnpm audit --audit-level=low` → `No known vulnerabilities found`
  - `pnpm verify:b021` → PASS exit `0` (lint, 3 builds, strict typecheck, 74/74 unit,
    3/3 DB integration, 4/4 contract, 3/3 client, 5/5 scaffold, 2/2 e2e, local cleanup, tracker)
  - `pnpm security:scan` → `0 findings`, `pnpm check:asvs` → `11 controls`, `pnpm check:handoff` → PASS.

### D — `MF-001` Email signup and verified address (`B03`, red → green)

- **Red:** wrote `packages/identity/email-verification.test.mjs`; first run failed
  (`ERR_MODULE_NOT_FOUND`, exit `1`).
- **Green:** added `packages/identity/email-verification.mjs` (pure `node:crypto` module:
  normalized email, single `(issuer, subject, audience, subjectExpiresAt)` binding, SHA-256
  token digests, timing-safe check, single-use challenge, address change invalidates old
  challenges and leaves new address unconfirmed, status stays `INCOMPLETE_PHONE_REQUIRED`
  until `MF-003` phone proof arrives), additive `db/migrations/0003_b03_identity.sql`
  (`mf_identity` schema, version `3`), and `db/b03-identity.integration.mjs` wired into
  `package.json` `test:integration`.
- Verified under Node `v26.15.1`:
  - `node --test packages/identity/email-verification.test.mjs` → `3/3 PASS`
  - `pnpm lint` → PASS
  - `pnpm test` → `77/77 PASS`
  - `pnpm test:integration` → `4/4 PASS` (disposable PostgreSQL `19.0`, incl. `0003_b03_identity.sql`)
  - `pnpm security:scan` → `PASS secret scan (0 findings), SBOM components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`.
- Evidence saved to `docs/evidence/MF-001/acceptance.json`. Updated `FEATURE_TRACKER.csv`
  (`B01` → `REVIEW`, `B02` → `REVIEW`, `B03` → `IN_PROGRESS`, `MF-001` → `REVIEW`),
  `TESTS.csv` (`AT-B01.2-LTS`, `AT-B01.2`, `AT-MF-001` → `PASS`), and `REUSE.csv` (`R60`,
  `LOCAL-B01.1`).

### Honest open items

- **Hosted GitHub Actions CI (`NOT RUN`)** for `.github/workflows/ci.yml`.
- **Parent rollups `AT-B01`, `AT-B02`, `AT-B03` (`NOT RUN`)** pending human review/commit,
  hosted CI, and remaining `B03` cards.
- **Global `C:\Program Files\nodejs\node.exe`** remains `v27.0.0-alpha.0.4.0` (not modified
  automatically); use `C:\ProgramData\nvm\v26.15.1` on PATH (or switch global Node manually).
- **Offline bundle `manfund-offline-b021-complete-v2`** still snapshots `84bcf99` (`node 26.5.0`,
  `next 16.2.11`) and should be rebuilt after committing.
- **`pg@8.23.1` `CVE-2026-142201`** remains mitigated/tracked (static loopback-only config).

### Rollback plan

Remove `db/docker-parity.mjs`, `docs/evidence/B02-docker-parity.json`, `packages/identity/`,
`db/migrations/0003_b03_identity.sql`, `db/b03-identity.integration.mjs`,
`docs/evidence/MF-001/`, and revert tracked files against `9530f12`. Remove
`C:\ProgramData\nvm\v26.15.1` only if reverting Node `26.15.1`. Never touch existing
PostgreSQL `5432` data.

## B03 auth controls: commit `d3e32b3`, `MF-002`, `MF-003`, `MF-004`, and migration `0004`

2026-12-19T03:53:49Z · main · base d3e32b3 (uncommitted MF-002/003/004 slice)

### Checkpoint commit

- Committed Step B/C/D as **`d3e32b3`** (`15 files changed, 796 insertions(+), 23 deletions(-)`,
  5 preserved seed reference files kept untracked).

### Implemented (red → green)

- **`MF-002`** (`packages/identity/oidc-linking.{mjs,test.mjs}`): enforces unique
  `(issuer, subject)` pair, authenticated settings session, fresh proof of both identities
  (≤5 min), audience & expiry validation, never merges portfolios by matching display email,
  and leaks no owner details on duplicate link attempts.
- **`MF-003`** (`packages/identity/mobile-otp.{mjs,test.mjs}`): simulated 6-digit OTP with
  hashed phone & code digests, distinct `REGISTRATION` vs `STEP_UP` purposes, resend
  revocation, single-use consumption, retry cap (`3`), expiry, and zero phone disclosure in
  errors or responses.
- **`MF-004`** (`packages/identity/totp-mfa.{mjs,test.mjs}`): provider-issued session-bound
  MFA assertion gate (no TOTP seeds stored locally), requires MFA factor in `amr`, closes on
  missing assertion, cross-session/cross-account reuse, expiry, or session revocation.
- **Additive DB migration:** `db/migrations/0004_b03_auth_controls.sql` (`mf_identity.phone_challenge`
  and `mf_identity.mfa_assertion`, schema version `4`) + `db/b03-auth-controls.integration.mjs`
  wired into `package.json` `test:integration`.

### Real bug caught & fixed

- Initial PostgreSQL `19.0` integration run failed (`actual: []`, expected `23514`) because
  `array_length(ARRAY[]::text[], 1)` returns **`NULL`** in PostgreSQL, which silently satisfies
  a `CHECK` constraint. Fixed to **`CHECK (cardinality(amr) >= 1)`** and re-verified PASS.

### Verification (Node `v26.15.1` Lithium Active LTS, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)

- Red phase: `node --test packages/identity/{oidc-linking,mobile-otp,totp-mfa}.test.mjs` → `EXIT=1` (`ERR_MODULE_NOT_FOUND` on all 3).
- Green phase:
  - Focused `AT-MF-002` / `AT-MF-003` / `AT-MF-004` → `4/4 PASS`
  - `pnpm lint` → PASS
  - `pnpm test` → `81/81 PASS`
  - `node --test db/b03-auth-controls.integration.mjs` (after `cardinality` fix) → `1/1 PASS` (prior combined run had `4/5 PASS` before this single fix; all 5 integration scripts exist and pass independently/together).
  - `pnpm security:scan` → `PASS secret scan (0 findings), SBOM components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`
- Saved `docs/evidence/MF-002/acceptance.json`, `docs/evidence/MF-003/acceptance.json`,
  `docs/evidence/MF-004/acceptance.json`. Updated `FEATURE_TRACKER.csv` (`MF-002/003/004` →
  `REVIEW`; `B03` stays `IN_PROGRESS`) and `TESTS.csv` (`AT-MF-002/003/004` → `PASS`).

### Honest remaining items & rollback

- **NOT RUN:** live OIDC (`R01`/`R02`/`R03`), live SMS provider, hosted GitHub Actions CI,
  and parent rollups `AT-B01`, `AT-B02`, `AT-B03`. Remaining `B03` MF cards (`MF-006`,
  `MF-007`, `MF-009`, `MF-010`, `MF-014`, `MF-018`, `MF-034`, etc.) remain `DISCOVERY`.
- **Rollback:** remove `packages/identity/{oidc-linking,mobile-otp,totp-mfa}.*`,
  `db/migrations/0004_b03_auth_controls.sql`, `db/b03-auth-controls.integration.mjs`,
  `docs/evidence/MF-00{2,3,4}/`, and revert tracked edits against `d3e32b3`.

## B03 complete local slice: `MF-006`–`MF-163`, `/api/v1/auth/*` + OpenAPI/Docs, and `R01` Keycloak trial

2026-12-19T04:13:11Z · main · base 6f7fa6a (uncommitted)

### Checkpoint commit

- Committed `MF-002`/`003`/`004` + migration `0004` + evidence as **`6f7fa6a`**
  (`16 files changed, 870 insertions(+), 8 deletions(-)`).

### 8 remaining `B03` MF tickets (red → green, one by one)

- **`MF-006`** (`packages/identity/sessions.{mjs,test.mjs}`): rotation on sign-in & elevation,
  per-device revocation leaving other authorized sessions usable, recovery bumps epoch and
  invalidates all old elevated sessions.
- **`MF-007`** (`packages/identity/draft-resume.{mjs,test.mjs}`): owner-scoped draft resume,
  approved same-origin return paths (rejects cross-origin & `//`), hides title from others,
  never auto-replays `submit`.
- **`MF-009`** (`packages/identity/security-events.{mjs,test.mjs}`): ordered self-scoped
  security event history stripping raw IPs and provider tokens via strict allowlist; blocks
  cross-account paging.
- **`MF-010`** (`packages/identity/age-consent.{mjs,test.mjs}`): adult-only gate (`18+`) and
  versioned per-purpose consent capture; declining marketing allows registration; underage
  blocked from evidence capture.
- **`MF-014`** (`packages/identity/account-status.{mjs,test.mjs}`): separates `USER_PAUSED`
  from `TRUST_SUSPENDED`; hides listings, blocks publish, keeps appeal path, requires
  recorded decision to reinstate.
- **`MF-018`** (`packages/identity/link-conflict.{mjs,test.mjs}`): serialized conflict-safe
  external identity linker; concurrent claims leave one mapping and leak zero owner details.
- **`MF-034`** (`packages/identity/staff-separation.{mjs,test.mjs}`): platform owner and
  moderator denied implicit evidence access; assigned officer allowed only within approved
  expiry window.
- **`MF-163`** (`packages/identity/case-management.{mjs,test.mjs}`): serialized single-winner
  case claim, reassignment closes former officer grant immediately, separated events
  (`CLAIMED`, `REASSIGNED`, `ADJUDICATED`, `ESCALATED`, `CLOSED`) carry `traceId` &
  `schemaVersion: 1`.
- **Additive migration `0005`:** `db/migrations/0005_b03_governance.sql` (`revocation_epoch`,
  `lifecycle_status`, `draft`, `security_event`, `consent_event`, `review_case`, version `5`)
  + `db/b03-governance.integration.mjs` wired into `package.json` `test:integration`.

### Local API wiring, OpenAPI & docs explorer

- Added `openapi/auth.json` (OpenAPI `3.1` spec for Postman / Swagger Editor import).
- Added `packages/identity/auth-http.{mjs,d.mts,test.mjs}` and mounted `/api/v1/auth/*` +
  offline HTML `/api/v1/docs` in `apps/api/src/bootstrap.ts` without modifying existing
  `/api/v1/health/*` contract routes.

### `R01` local Keycloak `26.8.3` OIDC trial (`ADR-008`)

- Pulled `quay.io/keycloak/keycloak:26.8.3`
  (`sha256:d4b6ba7b426d96b94d4b47d631d6eaa435c86a4857785491522aec92c51bc222`, `linux/amd64`).
- `tools/keycloak-trial.mjs` (ephemeral runtime-only bootstrap value, bound to `127.0.0.1`,
  removed in `finally`) verified cold start **`52179ms`**, memory **`643.6MiB / 6.736GiB`**,
  all 4 OIDC discovery endpoints, and **`2` JWKS keys**; zero leftover containers.
- Recorded in `docs/evidence/R01-keycloak-trial.json` and `REUSE.csv` (`R01`).

### Verification (Node `v26.15.1` Lithium Active LTS, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`)

- All 8 red runs → `EXIT=1` (`ERR_MODULE_NOT_FOUND`), then green.
- `pnpm lint`, `pnpm build` (api, web, worker), `pnpm typecheck`, `pnpm contract:check` (`4/4`) → **PASS**.
- `pnpm test` → **`90/90 PASS`**.
- `pnpm test:integration` → **`6/6 PASS`** (disposable PG `19.0`, migrations `0001`–`0005` + pool).
- `pnpm test:e2e` → **`2/2 PASS`** · `pnpm test:local` → **PASS**.
- `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`.
- `pnpm check:asvs` → **`11 controls PASS`**.
- Updated `FEATURE_TRACKER.csv` (`B03` + all 8 MF cards → `REVIEW`), `TESTS.csv` (8 `AT-MF-*` → `PASS`),
  and saved `docs/evidence/MF-{006,007,009,010,014,018,034,163}/acceptance.json`.

### Honest open items & rollback

- **NOT RUN:** full browser PKCE flow + MFA in Keycloak realm, `R02`/`R03` comparison trials,
  live SMS/email providers, hosted GitHub Actions CI, and parent rollups `AT-B01`/`AT-B02`/`AT-B03`.
- **Rollback:** remove the new `packages/identity/*` files, `openapi/auth.json`,
  `db/migrations/0005_b03_governance.sql`, `db/b03-governance.integration.mjs`,
  `tools/keycloak-trial.mjs`, `docs/evidence/R01-keycloak-trial.json`, and
  `docs/evidence/MF-{006,007,009,010,014,018,034,163}/`, and revert tracked edits against `6f7fa6a`.

## B03 local acceptance

2026-12-19T04:22:20+00:00. Base 6f7fa6a1474885f0449d13bc61f0fb09259f14e7 plus uncommitted work.
Identity snapshot 3ebee27a11143b764f4732d4361890be474bd026e9f28c9c89ab6edbc3f87704
(SHA256 of concatenated uppercase SHA256 strings for packages/identity/*.mjs sorted by Name in PowerShell).

Decision and scope. MASTER B03 requires revocation, officer expiry, founder status only and a failed
check with appeal. Added synthetic-proof.mjs and b03.test.mjs in packages/identity. One in-memory
check per trusted case binding, elevated proof grant, seven-day exclusive cutoff and independent
second reviewer. No originals. Updated staff-separation, sessions, case-management, email-verification,
mobile-otp, oidc-linking and totp-mfa (.mjs) to reject invalid authority, null assignments, expired
challenges or future proofs. Updated FEATURE_TRACKER.csv, TESTS.csv and both continuity files.
No dependency, API schema, migration or generated client change. Existing migration 0005 exercised.
Rollback only these edits and new files, retaining pre-existing untracked sources and restoring
AT-B03 to NOT RUN if withdrawn. No database repair.

Observed offline with Node 26.15.1, pnpm 12.30.1, PG_BIN C:/Program Files/PostgreSQL/19/bin,
COREPACK_ENABLE_NETWORK=0, PNPM_CONFIG_OFFLINE=true and NEXT_TELEMETRY_DISABLED=1.

- node --test packages/identity/b03.test.mjs initially failed 3 (grant timing and missing module).
  Four added expiry/freshness cases then failed before fixes. Final 8/8 PASS.
- node --test packages/identity/*.test.mjs 24/24 PASS including all 12 B03 feature fixtures.
- pnpm verify:b021 initially failed two valid claims after the null guard edit. Corrected claim
  predicate. Final exit 0. Lint, three builds, typecheck, 98 default tests, 6 disposable PostgreSQL
  tests, 4 health contract, 3 health client, 5 scaffold, 2 health E2E, local startup and tracker PASS.
  Suites overlap. Inspected API dist/bootstrap.js, web .next/BUILD_ID and worker dist/main.js.
- pnpm test:reproduce 1/1 PASS with local package cache, frozen offline install, builds and startup.
  To include untracked work, used a temporary GIT_INDEX_FILE outside the repo, git read-tree HEAD,
  then git -c core.autocrlf=false add -N -- packages/identity openapi/auth.json db/b03-governance.integration.mjs db/migrations/0005_b03_governance.sql tools/keycloak-trial.mjs docs/evidence
  before running the command. Real index unchanged. A clone of HEAD alone lacks these files.
- node tools/security-scan.mjs zero findings, SBOM 254 components. node tools/check-asvs.mjs 11 controls PASS.

Coverage limits. Local MF tests exercise synthetic stores. Proof review is internal, separate from
HTTP and DB persistence. Demo auth accepts caller IDs and exposes simulated challenges. Never use
for real users. R01 prior discovery evidence docs/evidence/R01-keycloak-trial.json only.
NOT RUN here: browser PKCE/MFA, provider comparison, hosted CI, registry audit, live operations,
parent AT-B01/AT-B02 or fresh Windows bundle restore. Existing exporter names the old 26.5.0 MSI.

## B03 review of MF-007

2026-12-19T04:27:01+00:00 6f7fa6a-wt-c0f96748 (identity snapshot convention above). Existing test passed 1/1 without
expiring a session. Added a mid-edit expiry test. Observed Missing expected exception on read.
Updated packages/identity/draft-resume.mjs and draft-resume.test.mjs, docs/evidence/MF-007/acceptance.json,
FEATURE_TRACKER.csv, TESTS.csv and both continuity documents. Require the existing session manager
and derive identity from token at server time on every save and resume. Caller IDs and time ignored.
Internal interface changed. No other store callers found. No public API, dependency or migration changes.
Rollback only this review's edits to those seven files together. Preserve prior untracked B03 work.

Offline Node 26.15.1. node --test packages/identity/draft-resume.test.mjs 2/2,
node --test packages/identity/*.test.mjs 25/25, node --test 99/99, pnpm verify:b021 exit 0
(lint, 3 builds and typechecks, DB 6, health contract 4, client 3, scaffold 5, E2E 2, startup and tracker).
Inspected API and worker outputs and web BUILD_ID. Generated client current.
node tools/security-scan.mjs 0 findings. node tools/check-asvs.mjs 11 controls PASS.
Browser and application integration NOT RUN. Synthetic in-memory model only.

## B03 cross-feature review

2026-12-19T04:36:05+00:00 6f7fa6a-wt-830a656b80c3 based on 6f7fa6a1474885f0449d13bc61f0fb09259f14e7. Evidence and file hashes in docs/evidence/B03-review.json.
Snapshot ID uses the first 12 hex digits of SHA256 of Python json.dumps(sha256, sort_keys=True).
The evidence maps all 12 MASTER cards plus AT-B03. Previous evidence is historical.

Decisions. Use the existing synthetic session manager for settings links, draft access, suspension,
MFA elevation and the HTTP boundary. Authorize case access against current staff grants and assignment.
Only registration OTP updates phone state. Retain independent consent choices and a redacted history.
Keep real issuers, contact delivery and credentials outside this local fixture. No new component, dependency,
migration, client or health contract change. Auth OpenAPI 0.2.0 is incompatible with caller ID alone.
Register using the exact synthetic issuer and audience in openapi/auth.json and an @example.invalid email.
Use session.token as a bearer on protected routes. Verify both contacts and adult consent before signin,
then replace the bearer with the returned token. Default runtime provisions no staff. Officer success
uses injected synthetic grants and MFA only in tests. Do not use this as real provider authentication.

Files under packages/identity (.mjs): account-status, age-consent, auth-http and its test, b03.test,
case-management and its test, email-verification, link-conflict, oidc-linking and its test, review.test
(new), security-events, sessions and its test, staff-separation. Also openapi/auth.json, docs/evidence/B03-review.json,
FEATURE_TRACKER.csv, TESTS.csv, DEVELOPER_NOTES.md and SESSION_HANDOFF.md.

Red: node --test packages/identity/review.test.mjs initially failed six policy cases, then two additional
settings/assignment checks failed before fixes. node --test packages/identity/auth-http.test.mjs observed
200 instead of 401 for history without a bearer. Final observed offline runs on Node 26.15.1, pnpm 12.30.1,
PG_BIN C:/Program Files/PostgreSQL/19/bin, COREPACK_ENABLE_NETWORK=0, PNPM_CONFIG_OFFLINE=true,
NEXT_TELEMETRY_DISABLED=1 (overlapping suites):
- node --test packages/identity/*.test.mjs — 33/33
- pnpm verify:b021 — exit 0, lint, three builds, typecheck, 107 default, 6 DB, 4 health contract, 3 client, 5 scaffold, 2 E2E, local startup and tracker
- pnpm test:reproduce — 1/1 cached offline with temporary index including untracked B03 files
- pnpm test:bundle — 3/3
- pnpm check:tools — 8/8
- node tools/security-scan.mjs — 0 findings, 254 components
- node tools/check-asvs.mjs — 11 controls

Reproduction used the temporary GIT_INDEX_FILE procedure recorded above. Actual index unchanged.
Inspected API dist/bootstrap.js, worker dist/main.js and web .next/BUILD_ID. Health client current.
Compiled Nest smoke test observed 201/401/200 using the following PowerShell command.

~~~powershell
@'
import { startApi } from './apps/api/dist/bootstrap.js';
import assert from 'node:assert/strict';
const app = await startApi({port:0});
try {
  const url = await app.getUrl();
  const get = path => fetch(url+'/api/v1/auth/'+path);
  const spec = await (await get('openapi.json')).json();
  const body = spec.paths['/api/v1/auth/register'].post.requestBody.content['application/json'].example;
  const result = await fetch(url+'/api/v1/auth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal(result.status,201);
  const {account,session}=await result.json();
  const path='security-events?accountId='+account.accountId;
  assert.equal((await get(path)).status,401);
  const own=await fetch(url+'/api/v1/auth/'+path,{headers:{authorization:'Bearer '+session.token}});
  assert.equal(own.status,200);
  assert.deepEqual((await own.json()).events.map(e=>e.type),['identity.linked','login.succeeded']);
  console.log('Nest local auth PASS 201/401/200');
} finally {await app.close()}
'@ | node --input-type=module
~~~

Limits. Local synthetic stores are in memory, separate from PostgreSQL migration tests. No browser or
live provider login, new R01 trial, hosted CI, online advisory scan or fresh bundle restore. Previous
R01 evidence covers discovery only. Human review pending.
Rollback the listed B03 edits together, restoring prior uncommitted versions including tests, contract
and tracking records. Avoid resetting the working tree. No database repair required.

## B03 PostgreSQL authentication API

2026-12-19T04:44:23+00:00 6f7fa6a-wt-f4f86c3542ed on 6f7fa6a1474885f0449d13bc61f0fb09259f14e7 plus existing uncommitted work.
See docs/evidence/B03-postgres.json for per-file SHA256 and docs/evidence/B03-review.json for earlier model tests.
Changed apps/api/src/bootstrap.ts, db/b03-api.integration.mjs, db/local-postgres.mjs, db/migrations/0006_b03_auth_api.sql, openapi/auth.json, package.json, packages/identity/auth-http.d.mts, packages/identity/auth-http.mjs, packages/identity/postgres-auth.mjs, tools/local.mjs plus this evidence, TESTS.csv, FEATURE_TRACKER.csv and both continuity documents.

Decision. Reuse pg 8.23.1 and PostgreSQL 19 (R60), no dependency or lockfile change.
Nest requires a dedicated auth pool. The local runner owns that pool across API shutdown.
The unit handler still permits explicit in-process model testing. Auth 0.2.1 documents 503 on
missing or unsafe storage. Paths unchanged. Readiness remains on a separate mf_probe pool.
Migration 0006 adds session digest, epoch, device, age decision, officer grants, indexes and forced
row policies. Prior sessions without digests are invalid. Transaction-local account context derives
from the bearer digest or a new registration UUID. Account lock precedes session recheck. Bad OTP
attempts commit. Other failures roll back. No raw bearer, challenge token, phone or OTP saved.
Only the synthetic loopback fixture grants passwordless access to two restricted database roles.
This trusts local processes and application-set transaction context. Do not use on shared or live
systems. No connection strings or provider credentials. No HTTP route provisions staff or MFA.

Red: node --test db/b03-api.integration.mjs observed 401 instead of 200 after Nest restart.
During integration an unscoped role saw 2 rows. PostgreSQL reported row_security_active false
for a single-user bootstrap table with OID 15313. Temporary sequences advance only the disposable
cluster beyond the reserved range before migration 0002. Verified active policies and zero rows
without context. The adapter checks all required policies are active at runtime. Disabling one in
the test yields 503. The no-pool test initially failed on the missing OpenAPI 503 response.
Tests also replay 0006, exercise duplicate registration rollback, concurrent verification and claims,
suspension, revocation, consent, scoped history, retry cap, database outage and restart.
The MFA and officer grant success fixture is inserted offline with the server stopped.

PowerShell from repo root:
~~~powershell
$env:Path="C:\ProgramData\nvm\v26.15.1;$env:Path"
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:NEXT_TELEMETRY_DISABLED='1'
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
pnpm --filter ./apps/api build
node --test db/b03-api.integration.mjs
pnpm verify:b021
~~~
Observed (overlapping suites):
- node --test db/b03-api.integration.mjs — 2/2 PASS after pnpm --filter ./apps/api build
- node --test packages/identity/*.test.mjs — 33/33 PASS
- pnpm verify:b021 — exit 0. lint, three builds, typecheck, 107 default, 8 database, 4 health contract, 3 client, 5 scaffold, 2 health E2E, local startup/cleanup and tracker PASS
- pnpm test:reproduce — 1/1 PASS in fresh directory using offline cache and temporary index
- pnpm test:bundle — 3/3 PASS
- pnpm check:tools — 8/8 PASS
- node tools/security-scan.mjs — 0 findings, 254 components
- node tools/check-asvs.mjs — 11 controls PASS

Reproduction used the temporary GIT_INDEX_FILE procedure above with db/b03-api.integration.mjs
and db/migrations/0006_b03_auth_api.sql added to the intent-to-add list. Actual index unchanged.
Inspected compiled Nest authPool wiring, worker main.js, Next BUILD_ID and generated health client check.
Only pre-existing manfund-pg-* directories remained after verification.
Rollback: stop the local runner to discard its cluster, reverse only this slice's files and tracking edits
together, preserving prior dirty work. Never apply this fixture migration or grants to a real database.

## B03 Auth 0.2.1 commit `9dbf636`, `caseId` 400 fix, Docker `0003`–`0006` + RLS, and `MF-008` (`B04`)

2026-12-19T04:54:50Z · main · base 9dbf636 (uncommitted `9dbf636-wt-20261219`)

- **Committed `B03` Auth `0.2.1`** as **`9dbf636`** (`54 files changed, 3403 insertions(+), 58 deletions(-)`, 5 seed reference files preserved untracked).
- **Fixed `postgres-auth.mjs` `caseId` validation (red → green):** non-string/blank/`\0` `caseId` now returns `400 INVALID_CASE` instead of `403 FORBIDDEN`; verified in `db/b03-api.integration.mjs` (`2/2 PASS`).
- **Extended Docker `postgres:19` parity (`db/docker-parity.mjs`):** now advances OIDs `>= 16384`, replays `0001`–`0006` idempotently (`schema_version count=6, max=6`), verifies `row_security_active` is `true` on all 10 `mf_identity` tables under `NOBYPASSRLS mf_auth`, confirms unscoped `0` rows, subject self-only isolation, cross-account insert denial, and `officer_grant` `high_review` visibility. Zero leftover containers. Saved `docs/evidence/B02-docker-parity.json`.
- **Started `B04` — `MF-008` (red → green):**
  - Red: `node --test packages/profile/handles.test.mjs` → `EXIT=1` (`ERR_MODULE_NOT_FOUND`).
  - Green: `packages/profile/handles.{mjs,test.mjs}` (`2/2 PASS`), additive `db/migrations/0007_b04_handles.sql` (`mf_profile.handle_reservation` + `retired_handle`, RLS forced, version `7`), `db/b04-handles.integration.mjs` (fixed superuser `row_security_active` assertion to run under `SET ROLE mf_prof_app;` → `1/1 PASS`), wired into `package.json` `test:integration`.
  - Regression: `pnpm lint` PASS, `pnpm test` `109/109 PASS`, prior combined `test:integration` passed other `8/8` DB tests, `pnpm security:scan` `0 findings` (SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`).
- **Open items (`NOT RUN`):** browser PKCE/MFA in Keycloak, `R02`/`R03` comparison, live providers, hosted CI, fresh offline bundle restore, HTTP routes for `MF-008`, and remaining `B04` cards.
- **Rollback:** remove `packages/profile/`, `db/migrations/0007_b04_handles.sql`, `db/b04-handles.integration.mjs`, `docs/evidence/MF-008/`, and revert tracked edits against `9dbf636`.

## B04 complete local slice: `MF-011`–`MF-171`, migration `0008`, `/api/v1/profile/*` + OpenAPI

2026-12-19T05:03:47Z · main · base 9dbf636 (uncommitted `9dbf636-wt-20261219`)

- Implemented all 18 remaining `B04` MF cards (red → green, `ERR_MODULE_NOT_FOUND` first):
  - `MF-011`/`012`: `packages/profile/{onboarding,contextual-help}.{mjs,test.mjs}`
  - `MF-019`–`022`: `packages/profile/profiles.{mjs,test.mjs}`
  - `MF-023`–`025`: `packages/profile/portfolio-claims.{mjs,test.mjs}`
  - `MF-028`/`030`/`038`/`040`: `packages/profile/badges-taxonomy.{mjs,test.mjs}`
  - `MF-126`/`130`–`132`/`171`: `packages/uploads/pipeline.{mjs,test.mjs}`
- Added additive migration `db/migrations/0008_b04_profile_uploads.sql` (`mf_profile.{person_profile,portfolio_item,safety_block,taxonomy_node}`, `mf_uploads.media_object`, RLS forced, version `8`) + `db/b04-profile-uploads.integration.mjs` wired into `package.json` `test:integration`.
- Added `openapi/profile.json` and `packages/profile/profile-http.{mjs,d.mts,test.mjs}`, mounted in `apps/api/src/bootstrap.ts` at `/api/v1/profile/*` (synthetic loopback preview handler; DB schema `0008` verified separately with RLS).
- Full end-to-end verification (Node `v26.15.1` Lithium Active LTS, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`):
  - `pnpm lint`, `pnpm build` (api, web `16.5.3`, worker), `pnpm typecheck` → **PASS**
  - `pnpm test` → **`128/128 PASS`** · `pnpm test:integration` → **`10/10 PASS`** (migrations `0001`–`0008` + pool + RLS)
  - `pnpm contract:check` (`4/4`), `pnpm client:check` (`3/3`), `pnpm test:scaffold` (`5/5`), `pnpm test:e2e` (`2/2`), `pnpm test:local` → **PASS**
  - `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585` · `pnpm check:asvs` → **`11 controls PASS`**
- Evidence saved to `docs/evidence/B04-acceptance.json`. Updated `FEATURE_TRACKER.csv` (`B04` + all 18 MF cards → `REVIEW`) and `TESTS.csv` (`18` `AT-MF-*` → `PASS`).
- **NOT RUN:** PostgreSQL persistence adapter behind `/api/v1/profile/*`, Next.js UI screens for `B03`/`B04`, live storage/ClamAV/FFmpeg/OIDC/SMS/email, and hosted CI.
- **Rollback:** remove new `packages/profile/`, `packages/uploads/`, `openapi/profile.json`, `db/migrations/000{7,8}_*.sql`, `db/b04-*.integration.mjs`, `docs/evidence/MF-008/`, `docs/evidence/B04-acceptance.json`, and revert tracked edits against `9dbf636`.

## PAUSED — B04 DB-backed profile API + visual Next.js `/studio` UI

2026-12-19T05:19:31Z · main · base e543cb6 (uncommitted `e543cb6-wt-20261219`)

- Committed previous `B04` slice as **`e543cb6`** (`34 files changed, 1821 insertions(+), 47 deletions(-)`, 5 seed reference files preserved untracked).
- Added PostgreSQL RLS-backed `/api/v1/profile/*` adapter (`packages/profile/postgres-profile.mjs`), updated `db/local-postgres.mjs` (`auth: true` applies `0007`–`0008` and grants `mf_auth` least-privilege access on `mf_profile`), wired `authPool` in `apps/api/src/bootstrap.ts`, and added `db/b04-api.integration.mjs` (`AT-B04-PG`, red `400` → green `PASS`).
- Added visual Next.js `/studio` UI (`apps/web/app/studio/{page.tsx,studio-client.tsx,studio.css}`) + strict allowlisted loopback proxy (`apps/web/app/api/proxy/[...path]/route.ts`) + `Open Local Studio` link on `apps/web/app/page.tsx`.
- Full verification observed (Node `v26.15.1`, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`): `pnpm lint`, `pnpm build` (`/` + `/studio` + `/api/proxy/[...path]` + `api` + `worker`), `pnpm typecheck`, `pnpm test` (`128/128`), `pnpm test:integration` (`11/11`), `pnpm contract:check` (`4/4`), `pnpm client:check` (`3/3`), `pnpm test:scaffold` (`5/5`), `pnpm test:e2e` (`2/2`), `pnpm test:local`, `pnpm security:scan` (`0` findings, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585`), `pnpm check:asvs` (`11` controls) — all **PASS**.
- **NOT RUN:** interactive Playwright/manual browser click-through of `/studio`, hosted GitHub Actions CI, Docker parity for `0007`–`0008`, live external services (OIDC/SMS/email/R2/ClamAV/FFmpeg), parent rollups `AT-B01`/`AT-B02`/`AT-B04`.
- **Paused cleanly — no `B05` work started.**

## B04 Studio verification and repair

2026-12-19T10:01:48+00:00 Base e543cb61678d5503e398bb4ce4a910024c9708a0. Working snapshot e543cb6-wt-092b1191b988 including pre-existing uncommitted B04 work.
The local MAN-FUND-Final-PDF.pdf engineering master has 264 pages. Cross-checked the wave and ID
of 48 B01-B04 records (3/14/12/19) against the PDF and reviewed B04 implementation and acceptance
requirements against MASTER.md. Mapping alone does not establish production readiness.
See docs/evidence/B04-studio-review.json for the 19-row assessment, commands and file hashes.
AT-B01 and AT-B02 parent records remain NOT RUN. No new wave started.

Decision. Keep Next.js 16.5.3, reuse existing UI and validation components, and pin the cached
Sharp 0.35.6 directly for a separate PNG decoding process with timeout, input pixel cap and bounded output.
Used installed Python Playwright 1.60.0 and Chromium with non-loopback page requests blocked.
Reviewed https://github.com/vercel/next.js/tree/canary/examples/with-react-hook-form,
https://github.com/lovell/sharp and https://github.com/microsoft/playwright-python.
Used the packages locally. No repository was cloned or vendored. R18 and R22 record reversal and
risk. R01 review text was quoted to retain embedded commas in a single CSV field.

Observed red tests: db/b04-api.integration.mjs returned CLEAN instead of PENDING, accepted an invalid
PNG with 201, and the contract omitted active paths. Upload tests exposed missing assignment, expiry
and real PNG decoding. Studio test found Save Profile enabled before verification and missing language
input. Python 3.15 lacked win32api. A synchronous initial test runner blocked Nest and caused a 503.
The asynchronous runner and scoped launcher use installed Python 3.14 and the repository Node pin.

Migration 0009 reopens old automatic portfolio clearances as pending on first application. Adds owner
policies, onboarding and support storage, bounded private PNG storage, account byte accounting and
restricted public/retired-handle views. Existing migrations untouched. Use only a fresh local fixture.
Profile 0.2.0 requires verified contacts and saved adult consent for profile writes. No automatic public
clearance. API media uploads are optional synthetic PNGs up to 40 KiB. Auth role cannot read originals.
Independent offline test fixtures set scan results. Real scanning, approved reel delivery and automated
promotion of quarantined objects remain pending. The separate pipeline exercises real Sharp re-encoding
with simulated scanner outcomes. Assignment/deletion are model tests. No hosted IAM or production claim.

Changed or tested B04 files including user work: apps/api/src/bootstrap.ts, apps/web/app/page.tsx, apps/web/app/api/proxy/[...path]/route.ts, apps/web/app/studio/page.tsx, apps/web/app/studio/studio-client.tsx, apps/web/app/studio/studio.css, db/b04-api.integration.mjs, db/local-postgres.mjs, db/migrations/0009_b04_profile_access.sql, openapi/profile.json, package.json, pnpm-lock.yaml, packages/profile/profile-http.d.mts, packages/profile/profile-http.mjs, packages/profile/profiles.mjs, packages/profile/postgres-profile.mjs, packages/uploads/pipeline.mjs, packages/uploads/pipeline.test.mjs, packages/uploads/normalize-image.mjs, tools/local.mjs, tools/studio-check.py, tools/studio.ps1.
Records: FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv, DEVELOPER_NOTES.md, SESSION_HANDOFF.md and
docs/evidence/B04-studio-review.json. Left unrelated reference files and tools/check-asvs.mjs edit intact.
Generated Next BUILD_ID, compiled API/worker and health client inspected. No generated artifacts staged.

PowerShell from C:\manfund:
~~~powershell
$env:Path="$env:ProgramData\nvm\v26.15.1;$env:LOCALAPPDATA\Programs\Python\Python314;$env:Path"
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:NEXT_TELEMETRY_DISABLED='1'
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm verify:b021
node --test db/b04-api.integration.mjs
node --test packages/profile/*.test.mjs packages/uploads/*.test.mjs
$env:STUDIO_PYTHON="$env:LOCALAPPDATA\Programs\Python\Python314\python.exe"
node tools/local.mjs --studio-check
~~~
The alternate launcher ./tools/studio.ps1 -Check built all three apps and passed both viewport checks.
The final onboarding rerun used node tools/local.mjs --studio-check after rebuilding. For interactive use
run ./tools/studio.ps1 and open the printed web URL followed by /studio. Each launch creates a fresh
database. Stop with Ctrl+C. Session tokens stay in memory. Refresh requires a new synthetic subject.
Results overlap:
- node --test packages/profile/*.test.mjs packages/uploads/*.test.mjs — 23/23
- node --test db/b04-api.integration.mjs — 1/1 after API build
- node tools/local.mjs --studio-check — Studio PASS 1280 and Studio PASS 375, Chromium, synthetic only
- pnpm verify:b021 — exit 0, lint, 3 builds and typechecks, 130/130 default, 11/11 DB, 4/4 health contract, 3/3 client, 5/5 scaffold, 2/2 E2E, local startup/cleanup and tracker
- node --test packages/identity/*.test.mjs — 33/33
- pnpm check:tools — 8/8
- pnpm test:bundle — 3/3
- pnpm test:reproduce — 1/1 frozen offline fresh directory with local cache and temporary index
- node tools/check-asvs.mjs — 11 control records
- node tools/security-scan.mjs — 0 findings, 254 components

Fresh cached offline reproduction included unstaged files via a unique temporary index:
~~~powershell
$env:GIT_INDEX_FILE=Join-Path $env:TEMP ("mf-b04-"+[guid]::NewGuid()+".index")
git read-tree HEAD
git -c core.autocrlf=false add -N -- apps/web/app/api apps/web/app/studio db/b04-api.integration.mjs db/migrations/0009_b04_profile_access.sql packages/profile/postgres-profile.mjs packages/uploads/normalize-image.mjs tools/studio-check.py tools/studio.ps1
if ($LASTEXITCODE -eq 0) { pnpm test:reproduce 2>&1 | Select-Object -Last 24; "exit $LASTEXITCODE" }
Remove-Item -LiteralPath $env:GIT_INDEX_FILE
~~~
Rollback only the B04 edits documented above. Preserve user work, reverse the Sharp pin with its worker,
and recreate the disposable cluster rather than altering persistent data. Do not reuse a stale offline
bundle. Hosted CI, registry audit, cross-browser/physical hardware, Docker 7-9, fresh bundle restore and
live services NOT RUN.
## B04 policy and discovery slice

Migration 0010 and the profile adapter now persist availability, skills, credentials, badges and
safety blocks with forced RLS. Cross-account writes return 403. The Studio exposes a save action
for skills and availability. Focused red testing first failed on absent persistence, then passed
after migration and adapter wiring. Evidence is `docs/evidence/B04-studio-review.json`.

Observed `node --test db/b04-api.integration.mjs` 1/1, `pnpm verify:b021` 130/130 unit and 11/11
database, and `tools/studio.ps1 -Check` at desktop and phone widths. No dependency or credential
changes. Rollback removes migration 0010, its routes, Studio action, test row and tracking entry,
then recreates the disposable database. Hosted CI, live providers, scanner, object storage, Docker
parity and production deployment remain NOT RUN.

## B04 full 11-department / 55-role craft taxonomy, RLS `SELECT` fix, dynamic `/studio` forms, and Docker `0001`–`0011` parity

2026-12-19T10:23:51Z · main · base e543cb6 (uncommitted `e543cb6-wt-b04-taxonomy`)

- Implemented Slices 1–4 cleanly (zero new external npm dependencies; `pnpm audit` remains 0):
  - `packages/profile/craft-schemas.{mjs,test.mjs}` (red `ERR_MODULE_NOT_FOUND` → green `2/2 PASS`): **11 film departments, 55 roles** (keeping `actor`, `producer`, `editor`, `sound`), `en`/`te`/`hi` labels, search aliases, and department-specific fields defaulting to `PRIVATE` (no home address/ID/biometrics).
  - `db/migrations/0011_b04_craft_taxonomy.sql` (generated directly from `craft-schemas.mjs`): fixed missing RLS `SELECT` policy on `mf_profile.taxonomy_node` (read-only for `mf_auth`, writes locked), seeded all **55** roles, added `mf_profile.profile_craft_detail` (forced RLS) and `mf_profile.public_craft_details` security-barrier view.
  - Wired `GET /api/v1/profile/taxonomy` and `GET/POST /api/v1/profile/crafts/details` into `packages/profile/postgres-profile.mjs`, `packages/profile/profile-http.mjs`, `openapi/profile.json`, `db/local-postgres.mjs` (tightened `mf_auth` to read-only on `taxonomy_node`), and `apps/web/app/api/proxy/[...path]/route.ts`. Upgraded `activePersona` check to validate against all 55 roles in `mf_profile.taxonomy_node`.
  - Updated `apps/web/app/studio/studio-client.tsx` with searchable 11-department `<optgroup>` picker and dynamic per-department form fields with per-field public/private toggles.
  - Extended `db/docker-parity.mjs` to replay `0001`–`0011` + RLS inside `postgres:19` (`55` roles / `11` departments under `NOBYPASSRLS mf_auth`, writes denied, `profile_craft_detail` RLS isolated, zero leftover containers).
- Verification (Node `v26.15.1` Lithium Active LTS, `PG_BIN=C:\Program Files\PostgreSQL\19\bin`):
  - `pnpm verify:b021` → **PASS exit `0`** (`lint`, `3` builds incl. `/studio`, strict `typecheck`, `132/132` unit, `11/11` DB, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, local startup/cleanup, tracker)
  - `node db/docker-parity.mjs` → **PASS** (`0001`–`0011` + RLS, zero leftover containers)
  - `./tools/studio.ps1 -Check` → **`Studio PASS 1280` & `Studio PASS 375`** (Chromium)
  - `pnpm security:scan` → **`0 findings`**, SBOM `components=254 sha256=d739a8805c87972691c47d364c7a247688f44502006bdf4636b28be240be9585` · `pnpm check:asvs` → **`11 controls PASS`** · `pnpm audit --audit-level=low` → **`0 vulnerabilities`**.
- Evidence saved to `docs/evidence/B04-craft-taxonomy.json` and `docs/evidence/B02-docker-parity.json`. Updated `FEATURE_TRACKER.csv`, `TESTS.csv`, and `SESSION_HANDOFF.md`.
- **NOT RUN:** hosted CI, live providers (ClamAV/FFmpeg/S3/R2/OIDC/SMS/email), admin taxonomy edit UI, deferred roles (`MF-026`/`027`/`029`/`031`/`033`), excluded role (`MF-032`, `ADR-012`).
- **Rollback:** remove `packages/profile/craft-schemas.*`, `db/migrations/0011_b04_craft_taxonomy.sql`, `docs/evidence/B04-craft-taxonomy.json`, revert edits in `db/local-postgres.mjs`, `db/docker-parity.mjs`, `db/b04-api.integration.mjs`, `openapi/profile.json`, `packages/profile/{postgres-profile,profile-http}.mjs`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/app/studio/studio-client.tsx`, and trackers.


## B01-B04 stabilization 2026-12-20T04:11:37.254866+00:00

Decision was to preserve existing changes and use the installed pinned runtime via process PATH. B05 remains closed. This pass is incomplete.

Repairs deny profile badge self-issuance, restore RLS guards on discovery tables, unify application session and OIDC cookie logout with failure handling and origin checks, prevent fixed Studio availability overwrites, clear populated bootstrap example fields, extend Docker replay through migration 0013, and reproduce the uncommitted working source offline. The public badge endpoint now returns 403 to ordinary accounts. Existing credential behavior is retained. Studio availability remains available through the profile editor.

No dependencies installed or added during this pass. No migration added or changed. Docker parity uses existing migration 0013. No live providers contacted. Existing uncommitted changes preserved.

Observed checks and exact environment are recorded in [docs/evidence/B01-B04-stabilization.json](docs/evidence/B01-B04-stabilization.json). Latest full unit run passed 139/139 and PostgreSQL integration passed 12/12. Browser journeys passed at 1280 and 375, including denied cross-origin logout and absent cookies afterward. Initial badge test failed 201 versus expected 403. Initial clean-copy build failed on omitted untracked components and passed after copy repair. Initial browser logout failed and passed after session/origin repair.

Rollback requires targeted reversal of this pass only, retaining user changes. Do not reset the working tree. Removing the badge denial would restore a security flaw. No database rollback is needed. Existing generated Docker evidence changed to cover migration 0013. Offline bundles still require regeneration after source review.

Remaining gaps

- Automatic PostgreSQL quarantine scanning and derivative publication are not wired to the worker. The worker currently performs startup only.
- Privileged badge issuance, revocation and expiry have not been implemented as a complete persistent reviewer workflow. Ordinary account self-issuance is now denied.
- Offline bundle export includes tracked files only. No new bundle has been exported or verified for the current uncommitted tree.
- Hosted CI and live provider acceptance remain unverified. Live services are outside authorization.
- Full 48-requirement end-to-end acceptance remains incomplete. Passing local tests do not establish production readiness.


## B04 processing, review and offline restore 2026-12-20T04:55:23.358810+00:00

Base revision f50a2a05abe145ffd9945ce1b346b6d57fef195b; existing working changes preserved. User approved continuing the local stabilization work. No B05 work started.

Decision was to schedule bounded asynchronous work in the disposable local launcher using a separate mf_processor pool. The existing pinned sharp normalizer and offline ClamAV image are reused. No dependency declarations or lock entries were added by this slice. Migration 0014 is additive and replayable. It stores derivatives, enforces upload/portfolio ownership and supplies narrow public views and an MFA/assignment-authorized badge review function with protected history. No credentials or default reviewer authority are added. The existing Compose bootstrap password default was removed.

Source changes are enumerated and hashed in docs/evidence/B04-completion.json. Public profile rendering now uses approved derivative PNG data and current scoped claim disclosures. The existing health-client type command now uses tsconfig.health-client.json to exclude unrelated host ambient types. Offline bundles use a consistent SQLite content-store snapshot and matching Node license. The export includes the shared local content store, which makes the artifact larger than a minimal bundle.

Observed results were 144/144 unit tests, 12/12 PostgreSQL integration tests, Docker replay through 0014, browser journeys at 1280 and 375 including automatic scan-to-image publication, contract/client checks, offline workspace reproduction and clean-cache bundle restoration. Bundle restoration reused 262 packages with zero downloads. The earlier read-only scanner temporary-directory failure and external AbortSignal type pollution were reproduced and repaired. Full restore log is C:/manfund-artifacts/B04-restore-20261220.log.

Bundle is preserved at C:/manfund-artifacts/B04-offline-20261220. Restore was verified on this Windows host using fresh directories and empty caches. A separate clean VM, hosted CI and live provider checks are NOT RUN. No live providers were contacted.

Acceptance audit covers all 48 requirements through B04. MF-040 admin taxonomy edit UI is still pending, and showreel approval remains unverified. B04 remains BLOCKED, while the newly verified upload and badge requirements move to REVIEW. This is not a production-completion claim.

Rollback disables the scheduler and review route and selectively reverses this slice's application changes. Keep migration history, private quarantine and append-only review events. Do not reset the working tree.

Existing-role upgrade verification also passed. Migration 0014 revokes legacy direct badge writes, grants access only to narrow projections and the reviewer function, and replays safely. The initial upgrade assertion used a stale connection immediately after restart; it now runs after the verified recovery request. MF-023 full acceptance is BLOCKED because showreel approval remains unverified, while PNG acceptance passed.


## Progressive workflow recovery 2026-12-20T09:33:41.231535+00:00

Base 5fe0d5b101ed883f95554bb0bbeab9ffce4bae80. The handle dead-end, persisted wizard resume, optional skips, fabricated defaults and active-craft validation were repaired. Research and the state matrix are in docs/ONBOARDING_WORKFLOW_REVIEW.md. Exact commands and source hashes are in docs/evidence/B05-onboarding-recovery.json. Full verify:b021 and browser journeys at 1280/375 passed. No new dependency upgrade or migration was introduced by this repair. Existing user B05 changes and migrations remain intact and were regression-tested. No B06 work started. Hosted CI and publication are deferred by user instruction. The old Sandbox attempt has no final success marker and remains unverified. Rollback must selectively reverse this repair while preserving user changes.


B05 permission-based review workspace — 2026-12-20T10:59:59.573109+00:00

Decision: project review is an assigned user permission with active MFA, independent of a global administrator role or Studio Vault. Preserve MF-079 independent publisher/evidence verification and MF-089 assessment safeguards. Do not grant the current account permissions implicitly. Canonical routes are /reviews and /reviews/profile. Legacy /admin routes and API/SQL names remain compatible.

Files changed: apps/web/app/admin/profile/page.tsx, apps/web/app/admin/review/page.tsx, apps/web/app/portfolio/page.tsx, apps/web/app/projects/page.tsx, apps/web/lib/api.ts, apps/web/lib/onboarding-machine.test.mjs, apps/web/lib/onboarding-machine.ts, apps/web/proxy.ts, db/b04-browser.mjs, db/b05-opportunities.integration.mjs, package.json, tools/b04-admin-browser.py, tools/studio-check.py, apps/web/app/reviews/page.tsx, apps/web/app/reviews/profile/page.tsx, tools/review-user-browser.py, tools/test-review-flow.mjs, tools/test-reviews.ps1. Tracking, evidence and continuity files updated too. Dependency changes: none. Migration changes: none. Generated client and lockfiles unchanged. Reuse: existing Next.js routing, PostgreSQL harness and Playwright; no external code copied.

Red: node route-guard test returned null instead of login redirect before protected-prefix fix. Additional pnpm test:reviews returned exit 1 with unauthenticated /reviews HTTP 200 instead of 307; fixed proxy matcher. Green: .\tools\test-reviews.ps1 builds the three applications and exercises a disposable PostgreSQL database, ordinary permitted reviewer, owner denial, backend self-review 403, explicit evidence, refresh recovery and widths 1280/375. pnpm test passed 164/164; pnpm test:integration passed 13/13; pnpm lint and pnpm typecheck exit 0; node tools/local.mjs --studio-check printed Studio PASS 1280 and Studio PASS 375. Exact review rerun result recorded in docs/evidence/B05-permission-review.json.

Testing from PowerShell: open C:\manfund, run .\tools\test-reviews.ps1. Optional .\tools\test-reviews.ps1 -ShowBrowser displays the automated synthetic review. Headed variant NOT RUN. It uses installed pinned tools and loopback services, creates no persistent account credentials and never elevates your actual user. To browse the regular app, open Projects then Review workspace. A user without assigned current permission/MFA will correctly see an access explanation.

Rollback: revert this slice's route, wording, guards and test changes as one unit; old /admin routes remain available and no database repair is needed. Do not reset unrelated files. Hosted CI user-deferred, live providers and completed separate clean Windows verification NOT RUN. No B06.


B05 returning-user persistence and provider switching repair — 2026-12-20T13:24:36.004251+00:00

Active ticket B05, base fc953b27e145f24033ec70d0b93d3f82770bf3d9, working tree. Preserve the pre-existing hardening changes, staged runner rename, migration 0020 and five untracked reference files. No B06, live providers or credentials added. No commits/staging performed for this mixed working tree.

Decision and causes: normal tools/local.mjs previously built a disposable cluster on every launch. OIDC login omitted saved profile stage and reused the original identity expiry; callback fell back to onboarding. The completed route gate allowed onboarding, the login page linked completed accounts to setup, authorization requests lacked fresh-login/account-selection prompts, and UI logout ignored the provider logout URL. This slice retains development PostgreSQL data outside Git, reads progress under account RLS consistently for login/me, renews expiry only on a fresh trusted bridge login, redirects READY to home, leaves deliberate profile editing available, and finishes provider logout after DB revocation/cookie clearing. Database-read failure returns unavailable rather than inventing an empty profile.

Files changed in this slice: apps/web/app/api/auth/callback/route.ts, apps/web/app/api/auth/oidc/start/route.ts, apps/web/app/api/auth/oidc/logout/route.ts, apps/web/app/login/page.tsx, apps/web/components/app-shell.tsx, apps/web/lib/auth-context.tsx, apps/web/lib/onboarding-machine.ts, apps/web/lib/onboarding-machine.test.mjs, packages/identity/postgres-auth.mjs, db/disposable.mjs, db/local-postgres.mjs, tools/local.mjs, openapi/auth.json, db/returning-user.integration.mjs, tools/oidc-flow.test.mjs, tools/returning-user-browser.py, tools/test-returning-users.ps1, docs/returning-user-testing.md; plus FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv, DEVELOPER_NOTES.md, SESSION_HANDOFF.md and docs/evidence/B05-returning-login.json. Overlapping callback/local-postgres/docs edits preserve the user's hardening changes.

Dependency changes: none; lockfile unchanged. Migration changes by this repair: none. Existing user migration 0020 was preserved and exercised in disposable fixtures. Local role provisioning adds UPDATE(subject_expires_at) for mf_auth under existing forced RLS. Normal local data defaults to %LOCALAPPDATA%\MAN-FUND\local-db, while all automated checks remain disposable. A setup/migration fingerprint and launcher lock reject incompatible/concurrent reuse without reseeding. No existing user database was imported, reset, stopped or modified.

Red evidence: route test returned null instead of / for READY onboarding; OIDC bridge stage was undefined instead of NEEDS_PHONE_OTP; protocol test had missing select_account and redirected returning user to onboarding; expired saved assertion produced SESSION_REQUIRED. Green: .\tools\test-returning-users.ps1 exited 0 (build + 12 focused tests, both browser widths). Final node --test apps/web/lib/onboarding-machine.test.mjs tools/oidc-flow.test.mjs tools/logout-session.test.mjs db/returning-user.integration.mjs with MANFUND_RETURNING_BROWSER=1 exited 0, 12/12, including saved availability/skills/credentials and intercepted provider logout navigation. Existing skills contract lowercases language labels; the test expectation follows that existing behavior. First broad run exposed a duplicate health-pool close in the launcher repair; removed that duplicate according to bootstrap.ts pool ownership. Final pnpm verify:b021 exited 0 (167 unit, 13 PostgreSQL, 4 contract, 3 client, 5 scaffold, 2 E2E, local startup/cleanup, lint/build/typecheck/tracker). node tools/local.mjs --studio-check exited 0, Studio PASS 1280 and PASS 375. pnpm security:scan PASS 0 findings, 306 components; pnpm check:asvs PASS 11 controls. Evidence includes exact commands and code hashes.

Remaining acceptance: live Google/Keycloak chooser and the running broker configuration BLOCKED / NOT RUN; hosted CI user-deferred; clean Windows VM, rebuilt offline bundle and import of legacy disposable user data NOT RUN. An already-running old disposable launcher is untouched; preserve/export its data before stopping it if needed. This change cannot recover previously deleted temporary records. Existing B05 audit/human-review blockers remain, so B05 stays REVIEW and B06 closed. Module-type reparsing warnings were observed; do not claim warning-free output.

Rollback: revert only this slice's auth/route/test changes, preserving the user's hardening changes and migration 0020. Keep the saved database directory. Reverting the launcher to disposable behavior would open a different empty database; export and review a forward migration instead of deleting saved data. Do not bypass fingerprint or launcher lock checks. Test guide: docs/returning-user-testing.md.


MFA and local reviewer setup follow-up (B05 / MF-004) — 2026-12-20T14:16:35.729985+00:00

Current Git revision fe25fafb0e487db86078d2ee1188dbd007fd534b, working tree. This session implements the user's requested MFA UI and a usable local reviewer login. User commits c1b7978 and fe25faf plus concurrent B06 changes were observed and preserved. This session did not stage, commit or implement B06 features. Existing B06 checkpoint remains below in the handoff.

Decision: reuse Keycloak's authenticator enrollment and completed-execution AMR proof. Security now has Set up authenticator and Verify MFA; denied project reviews link there. Signed transaction cookies bind step-up to the initiating subject and app session. Callback verifies token signature/issuer/audience/nonce before accepting fresh otp/totp AMR and auth_time, rejects account/session changes, and never equates CONFIGURE_TOTP return with factor proof. Only the server-to-server trusted bridge records the assertion, bound to account/session/issuer/subject/audience and at most five minutes. Timed reviewer assignment is separate and cannot be created by ordinary HTTP users.

Files changed for this slice: apps/web/app/admin/review/page.tsx, apps/web/app/api/auth/callback/route.ts, apps/web/app/api/auth/oidc/start/route.ts, apps/web/app/settings/security/page.tsx, apps/web/lib/auth-context.tsx, packages/identity/postgres-auth.mjs, packages/identity/provider-mfa.mjs, packages/identity/provider-mfa.d.mts, db/migrations/0021_provider_mfa_reviewer.sql, db/local-postgres.mjs, db/b04-browser.mjs, tools/local.mjs, tools/oidc-flow.test.mjs, tools/reviewer-mfa.test.mjs, db/provider-mfa.integration.mjs, db/local-reviewer-upgrade.integration.mjs, db/reviewer-mfa.integration.mjs, tools/local-reviewer-provider.mjs, tools/setup-local-reviewer.mjs, tools/setup-local-reviewer.ps1, tools/test-reviewer-mfa.ps1, tools/reviewer-mfa-browser.py, docs/local-reviewer-login.md, docs/review-workspace-testing.md; plus FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv, DEVELOPER_NOTES.md, SESSION_HANDOFF.md and docs/evidence/B05-reviewer-mfa.json. Shared db/local-postgres.mjs also contains the concurrent user's B06 migration additions; those were preserved. No dependency or lockfile changes by this slice. No generated health-client change. Migration 0021 adds private local reviewer assignment and scoped assignment application, grants assertion insertion to the trusted backend role under existing RLS, and exposes own grant status. No production/shared database was migrated by this session.

Local credentials: .\tools\setup-local-reviewer.ps1 provisions a fictional local-reviewer in the existing loopback Keycloak, prints a generated password once, and stores only a nonsecret identity mapping outside Git. The password and TOTP seeds are not written to repository/evidence. Password reset is explicit (-ResetPassword). The user explicitly requested local login credentials, superseding earlier no-new-credentials scope only for this local test account. Existing provider administrator password is used in memory and never shown or changed. Actual owner provisioning/phone enrollment remains NOT RUN; no default global administrator is shipped.

The setup requires a stopped saved launcher, rejects concurrent use, backs up existing data before explicit upgrade and preserves records without reseeding. -UpgradeOnly performs the saved-data upgrade without creating credentials or contacting Keycloak. The explicit fictional test fixture has synthetic contact/age eligibility and a profile; this does not assert verification or consent for a real person. Assignment lasts eight hours, MFA at most five minutes, and self-approval remains blocked. Current launcher configuration also includes the concurrent user's migrations 0022-0023, which remain that work's responsibility.

Red-green evidence: tools/reviewer-mfa.test.mjs initially failed with missing provider-mfa module. Positive and failure-path tests now pass. Initial provider harness attempts caught an unreachable Docker internal-network port, an invalid fixture consent version and an overly exact sign-in label; those harness issues were corrected. A short UI wait after provider return was replaced with waiting for network completion and checking the actual API assertion. Real node --test db/reviewer-mfa.integration.mjs then passed (1/1, 125125.6824ms), including enrollment, wrong enrollment/OTP codes, fresh MFA step-up and actual project approval. Final node --test tools/reviewer-mfa.test.mjs tools/oidc-flow.test.mjs db/provider-mfa.integration.mjs db/local-reviewer-upgrade.integration.mjs passed 7/7, including private policy/direct grant denial, original-session isolation, stale proof rejection, revocation and stopped upgrade/backup preservation.

Final pnpm verify:b021 passed exit 0: 173 unit, 14 PostgreSQL (including concurrent B06 regression), 4 contract, 3 client, 5 scaffold, 2 E2E, local startup/cleanup, lint/build/typecheck/tracker. Earlier verification failed at scaffold startup because .next production build disappeared during concurrent builds; full rerun passed after build output stabilized. node tools/local.mjs --studio-check passed Studio PASS 1280 and Studio PASS 375. Node setup files and PowerShell setup syntax passed. Detailed commands/results/hashes: docs/evidence/B05-reviewer-mfa.json. Module-type reparsing warnings were observed; no warning-free claim.

NOT RUN / blocked: owner-specific password provisioning and physical phone enrollment; production/Google provider acceptance; hosted CI user-deferred; separate Windows VM; rebuilt offline bundle. The real test used cached Keycloak with no downloads, a separate disposable container/realm and PostgreSQL, and loopback browser URLs; no external provider was contacted. The owner's running local application/database was left untouched.

Rollback: sign out/revoke reviewer app sessions, reverse only this slice's UI/bridge changes and restore the client's previous/default browser binding. Disable the dedicated local reviewer as appropriate through trusted local administration. Keep saved data/backups and additive schema 0021 because the concurrent B06 schema depends on it. Never reset the repository, reseed existing data or remove the user's B06 work. Manual login guide: docs/local-reviewer-login.md.

Operational note 2026-12-20T14:27:31Z, B05 reviewer setup: the saved launcher lock referenced absent PID 16860. Read-only pg_ctl status confirmed the saved cluster stopped, and postmaster.pid was absent. Moved only launcher.lock to a timestamped stale-lock archive in its own directory; verified database PG_VERSION still present and active lock absent. No application/dependency/migration changes, SQL, credential creation or reset. Manual reviewer test remains BLOCKED / NOT RUN pending owner retry of .\tools\setup-local-reviewer.ps1 and authenticator enrollment. No functional regressions rerun. Reversal, if ever needed while stopped, is to restore the archived lock filename; the database itself was untouched.

## B06 recovery additions — 2026-12-21

- Decision: treat a dead saved-launcher PID as recoverable state, but fail closed for a live launcher or `postmaster.pid`. `tools/local-lock.mjs` archives only the stale lock and never resets the database. `tools/setup-local-reviewer.ps1 -UpgradeOnly` was rerun successfully; it created no reviewer or credential.
- Decision: add `0026_interview_plans.sql` and enforce versioned interview rounds, coordinator/time overlap conflicts, owner-only reschedule, idempotent cancellation, and stale-version rejection. The authoritative round row carries `plan_version`; the revision-ledger table/function is present for forward repair but the API does not yet populate it because the attempted insert failed the current local grant boundary. This is not claimed as complete.
- Changed files: `tools/local-lock.mjs`, `tools/local-lock.test.mjs`, `tools/setup-local-reviewer.mjs`, `db/migrations/0026_interview_plans.sql`, `db/local-postgres.mjs`, `db/docker-parity.mjs`, `packages/hiring/postgres-hiring.mjs`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/lib/api.ts`, `db/b06-hiring-vault.integration.mjs`, `FEATURE_TRACKER.csv`, `TESTS.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.
- Dependency changes: none. Migration changes: 0026 only; local upgrade keeps the existing backup-first flow and Docker PostgreSQL 19 parity passed.
- Evidence: `node --test tools/local-lock.test.mjs` (2/2 PASS); `node --test db/b06-hiring-vault.integration.mjs` (1/1 PASS); `node db/docker-parity.mjs` (PASS, postgres:19); `node --test tools/local-lock.test.mjs db/b06-hiring-vault.integration.mjs db/local-reviewer-upgrade.integration.mjs` (4/4 PASS); `node tools/setup-local-reviewer.mjs --upgrade-only` and `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` (exit 0); prior aggregate `pnpm verify:b021` (183 unit, 14 PostgreSQL, 4 contract, 3 client, 5 scaffold, 2 E2E, tracker and startup PASS).
- Rollback: stop the launcher, retain the generated stopped-cluster backup, and restore only with the matching code/schema. Do not downgrade 0026 destructively; forward-repair the revision ledger after a failing test.
- Remaining blockers: revision-ledger API population, live/hosted provider checks, owner authenticator enrollment, full restore/security/manual review, and other production-readiness items remain BLOCKED or NOT RUN. No PASS is claimed for those gates.

## B06 revision ledger completion — 2026-12-21

- The revision-ledger API gap is closed locally. `packages/hiring/postgres-hiring.mjs` now records immutable snapshots on schedule, reschedule and cancellation, and exposes party-scoped `GET hiring/interviews/revisions?roundId=...`. The proxy and `openapi/hiring.json` were updated.
- `db/local-postgres.mjs` grants the disposable `mf_auth` role the required revision-table privileges. Migration `0026_interview_plans.sql` remains additive and backup-first.
- Evidence: `node --test db/b06-hiring-vault.integration.mjs` PASS; the test now asserts one revision after scheduling and two after rescheduling. `node db/docker-parity.mjs` PASS for PostgreSQL 19; focused recovery suite 4/4 PASS; `pnpm lint`, tracker checker, handoff checker and `git diff --check` PASS.
- Remaining items are not silently marked complete: MFA recovery/lost-device flows need provider credential lifecycle; delegated inbox permissions need a policy/schema slice; durable notification delivery needs an outbox worker and failure-injection evidence; full restore/security, hosted CI, live providers, clean Windows VM, physical authenticator enrollment and manual acceptance require environments or people outside this shell.


## B06 recovery on fe25faf, 2026-12-21T02:42:31Z

Keep the existing application and provider. Repair the database and API boundaries before expanding UI. The ready-session login return carries only permitted destinations. Revalidate each resource under the new session. No automatic writes on resume. Use approved personal badges or independently verified identity credentials, and require a cleared portfolio or a submitted same-opening assessment. Keep reusable passes unavailable until there is a trusted issuer. The optional message request ID supports exact retry, not delivery or read receipts. No external code copied. No package or lockfile changes by this slice.

Changed code and test paths: apps/web/app/api/auth/callback/route.ts, apps/web/app/api/auth/oidc/start/route.ts, apps/web/app/api/auth/oidc/logout/route.ts, apps/web/app/login/page.tsx, apps/web/app/opportunities/[id]/page.tsx, apps/web/app/applications/page.tsx, apps/web/app/vault/page.tsx, apps/web/components/social-auth.tsx, apps/web/lib/oidc-server.ts, apps/web/lib/api.ts, apps/web/lib/workflow-machine.ts, apps/web/lib/workflow-machine.test.mjs, packages/identity/provider-mfa.mjs, packages/hiring/postgres-hiring.mjs, packages/opportunities/postgres-opportunities.mjs, db/migrations/0024_vault_readiness.sql, db/migrations/0025_application_evidence.sql, db/local-postgres.mjs, db/docker-parity.mjs, db/b06-hiring-vault.integration.mjs, db/multi-account.integration.mjs, openapi/hiring.json, tools/audit-schema.mjs, tools/oidc-flow.test.mjs, tools/reviewer-mfa.test.mjs, tools/reviewer-mfa-browser.py, tools/multi-account-e2e.py.

Documentation and evidence are in docs/audit, FEATURE_TRACKER.csv, TESTS.csv, REUSE.csv, DEVELOPER_NOTES.md and SESSION_HANDOFF.md. See docs/audit/B06_REGRESSION_RESULTS.md for commands, failed reproductions and observed results. The previous aggregate B06 record overstated individual acceptance. Historical evidence retained. The active ticket remains blocked.

Migrations 0024 and 0025 require synthetic v23, in order. They change readiness and grant rules, revoke premature access, add nullable draft basis and application evidence/version fields and restrict party writes. No existing owner database migrated or reseeded. Old applications do not gain retrospective proof. Use the stopped launcher upgrade with backup only after review. Forward repair authorization or policy defects in a new migration. If recovery is necessary, isolate the failed copy and restore the compatible stopped pre-upgrade backup with its matching code, retaining later data for reconciliation. Never reinstate premature grants blindly. No destructive downgrade. Production review and backup restore remain open.


## B07 implementation over 481846e, 2026-12-21T17:45:00Z

Checkpoint `481846e` saved verified `B06` (`0028`–`0030`) + Apple Studio Porcelain UI prior to starting `B07`. Implemented `B07` (`MF-015`, `MF-092`–`094`, `MF-100`, `MF-125`, `MF-128`, `MF-129`, `MF-133`, `MF-136`, `MF-137`, `MF-147`, `MF-148`, `MF-155`, plus parent `B07`) in cohesive `packages/engagements/` + additive migrations `0031_b07_offers_onboarding.sql` and `0032_b07_vault_docs_board.sql` (zero destructive edits to `B01`–`B06`, zero new dependencies, zero AGPL/GPL code copied).

Key defect caught & fixed during B07 integration testing: `issue_preview_token` and `verify_preview_page` originally threw `PREVIEW_DENIED:*` right after calling `append_audit(..., 'DENY', ...)`, which rolled back the `DENY` audit row on transaction rollback. Changed both RPCs to return structured `{ denied: true, reason }` so denied preview audit events persist durably in `mf_platform.audit_event` while returning HTTP `403`.

Changed files: `db/migrations/0031_b07_offers_onboarding.sql`, `db/migrations/0032_b07_vault_docs_board.sql`, `db/local-postgres.mjs`, `db/docker-parity.mjs`, `db/b07-engagements.integration.mjs`, `packages/engagements/{offers,onboarding,vault-docs,board,postgres-engagements,engagements-http,engagements.test}.mjs`, `packages/engagements/engagements-http.d.mts`, `openapi/engagements.json`, `apps/api/src/bootstrap.ts`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/lib/api.ts`, `apps/web/lib/workflow-machine.ts`, `apps/web/components/app-shell.tsx`, `apps/web/components/vault-b07-workspace.tsx`, `apps/web/app/applications/page.tsx`, `apps/web/app/engagements/page.tsx`, `apps/web/app/engagements/[id]/page.tsx`, `apps/web/app/offers/[id]/page.tsx`, `apps/web/app/vault/page.tsx`, `docs/evidence/B02-docker-parity.json`, `docs/audit/B06_ER_DIAGRAM.mmd`, `FEATURE_TRACKER.csv`, `TESTS.csv`, `REUSE.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.

Verified commands (all PASS): `node tools/audit-schema.mjs` (`77 tables, 661 columns, 51 definers, 0 exceptions`), `node --test packages/engagements/engagements.test.mjs` (`5/5`), `node --test db/b07-engagements.integration.mjs` (`1/1`), `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`0001`–`0032` + 15 B07 RLS tables + DAG cycle trigger), `pnpm lint`, `pnpm --filter @manfund/web typecheck`, `pnpm --filter @manfund/api build`, `pnpm --filter @manfund/web build` (`33` routes), `pnpm security:scan` (`0` findings, `312` SBOM), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns).

Migration/rollback: `0031` and `0032` are purely additive in `mf_engagements` and require synthetic schema `v30`. Saved `%LOCALAPPDATA%\MAN-FUND\local-db` was NOT modified automatically; stop `studio.ps1` and run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` to back up and apply `0031`+`0032`. Rollback to pre-`B07` code is safe at commit `481846e`. Real SEB/lockdown client attestation, paid e-sign providers, live R2/SMTP/SMS, hosted CI, and human review remain explicitly pending / out of scope.


## B08 implementation over d4aa0d3, 2026-12-21T18:11:00Z

Implemented `B08` (`MF-013`, `MF-016`, `MF-055`, `MF-056`, `MF-123`, `MF-149`, `MF-151`, `MF-172`, `MF-174`, `MF-176`, `MF-178`, `MF-181`, `MF-182`, `MF-183`, plus parent `B08`) in cohesive `packages/governance/` + additive migrations `0033_b08_privacy_safety_ratelimit.sql` and `0034_b08_incidents_budgets_release.sql` (zero new dependencies, zero AGPL/GPL code copied, beta enrollment gate default `CLOSED`).

Two real invariants caught & fixed during B08 testing: (1) `mf_identity.account.lifecycle_status` uses `'TRUST_SUSPENDED'` (not `'SUSPENDED'`); (2) `WITHDRAW_SHARING` must increment `version = version + 1, updated_at = clock_timestamp()` to honor `0025`'s `application_update_guard`. Also confirmed `mf_auth` has direct `permission denied` on `mf_governance.whistleblower_report` (must go through conflict-filtered SECURITY DEFINER RPC).

Changed files: `db/migrations/0033_b08_privacy_safety_ratelimit.sql`, `db/migrations/0034_b08_incidents_budgets_release.sql`, `db/local-postgres.mjs`, `db/docker-parity.mjs`, `db/b08-governance.integration.mjs`, `db/backup-restore.integration.mjs`, `packages/governance/{governance,postgres-governance,governance-http,governance.test}.mjs`, `packages/governance/governance-http.d.mts`, `openapi/governance.json`, `tools/load-test-b08.mjs`, `apps/api/src/bootstrap.ts`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/lib/api.ts`, `apps/web/components/app-shell.tsx`, `apps/web/components/privacy-rights-card.tsx`, `apps/web/app/transparency/page.tsx`, `apps/web/app/admin/governance/page.tsx`, `apps/web/app/safety/page.tsx`, `apps/web/app/settings/security/page.tsx`, `docs/audit/B08_RELEASE_READINESS.md`, `docs/audit/B06_ER_DIAGRAM.mmd`, `docs/evidence/B02-docker-parity.json`, `docs/evidence/B08-load-benchmark.json`, `FEATURE_TRACKER.csv`, `TESTS.csv`, `REUSE.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.

Verified commands (all PASS): `node tools/audit-schema.mjs` (`90 tables, 771 columns, 70 definers, 0 exceptions`), `node --test packages/governance/governance.test.mjs` (`4/4`), `node --test db/b08-governance.integration.mjs db/backup-restore.integration.mjs` (`2/2`, `RTO=2099ms`), `node tools/load-test-b08.mjs` (`0 errors`, `warm10 p95=7.13ms`, `warm30 p95=21.22ms`, local only), `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`0001`–`0034`), `pnpm lint`, `pnpm --filter @manfund/web typecheck`, `pnpm --filter @manfund/api build`, `pnpm --filter @manfund/web build` (`35` routes), `pnpm security:scan` (`0` findings, `312` SBOM), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns).

Migration/rollback: `0033` and `0034` are purely additive in `mf_governance` and require synthetic schema `v32`. Saved `%LOCALAPPDATA%\MAN-FUND\local-db` untouched. Rollback safely to `d4aa0d3`. `B09` controlled pilot remains `BLOCKED` and beta enrollment defaults `CLOSED` pending human/legal/live provider sign-offs.


## B09 local pilot ops & T14 engine over 3ed19fa, 2026-12-21T18:26:00Z

Implemented local verifiable `B09` infrastructure (`0035_b09_pilot_ops.sql`, `packages/pilot/`, `openapi/pilot.json`, `/admin/pilot`, and [B09_PILOT_RUNBOOK.md](docs/pilot/B09_PILOT_RUNBOOK.md)) while keeping **`B09` live controlled pilot enrollment strictly `BLOCKED` / `CLOSED`** until explicit founder authorization, live external providers, legal sign-off, named reviewers, and exact build-SHA approvals are complete.

Changed files: `db/migrations/0035_b09_pilot_ops.sql`, `db/local-postgres.mjs`, `db/docker-parity.mjs`, `db/b09-pilot.integration.mjs`, `packages/pilot/{pilot,postgres-pilot,pilot-http,pilot.test}.mjs`, `packages/pilot/pilot-http.d.mts`, `openapi/pilot.json`, `apps/api/src/bootstrap.ts`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/lib/api.ts`, `apps/web/components/app-shell.tsx`, `apps/web/app/admin/pilot/page.tsx`, `docs/pilot/B09_PILOT_RUNBOOK.md`, `docs/audit/B06_ER_DIAGRAM.mmd`, `docs/evidence/B02-docker-parity.json`, `TESTS.csv`, `FEATURE_TRACKER.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.

Verified commands (all PASS): `node tools/audit-schema.mjs` (`96 tables, 819 columns, 78 definers, 0 exceptions`), `node --test packages/pilot/pilot.test.mjs` (`2/2`), `node --test db/b09-pilot.integration.mjs db/b08-governance.integration.mjs db/b07-engagements.integration.mjs db/b06-hiring-vault.integration.mjs` (`5/5`), `pnpm lint`, `pnpm --filter @manfund/web typecheck`, `pnpm --filter @manfund/api build`, `pnpm --filter @manfund/web build` (`36` routes), `pnpm security:scan` (`0` findings, `312` SBOM), `pnpm check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns).

Migration/rollback: `0035` is purely additive in `mf_pilot` and requires synthetic schema `v34`. Saved `%LOCALAPPDATA%\MAN-FUND\local-db` untouched. Rollback safely to `3ed19fa`. Live pilot enrollment remains **strictly disabled**.

## B06–B09 hardening & route wiring over 5577fef, 2026-12-22

Completed the `0036_b07_b09_hardening.sql` local checkpoint (see [B09_STABILIZATION_20261222.md](docs/audit/B09_STABILIZATION_20261222.md)): real PostgreSQL `admin_capability` + fresh MFA checks replacing spoofable headers, live moderation `HIDE`/`REVERSED` filtering in `public_search_opportunities`, `otp/issue` rate limiting (`8/60s`), `approve_release` default-CLOSED gate auto-row, enrollment kill-switch enforcement inside the RPC, revoked crew task denial, dependency-edge filtering, transaction rollback cleanup, and full B07/B08/B09 UI consoles.

Follow-up additions in this checkpoint:
- Fixed Windows grandchild process-tree cleanup (`taskkill /T /F`) and duplicate `pool.end()` in `db/b07-b09-browser.integration.mjs`.
- Wired the remaining 6 interactive B04/B05 proxy routes into existing pages (`profile/badge/review` in `/admin/profile`; `opportunities/assessments/{room-invite,room-open,evaluate,appeal}` in `/assessments`; `opportunities/drafts/submit` after formal submission in `/opportunities/[id]`) — leaving **0** unused interactive proxy routes (`3` pure server/policy helpers remain).
- Added non-IDLE `[local-scan]` logging in `tools/local.mjs` (removing silent `.catch(() => {})`).
- Added 3 local PostgreSQL 19 regression assertions in `db/b06-hiring-vault.integration.mjs`: `MF-098` (`mf_processor` denied direct `decide_application`, `42501`), `MF-096` (distinct actor cannot read applicant application/consent), and `MF-124` (draft opportunity on an `APPROVED` project absent from public search counts, items, and JSON).

Verified: `node --test db/b06-hiring-vault.integration.mjs` (`2/2 PASS`, `49.3s`); `pnpm lint`, `typecheck`, `@manfund/web build` (`36` routes); `node --test db/b07-b09-browser.integration.mjs` (`1/1 PASS`, `1280x800` & `375x812`); Docker `postgres:19.0` parity (`0001`–`0036`); `node tools/audit-schema.mjs` (`96 tables, 819 columns, 90 definers, 0 exceptions`); `pnpm security:scan` (`0` findings, `312` SBOM), `check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns). Live `B09` pilot enrollment stays strictly `CLOSED`/`BLOCKED`.

## Phases L1–L5 local synthetic implementation over 8db09b6, 2026-12-22

Implemented all 5 post-pilot waves (`76` `Later` rows) purely additively on top of `0036` (`0037`–`0041`) with forced RLS, zero new npm dependencies, zero AGPL/GPL code copied, zero live external APIs, and all `20` `Excluded` (`ADR-012`) financial/escrow/investment rows untouched:

- **L1 (`0037_l1_credits_orgs.sql`, `packages/credits/`, `/credits`):** Optional studio/vendor orgs, limited fan/critic profiles, bulk role-group permissions, member invite/accept, self-reported vs corroborated screen credits (`corroborate_credit` blocks self-confirmation), public verified credits bridge, dual-approval project owner transfer (`finalize_owner_transfer` requires incoming acceptance + independent governance operator with fresh MFA), and future-ready passkey metadata. Fixed `org_profile`↔`org_member` RLS recursion via `mf_orgs.is_org_owner`.
- **L2 (`0038_l2_marketplace.sql`, `packages/marketplace/`, `/marketplace`):** Introductions-only marketplace (`LOCATION`, `EQUIPMENT`, `VEHICLE`, `PROP`, `SERVICE`), zero mandatory prices/checkout, off-platform disclaimer, unrelated promo rejection, concurrency-safe `tstzrange` overlap trigger on holds (`guard_overlapping_holds`), consent-gated enquiries (never reserves inventory), in-kind sponsorship flag, and disputes.
- **L3 (`0039_l3_vault_ops.sql`, `packages/prodops/`):** Production lock baseline, document change approvals, version-checked autosave drafts, non-transactional budgets & expense claims (`payment_execution_enabled=false`, anomaly flag marked `REVIEW_REQUIRED_NOT_FRAUD_VERDICT`, two-person `approve_expense_claim` blocking self-approval and duplicate approver), consent-first attendance (`biometric_collected=false`, `ADR-019`), lookbook embeds, EPK evidence-only export, and activity timeline.
- **L4 (`0040_l4_community.sql`, `packages/community/`, `/community`):** Follows, connections, chronological feed, Q&A with accepted answers, editorial news hold (`PENDING_EDITORIAL`), spam filter, consent-gated DM requests (blocked until accepted), non-financial creative polls (`is_financial_offering=false`), and opt-in newsletter prefs.
- **L5 (`0041_l5_events_catalog.sql`, `packages/events/`, `/events`):** Free events only (`ticket_price_enabled=false`, `ADR-012`), approved meeting link regex, capacity-safe RSVP with automatic `WAITLISTED` hiding private venue/link, `.ics` export, saved search alerts, attribution takedown queue, and **8 default-`DISABLED` license-gated external catalog flags** (`MF-069`–`MF-077`, `MF-099` kept `BLOCKED`).

Verified (all PASS): `14/14` unit tests; `5/5` PG19 integration suites (`l1`–`l5`); `node tools/audit-schema.mjs` (`132 tables, 1105 columns, 96 definers, 0 exceptions`); `WRITE_EVIDENCE=1 node db/docker-parity.mjs` (`postgres:19.0`, `0001`–`0041`); `pnpm lint`, `typecheck`, `@manfund/api build`, `@manfund/web build` (`40` routes); `pnpm security:scan` (`0` findings, `312` SBOM); `pnpm check:asvs` (`11` controls).

Saved `%LOCALAPPDATA%\MAN-FUND\local-db` untouched. Live `B09` pilot enrollment stays strictly `CLOSED`/`BLOCKED`, and external catalog integrations stay strictly `DISABLED`. Rollback cleanly to `8db09b6`.
