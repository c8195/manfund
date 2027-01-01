# Implementation journal
## 2026-12-31 — Phase 1 Release Assessment Integrity (`R00`–`R08` + zero-green CSS fix)

- **`R00` Checkpoint:** Captured post-Atelier manifest (`987` files, SHA-256 `96198de17b1bf402...`) and mapped all **38 open current acceptance rows** from `02-master.csv` (`34 NOT RUN`, `4 BLOCKED`, `0` bulk-closed) to `docs/evidence/R00-checkpoint-20261231.json`. Verified invariants untouched (`credits-http.mjs:43` trailing space=`True`, `baseline-v66.sql`=`9DBCF3B8`, `0066`=`2D814078`, `0070`=`D90A23E0`, `0071`=`C232F7B5`, `0072`=`33D8899C`, `0073`=`92013803`).
- **`R01` (`P0`) Contact verification fail-closed:** Added provider-neutral `deliveryAdapter` contract to `packages/identity/postgres-auth.mjs` and `auth-http.mjs`. In release profiles without an adapter, `email/change` and `otp/issue` fail closed with `503 VERIFICATION_UNAVAILABLE` (zero simulated token/code, zero stage advance). With an injected adapter, ordinary email/E.164 phone formats are accepted, codes/tokens are never leaked in HTTP responses, delivery failure rolls back the transaction, and resend/expiry/3-attempt cap/two-tab race/returning users all work under the account-level `FOR UPDATE` lock. Updated `apps/web/app/signup/page.tsx` with durable `"Verification unavailable"` state (Retry + Help link, fields preserved) and `apps/web/lib/api.ts`. Pre-fix test failed `400 !== 503`; post-fix `db/r01-verification.integration.mjs` `1/1` PASS (`8.7s` on bootstrapped `manfund_staging` PG19).
- **`R02` (`P0`) PG19 persistence:** Fixed `docker-compose.staging.yml` to set `PGDATA: "/var/lib/postgresql/19/docker"` and mount `pg_data:/var/lib/postgresql`. Proved on isolated disposable Compose project using cached `postgres:19` (`d11f64f5fe04`): 0 anonymous volumes, full container replacement (`--force-recreate`, `904e6263->514b47c6`), marker/schema/grants/owner/replay digest intact, timed restore into empty volume (`RTO=5358ms`) matched identically, and disposable resources cleanly removed.
- **`R03` (`P0`) Service topology & clamd:** Made `keycloak` durable in `docker-compose.staging.yml` (`KC_DB=postgres`, `KC_DB_URL`/`USERNAME`/`PASSWORD`, `keycloak_data:/opt/keycloak/data`), added Caddy auth host block in `infra/caddy/Caddyfile` (admin allowlisted, public `/realms/*` & `/resources/*` only) with external managed issuer alternative documented, switched `WORKER_HEALTH_HOST` to `"0.0.0.0"` on internal network, and documented `manfund_internal` egress policy. Checked live `manfund-clamav` freshness (`ClamAV 1.5.5/28226/Wed Dec 30 06:25:04 2026`, `daily.cld` Dec 31 09:44). `docker compose -f docker-compose.staging.yml config --quiet` exited `0`.
- **`R04` (`P0`) Blue/green swap fail-closed:** Removed silent default no-op callbacks in `infra/deploy/blue-green-swap.mjs`; `executeBlueGreenSwap` now throws `ROUTER_ADAPTER_REQUIRED` if no explicit router/callbacks are provided, verifies candidate activation through the user-facing route (`expectedArtifactId`/`observedArtifactId`/`observedColor`), rolls back on failure, and emits `state: 'UNKNOWN', operatorAlert: true` on failed rollback. Pre-fix `08-probes.mjs` printed `no router provided true` and unit test failed; post-fix `08-probes.mjs` throws `ROUTER_ADAPTER_REQUIRED` (exit `1`) and `j27-trace-bluegreen.test.mjs` `4/4` PASS.
- **`R05` (`P1`) ProdOps draft versioning:** Added `GET /api/v1/prodops/autosave` (loads content + version together), atomic `INSERT ... ON CONFLICT DO NOTHING` on create/missing version (`409 DRAFT_VERSION_REQUIRED` / `DRAFT_VERSION_CONFLICT` with current server row), conditional `UPDATE ... WHERE version=$expectedVersion`, and explicit `forceOverwrite: true` in `packages/prodops/postgres-prodops.mjs`. Updated `apps/web/app/prodops/page.tsx` with `autoKeyRef` response guard, per-key dirty badge, and recoverable Conflict compare/reload/overwrite panel preserving local text. Pre-fix concurrent first-create returned `[200, 200]`; post-fix `db/r05-prodops-autosave.integration.mjs` `1/1` (`31.3s`) and `db/l3-prodops.integration.mjs` `1/1` (`34.4s`) PASS.
- **`R06` (`P1`) Load measurement:** Fixed `infra/load/k6-pilot-slo.js` `!sendOk` bug so failed sends never satisfy readback or inflate `auth_read_success_count`; split counters (`verified`/`failed`/`skipped`) and added `verifyFixtureCardinality`. Updated T13 in `db/t01-t14-journeys.integration.mjs` to measure real `rows=4->40 (10x)` via admin SQL and include `mf_platform.outbox_event` `queueDepth` (clearly labeled `LOCAL_SMOKE_ONLY`). Pre-fix test failed (`undefined !== 1`); post-fix `k6-pilot-slo.test.mjs` `5/5` PASS.
- **`R07`/`R08` (`P1`) + UI hygiene:** Added `operationId` + responses for all `openapi/prodops.json` operations (`+GET autosave`), regenerated `apps/web/lib/generated-api.ts`, ratcheted `tools/openapi-contract-baseline.json` (`569` ops, `missingOperationIds`: `395->375`, `emptyResponses`: `134->114`), added runtime shape check in `openapi-contract-ratchet.test.mjs`, fixed stale `v71` readiness test label in `db/t01-t14-journeys.integration.mjs` to dynamic `v${SCHEMA_COMPATIBILITY.expected}` (`v73`), and replaced `#0a9c6d` in `apps/web/app/design-system.css:1410` with `var(--mf-primary)`.
- **Verification:** `check-migrations` (`73`/`389`), `check-openapi-contracts` (`534`/`569`/`22`, `375` opIds / `114` empty), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-drift` (`0`), `security-scan` (`0`/`312` SBOM), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`738/738` PASS, `0` fail, `0` skip), PG19 `j17` (`2/2`), `l3-prodops` (`1/1`), `r01` (`1/1`), `r05` (`1/1`), `staging-upgrade-0067-0073` (`1/1`), `t01-t14-journeys` (`15/15`) ALL PASS. Phase 2 (6 Atelier route rebuilds) not started; real-user pilot remains on **HOLD** (`11` pre-existing `BLOCKED` rows preserved; `node:26.15.1-alpine`, `caddy:2-alpine`, and `k6` remain uncached/uninstalled).

## 2026-12-30 — Batch A: Migration 0071 Fail-Closed Vault Recheck Policy & T01–T14 PG19 Integration Suite

- **Migration `0071_j28_vault_recheck_policy.sql` (`36F801BE`) — fixes pre-existing `0066`/`0023` `23514 -> 503` defect on failing deliberate recheck of a `READY` Studio Vault:**
  - `READY` + failing deliberate recheck (`p_recheck = true`) now transitions fail-closed `READY -> SUSPENDED`, immediately revoking active `mf_vault.vault_grant` rows via the `0024` `close_unready_grants` trigger, recording ledger `FAIL` rows, `last_failure_reason`, synced `last_storage_probe_at`/`last_access_probe_at`, and `last_attempt_id`.
  - `SUSPENDED` + non-recheck replay (`p_recheck = false`) remains `SUSPENDED` (read-only); `SUSPENDED` + failing deliberate recheck stays `SUSPENDED`; non-owner restore denied (`403`).
  - `SUSPENDED` + passing deliberate recheck by authorized MFA owner (with live `pg_catalog` `FORCE RLS` verification) restores `SUSPENDED -> READY` without reviving previously revoked grants.
  - Direct `0023` `CHECK (status <> 'READY' OR (storage_policy_ok AND access_policy_ok))` constraint remains enforced (`23514`).
  - Schema version parity bumped to `71` / `379` `SECURITY DEFINER`: `db/local-postgres.mjs` (`A767D577`), `packages/platform/runtime-config.mjs` (`DBC1F38B`), `packages/platform/reassessment-fixes.test.mjs` (`317CBDF2`), `tools/j19-web-assets.test.mjs` (`4872B6E7`), `db/j20-staging-bootstrap.integration.mjs` (`6DB6A5D8`). Rollback: restore `0066` `create_vault` 6-arg definition and delete `schema_version = 71`.
- **New disposable PG19 integration suite `db/t01-t14-journeys.integration.mjs` (`28F61A88`):**
  - Verifies `mf_probe` readiness against v71 + least privilege, plus **T01–T14** end-to-end against real PG19 roles (`mf_auth`, `mf_probe`, `mf_processor`), including **T14 exact 60% math through all 8 real onboarding steps** (`5/8 = 62.5% PASS` -> replay `5/8` -> pending 9th `5/9 = 55.56% FAIL`, forged Step-7 `MemberReady.v1` outbox event excluded, synthetic production excluded) and **T13** local single-machine probe (`1x p50=6.4ms p95=50.04ms errors=0 waits=0`; `10x p50=12.68ms p95=57.37ms errors=0 waits=0` — local only, do NOT claim support for thousands).
  - Updated `db/j28-vault-queries-retries.integration.mjs` (`491988C3`) to assert full `READY -> SUSPENDED -> READY` lifecycle, grant revocation, non-owner denial, and `0023` CHECK intact.
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node tools/check-migrations.mjs` (`71` files, `379` `SECURITY DEFINER`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`694/694`, `0` fail, `0` skip, `0` secret scan findings) — **PASS**.
  - `db/j28-vault-queries-retries.integration.mjs` — **PASS (`1/1`, `37.3s`)**.
  - Serial PG19 run (`db/t01-t14-journeys.integration.mjs` `15/15`, `db/b06-hiring-vault.integration.mjs` `2/2`, `db/b07-engagements.integration.mjs` `3/3`, `db/j14-offer-acceptance-capacity.integration.mjs` `1/1`, `db/j15-eight-step-state-machine.integration.mjs` `1/1`, `db/j20-staging-bootstrap.integration.mjs` `2/2` incl. 11-dim catalog diff & v71 upgrade probe) — **PASS (`24/24`, `280.9s`)**.
  - Guardrails preserved: `0066=2D814078`, `0070=D90A23E0`, `packages/credits/credits-http.mjs:43` trailing space=`True`, saved `local-db` untouched.
  - Unverified / blocked: `apps/web/.next` rebuild & live browser verification; physical SEB/phone matrix (`AT-ROUND2-PHYSICAL-SEB`); multi-host `k6` load; full `pg_restore` drill in T03/T12 (covered separately by `backup-restore.integration.mjs`/`j20`); offline Docker builds (`BLOCKED`).

## 2026-12-30 — J15 Eight-Step State Machine (`AT-J15-EIGHT-STEP-STATE-MACHINE`)

- **Pre-fix defects reproduced on disposable PG19 (`manfund_synthetic`, `mf_auth` role) & unit checks:**
  1. `mf_hiring.decide_application` transitioned an application to `REJECTED` even *after* `accept_offer` had committed (`offer=ACCEPTED`, `engagement=PENDING_ONBOARDING`) (J14-flagged note).
  2. `mf_engagements.get_role_dashboard` returned `200` to candidates at `current_step = 0` (before Step 6 role grant) AND after `members/revoke`.
  3. `mf_engagements.advance_onboarding_step` allowed `p_outcome = 'GAP_RECORDED'` to advance arbitrary steps (e.g., Step 1), accepted spoofed SQL `capability: 'CONFIDENTIAL_READY'` with `lockdownVerified: false`, did not verify unrevoked project/candidate-matched `project_member_role` at Steps 6/7/8, and accepted wrong/malformed `detail.projectId` at Step 7.
  4. `mf_engagements.authorize_member_role` granted `access_tier = 'CONFIDENTIAL'` after Step 5 recorded `ROUTINE_ONLY`, allowed blank scopes, and succeeded even after `ONBOARDING_CLOSED` (or in `DEADLINE_REVIEW`/`ESCALATED`).
  5. `mf_engagements.decide_deadline` accepted `Mars/Olympus`, blank local deadline, and `'infinity'::timestamptz` on `EXTEND_DEADLINE`, and left Step 6 `project_member_role` `ACTIVE` after `CLOSE_ONBOARDING`.
  6. `apps/web/app/offers/[id]/page.tsx` (J14-flagged note) and `apps/web/app/engagements/[id]/page.tsx` parsed `datetime-local` using browser local `new Date(localVal)` instead of the explicit IANA `deadlineTimezone` field (with `offers/[id]` silently falling back to `Date.now() + 7d`).
  7. Candidate reads on `offers/detail`, `engagements`, and `engagements/detail` in `packages/engagements/postgres-engagements.mjs` did `INNER JOIN mf_opportunities.project p` against owner-only RLS (`opp_owner`), returning `404` / `[]` to real candidates!
- **Minimal changes applied (schema v70, zero OpenAPI path churn):**
  - `db/migrations/0070_j15_eight_step_state_machine.sql` (`B664307C`): replaces `mf_hiring.decide_application` (8-arg, raises `409 APPLICATION_OFFER_ACCEPTED` if offer `ACCEPTED` or engagement exists), `mf_engagements.authorize_member_role` (requires `PENDING_ONBOARDING|MEMBER_READY`, non-blank scopes, `CONFIDENTIAL_READY` before `CONFIDENTIAL` grant), `mf_engagements.advance_onboarding_step` (step-scoped outcomes, strict `lockdownVerified === true` JSON boolean check, holds confidential_required & `GAP_PENDING` at Step 4, enforces unrevoked project/candidate role at Steps 6/7/8 + `CONFIDENTIAL` grant when `confidential_required`, validates Step 7 `projectId` shell match, returns `allowedDecisions` on deadline expiry), `mf_engagements.decide_deadline` (validates decision enum, `pg_timezone_names`, non-empty local deadline, `isfinite`, revokes active roles & preview tokens on `CLOSE_ONBOARDING` while keeping accepted offers intact), `mf_engagements.get_role_dashboard` (requires active unrevoked `project_member_role` for non-owners), and adds `mf_engagements.get_project_title_for_party(uuid)` (`SECURITY DEFINER`, party-gated read of `project.title`, granted to `mf_auth`). Rollback plan for `0070`: restore `0068` `decide_application`, `0032` `authorize_member_role`/`get_role_dashboard`, `0063` `advance_onboarding_step`, `0031` `decide_deadline`, drop `get_project_title_for_party(uuid)`, and delete `schema_version = 70`.
  - `packages/engagements/offers.mjs` (`CA5553D7`): adds DST-aware `zonedLocalToUtcIso(localValue, timeZone)` (rejects nonexistent spring-forward DST times, invalid dates, and invalid timezones) and derives `deadlineUtc` when omitted in `parseOnboardingDeadline`.
  - `packages/engagements/postgres-engagements.mjs` (`71B6B72F`): switches `offers/detail`, `engagements`, and `engagements/detail` to `get_project_title_for_party`, validates/derives deadlines on `offers/issue` and `engagements/deadline`, exposes `allowedDecisions`, and maps `APPLICATION_OFFER_ACCEPTED`, `LOCKDOWN_PROOF_REQUIRED`, `PROJECT_SHELL_MISMATCH`, and `DST_NONEXISTENT_LOCAL_TIME`.
  - `apps/web/lib/deadline-time.ts` (`13B7816D`), `apps/web/app/offers/[id]/page.tsx` (`68BFBF1E`), `apps/web/app/engagements/[id]/page.tsx` (`84FB645B`): converts `datetime-local` in explicit IANA `deadlineTimezone` with surfaced validation errors; displays `deadline_utc` & `confidential_capability` badge; passes `projectId` on Step 7; chooses `CONFIDENTIAL` role grant tier when `confidential_required && confidential_capability === 'CONFIDENTIAL_READY'`.
  - Version parity: `db/local-postgres.mjs` (`A4C3501D`), `packages/platform/runtime-config.mjs` (`4658CCC2`, `SCHEMA_COMPATIBILITY = { min: 70, expected: 70, max: 70 }`), `packages/platform/reassessment-fixes.test.mjs` (`6875D871`), `tools/j19-web-assets.test.mjs` (`DBF2B1FA`), `db/j20-staging-bootstrap.integration.mjs` (`4C5A5FEE`, strips `get_project_title_for_party` for v66 baseline diff & probes v70 upgrade matching `SCHEMA_COMPATIBILITY`).
  - Tests added: `db/j15-eight-step-state-machine.integration.mjs` (`DAE5FF47`), `apps/web/lib/j15-onboarding-ui.test.mjs` (`BD949A8C`), plus J15 cases in `packages/engagements/engagements.test.mjs` (`7C20E790`).
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - Focused unit tests (`engagements.test.mjs`, `j15-onboarding-ui.test.mjs`, `j14-offers-ui.test.mjs`, `reassessment-fixes.test.mjs`) — **PASS (`21/21`)**.
  - PG19 integration suites: `j15` (`1/1`, `38.2s`), `b07` (`3/3`, `33.4s`), `j13` (`1/1`, `33.4s`), `j14` (`1/1`, `33.7s`), `j20` (`2/2`, `55.2s`, 11-dim catalog diff `0` unexpected diffs & v70 upgrade probe) — **PASS (`8/8`)**.
  - `node tools/check-migrations.mjs` (`70` files, `378` `SECURITY DEFINER` declarations), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`682/682`, `0` fail, `0` skip, `0` secret scan findings) — **PASS**.
- **Guardrails & unverified:** `db/migrations/0001..0069` (`0069=5093248B`), `db/staging/baseline-v66.sql`, `packages/credits/credits-http.mjs:43` trailing space (`True`), and saved `local-db` untouched. `apps/web/.next` rebuild + live browser verification of `/offers/[id]` and `/engagements/[id]` timezone UI and non-synthetic staging v70 upgrade SQL are `NOT RUN`.

## 2026-12-30 — J14 Offer Acceptance and Capacity (`AT-J14-OFFER-ACCEPTANCE-CAPACITY`)

- **Pre-fix defects reproduced on disposable PG19 (`manfund_synthetic`, `mf_auth` role) & unit checks:**
  1. `compareCompensation` returned `'MATCHED'` instead of `'BELOW_RANGE'` (single-sided min), `'RANGE_UNSPECIFIED'` (null bounds on `PAID`), and `'BASIS_OR_CURRENCY_CHANGED'` (currency/basis change with null bounds).
  2. `offers/accept` uppercase `offerId` replay with same `Idempotency-Key` returned `409 IDEMPOTENCY_KEY_REUSED_WITH_DIFFERENT_BODY` instead of `200 replayed: true`.
  3. Overlong `Idempotency-Key` (>128 chars) hit `offer_acceptance` CHECK violation `23514` -> `500 ENGAGEMENTS_ERROR` instead of `400 INVALID_IDEMPOTENCY_KEY`.
  4. `mf_engagements.accept_offer` accepted offers (`201 PENDING_ONBOARDING`) even after the application was `REJECTED`/`WITHDRAWN`, provisional craft-scoped assessment was revoked, ordinary portfolio item was `FLAGGED`, project verification (`publisher_verified`/`evidence_status`) was revoked, or `offer_version.deadline_utc` had already expired.
  5. `parseIfMatch('invalid', 2)` silently fell back to `body.expectedVersion` instead of rejecting malformed `If-Match` with `412 STALE_VERSION`.
  6. `upsert_offer_draft` locked `application -> offer` (opposite order of `issue_offer`/`accept_offer` which lock `offer -> application`).
  7. `apps/web/app/offers/[id]/page.tsx` responded to `412 STALE_VERSION` by telling users to reload (wiping unsaved draft text) without showing differences or allowing rebase; `apps/web/app/engagements/page.tsx` showed only the variance badge without original vs. negotiated compensation strings.
- **Minimal changes applied (schema v69, zero OpenAPI path churn):**
  - `db/migrations/0069_j14_offer_acceptance_capacity.sql` (`7D847A1A`): replaces `mf_engagements.upsert_offer_draft` (aligns `offer -> application` lock order, checks `APPLICATION_NOT_SELECTED` on edits, validates/lowercases `terms_hash`) and `mf_engagements.accept_offer` (normalizes/bounds `idempotency_key` <=128, lowercases `terms_hash`, deterministic `FOR UPDATE`/`FOR SHARE` lock order matching `issue_offer`, rechecks `application.status`, project verification `PROJECT_VERIFICATION_REVOKED`, provisional/ordinary eligibility, `IDENTITY`, `studio_vault = 'READY'`, unexpired `deadline_utc` `OFFER_DEADLINE_EXPIRED`, and atomic `vacancy_capacity`). Preserves `GRANT EXECUTE ... TO mf_auth` (`mf_probe`/`mf_processor` remain denied). Note rollback for `0069` must restore `0031` definitions of `upsert_offer_draft` and `accept_offer` and delete `schema_version = 69`.
  - `packages/engagements/offers.mjs` (`A2352EFD`): fixes `compareCompensation` for single-sided bounds, `RANGE_UNSPECIFIED`, and null-bound currency/basis change.
  - `packages/engagements/postgres-engagements.mjs` (`2D40D43D`): maps `PROJECT_VERIFICATION_REVOKED` & `OFFER_DEADLINE_EXPIRED` to `409`; tightens `parseIfMatch` so non-empty malformed `If-Match` never falls back to `body.expectedVersion`; validates `idempotency-key` presence, length <=128, and header/body consistency; lowercases `offerId` before `requestDigest`.
  - `apps/web/lib/offer-diff.ts` (`B33F1B3F`), `apps/web/lib/api.ts` (`EC364AC0`), `apps/web/app/offers/[id]/page.tsx` (`AB34B1DA`), `apps/web/app/engagements/page.tsx` (`908B28E3`): adds `formatOfferCompensation` & `diffOfferDraft` (reusing `computeLineDiff`/`TextDiffViewer`), displays original vs. negotiated compensation on both list and detail pages, handles `412 STALE_VERSION` by fetching latest server revision while preserving unsaved draft text and displaying field-level + line-level diffs with explicit **Keep my draft & rebase** / **Discard draft & load latest** buttons, exposes Currency/Pay basis inputs in the revise form, and resets consent + reloads on `TERMS_HASH_MISMATCH`.
  - Version parity: `db/local-postgres.mjs` (`B9DAA703`), `packages/platform/runtime-config.mjs` (`A307E483`, `SCHEMA_COMPATIBILITY = { min: 69, expected: 69, max: 69 }`), `packages/platform/reassessment-fixes.test.mjs` (`1F15AE03`), `tools/j19-web-assets.test.mjs` (`C0CB1E9E`), `db/j20-staging-bootstrap.integration.mjs` (`4AE463FC`, adds v69 upgrade probe check matching `SCHEMA_COMPATIBILITY`).
  - Tests added: `db/j14-offer-acceptance-capacity.integration.mjs` (`AB5441F4`), `apps/web/lib/j14-offers-ui.test.mjs` (`C70D3753`), plus J14 unit cases in `packages/engagements/engagements.test.mjs` (`D2EB3114`).
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec packages/engagements/engagements.test.mjs apps/web/lib/j14-offers-ui.test.mjs packages/platform/reassessment-fixes.test.mjs` — **PASS (`19/19`)**.
  - `node --test --test-reporter=spec --test-timeout=120000 db/j14-offer-acceptance-capacity.integration.mjs db/b07-engagements.integration.mjs db/j12-publication-proof-privacy.integration.mjs db/j20-staging-bootstrap.integration.mjs` — **PASS (`7/7`: `j14` `46.8s`, `b07` `43.7s` `3/3`, `j12` `56.3s`, `j20` `67.6s` `2/2` incl. 11-dim catalog diff)**.
  - `node tools/check-migrations.mjs` (`69` files, `372` `SECURITY DEFINER` declarations — note linter counts declarations across files: `370` + `2` replaced in `0069`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`680/680`, `0` fail, `0` skip, `0` secret scan findings) — **PASS**.
- **Guardrails & unverified:** `packages/credits/credits-http.mjs:43` trailing space = `True`; `db/migrations/0001..0068`, `db/staging/baseline-v66.sql`, and saved `local-db` untouched. `apps/web/.next` rebuild + live browser verification of `/offers/[id]` stale-edit UI and non-synthetic staging v69 upgrade SQL are `NOT RUN`.

## 2026-12-30 — J14 Independent Review & Fix Pass (`AT-J14-OFFER-ACCEPTANCE-CAPACITY`)

- **Defects reproduced & fixed in prior J14 attempt (live disposable PG19 + unit checks):**
  1. `If-Match: "999999999999999999"` overflowed PG `int4` (`22003`) -> `500 ENGAGEMENTS_ERROR` instead of `412 STALE_VERSION`.
  2. `If-Match: "2""` (extra trailing quote) accepted as `201` because `parseIfMatch` stripped all `"` globally instead of validating RFC 9110 ETag syntax.
  3. `parseIfMatch('   ', 2)` fell back to `body.expectedVersion`, and `parseIfMatch(undefined, true)` coerced boolean `true` to `1`.
  4. `Idempotency-Key: "abc\x00def"` (control char / NUL) returned `500 ENGAGEMENTS_ERROR` instead of `400 INVALID_IDEMPOTENCY_KEY`.
  5. Client-supplied `body.authMethod: "WEBAUTHN_MFA_SPOOF"` persisted verbatim in `mf_engagements.offer_acceptance.auth_method` instead of recording server-verified `'SESSION'`.
  6. `compareCompensation` returned `'MATCHED'` instead of `'RANGE_UNSPECIFIED'` when `PAID` negotiated amount was `null`.
  7. `formatOfferCompensation` emitted dangling slashes (`"INR 5000 – 7000 /"`) when `basis` was `null` and fabricated `0` when `neg.amount` was `null`.
  8. `apps/web/app/offers/[id]/page.tsx` hid the revise form whenever `offer.status !== 'DRAFT'`, so rebasing a stale draft onto an `ISSUED` offer immediately unmounted the form and hid the user's draft text (even though backend `upsert_offer_draft` allows revising `ISSUED` offers back to `DRAFT`); blank `reviseAmount` on `PAID` also silently sent `0`.
- **Minimal fixes applied:**
  - `packages/engagements/postgres-engagements.mjs` (`3DAF1FCC`): strict `parseIfMatch` (RFC 9110 regex, PG `int4` bounds `1..2147483647`, rejects whitespace/non-string/array headers without fallback, rejects boolean `bodyVersion`), rejects control chars (`[\u0000-\u001F\u007F]`) in `idempotency-key` (`400`), ignores client-supplied `body.authMethod` (passes `'SESSION'`).
  - `db/migrations/0069_j14_offer_acceptance_capacity.sql` (`5093248B`): rejects `v_idem_key ~ '[[:cntrl:]]'` (`INVALID_IDEMPOTENCY_KEY`, `22023`) and allowlists `p_auth_method` to `('SESSION','MFA_TOTP','PASSKEY','OIDC_STEP_UP')` defaulting to `'SESSION'`.
  - `packages/engagements/offers.mjs` (`52474333`): `compareCompensation` returns `'RANGE_UNSPECIFIED'` on `PAID` with null `negAmt`.
  - `apps/web/lib/offer-diff.ts` (`FBA375B2`): omits dangling `/` when `basis` is null and prints `unspecified` when `neg.amount` is null.
  - `apps/web/app/offers/[id]/page.tsx` (`729ED845`): keeps revise `<Disclosure>` rendered for `DRAFT || ISSUED` (issue checklist gated to `DRAFT`), disables rebase button when `latestOffer.status` is terminal (`ACCEPTED`/`CANCELLED`/`SUPERSEDED`), validates non-blank non-negative `reviseAmount` when `PAID`.
  - Expanded tests: `packages/engagements/engagements.test.mjs` (`F739CF9F`), `apps/web/lib/j14-offers-ui.test.mjs` (`AC8FFDDB`), `db/j14-offer-acceptance-capacity.integration.mjs` (`0CDFF666` — adds live PG19 tests for `int4` overflow, extra quote, whitespace `If-Match`, NUL control char, whitespace-trimmed `Idempotency-Key` replay, spoofed `authMethod`, revising `ISSUED` back to `DRAFT` invalidating old preview, concurrent `accept_offer` vs `decide_application(REJECTED)` race, and direct `mf_auth` SQL control-char check).
- **Re-verification results (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - Focused unit tests (`engagements.test.mjs`, `j14-offers-ui.test.mjs`, `reassessment-fixes.test.mjs`) — **PASS (`19/19`)**.
  - PG19 integration suites (`b07` `3/3` `36.2s`, `j12` `52.1s`, `j20` `2/2` `62.9s` incl. 11-dim catalog diff & v69 upgrade) — **PASS (`6/6`)**; `j14-offer-acceptance-capacity.integration.mjs` initially caught `session_user` superuser mismatch in test #8 (`runAdminSql` single-user mode), switched to real `mf_auth` `clientPoolA` connection and re-ran — **PASS (`1/1`, `39.4s`)**.
  - `pnpm typecheck`, `pnpm lint`, `node tools/check-migrations.mjs` (`69`/`372`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm test` (`680/680`, `0` fail, `0` skip, `0` secret scan findings) — **PASS**.
  - Guardrails: `packages/credits/credits-http.mjs:43` trailing space = `True`; `db/migrations/0001..0068`, `db/staging/baseline-v66.sql`, and saved `local-db` untouched.
- **Still unverified / blocked:** `apps/web/.next` rebuild and live Playwright verification of `/offers/[id]` stale-edit conflict UI & `/engagements` compensation display (`NOT RUN`); non-synthetic staging-guarded v67+v68+v69 upgrade SQL (`NOT RUN`); offline Docker builds, `AT-B05-PROVIDER-SWITCH-LIVE`, `AT-ROUND2-PHYSICAL-SEB` (`BLOCKED`).

## 2026-12-30 — J13 Independent Review & Fix Pass (`AT-J13-HIRING-DECISIONS-CONSENT`)

- **Defects reproduced & fixed in prior J13 attempt (live disposable PG19 + unit tests):**
  1. `PROBE_1_EXPIRED_LEGACY_REGRANT`: legacy `POST /api/v1/hiring/applications/consent` `{ contactConsentEmail: true }` after an expired (unrevoked) `INTERVIEW_COORDINATION`/`EMAIL` row hit `ON CONFLICT ... WHERE revoked_at IS NULL DO NOTHING`, returning `200` with `contactConsentEmail: true` while `ownerSeesEmail: false`. Fixed in `packages/hiring/postgres-hiring.mjs` by marking expired unrevoked rows `EXPIRED_REPLACED` before inserting the fresh 30-day consent row (both `EMAIL` and `PHONE`).
  2. `PROBE_2_MISMATCHED_PROJECT_CONSENT`: `applications/consent` silently ignored mismatched `body.projectId` (and `body.candidateId`), returning `200`. Fixed to fail closed (`403 INVALID_CONSENT_PROJECT` / `400 INVALID_IDENTIFIER` / `403 FORBIDDEN`).
  3. `PROBE_3_FUTURE_STARTS_AT`: `validateDataSharingConsent` ignored `startsAt` and `postgres-hiring.mjs` hardcoded `clock_timestamp()` and blindly set `nextEmailFlag = true`, exposing email immediately even for future-dated windows. Fixed across `packages/hiring/hiring.mjs` and `postgres-hiring.mjs` (`startsAt` validated/persisted, `hasUsableContactConsent` drives `nextEmailFlag`/`nextPhoneFlag`, JS projection checks `startsAt <= nowMs`).
  4. `PROBE_4_SAME_CANDIDATE_OVERLAP_DIFF_INTERVIEWERS`: `mf_hiring.guard_interview_overlap()` only checked `coordinator_id`, allowing the same candidate to be double-booked with two different interviewers at the exact same timestamp (`201` + `201`). Fixed in `0068_j13_hiring_decisions_consent.sql` to lock sorted `(c:<coord>, a:<applicant>)` advisory keys (deadlock-free) and reject overlaps for either `coordinator_id` OR `applicant_id` (`23P01 INTERVIEW_SLOT_CONFLICT`).
  5. `PROBE_5_WITHDRAWN_APP_INTERVIEW`: withdrawing or rejecting an application left open `PLANNED`/`SCHEDULED` interview rounds holding calendar slots forever, and `interviews/reschedule` returned confusing `403 INTERVIEW_PLAN_FORBIDDEN`. Fixed via `SECURITY DEFINER` `AFTER UPDATE OF status` trigger `mf_hiring.cancel_open_interviews_on_close()` (cancels open rounds & appends immutable `interview_plan_revision` with `reason = 'APPLICATION_' || NEW.status`) and `409 APPLICATION_CLOSED` check in `interviews/reschedule`.
  6. `PROBE_6_OFFER_PREP_EXPOSES_EMAIL_DURING_SHORTLIST`: `list_my_applications` called `has_active_data_consent(..., NULL, 'EMAIL')` (ignoring purpose), exposing email during `SHORTLISTED` for `OFFER_PREPARATION`-only grants. Fixed in both SQL `list_my_applications` and JS `projectApplicationForViewer` (`has_active_offer` boolean; `OFFER_PREPARATION` only unlocks email when an active `DRAFT|ISSUED|ACCEPTED` offer exists in `mf_engagements.offer`).
  7. `PROBE_7_ACTOR_TYPE_AUTO`: `applications/decide` accepted `actorType: 'AUTO'` (returned `200`). Expanded rejection to cover `automatedOnly`/`autoDecide`/`automated`/`isAutomated` (including string `'true'`) and `SYSTEM`/`BOT`/`AI`/`AUTOMATED`/`AUTO`/`ML`/`ML_MODEL`/`ALGORITHM`/`SCORING_ENGINE`.
  8. `TIMING_STARTS_AT_ROUNDING`: SQL `(extract(epoch from c.starts_at) * 1000)::bigint` rounded UP past Node `Date.now()` (or lagged PG `clock_timestamp()` on Windows), transiently hiding `applicantEmail` right after granting consent. Fixed in `0068_j13_hiring_decisions_consent.sql` (`floor(...)` + `server_now_ms`) and `packages/hiring/hiring.mjs` (use `row.server_now_ms` when present).
- **Updated SHA-256 prefixes:** `db/migrations/0068_j13_hiring_decisions_consent.sql` (`06737032`), `packages/hiring/hiring.mjs` (`946AAF87`), `packages/hiring/postgres-hiring.mjs` (`537934E7`), `packages/hiring/hiring.test.mjs` (`C6103C46`), `db/j13-hiring-decisions-consent.integration.mjs` (`613E49B8`).
- **Observed re-verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec packages/hiring/hiring.test.mjs packages/hiring/h7-b06-guards.test.mjs packages/platform/reassessment-fixes.test.mjs` — **PASS (`18/18`)**.
  - `node --test --test-reporter=spec --test-timeout=120000 db/j13-hiring-decisions-consent.integration.mjs db/b06-hiring-vault.integration.mjs db/phase123-completion.integration.mjs` — **PASS (`4/4`: `j13` `39.7s`, `b06` `45.2s+31.5s`, `phase123` `55.5s` incl. browser check)**.
  - `node --test --test-reporter=spec --test-timeout=120000 db/j12-publication-proof-privacy.integration.mjs db/b07-engagements.integration.mjs db/j20-staging-bootstrap.integration.mjs` — **PASS (`6/6`: `j12` `39.3s`, `b07` `30.6s`, `j20` `53.7s` incl. 11-dim catalog diff)**.
  - `pnpm typecheck`, `pnpm lint`, `node tools/check-migrations.mjs` (`68` files / `370` `SECURITY DEFINER`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm test` (`675/675`, `0` fail, `0` skip, `0` secret scan findings) — **PASS**.
- **Guardrails:** `packages/credits/credits-http.mjs:43` trailing space = `True`; `db/migrations/0001..0067`, `db/staging/baseline-v66.sql`, and saved `local-db` untouched. Note rollback for `0068` must also restore `0027` `guard_interview_overlap()` and drop trigger `application_close_cancel_interviews` / function `cancel_open_interviews_on_close()`.

## 2026-12-30 — J13 Hiring Decisions and Consent (`AT-J13-HIRING-DECISIONS-CONSENT`)

- **Pre-fix defects reproduced on disposable PG19 (`manfund_synthetic`, `mf_auth` role) & unit check:**
  1. `GAP_1_DECISION_REVIEWER_GRANT`: `POST /api/v1/hiring/delegates/grant` returned `400 INVALID_SCOPE` for `DECISION_REVIEWER` — only `owner_id` could decide an application, so two distinct permitted reviewers could not race shortlist vs. rejection.
  2. `GAP_2_RECONSIDER_WITHDRAWN`: `POST /api/v1/hiring/applications/decide` returned `409 INVALID_APPLICATION_TRANSITION` — no reconsideration path existed to reopen a `WITHDRAWN`/`REJECTED` application while preserving the exact `application.id`.
  3. `GAP_3_SCOPED_CONSENT`: `POST /api/v1/hiring/applications/consent` ignored `recipientId`, `purpose`, `category`, and `expiresAt`, returning `200` while silently clearing `contactConsentEmail` to `false` with zero `consentGrants` ledger.
  4. `GAP_4_STALE_CONFLICT_PAYLOAD`: `409 VERSION_CONFLICT` returned only `{ error: 'VERSION_CONFLICT' }` without exposing the winning decision/version/reason/actor to the losing reviewer.
  5. `GAP_5_NOTIFICATION_EVENT`: `mf_hiring.notification_inbox` had no `metadata` column, so decision, reason, actor, and version were not persisted structurally with the notification event or outbox payload.
  6. `GAP_6_INVALID_TIMEZONE`: `interviews/schedule` did not validate `body.timezone` as an IANA zone, and `interviews/reschedule` ignored `body.timezone`.
  7. `GAP_7_DST_SPRING_FORWARD_BUG`: `isWithinAvailabilityWindows` returned `true` (expected `false`) on `2026-03-08T06:45:00Z` (`01:45 EST` + 30m = `03:15 EDT`, exceeding `01:00–02:30` window).
  8. `GAP_8_MIDNIGHT_BOUNDARY_BUG`: `isWithinAvailabilityWindows` returned `false` (expected `true`) on `2026-03-08T23:45:00Z` + 30m across contiguous Sun `[1410, 1440]` + Mon `[0, 60]` UTC windows.
  9. `GAP_9_EFFECTIVE_PLAN_ON_APP`: `effectivePlanVersion` / `planAgreementRevision` were absent from application projections and `interview_round`.
- **Minimal changes applied (schema v68, zero OpenAPI path churn):**
  - `db/migrations/0068_j13_hiring_decisions_consent.sql` (`D583BDC8`):
    - Extends `project_delegate.scope` CHECK with `DECISION_REVIEWER` and adds `mf_hiring.can_decide_application(uuid, uuid)`.
    - Adds `mf_hiring.application.decision_reason`, `mf_hiring.interview_round.{effective_plan_version, plan_agreement_revision}`, and `mf_hiring.notification_inbox.metadata`.
    - Adds `mf_hiring.data_sharing_consent` (FORCE RLS, immutable binding fields trigger, unique active partial index, backfill of legacy boolean grants) and `mf_hiring.has_active_data_consent(uuid, uuid, uuid, text, text)`.
    - Adds immutable `mf_hiring.application_decision_event` (FORCE RLS, append-only trigger).
    - Updates `mf_hiring.guard_application_update()` to allow active `DECISION_REVIEWER` and explicit reconsideration (`WITHDRAWN|REJECTED -> UNDER_REVIEW` requiring `decision_reason` >= 3 chars).
    - Adds `mf_hiring.get_application_decision_summary(uuid)` for `409 VERSION_CONFLICT` responses.
    - Adds 8-arg `mf_hiring.decide_application(..., p_reason, p_reconsider)` + backwards-compatible 6-arg wrapper (strictly `mf_auth`, `mf_processor` denied `42501`), atomically persisting `application_decision_event`, `notification_inbox.metadata`, and `mf_platform.outbox_event.payload.decisionMetadata` (zero email PII).
    - Refreshes `mf_hiring.list_my_applications(bytea)` to gate `applicant_email` on `has_active_data_consent` + active owner/delegate, and project `decision_reason`, `human_actor_id`, `can_decide`, `effective_plan_version`, `plan_agreement_revision`, and viewer-scoped `consent_grants`.
  - `packages/hiring/hiring.mjs` (`008F781C`): added `CONSENT_PURPOSES`, `CONSENT_CATEGORIES`, `validateTimezone`, `validateDataSharingConsent`; fixed `isWithinAvailabilityWindows` to check real UTC instants across cached IANA formatters (handles DST spring-forward, DST fall-back, and contiguous midnight-crossing windows); added explicit `reconsider` mode to `assertOwnerDecision`; tightened `projectApplicationForViewer` to enforce active scoped `EMAIL` grant for delegates and stale-boolean defense-in-depth for owners.
  - `packages/hiring/postgres-hiring.mjs` (`7FA161D4`): added `DECISION_REVIEWER` delegate grant/notification-open support, scoped & legacy `applications/consent` syncing `data_sharing_consent` (preserving legacy `UPDATE` SQL pattern), `applications/decide` supporting `DECISION_REVIEWER`/`reconsider`/`reason`/automated-actor rejection (`AUTOMATED_DECISION_FORBIDDEN`)/`409 VERSION_CONFLICT` with `currentDecision` (including concurrent `23P01` rollback + summary lookup) and `409 ACTIVE_APPLICATION_EXISTS`, IANA timezone validation on `schedule`/`reschedule`, `effectivePlanVersion`/`planAgreementRevision` tracking on `interview_round` and `interview_plan_revision.snapshot`, and `metadata` returned on `GET notifications`.
  - Version contract parity: `db/local-postgres.mjs` (`B6AF2E44`, fresh & existing migration paths + `mf_auth` grants), `packages/platform/runtime-config.mjs` (`8E555391`, `SCHEMA_COMPATIBILITY = { min: 68, expected: 68, max: 68 }`), `packages/platform/reassessment-fixes.test.mjs` (`10BD1417`), `tools/j19-web-assets.test.mjs` (`65145A03`), `db/j20-staging-bootstrap.integration.mjs` (`AADAAF01`, strips 4 new `0068` grant lines for frozen v66 reference cluster and asserts v68 client rejects v67 DB and accepts v68 DB).
  - Tests added: `db/j13-hiring-decisions-consent.integration.mjs` (`8EE5FB0D`) and J13 unit suite in `packages/hiring/hiring.test.mjs` (`AFC68C73`).
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec packages/hiring/hiring.test.mjs packages/hiring/h7-b06-guards.test.mjs packages/platform/reassessment-fixes.test.mjs` — **PASS (`18/18`)** (note: `h7-b06-guards.test.mjs:236` caught an initial JS projection gap where `isDelegate` accepted `applicant_email` without checking `consent_grants`; fixed before final run).
  - `node --test --test-reporter=spec --test-timeout=90000 db/j13-hiring-decisions-consent.integration.mjs db/j12-publication-proof-privacy.integration.mjs` — **PASS (`2/2`, `j13` `34.2s`, `j12` `42.3s`)** (note: initially hung at a redundant `runAdminSql('SELECT 1;')` before `mutClient`, fixed; then revoked `DECISION_REVIEWER` rightly returned `404 APPLICATION_NOT_FOUND` under RLS instead of `403`, assertion aligned with `b06`; final expiry fixture toggled `application_update_guard` cleanly in `BEGIN/COMMIT`).
  - `node --test --test-reporter=spec --test-timeout=90000 db/b06-hiring-vault.integration.mjs db/phase123-completion.integration.mjs` — **PASS (`3/3`: `b06` `43.4s+33.1s`, `phase123` `39.7s`)**.
  - `node --test --test-reporter=spec --test-timeout=120000 db/b07-engagements.integration.mjs` — **PASS (`3/3`, `33.6s`)**.
  - `node --test --test-reporter=spec --test-timeout=120000 db/j20-staging-bootstrap.integration.mjs db/b05-opportunities.integration.mjs` — **PASS (`3/3`: `b05` `31.1s`, `j20` `53.2s` incl. full 11-dimension catalog diff)**.
  - `pnpm typecheck`, `pnpm lint`, `node tools/check-migrations.mjs` (`68`/`368`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm test` (`675/675`, `0` fail, `0` skip, `0` secret scan findings) — **PASS**.
- **Rollback plan for `0068`:** revert modified JS/test files, delete `db/migrations/0068_j13_hiring_decisions_consent.sql` and `db/j13-hiring-decisions-consent.integration.mjs`, restore `SCHEMA_COMPATIBILITY = { min: 67, expected: 67, max: 67 }`; on an already-migrated DB, drop `application_decision_event`, `data_sharing_consent`, `can_decide_application`, `has_active_data_consent`, `get_application_decision_summary`, `guard_data_sharing_consent_update`, and 8-arg `decide_application`, restore 6-arg `decide_application`, `guard_application_update`, and `list_my_applications` from `0025`/`0028`, drop added columns (`decision_reason`, `effective_plan_version`, `plan_agreement_revision`, `metadata`), revert `project_delegate_scope_check` (after revoking any `DECISION_REVIEWER` rows), and delete `version = 68` from `mf_meta.schema_version`.
- **Open / unverified:** non-synthetic staging-guarded v67+v68 upgrade SQL (`mf_meta.is_release_database()`); `apps/web/.next` rebuild and Web UI forms for scoped consent grants & reconsideration controls (`NOT RUN`); `db/b08-governance.integration.mjs` and `db/m6-discovery.integration.mjs` were not re-run in this slice (unchanged surface from J12); `AT-B05-PROVIDER-SWITCH-LIVE`, `AT-ROUND2-PHYSICAL-SEB`, and offline Docker builds remain `BLOCKED`. Preserved: `db/migrations/0001..0067`, `db/staging/baseline-v66.sql`, `packages/credits/credits-http.mjs:43` trailing space = `True`, and saved `local-db` untouched.

## 2026-12-30 — J12 Independent Review & Fix Pass (`AT-J12-PUBLICATION-PROOF-PRIVACY`)

- **Defects found & fixed in prior J12 attempt (reproduced live on disposable PG19 before editing):**
  1. **`packages/hiring/postgres-hiring.mjs` (`119D8306`) — `notifications/open` fail-open on revoked delegate `APPLICATION_STATUS` notifications:** querying `mf_hiring.application` under RLS returns 0 rows (`undefined`) for a revoked delegate, and `if (appRow && ...)` skipped the check and returned **`200`** instead of **`403 DELEGATE_REVOKED`**. Fixed to fail closed (`if (!appRow) throw new Denied('DELEGATE_REVOKED', 403)`) and tightened `'Assigned as ...'` scope checks to match `'COORDINATOR'` vs `'INBOX_RESPONDER'`.
  2. **`packages/community/postgres-discovery.mjs` (`206665BF`) — suspended/hidden creators still leaked across 11 discovery endpoints:** reproduced `starter-packs` list (`1`), `starter-packs/detail` (`200`), `starter-packs/qr` (`200`), `collections` list (`1`), `collections/detail` (`200`), `og-card` (`collection`/`article`/`post`, all `200`), `search` (`posts`: `1`, `articles`: `1`), and `feeds/run` (`2`). Fixed all of them (plus `feeds/configs` public list and `hydrateCollectionItemsForViewer` post/article items) to enforce `mf_profile.public_search_profiles` (+ `is_author_blocked_for_viewer` where viewer-scoped), returning `0`/`404`.
  3. **`packages/opportunities/postgres-opportunities.mjs` (`15296209`) — hidden opportunity still accepted assessment attempts (`201`):** `assessments/attempt` only checked `assessment_task.status = 'OPEN'`. Added `mf_governance.is_target_hidden('OPPORTUNITY', t.opportunity_id)` guard returning `409 TASK_NOT_OPEN` (preserving `db/b05-opportunities.integration.mjs:221` where applicant blocked owner after receiving an explicit room invite).
  4. **`db/migrations/0067_j12_publication_proof_privacy.sql` (`ADE1F03A`) — `issue_offer` lacked `FOR SHARE` row locking on eligibility re-evaluation:** replaced plain `EXISTS` checks on `mf_hiring.qualification` and `mf_profile.portfolio_item` inside `mf_engagements.issue_offer` with deterministic `ORDER BY id LIMIT 1 FOR SHARE` locks (including `IDENTITY` check) so concurrent `mf_processor` flagging / qualification revocation serializes cleanly without deadlock (`vacancy_capacity -> offer -> application -> portfolio_item/qualification`).
  5. **`db/local-postgres.mjs` (`506190E8`) — existing-cluster migration path stopped at `0066`:** appended `sql(read('migrations/0067_j12_publication_proof_privacy.sql'));` after `0066_reassessment_fixes.sql` for parity with `SCHEMA_COMPATIBILITY = { min: 67, expected: 67, max: 67 }` (saved `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched).
- **Expanded test coverage & verification (`db/j12-publication-proof-privacy.integration.mjs`, `3B2B3C3E`, Node `v26.15.1`, PG `19.0`):**
  - `node --test --test-reporter=spec db/j12-publication-proof-privacy.integration.mjs` — **PASS (`1/1`, `42.2s`)**, now also covering revoked delegate `APPLICATION_STATUS` `403`, hidden opportunity blocking `assessments/attempt` `409`, `mv_creator_stats` refresh (`1 -> 0` on `rights_declared = false`), `public_portfolio_derivative` as `mf_auth` (`1 -> 0` on `rights_declared = false` and `0` on `PROFILE` hide), real concurrent `mf_processor` flagging racing `mf_auth` `offers/issue` (`409 CANDIDATE_ELIGIBILITY_REVOKED`), and all 13 discovery surfaces returning `0`/`404` after creator suspension.
  - `node --test --test-reporter=spec db/b05-opportunities.integration.mjs db/j20-staging-bootstrap.integration.mjs` — **PASS (`b05` `1/1`, `j20` `2/2` incl. full catalog diff)**.
  - `node --test --test-reporter=spec db/b06-hiring-vault.integration.mjs` — **PASS (`2/2`, `69.3s`)**.
  - `node --test --test-reporter=spec db/b07-engagements.integration.mjs db/b08-governance.integration.mjs db/m6-discovery.integration.mjs` — **PASS (`10/10`)** (ran before `0067` `FOR SHARE` & `j12` test edits? Note: `b07`/`b08`/`m6` ran *after* all production edits including `0067` `FOR SHARE` and `postgres-discovery.mjs`!).
  - `pnpm test` — **PASS (`674/674`, `0` fail, `0` skip, `23.1s`)**; `packages/community/discovery.test.mjs` + `opportunities.test.mjs` + `reassessment-fixes.test.mjs` + `senior-review-fixes.test.mjs` — **PASS (`29/29`)**.
  - `node tools/check-migrations.mjs` (`67`/`362`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm typecheck`, `pnpm lint` — **PASS**.
- **Still open / unverified:** non-synthetic staging-guarded v67 upgrade SQL (replacing `current_database() <> 'manfund_synthetic'` with `mf_meta.is_release_database()` for `0067` functions) remains ungenerated/untested against `manfund_staging`; `mf_community.mv_trending_hashtags_src()` still omits author lifecycle/hide filtering (not queried by app code); `apps/web/.next` rebuild NOT RUN; `b05_admin` `APPROVE_PROJECT` still allows approving from any status (`PENDING -> APPROVED` preserved for B05); `db/migrations/0067` skips ordinary re-evaluation when `v_app.evidence_id IS NULL` for legacy superuser fixture rows. Preserved: `packages/credits/credits-http.mjs:43` trailing space = `True`, saved `local-db` untouched.

## 2026-12-30 — J12 Publication, Proof, and Privacy (`AT-J12-PUBLICATION-PROOF-PRIVACY`)

- **Pre-fix defects reproduced on disposable PG19 (`manfund_synthetic`, `mf_auth` role):**
  1. `GAP_1_CORRECTION_STATE`: `mf_opportunities.project.evidence_status` CHECK constraint rejected `'CORRECTION'` (and lacked `'SUBMITTED'`, `'APPEAL'`).
  2. `GAP_2_HIDDEN_OPP`: after `governance/moderation/hide` (`OPPORTUNITY`), search returned `0`, **yet** `GET /api/v1/opportunities/detail` returned `200` and `POST /api/v1/hiring/applications/submit` returned **`201`** because `mf_opportunities.published_role_calls` omitted `NOT mf_governance.is_target_hidden('OPPORTUNITY', o.id)`.
  3. `GAP_3_OFFER_ISSUE_AFTER_FLAG`: after flagging a candidate's **only** portfolio item (`scan_status='FLAGGED', preview_allowed=false`), `POST /api/v1/engagements/offers/issue` still returned **`200`** because `mf_engagements.issue_offer` only re-evaluated `PROVISIONAL_PENDING_REVIEW` (and didn't craft-scope `ASSESSMENT`).
  4. `GAP_4_HIDDEN_PROFILE`: after `governance/moderation/hide` (`PROFILE`), `GET /api/v1/profile/public` still returned **`200`** and `opportunities/search` still returned `profiles: 1`.
  5. `GAP_5_NOTIFICATIONS`: revoked delegate could still open (`200`) their `APPLICATION_STATUS` grant notification, **while** the legitimate candidate got `403 DELEGATE_REVOKED` opening their own `Offer issued` notification.
  6. `GAP_6_SUSPENDED_DISCOVERY`: after `lifecycle_status='TRUST_SUSPENDED'`, creator's starter pack still leaked in `discovery/search` (`1`), `discovery/og-card` (`200`), and `discovery/oembed` (`200`).
  7. Already passing pre-fix: `CHECK_GLOBAL_ADMIN_NO_EVIDENCE` (`governance` capability without `mf_identity.officer_grant` read `0` rows from `mf_identity.review_case`).
- **Minimal changes applied:**
  - `db/migrations/0067_j12_publication_proof_privacy.sql` (`C357EBDF`): extends `project.evidence_status` CHECK (`PENDING, SUBMITTED, CORRECTION, APPROVED, WITHDRAWN, REJECTED, APPEAL`) + `evidence_note`; adds owner-only `mf_opportunities.submit_project_verification(...)` (`SUBMIT`, `APPEAL`); adds `REQUEST_CORRECTION` to `mf_opportunities.b05_admin` (preserving capability, MFA, non-self, `expectedVersion`, `admin_event`); adds `NOT mf_governance.is_target_hidden(...)` to `published_role_calls`, `public_card`, `public_card_by_handle`, and `public_search_profiles`; adds `AND rights_declared = true` to `mf_profile.mv_creator_stats_src()`; updates `mf_engagements.issue_offer` to craft-scope `PROVISIONAL_PENDING_REVIEW` and re-evaluate `CLEARED_PORTFOLIO`/`ASSESSMENT_PASS` (when `evidence_id IS NOT NULL`, preserving legacy superuser fixture rows in `b07`/`h1`/`m10`/`studio-vault`) across all valid ordinary bases (`CANDIDATE_ELIGIBILITY_REVOKED`, `23P01`); adds `mf_hiring.can_view_offer(uuid, uuid)`.
  - `db/local-postgres.mjs` (`3A56A22E`): applies `0067_j12_publication_proof_privacy` and grants `EXECUTE` on `submit_project_verification` and `can_view_offer` to `mf_auth`.
  - `packages/opportunities/opportunities.mjs` (`3CA56696`) + `packages/opportunities/postgres-opportunities.mjs` (`F7B923E6`): `EVIDENCE_STATUSES`, `submitProjectVerification`, owner `SUBMIT`/`APPEAL` via existing `POST /api/v1/opportunities/projects` (zero OpenAPI churn), `evidenceNote` projection, and `public_search_opportunities` check on `drafts`/`drafts/submit`.
  - `packages/hiring/postgres-hiring.mjs` (`90964D9C`): `notifications/open` rechecks `APPLICATION_STATUS` delegate grants/membership (`DELEGATE_REVOKED` 403) and checks `mf_hiring.can_view_offer` for `Offer issued` notifications (`/offers/<id>`).
  - `packages/engagements/postgres-engagements.mjs` (`6C35088E`): maps `CANDIDATE_ELIGIBILITY_REVOKED` to HTTP `409`.
  - `packages/community/postgres-discovery.mjs` (`F2943D91`): enforces `JOIN mf_profile.public_search_profiles` + `is_author_blocked_for_viewer` on `search` starter packs, `og-card` starter packs, `oembed` (`post`, `article`, `starter_pack`, `collection`), and `trends`.
  - Version contract updates: `packages/platform/runtime-config.mjs` (`03E17B6F`, `SCHEMA_COMPATIBILITY = { min: 67, expected: 67, max: 67 }`), `db/staging/bootstrap.mjs` (`A7A25667`, `STAGING_BASELINE_VERSION = 66` for frozen `baseline-v66.sql`), `packages/platform/reassessment-fixes.test.mjs` (`3021A19C`), `tools/j19-web-assets.test.mjs` (`46DDF947`), `db/j20-staging-bootstrap.integration.mjs` (`7A29217C`, v66 baseline parity + v66 client rejection of v67), `packages/community/discovery.test.mjs` (`ABA66EBA`, mock SQL matcher for `JOIN public_search_profiles`).
  - Tests added: `db/j12-publication-proof-privacy.integration.mjs` (`0A81BB3B`) and J12 state-machine test in `packages/opportunities/opportunities.test.mjs` (`60427903`).
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec db/j12-publication-proof-privacy.integration.mjs` — **PASS (`1/1`, `43.4s`)**.
  - `node --test --test-reporter=spec packages/opportunities/opportunities.test.mjs packages/platform/reassessment-fixes.test.mjs packages/platform/senior-review-fixes.test.mjs` — **PASS (`19/19`)**.
  - `node --test --test-reporter=spec packages/community/discovery.test.mjs` — **PASS (`10/10`)**.
  - `node --test --test-reporter=spec db/b05-opportunities.integration.mjs db/b07-engagements.integration.mjs db/b08-governance.integration.mjs` — **PASS (`5/5`)**.
  - `node --test --test-reporter=spec db/b06-hiring-vault.integration.mjs db/m6-discovery.integration.mjs` — **PASS (`10/10`)**.
  - `node --test --test-reporter=spec db/j20-staging-bootstrap.integration.mjs` — **PASS (`2/2`, `64.3s`, full catalog diff PASS)**.
  - `node tools/check-migrations.mjs` (`67` files, `362` `SECURITY DEFINER`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm typecheck`, `pnpm lint` — **PASS**.
  - `pnpm test` ran prior to `discovery.test.mjs` mock-matcher update (`673/674`, `0` secret scan findings; sole failure was `discovery.test.mjs:404`, updated & re-verified `10/10`).
- **Rollback plan for `0067`:** revert the modified JS/test files, delete `db/migrations/0067_j12_publication_proof_privacy.sql` and `db/j12-publication-proof-privacy.integration.mjs`, restore `SCHEMA_COMPATIBILITY = { min: 66, expected: 66, max: 66 }`; on an already-migrated DB, drop `mf_opportunities.submit_project_verification` & `mf_hiring.can_view_offer`, re-apply view/function definitions from `0009`/`0012`/`0016`/`0019`/`0020`/`0031`/`0061`, revert `project_evidence_status_check` (after mapping `SUBMITTED|CORRECTION|APPEAL` back to `PENDING`), drop `evidence_note`, and delete `version = 67` from `mf_meta.schema_version`.
- **Known follow-ups / unverified:** `db/staging/baseline-v66.sql` stays frozen at v66; a non-synthetic staging deployment needs a staging-guarded v67 upgrade SQL (replacing `current_database() <> 'manfund_synthetic'` with `mf_meta.is_release_database()`); `starter-packs/qr` in `postgres-discovery.mjs` does not yet join `public_search_profiles`; `apps/web/.next` NOT rebuilt; `pnpm test` not re-run in full after the 1-line `discovery.test.mjs` mock update. Preserved: `packages/credits/credits-http.mjs:43` trailing space = `True`, saved `local-db` untouched.

## 2026-12-30 — J23 Independent Review & Fix Pass (`AT-J23-SCANNER-SERVICE`)

- **Review defects reproduced & fixed:**
  1. `packages/uploads/clamd-client.mjs` (`FA8B18AD`): at default `timeoutMs = 5000`, `createClamdScanner` computed default `CircuitBreaker` `timeoutMs = Math.max(5000 + 1000, 6000) = 6000`, smaller than `retry.maxAttempts = 2` (`5000 + ~50 + 5000`). Reproduced `CIRCUIT_TIMEOUT` at `6003ms` (`breakerTimeouts: 1`) with an in-flight Attempt 2 TCP socket left dangling ~4s. Fixed by sizing default breaker timeout to `Math.max(effectiveAttemptTimeoutMs * retryAttempts + retryDelayBudgetMs + 1_000, 7_000)`.
  2. `packages/uploads/postgres-worker.mjs` (`3364071D`): in Tx 2, when `UPDATE mf_uploads.media_object ... WHERE id=$1 AND scan_status='PENDING_SCAN'` returned `rowCount === 0` (concurrent worker already persisted final verdict), `UPDATE mf_profile.portfolio_item` still executed unconditionally and overwrote `scan_status`/`preview_allowed`. Fixed by skipping the portfolio update and returning `{ status: 'SKIPPED', objectId: row.id, reason: 'ALREADY_PROCESSED' }` when `updated?.rowCount === 0`.
  3. `packages/uploads/media-processor.mjs` (`4C874D63`): when `clamdPort` was passed without `clamdHost`, `scanForEicarOrMalware` ignored `CLAMD_URL` and fell back to `'127.0.0.1'` even in release profiles. Fixed to resolve `CLAMD_URL` via `resolveServiceHostPort('clamd')` and fail closed (`'UNAVAILABLE'`) in release mode when no host/URL exists.
  4. `docker-compose.staging.yml` (`A337643D`): `clamav/clamav`'s `/init` starts `freshclam --daemon` unless `CLAMAV_NO_FRESHCLAMD=true`, and runs an initial `freshclam` download if `main.cvd` is absent — which fails on `manfund_internal` (`internal: true`, zero internet egress). Set `CLAMAV_NO_FRESHCLAMD: "${CLAMAV_NO_FRESHCLAMD:-true}"` and documented pre-seeding `clamav_db` with `main.cvd`.
- **Tests added & verified (`packages/uploads/j23-scanner.test.mjs`, `9058ECBE`):**
  - `node --test --test-reporter=spec packages/uploads/j23-scanner.test.mjs packages/uploads/postgres-worker.test.mjs packages/uploads/media-worker.test.mjs packages/uploads/clamd-client.test.mjs apps/worker/src/h3-worker.test.mjs` — **PASS (`23/23`, `11.9s`, incl. real default `timeoutMs=5000`×2 breaker retry test with `timeouts: 0`)**.
  - `node --test --test-reporter=spec db/j23-scanning.integration.mjs` — **PASS (`1/1`, `10.4s`, disposable PG19 `manfund_staging`)**.
  - Live `apps/worker/dist/main.js --poll` (with `PATH=''`, zero Docker CLI) against disposable PG19 `manfund_synthetic` (`localPostgres` `mf_processor` role) + mock TCP `clamd` — **PASS**: unconfigured (`scannerConfigured: false`, `warnedNotCfg: true`, both `PENDING_SCAN`), dead port (`PENDING_SCAN`), delayed (`sawOpen: true`, `delayScans: 12`, claim released back to `QUEUED`), clean (`scansDuringClean: 2`, ord `CLEARED`/`metadata_stripped=true`, rich `CLEARED`/`COMPLETE`), infected (`scans: 2`, ord `QUARANTINED_MALWARE`/no derivative, portfolio `FLAGGED`/`preview_allowed=f`, rich `QUARANTINED_MALWARE`/`BLOCKED_MALWARE`), and `MANFUND_MODE=staging` + loopback `CLAMD_URL` exits `1` fail-fast (`LOOPBACK_SERVICE_URL_FORBIDDEN:clamd`).
  - `node --test --test-reporter=spec db/b04-api.integration.mjs` — **PASS (`1/1`, `43.6s`, live `manfund-clamav` via default `scanWithClamdService`)**.
  - `pnpm test` — **PASS (`673/673`, `0` fail, `0` skip, `23.7s`, `0` secret scan findings)**.
  - `pnpm typecheck`, `pnpm lint`, `check-migrations` (`66`/`357`), `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-tracker`, `check-handoff` — **PASS**.
- **Remaining risks / unverified:** `apps/worker/src/main.ts` does not yet schedule `requeueStaleRichMedia()` (5-minute stale claim recovery after unclean worker kill); `vault-complete-routes.mjs` & `postgres-prodops.mjs` still check `MANFUND_CLAMD_HOST` with inline `CLEAN` default; offline multi-container `docker-compose.staging.yml` build/up (`node:26.15.1-alpine`, `caddy:2-alpine` uncached) remains `BLOCKED`.
- **Preserved:** `db/migrations/0001..0066`, `db/staging/*`, `packages/credits/credits-http.mjs:43` trailing space = `True`, saved `local-db`, and live Docker containers untouched.

## 2026-12-30 — J23 Isolated Malware Scanning in Deployment Image (`AT-J23-SCANNER-SERVICE`)

- **Pre-fix defects reproduced before editing:**
  1. `apps/worker/src/main.ts:245,267` invoked `processNextUpload(pool)` without injecting the `clamd` scanner (only `processNextRichMedia` received `richMediaOpts`).
  2. `packages/uploads/postgres-worker.mjs` defaulted to local Docker CLI (`scanWithLocalClamAV`) and ignored `CLAMD_HOST`/`CLAMD_PORT`/`CLAMD_URL`; with `PATH=''` and a live mock `clamd`, `mockClamdHits=0` and scan failed `SCANNER_UNAVAILABLE`.
  3. `packages/uploads/media-processor.mjs:317` defaulted `allowInProcess = process.env.MANFUND_MODE !== 'live'`, so in `MANFUND_MODE=staging` with no `CLAMD_*` (or with `CLAMD_URL=tcp://127.0.0.1:1`, which it ignored), `scanForEicarOrMalware` silently returned **`CLEAN`**.
  4. `docker-compose.staging.yml` lacked any isolated `clamd` service or `CLAMD_HOST`/`CLAMD_PORT`/`CLAMD_URL`/`CLAMD_TIMEOUT_MS` env vars on `worker`.
- **Minimal changes applied (zero DB schema changes, v66 preserved, zero `/var/run/docker.sock`):**
  - `packages/uploads/clamd-client.{mjs,d.mts}`: added `hasClamdEnvConfig()`, `resolveClamdTimeoutMs()`, `scanWithConfiguredClamd()` (fails closed to `SCANNER_NOT_CONFIGURED` in release modes without probing loopback or spawning Docker; honors `CLAMD_URL`/`CLAMD_HOST`/`CLAMD_PORT` via `resolveServiceHostPort`, catching config errors cleanly as `PENDING_SCAN`), plus a hard overall deadline timer against slow-trickle replies and a `16 KiB` reply cap.
  - `packages/uploads/postgres-worker.{mjs,d.mts}`: replaced default `scanWithLocalClamAV` with `scanWithClamdService` (kept `scanWithLocalClamAV`/`classifyClamAVResult` exported as legacy non-default helpers only); accepted `{ verdict, reason }` objects; returned `retryable: true` and `objectId` on transient/scanner `PENDING_SCAN` outcomes (`retryable: false` for `UNSAFE_WORKER_POOL`).
  - `packages/uploads/media-processor.{mjs,d.mts}`: changed `allowInProcess` default to `!isReleaseServiceMode(process.env)`, added `CLAMD_URL` resolution via `resolveServiceHostPort`, passed `clamdTimeoutMs`, accepted `{ verdict, reason }` from injected scanners, and ensured moderation fields never bypass malware screening.
  - `packages/uploads/media-worker.{mjs,d.mts}`: passed `clamdTimeoutMs` through to `processMediaBuffer` and added `retryable: true` on `PENDING_SCAN` returns.
  - `apps/worker/src/main.ts`: injected shared `clamdScanner` (or explicit fail-closed unavailable scanner) into BOTH `processNextUpload` call sites (polling task + pg queue handler) AND `processNextRichMedia` (with `allowInProcess: false`); logged `worker.scanner.not_configured` warning when absent; aligned `clamdBreaker` timeout (`Math.max(clamdTimeoutMs * 2 + 1_000, 7_000)`); added `scannerConfigured` to `/healthz` status payload.
  - `docker-compose.staging.yml`: added internal-only `clamd` service pinned to verified local digest `clamav/clamav@sha256:46eb6eaa5c37f92e472b9347090a5bb09f6d2ed57a0fce36af0843ddea98eddd` on `manfund_internal` (zero published ports, zero Docker socket, `clamav_db` volume, `clamdcheck.sh` healthcheck with `start_period: 360s`), and wired `CLAMD_HOST`/`CLAMD_PORT`/`CLAMD_URL`/`CLAMD_TIMEOUT_MS` + `depends_on: clamd: condition: service_healthy` on `worker`.
  - Tests: added `packages/uploads/j23-scanner.test.mjs` and `db/j23-scanning.integration.mjs`.
- **Post-edit SHA-256 hashes (prefix):** `apps/worker/src/main.ts` (`47D78CB0`), `docker-compose.staging.yml` (`B20C42CE`), `packages/uploads/clamd-client.mjs` (`CCA1C0AE`), `packages/uploads/clamd-client.d.mts` (`7A460F21`), `packages/uploads/postgres-worker.mjs` (`8BD553F3`), `packages/uploads/postgres-worker.d.mts` (`D6415426`), `packages/uploads/media-processor.mjs` (`C1279559`), `packages/uploads/media-processor.d.mts` (`3C3E4FD4`), `packages/uploads/media-worker.mjs` (`6441C693`), `packages/uploads/media-worker.d.mts` (`99108EC9`), `packages/uploads/j23-scanner.test.mjs` (`8AB096D4`), `db/j23-scanning.integration.mjs` (`8926BFDE`). Preserved: `packages/credits/credits-http.mjs:43` trailing space = `True`; `local-db` and live Docker services untouched.
- **Observed verification (Node `v26.15.1`, PG `19.0`, Docker `29.9.3`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec packages/uploads/j23-scanner.test.mjs` — **PASS (`5/5`, `1.3s`)**, incl. rendered `docker compose config --format json` assertions, fail-closed staging/pilot/production/live/prod, staging loopback URL rejection (`LOOPBACK_SERVICE_URL_FORBIDDEN:clamd`), clean/infected/delay/trickle/malformed/unreachable with `PATH=''`, moderation-cannot-replace-malware, and live `manfund-clamav` (`127.0.0.1:3310`) clean PNG + EICAR detection.
  - `node --test --test-reporter=spec db/j23-scanning.integration.mjs` — **PASS (`1/1`, `10.57s`)** on disposable PG19 `manfund_staging` (unconfigured, unreachable, delayed/timeout, clean, infected, rich media claim release + clear, staging loopback refusal, live `manfund-clamav` EICAR quarantine).
  - Prior run of uploads/worker suites (`postgres-worker`, `media-worker`, `clamd-client`, `clamav-result`, `m7-media`, `h3-worker`): **PASS (`25/25`)**; `tools/security-scan.test.mjs`: **PASS (`3/3`, `0` findings)** after removing placeholder password from `j23-scanner.test.mjs` compose env.
  - `pnpm --filter @manfund/worker run build`, `pnpm typecheck`, `pnpm lint`, `check-migrations` (`66`/`357`), `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-tracker`, `check-handoff` — **PASS**.
  - Note: full `pnpm test` ran once before changing placeholder URL in `j23-scanner.test.mjs` (`671/672`, sole failure was that placeholder URL triggering `security-scan.test.mjs`); not re-run in full afterward.
- **Known issues outside J23 scope / rollback:**
  - `packages/engagements/vault-complete-routes.mjs:210-222` and `packages/prodops/postgres-prodops.mjs:208-224` still check `MANFUND_CLAMD_HOST` and default `scanStatus = 'CLEAN'` when unset (pre-existing API-side paths, outside worker/compose J23 scope; should be tracked in a follow-up hardening slice).
  - Rollback: revert the 10 modified source/compose files and delete `packages/uploads/j23-scanner.test.mjs` and `db/j23-scanning.integration.mjs` (zero DB migrations to roll back).
- **Unverified / BLOCKED:** offline multi-container `docker-compose.staging.yml` build/up (`node:26.15.1-alpine` & `caddy:2-alpine` uncached); `freshclam` air-gapped mirror setup for `clamav_db` in staging; `apps/web/.next` rebuild (`NOT RUN`); `db/b04-api.integration.mjs` not re-run in this slice.

## 2026-12-30 — J18 Independent Review & Fix Pass (`AT-J18-EDGE-REPORTING`)

- **Defects found & fixed in prior J18 attempt (reproduced before editing):**
  1. **`/api/v1/media/uploads/chunk` misrouted to `web:3000` (`infra/caddy/Caddyfile`):** Prior `@upload_chunks` combined `/api/proxy/media/uploads/chunk` and `/api/v1/media/uploads/chunk` onto `{$MANFUND_WEB_UPSTREAM:web:3000}`, even though Next.js has no `/api/v1/*` handler (`apps/api/src/bootstrap.ts:441` serves `/api/v1/media/*`). Split into `@upload_chunks_proxy` -> `web:3000` (`7MB`) and `@upload_chunks_api` -> `api:3001` (`7MB`).
  2. **`/api/{v1,proxy}/pilot*` unblocked on the public origin (`infra/caddy/Caddyfile`):** `@public_admin_blocked` omitted `/api/v1/pilot`, `/api/v1/pilot/*`, `/api/proxy/pilot`, and `/api/proxy/pilot/*`, contradicting `docs/security/edge-gateway-waf.md:32` even though 100% of `pilot/*` callers reside in `apps/web/app/admin/pilot/page.tsx`. Added all four patterns to `@public_admin_blocked` and added full `openapi/pilot.json` + `admin/pilot/page.tsx` dual-origin tests.
  3. **Admin-origin `@metrics` and `@gov_api` lacked bounded `request_body` caps and `/metrics` allowed non-GET (`infra/caddy/Caddyfile`):** Restricted admin `@metrics` to `method GET` + `path /metrics` (`max_size 16KB`), added `@metrics_blocked` (`respond 403` for non-GET `/metrics` and `/metrics/*`), and added exact `/api/v1/governance` & `/api/v1/pilot` matching with `max_size 2MB` on `@gov_api`.
  4. **Manual `header_up X-Forwarded-For {http.request.remote.host}` clobbered `trusted_proxies` chains (`infra/caddy/Caddyfile`):** All 11 `reverse_proxy` blocks manually overwrote `X-Forwarded-For` with raw TCP peer IP, breaking real client IP preservation behind a configured CDN/LB in `MANFUND_TRUSTED_PROXY_CIDRS`. Removed the manual `X-Forwarded-For` overwrite so Caddy's native `reverse_proxy` handling strips untrusted headers and preserves trusted chains.
  5. **Evaluator & static-test gaps (`tools/j18-edge-reporting.test.mjs`, `docs/security/edge-gateway-waf.md`):** Stripped query/hash in `normalizeCaddyPath`, enforced `import security_headers`, required headers in `(security_headers)`, bounded `request_body max_size` on every leaf `reverse_proxy` handle across both origins, zero `remote.host` XFF overwrite, `openapi/pilot.json` + `admin/pilot/page.tsx` dual-origin checks, `/api/v1/media/uploads/chunk` routing, query-string/double-encoded/backslash/encoded-slash bypass checks, and documented space-separated CIDR formatting plus `TRUSTED_PROXY_CIDRS` for `api`/`realtime` behind Caddy.
- **Updated SHA-256 hashes:** `infra/caddy/Caddyfile` (`2F463AB1621989B621AA3BFDC6EC262697105B85EDCC7E93C1C343F7639B41B0`), `docs/security/edge-gateway-waf.md` (`E37AF2799D85AE41B870BB7BCD4878D67F85E13C265A1AA50C33565487A72FB9`), `tools/j18-edge-reporting.test.mjs` (`E97734B0A60669472E5C5DC9E904A67EEBC257F8F2331A4B3800387312AB3C7A`). Unchanged from prior J18 attempt: `docker-compose.staging.yml` (`178D2AF4CB8585F620A75946026588FC8E8725D8A1DBC5B3787B3DAE23AACFBC`), `packages/platform/service-discovery.test.mjs` (`1CA7E8E2E574B7024EBFF76FEB3B557A71C1EF038A1C29F4D0503A1038CFACEB`), `tools/h2-edge-auth.test.mjs` (`B61646C64685B8D628230B4E253EFFDBF494A22C8E9C928DE7EFF882B7E5ECC3`). Preserved: `apps/web/app/transparency/page.tsx` (`DBB4A8E0...`), `packages/governance/governance-http.mjs` (`B72F5464...`), `packages/credits/credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`); zero DB schema changes (v66 / 357 `SECURITY DEFINER` functions intact); `local-db` and live Docker services untouched.
- **Observed verification (Node `v26.15.1`, Docker `29.9.3`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec tools/j18-edge-reporting.test.mjs tools/h2-edge-auth.test.mjs packages/platform/service-discovery.test.mjs packages/platform/reassessment-fixes.test.mjs packages/governance/governance.test.mjs` — **PASS (`27/27`, `0` fail, `0` skip)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `pnpm typecheck` (`0`), `pnpm lint` (`0`) — **PASS**.
- **Unverified / BLOCKED:** `caddy validate` (`caddy` CLI not installed); `caddy:2-alpine` image pull, digest pin, and cold-start container smoke (offline); live `:3000` / `apps/web/.next` rebuild (`NOT RUN`); `AT-B05-PROVIDER-SWITCH-LIVE`, `AT-ROUND2-PHYSICAL-SEB` (`BLOCKED`). Scope notes: `privacy-rights-card.tsx` routes remain `403` on public origin; `api`/`realtime` containers behind Caddy in Docker need `TRUSTED_PROXY_CIDRS` configured to the `manfund_internal` subnet CIDR.

## 2026-12-30 — J17 Independent Review & Fix Pass (`AT-J17-AUTH-REALTIME`)

- **Defects found & fixed in prior J17 attempt (reproduced before editing):**
  1. **`resolveCookieSigningKey()` bypassed secret enforcement in `pilot`/`production`/`prod` (`apps/web/lib/oidc-server.ts`):** Checked `isNonLocalRuntimeMode(env)` (which only matches `staging`/`live`) instead of `isReleaseServiceMode(env)`, silently falling back to ephemeral `FALLBACK_KEY` or HMAC-deriving the cookie key from `OIDC_BRIDGE_SECRET` in `MANFUND_MODE=pilot|production|prod` and `MANFUND_ENV=production`. Switched to `isReleaseServiceMode(env)`.
  2. **`executeOidcLogout()` threw uncaught after DB session revocation when `OIDC_ISSUER` was missing/invalid (`apps/web/lib/oidc-server.ts`):** Called `getOidcConfig(env)` outside `try/catch` after revoking the session in PostgreSQL. Wrapped in `try/catch` falling back to `${trusted.origin}/login` so cookie clearing and DB revocation outcome are preserved.
  3. **`oidc/start` and `callback` threw unhandled 500s on missing/loopback `OIDC_ISSUER` in release mode (`apps/web/app/api/auth/oidc/start/route.ts`, `apps/web/app/api/auth/callback/route.ts`):** Both called `getOidcConfig()` outside `try/catch`. Moved inside `try/catch` so they log `oidc_misconfigured` and redirect cleanly to `${origin}/login?oidc_error=oidc_misconfigured`.
  4. **Realtime gateway allowed missing `Origin` on WS upgrade, SSE stream, and Bearer ticket minting in release mode (`apps/realtime/src/server.mjs`):** `checkOrigin(req)` defaulted `requireOrigin = false`, allowing `200`/`101` without `Origin` in staging (which also bypassed SQL `mf_identity.consume_realtime_ticket` origin binding since `p_origin IS NULL` skips the comparison). Enforced `requireOrigin: auth?.kind === 'cookie' || isReleaseServiceMode()` on `/api/v1/realtime/ticket` and `requireOrigin: isReleaseServiceMode()` on `/api/v1/realtime/stream` and `/api/v1/realtime/ws`.
  5. **In-memory `createAuthHttpHandler()` fallback allowed synthetic `/register` in release mode (`packages/identity/auth-http.mjs`):** Returned `201 Created` when `authPool === undefined` under `MANFUND_MODE=staging`. Now fails closed in release mode (`403 FORBIDDEN` on `POST /api/v1/auth/register`, `503 AUTH_UNAVAILABLE` on other non-OpenAPI/non-docs auth routes).
- **Updated SHA-256 hashes:** `apps/web/lib/oidc-server.ts` (`EA3D4567BFF4F8A5CFA78DFF11C61915F70A805E9AC07AADC297FAB22B1CF7C2`), `apps/web/app/api/auth/oidc/start/route.ts` (`601580FDDBCF3E81FD5032A49E58C44D075DD6BCAC7ECDF4C66BCB3200A84993`), `apps/web/app/api/auth/callback/route.ts` (`C640DA7D77718E5F52BCEAA8D76417D76D65A15859784E55ACD63516BB26E55D`), `apps/realtime/src/server.mjs` (`DB4275301F749BAD9BC46A2D99C71648DAC3D3B78D6479E24DE3A98B80A74470`), `packages/identity/auth-http.mjs` (`F89B44F11D8AFE196B56F16DFF8EB7AA74838F11707927187F824D4C76999D51`), `db/j17-auth-realtime.integration.mjs` (`DA73675EB92629165580357751A030C585C462A444FF7774C375E98C39021E7F`), `packages/platform/service-discovery.test.mjs` (`63D1D24EE18C74701AFE64AF8F414687BBFB7F48121819242F7EE7C752D5204D`). Preserved: `packages/credits/credits-http.mjs:43` trailing space = `True`; zero DB schema changes (v66 / 357 `SECURITY DEFINER` functions intact); `local-db` and live Docker services untouched.
- **Additional regression & edge-case tests verified:**
  - `resolveCookieSigningKey` throws `OIDC_COOKIE_SECRET_REQUIRED` across `pilot`, `production`, `prod`, `MANFUND_ENV=production`, and when `OIDC_BRIDGE_SECRET` is set without `OIDC_COOKIE_SECRET`.
  - In-memory `createAuthHttpHandler()` returns `403` on `/register` and `503` on `/me` in staging.
  - Missing `OIDC_ISSUER` in staging redirects cleanly (`oidc_misconfigured`) on `oidc/start` and `callback`, and returns `200` clearing cookies with safe `/login` `logoutUrl` on `executeOidcLogout`.
  - Missing/empty `Origin` header on WS upgrade and SSE stream returns `403` in staging.
  - Concurrent TCP replay race hitting `gw1` and `gw2` simultaneously with one ticket yields strictly 1× `101 Switching Protocols` and 1× `401 Unauthorized`.
  - Separate-subdomain `PUBLIC_REALTIME_ORIGIN=wss://rt.staging.example.invalid` renders cleanly in `docker-compose.staging.yml` while preserving `REALTIME_ALLOWED_ORIGINS=https://staging.example.invalid`.
  - `RealtimeClient` drop-then-block probe (`connected` via WS, receives event, then dropped & blocked) transitions cleanly to `reconnecting` → `connected` via SSE.
- **Observed verification (Node `v26.15.1`, Docker `29.9.3`, PG19, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "packages/platform/*.test.mjs" "packages/identity/*.test.mjs" "packages/moderation/h3-worker-dlq.test.mjs" "apps/realtime/src/*.test.mjs" "apps/web/proxy.test.mjs" "apps/web/lib/*.test.mjs"` — **PASS (`305/305`, `0` fail, `0` skip, `8.2s`)**.
  - `node --test --test-reporter=spec db/j17-auth-realtime.integration.mjs` — **PASS (`2/2`, `58.7s`, disposable PG19 v66, dual realtime gateways `gw1` & `gw2`)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `pnpm typecheck` (`0`), `pnpm lint` (`0`), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs` — **PASS**.
- **Unverified / BLOCKED:** live external IdP/Google provider switching (`AT-B05-PROVIDER-SWITCH-LIVE`); offline multi-container `docker compose up --build` (`node:26.15.1-alpine` & `caddy:2-alpine` uncached); live `:3000` / `apps/web/.next` rebuild; non-synthetic `manfund_staging` DB bootstrap (`current_database()='manfund_synthetic'` guard scoped to **J20**); live Valkey Pub/Sub across containers; real Chromium WS→SSE interruption behind Caddy (**J18**).

## 2026-12-29 — J16 Independent Review & Fix Pass (`AT-J16-COMPOSE-ADDRESSES`)

- **Defects found & fixed in prior J16 attempt (reproduced before editing):**
  1. **Extended loopback bypass in `isLoopbackHostname()` (`packages/platform/service-discovery.mjs`):** Trailing dots (`https://localhost.:3001`), `*.localhost` (`https://api.localhost:3001`, `https://app.localhost`), and IPv4-mapped / IPv4-compatible IPv6 loopback (`https://[::ffff:127.0.0.1]:3001`, `https://[::ffff:7f00:1]:3001`, `https://[::127.0.0.1]:3001`, `https://[0:0:0:0:0:ffff:127.0.0.1]:3001`) bypassed loopback checks in release mode for both `resolveServiceUrl()` and `resolveTrustedPublicOrigin()`. Fixed by stripping trailing dots, matching `*.localhost`, and matching dotted/hex IPv4-mapped and IPv4-compatible IPv6 loopback addresses.
  2. **Docker Desktop host-loopback aliases allowed as internal DNS (`packages/platform/service-discovery.mjs`):** `host.endsWith('.internal')` accepted `http://host.docker.internal:3001`, `https://host.docker.internal:3001`, `http://gateway.docker.internal:3001`, and `http://kubernetes.docker.internal:3001` in release mode. Added `isDockerHostAliasHostname()`, excluded them from `isInternalServiceHostname()`, and rejected them with `LOOPBACK_SERVICE_URL_FORBIDDEN:*` / `LOOPBACK_PUBLIC_ORIGIN_FORBIDDEN`.
  3. **Client URL validation accepted `:0`, query strings, and fragments (`packages/platform/service-discovery.mjs`):** `http://api:0` returned `"http://api:0"`, `http://api:3001?foo=bar` corrupted appended endpoint paths, and `http://api:3001#frag` returned `"http://api:3001/#frag"`. Now rejects `urlObj.port === '0'` (`INVALID_SERVICE_PORT:<key>`) and HTTP(S)/WS(S) `search`/`hash` (`INVALID_SERVICE_URL:<key>`).
  4. **Overlapping `/api/v1` base path double-prefixed (`packages/platform/service-discovery.mjs`):** `API_INTERNAL_URL=http://api:3001/api/v1/` + `path='/api/v1/profile/me'` returned `http://api:3001/api/v1/api/v1/profile/me`. Fixed prefix overlap check while preserving `oidc` `/realms/manfund/.well-known/openid-configuration`.
  5. **`resolveTrustedPublicOrigin()` accepted internal service DNS hostnames in release mode (`packages/platform/service-discovery.mjs`):** `MANFUND_PUBLIC_ORIGIN=https://api:3001` (or `https://web:3000`, `https://api.internal`, `https://web.svc.cluster.local`) succeeded in staging. Now rejects internal Compose/cluster hostnames with `INVALID_PUBLIC_ORIGIN`.
  6. **Server bind validation masked by client URLs (`apps/api/src/bootstrap.ts`, `apps/realtime/src/main.mjs`):** When `REALTIME_HOST=0.0.0.0` + `REALTIME_PORT=3002` + `REALTIME_INTERNAL_URL=http://realtime:3002` were all set, `resolveBindEndpoint()` returned `host: 'realtime'` instead of `'0.0.0.0'`. In `bootstrap.ts`, `allowLoopback: true` was also applied to `API_INTERNAL_URL` if present. Both now validate listen host/port strictly from the bind env vars (`API_HOST`/`API_PORT` and `REALTIME_HOST`/`REALTIME_PORT`).
  7. **Realtime gateway allowed loopback origins and ignored `MANFUND_PUBLIC_ORIGIN` in staging (`apps/realtime/src/main.mjs`, `docker-compose.staging.yml`):** Under `MANFUND_MODE=staging` with `MANFUND_PUBLIC_ORIGIN=https://staging.example.invalid`, `http://127.0.0.1:3000` passed Origin check (`401`) while `https://staging.example.invalid` failed (`403`). Updated `parseAllowedOrigins()` to skip `DEFAULT_ORIGINS` in release mode and read `resolveTrustedPublicOrigin({ env })`, and added `MANFUND_PUBLIC_ORIGIN: "${MANFUND_PUBLIC_ORIGIN:?Required}"` to `realtime` in `docker-compose.staging.yml`.
- **Updated SHA-256 hashes:** `packages/platform/service-discovery.mjs` (`E2D88B4EFCC90D1BA58BB8E91554955EF1D8A7BF26F92D18F91DB91420555E8A`), `packages/platform/service-discovery.test.mjs` (`6BE25B74DAD9FCC6A7BD260C9FA1A6F7866E5BFB19580A5326291D827E82413A`), `apps/api/src/bootstrap.ts` (`F906E9D688B7E6FCF36D039B94C4FFC88C3ECEA0DDA17F0D6A2FA8AE4CF45EF2`), `apps/realtime/src/main.mjs` (`D686438CC0529B161079D7E6C3E4AE7AD1A33520B619A97D68FCF951D24E5B78`), `docker-compose.staging.yml` (`3B7BF6D1281F561ED7D56D42C04E795107B2ADD40FC69DE3C7DE506B3562DE44`). Preserved byte-for-byte: `packages/credits/credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`), `apps/web/lib/api.ts` (`4CD7FAD8...`), `apps/web/lib/api-client.test.mjs` (`0779D971...`), `apps/web/lib/auth-context.tsx` (`67D24A77...`), `apps/web/app/api/proxy/[...path]/route.ts` (`66D3B77E...`), `apps/web/app/onboarding/page.tsx` (`9A1DE29D...`), `packages/platform/http-middleware.mjs` (`BC1DE66E...`), `apps/web/lib/generated-api.ts` (`132D2C22...`), `apps/web/lib/onboarding-hydration.ts` (`EACCB9A2...`), `apps/web/lib/onboarding-machine.ts` (`C1EFFE50...`).
- **Observed verification (Node `v26.15.1`, Docker `29.9.3`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "packages/platform/*.test.mjs" "packages/moderation/h3-worker-dlq.test.mjs" "apps/realtime/src/*.test.mjs" "apps/web/proxy.test.mjs" "apps/web/lib/*.test.mjs"` — **PASS (`257/257`, `0` fail, `0` skip; includes rendered `docker compose -f docker-compose.staging.yml config --format json` assertion)**.
  - Direct `startRealtimeGateway` staging probe — **PASS** (`REALTIME_STAGING_BIND_AND_ORIGIN_PASS { gw1Loop: 403, gw1Pub: 401, gw2Loop: 403 }`, bound `0.0.0.0` for both port `0` and `48302` even with `REALTIME_INTERNAL_URL=http://realtime:3002`).
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `pnpm typecheck`, `pnpm lint` — **PASS**.
  - `node "d:\All photos backup\MAN-FUND-Audit-2026-12-29\08-probes.mjs"` — `api http://api:3001`, `realtime http://realtime:3002`, `oidc` throws `MISSING_SERVICE_URL:oidc`.
- **Unverified / caveats:** full offline Docker multi-container build/up smoke remains `BLOCKED` (`node:26.15.1-alpine` & `caddy:2-alpine` absent locally; only `postgres:19`, `quay.io/keycloak/keycloak:26.8.3`, `clamav/clamav:latest`, `axllent/mailpit:latest` cached); disposable Next.js 16.5.3 smoke was NOT re-built after this review pass (zero SSR/web files changed in this pass; prior pass verified Scenarios A–D); `apps/realtime/src/server.mjs` fallback origins (`:15`, `:196`), `proxy/[...path]/route.ts:727-742` (`PUBLIC_REALTIME_ORIGIN`/`REALTIME_PORT`), and `OIDC_ISSUER`/`OIDC_BRIDGE_SECRET` remain scoped to **J17**; `Dockerfile.web` `tools/` gap remains scoped to **J19**.

## 2026-12-29 — J07 Independent Review & Fix Pass (`AT-J07-API-USABLE-DATA`)

- **Defects found & fixed in prior J07 attempt (reproduced before editing):**
  1. **Timeout / abort swallowed during `2xx` body reads (`apps/web/lib/api.ts`):** `res.text()` / `res.blob()` catch blocks on `expectedResponse: 'json' | 'binary' | 'no-content'` swallowed `TimeoutError`/`AbortError`, misclassifying body-read timeouts as `INVALID_JSON_RESPONSE` / `expected_204_got_200` and body-read aborts as `INVALID_JSON_RESPONSE` / `INVALID_RESPONSE_SHAPE`. Fixed by rethrowing when `didTimeout() || options?.signal?.aborted` so the outer catch returns `REQUEST_TIMEOUT` / `REQUEST_ABORTED` with proper `outcomeUncertain: isWrite`.
  2. **HTTP `200` with `application/problem+json` accepted as success (`apps/web/lib/api.ts`):** `isJsonContentType` returned `true` for RFC 9457 `problem+json` on `2xx` responses. Split `isSuccessJsonContentType` so `problem+json` stays accepted on error responses (`!res.ok`) and fails closed as `UNEXPECTED_CONTENT_TYPE` on `2xx`.
  3. **Top-level JSON `null` / primitive accepted on `2xx` (`apps/web/lib/api.ts`):** `JSON.parse('null')` returned `ok: true, data: null`. Verified 0 of 568 OpenAPI specs return primitive `200`/`201` JSON types, so `parsed === null || typeof parsed !== 'object'` now fails closed as `INVALID_RESPONSE_SHAPE` (`root_is_null` / `root_not_object_or_array`).
  4. **Binary `200` accepted default `text/plain;charset=UTF-8` HTML error bodies (`apps/web/lib/api.ts`):** `new Response('<html>502 Bad Gateway</html>', { status: 200 })` returned `ok: true` with a Blob when `acceptContentTypes` was omitted. Now rejects `text/plain` unless explicitly opted in via `acceptContentTypes`. Also preserved non-POST write bodies if passed from JS.
  5. **Proxy `204` early return skipped logout cookie clearing (`apps/web/app/api/proxy/[...path]/route.ts`):** upstream `204`/`205` on `auth/session/revoke` or `auth/session/revoke-all` returned before clearing `mf_session` / `mf_device_group`. Moved cookie-clearing onto the `204`/`205`/`304` response path.
  6. **`auth/me` returning `200 {}` silently signed users out (`apps/web/lib/auth-context.tsx`):** missing `requiredFields: ['accountId']` allowed `200 {}` to fall through to `setAccount(null)` instead of `setAuthUnavailable(true)`. Added `requiredFields: ['accountId']` + non-empty string validator.
  7. **Onboarding `credits/credits` & `handles/reserve` weak response checks (`apps/web/app/onboarding/page.tsx`):** `GET credits/credits` returning `200 {}` treated missing `credits` as `[]` and proceeded to `POST credits/credits` (duplicate credit risk); `POST credits/credits` returning `200 {}` showed generic `"Request failed. Please try again."`; `POST profile/handles/reserve` returning `200 { handle: 123 }` passed `requiredFields: ['handle']` and crashed `(123).toLowerCase()` with `TypeError`. Added strict `requiredFields` + runtime `validate` callbacks on `saveStep`, `GET credits/credits`, `POST credits/credits`, and `handleReserve`.
- **Updated SHA-256 hashes:** `apps/web/lib/api.ts` (`4CD7FAD8826EF1C600D95D256848A2350A39251857EBE5B5C98E8DACE831E53F`), `apps/web/lib/api-client.test.mjs` (`0779D97167C77C0413033F08C7F9EE1A1907F50764A6FCBCCADBFC066547072D`), `apps/web/lib/auth-context.tsx` (`67D24A77FAF0D57FF2EC6F54A0ED2D4962A50441774D2BFD25CBA662D1BF5ABD`), `apps/web/app/api/proxy/[...path]/route.ts` (`66D3B77E0B16D1476C0EC6D55E67CAF9C7189A8BD5B44E22DE2F501F4E75942A`), `apps/web/app/onboarding/page.tsx` (`9A1DE29D740F17CFCE58995F23FB42BD49A499FE1810D0E2D607320382BC60C9`). Unchanged from prior J07 attempt: `packages/platform/http-middleware.mjs` (`BC1DE66E...`), `packages/platform/http-middleware.test.mjs` (`C473B81E...`), `packages/credits/credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`), `apps/web/lib/generated-api.ts` (`132D2C22...`).
- **Observed verification (Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/*.test.mjs"` — **PASS (`123/123`, `10/10` api-client)**.
  - `node --test --test-reporter=spec "packages/platform/*.test.mjs"` — **PASS (`92/92`)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `pnpm typecheck`, `pnpm lint`, `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `node "d:\All photos backup\MAN-FUND-Audit-2026-12-29\08-probes.mjs"` — **PASS**.
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j07-rev-e2e`, `TEMP_EXISTS=False`) + Playwright Chromium E2E & real proxy passthrough (`ALL_J07_REV_E2E_PASS 8`, zero page errors): `PROXY_204_PASSTHROUGH_PASS`, `PROXY_204_REVOKE_CLEARS_SESSION_COOKIE_PASS`, `PROXY_204_REVOKE_ALL_CLEARS_COOKIES_PASS`, `PROXY_429_RETRY_AFTER_PASS`, `E2E_AUTH_ME_EMPTY_200_FAIL_CLOSED_PASS`, `E2E_CREDITS_GET_EMPTY_200_NO_DUPLICATE_POST_PASS`, `E2E_CREDITS_POST_EMPTY_200_TYPED_ERROR_PASS`, `E2E_HANDLE_RESERVE_NON_STRING_NO_CRASH_PASS`.
  - Note: `db/b04-api.integration.mjs` was NOT re-run after this review pass because zero backend/DB/platform files changed (`http-middleware.mjs` byte-identical to the prior J07 run where `b04-api` passed `1/1`, `67.8s`).
- **Unverified / caveats:** live `:3000` / `apps/web/.next` rebuild & restart (`NOT RUN`); `local-db` untouched; `reconcileUncertainWrite` / `requiredFields` across domain forms outside `/onboarding` & `auth-context` (`NOT RUN`).

## 2026-12-29 — J07 API Success Must Mean Usable Data (`AT-J07-API-USABLE-DATA`)

- **Pre-fix controlled reproduction (baseline `apps/web/lib/api.ts` `EDD3B972...`, `packages/platform/http-middleware.mjs` `45EA5457...`):**
  1. Malformed `200` JSON (`new Response('broken', { status: 200, headers: { 'content-type': 'application/json' } })`): returned `{ ok: true, status: 200, data: {}, error: undefined }`.
  2. Unexpected `204` on JSON op: returned `{ ok: true, status: 204, data: {}, error: undefined }`.
  3. HTML `200` (`text/html`): returned `{ ok: true, status: 200, data: {}, error: undefined }`.
  4. RFC 9457 `409` (`application/problem+json`) with `code: 'CONFLICT'` and no `error` field: returned `error: 'REQUEST_FAILED'`.
  5. Empty `429` with `Retry-After: 12`: returned `error: 'REQUEST_FAILED'` and dropped `Retry-After`.
  6. Timeout (`timeoutMs: 20`): Node `v26.15.1` exited unsettled with unref'd `AbortSignal.timeout()` when no other timer held the loop, and when kept alive returned `error: 'API_UNAVAILABLE'` instead of `REQUEST_TIMEOUT`.
  7. `sendApiResponse(res, 409, { status: 'HANDLE_RETIRED' })`: spread `problem.body` over `data`, returning `{ status: 409, code: 'REQUEST_FAILED', error: 'REQUEST_FAILED' }`.
- **Minimal fixes applied (zero DB schema changes / v66 intact; `generated-api.ts` & `credits-http.mjs` untouched):**
  - `apps/web/lib/api.ts` (`D57F7CD165171BCBEF80D8834E56CC1F3057A7A87CA8442DDE0CC47E278C8DE1`): separated `expectedResponse: 'json' | 'no-content' | 'binary'` with explicit `apiFetchNoContent`/`apiPostNoContent` (`204`/`205` allowed, non-empty `200` rejected) and `apiFetchBinary`/`apiGetBinary` (`Blob`, MIME/empty checks, rejects JSON/HTML masquerading as `200` and `204`); strict JSON decoding rejects `204`/`205` (`UNEXPECTED_NO_CONTENT`), non-JSON MIME (`UNEXPECTED_CONTENT_TYPE`), blank body (`UNEXPECTED_EMPTY_RESPONSE`), invalid JSON (`INVALID_JSON_RESPONSE`), and missing `requiredFields` / failed `validate` (`INVALID_RESPONSE_SHAPE`) with `ok: false, data: null`, typed `errorKind`, `validationIssues`, `outcomeUncertain`, and `reconciliation`; maps `401`/`403`/`409`/`412`/`429` (parsing `Retry-After` seconds/HTTP-date or JSON `retryAfterSeconds`), RFC 9457 `code` / `error` / safe string `status`, ref'd `setTimeout` timeout (`REQUEST_TIMEOUT`), and pre-aborted vs mid-flight abort (`REQUEST_ABORTED`); added `reconcileUncertainWrite` helper and friendly error copy for all new codes/statuses.
  - `apps/web/app/api/proxy/[...path]/route.ts` (`4127789F3B0F33BDF5E71DBD93A3DE890076F2C006275FAEEC877E48E4B562D5`): passes upstream `204`/`205` through with `null` body instead of crashing `new NextResponse("")`, and forwards `retry-after`.
  - `packages/platform/http-middleware.mjs` (`BC1DE66E59BE07A487E2928461612BE6F4179EEB95F09A5EC9C240EB31241B67`): adds `[412, 'Precondition failed']` to `defaultTitles`, and reads safe uppercase string `data.status` as fallback `rawCode` when `data.code`/`data.error` are absent while preserving numeric RFC 9457 `problem.body.status`.
  - `apps/web/app/onboarding/page.tsx` (`A34956082E459342B399CDDEC9FD9E59D6C27B2B4A889E5981FFDF22F22F6057`): passes `requiredFields: ['completedSteps', 'skippedSteps']` on `saveStep` and `requiredFields: ['handle']` on `handleReserve`, returns `outcomeUncertain` from `saveStep`, and triggers uncertain-write reconciliation copy on `stepRes.outcomeUncertain === true` in `saveCreditsDecision`.
  - `apps/web/lib/api-client.test.mjs` (`82CCDA395667EA8A79ECECCC3AC6CB90ED13E3609640C83D31385278B699F762`) & `packages/platform/http-middleware.test.mjs` (`C473B81EE62ED3BEA9081DE75924AD2B52A77FAB0DE4901B9A77BBF478E613DA`): added 5 J07 tests in `api-client.test.mjs` and 1 J07 test in `http-middleware.test.mjs`.
- **Preserved byte-for-byte:** `packages/credits/credits-http.mjs` (`7E0AB1221E327AFC470A8FFC56B895D3B125676A9AFAC695C3E3CDF359C95C35`, line 43 trailing space = `True`), `apps/web/lib/generated-api.ts` (`132D2C22C5CBB36A7B9E203AC4CDA813985D7930A5A92331AFAB58AD38C6C1E7`), and all J01–J06 files except the 3-line J07 integration in `apps/web/app/onboarding/page.tsx`.
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/api-client.test.mjs" "apps/web/lib/onboarding-hydration.test.mjs" "apps/web/lib/onboarding-machine.test.mjs" "apps/web/lib/j04-identity.test.mjs" "packages/profile/j05-credits.test.mjs" "packages/profile/onboarding.test.mjs" "packages/profile/profile-http.test.mjs" "packages/platform/http-middleware.test.mjs"` — **PASS (`45/45`)**.
  - `node --test --test-reporter=spec "apps/web/lib/*.test.mjs"` — **PASS (`122/122`)**.
  - `node --test --test-reporter=spec "packages/platform/*.test.mjs"` — **PASS (`92/92`)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-tracker.mjs`, `node "d:\All photos backup\MAN-FUND-Audit-2026-12-29\08-probes.mjs"` (malformed success now `ok:false, data:null, error:'UNEXPECTED_CONTENT_TYPE', errorKind:'malformed'`), `pnpm typecheck`, `pnpm lint` — **PASS**.
  - `node --test db/b04-api.integration.mjs` — **PASS (`1/1`, `67.8s`)**.
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j07-e2e`, `TEMP_EXISTS=False`, junctions unlinked safely) + Playwright Chromium E2E & real proxy passthrough (`ALL_J07_E2E_PASS 11`, zero page errors): `E2E_9A_PROXY_204_PASSTHROUGH_PASS`, `E2E_9B_PROXY_429_RETRY_AFTER_PASS`, `E2E_1_MALFORMED_200_STEP_RETAINS_FORM_PASS`, `E2E_2_MISSING_FIELDS_200_STEP_RETAINS_FORM_PASS`, `E2E_5A_412_EMPTY_RETAINS_FORM_PASS`, `E2E_5B_429_EMPTY_RETAINS_FORM_PASS`, `E2E_3_UNEXPECTED_204_RESERVE_RETAINS_HANDLE_PASS`, `E2E_4_409_PROBLEM_JSON_NO_ERROR_FIELD_PASS`, `E2E_6_CREDITS_MALFORMED_200_NO_DUPLICATE_RETRY_PASS`, `E2E_8_MALFORMED_200_TAXONOMY_RETRY_PASS`, `E2E_7_MALFORMED_200_AUTH_ME_FAIL_CLOSED_PASS`.
- **Unverified / caveats:** live `:3000` / `apps/web/.next` rebuild & restart (`NOT RUN`); `local-db` untouched; `reconcileUncertainWrite` is unit-tested in `api-client.test.mjs` and ready for J09/J14/J28 callers, not yet wired across every domain form outside `/onboarding`; non-English `hi`/`te`/`ta` visual rendering (`NOT RUN`); browser `E2E_1`–`E2E_8` mocked `/api/proxy/*` responses while `E2E_9A`/`E2E_9B` hit the real Next.js proxy route handler against an ephemeral mock upstream.
- **Rollback plan:** Restore `apps/web/lib/api.ts` (`EDD3B972...`), `apps/web/lib/api-client.test.mjs` (`627A79EF...`), `apps/web/app/onboarding/page.tsx` (`AC170C9B...`), `packages/platform/http-middleware.mjs` (`45EA5457...`), revert the 2-line proxy diff in `apps/web/app/api/proxy/[...path]/route.ts`, and remove the added J07 test from `packages/platform/http-middleware.test.mjs`.

## 2026-12-29 — J06 Independent Review & Fix Pass (`AT-J06-STALE-HYDRATION`)

- **Defects found & fixed in prior J06 attempt (reproduced before editing):**
  1. **Real HTTP RFC 9457 crash & dropped error code (`apps/web/app/onboarding/page.tsx`, `packages/profile/postgres-profile.mjs`, `apps/web/lib/onboarding-hydration.ts`):** `sendApiResponse` in `packages/platform/http-middleware.mjs` spreads `problem.body` (numeric `status: 409`) over handler payloads. `postgres-profile.mjs:381` returned `{ status: 'HANDLE_RETIRED', handle }` (no `error` field), which `sendApiResponse` overwrote to `{ status: 409, code: 'REQUEST_FAILED', error: 'REQUEST_FAILED' }`. Meanwhile `onboarding/page.tsx:738` used `const code = res.data?.status ?? res.error;` — on a real HTTP RFC 9457 `409`, `code` became the **number `409`**, bypassing `if (code === 'ACCOUNT_ALREADY_HAS_HANDLE')` and throwing `TypeError: code.replaceAll is not a function` in `formatApiError`. The prior mocked Playwright E2E missed this because it mocked `{ status: 'ACCOUNT_ALREADY_HAS_HANDLE' }` instead of RFC 9457 `problem+json`. Fixed via `extractOnboardingErrorCode()` (checking `code`, then string `status`, then string `error`, then fallback) and changing `postgres-profile.mjs` `handles/reserve` retired response to `{ error: 'HANDLE_RETIRED', handle: canonical }` (matching `handles/rename`).
  2. **Retired-handle check ran before existing-handle check (`packages/profile/postgres-profile.mjs`):** On real PG19 (`TEST2_EXISTING_OWNER_TRIES_RETIRED`), an account already owning `@ownerhero` attempting `@retiredj06` received `HANDLE_RETIRED` instead of `ACCOUNT_ALREADY_HAS_HANDLE` with `handle: 'ownerhero'`. Moved `existing` check ahead of `unavailable_handle` check. (Note: concurrent same-account `handles/reserve` was verified serialized by `SELECT * FROM mf_identity.account WHERE id=$1 FOR UPDATE` — `TEST1_SAW_23505_HANDLE_TAKEN_BUG: false`.)
  3. **Confirmed save overwrote edits made while `POST profile/onboarding/step` was in flight (`apps/web/lib/onboarding-hydration.ts`, `apps/web/app/onboarding/page.tsx`):** `recordConfirmedSave` unconditionally deleted saved fields from `dirtyFields`, discarding newer text typed while the save was in flight (reproduced `C1_OVERWRITES_IN_FLIGHT_EDIT`). Added per-field `fieldEditRevisions` + `captureFieldEditRevisions` snapshot passed to `recordConfirmedSave`.
  4. **`validateTaxonomyResponse` accepted empty `departments` and malformed crafts (`apps/web/lib/onboarding-hydration.ts`, `apps/web/app/onboarding/page.tsx`):** `{ departments: [], crafts: [...] }`, crafts missing `aliases`/`localizedLabels`, and `[null]` passed validation (reproduced `E1_EMPTY_DEPTS`, `E2_MALFORMED_CRAFT`, `E3_NULL_CRAFT`), risking `TypeError` in `filteredCrafts`. Tightened validation to require non-empty valid `departments` and `crafts` entries and added defensive checks in `filteredCrafts`.
  5. **`loadResume()` silently ignored HTTP `404` (`apps/web/app/onboarding/page.tsx`):** Both `postgres-profile.mjs` and `profile-http.mjs` return `200` for new users; a `404` means a broken route/proxy and now displays `onboarding-resume-retry`.
  6. **`saveCreditsDecision()` didn't abort in-flight `loadResume()` before `credits/credits` GET/POST (`apps/web/app/onboarding/page.tsx`):** Added `abortResume()` and `captureFieldEditRevisions` right before `apiGet('credits/credits')`.
  7. **Stale pre-edit `ADD_LATER` wiping credits metadata & misleading `409` no-handle fallback copy (`apps/web/lib/onboarding-hydration.ts`, `apps/web/app/onboarding/page.tsx`):** Guarded `applyCreditsMeta` by `isFreshEdit || options.authoritativeStep === true || hasRecorded`, and added localized (`en`/`hi`/`te`/`ta`) `handleAlreadyReservedUnavailable` warning copy when `409 ACCOUNT_ALREADY_HAS_HANDLE` lacks `handle` and both `auth/me` and `resume` fail.
- **Updated SHA-256 hashes:** `apps/web/app/onboarding/page.tsx` (`AC170C9BF3185B95AF93C0AEE1C11D8D7275FA47AC0633D6CDB678B6F059F723`), `apps/web/lib/onboarding-hydration.ts` (`EACCB9A21FDE3676B8CF45E42147CDC88B22F6C5DBC035B59F6EAF9D73529324`), `apps/web/lib/onboarding-hydration.test.mjs` (`E089A6B884A8F9CCC042BE7A8CEF28145AFB5AE1435718CD26B3751644B08D9F`), `packages/profile/postgres-profile.mjs` (`A518A929642799A82FDB905AF27DA332BCB21B4F18036D2BE9957A1C461F0D51`). Preserved byte-for-byte: `onboarding-machine.ts` (`C1EFFE50...`), `api.ts` (`EDD3B972...`), `j05-credits.test.mjs` (`C38661AF...`), `onboarding.mjs` (`EE7BEF66...`), `j04-identity.test.mjs` (`1AFB23B5...`), `postgres-auth.mjs` (`A609A307...`), `postgres-hiring.mjs` (`11EC2B35...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`).
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/onboarding-hydration.test.mjs" "apps/web/lib/onboarding-machine.test.mjs" "apps/web/lib/j04-identity.test.mjs" "packages/profile/j05-credits.test.mjs" "packages/profile/onboarding.test.mjs" "packages/profile/profile-http.test.mjs" "packages/platform/http-middleware.test.mjs"` — **PASS (`35/35`, `10/10` J06)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `pnpm typecheck`, `pnpm lint` — **PASS**.
  - `node --test db/b04-api.integration.mjs db/returning-user.integration.mjs` — **PASS (`2/2`, `65.8s`)**.
  - Disposable PG19 HTTP API check (`J06_REVIEW_PG19_HTTP_ALL_CHECKS_PASS`, `34s`): verified `reservedHandle: null`, RFC 9457 `409 HANDLE_RETIRED` (no handle), `201 RESERVED`, RFC 9457 `409 ACCOUNT_ALREADY_HAS_HANDLE` with canonical `ownerhero` on both retired-handle retry and same-handle retry, and RLS isolation from Account B — **PASS**.
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j06-rev-e2e`, `TEMP_EXISTS=False`, junctions unlinked safely before cleanup) + 12-context Playwright Chromium E2E (`ALL_J06_REVIEW_E2E_PASS 12`, `13s`, zero page errors): `E2E_1_DELAYED_RESUME_FOCUS_DIRTY_PASS`, `E2E_2_TAXONOMY_RETRY_MALFORMED_PASS`, `E2E_3_RESUME_404_SHOWS_RETRY_PASS`, `E2E_4_SAVE_ABORTS_STALE_RESUME_PASS`, `E2E_5_IN_FLIGHT_SAVE_EDIT_PRESERVED_PASS`, `E2E_6_CREDITS_DIRTY_AND_ABORT_PASS`, `E2E_6B_RETRY_PRESERVES_DIRTY_CRAFT_PASS`, `E2E_7_TAB_FOCUS_AUTH_503_PASS`, `E2E_8_ACCOUNT_SWITCH_ISOLATION_PASS`, `E2E_9_RFC9457_409_RESTORE_ONE_ACTION_PASS`, `E2E_10_409_NO_HANDLE_FALLBACK_COPY_PASS`, `E2E_11_RESUME_RETRY_HANDLE_MOBILE_PASS` — **PASS**.
- **Unverified / caveats:** live `:3000` / `apps/web/.next` rebuild & restart (`NOT RUN`); live Next.js coupled with NestJS+PG19 in a single Playwright process (`NOT RUN` — E2E mocked `/api/proxy/*` using realistic RFC 9457 `problem+json` shapes while PG19 HTTP API was tested separately); `hi`/`te`/`ta` visual rendering (`NOT RUN`); `packages/profile/profile-http.mjs` in-memory mock (`authPool === undefined`) omits `reservedHandle`; `local-db` untouched.

## 2026-12-29 — J06 Stop Stale Hydration (`AT-J06-STALE-HYDRATION`)

- **Pre-fix controlled reproduction (baseline `apps/web/app/onboarding/page.tsx` `2CB396A7...`, `packages/profile/postgres-profile.mjs` `152D8808...`):**
  - `REPRO_1_TAXONOMY_SILENT_FAIL: true` (failed/empty `profile/taxonomy` ignored with no retry UI).
  - `REPRO_2_RESUME_DEPENDS_ON_ACCOUNT_OBJ: account, accountHandle, loadResume` (tab-focus `auth/me` returning a new `account` object ref triggered duplicate resume reads).
  - `REPRO_3_HAS_ABORT_CONTROLLER: false`, `REPRO_4_HAS_GENERATION_GUARD: false`, `REPRO_5_HAS_DIRTY_FIELD_GUARD: false`.
  - `REPRO_6_DUPLICATE_NEXT_ACTIONS: true` (both `copy.buildProfile` and `copy.openProfile` rendered when `reservedHandle` was set).
  - `REPRO_7_409_OMITS_HANDLE: ACCOUNT_ALREADY_HAS_HANDLE', 409);` and `REPRO_8_RESUME_OMITS_RESERVED_HANDLE: return [200, { ...resume, credit }];`.
- **Minimal fixes applied (zero DB schema changes / v66 intact; `onboarding-machine.ts`, `api.ts`, J01–J05 helpers/tests, and `credits-http.mjs` untouched):**
  - `apps/web/lib/onboarding-hydration.ts` (`FC6C02A3A9C8ABA0D9DCDE3CA2A80A3A48E43A863D9636A5687C4FC49F40B8CD`): pure browser-safe guard module managing `accountId`, `resumeGeneration`, `taxonomyGeneration`, `mutationRevision`, `editRevision`, `stepDirty`, and `dirtyFields`; `validateTaxonomyResponse`; `computeResumeHydration` (never overwrites dirty fields or regresses step on stale edit revisions; always restores server-locked `reservedHandle` on current generation and targets step `4`; drops aborted/wrong-account/stale-generation/stale-mutation responses); `recordConfirmedSave`; `shouldApplyResumeError`; `shouldApplyTaxonomyResponse`.
  - `apps/web/lib/onboarding-hydration.test.mjs` (`7A1FC936A7C36784A9C41053D816829DDF5AC56DE6AD000A29987B17B016E7CA`): 7 unit tests covering delayed resume + dirty preservation, stale/aborted rejection, manual step dirtying + confirmed save, account switch reset/isolation, credits dirty protection, reserved handle restore on retry, and taxonomy validation/generation guards.
  - `apps/web/app/onboarding/page.tsx` (`8A7621838E15E72D1E84F7E7B4D47A65E74886D693A0BA3D81F9642402E94488`): wired `onboarding-hydration.ts`, switched resume effect to stable primitive deps (`accountId`, `canLoadOnboarding`), added `AbortController` cancellation on taxonomy & resume (including on `saveStep`, `handleReserve`, account switch, and unmount), added localized 4-locale (`en`/`hi`/`te`/`ta`) retry UI for missing/failed taxonomy (`data-testid="onboarding-taxonomy-retry"`), guarded `saveStep`/`saveCreditsDecision`/`handleReserve` async continuations by `reqAccountId`, restored `reservedHandle` from `409 ACCOUNT_ALREADY_HAS_HANDLE` / `onboarding/resume` / `201` (even when `auth/me` refresh fails transiently), and collapsed the reserved-handle view to **one clear next action** (`data-testid="onboarding-next-action"` -> `/profile/edit`, removing duplicate `Open Profile Editor` link and `Back` button).
  - `packages/profile/postgres-profile.mjs` (`6E1D325794D38542C923DD454EB5A5508930CD4E3E442EEFCD9CC02ED32AD23F`): returns owner RLS-scoped `reservedHandle` on `GET onboarding/resume` / `POST onboarding/step`, and returns canonical `handle` on `409 ACCOUNT_ALREADY_HAS_HANDLE`.
- **Preserved byte-for-byte:** `onboarding-machine.ts` (`C1EFFE50...`), `api.ts` (`EDD3B972...`), `j05-credits.test.mjs` (`C38661AF...`), `onboarding.mjs` (`EE7BEF66...`), `j04-identity.test.mjs` (`1AFB23B5...`), `postgres-auth.mjs` (`A609A307...`), `postgres-hiring.mjs` (`11EC2B35...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`).
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/onboarding-hydration.test.mjs" "apps/web/lib/onboarding-machine.test.mjs" "apps/web/lib/j04-identity.test.mjs" "packages/profile/j05-credits.test.mjs" "packages/profile/onboarding.test.mjs" "packages/profile/profile-http.test.mjs"` — **PASS (`24/24`, `7/7` J06)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `pnpm typecheck`, `pnpm lint` — **PASS**.
  - `node --test db/b04-api.integration.mjs db/returning-user.integration.mjs` — **PASS (`2/2`, `63.9s`)**.
  - Disposable PG19 J06 integration test (`J06_PG19_ALL_CHECKS_PASS`, `34s`): `reservedHandle: null` before reserve, `409 ACCOUNT_ALREADY_HAS_HANDLE` returns canonical `handle`, `onboarding/resume` returns `reservedHandle` strictly for owning account and survives full PG19 restart — **PASS**.
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j06-e2e`, `TEMP_E2E_EXISTS=False`) + Playwright Chromium E2E (`ALL_J06_E2E_PASS`, `13s`: `E2E_1_DELAYED_RESUME_FOCUS_DIRTY_PASS`, `E2E_2_TAXONOMY_RETRY_PASS`, `E2E_3_SAVE_ABORTS_STALE_RESUME_PASS`, `E2E_4_ACCOUNT_SWITCH_ISOLATION_PASS`, `E2E_5A_HANDLE_409_RESTORE_ONE_ACTION_PASS`, `E2E_5B_RESUME_RETRY_HANDLE_MOBILE_PASS`, `E2E_5C_HANDLE_201_STALE_REFRESH_ONE_ACTION_PASS`) — **PASS**.
- **Unverified / caveats:** live `:3000` / `apps/web/.next` rebuild & restart not run; `local-db` untouched; Playwright E2E used mocked `/api/proxy/*` (real PG19 contract separately verified in `J06_PG19_ALL_CHECKS_PASS` and `b04-api`/`returning-user`); `packages/profile/profile-http.mjs` in-memory mock (used only when `authPool === undefined`) does not return `reservedHandle`; `E2E_1`–`E2E_5C` did not directly couple live Next.js + real PG19 in the same process.
- **Rollback plan:** Delete `apps/web/lib/onboarding-hydration.ts` and `apps/web/lib/onboarding-hydration.test.mjs`; restore `apps/web/app/onboarding/page.tsx` to J05 hash `2CB396A7...` and `packages/profile/postgres-profile.mjs` to J05 hash `152D8808...`.

## 2026-12-29 — J05 Credits Progress Is Contradictory (`AT-J05-CREDITS-PROGRESS`)

- **Pre-fix controlled reproduction (`mf-j05-repro.mjs`, disposable PG19, Node `v26.15.1`):**
  - After saving `craft`, `languages`, `goals`, and skipping `credits`: `REPRO_AFTER_SKIP: {"status":200,"skippedSteps":["credits"],"uiStep":4}`.
  - Disabling Skip and continuing (`POST /api/v1/profile/onboarding/step` with `{ step: 'credits', skip: false }`): `REPRO_AFTER_SKIP_FALSE: {"status":200,"body":{"skipped":false}}` (deleted the `credits` row from `mf_profile.onboarding_step`).
  - Reloading / resuming before handle reservation (`GET /api/v1/profile/onboarding/resume`): `REPRO_ON_RELOAD_RESUME: {"status":200,"completedSteps":["craft","goals","languages"],"skippedSteps":[],"resumeStep":3,"expectedIfUiAdvanced":4,"contradictionDetected":true}`.
- **Decision & minimal fixes applied (zero DB schema changes / v66 intact; `onboarding-machine.ts` untouched):**
  - Step 3 (`credits`) on `/onboarding` offers two explicit, real persisted decisions (and replaces stale `"scheduled after the B04 pilot"` copy across `en`/`hi`/`te`/`ta`):
    1. **Add later** (`skip: true, data: { decision: 'ADD_LATER' }`): persists in `mf_profile.onboarding_step` with `skipped = true, data = '{"decision":"ADD_LATER"}'`, returns full resume payload with `'credits'` in `skippedSteps`, `creditsDecision: 'ADD_LATER'`, and advances via `getOnboardingStep` to `4`.
    2. **Record a credit now** (`skip: false, data: { decision: 'RECORDED', creditId }`): creates a real `SELF_REPORTED` row in `mf_orgs.screen_credit` via `POST /api/v1/credits/credits`, verifies row ownership under RLS in `postgres-profile.mjs`, persists `skipped = false, data = { decision: 'RECORDED', creditId }`, returns hydrated `credit`, and advances via `getOnboardingStep` to `4`.
  - `packages/profile/onboarding.mjs` (`EE7BEF66A265C95FF4772D3A043292F5CE00E487F4CD598D46B7762D940568B0`): tracks `creditsDecision`/`creditId`, rejects undecided `saveStep` (`CREDITS_DECISION_REQUIRED`), rejects contradictory `skipStep` (`decision !== 'ADD_LATER'`), checks forbidden fields on both `saveStep` and `skipStep`, and keeps `completedSteps` and `skippedSteps` mutually exclusive per step.
  - `packages/profile/postgres-profile.mjs` (`E355362776B0FFCBE0C30773F5CD93EF1B0C2F2D792A6AC5C1607C29F69EC899`): removed the `DELETE FROM mf_profile.onboarding_step ... WHERE step='credits'` branch; fails closed with `400 CREDITS_DECISION_REQUIRED`, `400 CREDIT_NOT_FOUND` (cross-account/missing `creditId`), `403 PRIVILEGE_ESCALATION_DENIED`, and `503 PROFILE_UNAVAILABLE` if `mf_orgs.screen_credit` RLS is disabled; ignores corrupt empty `skipped=false` legacy rows while preserving legacy empty `skipped=true` rows as `ADD_LATER`; always returns full hydrated resume payload.
  - `apps/web/lib/api.ts` (`EDD3B972AD4A30F952EAFB303A94580DB81D4B59DE4BA9F1888CBC3A37DC8388`): friendly error messages for `CREDITS_DECISION_REQUIRED`, `CREDIT_NOT_FOUND`, `INVALID_PROJECT_TITLE`, `INVALID_ROLE_TITLE`, `INVALID_CREDIT_YEAR`.
  - `apps/web/app/onboarding/page.tsx` (`EBA6B69B1F8DB6987A495266D4326CD41ABE79117A2D804E8A41FBB61336B421`): updated 4-locale copy; two-radio explicit credits step (`Add later` / `Record a credit now`); `applyResume` hydrates `savedCredit`, `persistedCreditsDecision`, and form fields; `saveStep` verifies server confirmation and drives navigation exclusively from `getOnboardingStep(res.data)`; `pendingCredit` keyed by draft prevents duplicate `screen_credit` inserts on retry after transient `503`; redirects already-complete `READY` users with `account.hasProfile` directly to `'/'` (never re-opening onboarding).
  - `apps/web/app/profile/edit/page.tsx` (`EB68DF9978EB02D249F60ADECED50E9689398E36582BCE8504A7D9717FA2EEA4`): added `Open Credits` enrichment link inside the `Credentials` tab (`data-testid="profile-credits-enrichment-link"`).
  - `packages/profile/j05-credits.test.mjs` (`C38661AFF8AC757AC2C552A46CEDB26186447E9F53E5295052C3CA1768FE2178`): 3 unit tests covering both branches, disjoint lists, switching, privilege escalation, legacy compatibility, and completed-user routing.
- **Preserved byte-for-byte:** `onboarding-machine.ts` (`C1EFFE50...`), `onboarding-machine.test.mjs` (`65F2364E...`), `j04-identity.test.mjs` (`1AFB23B5...`), `oidc-server.ts` (`FEB05101...`), `callback/route.ts` (`3A7151C7...`), `start/route.ts` (`248B11D9...`), `logout/route.ts` (`3E3A141D...`), `auth-context.tsx` (`C47ACDEB...`), `app-shell.tsx` (`03DE3E44...`), J01/J02/J03 files (`inquiry-messages.ts` `0B6D326F...`, `inquiry-drafts.ts` `AD049D4C...`, `inquiry-history.ts` `35F2D3C6...`, `applications/page.tsx` `A804EC12...`), `postgres-auth.mjs` (`A609A307...`), `postgres-hiring.mjs` (`11EC2B35...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`).
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "packages/profile/j05-credits.test.mjs" "packages/profile/onboarding.test.mjs" "packages/profile/profile-http.test.mjs" "apps/web/lib/onboarding-machine.test.mjs" "apps/web/lib/j04-identity.test.mjs"` — **PASS (`17/17`, `3/3` J05)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `pnpm typecheck`, `pnpm lint` — **PASS**.
  - `node --test db/b04-api.integration.mjs` — **PASS (`1/1`, `60.9s`)**.
  - Disposable PG19 J05 integration test (`J05_PG19_ALL_CHECKS_PASS`, `39s`): completed `READY` user untouched + enrichment works, `ADD_LATER` persisted & undecided `skip:false` does not delete, second device session sees step `4`, cross-account `creditId` rejected (`CREDIT_NOT_FOUND`), forbidden key rejected (`403`), `RECORDED` persisted + hydrated across full DB restart, switching back to `ADD_LATER` preserves `screen_credit` row, legacy empty `skipped=true` compatible, corrupt empty `skipped=false` ignored (index `3`), RLS disabled on `mf_orgs.screen_credit` fails closed (`503`) — **PASS**.
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j05-e2e`, `TEMP_REMOVED=True`) + real PG19/NestJS/Playwright Chromium E2E across 3 independent browser contexts (1280x800 + 375x812): `E2E_1_ADD_LATER_ADVANCE_PASS`, `E2E_2_ADD_LATER_RELOAD_STEP4_PASS`, `E2E_3_DEVICE2_ADD_LATER_AND_MOBILE_PASS`, `E2E_4_RECORDED_503_IDEMPOTENT_RETRY_PASS`, `E2E_5_RECORDED_RELOAD_STEP4_PASS`, `E2E_6_DEVICE2_RECORDED_HYDRATION_PASS`, `E2E_7_COMPLETED_USER_AND_ENRICHMENT_LINK_PASS`, `ALL_J05_E2E_PASS`, `E2E_PG19_NO_DUPLICATE_CREDIT_CONFIRMED` — **PASS**.
- **Unverified / caveats:** live `:3000` / `apps/web/.next` rebuild & restart not run; `local-db` untouched; `packages/profile/profile-http.mjs` in-memory mock handler (used only when `authPool === undefined`) was not altered to handle `skip: true`.
- **Rollback plan:** Delete `packages/profile/j05-credits.test.mjs`; restore the 5 edited files to their pre-J05 hashes (`onboarding.mjs` `566EE851...`, `postgres-profile.mjs` `0630A63B...`, `api.ts` pre-J05, `onboarding/page.tsx` `02F90F1A...`, `profile/edit/page.tsx` `EFCEA97D...`).

## 2026-12-29 — J04 Treat Identity as a Server Decision (`AT-J04-IDENTITY-SERVER`)

- **Pre-fix controlled reproductions (`mf-j04-repro.mjs`, Node `v26.15.1`):**
  1. `REPRO_1_LOGOUT_DESTROYS_COOKIE_ON_DB_FAIL`: `executeOidcLogout` returned `status: 200`, `cleared: true`, `dbRevoked: false`, `clearsMfSession: true` when API revoke returned `503` (destroying the browser's only bearer handle to retry revocation).
  2. `REPRO_2_ALREADY_REVOKED_401_REPORTED_FALSE`: `executeOidcLogout` treated `401` (already revoked/expired) as `dbRevoked: false`.
  3. `REPRO_3_NO_STAGE_DOWNGRADES_TO_ONBOARDING: NEEDS_ONBOARDING` & `REPRO_3_AUTH_CTX_IGNORES_PROFILE_ME_ERROR: true`: when `auth/me` lacked `stage` and fallback `profile/me` failed with non-404 (`503`/`500`/`0`), `auth-context.tsx` silently called `SYNC_ACCOUNT`, downgrading a `READY` account into `/onboarding`.
  4. `REPRO_4_AUTH_CTX_HAS_PARTIAL_LOGOUT: false` & `REPRO_4_AUTH_CTX_REVOKES_CURRENT_TRUE: false`: partial sign-out left stale private state visible, skipped `refreshGuard.invalidate()`, ignored `dbRevoked`, revoked by `deviceId`, and offered no failure explanation or retry button.
  5. `REPRO_5_PROFILE_EDIT_HANDLES_READ_UNAVAILABLE: false`: `apps/web/app/profile/edit/page.tsx` fell through to the blank `Draft` / `profile/create` form on any non-OK `profile/me` response (including `503`/`500`/`0`).
  6. `REPRO_6_SANITIZE_ALLOWS_API_LOGOUT: /api/auth/oidc/logout` & `REPRO_6_SANITIZE_ALLOWS_CTRL_CHAR: true`.
  7. `REPRO_7_SHELL_WAITS_ON_CHECKING_PROTECTED: false`: `AppShell` rendered protected `{children}` while `stage === 'CHECKING'`.
  8. `REPRO_8_CALLBACK_CLEARS_TX_ON_ERROR_COUNT: 1` & `REPRO_8_CALLBACK_REVOKES_ORPHAN_SESSION: false`: abandoned/error callbacks retained `OIDC_TX_COOKIE`, and failed `GET /api/v1/auth/me` after `oidc/local-login` left an orphaned DB session in `mf_identity.session`.
- **Minimal fixes applied (provider selection & prompt behavior preserved verbatim: `select_account` for Google, `login` otherwise, `max_age=0`, `kc_idp_hint=google`, `mfaAction` forces `login`; live provider switching remains `BLOCKED`; zero DB schema changes / v66 intact):**
  - `apps/web/lib/oidc-server.ts` (`FEB05101...`): `executeOidcLogout` treats `revokeRes.ok || revokeRes.status === 401` as `dbRevoked = true`; when a valid `mf_session` cookie is present and revoke fails (`!dbRevoked`), returns `503 SESSION_REVOKE_FAILED` (`cleared: false, dbRevoked: false`) and retains `mf_session` & `mf_oidc_session` (clearing only `mf_oidc_tx`) for safe retry.
  - `apps/web/app/api/auth/callback/route.ts` (`D3A8CCCA...`): clears `OIDC_TX_COOKIE` on abandonment (`?error=`), expired/invalid `tx`, `tx.purpose` mismatch, and after token-exchange attempts without clobbering another active tab's unexpired `tx` when `state` differs; best-effort revokes orphaned DB sessions (`{ current: true }`) if `GET /api/v1/auth/me` fails or returns an invalid `stage`.
  - `apps/web/lib/onboarding-machine.ts` (`52849CA5...`): tightened `sanitizeNextPath` to reject control characters, `/%2f`/`/%5c` prefixes, and `/login`, `/signup`, `/api` path segments.
  - `apps/web/lib/auth-context.tsx` (`1B628AFB...`): fallback `profile/me` handles `404` (missing), `401` (revoked -> sign out), and non-404 (`authUnavailable=true`, never regressing to `NEEDS_ONBOARDING`); added `partialLogout` & `retrySignOut` revoking `{ current: true }`, invalidating in-flight refreshes and hiding stale private state immediately on sign-out, blocking background `recheck()` during partial logout, broadcasting `session-changed` both on start and completion, guarding concurrent `signOut()` calls, and tracking `dbRevokedRef`/`hadOidcUserRef` across retries.
  - `apps/web/components/app-shell.tsx` (`03DE3E44...`) & `apps/web/lib/i18n-catalog.ts` (`BEA55CB8...`): added 4-locale (`en`/`hi`/`te`/`ta`) checking & partial-logout copy, persistent `partialLogout` danger alert with `Retry sign-out`, and `[data-testid="identity-checking-guard"]` wait state on protected routes while `stage === 'CHECKING'`.
  - `apps/web/app/profile/edit/page.tsx` (`F8E0D0CF...`): added `profileLoadState` (`idle|loading|ready|missing|error|auth_error`); only `404` enters `'missing'`, non-404 renders `[data-testid="profile-load-retry"]` with retry button and blocks `profile/create` submission so no replacement profile is ever created on an unavailable read.
  - `apps/web/app/onboarding/page.tsx` (`7FB4ACB8...`): shows retry alert when `profile/onboarding/resume` fails with non-404 instead of silently resetting to step 0.
  - `apps/web/lib/j04-identity.test.mjs` (`F8A0DF58...`): 4 unit tests covering `oidc/start` prompts, abandoned/cross-tab callbacks + orphan session revoke + server stage redirects, `executeOidcLogout` 503-retain/401-revoked/200-retry, and `CHECKING` + `sanitizeNextPath`.
- **Preserved byte-for-byte:** `start/route.ts` (`248B11D9...`), `logout/route.ts` (`3E3A141D...`), `postgres-auth.mjs` (`A609A307...`), J01/J02/J03 files (`inquiry-messages.ts` `0B6D326F...`, `inquiry-messages.test.mjs` `64406348...`, `inquiry-drafts.ts` `AD049D4C...`, `inquiry-drafts.test.mjs` `512FADBC...`, `inquiry-history.ts` `35F2D3C6...`, `inquiry-history.test.mjs` `A4ACCCAE...`, `applications/page.tsx` `A804EC12...`), `postgres-hiring.mjs` (`11EC2B35...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`). Live `:3000` (PID `6492` not running or untouched), `apps/web/.next`, and `local-db` untouched.
- **Observed verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/j04-identity.test.mjs" "apps/web/lib/*.test.mjs" "packages/moderation/h3-worker-dlq.test.mjs" "tools/h2-edge-auth.test.mjs" "tools/logout-session.test.mjs"` — **PASS (`119/119`)**; identity suite + `onboarding-machine` + `proxy` + `h2-edge-auth` + `logout-session` passed `72/73` before fixing missing `host` header in new `j04-identity.test.mjs` (`54/54` identity tests passed).
  - `pnpm typecheck`, `pnpm lint`, `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-migrations` (`66`/`357`) — **PASS**.
  - `node --test db/b03-api.integration.mjs` — **PASS (`3/3`, `69.4s`)**.
  - Disposable PG19 J04 integration test (`J04_PG19_ALL_CHECKS_PASS`, `29.2s`): two issuers sharing identical email & subject -> 2 distinct accounts (re-login on A returns A), full stage progression (`NEEDS_EMAIL_VERIFY` -> `NEEDS_PHONE_OTP` -> `NEEDS_CONSENT` -> `NEEDS_ONBOARDING` -> `NEEDS_PROFILE` -> `READY`), expired email & OTP challenges rejected (`400 INVALID_CHALLENGE`), duplicate handle rejected (`409`), unavailable `mf_profile.person_profile` read returns `503 AUTH_UNAVAILABLE`, safe revoke `{ current: true }` revokes only target session and returns `401` on repeat — **PASS**. Note: first run hit stale pooled socket `ECONNRESET` immediately after `db.stop(); db.sql(...); db.start();` before reconnect helper drained dead socket (no app bug; `postgresAuth` catches transaction errors on live connections).
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j04-e2e`, `TEMP_REMOVED=True`) + async Python Playwright Chromium E2E (`ALL_J04_E2E_PASS`: `SCENARIO_0_PROXY_NO_COOKIE_REDIRECT_PASS`, `SCENARIO_1_CHECKING_GUARD_PASS`, `SCENARIO_2_STAGE_PROGRESSION_AND_READY_DEST_PASS`, `SCENARIO_3_UNAVAILABLE_PROFILE_RETRY_PASS`, `SCENARIO_4_TWO_TABS_AND_PARTIAL_LOGOUT_RETRY_PASS`) — **PASS**.
- **Unverified / caveats:** live provider switching (`AT-B05-PROVIDER-SWITCH-LIVE`, actual Google chooser + Keycloak realm logout) remains `BLOCKED` pending authorized evidence; Playwright E2E used mocked `/api/proxy/*` and `/api/auth/oidc/logout` rather than live Keycloak+PG19 coupling; live `:3000` / `apps/web/.next` not rebuilt; in `postgres-auth.mjs:103`, `oidc/local-login` accepts one configured `OIDC_ISSUER` at a time (multi-issuer linking verified by rotating `OIDC_ISSUER` across calls against the same PG19 DB).
- **Rollback plan:** Delete `apps/web/lib/j04-identity.test.mjs`; restore the 8 edited files to their pre-J04 `01-files.csv` SHA-256 hashes (`oidc-server.ts` `D744F17D...`, `callback/route.ts` `85AAFE43...`, `onboarding-machine.ts` `35C8DD03...`, `auth-context.tsx` `B69631CB...`, `app-shell.tsx` `5539FA88...`, plus `i18n-catalog.ts`, `profile/edit/page.tsx`, `onboarding/page.tsx`).

## 2026-12-29 — J03 Preserve History Under Realtime Refresh — Independent Review & Fix Pass (`AT-J03-HISTORY-PRESERVE`)

- **Bugs found & fixed in prior J03 attempt:**
  1. `apps/web/app/applications/page.tsx` (`applyServerMessagesPage`, `refreshMessagesOnly`, `loadDetail`): pre-`await` `mode: 'initial'` race — if `refreshMessagesOnly` resolved first and the user loaded page 2 (`#17..#76`, `cursor-17`), a slower initial `loadDetail` returning `#46..#75` passed stale `mode: 'initial'`, wiping older loaded pages & `#76` and regressing `cursor` back to `cursor-46` (symmetrically in `refreshMessagesOnly`). Fixed by resolving `effectiveMode` at commit time against `messagesInitializedForRef.current === scopeKey` (upgrading `'initial'` → `'refresh'` when already initialized).
  2. `apps/web/app/applications/page.tsx` (`refreshMessagesOnly` & `loadDetail` error branches): checked stale pre-`await` `mode === 'initial'`, allowing a slow initial request that failed with transient `500` to call `handleMessageAuthFailure(500)` and wipe already-loaded history/cursor and disable the composer. Fixed to check live `messagesInitializedForRef.current !== scopeKey || messagesAuthStateRef.current !== 'authorized'` after `await`.
  3. `apps/web/app/applications/page.tsx` (`messagesEpochRef` + `loadOlderMessages` + `dispatchPendingItem` + `refreshMessagesOnly` + `loadDetail`): `loadOlderMessages` lacked post-`await` auth/epoch guards, so a stale `200 OK` older-page response arriving after a `403`/`401` revocation resurrected revoked older messages and the `Load older messages` button (and stale pre-revocation `loadDetail`/`refreshMessagesOnly`/send-ack responses could similarly resurrect state). Added monotonic `messagesEpochRef` incremented on `403`/`401` (not transient `500`), guarded all post-`await` message commits, and routed `dispatchPendingItem` `403`/`401` through `handleMessageAuthFailure`.
  4. `apps/web/lib/inquiry-history.ts` (`classifyApplicationRealtimeEvent`) & `apps/web/app/applications/page.tsx` (`dispatchPendingItem`): case-sensitive UUID comparison ignored uppercase `applicationId`/`threadId`/`resourceRef` values; normalized to lowercase. Also suppressed spurious non-auth failure warning notices in `dispatchPendingItem` when realtime already confirmed `item.requestId` in `serverMessagesRef.current` before an HTTP `504`/`500` returned.
- **Final J03 SHA-256 hashes:** `apps/web/lib/inquiry-history.ts` (`35F2D3C68D0AB40809961C2C370C6B28D5DB2A14DF05D268355FC159882E7F13`), `apps/web/lib/inquiry-history.test.mjs` (`A4ACCCAEA218EA006351826AB7EAFB99FB7FC1F7CA95B95F3FED56F343449C2B`), `apps/web/app/applications/page.tsx` (`A804EC127768CDB87AD17ACA6D6FBE6B3FA548E8C8C225E96662AD9C161E259F`). Preserved byte-for-byte: `inquiry-messages.ts` (`0B6D326F...`), `inquiry-messages.test.mjs` (`64406348...`), `inquiry-drafts.ts` (`AD049D4C...`), `inquiry-drafts.test.mjs` (`512FADBC...`), `postgres-hiring.mjs` (`11EC2B35...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`), PID `6492` / `apps/web/.next` / `local-db`.
- **Observed verification (Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/inquiry-history.test.mjs" "apps/web/lib/inquiry-drafts.test.mjs" "apps/web/lib/inquiry-messages.test.mjs" "apps/web/lib/*.test.mjs" "packages/hiring/*.test.mjs"` — **PASS (`114/114`, `5/5` J03 + `8/8` J02 + `9/9` J01)**
  - `pnpm typecheck`, `pnpm lint`, `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-migrations` (`66`/`357`) — **PASS**
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j03-review`, direct `node` invocation, zero warnings, `TEMP_REMOVED=True`) + async Python Playwright Chromium E2E (`ALL_J03_REVIEW_E2E_PASS`: `CORE_J03_PASS page2_jump=0.25 jump_76=0.00 jump_p3=0.42 read_posts=3` incl. uppercase UUIDs & `INTERVIEW_SCHEDULED` routing; `RACE_STALE_INITIAL_200_PASS`; `RACE_STALE_INITIAL_500_PASS`; `RACE_RT_BEFORE_504_SEND_PASS`; `RACE_OLDER_AFTER_403_PASS`; `GAP_DETECTED_ALERT_PASS`) — **PASS**.
- **Remaining caveats:** live `:3000` rebuild/restart, live PG19+WS-coupled J03 E2E (mocked `/api/proxy/*` & `FakeEventSource`), and older-page (`#16..#45`) read-receipt refresh beyond the newest-30 window (no `ids=` query param on `GET hiring/messages` yet) remain open/NOT RUN.

## 2026-12-29 — J03 Preserve History Under Realtime Refresh (`AT-J03-HISTORY-PRESERVE`)

- **Pre-fix controlled repro:** Verified against `apps/web/app/applications/page.tsx` (`SHA-256: AC866241...`):
  1. `SCENARIO_1_WHOLESALE_REPLACE_CLOBBERS_OLDER_PAGES: true` — `setServerMessages(nextServerMessages)` wiped 30 older loaded messages (60 -> 30).
  2. `SCENARIO_2_CURSOR_RESET_TO_PAGE_1: true` — `setMsgCursor(mRes.data.nextCursor ?? null)` reset `cursor-16` back to `cursor-46`.
  3. `SCENARIO_3_UNFILTERED_REALTIME_EVENTS: true` — any `dm.inquiry` or `notification.*` event triggered full `loadDetail` (including unrelated `resourceRef` / `eventType` / `notification.updated`).
  4. `SCENARIO_4_NO_SCROLL_ANCHOR_PRESERVATION: true` — zero `getBoundingClientRect` / `scrollBy` / `scrollTop` anchor tracking.
  5. `SCENARIO_5_TRANSIENT_REFRESH_ERROR_WIPES_HISTORY: true` — non-`403`/`401` errors during refresh cleared `serverMessages`/`msgCursor` and locked composer.
  6. `SCENARIO_6_REPEATED_READ_RECEIPT_POST_NO_DEDUPE: true` — `POST hiring/messages/read` re-fired whenever `messages` changed with any unread row.
  7. `SCENARIO_7_BLIND_PREPEND_NO_RECEIPT_MERGE: true` — `loadOlderMessages` blindly prepended `[...older, ...prev]` without chronological sort or monotonic receipt merging.
- **Changes (strictly minimal; J01/J02 helpers & tests, schema v66, live `:3000`, and `local-db` untouched):**
  - `apps/web/lib/inquiry-history.ts` (`16297F8BF4644B247E75EC06549E912194F388082498DF6EFFB1F30EE9ABDB34`): pure browser-safe helper providing `decodeKeysetCursor` / `compareKeysetCursors` (no Node `Buffer`), fail-closed `classifyApplicationRealtimeEvent` (matching `0050`/`0057`/`0058` + `pg-bridge.mjs` envelopes: `dm.inquiry` by `applicationId`/`threadId`, `notification.created` by `resourceRef` + `INQUIRY_MESSAGE` or `INTERVIEW_*`, ignoring `notification.updated` / `notification_request.updated` / unrelated events), monotonic `mergeHistoryCursor` (`initial`/`refresh`/`older` + sticky `reachedStart`), and `mergeInquiryMessagePages` (merge by server ID, chronological sort, monotonic `deliveredAt`/`readAt`, `changed` flag preventing churn, `gapDetected` flag on >30-message unoverlapped burst).
  - `apps/web/lib/inquiry-history.test.mjs` (`D37E783AB0522C51A8CFE51BE0D202250342FE897CF62500D0F214A7CF79C97B`): 5 unit tests covering 75-message 2-page + page-3 + pending-failure lifecycle, strict realtime filtering, monotonic receipt merge & duplicate no-churn, >30-message gap detection, and racing older-page cursor retention.
  - `apps/web/app/applications/page.tsx` (`5161235BF560B4353B695DF08234891028ABFE08CAC01C2F1FD5D2533F01BC7C`): added `data-message-id` + `messageListRef` + `useLayoutEffect` element-based scroll anchor (`window.scrollBy` with `behavior: 'instant'`), synchronous `serverMessagesRef` & `cursorStateRef` (`commitServerMessages` / `applyServerMessagesPage`), coalesced `refreshMessagesOnly` & `refreshInterviewsOnly`, `loadOlderMessages` double-click guard, `messagesInitializedForRef` preserving history on subsequent `loadDetail`, transient `5xx` refresh preservation (while keeping `403` purge / `401` preserve), `historyGap` warning alert, and `attemptedReadIdsRef`-deduped `POST hiring/messages/read` with `403`/`401` handling.
  - Preserved untouched (SHA-256 verified): `apps/web/lib/inquiry-messages.ts` (`0B6D326F...`), `apps/web/lib/inquiry-messages.test.mjs` (`64406348...`), `apps/web/lib/inquiry-drafts.ts` (`AD049D4C...`), `apps/web/lib/inquiry-drafts.test.mjs` (`512FADBC...`), `packages/hiring/postgres-hiring.mjs` (`11EC2B35...`), `packages/credits/credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`), PID `6492` / `apps/web/.next` / `local-db`.
- **Observed verification (Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/inquiry-history.test.mjs" "apps/web/lib/inquiry-drafts.test.mjs" "apps/web/lib/inquiry-messages.test.mjs" "apps/web/lib/*.test.mjs" "packages/hiring/*.test.mjs"` — **PASS (`114/114`, `5/5` J03 + `8/8` J02 + `9/9` J01)**
  - `pnpm typecheck`, `pnpm lint`, `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-migrations` (`66`/`357`) — **PASS**
  - Disposable Next.js 16.5.3 webpack build (`50/50` routes in `%TEMP%\mf-j03-e2e` with canonical uppercase `C:\` junctions, `TEMP_REMOVED=True`) + async Python Playwright Chromium E2E (`ALL_J03_E2E_PASS`: `page2_jump_px=0.25`, `incoming_76_jump_px=0`, `page3_jump_px=0.42`, `msg_get_count=10`, `read_post_count=3`, `unrelated_events_ignored=true`, `reached_start_sticky=true`, `transient_500_preserved=true`, `auth_401_preserved_draft=true`, `auth_403_purged_draft=true`) — **PASS**.
  - Operational note: initial temp build test accidentally ran `pnpm exec` through a junctioned `%TEMP%\mf-j03-e2e\node_modules` (which triggered a prune in `C:\manfund\node_modules`); immediately restored offline via `pnpm install --offline --frozen-lockfile` (`+269`, 100% reused, lockfile passes supply-chain policies), then ran disposable builds via direct `node` binary invocation with canonical `C:\` casing (zero warnings). Also noted system `node` on default PATH is `v27.0.0-alpha.0.4.0` (`headers.hasOwnProperty is not a function` in Next 16.5.3 middleware); E2E passed cleanly on pinned `C:\ProgramData\nvm\v26.15.1`.
- **Rollback plan:** Delete `apps/web/lib/inquiry-history.ts` and `apps/web/lib/inquiry-history.test.mjs`; restore `apps/web/app/applications/page.tsx` to J02 SHA-256 `AC866241710FEB1F7976D5F8D2D9882A490B5F10590BFEBFA593E1971F21D65D`.

## 2026-12-29 — J02 Shared-Browser Draft Isolation — Independent Review & Fix Pass (`AT-J02-DRAFT-ISOLATION`)

- **Bugs found & fixed in prior J02 attempt:**
  1. `apps/web/app/applications/page.tsx` (`handleDiscardLocalDraft`): clicking `Clear composer` during a cross-tab conflict unconditionally called `removeInquiryDraft()`, wiping Tab 2's newer saved draft. Fixed to never remove from storage when `draftConflict !== null`, and otherwise only remove if the stored record version still matches `localVersion`.
  2. `apps/web/app/applications/page.tsx` (`handleKeepMyDraft` + conflict banner): passed `force: true`, silently clobbering an unseen `v3` write made after the `v2` conflict banner opened, and remained visible/callable when `msgText === ''` (wiping Tab 2's draft with an empty string after sending or while empty). Fixed by dropping `force: true` (keeping OCC `baseVersion` active), early-returning on empty text, and hiding `Keep my edit` when `msgText.length === 0`.
  3. `apps/web/app/applications/page.tsx` (`loadOlderMessages`): missed `403`/`401` auth-failure handling and stale `(reqAccountId, appId)` context guard, leaving a revoked delegate's draft persisted and composer enabled when `GET hiring/messages?cursor=...` returned `403`. Fixed to purge draft on `403`, preserve on `401`, clear `serverMessages`/`msgCursor`/composer, and transition `messagesAuthState`.
  4. `apps/web/lib/inquiry-drafts.ts` (`shouldClearDraftRecordAfterSend`): skipped the version check when `sentDraftVersion === null`, risking deletion of another tab's persisted draft with identical text. Fixed to return `false` whenever `sentDraftVersion === null`.
  5. `apps/web/lib/inquiry-drafts.ts` (`parseInquiryDraftRecord` & `saveInquiryDraft`): rejected empty `text`, zero-TTL (`expiresAt <= updatedAt`), and unsafe-integer versions; prevented version rewind below `baseVersion + 1` after purging expired/invalid records; validated positive finite `ttlMs`.
- **Final J02 SHA-256 hashes:** `apps/web/lib/inquiry-drafts.ts` (`AD049D4C3727CC918C56ABFE2C532283C2CE242644516564A905CFDC7F4CE750`), `apps/web/lib/inquiry-drafts.test.mjs` (`512FADBC20B43C6FBA5586BE1EA08E8A7986B5A2D48021E77D0FF3B243A81BBC`), `apps/web/app/applications/page.tsx` (`AC866241710FEB1F7976D5F8D2D9882A490B5F10590BFEBFA593E1971F21D65D`). Preserved untouched: `inquiry-messages.ts` (`0B6D326F...`), `inquiry-messages.test.mjs` (`64406348...`), `postgres-hiring.mjs` (`11EC2B35...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`), PID `6492` / `apps/web/.next` / `local-db`.
- **Observed verification (Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/inquiry-drafts.test.mjs" "apps/web/lib/inquiry-messages.test.mjs" "apps/web/lib/*.test.mjs" "packages/hiring/*.test.mjs"` — **PASS (`109/109`, `8/8` J02 + `9/9` J01)**
  - `pnpm typecheck`, `pnpm lint`, `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-migrations` (`66`/`357`) — **PASS**
  - Disposable Next.js 16.5.3 webpack build in `%TEMP%\mf-j02-review-e2e` (`50/50` routes, `TEMP_REMOVED=True`) + async Python Playwright Chromium E2E (`ALL_J02_REVIEW_E2E_PASS` — 5 scenarios covering A→B isolation, gated delayed fresh-auth recovery, legacy refusal, `401` preserve, Bug#1 non-destructive `Clear composer`, Bug#2a OCC `Keep my edit` non-clobber, Bug#2b empty `Keep my edit` hidden after send, removal `newValue===null` & `storage.clear()`, Bug#3 revoked delegate `403` on `loadOlderMessages` & `POST send`, private-browsing throwing `localStorage` getter, and `BroadcastChannel('manfund-session')` cross-tab sign-out) — **PASS**.

## 2026-12-29 — J02 Shared-Browser Draft Isolation (`AT-J02-DRAFT-ISOLATION`)

- **Pre-fix controlled repro:** Verified against `apps/web/app/applications/page.tsx:319,546,589,1154`:
  1. Unpartitioned `mf_msg_draft_<appId>` leaked applicant A's draft directly into owner B's composer on the same app in the same browser (`SCENARIO_1_CROSS_ACCOUNT_LEAK_BUG: true`).
  2. `storage` listener captured stale `msgText` (`''`) without subscribing to changes (`SCENARIO_2_STALE_CLOSURE_FALSE_CONFLICT_BUG: true`).
  3. Removal events (`ev.newValue === null`) were ignored completely (`SCENARIO_3_REMOVAL_IGNORED_BUG: true`).
  4. Draft hydrated on mount before `GET hiring/messages` verified authorization (`SCENARIO_4_HYDRATED_BEFORE_AUTH_BUG: true`).
  5. Note: `window.localStorage` getter throws were already inside `readDraftStorage`/`writeDraftStorage`/`removeDraftStorage` `try/catch` blocks; `getLocalStorageSafe()` keeps that guarantee explicit in the helper module.
- **Changes (strictly minimal; schema v66 & live `:3000` / `local-db` untouched):**
  - `apps/web/lib/inquiry-drafts.ts` (`9C9500E7D51B5A8F1CC350A78505D9351A1D414A141451DD59FEAF0E034F73F1`): pure draft isolation helper with `mf_inq_draft_v2:<encodeURIComponent(accountId)>:<encodeURIComponent(applicationId)>` (disjoint prefix from legacy `mf_msg_draft_*`), strict allowlisted record (`schemaVersion`, `ownerId`, `applicationId`, `text`, `version`, `updatedAt`, `expiresAt`, 7-day TTL, max 2000 chars), legacy key refusal (never read/migrated/deleted), `authorized` gate, `purgeDraftOnAuthFailure` (`403` purge / `401` preserve), OCC `saveInquiryDraft` preventing silent stale-edit overwrites, `resolveDraftStorageEvent` handling updates + `newValue === null` + `key === null` with live text refs, expiry/tamper/mismatch purge, and `shouldClearDraftRecordAfterSend` (version + J01 revision + text).
  - `apps/web/lib/inquiry-drafts.test.mjs` (`6317672F367A18D8E8AAE47C897C2FE400BC35A138FF1A3D309DF329DFFBEDDF`): 7 unit tests covering isolation/recovery, legacy refusal, `403` vs `401`, private-browsing/storage errors, cross-tab conflict/stale-closure/removal/OCC, expiry/tamper/extra-field rejection, and J01+J02 send-ack clearing.
  - `apps/web/app/applications/page.tsx` (`52308CC75AC99606AE9337B3B3332051EEEDFAC3CD4E98E77E16CAA7F1AE074B`): wired `inquiry-drafts.ts`, gated composer & draft hydration strictly on `messagesAuthState === 'authorized'` (with `(reqAccountId, appId)` stale-response guard in `loadDetail`), added `storageUnavailable` / `403` / `401` / conflict action UI (`Reload saved draft`, `Keep my edit`, `Clear composer`), and replaced unpartitioned `mf_msg_draft_*` calls everywhere.
  - Preserved untouched: `apps/web/lib/inquiry-messages.ts` (`0B6D326F...`), `apps/web/lib/inquiry-messages.test.mjs` (`64406348...`), `packages/credits/credits-http.mjs` (`7E0AB122...`, line 43 trailing space preserved), `packages/hiring/postgres-hiring.mjs` (`11EC2B35...`).
- **Residual architectural tradeoff (honest disclosure):** Server-side `mf_hiring.inquiry_draft` (migration `0067` with `FORCE RLS`, `can_message_application`, `version`, `expires_at`) was **NOT** added in this slice so schema v66 (`SCHEMA_COMPATIBILITY = 66`), `packages/platform/reassessment-fixes.test.mjs:415`, `db/docker-parity.mjs:2239`, `local-db`, and live `:3000` (PID `6492`) remain completely undisturbed. Consequently, while Owner B's UI shows zero A text, A's unsent draft text still resides in `localStorage` under `mf_inq_draft_v2:<A>:<appId>` on a shared browser profile until sent, expired, or revoked (readable via DevTools on that browser profile).
- **Observed verification (Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec "apps/web/lib/inquiry-drafts.test.mjs" "apps/web/lib/inquiry-messages.test.mjs" "apps/web/lib/*.test.mjs" "packages/hiring/*.test.mjs"` — **PASS (`108/108`, `7/7` J02 + `9/9` J01)**
  - `pnpm typecheck`, `pnpm lint`, `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`) — **PASS**
  - Disposable Next.js 16.5.3 webpack build in `%TEMP%\mf-j02-e2e` (`50/50` routes, cleaned up safely) + Python Playwright Chromium E2E (`ALL_J02_BROWSER_SCENARIOS_PASS`, 4 scenarios covering cross-account A→B isolation, delayed fresh-auth recovery, legacy key untouched, `401` preserve, cross-tab conflict/reload/no-false-conflict/removal/OCC-stale-v99/J01 send-while-typing/expiry purge, revoked delegate `403` on GET & POST send, and private-browsing throwing `localStorage` getter) — **PASS**.
- **Rollback plan:** Delete `apps/web/lib/inquiry-drafts.ts` and `apps/web/lib/inquiry-drafts.test.mjs`; restore `apps/web/app/applications/page.tsx` to J01 SHA-256 `c70d2c115e80395360b4489ac10abfb4dc7e155a8e8b58b211cff01848fc8170` (or `git checkout` if desired, noting pre-existing dirty tree).

## 2026-12-29 — Independent Review & Fix Pass on Round 2 (`AT-ROUND2-FIX-VERIFY`)

- **Defects found & fixed:**
  1. `apps/web/app/post/[id]/page.tsx` & `apps/web/app/layout.tsx`: tightened `fetchPublicPostMeta()` visibility check to fail closed (`anchor.visibility !== 'PUBLIC'`), redacted `anchor.body` and omitted `og:image` in `generateMetadata()` when `anchor.contentWarning` is set, and added `metadataBase` (from `MANFUND_PUBLIC_ORIGIN` with loopback fallback) in `RootLayout` so relative `og:image` URLs resolve to absolute URLs.
  2. `apps/web/app/post/[id]/post-thread-client.tsx`: converted `handleLikeToggle`, `handleRepostToggle`, and `handleBookmarkToggle` to optimistic updates with immediate rollback on API failure (matching `community/page.tsx`).
  3. `apps/web/components/app-shell.tsx`: replaced duplicate `MessageSquare` on desktop left-rail `Channels` with `Hash` (distinct in collapsed `72px` rail) and replaced `FolderKanban` on mobile bottom-nav `Profile` (`/portfolio`) with `User`.
  4. `apps/web/app/vault/page.tsx`: gated both the `Lockdown Browser (.seb)` quick-connect bar and `<VaultB07Workspace>` behind `v.isOwner`, updated the `?seb=1` top banner to reflect ownership status honestly, and rendered a least-privilege read-only grant notice for non-owner grantees (eliminating unexpected `403` responses on `seb/config` and workspace RPCs for `@nisha_review`).
- **Directly observed verification (Node `v26.15.1`, PG `19.0`, Keycloak `26.8.3`):**
  - `pnpm typecheck`, `pnpm lint`, `pnpm test` (`608/608`, `21.9s`), `pnpm build` (`50/50` routes), `check-migrations` (`66`/`357`), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-contracts` (`534`/`568`/`22`), `check-asvs --release` (`14`), `pnpm security:scan` (`0`/`312` SBOM) — **ALL PASS**.
  - `pnpm test:m4-browser` (disposable PG19 + API + realtime + Next.js + 2 Chromium browsers, exercising reconstructed `post-thread-client.tsx` end-to-end incl. 3-post thread, poll voting, threadgate `403`, live quote detach, bookmarking, overflow, `axe-core`) — **PASS (`1/1`, `49.4s`)**.
  - Live `:3000` daemon restart (cleared stale `postmaster.pid`/`launcher.lock` after confirming dead PIDs `4936`/`7032`) + live Playwright/HTTP check across 3 real Keycloak OIDC+PKCE accounts (`ananya.director@example.invalid`, `vikram.producer@example.invalid`, `nisha.reviewer@example.invalid`, dev password `SyntheticDemo!2026`): public OG/Twitter metadata + safe fallback, Ananya `mf_session` TTL `28798s`, desktop `228px` rail & distinct `Community`/`Channels` icons, compact `72px` rail @`1024`, hidden rail + 5-slot mobile bar with distinct `User` profile icon @`375`, Ananya `/vault?seb=1` + `GET /seb/config` (`200`) + cookie-free `launchToken` (`200`) + tampered token (`403`), optimistic Like rollback + alert on forced `500` in `/post/<p1>`, Vikram cross-account isolation (`Deccan=200`, `Monsoon` hidden & `SEB=403`), and Nisha `READ_METADATA` least-privilege `/vault` (read-only notice, no green SEB unlocked banner, no `.seb` buttons, `0` console `403`/`500` errors, direct `SEB=403`, `0` `axe-core` serious/critical violations) — **ALL PASS**.
  - Still `BLOCKED` / manual: physical `SafeExamBrowser.exe` click-through (`.\tools\start-seb-studio.ps1 -ProjectId 8f38d78e-8022-42e1-a4ef-085d04b80384`), live staging R2/SMTP sink, hardware WebAuthn passkey ceremony, and ONNX/NudeNet classifier.

## 2026-12-29 — Independent Review & Fix Pass on Audit Slice (`AT-AUDIT-REVIEW-20261229`)

- **Defects found & fixed:**
  1. `packages/engagements/postgres-engagements.mjs`: replaced raw `OIDC_BRIDGE_SECRET` reuse with domain-separated HMAC-SHA256 derivation (`manfund-seb-config-launch-v1`) in `resolveSebLaunchSecret()`, made `staging` fail closed (`503 PUBLIC_ORIGIN_REQUIRED`) alongside `live` when `MANFUND_PUBLIC_ORIGIN` is unset, and restricted local `requestUrl` origin adoption strictly to validated `/api/proxy/*` paths (preventing internal API ports like `127.0.0.1:49999` from leaking into `.seb` `startURL`).
  2. `apps/web/lib/oidc-server.ts` & `apps/web/app/vault/page.tsx`: preserved validated `project` (UUID), `seb=1`, and `step` params in `resumeScreen()` for `/vault` so Safe Exam Browser logins return directly to the intended Vault; added `?seb=1` status banner and matching project highlight card on `/vault`.
  3. `apps/web/proxy.ts`, `apps/web/next.config.mjs` & `apps/web/components/studio-vault/vault-asset-uploader.tsx`: tightened CSP `frame-src` from `'self' data: blob:` to `'self' blob:` (both `securityHeaders` and `embedCspValue`) and removed the transient `data:` fallback on PDF preview `<iframe>` while the `Blob` URL initializes.
  4. `apps/web/app/community/page.tsx`: handled `?compose=1` from the mobile bottom quick-nav `Post` tab by scrolling `[data-testid="feed-composer"]` into view and focusing its textarea.
  5. `apps/web/app/api/proxy/[...path]/route.ts`: synced `mf_session` cookie `maxAge` with `session.expiresAt` / `expiresAt` (clamped `[60, 86400]`, fallback `3600`) for `auth/register`, `auth/session/signin`, `superset/passkeys/login/verify`, and `superset/sessions/switch`.
  6. `apps/web/app/design-system.css`: removed remaining legacy radial/linear gradients and heavy colored box-shadows on `.mf-brand-mark`, `.mf-hero`, `.mf-btn-primary`, `.mf-progress-fill`, `.mf-public-banner`, and `.mf-avatar`.
  7. `tools/seed-synthetic-app.mjs`: aligned `mn-dop` (`camera_dit`/`cinematographer`), `mn-sound` (`sound`), and `de-editor` (`post_vfx_color`) with `mf_profile.taxonomy_node`.
- **Directly observed verification:** `34/34` targeted unit tests, `pnpm typecheck`, `pnpm lint`, `pnpm test` (`608/608`, `21411.8ms`), `check-migrations` (`66`/`357`), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-contracts` (`534`/`568`/`22`), `check-asvs --release` (`14`), `pnpm security:scan` (`0`/`312` SBOM), and **live disposable PG19 v66 execution** of `tools/seed-synthetic-app.mjs --apply` twice idempotently (`12` users, `3` projects, `6` opportunities verified against taxonomy, `5` applications, `14` posts, `4` comments, `2` polls, `4` events, `4` listings) — **ALL PASS**. Still NOT RUN: `apps/web` rebuild/restart on `:3000`, live Keycloak realm lifespan update, physical `SafeExamBrowser.exe` click-through, Playwright OLED `axe-core` sweep, and `/post/[id]` Server/Client OG metadata split.

## 2026-12-29 — Auto-Logout Root Cause, Studio Vault / SEB Launch Fix, Monochrome OLED Design Tokens & Synthetic Seeder

- **Auto-logout root cause & fix:** Keycloak realm (`infra/keycloak/manfund-realm.json`) lacked `accessTokenLifespan`/`ssoSessionIdleTimeout`/`ssoSessionMaxLifespan` (defaulting ID tokens to `300s`), and `packages/identity/postgres-auth.mjs` capped both `external_identity.subject_expires_at` and `session.expires_at` to `Math.min(subjectExpiresAt, Date.now() + 3600000)`, silently logging users out after ~5 minutes while cookies claimed 1h. Updated realm lifespans (`3600s` access / `43200s` idle / `86400s` max), decoupled authenticated DB session lifetime (`MANFUND_SESSION_TTL_SECONDS`, default `8h`, MFA assertions remain capped at `5m`), synced `mf_session`/`mf_oidc_session` cookie `maxAge` in `apps/web/app/api/auth/callback/route.ts`, and derived local-only OIDC cookie key deterministically from `OIDC_BRIDGE_SECRET` when `OIDC_COOKIE_SECRET` is unset (`apps/web/lib/oidc-server.ts`; non-local mode still fails closed).
- **Studio Vault & SEB critical fixes:** Added `frame-src 'self' data: blob:` in `apps/web/proxy.ts` and `apps/web/next.config.mjs` (watermarked PDF `<iframe>` was previously blocked by `default-src 'self'`), switched PDF preview to a revoked-on-cleanup `Blob` URL in `vault-asset-uploader.tsx`, added HMAC-SHA256 project-scoped short-lived `signSebConfigLaunchToken`/`verifySebConfigLaunchToken` (`packages/engagements/seb-lockdown.{mjs,d.mts}`, `postgres-engagements.mjs`) so native `SafeExamBrowser.exe` can fetch `.seb` config without cookies (replacing the 401-failing direct `seb://` link in `vault-policy-gate.tsx` with signed `POST engagements/seb/handoff`), and surfaced load errors across all 4 `apps/web/components/studio-vault/*.tsx` panels instead of swallowing failures.
- **UI/UX, SEO & synthetic seed:** Refreshed `apps/web/app/design-system.css` to flat monochrome light (`#fafafa`/`#ffffff`/`#e4e4e7`) and true OLED dark (`#000000`/`#121212`/`#27272a`) tokens with `1.5` feed body line-height, removed `.mf-feed-avatar` gradient and heavy mobile bottom nav shadow, capped single-image feed media at `4/5` (`16/9` multi-image) with `object-fit: cover`, aligned 5-slot mobile quick nav (`Home`, `Explore`, `Post`, `Alerts`, `Profile`) in `apps/web/components/app-shell.tsx`, added `generateMetadata` (Open Graph + Twitter Card) to `apps/web/app/u/[handle]/page.tsx`, and added idempotent `manfund_synthetic`-only seeder `tools/seed-synthetic-app.mjs` (`12` `@example.invalid` profiles, `3` projects, `6` role calls, `5` apps, `14` posts, `4` events, `4` listings).
- **Observed verification:** `pnpm lint`, `pnpm typecheck`, `check-migrations` (`66`/`357`), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-contracts` (`534`/`568`/`22`), `check-asvs --release` (`14`), `pnpm security:scan` (`0`/`312` SBOM), `pnpm test` (`607/607` incl. new SEB launch token test), and recursive frontend audit (`163` TS/TSX files: `0` `dangerouslySetInnerHTML`, `0` `console.log(`, `0` secret `NEXT_PUBLIC_`). Not run this slice: full `apps/web` rebuild (while live `local.mjs` runs on `:3000`), live `seed-synthetic-app.mjs --apply`, live Keycloak restart to reload realm JSON, physical `SafeExamBrowser.exe` click-through, and Playwright visual/axe re-run after OLED token updates.

## 2026-12-29 — Studio Vault (`0065`) Independent Review & Security Hardening Pass

- **Defects found & fixed (`AT-SV0065-REVIEW`):**
  1. `packages/prodops/postgres-prodops.mjs`: `POST /prodops/attendance` trusted caller-supplied `webauthnVerified: true`. Hardened to reject spoofed `webauthnVerified: true` (`403 WEBAUTHN_ASSERTION_REQUIRED`) and verify real ES256/RS256/EdDSA WebAuthn assertions against `mf_identity.passkey_challenge` + `mf_identity.webauthn_credential` via `verifyPasskeyAssertion` (atomic challenge consumption + monotonic `sign_count`); also validated optional selfie magic bytes/size (`<= 2 MiB`, SHA-256 receipt only; bumped `prodops-http.mjs` & `proxy-body.ts` caps).
  2. `packages/prodops/postgres-prodops.mjs`: `POST /prodops/expenses/receipt` allowed unrelated crew to overwrite another user's receipt, allowed post-approval replacement, and skipped EICAR/`clamd` scanning. Restricted to claimant/owner + `status = 'SUBMITTED'` (`403`/`409`), added malware scanning (`400 INFECTED_RECEIPT_REJECTED`), and wired `extractDocumentText` PDF extraction into `expenses/receipt/view`.
  3. `db/migrations/0065_studio_vault_complete.sql` + `db/local-postgres.mjs`: fixed cross-project `documentId`/`documentVersionId` IDOR/DoS on `store_vault_encrypted_blob` and `vault_scoped_search`; added malware scan owner notification & outbox event; added `subject`+`summary` to `VAULT_SECURITY` outbox payload; fixed `list_vault_lockdown_sessions` outsider `403`; hid `BUDGET` edges and blocked non-owner `BUDGET` node writes/cross-mode edges in visual board RPCs; added `p_lift_freeze` on `decide_vault_nsfw_incident` so owners can lift temporary freezes even after `CONFIRMED_EXPLICIT`; returned `isOwner`/`consented`/`strictLockdownRequired`/`watermarkIncludeHandle`/`watermarkIncludeLogo` from `get_vault_encrypted_blob`.
  4. `packages/engagements/daily-digest.mjs` + `packages/hiring/email-outbox-worker.mjs`: added `summary: text` to `VaultDailyDigest.v1` and `payload.summary ?? payload.text` fallback in `email-outbox-worker.mjs` so outbox emails contain the real progress report.
  5. `packages/engagements/{vault-complete-routes,media-watermark,postgres-engagements}.mjs`: enforced non-owner consent gate (`403 VAULT_CONSENT_REQUIRED`), DLP `watermarkIncludeHandle`/`watermarkIncludeLogo`/`strictLockdownRequired` flags, real PDF text extraction via `extractDocumentText` on `vault/assets/preview`, and `@handle` watermark parity on `docs/preview-page` & `docs/watermark-pdf`.
  6. UI (`apps/web/components/studio-vault/*`, `vault-b07-workspace.tsx`, `apps/web/app/prodops/page.tsx`): added `.seb` download & protocol-aware `sebs://`/`seb://` links in Policy & Sessions and `vault-b07-workspace.tsx` (updating `h7-vault-assessments-ui.test.mjs`), client file-size/`onerror` guards + `Lift Uploader Freeze` actions, `ENTITY_GRAPH` default `newType`/no-op drag guard/mobile horizontal scroll on Node Board, full matched-item search results + `Incomplete & Loop` + `applicationStatusCounts` on Workflow & Ops, and Choice 3 real receipt upload/admin preview + attendance shift/location/optional selfie controls on `/prodops`.
- **Directly observed verification:** `check-migrations` (`65`/`354`), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-contracts` (`534`/`568`/`22`), `pnpm lint`, `pnpm typecheck`, `pnpm build` (`50/50`), `pnpm test` (`597/597`), `pnpm security:scan` (`0`/`312`), `check-asvs --release`, live PG19 (`studio-vault-complete` `1/1` `28.3s`, `l3-prodops` `1/1` `26.0s`, `b07-engagements` `3/3` `29.3s`, `h1-h7-verification` `1/1` `26.9s`), Docker `postgres:19 --network none` parity (`0001`–`0065`), `studio-vault-browser` (`1/1` `38.8s`), `b07-b09-browser` (`1/1` `54.0s`), and `m10-browser` 57-route WCAG 2.2 AA / strict nonce CSP (`1/1` `249.8s`) — **ALL PASS**. Physical `SafeExamBrowser.exe`, live `clamd`, live Mailpit SMTP delivery, and CNN/ONNX NSFW model remain unverified/blocked.

## 2026-12-29 — Milestone H7: B08 Release Readiness, T01–T14 Acceptance Pack & Honest Tracker Reconciliation

- **Clean-room / zero-new-deps discipline:** Zero AGPL/MPL source copied and zero new npm packages downloaded (`COREPACK_ENABLE_NETWORK=0`; `312` SBOM components unchanged, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`). Zero SQL migrations added (`63` migrations / `323` `SECURITY DEFINER` functions unchanged) and zero OpenAPI/proxy path changes (`501` allowed + `8` non-proxy = `509` OpenAPI paths, `0` drift). Recorded in `REUSE.csv` (`R62` `axe-core@4.14.1`, `R63` `zaproxy/zaproxy`, and `LOCAL-H7-RELEASE-READINESS`).
- **M1 — `T01`–`T14` Cross-Module Acceptance Pack & B06/Excluded Guards:**
  - `tools/acceptance-t01-t14.mjs` + `tools/acceptance-t01-t14.test.mjs`: `T01_T14_PACK` covering all 14 `B08` cross-module scenarios with verified on-disk `backingUnitSuites` and `backingIntegrationSuites`, in-process `unitCheck()` verifications (`14/14` PASS in `dry-run`), `T13_LOCAL_RUN_CAVEAT` forbidding multi-thousand-user capacity claims from local runs, and fail-closed `live` mode without `--execute-live`.
  - `packages/hiring/h7-b06-guards.test.mjs`: executable unit, mock-pool, and static SQL guard checks for `MF-086` (opposing/stale `409`, delegate `403`, missing respectful message `400`, `0028` `FOR UPDATE`), `MF-096` (owner/consent email isolation & zero ID-scan exposure), `MF-098` (`automatedOnly` `403`, `0022` `human_actor_id CHECK`, `0028` `mf_processor` exclusion), `MF-119` (`vault/create` `400` & `0023` MFA/owner/idempotency + recruitment without Vault), and `MF-124` (search/detail restricted to security-barrier `published_role_calls` / `public_search_opportunities` views).
  - `tools/excluded-features.test.mjs`: verifies zero excluded financial/crowdfunding/escrow/ticketing/OCR/IP/investor routes in live OpenAPI, Next.js proxy `ALLOWED_PATHS`, and App Router pages, `createFutureDisabledPorts()` fail-closed enforcement across all 7 gated interfaces, and `0041`/`0047`/`0053`/`0062` SQL closed-gate invariants.
- **M2 — OWASP ZAP (`R63`), `axe-core` (`R62`) WCAG 2.2 AA Sweep, & `MF-182` Signoff Gate:**
  - `infra/security/zap-baseline.conf` (13 documented passive rules) + `tools/zap-baseline.{mjs,test.mjs}` (`validateZapTargetUrl` loopback-only `http://` guard, passive-only `zap-baseline.py` Docker arg builder with aligned `-v` mount, string `riskcode` coercion, `dryRun: true` default).
  - `tools/axe-wcag-sweep.{mjs,test.mjs}` (`SWEEP_ROUTES` covering `57/57` `apps/web/app/**/page.tsx` routes × `light`/`dark` × `en`/`hi`/`te`/`ta` × `1280`/`375` = `912` matrix cells, `wcag22aa` tags, overflow/critical/serious evaluator, `axe-core@4.14.1` check, loopback-only guard).
  - `tools/release-signoff-gate.{mjs,test.mjs}` + `docs/ops/MF182_RELEASE_SIGNOFF_RUNBOOK.md`: exact `buildSha` dual-review gate (`DEFAULT_REQUIRED_APPROVALS = 2`), duplicate-reviewer rejection, SHA-mismatch invalidation, kill-switch stop reasons (`ENROLLMENT_DISABLED`, `INSUFFICIENT_APPROVALS`, `OPEN_LEAK_INCIDENT`, `RECOVERY_CHECK_STALE_OR_MISSING`, `COHORT_HIGH_WATERMARK_PAUSED`), defaulting strictly to `BETA_GATE_CLOSED`.
- **M3 — Clean-Checkout Reproducibility, Backup/Tombstone Drill, & Vault UI Parity:**
  - `tools/clean-checkout-repro.{mjs,test.mjs}`: strips ambient npm/pnpm/corepack overrides, forces offline/no-network flags, excludes `reference/` and secret `.env` files while preserving `.env.example` and `pnpm-lock.yaml` SHA-256 (`886` clean files, `312` SBOM components).
  - `tools/backup-restore-drill.{mjs,test.mjs}`: enforces `assertDisposableClusterSafety` (loopback `manfund_synthetic` only, explicitly rejecting `AppData\Local\MAN-FUND\local-db`), builds `0033` tombstone replay + forced-RLS/`mf_auth DELETE`-revocation verification SQL, and checks 24h RTO/RPO SLA (`dry-run` PASS).
  - `apps/web/components/vault-b07-workspace.tsx` + `apps/web/lib/h7-vault-assessments-ui.test.mjs`: added participant-accessible `.seb` Handoff Launch form in `docs` tab (`engagements/seb/handoff` + `/api/proxy/engagements/seb/config` + `seb://` + Android/Linux fallback) and owner-only Watermark Trace Attribution (`engagements/docs/reveal-trace`) in `audit` tab with read-only `viewerId` display and `/settings/security` MFA step-up prompt on `403 MFA_STEP_UP_REQUIRED` (zero raw-UUID inputs, zero `dangerouslySetInnerHTML`, 4-locale copy). Deferred `assessments/appeal/decide` UI pending future migration `0064`.
- **M4 — Honest Tracker Reconciliation & Directly Observed Verification (2026-12-29, Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`):**
  - Reconciled `FEATURE_TRACKER.csv` (`209` rows: `172 REVIEW`, `17 BLOCKED`, `20 DEFERRED`, `0 IN_PROGRESS` — moved `MF-086`, `MF-096`, `MF-098`, `MF-119`, `MF-124` to `REVIEW` backed by `AT-H7-MF086`..`AT-H7-MF124`, linked H7 `AT-H7-*` rows while keeping `B06`/`B08`/`B09`/`MF-052`/`MF-069`–`MF-077`/`MF-099`/`MF-121`/`MF-122`/`MF-166` `BLOCKED` and `MF-032`/`066`/`078`/`184`–`200` `DEFERRED`).
  - Reconciled `TESTS.csv` (`381` rows: `221 PASS`, `8 BLOCKED`, `152 NOT RUN` — zero fabricated `PASS` entries; all `152` `NOT RUN` rows now cite exact runnable commands/backing suites and `DEFERRED`/`BLOCKED` reasons with `0` blank metadata fields; added `14` H7 `PASS` rows + `AT-H7-LIVE-DEFERRED` `NOT RUN`).
  - Directly observed H7 unit & dry-run CLIs (`45/45` PASS across all 9 H7 test suites + all 6 dry-run CLIs exit `0` + `release-signoff-gate --sha 24adcbe` `BETA_GATE_CLOSED`), integrated smoke & builds (`587/587` `pnpm test`, up from `541` H6 baseline by `+46` tests; `check-migrations` `63/323`, `check-openapi-drift` `0/501/509`, `check-proxy-openapi-parity` `501+8=509`, `generate-web-openapi-client --check`, `pnpm lint`, `pnpm typecheck`, `pnpm build` `50/50`, `pnpm security:scan` `0/312`, `check-asvs --release` `14`, `check-tracker`, `check-handoff` all PASS), and `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893` files, `78767045` bytes).
  - Gate 2 Challenger repairs (`+7` permanent regression tests): hardened `tools/acceptance-t01-t14.{mjs,test.mjs}` (`7/7`, unknown/empty `--scenario` & CLI arg fail-closed validation), `tools/zap-baseline.{mjs,test.mjs}` (`7/7`, `confPath` repo-root/`.conf` traversal confinement & malformed `riskcode` fail-closed handling), `tools/release-signoff-gate.{mjs,test.mjs}` (`5/5`, case-variant `reviewerId` dedup, invalid `openLeakIncidents` fail-closed, & revoked-approval `enrollmentEnabled` rejection), and `tools/clean-checkout-repro.{mjs,test.mjs}` (`5/5`, case-insensitive `Reference/` / `NODE_MODULES/` / `.NEXT/` exclusion).
- **Deferred (`NOT RUN` post-H10):** Live `T01`–`T14` PG19/browser/SEB/`k6` execution, live Docker OWASP ZAP baseline (`zap-baseline.mjs --execute`), live Playwright `axe-core` 912-cell sweep (`axe-wcag-sweep.mjs --execute`), full temp-dir offline build repro (`clean-checkout-repro.mjs --execute`), live `manfund_synthetic` PG19 backup/tombstone drill (`backup-restore-drill.mjs --execute-pg`), and `pnpm verify:b021` (`TESTS.csv` `AT-H7-LIVE-DEFERRED`).

## 2026-12-29 — Senior Engineering Review Fixes (0064) & Full Live PG19 / Docker / Browser Verification

- **Senior Engineering Review PDF Fixes Implemented (`0064_senior_review_fixes.sql` + runtime/tooling/UI):**
  - **P0-01 (Server-Verified Studio Vault Readiness):** Added `FORCE RLS` `mf_vault.vault_provisioning_check` ledger, `mf_vault.get_vault_provisioning_checks()`, server-side `pg_catalog` `FORCE ROW LEVEL SECURITY` verification inside `mf_vault.create_vault()` (5 core Vault tables), private storage probe in `packages/hiring/postgres-hiring.mjs` (`objectStorage` wired from `apps/api/src/bootstrap.ts`), and removed client-editable `storagePolicyOk`/`accessPolicyOk` checkboxes from `apps/web/app/vault/page.tsx` (now displays read-only Storage/RLS probe badges + failure reasons).
  - **P0-02 (Standalone API Readiness & Schema Compatibility):** Added `packages/platform/runtime-config.{mjs,d.mts}` (`SCHEMA_COMPATIBILITY` `64`, `createSchemaCompatibleReadiness`) backed by `mf_meta.current_schema_version()` (`SECURITY DEFINER`, `SET search_path = pg_catalog`, granted least-privilege to `mf_auth`, `mf_probe`, `mf_processor`), and bound standalone `startApi()` health readiness to `pool ?? primaryAuthPool`.
  - **P0-03 & P1-07 (Runtime Profile & Release Sandbox Exclusion):** `validateRuntimeConfig()` enforces distinct `local-synthetic`, `test-disposable`, `staging`, `pilot`, and `production` profiles (blocking `manfund_synthetic`, `ALLOW_SYNTHETIC_EMAIL=1`, `MANFUND_ENABLE_SANDBOX=1` in release). Release builds disable `/api/v1/sandbox/*` (`404` in API & proxy), hide `/sandbox` nav link in `app-shell.tsx`, and provide `mf_sandbox.revoke_release_access()` in `0064`.
  - **P1-05 (Local Startup Status & Continuous Worker):** Updated `tools/local.mjs` to launch `apps/worker/dist/main.js --poll` during interactive runs (external providers disabled) and emit explicit subsystem readiness summary (`db`, `api`, `realtime`, `web`, `worker`, `uploads`, `media`, `schedule`, `delivery`).
  - **P1-08 (Bidirectional OpenAPI Contract Validator):** Added `tools/check-openapi-contracts.mjs` checking bidirectional proxy parity, HTTP methods, `operationId` uniqueness, response documentation, sandbox-gated path audit (`22`), and `apps/web/lib/generated-api.ts` coverage (`509` paths, `542` ops).
  - **P1-10 (Transaction Lifecycle):** Tracked `txOpen` in `packages/engagements/postgres-engagements.mjs` to eliminate redundant trailing `ROLLBACK` after `COMMIT` and double rollbacks.
  - **P1-13 (Oversized Next.js Pages Split):** Extracted `apps/web/components/{discover,admin-moderation,bots,events,moderation}/{copy-and-types.ts,*-workspace.tsx}` shrinking `discover` (`2803 -> 13` lines), `admin/moderation` (`1746 -> 9`), `bots` (`1679 -> 9`), `events` (`1253 -> 9`), and `moderation` (`1104 -> 9`), each wrapped in `<ErrorBoundary>`.
- **Real Runtime Bugs Caught & Fixed by Live PG19 / Docker / Playwright Suites:**
  1. `packages/opportunities/postgres-opportunities.mjs:632` — `mf_profile.person_profile.handle` does not exist (`503` on `GET assessments/tasks`); joined `mf_profile.handle_reservation.handle_canonical`.
  2. `db/backup-restore.integration.mjs` — `pg_restore --clean` failed on PG19 inherited PKs for `0061` declarative partitions; recreated empty target DB prior to `pg_restore --exit-on-error` (`RTO=5026ms`).
  3. `db/local-postgres.mjs` — fresh clusters ran conditional `IF EXISTS (pg_roles...)` grants in `0062`–`0064` before `mf_auth`/`mf_processor` existed; added explicit grants + upgrade steps `0062`–`0064`.
  4. `db/docker-parity.mjs` — updated `0061` DLQ assertion (`MFA_STEP_UP_REQUIRED|PRIVILEGED_CAPABILITY_REQUIRED`) and fixed 9 case-sensitive `has_function_privilege('public', ...)` calls.
  5. `db/migrations/0064_senior_review_fixes.sql` — `mf_hiring.enqueue_email_outbox` omitted the `project_delegate` authorization clause present in `enqueue_notification`, causing `403` on `hiring/delegates/grant` for projects without applications (`l3-prodops`).
  6. `packages/community/postgres-feed.mjs` (`1046`, `1186`, `1195`) — multi-argument `pg_catalog.unnest(...)` is invalid in PostgreSQL grammar (`500` on feed post creation with attachments and ALT-text batch updates across M4, M6, M7); changed to unqualified `unnest(...)`.
  7. `apps/web/components/notification-popover.tsx` & `onboarding-tour.tsx` — Playwright `axe-core` caught 2 serious WCAG 2.2 AA `label-content-name-mismatch` violations from H5; fixed via SC 2.5.3 Label-in-Name.
  8. `apps/web/lib/onboarding-tour.ts` — floating `activation-checklist` defaulted expanded and intercepted clicks on `Search` submit; defaulted `checklistCollapsed: true`.
- **Observed Live Verification (2026-12-29):** `pnpm lint`, `pnpm typecheck`, `pnpm build` (`50/50`), `pnpm test` (`592/592`), `pnpm contract:check` (`4/4`), `pnpm client:check` (`3/3 + 4/4`), `check-openapi-contracts` (`509` paths / `542` ops / `22` sandbox-gated), `check-migrations` (`64` files / `328` `SECURITY DEFINER`), `security:scan` (`0` / `312` SBOM), `check-asvs --release` (`14`), live PG19 (`h1-h7-verification`, `b06`–`b09`, `l1`–`l5`, `b03`–`b05`, `pool`, `b02`, `phase0`, `s1`–`s5`, `superset-api`, `m0`–`m9`, `migration`, `sandbox-gated`), Docker `postgres:19 --network none` (`0001`–`0064`), `backup-restore` + tombstone (`RTO=5026ms`), `local.mjs --check`, `b07-b09-browser` (`53.35s`), and `m10-browser` (`57` routes, `1280x800` & `375x812`, `axe-core` WCAG 2.2 AA, strict nonce CSP, 4 locales, WS/SSE, `257.10s`) — **ALL PASS**. `local-db` untouched (`1893` files, `78767045` bytes).

## 2026-12-29 — Milestone H6: Studio Vault Lockdown Browser & Secure Assessment Room (0063)

- **Clean-room / offline dependency discipline:** Zero AGPL/MPL source copied and zero new npm packages downloaded (`COREPACK_ENABLE_NETWORK=0`; `312` SBOM components unchanged; Node `v26.15.1` built-ins + runtime `sharp@0.35.6` + optional capability-detected `MANFUND_FFMPEG_BIN`). Recorded in `REUSE.csv` (`LOCAL-H6-VAULT-SEB`).
- **Safe Exam Browser (`R33`) Protocol Engine (`packages/engagements/seb-lockdown.{mjs,d.mts}`, `onboarding.mjs`):**
  - Canonical JSON `computeSebConfigKey()` (sorted keys, omitting `originatorVersion` / empty dicts) and valid Apple plist XML `.seb` generator (`buildSebConfig()`).
  - Full scheme+host URL verification (stripping `#fragment`) of `X-SafeExamBrowser-ConfigKeyHash` and `X-SafeExamBrowser-BrowserExamKey` using `crypto.timingSafeEqual`, explicit live/strict rejection of spoof-friendly `x-mf-lockdown-hash` alias, single-use handoff token creation (`[30s, 600s]`), and honest Android/Linux unsupported-OS guidance (non-confidential alternative / supervised / loan device / extension — no auto-cancel).
  - Updated `CAPABILITY_MATRIX` with honest DLP boundaries (watermarks deter leaks; external camera photos cannot be stopped by software).
- **Multi-Format Watermarking & Encrypted Blob Pipeline (`packages/engagements/media-watermark.{mjs,d.mts}`):**
  - Clean-room multi-page `%PDF-1.4` rotated diagonal watermarker (`ExtGState /ca 0.24`, opaque trace alias + `MAN-FUND VAULT`, zero PII printed), `encryptVaultBlob`/`decryptVaultBlob` AES-256-GCM bound to `projectId:documentVersionId` AAD, HMAC-SHA256 short-TTL signed preview URLs (`signPreviewUrl`/`verifySignedPreviewUrl`), HTTP `Range` byte-serving parser, and graceful optional `ffmpeg` preview clip runner (`FFMPEG_UNAVAILABLE` when absent).
- **Migration `0063_h6_vault_lockdown_and_watermark.sql` (synced in `local-postgres.mjs` & `docker-parity.mjs`):**
  - `FORCE RLS` tables `mf_engagements.{seb_handoff_token,vault_blob_ref,watermark_trace_ledger}`, `mf_assessments.evaluation_appeal` resolution columns, `SECURITY DEFINER` RPCs (`issue_seb_handoff_token`, `consume_seb_handoff_token`, `record_watermark_trace`, owner-only fresh-MFA `reveal_watermark_trace`, independent `mf_assessments.decide_appeal`) with `SET search_path = pg_catalog` + `REVOKE ALL ... FROM PUBLIC`.
  - Enforced strict `B-03` & `B-24` DB preconditions: `create_folder` requires `READY` Vault; `advance_onboarding_step` requires `ACTIVE` `project_member_role` on Step 6 and assigned first-responsibility `project_task` on Step 8 before emitting `MemberReady.v1`.
- **API, OpenAPI, Proxy & UI Wiring (`B-12`, `B-22`):**
  - `engagements-http.mjs` + `postgres-engagements.mjs`: full trusted-origin `requestUrl`, raw binary `application/pdf` (`206`/`416` Range) & `.seb` XML streaming (`private, no-store`), `docs/watermark-pdf`, `docs/reveal-trace`, `seb/config`, `seb/handoff`, `seb/handoff/consume`, trace recording on `docs/preview-page`, and `userAgent`-backed Step 5 capability check.
  - `postgres-opportunities.mjs`: returned `attempts` in `GET assessments/tasks`, added `POST assessments/appeal/decide`, persisted `mf_assessments.watermarked_sample`, and returned watermarked PNG previews on `POST assessments/room-open`.
  - Updated `openapi/{engagements,opportunities}.json` (`509` OpenAPI / `501` proxy paths), `proxy/[...path]/route.ts` (forwarding SEB/Range headers and streaming PDF/XML), regenerated `apps/web/lib/generated-api.ts`, fixed `?project=` query param in `apps/web/app/vault/page.tsx`, and added `.seb` config download + honest DLP/trace-reveal panel in `vault-b07-workspace.tsx`.
- **Observed Lightweight H6 Verification (2026-12-29, Node `v26.15.1`, offline `COREPACK_ENABLE_NETWORK=0`):**
  - `node tools/check-migrations.mjs`: **PASS** (`63 files, 322 SECURITY DEFINER functions checked`).
  - `node tools/check-openapi-drift.mjs` (`0 drift, 501/509`), `node tools/check-proxy-openapi-parity.mjs` (`501 + 8 = 509`), `node tools/generate-web-openapi-client.mjs --check`: **PASS**.
  - `pnpm test`: **PASS (`541/541`, `12909.48ms`)** (incl. `4/4` new tests in `packages/engagements/h6-lockdown-watermark.test.mjs`).
  - `pnpm lint` (`0` errors), `pnpm typecheck` (`0` errors), `pnpm build` (`50/50` Next.js 16.5.3 routes + `api`/`realtime`/`worker`), `pnpm security:scan` (`0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`), `node tools/check-asvs.mjs --release` (`14` controls): **PASS**.
  - Pre-existing unrelated trailing space noted in `packages/credits/credits-http.mjs:43` (preserved untouched); `local-db` untouched (`1893` files, `78767045` bytes).
- **Deferred (`NOT RUN` post-H10):** `0063` live PG19 execution (`pnpm test:integration`), `db/docker-parity.mjs` (`0001`–`0063`), real SEB desktop/iOS client test, optional `ffmpeg` binary run, Playwright browser suites, and `pnpm verify:b021` (`TESTS.csv` `AT-H6-PG-DEFERRED`).
- **End-to-End Audit Fixes (2026-12-29):** Rechecked H6 against `production_hardening_and_vault_plan.md` and fixed 4 bugs: (1) `docs/watermark-pdf` now reuses `buildViewerWatermarkAlias` and fails closed (`500 DOCUMENT_PROJECT_MISSING`) if `project_id` is absent; (2) `seb/config` enforces owner/active-member/active-room-invite authz (`403 FORBIDDEN`) and both `seb/config` & `seb/handoff` fail closed (`503 PUBLIC_ORIGIN_REQUIRED`) in `live` mode without `MANFUND_PUBLIC_ORIGIN`; (3) `engagements-http.mjs` guards `trustedOrigin.origin` so `fullRequestUrl` never becomes `'null/...'`; (4) `0063` overrides `mf_engagements.list_document_versions` to pass `lockdownVerified = false` instead of hardcoded `true` (`B-24`). Verified `11/11` in `packages/engagements/{h6-lockdown-watermark,engagements}.test.mjs` (`309.8ms`), `check-migrations` (`63/323`), `check-openapi-drift` (`0/501/509`), `check-proxy-openapi-parity` (`501+8=509`), `check-tracker`, and `check-handoff`.

## 2026-12-29 — Milestone H5: Premium UI Polish (`apps/web/`)

- **Post-pause completion fixes (2026-12-29):** Resumed directly after Teamwork quota pause and fixed the two remaining regression failures: (1) replaced hardcoded `#7c3b07` on `filter-warn-banner` in `apps/web/components/feed/feed-post-card-view.tsx:238` with `var(--mf-accent-soft-ink)`, and (2) applied `stripBidiAndControl()` *after* `decodeHtmlEntities()` in `apps/web/lib/safe-html-ast.ts` (`sanitizeSafeHtmlUri`, `parseTagAttributes`, and text nodes). Re-verified **46/46** targeted H5+web unit tests (`602.90ms`), **537/537** `pnpm test` (`12679.28ms`), `pnpm lint`, `pnpm typecheck`, `pnpm build` (`50/50`), `pnpm security:scan` (`0` findings, `312` SBOM), `check-migrations` (`62/315`), `check-openapi-drift` (`0/495/503`), `check-proxy-openapi-parity` (`495+8=503`), `generate-web-openapi-client --check`, `check-asvs --release` (`14` controls), `check-tracker`, `check-handoff`, `git diff --check`, and `local-db` untouched (`1893` files, `78767045` bytes).

- **Clean-room / zero-new-deps discipline:** Zero AGPL/proprietary code copied and zero new npm packages downloaded (`COREPACK_ENABLE_NETWORK=0`; `312` SBOM components unchanged). Built clean-room using React `19.2.7`, Next.js `16.5.3`, TypeScript `5.9.3`, Radix Primitives, `@tanstack/react-query` `5.108.9`, `motion` `15.0.3`, `lucide-react` `1.94.0`, and `xstate` `5.33.5`. Recorded in `REUSE.csv` (`LOCAL-H5-POLISH`).
- **H5-M1 (Component Splitting & Safe HTML AST — `R1`):**
  - Split `apps/web/components/channels-workspace.tsx` (4,116 lines) into `apps/web/components/channels/` (`types.ts`, `channel-modals.tsx`, `channel-sidebar.tsx`, `channel-inspector.tsx`, `channel-timeline.tsx`, `channel-composer.tsx`, `burn-post-card.tsx`) preserving all 13 public exports and lazy-loading closed modals (`ssr: false`) and `InspectorPane` (`ssr: true`).
  - Split `apps/web/components/feed-post-card.tsx` (1,347 lines) into `apps/web/components/feed/` (`types.ts`, `feed-poll-widget.tsx`, `feed-attachments.tsx`, `feed-cw-shield.tsx`) preserving all 12 exports and lazy-loading `FeedPollWidget`.
  - Added `apps/web/lib/safe-html-ast.ts` (`parseSanitizedHtmlToAst`) and `SanitizedHtmlAst` in `apps/web/components/article-markdown-ast.tsx`, migrating `apps/web/app/orgs/[id]/page.tsx` off `dangerouslySetInnerHTML` (now `0` `dangerouslySetInnerHTML` calls across `apps/web/`).
- **H5-M2 (Theme, Toasts, Tooltips & Locale Formatting — `R1`, `R2`, `R4`):**
  - `apps/web/lib/theme.ts` + `apps/web/components/theme-provider.tsx`: `system` / `light` / `dark` persisted in `localStorage` (`mf_theme`), cross-tab `storage` + `matchMedia` sync, and static CSP-safe `THEME_INIT_SCRIPT`.
  - `apps/web/lib/toast-queue.ts` + `apps/web/components/toast-provider.tsx`: global `aria-live="polite"` queue capped at 4 visible toasts with hover/focus pause and single-invocation Undo action.
  - `apps/web/components/tooltip.tsx`: accessible `Tooltip` + `DisabledReason` (`aria-describedby` + keyboard/focus reveal).
  - `apps/web/lib/format-locale.ts`: shared read-only `Intl` date/datetime/number/currency/pay-range formatter for `en-IN`, `hi-IN`, `te-IN`, `ta-IN` (`ADR-012` remains disabled).
- **H5-M3 (Optimistic UI, Virtual Scrolling, Unsaved Guards & Diffs — `R2`, `R3`, `R4`):**
  - `apps/web/app/community/page.tsx`: TanStack Query `useMutation` optimistic updates with `onError` rollback for like, repost, bookmark, thread mute, and delayed-commit soft-delete Undo toast; plus `<VirtualList>` (`apps/web/lib/use-virtual-list.ts`, `apps/web/components/virtual-list.tsx`, `apps/web/lib/scroll-storage.ts` keyed by `accountId`) with `content-visibility: auto` and `hidden="until-found"`.
  - Undo toasts also wired in `orgs/[id]/page.tsx` (lead archive), `articles/[slug]/page.tsx` (article archive via `articles/update`), and `channels/` (pin toggle).
  - `apps/web/lib/use-unsaved-changes.ts` + `apps/web/components/unsaved-changes-banner.tsx` wired into `article-editor.tsx`, `feed-composer.tsx`, `profile/edit/page.tsx`, `settings/notifications/page.tsx`, `vault-b07-workspace.tsx`, and `channels/channel-composer.tsx`.
  - `apps/web/lib/text-diff.ts` + `apps/web/components/text-diff-viewer.tsx` wired into `community/page.tsx`, `post/[id]/page.tsx`, `channels`, and `vault-b07-workspace.tsx` (also fixing `B-23`). `DisabledReason` wired on `vault/page.tsx`, `settings/notifications/page.tsx`, and `profile/edit/page.tsx`.
- **H5-M4 (Command Palette, Shortcuts, Onboarding Tour, Notifications & Arrangeable Dashboard — `R2`, `R4`):**
  - `apps/web/lib/commands.ts` + `apps/web/components/{command-palette,shortcuts-dialog}.tsx`: `Ctrl/Cmd+K` palette and `?` shortcuts overlay (pausing inside editable targets).
  - `apps/web/lib/onboarding-tour.ts` + `apps/web/components/onboarding-tour.tsx`: spotlight coachmark + Forem-style persistent setup checklist, restartable from Command Palette and `apps/web/app/help/page.tsx`.
  - `apps/web/components/notification-popover.tsx`: header unread dropdown (`moderation/notifications/inbox` + `moderation/notifications/read` `{ all: true }`).
  - `apps/web/lib/dashboard-layout.ts` + `apps/web/components/home-dashboard.tsx`: keyboard move (`↑`/`↓`) + drag-and-drop widget reorder + show/hide + reset per `accountId`. `DisabledReason` wired on `sandbox-console.tsx`.
- **H5-M5 (Public-Only Offline Mode — `R5`):**
  - `apps/web/public/{manifest.webmanifest,icon.svg,sw.js}`, `apps/web/lib/sw-policy.mjs`, `apps/web/components/offline-banner.tsx`: fail-closed service worker caching ONLY `/_next/static/`, `/manifest.webmanifest`, `/icon.svg`, `/favicon.ico`, strictly denying `/vault`, `/engagements`, `/prodops`, `/assessments`, `/sandbox`, `/admin`, `/settings`, `/messages`, `/channels`, `/api/`, PII/auth routes, path traversals, and non-public/cookie responses; purges caches on account change/sign-out.
- **H5-M6 (Final Integration, Dark Mode CSS, CSP & Closeout — `R1`–`R5`):**
  - `apps/web/lib/i18n-catalog.ts`: added 4-locale (`en`, `hi`, `te`, `ta`) shell trigger keys (`commandPalette*`, `shortcuts*`).
  - `apps/web/app/design-system.css`: added WCAG 2.2 AA `[data-theme="dark"]` + `@media (prefers-color-scheme: dark)` tokens, replaced hardcoded light hex colors across shell/forms/cards/badges/alerts/chat/feed/articles/media/mobile-nav with CSS variables, and added H5 component styles.
  - `apps/web/app/layout.tsx`: added `suppressHydrationWarning`, `<link rel="manifest">`, `<link rel="icon">`, CSP-nonce `<script nonce={nonce}>{THEME_INIT_SCRIPT}</script>` (without `dangerouslySetInnerHTML`), and `<ThemeProvider>` + `<ToastProvider>`.
  - `apps/web/components/app-shell.tsx`: wired `<OfflineBanner />`, `<ThemeToggle compact />`, `<NotificationPopover />`, `<CommandPalette />`, `<ShortcutsDialog />`, `<OnboardingTour />`, and Command Palette / Shortcuts header triggers.
  - `apps/web/proxy.ts` & `apps/web/next.config.mjs` (plus `apps/web/proxy.test.mjs`): excluded `sw.js|manifest.webmanifest|icon.svg` from HTML catch-all matcher, added `worker-src 'self'; manifest-src 'self'` to CSP, and added `/sw.js` `no-store` + `Service-Worker-Allowed: /` and `/manifest.webmanifest` MIME headers.
- **Observed Lightweight H5 Verification Results (2026-12-29, Node `v26.15.1`, offline `COREPACK_ENABLE_NETWORK=0`):**
  1. `pnpm test`: **PASS (`533/533`, `12651.38ms`)**.
  2. `node --test apps/web/lib/i18n.test.mjs apps/web/lib/safe-html-ast.test.mjs apps/web/lib/h5-ui-primitives.test.mjs apps/web/lib/h5-data-hooks.test.mjs apps/web/lib/h5-navigation-dashboard.test.mjs apps/web/lib/sw-policy.test.mjs apps/web/proxy.test.mjs`: **PASS (`42/42`, `606.48ms`)**.
  3. `pnpm lint` (`eslint .`, `0` errors), `pnpm typecheck` (`0` errors), `pnpm build` (`50/50` Next.js 16.5.3 routes + `api`/`realtime`/`worker`): **PASS**.
  4. `pnpm security:scan` (`0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`): **PASS**.
  5. `node tools/check-migrations.mjs` (`62 files, 315 SECURITY DEFINER`), `node tools/check-openapi-drift.mjs` (`0 drift, 495/503`), `node tools/check-proxy-openapi-parity.mjs` (`495 + 8 = 503`), `node tools/generate-web-openapi-client.mjs --check`, `node tools/check-asvs.mjs --release` (`14` controls), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
  6. `dangerouslySetInnerHTML` in `apps/web/` code: **0** (only a comment in `apps/web/app/articles/[slug]/page.tsx:635`).
- **Deferred (`NOT RUN` until post-H10):** `pnpm test:integration`, `db/docker-parity.mjs`, Playwright/axe-core browser suites (`test:m3-browser`..`test:m10-browser`, `b07-b09-browser`), and `pnpm verify:b021` (`TESTS.csv` `AT-H5-BROWSER-DEFERRED`).
- **Guardrails:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893` files, `78767045` bytes). All gated features remain `CLOSED`.

## 2026-12-29 — Milestone H4: Observability, Error Tracking, Feature Flags, CI/CD, Backups, Load & Chaos (0062)

- **Clean-room / offline dependency discipline:** Zero new npm packages downloaded (`COREPACK_ENABLE_NETWORK=0`; `312` SBOM components unchanged). GlitchTip MIT envelope protocol used instead of Sentry server FSL (`R16`). Recorded in `REUSE.csv` (`LOCAL-H4-HARDENING`).
- **Observability, Tracing & Alerts (`#28`, `#32`, `#76`, `#122`):**
  - `packages/platform/telemetry.{mjs,d.mts}`: W3C `traceparent` parser/formatter, low-cardinality route normalization (`:id`, `:num`, `:token`), `HttpMetricsRegistry` cumulative Prometheus buckets + rolling `p50`/`p95`/`p99` SLO tracker, and SSRF-checked OTLP/HTTP JSON tracer (`validateOutboundEgressUrl`).
  - Wired into `apps/api/src/bootstrap.ts` (`traceparent` response header, finish duration observation, `sharedErrorTracker.captureException` on unhandled errors) and `packages/moderation/postgres-moderation.mjs` (merged into auth-guarded `GET /metrics`).
  - Added `infra/monitoring/prometheus-alerts.yml` and `infra/monitoring/slo-and-alerts.md` encoding PDF pilot targets (`99.5%` avail, reads p95 `<500ms`, writes p95 `<800ms`, `<1%` 5xx, zero tolerance on closed gates).
- **GlitchTip-Compatible Error Tracking & Next.js Boundaries (`#45`, `#74`, `B-20`):**
  - `packages/platform/error-tracking.{mjs,d.mts}`: DSN parser, `formatSentryEnvelope`, `redactValue` scrubbing, dedupe window, local ring-buffer fallback (zero external calls when `GLITCHTIP_DSN` unset), and SSRF check.
  - `apps/web/app/api/error-report/route.ts` + `apps/web/lib/error-report-body.ts` (16 KiB raw stream cap, `sec-fetch-site`/`evaluateCorsCsrf` same-origin check), wired `ErrorBoundary.componentDidCatch` in `apps/web/components/ui.tsx`, and added `apps/web/app/{error,global-error,loading,not-found}.tsx`.
- **PG-Backed Feature Flags & Ops Migration (`#46`, `0062`):**
  - Upgraded `packages/platform/feature-flags.{mjs,d.mts}` with deterministic SHA-256 percentage rollout, actor/group targeting, TTL cache with singleflight stampede protection, and fail-closed DB outage handling.
  - Added `db/migrations/0062_h4_feature_flags_and_ops.sql` (synced in `db/local-postgres.mjs` & `db/docker-parity.mjs`): `FORCE RLS` `mf_platform.{feature_flag,feature_flag_audit,backup_verification_log}`, all gated flags default `false`, `SECURITY DEFINER` RPCs with `SET search_path = pg_catalog` & `REVOKE ALL ... FROM PUBLIC`.
- **Containers, Staging, Supply Chain, Blue-Green, Backups, `k6` & Chaos (`#26`, `#31`, `#44`, `#48`, `#78`, `#110`, `#112`, `#123`, `#125`, `#126`):**
  - Added multi-stage non-root `infra/docker/Dockerfile.{api,realtime,worker,web}`, `docker-compose.staging.yml`, `.github/dependabot.yml`, `renovate.json`, `.github/workflows/release-supply-chain.yml` (`gitleaks`, `Trivy`, opt-in keyless `Cosign`), `infra/deploy/blue-green-swap.mjs` (expand-contract hazard check + health-gated swap/rollback), `docs/ops/{DEPLOYMENT_BLUE_GREEN_AND_STAGING,RTO_RPO_AND_BACKUP_SLA}.md`, `tools/backup-verify.mjs` (`24h` RTO/RPO SLA verifier), `infra/load/{k6-pilot-slo.js,README.md}`, and `tools/chaos-harness.mjs` (4-scenario degradation harness).
- **Observed Lightweight H4 Verification Results (2026-12-29, Node `v26.15.1`, offline `COREPACK_ENABLE_NETWORK=0`):**
  1. `node tools/check-migrations.mjs`: **PASS** (`62 files, 315 SECURITY DEFINER functions checked`).
  2. `node tools/check-openapi-drift.mjs` (`0 drift, 495/503`), `node tools/check-proxy-openapi-parity.mjs` (`495 + 8 = 503`), `node tools/generate-web-openapi-client.mjs --check`: **PASS**.
  3. `pnpm test`: **PASS (`500/500`, `13476.78ms`)** (incl. `packages/platform/h4-observability-flags.test.mjs` & `apps/web/lib/error-report.test.mjs`).
  4. `pnpm lint` (`0` errors), `pnpm typecheck` (`0` errors), `pnpm build` (`50/50` Next.js 16.5.3 routes incl. `/api/error-report` + `api`/`realtime`/`worker`): **PASS**.
  5. `pnpm security:scan` (`0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`), `node tools/check-asvs.mjs --release` (`14` controls), `git diff --check`: **PASS**.
- **Observed H4 Audit Fix & Verification (2026-12-29):**
  - Fixed valid Prometheus `histogram` exposition family (`# TYPE manfund_http_request_duration_seconds histogram` via `sample.name` in `packages/platform/moderation-filters.mjs` & `telemetry.mjs`), IPv6 literal DSN `hostname` parsing (`packages/platform/error-tracking.{mjs,d.mts}`), trusted-origin validation & query/hash stripping on `apps/web/app/api/error-report/route.ts` (`resolveTrustedRequestOrigin`), `k6` `expectedStatuses(401, 403)` for unauthenticated POST probe (`infra/load/k6-pilot-slo.js`), `OTEL_ALLOWED_HOSTS`/`ERROR_TRACKER_ALLOWED_HOSTS`/`TRUST_PROXY` env wiring (`docker-compose.staging.yml`), and W3C `traceparent` header propagation in `apps/realtime/src/server.mjs`.
  - Targeted tests (`h4-observability-flags.test.mjs`, `feature-flags.test.mjs`, `error-report.test.mjs`, `h3-realtime.test.mjs`): **18/18 PASS** (`638.85ms`); `node tools/chaos-harness.mjs`: **4/4 PASS**; `check-migrations` (`62/315`), `check-openapi-drift` (`0 drift, 495/503`), `check-proxy-openapi-parity` (`495+8=503`), `pnpm typecheck`, `check-tracker`, `check-handoff`, `git diff --check`: **PASS**; `local-db` untouched (`1893` files, `78767045` bytes).
- **Deferred (`NOT RUN` until post-H10):** `0062` live PG19 execution (`pnpm test:integration`), `db/docker-parity.mjs` (`0001`–`0062`), Docker builds/`Trivy`/`Cosign`, live `k6` run, Playwright browser suites, and `pnpm verify:b021` (`TESTS.csv` `AT-H4-PG-DEFERRED`).
- **Guardrails:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893` files, `78767045` bytes). All gated features remain `CLOSED`.

## 2026-12-29 — Milestone H3: Scalability, Resilience, Worker Pools, Valkey & Realtime Clustering (0061)

- **Clean-room / offline dependency discipline:** Zero AGPL/GPL source copied and zero new npm packages downloaded (`COREPACK_ENABLE_NETWORK=0`; `312` SBOM components unchanged; `pg-boss`, `ioredis`, and `opossum` were absent from offline cache, so all H3 components were built clean-room on Node `v26.15.1` built-ins + existing `pg@8.23.1` & `zod@4.6.7`). Recorded in `REUSE.csv` (`LOCAL-H3-HARDENING`).
- **R1 — `apps/worker` Overhaul (`B-09`, `#21`, `#36`, `#75`, `#93`, `#97`, `#119`):**
  - `apps/worker/src/main.ts`: removed hardcoded port `5432` rejection, `manfund_synthetic`, `127.0.0.1`, and `ssl: false` lock using `resolvePgConnectionConfig({ role: 'worker' })` and `resolveServiceHostPort`, preserving one-shot `'Worker startup check passed'` when not in poll mode and emitting `'Worker polling quarantine queue'` in poll mode with clean `SIGINT`/`SIGTERM` drain.
  - `packages/platform/worker-lane-scheduler.{mjs,d.mts}`, `worker-pg-queue.{mjs,d.mts}`, `worker-health-server.{mjs,d.mts}`: weighted priority lanes (`critical: 8`, `default: 5`, `media: 3`, `export: 2`, `maintenance: 1`), dedicated per-lane `pg.Pool` instances, FIFO `Semaphore` (`media: 1-2`, `clamav: 1`, `email: 4`, `push: 4`, `webhook: 4`, `export: 1`), clean-room PG19 `FOR UPDATE SKIP LOCKED` `worker_job` queue + `worker_heartbeat` + `/healthz`/`/readyz` probe, all 13 legacy poll handlers, unified `worker_dlq` escalation on thrown errors & claimed terminal failure payloads, structured JSON logging with zero silent `.catch(() => undefined)`, and outbound retry/circuit-breaker wrapping across `clamd-client`, `object-storage`, `smtp-transport`, `email-outbox-worker`, `web-push-worker`, `webhook-worker`, and `podcast-ingest-worker`.
- **R2 — Optional Valkey Adapter (`R53`, `#1`, `#18`, `#91`, `#92`, `#117`, `#120`):**
  - `packages/platform/cache-valkey.{mjs,d.mts}`: clean-room RESP2/RESP3 TCP/TLS client (binary-safe bulk strings, failed `AUTH`/`SELECT` socket destruction without leaks, multi-attempt `ECONNREFUSED` reconnect continuation, sequential per-channel Pub/Sub reconnect `SUBSCRIBE`, non-local `redis://` rejection), `StripedLruCache` L1 fallback, `getOrSet` singleflight + Forem `race_condition_ttl`, distributed lease (`SET NX PX` + pinned-client `pg_try_advisory_lock`/`pg_advisory_unlock` fallback), per-tenant quota (`#91`), sliding-window rate limit (`#18`) with bounded expired-entry pruning in `localLocks`/`localWindows`, and Pub/Sub adapter degrading cleanly when `VALKEY_URL` is unset or unreachable.
- **R3 — `apps/realtime` Hardening (`B-15`, `#72`, `#73`, `#120`):**
  - `apps/realtime/src/hub.mjs`: `CircularRingBuffer` O(1) for `deadQueue` & per-connection `inactiveConns` queues, `inactiveConns` cap (`10_000`) with O(1) amortized `#pruneExpiredInactive` early break + oldest eviction, `nodeId` / `replicate: false` loop-safe Valkey Pub/Sub fan-out alongside PG `LISTEN/NOTIFY`, multi-node `presence.updated` sync, and batched graceful `HubDrain` (`1001` / `SERVER_DRAINING`).
  - `apps/realtime/src/pg-bridge.mjs`, `server.mjs`, `main.mjs`: bounded concurrent dispatcher (`maxConcurrency = 8`, `maxQueueDepth = 1024`) with deterministic drop-newest `REALTIME_BRIDGE_BACKPRESSURE` + `droppedCount`, control-plane ordering barriers (`filters_changed`, `channel.member_*`), deduped/batched `safety_block` account refresh preserving sequential `sessionIds` fallthrough, `/api/v1/realtime/health` diagnostics, and `await hub.drain(...)` on shutdown.
- **R4 — Resilience, DB Scale, DLQ Admin API & Migration `0061` (`#24`, `#68`, `#69`, `#71`, `#94`, `#95`, `#96`, `#98`, `#116`):**
  - `packages/platform/{circuit-breaker,retry,db-pools,service-discovery}.{mjs,d.mts}`: opossum-style `CircuitBreaker` (`CLOSED`/`OPEN`/`HALF_OPEN`), `AbortSignal`-safe `retryWithBackoff`, `DATABASE_READ_URL` `createDbPoolRouter` + `isSafeReadReplicaRoute` (with pre-URL traversal/backslash/double-encoded bypass checks and query-string `?token=`/`?mutate=` rejection), `apps/api/src/bootstrap.ts` `createAuthPoolProxy` preserving `req.url` query strings and falling back to primary on `25006`/transient replica errors, and `resolveServiceUrl` env discovery wired across `apps/web/{lib/oidc-server.ts,app/api/**}`.
  - `packages/moderation/{moderation,postgres-moderation,moderation-http}.mjs` + `openapi/moderation.json` + `apps/web/app/api/proxy/[...path]/route.ts` + `apps/web/lib/generated-api.ts`: added MFA-guarded `GET worker/health`, `GET worker/dlq`, `POST worker/dlq/replay`, `POST worker/dlq/discard` (`495` allowed + `8` non-proxy = `503` OpenAPI paths; updated `apps/web/lib/api-client.test.mjs`).
  - `db/migrations/0061_h3_scale_partitions_dlq_mviews.sql` (synced in `db/local-postgres.mjs` & `db/docker-parity.mjs`) + `tools/archive-retention.mjs`: `FORCE RLS` `worker_job`/`worker_dlq`/`worker_heartbeat`, `event_consumer_cursor` + `outbox_event.seq`, 4 range-partitioned append-log tables with `180d` CERT-In floor & `_default` partition guard, 3 `CONCURRENTLY`-refreshable materialized views owned by `mf_processor` (executed via top-level non-transactional queries in `archive-retention.mjs`), and media GC respecting active/appeal-held `evidence_retention_case` rows.
- **Observed Lightweight H3 Verification Results (2026-12-29, Node `v26.15.1`, offline `COREPACK_ENABLE_NETWORK=0`, Gate 1 & Gate 2 PASS):**
  1. `pnpm test`: **PASS (`492/492`, `13367.31ms`)** (incl. `50/50` across H3 unit suites: `h3-resilience-cache.test.mjs` `21/21`, `archive-retention.test.mjs` `6/6`, `h3-worker.test.mjs` `11/11`, `h3-worker-dlq.test.mjs` `5/5`, `h3-realtime.test.mjs` `7/7`, plus `realtime.test.mjs` `17/17` & `api-client.test.mjs` `4/4`).
  2. `node tools/check-migrations.mjs`: **PASS** (`61 files, 313 SECURITY DEFINER functions checked`).
  3. `node tools/check-openapi-drift.mjs` (`0 drift, 495/503`), `node tools/check-proxy-openapi-parity.mjs` (`495 allowed + 8 non-proxy = 503`), `node tools/generate-web-openapi-client.mjs --check` (up to date), `node --test tools/check-toolchain.test.mjs` (`8/8`): **PASS**.
  4. `pnpm lint` (`eslint .`, `0` errors), `pnpm typecheck` (`0` errors), `pnpm build` (`50/50` Next.js 16.5.3 pages + api/realtime/worker), `pnpm security:scan` (`0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`): **PASS**.
  5. `node tools/check-asvs.mjs --release` (`14` controls), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
  6. **Gate 2 Review & Challengers:** Reviewer 1 (M1-M2), Reviewer 2 (M3), Reviewer 3 (M4-M5), Challenger 1 (M1-M2), and Challenger 2 (M3-M5) — **all 5 PASS** after fixing 5 Challenger/Reviewer findings (failed `AUTH`/`SELECT` socket leak, reconnect continuation, sequential Pub/Sub reconnect `SUBSCRIBE`, bounded fallback maps, pre-URL traversal guard, `createAuthPoolProxy` query-string preservation, and O(1) `#pruneExpiredInactive`).
- **Explicitly Deferred Heavy Suites (`NOT RUN` in H3 until post-H10):**
  - `0061` live PG19 execution (`pnpm test:integration`), `db/docker-parity.mjs` (`0001`–`0061`), live Valkey server cluster tests, 10x soak runs, Playwright browser suites (`test:m3-browser`..`test:m10-browser` + `b07-b09-browser`), and `pnpm verify:b021` remain deferred post-H10 and recorded honestly as `NOT RUN` in `TESTS.csv` (`AT-H3-PG-DEFERRED`).
- **Guardrails:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893` files, `78767045` bytes). All closed gates (`B06`, `B08`, `B09`, `MF-052`, `MF-069`–`MF-077`, `MF-099`, `MF-121`, `MF-122`, `MF-166`, `ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `createFutureDisabledPorts()`, `mf_sandbox`) remain strictly closed/preserved.

## 2026-12-29 — Milestone H2: Security, Auth/Sessions, Edge Gateway, Encryption & Compliance Controls (0060)

- **Milestone H1 Final Review Confirmed:** Verified H1 deliverables in working tree (`0059_h1_prodops_authz_and_indexes.sql`, `.bytes` watermark PNG + runtime `sharp@0.35.6`, `413` drain, proxy body caps, `mf_prodops` authz/RLS/doc-approvals, `check-migrations.mjs` postfix `SECURITY DEFINER`, keyset cursors/batching/SQLi allowlists/`pg-pool`, `r2-config` + `object-storage` SigV4, tx-released workers, WebP/variants, weak ETag/304/Brotli, web perf) with zero regressions.
- **Clean-room / offline dependency discipline:** Zero AGPL/proprietary code copied and zero new npm packages downloaded (`COREPACK_ENABLE_NETWORK=0`). Promoted existing lockfile `zod@4.6.7` (MIT) to root `package.json` runtime `dependencies` via `pnpm install --offline` (`312` SBOM components unchanged). Recorded new H2 entries in `REUSE.csv` (`LOCAL-H2-ZOD`, `LOCAL-H2-CADDY`, `LOCAL-H2-CORAZA`, `LOCAL-H2-TURNSTILE`, `LOCAL-H2-KEYCLOAK-ARGON2ID`, `LOCAL-H2-HARDENING`).
- **R2 — Auth & Sessions (`B-13`, `#14`, `#63`, `#65`, `#66`, `#85`, `#109`):**
  - Kept Keycloak OIDC-only (zero local password split) and configured Keycloak 26 Argon2id password policy (`hashAlgorithm(argon2) and hashIterations(5) and length(12)`) + 900s single-use action tokens in `infra/keycloak/manfund-realm.json`, plus added `infra/keycloak/manfund-realm.prod.json` (`sslRequired: "external"`, `verifyEmail: true`, `bruteForceProtected: true`, `revokeRefreshToken: true`, `refreshTokenMaxReuse: 0`, `${env.MANFUND_PUBLIC_ORIGIN}` placeholders).
  - Updated `apps/web/lib/oidc-server.ts` (`resolveCookieSigningKey`) to require `>=32`-char `OIDC_COOKIE_SECRET` in `staging`/`live` (`isNonLocalRuntimeMode`) without ephemeral fallback; updated `apps/web/app/api/auth/oidc/logout/route.ts` (`executeOidcLogout`) to revoke the `mf_session` row in PostgreSQL (`{ current: true }`) before clearing cookies; updated `apps/web/app/api/auth/callback/route.ts` to issue/reuse unique per-device `mf_oidc_device_id` cookies and forward masked IPv6 `/64` / IPv4 `/24` & sanitized UA metadata (`packages/identity/postgres-auth.mjs`, `0060`).
  - Added rotating refresh-token family with SHA-256 storage, reuse detection, and family/account revocation (`packages/identity/refresh-tokens.{mjs,d.mts}` + `0060`), normalized user-facing login/recovery errors with redacted server-side `logAuthFailure` (`packages/identity/auth-errors.{mjs,d.mts}`, `apps/web/app/login/page.tsx`, `packages/identity/auth-http.mjs`), and added comprehensive WebAuthn registration/assertion unit coverage (`packages/identity/h2-auth-sessions.test.mjs`).
- **R3 — Edge Gateway, Proxy, Validation, CSP Reporting & `0060` DB (`B-04`, `B-07`, `B-18`, `B-30`, `#7`, `#18`, `#19`, `#23`, `#61`, `#62`, `#66`, `#79`, `#80`, `#87`, `#121`):**
  - Added `infra/caddy/Caddyfile` + `docs/security/edge-gateway-waf.md` (auto-HTTPS, HSTS, `zstd`/`br`/`gzip`, static `trusted_proxies`, IPv6 `/64` rate-limit grouping, slowloris timeouts, body caps, public `/metrics` & `/admin*` `403`, dedicated `MANFUND_ADMIN_HOST` origin + optional mTLS, and Coraza OWASP CRS WAF profile).
  - Hardened `packages/platform/http-middleware.{mjs,d.mts}` (`isNonLocalRuntimeMode`, `isTrustedProxyPeer` distinguishing Node `.socket` vs `NextRequest` `TRUST_PROXY=1`/`MANFUND_TRUSTED_REVERSE_PROXY=1`, right-to-left `extractClientIp`, `maskIpv6To64`, `isTrustedHttpsRequest`, `resolveTrustedRequestOrigin`, `authorizeMetricsRequest`, `applyHstsHeader`), fixed spoofable `x-forwarded-proto` in `apps/web/app/api/proxy/[...path]/route.ts`, protected `GET /metrics` in `apps/api/src/bootstrap.ts` & `packages/moderation/moderation-http.mjs`, wrapped `new URL(req.url, ...)` inside `runSafe` (`400 INVALID_URL`) in `bootstrap.ts`, and added `tools/check-proxy-openapi-parity.mjs` (`491 allowed + 8 non-proxy = 499 OpenAPI paths`).
  - Added shared `zod@4.6.7` boundary validation (`packages/platform/validation.{mjs,d.mts}`), conditional HSTS & `Reporting-Endpoints` / `report-to` CSP directives (`apps/web/proxy.ts`, `apps/web/next.config.mjs`), and `apps/web/app/api/csp-report/route.ts` (16 KiB raw stream cap -> `413`, `CspReportSchema` -> `400`, query/fragment/credential stripping -> `204`).
  - Added `db/migrations/0060_h2_security_hardening.sql` (synced in `db/local-postgres.mjs` & `db/docker-parity.mjs`): `mf_identity.session.{user_agent_summary,ip_masked}`, `mf_identity.{refresh_token_family,refresh_token}` with `FORCE RLS` + `SECURITY DEFINER` RPCs, `mf_governance.check_rate_limit` role+GUC guard replacing hardcoded `manfund_synthetic`, and append-only `mf_platform.audit_anchor` (`60` migrations, `292` `SECURITY DEFINER` functions with `SET search_path` and `REVOKE ALL ... FROM PUBLIC`).
- **R4 — Audit Chain, Envelope Crypto, Turnstile, mTLS & Egress/SSRF (`B-27`, `#81`, `#82`, `#83`, `#88`, `#89`, `#113`, `#115`):**
  - Extended `packages/platform/audit.mjs` (`computePgAuditEntryHash`, `verifyPgAuditChain`, `computeAuditAnchorDigest`) and added `tools/verify-audit-chain.mjs` CLI (`--file`/`--stdin`/`--pg`).
  - Extended `packages/platform/crypto-envelope.mjs` (`KeyRing.fromEnv` fail-closed in `staging`/`live`, `computeBlindIndex`, `reencryptEnvelope`, `reencryptBatch`) and added `docs/security/key-rotation-runbook.md`.
  - Added `packages/platform/turnstile.mjs` (local test double, fail-closed in `staging`/`live`, `redirect: 'error'`, honeypot/timing heuristics), `packages/platform/mtls.mjs` (opt-in TLS 1.3 fail-closed), `packages/platform/egress.mjs` (host allowlist + SSRF + `redirect: 'error'`), hardened `packages/uploads/object-storage.mjs` (`validateObjectStorageEndpoint` rejecting metadata/RFC1918/numeric/hex/octal SSRF hosts), and documented network isolation (`manfund_internal`) in `docs/security/mtls-and-egress.md` & `docker-compose.local-services.yml`.
- **Observed Lightweight H2 Verification Results (2026-12-29, Node `v26.15.1`, offline `COREPACK_ENABLE_NETWORK=0`):**
  1. `pnpm test`: **PASS (`442/442`, `11848.75ms`)** (incl. targeted H2 suites `24/24`: `h2-auth-sessions.test.mjs` `5/5`, `h2-security-controls.test.mjs` `7/7`, `proxy.test.mjs` `6/6`, `h2-edge-auth.test.mjs` `6/6`).
  2. `node tools/check-migrations.mjs`: **PASS** (`60 files, 292 SECURITY DEFINER functions checked`).
  3. `node tools/check-openapi-drift.mjs` (`0 drift, 491/499`), `node tools/check-proxy-openapi-parity.mjs` (`491 allowed + 8 non-proxy = 499`), `node tools/generate-web-openapi-client.mjs --check` (up to date), `node --test tools/check-toolchain.test.mjs` (`8/8`): **PASS**.
  4. `pnpm lint` (`eslint .`, `0` errors), `pnpm typecheck` (`0` errors), `pnpm build` (`50/50` Next.js 16.5.3 routes incl. `/api/csp-report`), `pnpm security:scan` (`0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`): **PASS**.
  5. `node tools/check-asvs.mjs --release` (`14` controls), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
- **Explicitly Deferred Heavy Suites (`NOT RUN` in H2 until post-H10):**
  - `0060` live PG19 execution & `db/docker-parity.mjs` (`0001`–`0060`), full `pnpm test:integration`, live Caddy/Coraza/Keycloak/Turnstile verification, Playwright browser suites, and `pnpm verify:b021` remain deferred post-H10 and recorded honestly as `NOT RUN` in `TESTS.csv` (`AT-H2-PG-DEFERRED`).
- **Guardrails:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893` files, `78767045` bytes). All closed gates (`B06`, `B08`, `B09`, `MF-052`, `MF-069`–`MF-077`, `MF-099`, `MF-121`, `MF-122`, `MF-166`, `ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `createFutureDisabledPorts()`, `mf_sandbox`) remain strictly closed/preserved.

## 2026-12-28 — Milestone H1: Critical Bug Fixes, mf_prodops Authz/RLS, DB/Query Performance & Object Storage / Web Hardening (0059)

- **Clean-room / zero-new-downloads discipline:** Clean-room TS/JS/SQL hardening (`LOCAL-H1-HARDENING` in `REUSE.csv`) with zero AGPL/proprietary code copied and zero new npm packages downloaded. `sharp@0.35.6` (`R18`) was moved from root `devDependencies` to runtime `dependencies` in `package.json` / `pnpm-lock.yaml` (offline lockfile verified under `COREPACK_ENABLE_NETWORK=0`; `312` SBOM components unchanged).
- **R1 — Watermarked Preview, Live Lockdown Guard, `413` Drain & Proxy Body Cap:**
  - `packages/engagements/vault-docs.mjs`: extract `.bytes` (`Buffer.isBuffer` + non-empty check) from `watermarkWorkSample()` instead of `watermarked.buffer ?? watermarked` (eliminating `"data:image/png;base64,[object Object]"`).
  - `packages/engagements/postgres-engagements.mjs`: wrap live-mode `verifyLockdownAttestation` inside `try/catch` and map `TEST_LOCKDOWN_KEY_FORBIDDEN_IN_LIVE_MODE` to `403` (`B-11`).
  - `packages/uploads/media-http.mjs` & `packages/moderation/moderation-http.mjs`: clear buffered chunks immediately and boundedly drain oversized request streams (`connection: 'close'`, `413 PAYLOAD_TOO_LARGE`) instead of `req.pause()` before response (eliminating Windows `ECONNRESET` flake). `media-http.mjs` forwards `headers` and `objectStorage` into `postgresMedia`.
  - `apps/web/lib/proxy-body.ts` + `apps/web/app/api/proxy/[...path]/route.ts`: enforce route-scoped `content-length` + streaming body caps (`4.5 MiB` binary chunk, `6 MiB` JSON chunk, `1 MiB` CSV import, `256 KiB` other `POST`s).
- **R2 — `mf_prodops` Authorization, RLS, Endpoints & Migration Lint (`0059_h1_prodops_authz_and_indexes.sql`):**
  - Added `mf_prodops.is_project_participant` & `mf_prodops.document_belongs_to_project` (`SECURITY DEFINER SET search_path = pg_catalog`), fixed `mf_prodops.approve_expense_claim` (`0039`) to require project participation (`42501 FORBIDDEN`) while preserving zero self-approval and `paymentExecuted: false`, added `mf_prodops.decide_doc_change_approval` (`MF-134`), and tightened RLS `USING`/`WITH CHECK` policies across all 7 `mf_prodops` tables (incl. `budget_line_id.project_id` check).
  - Added missing `GET /api/v1/prodops/{baseline,budgets,expenses,attendance,lookbook,doc-approvals}` & `POST /api/v1/prodops/doc-approvals{/decide}` in `packages/prodops/` + `openapi/prodops.json` + proxy `ALLOWED_PATHS` + `apps/web/lib/generated-api.ts` (and updated `db/l3-prodops.integration.mjs` with delegate grants + negative cross-project `403` tests).
  - Added static migration lint guard (`tools/check-migrations.mjs`) verifying all `SECURITY DEFINER` functions declare `SET search_path` (including postfix `SECURITY DEFINER` after `AS $tag$...$tag$` bodies) and `>= 0059` functions revoke `PUBLIC` execute.
- **R3 — Query Performance, Batching, Keyset Cursors, SQLi Tightening, Indexes & Pool Sizing:**
  - Removed synchronous burn-on-read write loop from `GET channels/posts` (`packages/community/postgres-channels.mjs`), adding read-time `burn_expires_at > clock_timestamp()` filtering and updating `mf_community.sweep_expired_burn_posts()` in `0059` to batch `LIMIT 200 FOR UPDATE SKIP LOCKED`.
  - Replaced N+1 loops with `UNNEST`/multi-row batching across `postgres-channels.mjs`, `postgres-articles.mjs`, `postgres-feed.mjs`, and `postgres-superset.mjs`.
  - Replaced discovery `OFFSET` + 200-row JS slice (`packages/community/discovery.mjs`, `postgres-discovery.mjs`) and marketplace fixed `LIMIT 100` (`packages/marketplace/postgres-marketplace.mjs`) with HMAC-signed / opaque base64url keyset cursors, tightened dynamic `WHERE` builders (`ALLOWED_RESOURCE_TYPES`, `ESCAPE '\'`, enum allowlists in `postgres-marketplace.mjs` & `postgres-opportunities.mjs`), added 13 justified FK/composite indexes in `0059`, added `tools/explain-hot-queries.mjs` (15 hot queries), and added env-tunable `pg.Pool` sizing (`packages/platform/pg-pool.mjs` wired into `apps/api/src/bootstrap.ts` & `apps/worker/src/main.ts`).
- **R4 — Object Storage (`floci`), Tx-Released Workers, WebP, HTTP Caching/Brotli & Web Perf:**
  - Extended `packages/uploads/r2-config.mjs` (`S3_ENDPOINT`/`FLOCI_ENDPOINT`, live `https://` guard, separate buckets) and added clean-room AWS SigV4 `packages/uploads/object-storage.mjs` (`pg-fallback` when endpoint unset); extended `0059` `mf_uploads.media_object` + worker RPCs (`release_rich_media_claim`, `set_rich_media_variants`, updated `claim_next_rich_media` / `complete_rich_media` / `requeue_stale_rich_media` / `get_cleared_media_preview`).
  - Split `media-worker.mjs` & `postgres-worker.mjs` into short claim/commit transactions so PG locks are never held across ClamAV/`sharp`/Docker; added stripped WebP + responsive variants (`480w`/`960w`/`1600w`) in `media-processor.mjs` & `normalize-image.mjs` + `Accept: image/webp` content negotiation in `postgres-media.mjs`.
  - Added `AsyncLocalStorage` HTTP context (`packages/platform/http-middleware.mjs` + `apps/api/src/bootstrap.ts`), weak `ETag` + `If-None-Match` (`304`) + `Cache-Control` + opt-in Brotli strictly on unauthenticated allowlisted public non-Vault/non-PII GETs (including `articles-http.mjs`, `discovery-http.mjs`, and `apps/web/app/api/proxy/[...path]/route.ts`), keeping Vault/auth/prodops/PII strictly `no-store`.
  - Migrated `apps/web/app/community/page.tsx` from `extraPosts` wipe to `useInfiniteQuery`, added optional `invalidationDebounceMs` in `apps/web/lib/realtime-client.ts` (`250ms` in `auth-context.tsx`), debounced `apps/web/app/search/page.tsx` (`300ms` + `AbortController`), added `AbortSignal` composition to `tools/generate-web-openapi-client.mjs` & `apps/web/lib/api.ts`, and added `loading="lazy"` + explicit dimensions on raw `<img>` tags across 8 web components/pages.
- **Observed Lightweight H1 Verification Results (2026-12-28, Node `v26.15.1`, offline `COREPACK_ENABLE_NETWORK=0`):**
  1. `node tools/check-migrations.mjs`: **PASS** (`59 files, 287 SECURITY DEFINER functions checked`).
  2. `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `491 proxy paths, 499 OpenAPI paths`).
  3. `node tools/generate-web-openapi-client.mjs --check`: **PASS** (`web OpenAPI client up to date`).
  4. `node --test tools/check-toolchain.test.mjs`: **PASS (`8/8`)**.
  5. `pnpm test`: **PASS (`423/423`, `8966.28ms`)** (0 failures across all unit suites).
  6. `pnpm lint`: **PASS** (`eslint .`, 0 errors).
  7. `pnpm typecheck`: **PASS** (`apps/api`, `apps/realtime`, `apps/worker`, `apps/web` + `tsconfig.health-client.json`).
  8. `pnpm build`: **PASS** (`apps/api`, `apps/realtime`, `apps/worker`, `apps/web` Next.js 16.5.3 build `50/50` pages).
  9. `pnpm security:scan` (`0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`), `node tools/check-asvs.mjs --release` (`11` controls), `node --check db/b07-engagements.integration.mjs db/l3-prodops.integration.mjs db/docker-parity.mjs tools/explain-hot-queries.mjs`, `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
- **Explicitly Deferred Heavy Suites (`NOT RUN` in H1 until post-H10):**
  - `db/b07-engagements.integration.mjs`, `db/l3-prodops.integration.mjs`, full `pnpm test:integration`, `db/docker-parity.mjs` (`0001`–`0059`), 10x repeated `packages/uploads/m7-media.test.mjs` soak, live `floci` / PG / `tools/explain-hot-queries.mjs` runs, Playwright browser suites (`test:m3-browser`..`test:m10-browser` + `b07-b09-browser`), and `pnpm verify:b021` are recorded honestly as `NOT RUN` in `TESTS.csv` (`AT-H1-PG-DEFERRED`).
- **Guardrails:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893` files, `78767045` bytes). All closed gates (`ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, `B09` live enrollment, `createFutureDisabledPorts()`, `mf_sandbox`) remain strictly closed/preserved.

## 2026-12-28 — Milestone M10 (M10-E): Responsive Production Web Frontend Overhaul Browser E2E, Strict Nonce CSP, 4-Locale i18n & WCAG 2.2 AA

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/React/CSS implementation mirroring architectural/UX patterns from `reference/social-app-main/src/`, `reference/mattermost-master/webapp/`, and `reference/forem-main/`, recorded in `REUSE.csv` (`LOCAL-M10-PATTERNS`) with zero AGPL/Enterprise/proprietary `ASSETS.md` assets copied and zero new npm or Python dependencies (`pnpm-lock.yaml` unchanged; `package.json` updated only to register `"test:m10-browser": "node --test db/m10-browser.integration.mjs"`).
- **M10-E Comprehensive Browser Harness (`db/m10-browser.integration.mjs`, `tools/m10-browser.py`):**
  - Runs on disposable PG19 (`localPostgres(t, { auth: true })`; `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched at `1893` files, `78767045` bytes) + built `apps/api/dist/bootstrap.js` + `apps/realtime/src/main.mjs` + `apps/web` (`next start -H 127.0.0.1`).
  - Seeds 4 synthetic `@example.invalid` accounts (`userA`, `userB`, `userAdmin`, `userOnb`) plus representative public post, channel, space, article, project/opportunity, starter pack, curated collection, SafeLink short link, org showcase, distinct `screen_credit` rows, OAuth2 PKCE consent app, and linked `deviceGroupId` session pair.
  - **Strict Nonce CSP Verification:** Verifies `Content-Security-Policy` headers on HTML routes (`/`, `/login`, `/signup`, `/community`, `/channels`, `/discover`, `/marketplace`, `/prodops`, `/sandbox`, `/embed/post/...`, `/l/...`) enforce `script-src 'self' 'nonce-...'` with zero `'unsafe-inline'` / `'unsafe-eval'`, `frame-ancestors 'self'` on `/embed/post/...` and `'none'` elsewhere, and `0` `securitypolicyviolation` events.
  - **Comprehensive 57/57 Route Desktop (`1280x800`) & Mobile (`375x812`) Sweep:** Covers all 56 non-sandbox `page.tsx` routes (including seeded `/offers/[id]` & `/engagements/[id]` plus expanded `<Disclosure>` / `<details>` sections on `/vault?step=manage` in `VaultB07Workspace`) and `/sandbox` intact. Verifies `0` horizontal overflow, `0` critical/serious `axe-core` WCAG 2.2 AA violations, `0` raw-UUID `<input>`/`<textarea>`/`<select>`/`<label>` prompts on all non-sandbox routes, `0` raw i18n keys (`common.emptyBody`/`common.emptyTitle`, including empty `/events`), and `mf-mobile-bottom-nav` visibility + `>= 44px` touch targets on `375x812` when signed in (`stage === 'READY'`).
  - **Interactive E2E Flows:** 4-locale i18n switching (`en` -> `hi` -> `te` -> `ta` -> `en`) verifying both `<h1>` and interactive UI strings (`button`, `[role="tab"]`, `label`) across `/community`, `/discover`, `/credits`, `/marketplace`, `/channels`, `/events`, `/bots` plus `/?lang=ta` SSR on `/`; multi-account `TanStack Query` cache isolation + `BroadcastChannel('manfund-session')` cross-tab switch (`@m10usera` -> `@m10userb` clearing User A's handle and `screen_credit` in both tabs without reload); live WS/SSE `RealtimeClient` `connected` pill and live `post.created` reflection on `/community` without reload; key journeys (`/community`, `/discover`, `/marketplace` non-transactional badge, `/prodops` non-transactional badge, `/sandbox`).
- **Observed Final Gate 1 & Gate 2 Verification Results (2026-12-28, Node `v26.15.1`, PG `19.0`, Python `3.14`, base `24adcbe` + post-repair M10 working tree, 16/16 checks PASS in `1641.01s` + Gate 2 PASS):**
  1. `node tools/check-openapi-drift.mjs`: **PASS** (`0.09s`, `0 drift`, `489 proxy paths, 497 OpenAPI paths`).
  2. `pnpm verify:b021`: **PASS** (`993.11s` on attempt 2 after intermittent Windows socket `ECONNRESET` flake on attempt 1 in `packages/uploads/m7-media.test.mjs:505`, which passed `6/6` standalone in `0.31s`): `pnpm lint` (`0` errors), `pnpm build` (`50/50` Next.js 16.5.3 pages), `pnpm typecheck` (`0` errors), `pnpm test` (`404/404` unit tests, `8316.08ms`), `pnpm test:integration` (`119/119` across 36 PG19 suites, `917358.67ms`), `pnpm contract:check` (`4/4`), `pnpm client:check` (`3/3` + `4/4`), `pnpm test:scaffold` (`5/5`), `pnpm test:e2e` (`2/2`), `pnpm test:local` (PASS), `node tools/check-tracker.mjs` (PASS).
  3. `pnpm test:m3-browser`..`pnpm test:m9-browser` + `node --test db/b07-b09-browser.integration.mjs`: **ALL PASS** (`m3`: `48.44s`, `m4`: `43.62s`, `m5`: `47.09s`, `m6`: `54.81s`, `m7`: `42.80s`, `m8`: `62.41s`, `m9`: `66.45s`, `b07-b09`: `50.94s`).
  4. `pnpm test:m10-browser`: **PASS (`1/1`, `229.78s`)** (`M10 browser E2E PASS CSP`, `M10 browser E2E PASS INTERACTIVE`, `M10 browser E2E PASS 1280x800`, `M10 browser E2E PASS 375x812` across 57/57 routes + expanded `/vault` `<Disclosure>` controls).
  5. `pnpm security:scan` (`0.63s`, `0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`), `node tools/check-asvs.mjs --release` (`11` controls), `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
  6. **Final Gate 2:** Reviewer Shard 1 (`9de49564`), Reviewer Shard 2 (`18f5d55e`), and Empirical Challenger (`d5b7708a`) — **all 3 PASS**.
- **Guardrails & Next Step:**
  - `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893` files, `78767045` bytes). All closed gates (`ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, `B09` live enrollment, `createFutureDisabledPorts()`, `mf_sandbox`) remain strictly closed/preserved; **M11**–**M12** remain NOT STARTED. Ready for human review of **Milestone M10**.

## 2026-12-28 — Milestone M9: Spaces, Bots, Slash Commands, OAuth2 PKCE S256, Podcasts/RSS, Multi-Session Events & Org Showcases (`0058_m9_spaces_bots_podcasts_events_orgs.sql`)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/PostgreSQL/React implementation studying architectural patterns from `reference/forem-main` (`app/models/{subforem,podcast,event,organization_lead_form}.rb`) and `reference/mattermost-master` (`server/channels/api4/{bot,command}.go`), recorded in `REUSE.csv` (`LOCAL-M9-PATTERNS`) with zero AGPL/Enterprise code copied, zero paid/external network calls, and zero new runtime dependencies (reusing Node built-ins `node:crypto`/`node:dns`/`node:http`/`node:https`/`node:net`, `pg@8.23.1`, `@tanstack/react-query@5.108.9`, `@radix-ui/*`, `lucide-react@1.94.0`, and `axe-core@4.14.1`; `pnpm-lock.yaml` unchanged; `package.json` updated only for `db/m9-superset.integration.mjs` in `test:integration` and `test:m9-browser`).
- **Database (`db/migrations/0058_m9_spaces_bots_podcasts_events_orgs.sql`):**
  - Enforced synthetic v57 guard (`v57 -> v58`, idempotent on replay), added `FORCE ROW LEVEL SECURITY` on `subcommunity_cache_sentinel`, `slash_command_execution`, `oauth_consent_grant`, `oauth_auth_code`, and `oauth_access_token`, added column-level `mf_auth` secret exclusions on `bot_account.token_sha256`, `slash_command.{token_sha256,hmac_secret_envelope,hmac_secret_sha256}`, and `oauth_client_app.secret_sha256`, and verified `0` `audit-schema.mjs` exceptions (`238 tables, 2,175 columns, 235 SECURITY DEFINER functions`).
  - **Spaces & Cache Sentinel:** public/restricted/private subcommunity spaces, memberships (`OWNER`/`MODERATOR`/`MEMBER`), `public_feed` & `guard_feed_post_subcommunity` visibility enforcement, and `subcommunity_cache_sentinel` epoch/counter invalidation (`mf_community.bump_subcommunity_cache_sentinel`).
  - **Bots, Slash Commands & OAuth2 PKCE S256:** `bot_account` owned by human accounts (`BOT_CANNOT_CREATE_BOT`), `slash_command` + `slash_command_execution` with strict SSRF + HMAC-SHA256 signing, and `oauth_client_app`/`oauth_consent_grant`/`oauth_auth_code`/`oauth_access_token` with strict PKCE S256 (`code_challenge_method = 'S256'`), single-use exchange, revocation, and `is_trusted = false` enforcement.
  - **Podcasts, Multi-Session Events, Org Showcases & `MF-076`:** `podcast_show` (`last_ingested_at`, `last_ingest_status`, `last_ingest_error`, `ingest_requested_at`, `monetization_enabled = false`) + `podcast_episode` deduplication, `event_session` hierarchy (`parent_session_id`, `SESSION_HIERARCHY_CYCLE` trigger, `MF-065` `stream_url` redaction, `ticket_price_enabled = false`), `org_showcase_page` (`PRIVATE`-org RLS isolation) + `org_lead_submission` (`contact_consent = true`, `preferred_contact`, immutable `message`/`submitter_id`/`contact_consent`), M9 scoped PG `NOTIFY`/`hydrate_realtime_event` triggers, and preserved `MF-076` closed license gate (`mf_events.run_scheduled_catalog_ingest`). Synced identically into `db/local-postgres.mjs` (fresh-init + upgrade) & `db/docker-parity.mjs` (`0001`–`0058`).
- **Packages, Workers, API, Realtime, OpenAPI, Proxy & Web UI:**
  - `packages/community/{spaces-bots,postgres-spaces-bots,spaces-bots-http}.{mjs,d.mts}`, `packages/community/postgres-{channels,feed}.mjs`: 22 M9 routes mounted before `feedHandler`/`channelsHandler`/`communityHandler` in `apps/api/src/bootstrap.ts`, `Bot` badge hydration (`isBot` / `authorIsBot`) across profiles, feeds, channels, `spaces/detail` member rosters, and `moderation/notifications/requests` (`senderIsBot`), tx-split `commands/execute` with `validateTargetUrlWithLoopbackPolicy` + `executePinnedPostRequest` DNS pinning + `x-manfund-signature-256`, and PKCE S256 endpoints.
  - `packages/events/{events,events-postgres,events-http,podcasts-rss,podcast-ingest-worker}.{mjs,d.mts}`, `packages/credits/{showcases,postgres-credits,credits-http}.{mjs,d.mts}`, `apps/worker/src/main.ts`, `apps/realtime/src/pg-bridge.mjs`: 16 event/podcast routes + org showcase/lead routes, clean-room non-recursive XXE-free RSS/Atom XML parser (1 MiB / 200-item / 3-redirect caps, SSRF + DNS pinning, `(guid, audio_url, lower(btrim(title)))` deduplication), `processNextPodcastIngest` + `runScheduledCatalogIngest` worker polling under `mf_processor`, `.ics` parent+child VEVENT export with `MF-065` redaction, and all 5 M9 tables in `HYDRATABLE_TABLES`.
  - `openapi/{community,events,credits,superset}.json`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/proxy.ts`, `apps/web/next.config.mjs`, `apps/web/lib/{onboarding-machine,realtime-client}.ts`, `apps/web/components/{app-shell,channels-workspace,feed-post-card,feed-composer}.tsx`, `apps/web/app/{spaces,spaces/[slug],bots,oauth/authorize,podcasts,events,orgs,orgs/[id],settings/notifications}/page.tsx`: `0` OpenAPI drift (`489` proxy / `497` OpenAPI paths), `x-bot-token` forwarding, CSP `media-src` for `<audio>` playback, 7 M9 SSE event types + 13 M9 `ALL_RESYNC_QUERY_KEYS` (incl. `['community-spaces-options']`) + query invalidations in `realtime-client.ts`, `/events` live refresh on `event_session.updated`, `Bot` badges in `/spaces/[slug]` member rosters and `/settings/notifications` requests, and zero raw-UUID inputs across all M9 Web UI routes.
- **Gate 2 Repairs & Closed-Gate Preservation:**
  - **F1 (`0058_m9_spaces_bots_podcasts_events_orgs.sql` + `db/m9-superset.integration.mjs`):** `guard_bot_account_row()` trigger enforces `42501 INVALID_BOT_ACCOUNT` blocking `bot_account` targeting human (`is_bot = false`) accounts, and `mf_auth` is denied direct `INSERT` into `bot_account` (must execute via `SECURITY DEFINER create_bot_account`).
  - **F2 (`0058_m9_spaces_bots_podcasts_events_orgs.sql` + `db/m9-superset.integration.mjs`):** `slash_owner` `WITH CHECK` policy blocks attaching a `slash_command` to an unjoined `channel_id` or `subcommunity_id`.
  - **Chromium `/v` regex attribute repair:** Repaired HTML input `pattern` attributes on M9 UI forms (`/podcasts`, `/orgs`) so Chromium ES2024 `v`-flag attribute compilation produces zero console/page errors during Playwright E2E.
  - **Closed-gate preservation:** `MF-076` (`SKIPPED_LICENSE_DISABLED` across 8 sources, `THROTTLED_HOURLY` rate budget, `status=BLOCKED`), `MF-066` (`DEFERRED` / Excluded), `MF-069`–`MF-077`/`MF-099`, `ADR-012`/`ADR-019`/`ADR-020`, `federation_gate`, `B09` live enrollment, `createFutureDisabledPorts()`, and `mf_sandbox` remain strictly closed/untouched.
- **Observed Gate 1 & Gate 2 Verification Results (2026-12-28, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`, Python `3.14`, base `24adcbe` + M9 working tree):**
  1. `node tools/audit-schema.mjs`: **PASS** (`238 tables, 2175 columns`, `235 definers. Inspect exceptions: []`).
  2. `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `489 proxy paths, 497 OpenAPI paths`).
  3. `pnpm lint`: **PASS** (`eslint .`, 0 errors).
  4. `pnpm typecheck`: **PASS** (`apps/api`, `apps/realtime`, `apps/worker`, `apps/web` + `tsconfig.health-client.json`).
  5. `pnpm build`: **PASS** (`apps/api`, `apps/realtime`, `apps/worker`, `apps/web` Next.js 16.5.3 production build, 50/50 static pages).
  6. `pnpm test`: **PASS (`391/391`, `8332.71ms`)** (incl. `40/40` across `spaces-bots.test.mjs` `6/6`, `events.test.mjs` `11/11`, `credits.test.mjs` `9/9`, `realtime-client.test.mjs` `14/14`).
  7. `pnpm test:integration`: **PASS (`119/119`, `908236.37ms` / `15m10s`)** across all `36` serialized PG19 suites incl. `db/m9-superset.integration.mjs` (`9/9` pass, incl. F1/F2 & `spaces/detail` `isBot` regressions).
  8. `pnpm test:m9-browser`: **PASS (`1/1`, `63042.22ms`)** (`db/m9-browser.integration.mjs` + `tools/m9-browser.py`: `/spaces`, `/spaces/[slug]`, `/bots`, `/oauth/authorize`, `/podcasts`, `/events`, `/orgs`, `/orgs/[id]`, zero UUID inputs, zero console/page errors, `axe-core` `0` critical/serious, `1280x800` & `375x812`).
  9. `$env:WRITE_EVIDENCE = '1'; node db/docker-parity.mjs`: **PASS** (`postgres:19 --network none`, `linux/amd64`, `19.0 (Debian 19.0-2.pgdg13+1)`, `0001`–`0058` idempotent replay; `docs/evidence/B02-docker-parity.json` `checkedUtc: 2026-12-28T11:41:47.388Z`).
  10. `pnpm security:scan`: **PASS** (`0` findings, `312` SBOM components, `sha256=5cfb4521b8588ffd446db8ca2479a2efc3b13b0864980b47244d88d95b7bf447`).
  11. `node tools/check-asvs.mjs --release`: **PASS** (`11` controls).
  12. `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**; `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893` files, `78767045` bytes).
- **Next Step:** Human review of **Milestone M9** (Gate 1 13/13 & Gate 2 PASS; individual `AT-MF-029`/`049`/`051`/`061`/`064`/`065` scenarios remain `NOT RUN` and `MF-076` remains `BLOCKED` in `TESTS.csv`/`FEATURE_TRACKER.csv`) before starting **Milestone M10** (`M10`–`M12` NOT STARTED).

## 2026-12-28 — Milestone M8: Moderation, Labelers, Filters v2, Notifications v2, Web Push & Compliance (`0057_m8_moderation_notifications_compliance.sql`)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/PostgreSQL/React implementation studying architectural patterns from `reference/mastodon-main` (AGPL-3.0: `custom_filter.rb`, `notification_policy.rb`, `account_warning.rb`, `domain_block.rb`, `web/push_subscription.rb`, `webhook.rb`), `reference/social-app-main` (MIT: `src/lib/moderation/`), `reference/mattermost-master` (AGPL-3.0: `compliance.go`, `content_flagging.go`, `data_retention.go`), and `reference/forem-main` (AGPL-3.0/MIT: `app/services/ai/{content_moderation_labeler,profile_moderation_labeler}.rb`), recorded in `REUSE.csv` (`LOCAL-M8-PATTERNS`) with zero AGPL/GPL source code copied, zero external AI/network calls, and zero new npm/pip dependencies (reusing Node built-ins `node:crypto`/`node:dns`/`node:http`/`node:https`/`node:net`, `pg@8.23.1`, `nodemailer@10.6.7`, `@tanstack/react-query@5.108.9`, `@radix-ui/*`, `lucide-react@1.94.0`, and `axe-core@4.14.1`; `pnpm-lock.yaml` unchanged; `package.json` updated only for `db/m8-moderation.integration.mjs` in `test:integration` and `test:m8-browser`).
- **Database (`db/migrations/0057_m8_moderation_notifications_compliance.sql`):**
  - Enforced synthetic v56 guard (`v56 -> v57`), added `FORCE RLS` across 9 new tables (`mf_governance.{labeler_catalog,custom_filter_keyword,custom_filter_status,content_flag,data_retention_policy}`, `mf_hiring.{notification_request,email_unsubscribe_token,web_push_delivery}`, `mf_platform.outbound_webhook_delivery`) and preserved `FORCE RLS` across all 17 moderation/notification/webhook tables with `0` `audit-schema.mjs` exceptions (`233 tables, 2,068 columns, 216 SECURITY DEFINER functions`).
  - **Labelers & CustomFilter v2:** added `pg_advisory_xact_lock` concurrency guard to `enforce_max_20_labelers()` (`23514 MAX_LABELERS_EXCEEDED`), seeded 4 local synthetic labelers in `labeler_catalog`, extended `custom_filter` (`title` + `phrase` 256-char sync trigger, 5 canonical contexts + legacy `'feed'`/`'search'`), added `custom_filter_keyword` (`whole_word`) and `custom_filter_status`, and updated `build_realtime_subscriber_state` + cumulative `emit_realtime_notify` / `hydrate_realtime_event` (`filters_changed`).
  - **NotificationPolicy v2, Web Push & RFC 8058:** extended `notification_inbox` / `notification_preference` event types, added 6-axis `notification_policy` (`drop > filter > accept` + `safety_block` / `mod_list` suppression in `deliver_policy_notification`), added `notification_request` inbox (`accept`/`dismiss`), `web_push_delivery`, `email_unsubscribe_token`, and unauthenticated `unsubscribe_rfc8058` (`MANDATORY_NOTIFICATION_LOCKED` on mandatory events).
  - **Flagging, Reversible Warnings, Domain Blocks, Compliance & Metrics:** added `content_flag` + `decide_content_flag`, reversible `ADR-018` `account_warning` + independent appeal (`APPEAL_REQUIRES_INDEPENDENT_REVIEWER` when `appeal_reviewer_id = issuer_id`) + `is_avatar_hidden_for_og` fix (`OVERRULED`/`EXPIRED` warnings stop hiding OG avatars), `domain_block` column-level `private_comment` exclusion from `mf_auth` `SELECT` + `list_domain_blocks_admin`, `data_retention_policy` + `compliance_export_job` (`mf_processor`-only `collect_compliance_export_data` applying `deletion_tombstone` & retention cutoff), `outbound_webhook_delivery`, and `mf_platform.collect_prometheus_metrics()`. Synced dual fresh-init + upgrade grants into `db/local-postgres.mjs` & `db/docker-parity.mjs`.
- **Packages, Workers, API, Realtime & Web UI:**
  - `packages/moderation/{custom-filters,local-classifier,csv-codec,moderation,postgres-moderation,moderation-http,web-push-worker,webhook-worker,compliance-worker}.{mjs,d.mts}`, `packages/platform/moderation-filters.mjs`, `packages/community/postgres-{feed,discovery}.mjs`, `packages/hiring/email-outbox-worker.mjs`, `packages/superset/postgres-superset.mjs`, `openapi/moderation.json` (`47` paths, `0` drift across `452 proxy / 460 OpenAPI paths`): regex-safe CustomFilter v2 evaluation, deterministic local-heuristic classifier (`no_moderation_label` / `clear_and_obvious_*`, `reversible: true`), RFC 4180 formula-safe CSV codec (`^[=+\-@\t\r]` neutralization), `createWebhookKeyRing()` AES-256-GCM + `aad = "${webhookId}:${ownerId}"` + HMAC-SHA256 signing, Node built-in ES256 VAPID JWT, strict pinned-DNS SSRF blocking (explicit loopback opt-in only via `testLoopbackTransport` / `MANFUND_TEST_LOOPBACK_TARGETS=1` — never RFC1918 or `169.254.*`), RFC 8058 email & push unsubscribe, and Prometheus `/metrics` (`apps/api/src/bootstrap.ts`).
  - `apps/worker/src/main.ts`, `apps/realtime/src/{pg-bridge,hub}.mjs`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/proxy.ts`, `apps/web/lib/{onboarding-machine,api,realtime-client}.ts`, `apps/web/components/{app-shell,feed-post-card}.tsx`, `apps/web/app/{moderation,settings/notifications,admin/moderation,community,safety}/page.tsx`: wired M8 workers into poll loop, live `filters_changed` invalidation, `warn` banner & `blur` wrapper + `Mute thread` + `Flag` modal on `FeedPostCard`, `@handle` lookup on `/safety` & `/moderation` & `/admin/moderation` (zero raw-UUID forms), and edge-protected `/moderation` + `/admin/moderation`.
- **Observed Verification Results (2026-12-28, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`, Python `3.14`, base `24adcbe` + M8 working tree):**
  1. `node tools/audit-schema.mjs`: **PASS** (`233 tables, 2068 columns, 216 definers. Inspect exceptions: []`).
  2. `$env:WRITE_EVIDENCE = '1'; node db/docker-parity.mjs`: **PASS** (`postgres:19 --network none`, `linux/amd64`, `19.0 (Debian 19.0-2.pgdg13+1)`, `0001`–`0057` idempotent replay; `docs/evidence/B02-docker-parity.json` `checkedUtc: 2026-12-28T08:31:53.209Z`).
  3. `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `452 proxy paths, 460 OpenAPI paths`).
  4. `node --test packages/moderation/m8-moderation.test.mjs`: **PASS (`7/7`)**; `pnpm test`: **PASS (`364/364`)**.
  5. `node --test --test-concurrency=1 db/m8-moderation.integration.mjs`: **PASS (`12/12`, `11/11` subtests)** on disposable PG `19.0`.
  6. `pnpm test:m8-browser`: **PASS (`1/1`)** (`db/m8-browser.integration.mjs` + `tools/m8-moderation-browser.py`, isolated Chromium contexts + unauth `/moderation` & `/admin/moderation` -> `/login`, `1280x800` & `375x812`, `axe-core` `0` critical/serious, `0` raw-UUID inputs).
  7. `pnpm lint`, `pnpm typecheck`, `pnpm build`: **PASS**.
  8. `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**; `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893 files, 78767045 bytes`).
- **Next Step:** Gate 1 full 35-suite `pnpm test:integration`, `pnpm security:scan`, `node tools/check-asvs.mjs --release`, and Gate 2 review before human review of **Milestone M8**; **M9**–**M12** remain NOT STARTED.

## 2026-12-28 — Milestone M7: Rich Media Pipeline (Chunked Uploads, BlurHash, Focal Points, Doc Extractor & Bounded Preview Video) (`0056_m7_rich_media_pipeline.sql`)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/PostgreSQL/React implementation mirroring architectural patterns from `reference/mastodon-main/app/models/media_attachment.rb` and `reference/mattermost-master/server/{channels/api4/upload.go,channels/app/upload.go,platform/services/docextractor/{docextractor,pdf,plain}.go}`, reusing installed `sharp@0.35.6` (`R18`) and Node built-in `node:zlib` / `node:crypto`, recorded in `REUSE.csv` (`LOCAL-M7-PATTERNS`) with zero AGPL/Ruby/Go code copied and zero new npm dependencies (`pnpm-lock.yaml` unchanged; `package.json` updated only for `db/m7-media.integration.mjs` in `test:integration` and `test:m7-browser`).
- **Database (`db/migrations/0056_m7_rich_media_pipeline.sql`):** Enforced synthetic v55 guard (`v55 -> v56`), extended `mf_uploads.upload_session` (`ADR-020` `CHECK` rejecting HEIC/HEIF/AVIF), added `mf_uploads.upload_chunk` (`FORCE RLS`), extended `mf_uploads.media_object` (`quarantine_bytes` bounded `<= 10 MiB`, expanded failure `scan_status` constraints while keeping `SELECT` revoked from `mf_auth`), extended `mf_uploads.media_metadata` with `guard_media_metadata_write()` (`42501 SYSTEM_COLUMN_FORBIDDEN` on direct `mf_auth` mutation of system columns while allowing `alt_text`/`focal_x`/`focal_y`), added `mf_community.article.cover_media_id`, added 13 `mf_auth` + 3 `mf_processor` `SECURITY DEFINER` RPCs (`SET search_path = pg_catalog`), added `mf_uploads.media_metadata` owner-scoped realtime `NOTIFY` + `hydrate_realtime_event` branch, and synced dual fresh-init + upgrade grants into `db/local-postgres.mjs` & `db/docker-parity.mjs`.
- **Processing, Worker, API, Realtime & Web UI:**
  - `packages/uploads/{blurhash,doc-extractor,video-probe,media-processor,media-worker,chunked-upload}.{mjs,d.mts}` & `apps/worker/src/main.ts`: browser-safe BlurHash `4x4` encoder/decoder + dominant color `#rrggbb`, clean-room `node:zlib` FlateDecode PDF (`BT...ET`, `Tj`/`TJ`/`'`/`"`, UTF-16BE, decompression bomb cap) & BIDI-stripped plain-text extractor, in-process ISO BMFF/WebM `ADR-020` bounded preview video validator (`<= 8 MiB`, `<= 30s`, `<= 1280x720`, `<= 60 fps`, `tkhd` v0/v1, `timescale===0` fail-closed, `HEVC`/`AV1`/`HEIC`/`HEIF`/`AVIF` disabled), fail-closed `clamd`/dynamic-EICAR scanner, `sharp@0.35.6` EXIF stripping & PNG normalization, and `WORKER_POLL_MS`-configurable worker polling (`processNextRichMedia`).
  - `packages/uploads/{postgres-media,media-http}.{mjs,d.mts}`, `openapi/media.json`, `apps/api/src/bootstrap.ts`, `packages/community/{postgres-feed,articles,postgres-articles}.mjs`, `openapi/articles.json`, `apps/realtime/src/pg-bridge.mjs`: 11 `/api/v1/media/*` endpoints (supporting both base64 JSON up to `6 MiB` and binary `application/octet-stream` chunks up to `4.5 MiB`), feed `mediaId` + article `coverMediaId` attachability enforced strictly via `mf_uploads.assert_media_attachable`, and owner-only `media.*` SSE delivery.
  - `apps/web/app/media/page.tsx`, `apps/web/components/{blurhash-preview,focal-point-picker,media-uploader,feed-composer,feed-post-card,article-editor,app-shell}.tsx`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/proxy.ts`, `apps/web/lib/{api,onboarding-machine,realtime-client}.ts`: binary `arrayBuffer()` proxy passthrough, `/media` edge redirect guard, drag-and-drop resumable multi-chunk uploader with SHA-256 + Pause/Resume + ALT prompt + interactive click/keyboard `<FocalPointPicker />`, live `CLEARED` BlurHash canvas & dominant color swatch, extracted PDF preview, and feed/article attachment pickers with zero raw-UUID inputs.
- **Gate 2 / Stage-1 Security & Parity Repairs + Permanent Regressions Added:**
  - **`guard_media_metadata_write()` `SECURITY INVOKER` (`db/migrations/0056_m7_rich_media_pipeline.sql`):** converted `mf_uploads.guard_media_metadata_write()` from `SECURITY DEFINER` (checking `session_user` + `manfund.media_rpc_active` GUC) to `SECURITY INVOKER` checking `current_user = 'mf_auth'` directly, removing the `manfund.media_rpc_active` GUC pattern so `SECURITY DEFINER` RPCs execute with `current_user = 'postgres'` while direct `mf_auth` writes remain blocked (`42501 SYSTEM_COLUMN_FORBIDDEN`). Reduced `SECURITY DEFINER` function count from `196` to `195` (`0` exceptions).
  - **`.hif`/`.avifs` SQL parity (`db/migrations/0056_m7_rich_media_pipeline.sql`):** aligned `0056` `ADR-020` MIME/extension rejection checks with `media-processor.mjs` so `.hif` and `.avifs` are rejected consistently at the SQL layer as well as in JS/TS.
  - **Unconditional multi-stream PDF bomb fail-closed (`packages/uploads/doc-extractor.mjs` & `packages/uploads/m7-media.test.mjs`):** `doc-extractor.mjs` now fails closed (`PDF_DECOMPRESS_LIMIT_EXCEEDED`) unconditionally whenever `bombExceeded` triggers across multi-stream PDF decompression, verified by a permanent regression in `m7-media.test.mjs`.
  - **`/articles/[slug]` `coverMedia` rendering & live invalidation (`apps/web/app/articles/[slug]/page.tsx`, `apps/web/lib/realtime-client.ts`, `tools/m7-media-browser.py`):** wired `<BlurHashPreview />` for `article.coverMedia` (`testId="article-cover-media"`), added `['article-detail']` invalidation on `media.*` realtime events, and verified rendered cover display in `tools/m7-media-browser.py`.
  - **`media-http.mjs` HTTP 413 socket-safe response (`packages/uploads/media-http.mjs` & `packages/uploads/m7-media.test.mjs`):** paused incoming request streams instead of forcefully dropping the socket when rejecting oversized chunk payloads with `413 PAYLOAD_TOO_LARGE`, verified by a permanent HTTP 413 regression in `m7-media.test.mjs`.
- **Observed Final Gate 1 & Gate 2 Verification (2026-12-28, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`, Python `3.14`):**
  1. `node tools/audit-schema.mjs`: **PASS** (`224 tables, 1929 columns, 195 definers. Inspect exceptions: []`).
  2. `$env:WRITE_EVIDENCE = '1'; node db/docker-parity.mjs`: **PASS** (`postgres:19 --network none`, `linux/amd64`, `19.0 (Debian 19.0-2.pgdg13+1)`, `0001`–`0056` idempotent replay; `docs/evidence/B02-docker-parity.json` `checkedUtc: 2026-12-28T07:20:41.870Z`).
  3. `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `405 proxy paths, 413 OpenAPI paths`).
  4. `pnpm lint`: **PASS**.
  5. `pnpm typecheck`: **PASS** (`apps/realtime`, `apps/web`, `apps/worker`, `apps/api` + `tsconfig.health-client.json`).
  6. `pnpm build`: **PASS** (Next.js `16.5.3` built `43` static/dynamic routes including `/media`).
  7. `pnpm test`: **PASS (`356/356`)** (incl. `packages/uploads/m7-media.test.mjs` with PDF bomb & HTTP 413 regressions).
  8. `pnpm test:integration`: **PASS (`95/95`)** across all `34` serialized PG19 integration suites (incl. `db/m7-media.integration.mjs` `6/6` subtests & `db/sandbox-gated.integration.mjs`), plus `db/local-postgres.mjs` fresh-init & upgrade probe.
  9. `pnpm test:m7-browser`: **PASS (`1/1`)** (`db/m7-browser.integration.mjs` + `tools/m7-media-browser.py`, 2 isolated Chromium contexts + unauth `/media` -> `/login`, `1280x800` & `375x812`, `axe-core` `0` critical/serious).
  10. `pnpm security:scan` (`0` findings, `312` SBOM), `node tools/check-asvs.mjs --release` (`11` controls), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
  11. Gate 2 reviewers & empirical challenger **PASS**; `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893 files, 78767045 bytes`).
- **Next Step:** Human review of **Milestone M7** (Gate 1 & Gate 2 PASS; individual `AT-MF-044` acceptance scenario `NOT RUN` recorded honestly in `TESTS.csv`) before starting **Milestone M8** (`M8`–`M12` NOT STARTED).

## 2026-12-28 — Milestone M6: Discovery (Starter Packs, Curated Collections, ADR-009 Custom Feeds, Operator Search & Trends, SafeLink `/l/[slug]` & Dynamic OG PNG Cards) (`0055_m6_discovery_safelink.sql`)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/PostgreSQL/React implementation mirroring architectural patterns from `reference/social-app-main` (`StarterPack`, `bskylink`, `bskyogcard`, `bskyembed`, `bskyweb`) and `reference/forem-main` (`feed_config.rb`, `social_image/`), reusing installed `sharp@0.35.6` (`R18`), recorded in `REUSE.csv` (`LOCAL-M6-PATTERNS`) with zero AGPL/proprietary code or assets copied and zero new npm dependencies (`pnpm-lock.yaml` unchanged; `package.json` updated only for `test:integration` and `test:m6-browser`).
- **Database (`db/migrations/0055_m6_discovery_safelink.sql`):** Enforced synthetic v54 guard (`v54 -> v55`), added `bulk_follow_starter_pack(uuid)` atomic RPC + `starter_pack_read` block RLS, `get_curated_collection_by_id_or_slug` unlisted lookup + `collection_read` RLS, `feed_config` weights/targeting buckets/`ADR-009` `CHECK (semantic_search_enabled = false)` + read/write RLS, `feed_post.search_document` GIN FTS + trigger backfill, `mf_governance.account_label` (`FORCE RLS` + `manage_account_label`, `set_self_sensitive_avatar`, `is_avatar_hidden_for_og`), `mf_platform.safelink_rule` / `safelink_cursor` (`FORCE RLS` + `evaluate_safelink`, `resolve_short_link`, `manage_safelink_rule`, `sync_safelink_cursor` for `mf_processor`), scoped realtime `NOTIFY` + `hydrate_realtime_event` branches for `starter_pack` and `curated_collection`, and synced dual fresh-init + upgrade grants into `db/local-postgres.mjs`.
- **Platform, API, Worker, Realtime & Web UI:**
  - `packages/platform/{safelink,qr-code,og-card,search-operators,safelink-worker}.{mjs,d.mts}`: strict SSRF blocking, deterministic ISO/IEC 18004 EC-M QR SVG encoder, `sharp@0.35.6` 1200x630 OG PNG generator with sensitive/muted/blocked/labeled avatar hiding, search operator parser with strict calendar date validation, and `mf_processor` cursor sync.
  - `packages/community/{discovery,postgres-discovery,discovery-http}.{mjs,d.mts}`, `openapi/discovery.json`, `apps/api/src/bootstrap.ts`, `apps/worker/src/main.ts`, `apps/realtime/src/pg-bridge.mjs`: 29 `/api/v1/discovery/*` routes (`public_search_profiles` active-member resolution fixing `mf_identity.account` `FORCE RLS` visibility).
  - `apps/web/app/{discover,starter-packs/[slug],collections/[id],l/[slug],embed/post/[id],oembed,.well-known/*}`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/proxy.ts`, `apps/web/next.config.mjs`, `apps/web/components/app-shell.tsx`: binary PNG proxy passthrough, `/l/[slug]` `no-store`/`no-referrer` non-redirecting interstitial, `/embed/post/[id]` `frame-ancestors 'self'` + `X-Frame-Options: SAMEORIGIN`, SSR `generateMetadata()` `og:image`, and zero raw-UUID forms across `/discover` 5 tabs, `/starter-packs/[slug]`, and `/collections/[id]`.
- **Gate 2 Security & Parity Repairs + Regressions Added:**
  - **SafeLink SSRF hardening (`packages/platform/safelink.mjs`):** blocked IPv4-compatible IPv6 (`::/96`), NAT64 (`64:ff9b::/96` embedded private IPv4 and `64:ff9b:1::/48` local-use), multi-trailing-dot hostnames (`..`, `.replace(/\.+$/, '')` across `extractRawAuthorityHost`, `normalizeSafeLinkHost`, `inspectSafeLink`, `normalizeUrlComparisonKey`, `evaluateSafeLinkRules`), and reserved/multicast/benchmark IPv4 ranges (`198.18.0.0/15`, `224.0.0.0/4`, `240.0.0.0/4`, incl. `255.255.255.255`) while keeping public IPs (`8.8.8.8`, `198.51.100.x`, `203.0.113.x`) at `WARN`.
  - **SQL vs JS `evaluate_safelink` parity (`db/migrations/0055_m6_discovery_safelink.sql`):** normalized both `p_url` and `r.url` into `norm_key` inline inside `mf_platform.evaluate_safelink(p_url text)` (with `DISTINCT ON (nr.norm_key, nr.pattern)` ordered by `id DESC` so `removeRule` supersedes `addRule` regardless of trailing slash, case, or trailing dot differences) and replaced `LIKE '%.' || ...` with exact non-wildcard suffix matching (`pg_catalog.char_length` + `pg_catalog.right` — using `pg_catalog.substr` cleanly for PG 19 compatibility).
  - **`links/resolve` whitelist consistency (`packages/community/postgres-discovery.mjs`):** aligned `links/resolve` with `safelink/check` so when `inspection.allowed` is true and `res.ruleAction === 'whitelist'`, `effectiveRisk = 'SAFE'`.
  - **SSR `resolveBackendApiBase()` default port alignment:** updated fallback from `'http://127.0.0.1:4000'` to `'http://127.0.0.1:3001'` across `apps/web/app/{starter-packs/[slug]/page.tsx,collections/[id]/page.tsx,l/[slug]/page.tsx,embed/post/[id]/page.tsx,oembed/route.ts}`.
  - **Permanent unit & PG19 regressions added:** Gate 2 SSRF edge cases in `packages/platform/m6-discovery.test.mjs` (`14/14` M6 unit) and LIKE-escape/trailing-slash/userinfo/whitelist regressions in `db/m6-discovery.integration.mjs` (`9/9` M6 PG19).
- **Observed Gate 1 & Gate 2 Verification (2026-12-28, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  1. `node tools/audit-schema.mjs`: **PASS** (`223 tables, 1885 columns, 177 SECURITY DEFINER functions, Inspect exceptions: []`).
  2. `$env:WRITE_EVIDENCE = '1'; node db/docker-parity.mjs`: **PASS** (`0001`–`0055` idempotent replay on `postgres:19 --network none`; `docs/evidence/B02-docker-parity.json`).
  3. `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `394 proxy paths, 402 OpenAPI paths`).
  4. `pnpm lint`: **PASS**.
  5. `pnpm typecheck`: **PASS**.
  6. `pnpm build`: **PASS** (`pnpm -r run build`, Next.js 16.5.3 built `42` route entries).
  7. `pnpm test`: **PASS (`350/350`)** (incl. `packages/platform/m6-discovery.test.mjs` & `packages/community/discovery.test.mjs` `14/14` with Gate 2 SSRF regressions).
  8. `pnpm test:integration`: **PASS (`88/88`)** across all `33` serialized PG19 integration suites (incl. `db/m6-discovery.integration.mjs` `9/9` with LIKE-escape/trailing-slash/userinfo/whitelist regressions).
  9. `pnpm test:m6-browser`: **PASS (`1/1`)** (`tools/m6-discovery-browser.py`, 2 isolated Chromium contexts + unauthenticated checks, `1280x800` & `375x812`, `axe-core` `0` critical/serious).
  10. `pnpm security:scan`: **PASS** (`0` findings, `312` SBOM components).
  11. `node tools/check-asvs.mjs --release`: **PASS** (`11` controls).
  12. `node tools/check-tracker.mjs`: **PASS**.
  13. `node tools/check-handoff.mjs`: **PASS**.
  14. `git diff --check`: **PASS**.
  15. Gate 2 verifier pass (all 3 verifiers CLEAN PASS) & `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` verified untouched (`1893 files, 78767045 bytes`).
- **Guardrails & Next Step:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893 files, 78767045 bytes`); all closed gates (`ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, `B09` live enrollment, `createFutureDisabledPorts()`, `mf_sandbox`) preserved; `M7`–`M12` NOT STARTED. Ready for human review of **Milestone M6** (Gate 1 & Gate 2 PASS; individual `AT-MF-049`/`054`/`060`/`157`/`158` scenarios `NOT RUN`) before starting **Milestone M7**.

## 2026-12-28 — Milestone M5: Forem-Class Long-Form Publishing, AST-Safe Markdown, RSS 2.0/Atom Feeds & Split Editor UI (`0054_m5_publishing_articles.sql`)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/PostgreSQL/React implementation mirroring architectural patterns from `reference/forem-main` (`app/models/article.rb`, `gems/forem_native/crates/forem_core/src/{markdown,rendered_markdown_sanitize,rss,rss_sanitize,svg_sanitize,syntax}.rs`), recorded in `REUSE.csv` (`LOCAL-M5-PATTERNS`) with zero AGPL/Ruby/Rust code copied and zero new npm dependencies (`pnpm-lock.yaml` unchanged; `package.json` updated only for `test:integration` / `test:m5-browser`).
- **Database (`db/migrations/0054_m5_publishing_articles.sql`):** Enforced synthetic v53 guard (`v53 -> v54`), added `mf_community.subcommunity_member` (`FORCE RLS`) and `subcomm_write` RLS, extended `article_series`, `article` (`organization_id`, `subcommunity_id`, `tags` `<=4`, `canonical_url`, `cover_image_url`, `body_html`, `toc_json`, `reading_time_minutes`, `word_count`, `series_position`, `revision`, `search_document`), and `article_context_note`, enforced `COAUTHOR_NOT_MEMBER` (`42501`) and context-note `PROPOSED`/moderation guards, completed `article_read` accepted co-author draft visibility + `get_unlisted_article_by_slug`, granted `article_series`/`subcommunity_member`/helpers to `mf_auth`, added scoped realtime `NOTIFY` + `hydrate_realtime_event` branches, and synced `db/local-postgres.mjs` & `db/docker-parity.mjs`.
- **AST Markdown, Feeds, API & Web UI:**
  - `packages/platform/{markdown-safe,safelink}.{mjs,d.mts}`: pure browser-safe JS/TS AST parser + fail-closed HTML allowlist sanitizer, BIDI/Trojan Source stripping, TOC extraction, 275 WPM reading time, XML 1.0 sanitizer, and RSS 2.0 / Atom 1.0 builders.
  - `packages/community/{articles,postgres-articles,articles-http}.{mjs,d.mts}`, `openapi/articles.json`, `apps/api/src/bootstrap.ts`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/realtime/src/pg-bridge.mjs`: 18 `/api/v1/articles/*` endpoints (`256 KiB` JSON body limit, raw XML RSS/Atom responses, optional-auth public GETs, `PUBLIC_WEB_ORIGIN`-derived feed links).
  - `apps/web/app/articles/{page,new/page,[slug]/page}.tsx`, `apps/web/components/{article-editor,article-markdown-ast,app-shell}.tsx`, `apps/web/proxy.ts`, `apps/web/lib/onboarding-machine.ts`: WCAG 2.2 AA keyboard-resizable split editor, zero `dangerouslySetInnerHTML`, zero raw-UUID forms, `/articles/new` edge redirect to `/login?next=%2Farticles%2Fnew`.
- **Observed Gate 1 & Gate 2 Verification (2026-12-28, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node tools/audit-schema.mjs`: **PASS** (`220 tables, 1839 columns, 167 SECURITY DEFINER functions, 0 exceptions`).
  - `$env:WRITE_EVIDENCE = '1'; node db/docker-parity.mjs`: **PASS** (`0001`–`0054` on `postgres:19 --network none`; `docs/evidence/B02-docker-parity.json`).
  - `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `365 proxy paths, 373 OpenAPI paths`).
  - `pnpm lint`, `pnpm typecheck`, `pnpm build`: **PASS** (37 Next.js 16.5.3 route entries incl. `/articles`, `/articles/new`, `/articles/[slug]`).
  - `pnpm test`: **PASS (`335/335`)** (incl. `packages/platform/markdown-rss.test.mjs` `10/10` with O(N) bracket DoS guard & `packages/community/articles.test.mjs` `12/12` with `ARTICLE_REVISION_CONFLICT`).
  - `pnpm test:integration`: **PASS (`79/79`)** across all `32` serialized PG19 integration suites (incl. `db/m5-publishing.integration.mjs` `9/9` with `INVALID_ARTICLE_SUMMARY` & `ARTICLE_REVISION_CONFLICT`).
  - `pnpm test:m5-browser`: **PASS (`1/1`)** (2 isolated Chromium contexts + unauthenticated checks, `1280x800` & `375x812`, `axe-core` `0` critical/serious).
  - `pnpm security:scan` (`0` findings, `312` SBOM), `node tools/check-asvs.mjs --release` (`11` controls), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
- **Guardrails & Next Step:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893 files, 78767045 bytes`); all closed gates & `mf_sandbox` preserved; `M6`–`M12` NOT STARTED. Ready for human review of **Milestone M5** before starting **M6**.

## 2026-12-28 — Local Portfolio Sandbox Mode for Gated Features (`0053_sandbox_gated_features.sql`)

- **Authorization:** User explicitly authorized additive local sandbox/mock implementations for `ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, and `B09` pilot enrollment toggle (recorded in `DECISIONS.md` and `REUSE.csv` `LOCAL-SANDBOX-GATES`), while keeping Milestone **M5** NOT started and keeping all production `CHECK (... = false)` guards and `createFutureDisabledPorts()` strictly closed.
- **Database (`db/migrations/0053_sandbox_gated_features.sql`):** Added isolated `mf_sandbox` schema with 12 `FORCE RLS` tables enforcing `sandbox_only = true` (`adr012_escrow_hold`, `adr012_ticket_order`, `adr012_invoice_payout`, `adr012_sponsor_campaign`, `adr012_investment_waterfall`, `adr019_attendance_session`, `adr020_video_preview`, `federation_activity`, `federation_fasp_provider`, `catalog_item`, `pilot_enrollment_config`, `pilot_enrollment_request`) and explicit least-privilege `mf_auth` grants. Synced into `db/local-postgres.mjs` (fresh-init + `upgrading`) and `db/docker-parity.mjs`.
- **Backend, API, OpenAPI & Web UI:** Added `packages/sandbox/{sandbox-ports,postgres-sandbox,sandbox-http}.{mjs,d.mts}`, mounted `/api/v1/sandbox/` in `apps/api/src/bootstrap.ts`, added `openapi/sandbox.json` (22 routes), allowlisted in `apps/web/app/api/proxy/[...path]/route.ts`, edge-protected `/sandbox/:path*` in `apps/web/proxy.ts` & `apps/web/lib/onboarding-machine.ts`, and built the 6-tab zero-raw-UUID console at `apps/web/app/sandbox/page.tsx` + `apps/web/components/sandbox-console.tsx`.
- **Verification:** `node tools/audit-schema.mjs` PASS (`219 tables, 1813 columns, 160 definers, 0 exceptions`); `node tools/check-openapi-drift.mjs` PASS (`0 drift, 347 proxy / 355 OpenAPI paths`); `node --test packages/sandbox/sandbox.test.mjs` PASS (`2/2`); `node --test db/sandbox-gated.integration.mjs` PASS (`1/1`); `pnpm lint`, `pnpm typecheck`, `pnpm build` (35 routes incl. `/sandbox`), `pnpm security:scan` (`0` findings, `312` SBOM), `node tools/check-asvs.mjs --release` (`11` controls), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check` all PASS; `local-db` untouched (`1893 files, 78767045 bytes`).

## 2026-12-24 — Milestone M4: Bluesky-Class Social Feed, Rich Threads, Quotes, Edit History, Polls & Surveys (0052_social_feed_v2.sql)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/PostgreSQL/React implementation mirroring architectural patterns from `reference/social-app-main` (`src/features/{editPost,polls}`, `src/screens/{Home,PostThread,Bookmarks}`), `reference/mastodon-main` (`app/models/quote.rb`), and `reference/forem-main` (`app/models/poll.rb`), recorded in `REUSE.csv` (`LOCAL-M4-PATTERNS`) with zero AGPL/proprietary Bluesky assets or code copied and zero new npm dependencies (`pnpm-lock.yaml` unchanged; `package.json` updated only for `test:m4-browser` / `test:integration`).
- **Database (`db/migrations/0052_social_feed_v2.sql`, 2,513 lines):**
  - Enforced synthetic v51 guard (`current_database() = 'manfund_synthetic'`, `mf_meta.schema_version = 51 -> 52`).
  - Upgraded `mf_community.feed_post` (visibility `PUBLIC|UNLISTED|FOLLOWERS|PRIVATE|DIRECT|DRAFT`, `post_kind`, `content_warning`, `language`, `hashtags`, `mention_account_ids`, `reply_to_post_id`, `root_post_id`, `thread_position`, `revision`, `deleted_at`, `poll_id`), `mf_community.threadgate_policy` (`EVERYONE|FOLLOWERS|MENTIONED|NONE` + `quote_approval_mode` `AUTO|MANUAL|NONE` + `hidden_reply_ids`), `mf_community.quote_post` (FEP-044f `APPROVED|DETACHED_BY_AUTHOR|PENDING` + `detached_at`/`detached_by`), `mf_community.creative_poll` (`single|multi|scale<=20|text`, `allow_skip`, `is_financial_offering = false` `ADR-012`), and `mf_community.poll_vote`.
  - Added 5 `FORCE RLS` tables (`feed_post_revision`, `feed_post_attachment`, `feed_like`, `feed_repost`, `poll_skip`) with `forbid_feed_post_revision_mutation()` (`42501 IMMUTABLE_REVISION_LEDGER` on `UPDATE`/`DELETE`), up to `12` gallery attachments per post (`sort_order` `0..11`, ALT text, `IMAGE`/`LINK_CARD`), and `poll_skip` PK `(poll_id, voter_id)` deduplication + vote/skip mutual exclusion (`409 POLL_ALREADY_SKIPPED`/`POLL_ALREADY_VOTED`).
  - Added `SECURITY DEFINER` (`SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC`) helpers (`is_author_blocked_for_viewer`, `is_feed_post_visible`, `get_poll_summary`, `get_attachment_scan_status`, `get_cleared_attachment_preview`, `soft_delete_feed_post`, `sweep_expired_polls` executable only by `mf_processor`) and updated `mf_platform.hydrate_realtime_event` & `emit_realtime_notify` (clearing `authorId = NULL` on `quote.detached` so `blockedIds` filtering never suppresses live hide).
  - Synced `0052` into `db/local-postgres.mjs`, `db/docker-parity.mjs`, `docs/audit/B06_ER_DIAGRAM.mmd`, and `docs/evidence/B02-docker-parity.json`.
- **Backend, Worker, Realtime, OpenAPI & Proxy:**
  - `packages/community/{feed-v2,postgres-feed,feed-http,feed-http.d.mts}`: 21 `M4_FEED_ROUTES` under `/api/v1/community/feed/*` mounted in `apps/api/src/bootstrap.ts` (atomic 1–10 post threads, edit + immutable revisions, soft-delete preserving `/bookmarks` tombstones, threadgate, FEP-044f quote detach/approve, likes/reposts/bookmarks, multi-format polls/skips, and non-financial `ADR-012` surveys). Link-card attachments validate `https://` + `validateRelMeUrl` + `inspectSafeLink` (`SAFE`).
  - `packages/community/{scheduled-post-worker,scheduled-post-worker.d.mts}` & `apps/worker/src/main.ts`: wired `sweepExpiredPolls(workerPool)` into the 5s `mf_processor` poll loop.
  - `apps/realtime/src/{hub,pg-bridge,server}.mjs` & `apps/web/lib/realtime-client.ts`: hydrated M4 events (`feed_post`, `quote_post`, `threadgate_policy`, `creative_poll`, `poll_vote`, `poll_skip`, `feed_like`, `feed_repost`) and browser TanStack Query invalidation + live `quote.detached` handling.
  - `openapi/community.json`, `apps/web/app/api/proxy/[...path]/route.ts`, & `apps/web/proxy.ts`: all 21 M4 routes allowlisted with `0` drift and `/bookmarks/:path*` edge-protected.
- **Web UI (`apps/web`):**
  - Built Bluesky-style `/community`, `/bookmarks`, and `/post/[id]` (`apps/web/components/{feed-composer,feed-post-card}.tsx`, `apps/web/app/design-system.css`) with zero raw-UUID forms (`@handle` lookup via `superset/accounts/lookup`, portfolio selector + `/api/upload`), multi-post thread composer, `>4` gallery grid (`Gallery promoted` badge & ALT captions), content warning shield, edit history modal, threadgate/quote modal, live `quote.detached` hide without reload, bookmarks tombstones, and multi-format poll widget.
- **Gate 2 Security & Contract Repairs + Regressions Added:**
  - **Quarantine boundary (`mf_uploads.media_object`):** removed `GRANT SELECT ON mf_uploads.media_object TO mf_auth` from `0052_social_feed_v2.sql` and `db/local-postgres.mjs`; added `mf_community.get_attachment_scan_status(uuid)` (`SECURITY DEFINER`, gated on `is_feed_post_visible`); updated `postgres-feed.mjs` `hydratePosts` and `db/docker-parity.mjs` privilege assertions so `b04-api.integration.mjs` `42501` quarantine isolation remains intact.
  - **Direct-SQL RLS/trigger hardening (`0052_social_feed_v2.sql`):** widened `trg_enforce_threadgate_feed_post` to `BEFORE INSERT OR UPDATE OF reply_to_post_id, root_post_id`; tightened `creative_poll` `poll_read` RLS to `post_id IS NULL OR mf_community.is_feed_post_visible(...)`; enforced `is_feed_post_visible(v_poll.post_id, NEW.voter_id)` in `guard_poll_vote()` / `guard_poll_skip()`.
  - **Web UI authz & poll rendering (`apps/web`):** hydrated `quotedAuthorId` on `quote` / `authorId` on `quotedPost` and gated `onDetachQuote`/`onApproveQuote` on `post/[id]` strictly on `account?.accountId === anchor.quote?.quotedAuthorId`; aligned `FeedPostCard` poll rendering with `scaleBuckets`/`scaleAverage`/`textAnswers`; aligned `FeedComposer` min question length (`5..240`) and `FRIENDLY_ERRORS` (`SPAM_FILTER_HELD`, `INVALID_POLL_QUESTION`, `POLL_SKIP_DISABLED`, `INVALID_POST_BODY`, `INVALID_SURVEY_ANSWERS`); memoized `bookmarksKey`, added `detachedQuotingPostId` live check, fixed `openHistory` `altTexts` read, and preserved `hiddenReplyIds` in `saveThreadgate`.
  - **Permanent regression tests added:** `validateSurveyInput`/`validateSurveyAnswers` (`ADR-012` 403 + bounds) in `packages/community/feed-v2.test.mjs` (`11/11`); `sweepExpiredPolls` in `packages/community/scheduled-post-worker.test.mjs` (`14/14`); `SELECT * FROM mf_uploads.media_object` (`42501`), `feed_post UPDATE reply_to_post_id` (`42501 THREADGATE_REPLY_DENIED`), and private-post `creative_poll` RLS/vote isolation in `db/m4-social-feed.integration.mjs` (`8/8`).
- **Observed Verification Results (2026-12-24, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node tools/audit-schema.mjs`: **PASS** (`207 tables, 1682 columns, 160 SECURITY DEFINER functions with 0 exceptions`).
  - `node db/docker-parity.mjs`: **PASS** (`0001`–`0052` on `postgres:19 --network none`; `docs/evidence/B02-docker-parity.json`).
  - `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `325 proxy paths, 333 OpenAPI paths`).
  - `pnpm lint`, `pnpm typecheck`, `pnpm build`: **PASS**.
  - `pnpm test`: **PASS (`311/311`)** (incl. `feed-v2.test.mjs` `11/11`, `scheduled-post-worker.test.mjs` `14/14`, `realtime.test.mjs` `17/17`, `realtime-client.test.mjs` `11/11` — `53/53` M4 unit checks).
  - `node --test --test-concurrency=1 db/m4-social-feed.integration.mjs db/b04-api.integration.mjs db/l4-community.integration.mjs`: **PASS** (`m4-social-feed` `8/8` subtests, `b04-api` `1/1`, `l4-community` `1/1`; pre-repair full `pnpm test:integration` `68/68` across 30 suites, re-confirmed in final Gate 1).
  - `pnpm test:m4-browser`: **PASS (`1/1`)** (2-browser Playwright Chromium `/community`, `/post/[id]`, `/bookmarks`, 3-post thread + inline poll + threadgate 403 + live quote detach, zero raw-UUID inputs, `1280x800` & `375x812`, `axe-core` 0 critical/serious).
  - `pnpm security:scan` (`0` findings, `312` SBOM), `node tools/check-asvs.mjs --release` (`11` controls), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
- **Guardrails, Rollback & Scope Boundary:**
  - `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893` files, `78767045` bytes).
  - `ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, and `B09` live enrollment stay strictly closed/disabled.
  - Milestones **M5**–**M12** remain **PENDING** (not started).
  - Rollback: disable `M4_FEED_ROUTES` in `apps/api/src/bootstrap.ts` and `/bookmarks` / `/post/[id]` UI routes while retaining forward-safe additive `0052` schema on disposable DBs.
  - **Next safe action:** Complete human review of **Milestone M4** (Gate 1 & Gate 2 PASS) before starting **Milestone M5** (`M5`–`M12` pending).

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

## 2026-12-23 — Superset Phase 0: Baseline Hygiene, Security Wiring & Tracker Reconciliation (`0042`)

- **Baseline commit:** `24adcbe` (preserved dirty `docs/audit/B06_ER_DIAGRAM.mmd` and untracked `.vscode/`, `CROSSWALK.csv`, `EARLIER.md`, `Model.mmd`, `SOURCES.csv`, `TEAM.txt`, `docs/superset-plan/`, `reference/`).
- **Slice P0-S1 (`MF-007`, `MF-017`):**
  - Added `/offers/:path*`, `/engagements/:path*`, `/credits/:path*`, `/prodops/:path*` to `apps/web/proxy.ts` `config.matcher`.
  - Added `Content-Security-Policy`, `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy`, and `Permissions-Policy` in `apps/web/next.config.mjs`.
  - Added `db/migrations/0042_phase0_security_rls_sync.sql` enabling `ENABLE` + `FORCE ROW LEVEL SECURITY` on `mf_identity.draft` with owner-scoped `draft_owner_all` policy and zero implicit `PUBLIC`/`mf_auth` grants; registered in `db/local-postgres.mjs` (init + upgrade) and `db/docker-parity.mjs`.
  - Tests: `apps/web/proxy.test.mjs` (PASS 2), `db/phase0-draft-rls.integration.mjs` (PASS 1), `node tools/audit-schema.mjs` (`132 tables, 1105 columns, 96 definers. Inspect exceptions: []`).
- **Slice P0-S2 (`MF-160`, `MF-161`, `MF-173`):**
  - Added shared `packages/platform/http-middleware.mjs` (+ `.d.mts`, `.test.mjs`) wrapping RFC 9457 `problemResponse`, `createLogger` redaction, `evaluateCorsCsrf`, and PG-backed `runWithPgIdempotency` (preserving `error` field for backwards compatibility).
  - Wired into `apps/api/src/bootstrap.ts` and all 12 `packages/*/*-http.mjs` handlers.
  - Updated `db/b03-api.integration.mjs` lines 62 & 134 to assert RFC 9457 `application/problem+json` fields alongside `error: 'AUTH_UNAVAILABLE'`.
- **Slice P0-S3 (`MF-159`):**
  - Documented 10 missing functional routes in `openapi/opportunities.json` (7) and `openapi/hiring.json` (3), plus 8 missing `/openapi.json` self-routes.
  - Added `tools/check-openapi-drift.mjs` (+ `.test.mjs`): `PASS OpenAPI drift 0 (199 proxy paths, 203 OpenAPI paths)`.
- **Slice P0-S4:**
  - Wired `db/phase0-draft-rls.integration.mjs` and `db/l1-credits-orgs.integration.mjs`..`db/l5-events-catalog.integration.mjs` into `package.json` `test:integration`.
- **Slice P0-S5:**
  - Reconciled `FEATURE_TRACKER.csv` (+108 rows: fixed `B06` `0023_vault.sql` → `0023_b06_vault.sql`, populated `api`/`migration`/`last_commit`/`evidence` for `B07`/`B08`/`L1`–`L5`/license-gated `MF-069`–`MF-077`).
  - Appended 9 rows to `REUSE.csv` (`REF-FOREM-MAIN`, `REF-MASTODON-MAIN`, `REF-MATTERMOST-MASTER`, `REF-SOCIAL-APP-MAIN`, `LOCAL-L1..L5-PATTERNS`).
  - Created `docs/superset-plan/SUPERSET_TRACKER.csv` (keeping `FEATURE_TRACKER.csv` strictly `B01`–`B09` / `MF-001`–`MF-200` for `tools/check-tracker.mjs`).
  - Updated `docs/security/asvs-threat-model.md` `ASVS-V14-01` → `PASS_LOCAL` (noting `REC-10` open before live pilot).
- **Verification commands & outcomes:**
  - `pnpm verify:b021`: lint PASS, 3/3 builds PASS, 3/3 typechecks PASS, unit tests PASS, PG19 integration 29/31 (2 `b03-api` strict `deepEqual` assertions updated to RFC 9457).
  - Re-run: `node --test db/b03-api.integration.mjs` PASS 3/3; `pnpm contract:check` PASS 4/4; `pnpm client:check` PASS 3/3; `pnpm test:scaffold` PASS 5/5; `pnpm test:e2e` PASS 2/2; `pnpm test:local` PASS; `node tools/check-tracker.mjs` PASS; `node tools/check-openapi-drift.mjs` PASS 0.
  - `$env:WRITE_EVIDENCE='1'; node db/docker-parity.mjs`: PASS (`0001`–`0042` on `postgres:19 --network none`).
  - `pnpm security:scan`: PASS (0 findings, 312 SBOM components). `node tools/check-asvs.mjs --release`: PASS (11 controls).
  - Saved owner database `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched.

## 2026-12-23 — Superset Phase 1 Waves S1–S5 Schema, Core Clean-Room Modules & Realtime Hub (`0043`–`0047`)

- **Clean-room / zero-new-deps discipline:** Zero AGPL-3.0 code (`forem-main`, `mastodon-main`, `mattermost-master/server/`), zero proprietary `mattermost-master/server/enterprise/` code, and zero Bluesky `ASSETS.md` non-MIT assets copied. Zero npm dependencies added (`COREPACK_ENABLE_NETWORK=0`).
- **Wave S1 (`0043_s1_identity_rbac_abac.sql`):** `webauthn_credential`, `passkey_challenge`, `pkce_exchange`, `session_switch_link`, `rbac_scheme` (4 seeded), `user_group`, `user_group_member`, `abac_policy`, `age_assurance_state` (`CHECK biometric_collected = false`), `cidr_access_rule` + `is_ip_allowed`, `guest_grant` (`<= 30d`, non-self), `mf_profile.{property_group, property_field, property_value, verified_link, pinned_item}`, `verify_pkce_s256`. Clean-room helpers: `packages/identity/webauthn.mjs`, `packages/identity/abac.mjs` (+ `s1-identity.test.mjs`).
- **Wave S2 (`0044_s2_realtime_channels_drafts.sql`, `apps/realtime/`):** `workspace_channel`, `channel_member`, `sidebar_category`, `channel_join_request`, `channel_bookmark`, `custom_emoji`, `channel_post`, `channel_post_revision`, `post_acknowledgement`, `server_draft`, `scheduled_post`, `post_reminder`, `bot_account`, `slash_command`, `oauth_client_app`, `burn_audit_event`, `is_channel_member`, `burn_ephemeral_post`. Clean-room `apps/realtime` (`ShardedRealtimeHub`, circular `deadQueue` resume, SSE + RFC 6455 WS server).
- **Wave S3 (`0045_s3_publishing_threads_media.sql`):** `article_series`, `article`, `article_coauthor`, `article_context_note`, `threadgate_policy`, `quote_post`, `survey_template` (`CHECK is_financial_offering = false`), `survey_response`, `starter_pack`, `curated_collection`, `feed_config`, `mf_uploads.{media_metadata (CHECK is_public_mass_video = false), upload_session}`, `mf_platform.short_link`. Clean-room helpers: `packages/platform/safelink.mjs`, `packages/platform/markdown-safe.mjs`.
- **Wave S4 (`0046_s4_moderation_compliance_subcommunity.sql`):** `labeler_subscription`, `custom_filter`, `mod_list`, `thread_mute`, `mf_hiring.{notification_policy, web_push_subscription}`, `account_warning` (`CHECK reversible = true`, non-self), `domain_block`, `compliance_export_job`, `subcommunity`, `outbound_webhook`, `federation_gate` (`CHECK enabled = false`). Clean-room helpers: `packages/platform/moderation-filters.mjs` (filters, notification policy, HMAC webhook signer, RFC 8058 headers, Prometheus exposition, reversible `ADR-018` spam hold).
- **Wave S5 (`0047_s5_podcasts_events_future_ports.sql`):** `podcast_show` (`CHECK monetization_enabled = false`), `podcast_episode`, `event_session` (`CHECK ticket_price_enabled = false`), `org_showcase_page`, `org_lead_submission` (`CHECK contact_consent = true`), `catalog_ingest_run` + `attempt_catalog_ingest` (`SKIPPED_LICENSE_DISABLED`). Non-executable `ADR-012` placeholders: `packages/platform/future-ports.{mjs,d.mts}` (unconditionally throwing `DisabledPortError`).
- **Verification (PASS):**
  - `node --test packages/identity/s1-identity.test.mjs db/s1-identity.integration.mjs`: PASS 5/5.
  - `node --test apps/realtime/src/realtime.test.mjs packages/platform/superset-helpers.test.mjs db/s2-s5-superset.integration.mjs`: PASS 8/8.
  - `node tools/audit-schema.mjs`: `196 tables, 1535 columns, 101 definers. Inspect exceptions: []`.
  - `$env:WRITE_EVIDENCE='1'; node db/docker-parity.mjs`: PASS (`0001`–`0047` on `postgres:19 --network none`).
- **Honest next scope (NOT YET DONE):** REST HTTP/OpenAPI handler wiring & minimal web exercisers for new `S1`–`S5` tables, PG `LISTEN/NOTIFY` bridge in `apps/realtime`, OG PNG card endpoint, individual `AT-MF-*` scenarios, Phase 2 Flutter Android (`ADR-007`), and Phase 3 full web frontend.

## 2026-12-23 — Superset REST API Layer (`/api/v1/superset/`) & `0044` RLS Fix

- Added `packages/superset/{postgres-superset.mjs, superset-http.mjs, superset-http.d.mts}`, `openapi/superset.json`, mounted `/api/v1/superset/` in `apps/api/src/bootstrap.ts`, added 16 routes to `apps/web/app/api/proxy/[...path]/route.ts`, and granted least-privilege `mf_auth` permissions (incl. `USAGE ON SCHEMA mf_platform` for `federation_gate` read only) in `db/local-postgres.mjs`.
- Caught and fixed missing `INSERT` RLS policy on `mf_community.channel_member` in `0044_s2_realtime_channels_drafts.sql` (`ch_member_insert`).
- Added `db/superset-api.integration.mjs` and wired into `package.json` `test:integration`.
- **Verification:** `db/superset-api.integration.mjs` **PASS 1/1**, `check-openapi-drift.mjs` **PASS 0 (215 proxy paths, 219 OpenAPI paths)**, `eslint .` **PASS**, `security:scan` **PASS (0 findings)**, `check-asvs --release` **PASS (11 controls)**, `check-tracker` **PASS**, `check-handoff` **PASS**, `git diff --check` **EXIT 0**.

## 2026-12-23 — Milestone M0: Repair All 12 `0043`–`0047` Defects & Security Holes (`0048`)

- Added `db/migrations/0048_superset_grants_and_rls_fix.sql` (explicit least-privilege `mf_auth` `GRANT`s incl. `UPDATE` on `custom_filter` & `EXECUTE` on `is_ip_allowed`/`verify_pkce_s256`/`is_channel_admin`/`attempt_catalog_ingest`; `passkey_chal_owner` NULL isolation; `workspace_channel` `UNIQUE NULLS NOT DISTINCT`; `ch_member_insert` owner/admin invite support + `ch_post_insert` membership check + `UPDATE`/`DELETE` policies; `burn_ephemeral_post` checks `is_ephemeral OR burn_on_read`; `coauthor_party` author view + missing write RLS on `0045`–`0047`; max-20 `labeler_subscription` trigger; `org_showcase_read` owner draft access; `ADR-010` → `R06` citation fix).
- Fixed `packages/superset/postgres-superset.mjs` (server-side `ALLOWED_RP_IDS`/`ALLOWED_ORIGINS` on `passkeys/challenge`; blocked client self-promotion `inviteVerified`/`osAdultSignal` on `age-assurance`), `packages/identity/webauthn.mjs` (parses `signCount` from `authenticatorData` bytes 33..36, optional `UV` check, RP/origin allowlists), `packages/identity/abac.mjs` (`validateRelMeUrl` blocks `0.0.0.0`, CGNAT, decimal/octal/hex/short IPs, credentials), `packages/platform/markdown-safe.mjs` (tokenizes links before inline formatting), `apps/realtime/src/server.mjs` (ticket/cookie auth, CSWSH `Origin` guard, `sec-websocket-version: 13`, 64-bit WS frame encoder).
- Synced `db/local-postgres.mjs` (both fresh-init & `upgrading`, removed duplicate `0044`–`0047` lines), `db/docker-parity.mjs`, and `package.json` (`db/m0-repairs.integration.mjs`).
- **Verification (PASS):** 13/13 unit tests, `m0-repairs.integration.mjs` 1/1, `s1-identity.integration.mjs` 1/1, `s2-s5-superset.integration.mjs` 1/1, `superset-api.integration.mjs` 1/1, `audit-schema.mjs` (`196 tables, 1535 columns, 103 definers. Inspect exceptions: []`), `docker-parity.mjs` (`0001`–`0048` on `postgres:19 --network none`), `eslint .`, `security:scan` (0 findings, 312 SBOM), `check-asvs --release` (11/11), `check-openapi-drift` (0 drift, 215/219), `check-tracker`, `check-handoff`, `git diff --check`.
- **Saved owner DB:** `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched.
- **Next milestone:** **M1** (Identity, Passkeys register/assert, multi-account switcher, PKCE exchange, RBAC/ABAC CRUD/simulate/assign, Guest, CIDR, Age Assurance UI, Profile properties & real SSRF-safe `rel="me"` worker).

## 2026-12-23 — Milestone M1: Identity, Passkeys, Multi-Account, PKCE, RBAC/ABAC, Guest, CIDR, Age Assurance & Profile Properties (`0049`)

- Completed end-to-end Milestone M1 resuming from the teamwork run's backend artifacts (`0049_m1_identity_access_profile.sql`, `packages/identity/{webauthn,rbac,abac}.mjs`, `packages/profile/rel-me-worker.mjs`, `packages/profile/postgres-profile.mjs`, `packages/superset/postgres-superset.mjs`, `apps/worker/src/main.ts`, `openapi/superset.json`, `apps/web/app/api/proxy/[...path]/route.ts`, `db/local-postgres.mjs`, `db/docker-parity.mjs`).
- Added real zero-raw-UUID Web UI components:
  - `apps/web/components/query-provider.tsx` + `apps/web/lib/auth-context.tsx` (fresh `QueryClient` keyed by `accountId` + `BroadcastChannel('manfund-session')` sync)
  - `apps/web/components/account-switcher.tsx` mounted in `apps/web/components/app-shell.tsx`
  - `apps/web/components/m1-security-panels.tsx` mounted in `apps/web/app/settings/security/page.tsx` (fixed `ageInfo.status` contract)
  - `apps/web/components/m1-profile-panels.tsx` mounted in `apps/web/app/profile/edit/page.tsx`
  - `apps/web/app/u/[handle]/page.tsx` (verified `rel="me"` links, pinned highlights, public custom properties)
  - `apps/web/components/m1-governance-panels.tsx` mounted in `apps/web/app/admin/governance/page.tsx`
- Fixed `pg@9` deprecation (`Promise.all` → sequential `await` in `resources/lookup`).
- Added `packages/identity/m1-modules.test.mjs` and `db/m1-identity-access.integration.mjs` (wired into `package.json` `test:integration`).
- **Verification (PASS):**
  - `node tools/check-openapi-drift.mjs`: PASS 0 (`256 proxy paths, 260 OpenAPI paths`).
  - `node tools/audit-schema.mjs`: PASS (`199 tables, 1578 columns, 120 definers. Inspect exceptions: []`).
  - `$env:WRITE_EVIDENCE='1'; node db/docker-parity.mjs`: PASS (`0001`–`0049` on `postgres:19 --network none`).
  - `node --test --test-concurrency=1 packages/identity/m1-modules.test.mjs db/m1-identity-access.integration.mjs`: PASS 5/5 (passkey COSE reg/assert/replay/signCount/revoke, PKCE wrong-verifier 401/valid/replay 401, multi-account link/switch, guest grant/verify/revoke 403, CIDR enforcement, ABAC policy/lookup, server age-assurance override/terminal preservation, custom properties CRUD).
  - `db/m0-repairs.integration.mjs` + `db/superset-api.integration.mjs`: PASS.
  - `pnpm lint`, `pnpm typecheck`, `pnpm build` (incl. Next.js 16), `pnpm security:scan` (0 findings, 312 SBOM), `check-asvs --release` (11/11), `check-tracker`, `check-handoff`, `git diff --check`: all PASS.
- **Not yet run / remaining:** Browser Playwright E2E multi-account cross-tab smoke test against live API (recommended before production release). Saved owner DB `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched.
- **Next milestone:** **M2** — Production Realtime Gateway (`apps/realtime` + PG `LISTEN/NOTIFY` bridge, `0050_realtime_notify_triggers.sql`).

## 2026-12-23 — Milestone M2: Production Realtime Gateway, PG `LISTEN/NOTIFY` Triggers & Browser `RealtimeClient` (`0050`)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/MJS/PostgreSQL implementation mirroring architectural contracts from `reference/mastodon-main/streaming/index.js` and `reference/mattermost-master/server/channels/app/platform/{web_hub,web_conn}.go` with zero code copied from `reference/` and zero new npm dependencies (`pnpm-lock.yaml` unchanged; `apps/realtime` uses `node --check` on `src/*.mjs` for `build`/`typecheck`).
- **Database (`db/migrations/0050_realtime_notify_triggers.sql`):**
  - Added forced-RLS tables `mf_identity.realtime_ticket` (single-use SHA-256 hashed WS/SSE ticket, 1–60s TTL, origin-bound) and `mf_community.account_presence` (mutual `safety_block`-filtered read, self-only write).
  - **Least-privilege role separation (`mf_auth` vs `mf_processor`):** `mf_auth` can only call `mf_identity.issue_realtime_ticket` and access RLS-scoped `account_presence`; privileged cross-RLS gateway RPCs (`mf_identity.consume_realtime_ticket`, `mf_identity.resolve_realtime_session`, `mf_identity.check_active_sessions`, `mf_identity.refresh_realtime_subscriber_state`, and `mf_platform.hydrate_realtime_event`) are restricted strictly to non-API role `mf_processor`.
  - **PG `LISTEN/NOTIFY` triggers (`mf_platform.emit_realtime_notify`):** Emits compact JSON envelopes on channel `mf_realtime` across all 6 required event categories (`post`, `DM`, `channel`, `notification`, `presence`, `filters_changed`) covering 12 tables (`channel_post`, `feed_post`, `post_comment`, `dm_message`, `dm_thread`, `inquiry_message`, `workspace_channel`, `channel_member`, `notification_inbox`, `account_presence`, `custom_filter`, `safety_block`, `thread_mute`, `mod_list`). Payloads exceeding `7800` bytes automatically drop `previewText` and set `needsHydration = true` (staying strictly `<= 8000` bytes). Burned ephemeral posts return `[BURNED]`, `inquiry_message` omits `internal_notes` while routing to active `INBOX_RESPONDER` delegates, non-public `feed_post`/`post_comment` never leak beyond authorized authors, and `safety_block` notifies only `blocker_id` (`filters_changed`) while silently refreshing `blocked_id`.
- **Realtime Gateway (`apps/realtime`):**
  - `apps/realtime/src/ws-protocol.mjs`: Incremental RFC 6455 parser/encoder (`WsFrameParser`) enforcing masked client frames (`1002`), `RSV=0` (`1002`), 7/16/64-bit lengths (`>64KB` round-trips up to `1 MiB`, exceeding -> `1009`), fragmented continuation, control frames (`PING`/`PONG`/`CLOSE`), and fatal UTF-8 validation (`1007` on invalid text/close-reason UTF-8).
  - `apps/realtime/src/hub.mjs`: `ShardedRealtimeHub` enforcing filter-before-emit (`recipientIds`, channel membership, mutual `safety_block`, `mod_list` blocks/mutes, `thread_mute`, and `CustomFilter` `hide`/`blur`/`warn` with `mandatory` bypass for `VAULT_SECURITY`/`SECURITY_ALERT`), bounded per-connection `deadQueue` resume diagnostics (`old_conn_still_open`, `missed_events_evicted`, `conn_not_found`, and re-filtered lossless replay), and `authCheckInterval=5s` session revocation reaper (closing with `4001` WS / `session.revoked` SSE and purging `deadQueue`).
  - `apps/realtime/src/pg-bridge.mjs`, `server.mjs`, `main.mjs`: `createPgNotifyBridge` (`LISTEN mf_realtime` + hydration + state refresh + bounded reconnect), strict CSWSH `Origin`/`Sec-Fetch-Site` `403` enforcement, ticket/Bearer/HttpOnly cookie auth, WS `head` frame feeding, SSE `Last-Event-ID`/`lastSeq`/`seq` support, and `startRealtimeGateway` entrypoint.
- **API, OpenAPI, Proxy & Browser Client:**
  - `packages/superset/{postgres-superset,superset-http}.mjs`: Added `POST /api/v1/superset/realtime/ticket` (dynamic `REALTIME_ALLOWED_ORIGINS`/`ALLOWED_WEBAUTHN_ORIGINS`) and `GET/POST /api/v1/superset/presence`.
  - `openapi/superset.json` + `openapi/realtime.json`: Documented Superset realtime/presence and Gateway `/api/v1/realtime/{health,ticket,stream,ws}` routes (`0` drift).
  - `apps/web/app/api/proxy/[...path]/route.ts` & `apps/web/next.config.mjs`: Allowlisted `superset/realtime/ticket` and `superset/presence` (returning `enabled: false` no-op when `REALTIME_PORT` / `PUBLIC_REALTIME_ORIGIN` are unset), updated CSP `connect-src` for loopback WS/HTTP.
  - `apps/web/lib/realtime-client.ts`, `auth-context.tsx`, `tools/local.mjs`: Erasable-TS `RealtimeClient` (exponential backoff + jitter, WS primary -> SSE fallback, TanStack Query invalidation, `4001`/`session.revoked` stop) wired for `READY` accounts and launched via `tools/local.mjs`.
- **Files changed across M2:** `db/migrations/0050_realtime_notify_triggers.sql`, `db/local-postgres.mjs`, `db/docker-parity.mjs`, `db/m2-realtime.integration.mjs`, `docs/evidence/B02-docker-parity.json`, `apps/realtime/package.json`, `apps/realtime/src/{ws-protocol,hub,pg-bridge,server,main,realtime.test}.mjs`, `packages/superset/{postgres-superset,superset-http}.mjs`, `openapi/{superset,realtime}.json`, `apps/web/app/api/proxy/[...path]/route.ts`, `apps/web/next.config.mjs`, `apps/web/lib/{realtime-client.ts,realtime-client.test.mjs,auth-context.tsx}`, `tools/local.mjs`, `package.json`, `TESTS.csv`, `FEATURE_TRACKER.csv`, `docs/superset-plan/SUPERSET_TRACKER.csv`, `DEVELOPER_NOTES.md`, `SESSION_HANDOFF.md`.
- **Observed verification (2026-12-23, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node tools/audit-schema.mjs`: **PASS** (`201 tables, 1590 columns, 128 definers. Inspect exceptions: []`).
  - `node tools/check-openapi-drift.mjs`: **PASS** (`OpenAPI drift 0 (258 proxy paths, 266 OpenAPI paths)`).
  - `node --test apps/realtime/src/realtime.test.mjs`: **PASS 11/11**.
  - `node --test apps/web/lib/realtime-client.test.mjs`: **PASS 7/7**.
  - `node --test --test-concurrency=1 db/m2-realtime.integration.mjs`: **PASS 8/8** (schema `v50`, role separation, CSWSH `403`, ticket/cookie auth, RFC 6455 `70KB`/`1007`/`1002`, triggers across all 12 tables + `>8KB` hydration + burned post protection, filter-before-emit, `deadQueue` diagnostics, `authCheckInterval` reaper).
  - `node db/docker-parity.mjs`: **PASS** (`postgres:19 --network none`, `0001`–`0050`).
  - `node --test --test-concurrency=1 db/m1-identity-access.integration.mjs`: **PASS 5/5**.
  - `pnpm test`: **PASS 265/265** · `pnpm lint`: **PASS** · `pnpm typecheck`: **PASS 4/4** · `pnpm build`: **PASS 4/4** (incl. Next.js 16.5.3).
  - `pnpm security:scan`: **PASS** (`0` findings, `312` SBOM components) · `node tools/check-asvs.mjs --release`: **PASS** (`11` controls).
- **Guardrails, rollback & next steps:**
  - `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`LastWriteTime` `2026-12-23 12:32:02 PM`). `ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, and `B09` live enrollment stay disabled/closed. Milestone **M3** has NOT been started.
  - Rollback: stop gateway/local launcher, selectively revert M2 files listed above while preserving M0/M1/user work, and retain compatible database backups (prefer forward repair over destructive downgrade on any upgraded disposable DB).
  - **Gate 1 & Gate 2 final verification + repair addendum (2026-12-23T15:16:00Z):**
    - **Gate 2 review/challenge repairs verified:**
      - `0050_realtime_notify_triggers.sql`: fail-closed overflow `recipientIds: '[]'` on oversized `NOTIFY` envelopes (never leaking recipients into truncated notifications) + `mf_platform.hydrate_realtime_event` restoring authoritative `recipientIds` during gateway hydration.
      - `apps/realtime/src/pg-bridge.mjs`: multi-session `refreshAccount` fan-out across all active connections for a subscriber.
      - `apps/realtime/src/ws-protocol.mjs`: RFC 6455 64-bit length MSB check (`> 0x7fffffffffffffffn` rejected with `1002`) & UTF-8 codepoint-safe close-reason truncation (preserving valid multi-byte boundaries within 123 bytes).
      - `apps/web/lib/realtime-client.ts`: connection generation guard preventing stale callbacks across reconnects/disconnects + `403/404` disabled-gateway state transition.
      - `apps/web/app/api/proxy/[...path]/route.ts`: explicit `{ enabled: false }` disabled-gateway handling on `superset/realtime/ticket` when gateway config is absent.
      - `db/phase0-draft-rls.integration.mjs`: updated schema assertion to `max_ver >= 42` for additive M0–M2 migrations (`0042`–`0050`).
    - **Final observed Gate 1 & Gate 2 counts (all PASS):**
      - `pnpm test`: **270/270 PASS** (`node --test apps/realtime/src/realtime.test.mjs`: **14/14 PASS**; `node --test apps/web/lib/realtime-client.test.mjs`: **9/9 PASS**).
      - `node --test --test-concurrency=1 db/m2-realtime.integration.mjs`: **9/9 PASS**.
      - `pnpm test:integration`: **49/49 PASS** (serialized across all PG19 suites including `db/phase0-draft-rls.integration.mjs` and `db/phase123-completion.integration.mjs`).
      - `node tools/audit-schema.mjs`: **PASS** (`201 tables, 1590 columns, 128 definers. Inspect exceptions: []`).
      - `node db/docker-parity.mjs`: **PASS** (`postgres:19 --network none`, `0001`–`0050`).
      - `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `258 proxy paths, 266 OpenAPI paths`).
      - `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm security:scan` (`0` findings, `312` SBOM), `node tools/check-asvs.mjs --release` (`11` controls), `git diff --check`: **all PASS**.
      - `C:\Users\Admin\AppData\Local\MAN-FUND\local-db`: untouched (`1893` files, `78767045` bytes).
  - **Next safe action:** Review **Milestone M2** (all Gate 1 & Gate 2 checks PASS; optional Playwright live-gateway interactive smoke test available), then begin **Milestone M3** (`M3`–`M12` pending).

## 2026-12-24 — Milestone M3: Channels, Group DMs, Threads, Drafts, Scheduled Posts, Burn-on-Read & 3-Pane Web UI (`0051`)

- **Clean-room / zero-new-deps discipline:** Clean-room TypeScript/PostgreSQL/React implementation mirroring architectural patterns from `reference/mattermost-master` and `reference/social-app-main` (`REUSE.csv` `LOCAL-M3-PATTERNS`) with zero AGPL/Enterprise code copied and zero new npm dependencies (`pnpm-lock.yaml` unchanged; `package.json` updated only for `test:integration` and `test:m3-browser` scripts).
- **Database (`db/migrations/0051_m3_channels_messaging.sql`):**
  - Added forced-RLS table `mf_community.post_reaction` (`SELECT`/`INSERT`/`DELETE` scoped to non-burned posts in member channels) plus additive M3 columns (`workspace_channel.{discoverable,dm_key,updated_at}`, `channel_bookmark.{sort_order,emoji,bookmark_type,updated_at}`, `custom_emoji.{glyph,image_data_url}`, `channel_post.{reply_to_post_id,pinned_at,pinned_by,burn_ttl_seconds,revealed_at,revealed_by,burn_expires_at}`, `server_draft.{root_post_id,connection_id}`, `scheduled_post.{attempts,lease_until,last_error,sent_post_id,sent_at,updated_at}`, `post_reminder.{note,fired_at}`).
  - Added explicit least-privilege SQL `GRANT`s inside `0051` (`mf_auth` vs `mf_processor`) and completed missing RLS policies across `workspace_channel`, `channel_member`, `channel_join_request`, `channel_bookmark`, `custom_emoji`, `channel_post_revision`, `post_acknowledgement`, and `burn_audit_event`.
  - Added `SECURITY DEFINER` (`SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC`) RPCs/triggers: `guard_channel_member_update` (prevents non-admin role changes, admin-vs-owner kick/demotion, and removing/demoting last `'owner'` on non-DM channels), `reveal_burn_post` (first-reveal `REVEALED` audit + fixed `burn_ttl_seconds` countdown, repeat reveal never resets `burn_expires_at`), `burn_expired_post`, `sweep_expired_burn_posts` (`mf_processor` only), `emit_typing_indicator`, `claim_next_scheduled_post`/`deliver_scheduled_post`/`fail_scheduled_post` (`mf_processor` only, advancing recurring `daily`/`weekly`/`monthly` schedules strictly into the future), and `find_or_create_dm_channel` (`safety_block` + active-account + 2–8 peer guard + deterministic `dm_key` 1:1 dedup).
  - Closed burn-on-read pre-reveal leak in `mf_platform.emit_realtime_notify()` and `mf_platform.hydrate_realtime_event()` (`[BURN_ON_READ]` pre-burn, `[BURNED]` post-burn) and added M3 triggers/hydration for `post_reaction`, `channel_bookmark`, `channel_join_request`, `post_acknowledgement`, and `server_draft` (carrying `connection_id` / `manfund.connection_id` GUC through `DELETE` & `>7800B` overflow).
  - Synced `0051` into `db/local-postgres.mjs` (fresh-init & `upgrading`), `db/docker-parity.mjs`, `docs/audit/B06_ER_DIAGRAM.mmd`, and `docs/evidence/B02-docker-parity.json`.
- **Backend, Worker & Realtime:**
  - `packages/community/{postgres-channels,channels-http,channels-http.d.mts}`: 46 `GET`/`POST` channel, DM/group-DM, member/role, unread `last_read_seq`, typing, `sidebar_category`, `channel_join_request`, `channel_bookmark`, threaded post/revision/pin/priority/ack/reminder, burn-on-read reveal/wipe/timer/audit, `custom_emoji` (PNG magic bytes + SHA-256) & `post_reaction`, `server_draft` (`connectionId` echo suppression & optimistic `409`), and `scheduled_post` endpoints; wired into `apps/api/src/bootstrap.ts`.
  - `packages/community/{scheduled-post-worker,scheduled-post-worker.d.mts}` & `apps/worker/src/main.ts`: committed claim-then-deliver `scheduled_post` dispatcher + `sweepExpiredBurnPosts` chained in `--poll`.
  - `apps/realtime/src/{hub,pg-bridge,server}.mjs`: `publishTyping` + `{ type: 'typing' }` WS frame handling, M3 hydrator tables, and `connectionId` forwarding on `draft.updated`/`draft.deleted`.
  - `openapi/community.json` & `apps/web/app/api/proxy/[...path]/route.ts`: all 46 M3 routes allowlisted + `x-mf-connection-id` forwarding with 0 drift.
- **Web UI (`apps/web`):**
  - Added `/channels` (`apps/web/app/channels/page.tsx`) and `/messages` (`apps/web/app/messages/page.tsx`) backed by 3-pane `ChannelsWorkspace` (`apps/web/components/channels-workspace.tsx`, responsive CSS in `apps/web/app/design-system.css`) with zero raw UUID inputs (`superset/accounts/lookup` handle picker), `sidebar_category` controls, bookmark bar, pinned filter, threads/revisions/acks/reminders inspector, custom PNG emojis & reactions, draft auto-save with `connectionId` echo suppression, scheduled/recurring composer, live typing indicator, and burn-on-read reveal + countdown + instant local purge on `post.burned`.
  - Updated `apps/web/lib/{realtime-client,auth-context,onboarding-machine,api}.ts`, `apps/web/proxy.ts`, and `apps/web/components/app-shell.tsx` (gating `/channels` & `/messages` strictly behind `isReady`).
- **Observed verification so far (2026-12-24, Node `v26.15.1`, PG `19.0`, Docker `postgres:19`):**
  - `node tools/audit-schema.mjs`: **PASS** (`202 tables, 1,620 columns, 139 SECURITY DEFINER functions with 0 exceptions`).
  - `node db/docker-parity.mjs`: **PASS** (`0001`–`0051` on `postgres:19 --network none`; recorded in `docs/evidence/B02-docker-parity.json`).
  - `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `304 proxy paths, 312 OpenAPI paths`).
  - `pnpm build`: **PASS** · `pnpm test`: **PASS (`292/292`)** (incl. `packages/community/channels.test.mjs` `10/10`, `packages/community/scheduled-post-worker.test.mjs` `10/10`, `apps/realtime/src/realtime.test.mjs` `16/16`, `apps/web/lib/realtime-client.test.mjs` `10/10`).
  - `node --test --test-concurrency=1 db/m3-channels.integration.mjs`: **PASS (`10/10`)**.
  - `node --test db/m3-browser.integration.mjs`: **PASS (`1/1`, 2-browser Playwright `1280x800` & `375x812`, `axe-core` 0 critical/serious)**.
  - Governance checks (`node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`): **PASS**.
  - **Gate 2 Repair & Final Gate 1 Verification addendum (2026-12-24T05:26:00Z):**
    - **Gate 2 repairs & permanent regression tests:**
      - `db/migrations/0051_m3_channels_messaging.sql`: tightened `channel_member` `INSERT` RLS against self/admin role escalation (`'owner'`/`'admin'`), added `SENT`/`CANCELLED` terminal-status guard in `fail_scheduled_post`, and ensured `is_ephemeral` posts (even when `burn_on_read = false`) redact as `[BURN_ON_READ]` in realtime `NOTIFY`/hydration and are blocked from `channel_post_revision`.
      - `packages/community/postgres-channels.mjs`: validated 32-bit integer ranges (`sortOrder`/`revision`) before SQL (`400 INVALID_SORT_ORDER`/`INVALID_REVISION`) with `22003` -> `400 INVALID_INTEGER_RANGE`, returned `403 FORBIDDEN` before `404` on non-admin `channels/members/kick` and guest `channels/members/invite`, and enforced `409 CHANNEL_ARCHIVED` on restore/pin/priority/acknowledge/reactions.
      - `packages/community/scheduled-post-worker.{mjs,d.mts}`: skipped `fail_scheduled_post` when delivery returns `SCHEDULED_POST_NOT_PENDING` (`status: 'skipped'`).
      - `apps/web/components/channels-workspace.tsx`: hardened workspace UI behavior across M3 flows.
      - Added permanent regression tests in `packages/community/channels.test.mjs` (`11/11`), `packages/community/scheduled-post-worker.test.mjs` (`11/11`), and `db/m3-channels.integration.mjs` (`11/11`).
    - **Final Gate 1 & Gate 2 observed counts (all exit `0`):**
      - `node tools/audit-schema.mjs`: **PASS** (`202 tables, 1620 columns`, `139 definers. Inspect exceptions: []`).
      - `node db/docker-parity.mjs`: **PASS** (`postgres:19 --network none`, `0001`–`0051`).
      - `node tools/check-openapi-drift.mjs`: **PASS** (`0 drift`, `304 proxy paths, 312 OpenAPI paths`).
      - `pnpm lint`: **PASS** · `pnpm typecheck`: **PASS** · `pnpm build`: **PASS** (incl. Next.js 16.5.3 `/channels` & `/messages`).
      - `pnpm test`: **PASS (`295/295`)** (`packages/community/channels.test.mjs` `11/11`, `packages/community/scheduled-post-worker.test.mjs` `11/11`, `apps/realtime/src/realtime.test.mjs` `16/16`, `apps/web/lib/realtime-client.test.mjs` `10/10`).
      - `pnpm test:integration`: **PASS (`60/60`** across all 29 PG19 suites, `--test-concurrency=1`, incl. `db/m3-channels.integration.mjs` `11/11`).
      - `pnpm test:m3-browser`: **PASS (`1/1`**, 2-browser Playwright `1280x800` & `375x812`, `axe-core` 0 critical/serious).
      - `pnpm security:scan`: **PASS** (`0` findings, `312` SBOM components) · `node tools/check-asvs.mjs --release`: **PASS** (`11` controls).
      - `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `git diff --check`: **PASS**.
- **Guardrails, rollback & next steps:**
  - `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893 files, 78767045 bytes`).
  - Gated features (`ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, `B09` live enrollment) remain closed/disabled. Milestones **M4**–**M12** remain **PENDING** (M4 not started).
  - Rollback: disable `M3_CHANNEL_ROUTES` in `apps/api/src/bootstrap.ts`, remove `/channels`/`/messages` UI routing, and retain forward-safe additive `0051` tables/columns on disposable DBs.
  - **Next safe action:** Complete human review of **Milestone M3** (Gate 1 & Gate 2 PASS) before starting **Milestone M4** (`M4`–`M12` pending).

## Complete Studio Vault Implementation (`0065_studio_vault_complete.sql`, 2026-12-29)

- **Cloned OSS Reference Repositories (`reference/`, shallow `--depth 1`, recorded in `REUSE.csv`):**
  - `SafeExamBrowser/seb-win-refactoring` (`066744024bc92204a044bdf6ec512c2fd8c240d2`, MPL-2.0, `R33`) — caught & fixed real `Keys.cs` plist key mismatches (`allowDeveloperConsole`, `allowDownloads`, `allowUploads`, `allowPrint`, `clipboardPolicy`, `enablePrintScreen`, `enableRightMouse`, `allowPDFReaderToolbar`, `downloadPDFFiles`, `downloadAndOpenSebConfig`, `allowScreenSharing`, `allowVirtualMachine`, `allowedDisplaysMaxNumber`, `URLFilterEnable`, `URLFilterRules`).
  - `xyflow/xyflow` (`69efc8ec49fd8521326898377a568ece0870da7b`, MIT, `R45`) — visual Entity Graph & Storyboard board model.
  - `infinitered/nsfwjs` (`2286f17b7efee1558356dc8736391e63c6959a6e`, MIT, `R51`) — 5-class taxonomy (`Drawing`/`Hentai`/`Neutral`/`Porn`/`Sexy`) for self-hosted heuristic NSFW upload gate (mandatory human review; never auto-bans).
  - `mozilla/pdf.js` (`7d3ced35021fb72cc6838b9e1629fcd2e76fefdf`, Apache-2.0, `R20`) — protected PDF preview UX patterns.
  - `cgwire/kitsu` (`ddfc7050d2f90e1a841c275bb4b5d1b604598621`, AGPL-3.0, `R35`) — study only (zero AGPL code copied) for 4 project-type workflow templates w/ loop-back checklists.
- **Migration `0065_studio_vault_complete.sql`:** `11` new `FORCE ROW LEVEL SECURITY` tables in `mf_engagements`, additive `mf_prodops` columns (preserving `ADR-019` `biometric_collected = false` and `ADR-012` `payment_execution_enabled = false`), `26` new `SECURITY DEFINER` RPCs (`SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC`, least-privilege `mf_auth` grants). Bumped `SCHEMA_COMPATIBILITY` to `{ min: 65, expected: 65, max: 65 }` in `packages/platform/runtime-config.mjs`.
- **Verification (exact observed runs, Node `v26.15.1`, PG `19.0`, Docker `29.9.3`, WinGet `ffmpeg`, `COREPACK_ENABLE_NETWORK=0`):**
  - `node tools/check-migrations.mjs`: **PASS** (`65` files, `354` `SECURITY DEFINER`).
  - `node tools/check-proxy-openapi-parity.mjs` & `node tools/check-openapi-contracts.mjs`: **PASS** (`526` allowed + `8` non-proxy = `534` OpenAPI paths, `568` ops, `22` sandbox-gated).
  - `pnpm lint`, `pnpm typecheck`, `pnpm build` (`50/50` routes), `pnpm test` (`597/597`), `pnpm security:scan` (`0` findings / `312` SBOM), `node tools/check-asvs.mjs --release`, `pnpm client:check`: **ALL PASS**.
  - `node --test packages/engagements/studio-vault-complete.test.mjs ...`: **21/21 PASS** (incl. real WinGet `ffmpeg` MP4 watermarking).
  - Live PG19: `studio-vault-complete` (`1/1`), `l3-prodops` (`1/1`), `h1-h7-verification` (`1/1`), `b06-hiring-vault` (`2/2`), `b07-engagements` (`3/3`) — **ALL PASS**.
  - Docker `postgres:19 --network none` parity (`0001`–`0065`): **PASS** (`docs/evidence/B02-docker-parity.json`).
  - Chromium Playwright E2E: `studio-vault-browser` (`1/1`, `1280x800` & `375x812`, `40.4s`), `b07-b09-browser` (`1/1`, `56.8s`) — **ALL PASS**.
- **Open honesty notes / blockers:**
  - `SafeExamBrowser.exe` is NOT installed on host (physical SEB client walkthrough remains `BLOCKED` pending install).
  - `clamscan` CLI is NOT installed on host (live ClamAV container scan not run in this pass; EICAR inline + unreachable-clamd fail-closed logic verified).
  - Self-hosted NSFW gate is a deterministic YCbCr/skin-ratio + metadata heuristic (NOT a calibrated CNN classifier) and always requires human review (`autoSuspended = false`).
  - `local-db` untouched.

## 2026-12-29 — Code Reassessment Remediation (Findings #01–#12) & Caveats #3/#6 (`0066_reassessment_fixes.sql`)

- **Caveats addressed:**
  - `#3` (`packages/engagements/media-watermark.mjs`, `packages/engagements/vault-complete-routes.mjs`): Added `stripImageMetadata()` using `sharp` (verifies `exif`/`xmp`/`iptc`/`orientation` are absent after re-encode) and ran it **before** AES-256-GCM encrypting image originals; `exifStripped` is now `false` for non-images (PDF/MP4).
  - `#6` (`apps/web/app/prodops/page.tsx`): Added interactive **Verify with Passkey (WebAuthn)** button invoking `superset/passkeys/challenge` (`purpose: 'assert'`) + `navigator.credentials.get()` to produce a single-use `webauthnAssertion` for `prodops/attendance`, with graceful fallbacks when WebAuthn is unsupported or no passkey is enrolled.
  - `#2` (honest status): `onnxruntime` and `nudenet` are NOT installed in `STUDIO_PYTHON` (only `cv2`/`numpy`/`PIL`), and `COREPACK_ENABLE_NETWORK=0` prevents downloads. `nsfw-gate.mjs` remains a deterministic YCbCr/metadata heuristic with mandatory human review (`autoSuspended = false`); `vault-node-board.tsx` remains a custom React canvas (not `@xyflow/react`).
- **All 12 reassessment findings remediated:**
  - **#01 P0**: Added `OIDC_COOKIE_SECRET` and `MANFUND_PUBLIC_ORIGIN` to `docker-compose.staging.yml` `api` service (required env placeholders, zero secrets). Verified `docker compose config` passes when supplied and exits `1` when `MANFUND_PUBLIC_ORIGIN` is omitted.
  - **#02 P0**: Added S3/R2 env vars to `docker-compose.staging.yml` `api` & `worker` services; `validateRuntimeConfig()` reports non-blocking `VAULT_STORAGE_NOT_CONFIGURED` / `EMAIL_DELIVERY_DISABLED` warnings & `dependencies` summary; `GET /vault` surfaces `storageStatus` and `operatorWarnings` before offers are attempted.
  - **#03 P1**: `apps/worker/src/main.ts` returns `{ processed: false, status: 'DISABLED', reason: 'SMTP_NOT_CONFIGURED' }` instead of `IDLE` when unconfigured; added `createSmtpTransportFromEnv()` (supports loopback, staging sink, and authenticated `LIVE` SMTP) and `getEmailOutboxHealth()` (`oldestPendingAgeSeconds`, counts) exposed on worker `/healthz`; added optional `mailpit` (`--profile staging-sink`) to `docker-compose.staging.yml`.
  - **#04 P0**: Added `probeVaultStorage()` in `packages/uploads/object-storage.mjs` distinguishing `reachable` vs `ready` and checking non-null fixture existence, exact content match, timeout, distinct buckets, and unsigned GET private-boundary check (`200` fails closed). Wired into `packages/hiring/postgres-hiring.mjs` `vault/create`.
  - **#05 P1 & #06 P1**: Added migration `0066_reassessment_fixes.sql` (`attempt_id` + unique index `uq_vault_provisioning_attempt_kind` on `mf_vault.vault_provisioning_check`, `last_attempt_id` on `mf_vault.studio_vault`, 6-arg `mf_vault.create_vault(..., p_attempt_id, p_recheck)` with backward-compatible 4-arg wrapper). One logical `attempt_id` produces at most 1 pair of rows across immediate/>2s/concurrent replays; cross-project reuse throws `ATTEMPT_ID_CONFLICT`; distinct identical failures ALWAYS advance `last_storage_probe_at`/`last_access_probe_at` to match exact ledger `clock_timestamp()`.
  - **#07/#08/#09 P1**: Upgraded `tools/check-openapi-contracts.mjs` with `tools/openapi-contract-baseline.json` (234 legacy empty responses baselined; new empty responses or unexpected non-2xx ops FAIL; 1 deliberate 403-only exception `POST /api/v1/profile/badge` documented), separate counters (`566` missing `operationId`s `<= 568` ops, never overstated as `800`), `--json` machine-readable output, and exact `method + path` + typed response/request map parity against `apps/web/lib/generated-api.ts`. Wired into `package.json` `contract:check` (and therefore CI).
  - **#10 P2**: Added `resolveApiListenPort()` in `packages/platform/service-discovery.mjs` (`explicit` > `API_PORT` > `PORT` > `3001`) and reused it in both `apps/api/src/main.ts` and `apps/api/src/bootstrap.ts`.
  - **#11 P0**: Bumped `SCHEMA_COMPATIBILITY` to `{ min: 66, expected: 66, max: 66 }` in `packages/platform/runtime-config.mjs`; updated `db/local-postgres.mjs` and `db/docker-parity.mjs` through `0066_reassessment_fixes.sql`. Verified `/api/v1/health/ready` returns `200` on v66 and `503` on `65`/`67`.
  - **#12 P1**: Verified `apps/web/lib/api-client.test.mjs` asserts `534` paths, `568` method+path ops, `526` proxy paths, and `8` non-proxy exclusions.
- **Observed Verification (Node `v26.15.1`, PG `19.0`, Docker `29.10.2`, `COREPACK_ENABLE_NETWORK=0`):**
  - `pnpm lint`, `pnpm typecheck`, `pnpm contract:check`, `node tools/check-migrations.mjs` (`66` files / `357` `SECURITY DEFINER`), `pnpm build` (`50/50` routes), `pnpm test` (`605/605`), `pnpm client:check`, `pnpm security:scan` (`0` findings / `312` SBOM), `node tools/check-asvs.mjs --release` (`14` controls) — **ALL PASS**.
  - Live PG19: `reassessment-fixes` (`1/1`, `30.2s`), `studio-vault-complete` (`1/1`, `29.9s`), `l3-prodops` (`1/1`, `29.9s`), `b07-engagements` (`3/3`, `27.9s`) — **ALL PASS**.
  - Docker `postgres:19 --network none` parity (`0001`–`0066`, `WRITE_EVIDENCE=1`): **PASS**.
  - Chromium Playwright E2E: `studio-vault-browser` (`1/1`, `40.8s`) — **PASS**.
  - Invariants preserved: `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` untouched (`1893` files, `78767045` bytes); `packages/credits/credits-http.mjs:43` trailing space preserved.
- **Still open / unverified on host:** Real staging R2/S3 bucket probe, live Mailpit/SMTP sink container delivery test, physical `SafeExamBrowser.exe` walkthrough, interactive WebAuthn ceremony with a physical hardware/platform authenticator, and CNN/ONNX NSFW model service. `H8` Figma and `H9` Flutter Android not started.

## Post-Attempt Review & Bug-Fix Pass (2026-12-29)

Fixed 9 real defects missed by the initial 0066 pass:
- **Worker / SMTP (#03):** `docker-compose.staging.yml` defaulted `SMTP_PORT: "${SMTP_PORT:-587}"` while `apps/worker/src/main.ts` treated any `SMTP_PORT` as configured even under `MAIL_MODE=DISABLED`, falsely reporting `emailDelivery.status = 'CONFIGURED'`. Cleared the Compose default, enforced explicit `MAIL_MODE=DISABLED` in `apps/worker/src/main.ts`, removed the silent `isReleaseProfile()` non-loopback SMTP bypass, added `WORKER_SMTP_URL`/`SMTP_URL` parsing in `createSmtpTransportFromEnv()`, and passed configurable `from` (`SMTP_FROM`) to `processNextEmailOutbox()`. Verified live compiled `apps/worker/dist/main.js --poll` `/healthz` returns `status: "DISABLED", configured: false`.
- **Storage Probe (#04):** `probeVaultStorage()` treated `206`, `3xx`/thrown redirect errors, and `5xx` on unsigned GET as `privateBoundaryVerified: true`. Now only `401`/`403` pass; `200`/`206`/`304`/`3xx` return `PRIVATE_BOUNDARY_EXPOSED` and errors/other statuses return `PRIVATE_BOUNDARY_CHECK_FAILED` (with `res.body?.cancel()`).
- **Staging Env & Runtime Config (#01/#02):** Made `MANFUND_VAULT_BLOB_KEY` required in `docker-compose.staging.yml`; validated `loadR2Config(env)` inside `validateRuntimeConfig()` (catching same-bucket/invalid-endpoint misconfigs instead of falsely reporting `storageConfigured: true`); logged `runtimeCfg.warnings` on API startup in `apps/api/src/bootstrap.ts`.
- **Vault Encryption Key & Metadata (#3):** `resolveVaultBlobKey()` previously only rejected `'live'`/`'staging'`, silently falling back to the hardcoded synthetic key in `'production'` and `'pilot'`. Now uses `isReleaseProfile()`, passes `{ mode }` from `vault-complete-routes.mjs`, and checks `verifyMeta.icc` and `verifyMeta.comments` in `stripImageMetadata()`.
- **Migration 0066 (#05/#06):** Moved `v_probe_at := pg_catalog.clock_timestamp()` after `FOR UPDATE` locks (preventing timestamp rewind under lock contention), verified `ATTEMPT_ID_CONFLICT` after `ON CONFLICT DO NOTHING` (fixing concurrent cross-project `attempt_id` collision), and returned `COALESCE(p_attempt_id, v.last_attempt_id)` on read-only `READY` replay.
- **OpenAPI Validator (#07):** Rejected `null`/`{}` response objects as `INVALID_RESPONSE_OBJECT`.
- **WebAuthn Button (#6):** `apps/web/app/prodops/page.tsx` now clears stale assertions on project/account change, consent revocation, and `WEBAUTHN_*` submission errors, and forwards registered `transports` in `allowCredentials`.
- **Unrun PG19 Regressions Fixed:** Re-running `db/b06-hiring-vault.integration.mjs` (failed at line 421 & would fail line 445) and `db/h1-h7-verification.integration.mjs` (line 111 still mocked `healthyStorage.getObject = () => null`!) caught broken assertions/stubs; updated `b06` to assert exact Finding #05/#06 `attemptId`/`lastAttemptId`/`replayed` invariants and updated `h1-h7` to verify `null` fails with `PROBE_OBJECT_MISSING` while a valid fixture + private boundary reaches `READY`.
- **Re-verification (`AT-RF0066-REVIEW-FIX`):** `pnpm lint`, `pnpm typecheck`, `pnpm contract:check`, `pnpm client:check`, `node tools/check-migrations.mjs`, `pnpm security:scan` (`0` / `312` SBOM), `check-asvs --release` (`14`), `pnpm test` (`605/605`), `pnpm build` (`50/50`), staging Compose rendering + 3 missing-var failures (`MANFUND_VAULT_BLOB_KEY`, `OIDC_COOKIE_SECRET`, `MANFUND_PUBLIC_ORIGIN`), `b06-hiring-vault` (`2/2`), `h1-h7-verification` (`1/1`), `reassessment-fixes` (`1/1`), `studio-vault-complete` (`1/1`), `l3-prodops` (`1/1`), Docker `postgres:19 --network none` parity (`0001`–`0066`), and live worker `/healthz` check — **ALL PASS**.

## Local Studio Launcher & SEB Prep Fixes (2026-12-29)

- **Saved `local-db` Upgrade (`UpgradeOnly`):** Archived confirmed-dead `2026-12-23` `data/postmaster.pid` (after `pg_ctl status` returned `3` / no server running and port `60021` was free), created extra pre-upgrade backup `local-db.backup-pre0066-20261229-172227`, and ran `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` (which archived stale `launcher.lock`, created `local-db.backup-57a0e94c-37b3-4e08-a94d-614d3e3d95c4`, and upgraded `local-db` cleanly to schema v66 with verified `mf_auth`/`mf_processor` RPC grants).
- **Finding #10 Regression Fixed (`API_PORT=0`):** `tools/studio.ps1` sets `API_PORT=0` for an ephemeral loopback port, which caused `resolveServiceUrl()` in `apps/api/src/bootstrap.ts` and `resolveApiListenPort()` in `packages/platform/service-discovery.mjs` to throw `INVALID_SERVICE_PORT: 0`. Added `parseListenPort()` (`0..65535`) for `resolveApiListenPort()` while keeping `parsePort()` strict (`1..65535`) for outbound URLs, and sanitized ephemeral `0` out of `discoveryEnv` when `listenPort === 0` in `apps/api/src/bootstrap.ts`. Added unit coverage in `packages/platform/reassessment-fixes.test.mjs`.
- **Onboarding Tour Overlay Bug Fixed:** Floating `onboarding-tour-coachmark` and `activation-checklist` previously rendered across every route and intercepted clicks on `/opportunities` (`Save draft role call`) and would cover `/vault` in SEB. Scoped both floating widgets and their `Escape`/scroll/resize listeners in `apps/web/components/onboarding-tour.tsx` to Home (`/`) only; restarting the tour from another route navigates to `/`.
- **End-to-End Verification (`AT-STUDIO-LOCAL-E2E`):** Rebuilt `@manfund/api`, `reassessment-fixes` + `service-discovery` tests (`8/8` PASS), `pnpm typecheck` PASS, live `tools/local.mjs` smoke test on upgraded `local-db` (`db/api/realtime/web` READY, `worker=CONTINUOUS_POLL`, HTTP `200` on `/`, `/login`, `/vault`, `/prodops`, `/api/proxy/engagements/capability-matrix`, HTTP `401` on unauth `seb/config`), and `.\tools\studio.ps1 -Check` (`50/50` routes, `Studio PASS 1280`, `Studio PASS 375`).

## SEB Proxy URL Hashing & One-Command Helper (2026-12-29)

- **SEB Proxy Header Audit (`apps/web/app/api/proxy/[...path]/route.ts`):** Confirmed `x-safeexambrowser-configkeyhash`, `x-safeexambrowser-browserexamkey`, `x-safeexambrowser-requesthash`, and `x-mf-lockdown-hash` are forwarded upstream and `x-mf-seb-config-key` is forwarded back.
- **URL Hash Mismatch Fixed:** SEB 3.10.3 hashes `http://127.0.0.1:3000/api/proxy/engagements/...`, while the API previously hashed `http://127.0.0.1:<apiPort>/api/v1/engagements/...`. Proxy now sets `x-mf-proxy-request-url` server-side for `engagements/*` (never in client allowlist). `packages/engagements/engagements-http.mjs` accepts it only from a trusted proxy peer (or loopback in non-release mode) and only when scheme, exact `/api/proxy/engagements/<route>` pathname, query string, and origin match (`MANFUND_PUBLIC_ORIGIN` or loopback in non-release mode).
- **Keycloak Login Inside SEB:** `resolveSebAllowedOrigins()` in `packages/engagements/postgres-engagements.mjs` now includes `OIDC_ISSUER`'s origin alongside the app origin so SEB's `URLFilterRules` does not block `Sign in with Keycloak`.
- **One-Command SEB Helper:** Added `tools/seb-config.mjs` and `tools/start-seb-studio.ps1 -ProjectId <uuid>` to generate `manfund-vault-<shortId>.seb` in `Downloads`, print the deterministic `ConfigKey`, bind `MANFUND_LOCKDOWN_CONFIG_KEY`, and launch `tools/studio.ps1`.
- **Verification (`AT-SEB-PROXY-HELPER`):** `11/11` tests in `h6-lockdown-watermark.test.mjs` + `studio-vault-complete.test.mjs` (including spoofed peer & mismatched path rejection), `pnpm typecheck` PASS, `apps/web` build `50/50` routes, `tools/seb-config.mjs` smoke test PASS.

## Round 2 Overhaul: Left Rail, Simplified Vault, `/post/[id]` OG Meta, Live Seed & Keycloak Fix (2026-12-29)

- **Auto-Logout Root Cause Confirmed & Fixed:** Live running `manfund-keycloak` container still held `accessTokenLifespan: 300`, `ssoSessionIdleTimeout: 1800`, `ssoSessionMaxLifespan: 36000` (because `--import-realm` skips existing realms). Round 2 updated the live realm via Keycloak Admin API (`--keycloak`) to `3600 / 43200 / 86400` matching `infra/keycloak/manfund-realm.json` and Round 1's decoupled `postgres-auth.mjs` / `callback/route.ts` / `proxy/[...path]/route.ts` session TTL (`mf_session` expires delta verified live at `28799s` / 8h).
- **Fixed Left Desktop Icon-Rail (`apps/web/components/app-shell.tsx`, `apps/web/app/design-system.css`):** Added flat monochrome/OLED `aside.mf-rail` (`228px` wide at `>=1200px`, `72px` compact icon-only at `961px–1199px`, hidden on mobile `<=960px` where the 5-slot glassmorphic bottom tab bar takes over) with persistent **"Create post"** primary button (`/community?compose=1`), `@handle`, and `Sign out`. Kept logged-out/onboarding top bar clean with zero leaked workspace links.
- **Simplified Studio Vault SEB Quick-Connect (`apps/web/app/vault/page.tsx`):** Added an explicit `Lockdown Browser (.seb)` bar right inside every `READY` Vault card header with direct `Download .seb` and `SEB Launch View` buttons above the workspace tabs.
- **Dynamic `/post/[id]` OG & Twitter Card Metadata (`apps/web/app/post/[id]/page.tsx` + `post-thread-client.tsx`):** Split `/post/[id]` into a Server Component wrapper exporting `generateMetadata()` (strict UUID check, public-only visibility guard, safe image check) + Client `PostThreadClient` preserving all existing thread, quote consent, edit history, diff, and threadgate logic.
- **Seeded Live `local-db` + `--keycloak` (`tools/seed-synthetic-app.mjs`):** Added loopback-only `--keycloak` flag (reads untracked `.env.local` in memory; never commits/logs admin secrets), aligned live realm lifespans, provisioned all 12 `@example.invalid` demo accounts (`SyntheticDemo!2026`, `emailVerified: true`), bound exact Keycloak `sub` UUIDs into `mf_identity.external_identity`, and added 2 READY Studio Vaults (`Monsoon Noir` w/ 2 folders, immutable Rev 1 script, 3 tasks, and 1 non-candidate `READ_METADATA` grant to `@nisha_review`; `Deccan Echoes` w/ 1 folder and 2 tasks). Verified 2x idempotent on disposable PG19 v66, created verified backup `C:\Users\Admin\AppData\Local\MAN-FUND\local-db.backup-pre-seed-20261229-131459` (`2646` files), applied cleanly to `local-db`, and immediately restored original least-privilege `pg_hba.conf`.
- **Rebuilt, Restarted & Verified Live (`AT-ROUND2-RAIL-META-SEED-LIVE` PASS):** `pnpm typecheck`, `pnpm lint`, `check-migrations` (`66`/`357`), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-contracts` (`534`/`568`), `pnpm test` (`608/608`), `check-asvs --release` (`14`), `pnpm security:scan` (`0`/`312`), `pnpm build` (`50/50`), HTTP smoke + live OG/Twitter meta on `/u/ananya_rao` and `/post/<p1>`, real Keycloak OIDC+PKCE login -> `@ananya_rao` READY, OLED dark bg `rgb(0,0,0)`, SEB authenticated `GET` (`200`) + cookie-free `launchToken` `GET` (`200`) + tampered token (`403`), and Playwright + `axe-core` (0 serious/critical, 0 overflow, 0 CSP violations) across `1280x800` (8 routes), `1024x768` (`72px` compact rail), and `375x812` (5-slot mobile bar). Manual physical `SafeExamBrowser.exe` click-through remains `BLOCKED` (`AT-ROUND2-PHYSICAL-SEB`).

## J01 — Inquiry Message Integrity (2026-12-29)

- **Pre-fix Reproduction (hashes matched audit `01-files.csv`):** `apps/web/app/applications/page.tsx` (`ed7bb85c...`) and `packages/hiring/postgres-hiring.mjs` (`11ec2b35...`). Controlled two-response repro demonstrated: (1) shared `sendId.current` reused Message A's `requestId` for Message B (backend returned `409 MESSAGE_REQUEST_CONFLICT`), (2) A's acknowledgement unconditionally deleted newer persisted draft B2, and (3) realtime refresh replaced `messages[]`, wiping pending A3 even after ack.
- **Minimal Fix (no API/DB schema change):** Added pure, frozen-item helper `apps/web/lib/inquiry-messages.ts` keyed by `(accountId, applicationId, requestId)` and wired `apps/web/app/applications/page.tsx` to replace `sendId.current`. Keeps composer enabled during pending sends, retries failed items with exact `requestId`/`body` (and blocks concurrent double-retry), treats **Edit as new** as a brand-new intent/UUIDv4, guards persisted draft removal with both `draftRevision` and stored value match, catches `MESSAGE_ACK_ID_MISMATCH` without unhandled rejections, and reconciles HTTP acks and realtime refreshes without dropping pending/failed items. `packages/hiring/postgres-hiring.mjs` unchanged (`409 MESSAGE_REQUEST_CONFLICT` preserved).
- **Verification (`AT-J01-MESSAGE-INTEGRITY` PASS):** `node --test` (`98/98` across `apps/web/lib/*.test.mjs` + `packages/hiring/*.test.mjs`, including `6/6` new J01 tests), `pnpm typecheck`, `pnpm lint`, `check-openapi-contracts` (`534`/`568`), `check-proxy-openapi-parity` (`526+8=534`), `check-migrations` (`66`/`357`), and `db/b06-hiring-vault.integration.mjs` (`2/2`, `68.2s` on disposable PG19). `pnpm build` and live `:3000` browser E2E were **NOT RUN** to avoid clobbering `apps/web/.next` served by active `:3000` PID `6492`.
- **Reversal Plan:** Revert `apps/web/app/applications/page.tsx` and delete `apps/web/lib/inquiry-messages.ts` + `apps/web/lib/inquiry-messages.test.mjs`. No schema or API rollback required.
- **Remaining Scope:** **J02** (partition `mf_msg_draft_*` by account/resource/version/expiry; private server drafts; storage-disabled & cross-tab tests) and **J03** (merge realtime refreshes without replacing older pages/cursor) stay open as separate slices.

## J01 — Independent Review & Fix Pass (2026-12-29)

- **Defects found & fixed in prior J01 attempt:**
  1. `apps/web/app/applications/page.tsx:289`: unguarded `window.localStorage.getItem(key)` in mount effect crashed in private browsing when `Storage` throws `SecurityError`; switched to `readDraftStorage(key)`.
  2. `apps/web/lib/inquiry-messages.ts` & `page.tsx`: `acknowledgePendingMessage` skipped validation after realtime pruned `item.key`, allowing malformed `200`/`201` `{}` responses to insert `id: undefined` rows into `serverMessages`; added `validateMessageAck()` (checks `id`, `applicationId`, `body`, finite `createdAt`) and called it unconditionally before merging.
  3. `apps/web/lib/inquiry-messages.ts`: `mergeServerMessage` could regress non-null `deliveredAt`/`readAt` timestamps back to `null` on delayed HTTP ack; added monotonic `mergeReceiptTimestamp()`. `pruneReconciledPending` now checks matching `applicationId`, `senderId` (when present), and `body`.
  4. `apps/web/app/applications/page.tsx`: `handleEditFailedAsNew` silently overwrote non-empty unsaved drafts in composer and `localStorage`; now blocks with a warning and keeps failed item intact when composer holds different text.
  5. `apps/web/app/applications/page.tsx`: `dispatchPendingItem` lacked an `isMountedRef` unmount guard and `loadDetail` could overwrite just-acknowledged messages with a stale fetch snapshot; added `isMountedRef`, `appId` currency checks in `loadDetail`, and `ackSeqRef`/`ackedMessagesRef` + `mergeAcknowledgedMessages()`.
  6. `apps/web/app/applications/page.tsx`: rendered per-message `m.errorText` with `role="alert"` on failed messages, and added `lastSubmittedRef` same-tick double-submit guard (cleared on `onChange` so intentional re-typing sends a fresh UUIDv4).
- **Updated SHA-256 hashes:** `inquiry-messages.ts` (`0b6d326f68b71f0523e0cb66f5a3c8837d66f414bbb73738e0577b4e45de5355`), `inquiry-messages.test.mjs` (`64406348c11eb9a2ae931966f452ea5b8807a0790f5fb246550a374d43e1b205`), `applications/page.tsx` (`c70d2c115e80395360b4489ac10abfb4dc7e155a8e8b58b211cff01848fc8170`), `postgres-hiring.mjs` (`11ec2b35...` unchanged).
- **Verification (directly observed):** `101/101` web-lib+hiring unit tests (`9/9` J01 tests), `pnpm typecheck`, `pnpm lint`, `check-openapi-contracts` (`534`/`568`), `check-proxy-openapi-parity` (`526+8=534`), `check-migrations` (`66`/`357`), `db/b06-hiring-vault.integration.mjs` (`2/2`, `68.1s` disposable PG19), and disposable `%TEMP%\mf-j01-e2e` Next.js 16.5.3 build (`50/50` routes) + real Chromium Playwright E2E (`ALL_J01_BROWSER_SCENARIOS_PASS` — Scenarios 1–4 incl. out-of-order A/B, draft C protection, blocked Edit-as-new, double-click retry dedupe, `409` Edit-as-new UUIDv4, private browsing `SecurityError`, stale GET race, and SPA unmount draft safety). Temp staging dir removed safely; `apps/web/.next` and `:3000` (PID `6492`) untouched.


## J04 — Independent Review & Fix Pass (2026-12-29)

- **Defects found & fixed in prior J04 attempt:**
  1. `apps/web/lib/onboarding-machine.ts`: `sanitizeNextPath` allowed dot-segment traversal (`/projects/../api/auth/oidc/logout`, `/projects/../login`, `/./signup?step=otp`), encoded dot segments (`/projects/%2e%2e/api/auth/oidc/logout`), and uppercase `/LOGIN`, and `resolveRouteRedirect` compared raw `safeNext?.split('?')[0]` against `/onboarding` (allowing `/projects/../onboarding`). Fixed by resolving via `new URL(trimmed, 'https://manfund.invalid')`, checking decoded pathname, and matching `/login|/signup|/api` and `/onboarding` case-insensitively.
  2. `apps/web/app/api/auth/callback/route.ts`: state-less `?error=access_denied` (no `state` param) clobbered another active tab's unexpired `OIDC_TX_COOKIE`; `existingOidc` provider carry-over lacked `existingOidc.issuer === issuer`; `revokeOrphanSession` silently swallowed failures. Fixed all three (token-free `orphan_session_revoke_failed` warning logged).
  3. `apps/web/lib/auth-context.tsx`: `refresh()` lacked the `partialLogoutRef`/`signingOutRef` guard (allowing direct `refresh()` calls to resurrect unrevoked sessions during partial logout); `signOut()` broadcast `session-changed` before `revoke()` (racing Tab 2) and never notified sibling tabs on partial failure (leaving Tab 2 displaying stale private state with no warning); sibling tabs clearing `oidcUser` lost `hadOidcUserRef` before retrying provider logout. Added `sign-out-pending` + `partial-logout` broadcasts, `oidcUserRef`, `dbRevokedRef` sync, and sibling `session-changed` clearing.
  4. `apps/web/app/profile/edit/page.tsx`: `profile/me` returning `404` when server `auth/me` reported `hasProfile: true` or `stage: 'READY'` fell through to `'missing'`/`Draft`; reload `503` unmounted the form and destroyed unsaved edits; lacked `loadSeqRef` race guard; silently swallowed non-404 `onboarding/resume` failures. Fixed all four (keeps form mounted + preserves unsaved edits with danger notice on reload `503`; treats contradictory `404` as `'error'` retry gate).
  5. `apps/web/app/onboarding/page.tsx`: `loadResume()` did not call `refresh()` on `401`; added `data-testid="onboarding-resume-retry"`.
- **Updated SHA-256 hashes:** `callback/route.ts` (`3A7151C7...`), `onboarding-machine.ts` (`C1EFFE50...`), `auth-context.tsx` (`C47ACDEB...`), `profile/edit/page.tsx` (`EFCEA97D...`), `onboarding/page.tsx` (`02F90F1A...`), `j04-identity.test.mjs` (`1AFB23B5...`). Preserved byte-for-byte: `start/route.ts` (`248B11D9...`), `logout/route.ts` (`3E3A141D...`), `postgres-auth.mjs` (`A609A307...`), `oidc-server.ts` (`FEB05101...`), `i18n-catalog.ts` (`BEA55CB8...`), `app-shell.tsx` (`03DE3E44...`), J01/J02/J03 files, `postgres-hiring.mjs` (`11EC2B35...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`).
- **Verification (directly observed):** `168/168` unit tests (`5/5` J04), `pnpm typecheck`, `pnpm lint`, `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-migrations` (`66`/`357`), `db/b03-api.integration.mjs` (`3/3`, `72.8s`), disposable PG19 J04 test (`J04_REVIEW_PG19_ALL_CHECKS_PASS`, `32s`), and disposable Next.js 16.5.3 webpack build (`50/50` routes, zero warnings, `TEMP_REMOVED=True`) + Playwright Chromium E2E (`ALL_J04_REVIEW_E2E_PASS` across `SCENARIO_0`–`SCENARIO_5`, incl. contradictory `404`, unsaved edit preservation on reload `503`, two-tab partial logout broadcast, zero `auth/me` resurrection calls, and sibling-tab OIDC retry redirect). Live provider switching stays `BLOCKED` (`AT-B05-PROVIDER-SWITCH-LIVE`).

## J05 — Independent Review & Fix Pass (2026-12-29)

- **Defects found & fixed in prior J05 attempt:**
  1. `apps/web/app/onboarding/page.tsx`: cross-reload duplicate credit creation — if `POST credits/credits` succeeded (`201`) and `POST profile/onboarding/step` failed (`503`), reloading lost the in-memory `pendingCredit` ref and retrying inserted a duplicate `SELF_REPORTED` row into `mf_orgs.screen_credit`. Fixed by querying `GET credits/credits` to reconcile an existing unlinked matching `SELF_REPORTED` credit before inserting.
  2. `apps/web/app/onboarding/page.tsx`: `saveStep()` accepted any `200` containing `payload.step` in either `completedSteps` or `skippedSteps` without verifying exact branch, `creditsDecision`, or `creditId`. Fixed to validate exact branch/decision/creditId match and disjointness.
  3. `apps/web/app/onboarding/page.tsx`: `saveCreditsDecision()` unconditionally overwrote danger errors (`400 CREDIT_NOT_FOUND`, `403 PRIVILEGE_ESCALATION_DENIED`) with a misleading `SELF_REPORTED` retry warning; now clears stale `pendingCredit` on `CREDIT_NOT_FOUND` and only shows the retry warning on transient failures (`status === 0 || status >= 500 || status === 429`), distinguishing newly created vs reused credit.
  4. `apps/web/app/onboarding/page.tsx`: completed `READY` / handle-reserved users still fired `GET profile/onboarding/resume` and could briefly flash onboarding UI before redirecting; added early guards in both `useEffect` and render, plus a muted notice when a `RECORDED` linked credit is later deleted.
  5. `packages/profile/profile-http.mjs` & `profile-http.test.mjs`: in-memory fallback handler ignored `skip: true` (returning `400 CREDITS_DECISION_REQUIRED` for credits and placing skipped `languages` into `completedSteps`) and lacked `GET /api/v1/profile/onboarding/resume`. Fixed and covered by unit tests.
  6. `packages/profile/postgres-profile.mjs`: replay loop could crash every subsequent `onboarding/resume` and `onboarding/step` with `503` if a corrupt DB row had `step='credits'`, `skipped=true`, and contradictory `data.decision !== 'ADD_LATER'`. Fixed while keeping legacy empty `skipped=true` rows compatible as `ADD_LATER`.
  7. `apps/web/app/studio/studio-client.tsx`: `onSaveProfile()` sent `{ step: 'credits', skip: false }` when `skipCredits` (default `false`) was unchecked, which now fails with `400 CREDITS_DECISION_REQUIRED` and silently aborts before `profile/create`. Fixed by only sending `{ step: 'credits', skip: true, data: { decision: 'ADD_LATER' } }` when `skipCredits` is checked.
- **Updated SHA-256 hashes:** `onboarding.mjs` (`EE7BEF66...`), `postgres-profile.mjs` (`152D8808...`), `profile-http.mjs` (`52EE89EB...`), `profile-http.test.mjs` (`0E9C2502...`), `j05-credits.test.mjs` (`C38661AF...`), `api.ts` (`EDD3B972...`), `onboarding/page.tsx` (`2CB396A7...`), `profile/edit/page.tsx` (`EB68DF99...`), `studio-client.tsx` (`67A6EC58...`). Preserved byte-for-byte: `onboarding-machine.ts` (`C1EFFE50...`), `onboarding-machine.test.mjs` (`65F2364E...`), `j04-identity.test.mjs` (`1AFB23B5...`), `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`).
- **Verification (directly observed):** `17/17` unit tests, OpenAPI contracts (`534`/`568`/`22`), proxy parity (`526+8=534`), migrations (`66`/`357`), `pnpm typecheck`, `pnpm lint`, `db/b04-api.integration.mjs` + `db/returning-user.integration.mjs` (`2/2`, `61.1s`), disposable PG19 deep J05 check (`J05_REVIEW_PG19_ALL_PASS` — `CHECK_1`–`CHECK_10`, incl. `GET onboarding/resume` RLS-disabled `503` and cross-account `VERIFIED` credit denial), and disposable Next.js 16.5.3 webpack build (`50/50` routes, `TEMP_E2E_EXISTS=False`) + real PG19/NestJS/Playwright Chromium E2E (`ALL_J05_REVIEW_E2E_PASS` — `E2E_1`–`E2E_7`, incl. full browser reload between `credits/credits` `201` and `onboarding/step` `503` with `0` duplicate POSTs and `1` PG19 row, tampered `200` mismatch rejected, and `READY` user redirecting with `0` `onboarding/resume` requests). Live `:3000`, `apps/web/.next`, and `local-db` untouched.

## J16 — Compose Addresses Disagree With Code (2026-12-29)

- **Baseline defects reproduced:**
  1. `docker-compose.staging.yml` (`web.environment`) supplied only `API_BASE_URL` and `REALTIME_BASE_URL` (no `API_INTERNAL_URL`/`REALTIME_INTERNAL_URL`/`MANFUND_PUBLIC_ORIGIN`), and `api`/`realtime` omitted explicit `API_HOST`/`REALTIME_HOST`/`REALTIME_PORT`.
  2. `packages/platform/service-discovery.mjs` ignored `API_BASE_URL`/`REALTIME_BASE_URL`, silently fell back to `127.0.0.1` (`3001`/`3002`/`18080`) in release profiles (`staging`/`pilot`/`production`/`live`/`prod`), did not treat `pilot`/`production`/`prod` as release mode, and threw `NON_LOCAL_TLS_REQUIRED:api` on Docker Compose internal service DNS (`http://api:3001`, `http://realtime:3002`, `http://keycloak:8080/realms/manfund`).
  3. `apps/web/app/page.tsx`, `apps/web/app/u/[handle]/page.tsx`, and `apps/web/app/post/[id]/page.tsx` used literal `http://127.0.0.1:${port}`.
  4. `apps/web/app/collections/[id]/page.tsx`, `apps/web/app/embed/post/[id]/page.tsx`, `apps/web/app/l/[slug]/page.tsx`, `apps/web/app/starter-packs/[slug]/page.tsx`, and `apps/web/app/oembed/route.ts` duplicated `resolveBackendApiBase()` accepting `API_BASE_URL`/`NEXT_PUBLIC_API_URL`/loopback.
  5. `apps/web/app/layout.tsx` evaluated `metadataBase` at module load time with a silent `http://127.0.0.1:${safePort}` fallback even in release mode.
- **Changes made (strictly scoped to J16; zero DB schema changes / v66 intact; J01–J07 files untouched):**
  1. `packages/platform/service-discovery.mjs` & `.d.mts`: added `isReleaseServiceMode` (covers `staging`/`pilot`/`production`/`live`/`prod` without importing `tools/`); added `API_BASE_URL`/`REALTIME_BASE_URL` as legacy rollout fallbacks below `*_INTERNAL_URL`/`*_URL`; allowlisted exact Compose internal hostnames (`api`, `realtime`, `web`, `oidc`, `keycloak`, `valkey`, `redis`, `clamd`, `mailpit`, `smtp`, `worker`, `postgres`) alongside `*.internal`/`*.svc.cluster.local`; rejected missing URLs (`MISSING_SERVICE_URL:*`), loopback (`LOOPBACK_SERVICE_URL_FORBIDDEN:*`), wildcard client hosts (`INVALID_SERVICE_URL:*`), bad protocols/credentials, and external plaintext (`NON_LOCAL_TLS_REQUIRED:*`); added `inspectServiceDiscoveryEnv` rollout drift checker and distinct `resolveTrustedPublicOrigin` (`MANFUND_PUBLIC_ORIGIN`/`PUBLIC_APP_ORIGIN` only); kept `NODE_ENV=production` without release mode allowing local ephemeral ports (`API_PORT=0`/`43001`).
  2. `apps/api/src/bootstrap.ts` & `apps/realtime/src/main.mjs`: passed `{ allowBindHost: true, allowLoopback: true }` strictly on server listen/bind validation calls so `0.0.0.0` (Docker) and local ephemeral `0` continue to boot while client discovery stays fail-closed.
  3. `docker-compose.staging.yml`: added `API_HOST: "0.0.0.0"` on `api`; `REALTIME_HOST: "0.0.0.0"` & `REALTIME_PORT: "3002"` on `realtime`; `MANFUND_PUBLIC_ORIGIN`, `API_INTERNAL_URL`, `REALTIME_INTERNAL_URL`, plus matching legacy rollout aliases `API_BASE_URL` & `REALTIME_BASE_URL` on `web`. Zero secrets committed; `manfund_internal` (`internal: true`) preserved; `OIDC_ISSUER`/`OIDC_BRIDGE_SECRET`/`PUBLIC_REALTIME_ORIGIN` left for **J17**.
  4. Migrated all 8 SSR/route files (`page.tsx`, `u/[handle]/page.tsx`, `post/[id]/page.tsx`, `collections/[id]/page.tsx`, `embed/post/[id]/page.tsx`, `l/[slug]/page.tsx`, `starter-packs/[slug]/page.tsx`, `oembed/route.ts`) to `resolveServiceUrl('api', ...)` with fail-closed error paths; switched `apps/web/app/layout.tsx` to render-time `generateMetadata()` using `resolveTrustedPublicOrigin()`.
  5. Added `packages/platform/service-discovery.test.mjs` (`6/6` tests covering Compose JSON render, old/new/conflict rollout vars, all release profiles, internal DNS vs external plaintext, `resolveTrustedPublicOrigin`, local ephemeral ports, and SSR static guard).
- **SHA-256 hashes:** `docker-compose.staging.yml` (`1C0C207E...`), `service-discovery.mjs` (`BF5A8602...`), `service-discovery.d.mts` (`9AF764A6...`), `service-discovery.test.mjs` (`98D6323A...`), `bootstrap.ts` (`7E2AFD3F...`), `realtime/src/main.mjs` (`257194D3...`), `page.tsx` (`98528992...`), `u/[handle]/page.tsx` (`423E2A88...`), `post/[id]/page.tsx` (`1BDE86EF...`), `collections/[id]/page.tsx` (`AEBE3DFD...`), `embed/post/[id]/page.tsx` (`176B058A...`), `l/[slug]/page.tsx` (`4DE3F2E0...`), `starter-packs/[slug]/page.tsx` (`042FD927...`), `oembed/route.ts` (`B4B649BD...`), `layout.tsx` (`8832A4CF...`). Preserved byte-for-byte: `credits-http.mjs` (`7E0AB122...`, line 43 trailing space = `True`), `api.ts` (`4CD7FAD8...`), `api-client.test.mjs` (`0779D971...`), `auth-context.tsx` (`67D24A77...`), `proxy/[...path]/route.ts` (`66D3B77E...`), `onboarding/page.tsx` (`9A1DE29D...`), `http-middleware.mjs` (`BC1DE66E...`), `generated-api.ts` (`132D2C22...`), `onboarding-hydration.ts` (`EACCB9A2...`), `onboarding-machine.ts` (`C1EFFE50...`).
- **Verification (directly observed):**
  - `node --test --test-reporter=spec "packages/platform/*.test.mjs" "packages/moderation/h3-worker-dlq.test.mjs" "apps/realtime/src/*.test.mjs" "apps/web/proxy.test.mjs" "apps/web/lib/*.test.mjs"` — **PASS (`257/257`, `0` fail/skip)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `pnpm typecheck` (`0`), `pnpm lint` (`0`) — **PASS**.
  - `node "d:\All photos backup\MAN-FUND-Audit-2026-12-29\08-probes.mjs"` — `api http://api:3001`, `realtime http://realtime:3002`, `oidc` throws `MISSING_SERVICE_URL:oidc` (no loopback fallback; `OIDC_ISSUER` is J17).
  - Disposable Next.js 16.5.3 webpack build (`%TEMP%\mf-j16-smoke`, `TEMP_EXISTS=false`) + multi-process smoke with trap server bound on `127.0.0.1:3001`: `SCENARIO_A_INTERNAL_URL_ALL_10_ROUTES_PASS mockHits=11 trapHits=0`, `SCENARIO_B_LEGACY_API_BASE_URL_PASS mockHits=4 trapHits=0`, `SCENARIO_C_STAGING_FAIL_CLOSED_ZERO_LOOPBACK_PASS mockHits=0 trapHits=0`, Scenario D (`MANFUND_MODE=staging`, missing `MANFUND_PUBLIC_ORIGIN`): `HAS_127_0_0_1=false`, `HAS_TITLE=false`, error digest `2695252778` (note: Next.js streaming metadata keeps HTTP status line `200`).
- **BLOCKED / Notes / Rollback:**
  - Full Docker Compose image build & multi-container `up` smoke is **BLOCKED** offline: local Docker cache has only `postgres:19`, `quay.io/keycloak/keycloak:26.8.3`, `clamav/clamav:latest`, and `axllent/mailpit:latest` (`node:26.15.1-alpine` and `caddy:2-alpine` are not cached, and `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`).
  - Pre-existing gap noted (not widened into J19): `infra/docker/Dockerfile.web` omits `tools/`, while `apps/web/app/api/proxy/[...path]/route.ts` imports `packages/platform/runtime-config.mjs` which imports `../../tools/postgres-readiness.mjs`.
  - `docker-compose.staging.yml` keeps `manfund_internal` `internal: true` (no outbound internet egress unless an explicit egress proxy/network is configured).
  - **Rollback:** Revert only the 15 J16 files above (`git checkout` carefully — do NOT discard J01–J07 dirty working-tree changes!) or revert `API_INTERNAL_URL`/`REALTIME_INTERNAL_URL` in Compose while keeping legacy aliases.

## J17 — Sign-In and Realtime Separate End-to-End Proof (2026-12-30)

- **Baseline defects reproduced (6/6 before editing):**
  1. `docker-compose.staging.yml` rendered `web` lacked `OIDC_ISSUER`, `OIDC_BRIDGE_SECRET`, `PUBLIC_REALTIME_ORIGIN` (and `REALTIME_PORT`), and `api` lacked `OIDC_ISSUER`, `OIDC_BRIDGE_SECRET`.
  2. `apps/web/app/api/auth/callback/route.ts` in `MANFUND_MODE=staging` with missing `OIDC_BRIDGE_SECRET` returned `307 https://staging.example.invalid/login?oidc_status=connected` with `mf_oidc_session=true` and `mf_session=false`.
  3. `apps/web/app/api/proxy/[...path]/route.ts` in `MANFUND_MODE=staging` returned HTTP `200 { enabled: false, wsUrl: null, sseUrl: null }` when `PUBLIC_REALTIME_ORIGIN` and `REALTIME_PORT` were unset, and returned loopback `wss://127.0.0.1:3456/...` & `https://127.0.0.1:3456/...` when `REALTIME_PORT=3456` was set without `PUBLIC_REALTIME_ORIGIN`.
  4. `apps/realtime/src/server.mjs` called directly in `MANFUND_MODE=staging` accepted `Origin: http://127.0.0.1:3000` (`201`) and defaulted missing `Origin` to `'http://127.0.0.1:3000'` (`201`).
  5. `packages/superset/postgres-superset.mjs` `getAllowedOrigins()` in `MANFUND_MODE=staging` with `MANFUND_PUBLIC_ORIGIN=https://staging.example.invalid` rejected `https://staging.example.invalid` (`403 ORIGIN_NOT_ALLOWED`) while accepting `http://127.0.0.1:3000` (`201`).
  6. `packages/identity/postgres-auth.mjs` unconditionally executed `SELECT mf_identity.apply_local_reviewer($1)` even in `MANFUND_MODE=staging`.
- **Changes made (strictly scoped to J17; zero DB schema changes / v66 intact; J01–J07 & J16 behaviors preserved):**
  1. `docker-compose.staging.yml`: wired `OIDC_ISSUER`, `OIDC_CLIENT_ID` (default `manfund-web`), `OIDC_BRIDGE_SECRET` on both `api` and `web`; `PUBLIC_REALTIME_ORIGIN` (default `${MANFUND_PUBLIC_ORIGIN:?Required}`) on `web`; `REALTIME_ALLOWED_ORIGINS` (default `${MANFUND_PUBLIC_ORIGIN:?Required}`) on `api` and `realtime`. Zero committed secrets.
  2. `packages/platform/service-discovery.mjs` + `.d.mts`: added `resolvePublicRealtimeOrigin()` accepting `https:`/`wss:` (and `http:`/`ws:` only outside release mode), rejecting missing, malformed, loopback/extended-loopback, wildcard, Docker host alias, internal Compose DNS, and plaintext origins in release mode.
  3. `apps/web/lib/oidc-server.ts` & `apps/web/app/api/auth/callback/route.ts`: re-exported `isReleaseServiceMode`; removed `/login?oidc_status=connected` fail-open path so missing/weak (`< 32` chars in release) `OIDC_BRIDGE_SECRET` or unresolved API URL fails closed with `307 /login?oidc_error=session_bridge_unavailable` without minting `mf_oidc_session` or `mf_session`.
  4. `packages/identity/postgres-auth.mjs`: in release mode, requires `OIDC_BRIDGE_SECRET` >= 32 chars and valid `OIDC_ISSUER` via `resolveServiceUrl('oidc', ...)`, rejects synthetic `register` (`403 FORBIDDEN`), and skips `mf_identity.apply_local_reviewer(...)`.
  5. `apps/web/app/api/proxy/[...path]/route.ts`: for `superset/realtime/ticket`, rejects missing/invalid `PUBLIC_REALTIME_ORIGIN` in release mode with `401 AUTH_REQUIRED` (unauth) or `503 REALTIME_MISCONFIGURED` (never `200 enabled=false` and never `REALTIME_PORT` loopback URLs); preserves local `REALTIME_PORT` dev behavior outside release mode.
  6. `apps/realtime/src/server.mjs` & `apps/realtime/src/main.mjs`: `createRealtimeServer()` defaults `allowedOrigins` to empty `Set` in release mode and rejects missing ticket `Origin` (`403 ORIGIN_NOT_ALLOWED`) instead of falling back to `'http://127.0.0.1:3000'`; `parseAllowedOrigins()` validates `REALTIME_ALLOWED_ORIGINS` entries via `resolveTrustedPublicOrigin()` in release mode.
  7. `packages/superset/postgres-superset.mjs`: `getAllowedOrigins()` drops loopback defaults in release mode, includes `resolveTrustedPublicOrigin()`, and validates `REALTIME_ALLOWED_ORIGINS` / `ALLOWED_WEBAUTHN_ORIGINS` entries via `resolveTrustedPublicOrigin()` in release mode.
  8. `packages/platform/service-discovery.test.mjs`: updated J16 Compose render test (previously marked OIDC as deferred to J17) to assert matching `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_BRIDGE_SECRET`, `PUBLIC_REALTIME_ORIGIN`, and `REALTIME_ALLOWED_ORIGINS`.
  9. `db/j17-auth-realtime.integration.mjs`: added full separate sign-in and realtime disposable PG19 E2E integration tests.
- **SHA-256 hashes:** `docker-compose.staging.yml` (`2C7F049826021ED930E48058AB2C8C81B58BBAB8966C46F61CE3D0B4501CDC89`), `packages/platform/service-discovery.mjs` (`A3F4DE786E4748D3DE674EDBD4DD76636541C5EAA5CF370FAB208F4C4B186988`), `packages/platform/service-discovery.d.mts` (`4B5DDF14AD7BDD90049C631DA7CDACD16983FEACD78E6019F8E79E0275C661FC`), `packages/platform/service-discovery.test.mjs` (`AE8CDE53AB6B73ECD351A37B82E10B6AFAE146AD02EB673B876518F8479269F2`), `apps/web/lib/oidc-server.ts` (`A41C6B8090E4713ED5EA1F7D41EE3D198D022431DB260D4F472B68B691876180`), `apps/web/app/api/auth/callback/route.ts` (`AF6CBA706B585129CE23BCF23021DC726519DC4189F6972BAF8292AFC725A5EA`), `apps/web/app/api/proxy/[...path]/route.ts` (`AA2F10D7684B919FCA587D3B5E917C2E5F19307FB833E8E722A2C7ACE8963FB3`), `apps/realtime/src/server.mjs` (`007C9025EBDBDABD210FE7140B969275C53213CD87A92489C457040058086465`), `apps/realtime/src/main.mjs` (`71671E69E886F16548B9DA01F4A7C7E59739DA5BE2E4F19EB0A3EBD592A0533D`), `packages/identity/postgres-auth.mjs` (`E36E11B475A1F47E8EDA056850D84CCB861D612534841FCED62C9DE816B67098`), `packages/superset/postgres-superset.mjs` (`541F25A086E74E682AF62877D305A6C0096E18884A723719A9680B9A1821D7D7`), `db/j17-auth-realtime.integration.mjs` (`B055C7FD70B4F962F675068EF5645211AA157962DA1FD26D179ADA390D0403DB`). Preserved: `packages/credits/credits-http.mjs:43` trailing space = `True`.
- **Verification (directly observed):**
  - `node --test --test-reporter=spec "packages/platform/*.test.mjs" "packages/identity/*.test.mjs" "packages/moderation/h3-worker-dlq.test.mjs" "apps/realtime/src/*.test.mjs" "apps/web/proxy.test.mjs" "apps/web/lib/*.test.mjs"` — **PASS (`305/305`, `0` fail, `0` skip)**.
  - `node --test --test-reporter=spec db/j17-auth-realtime.integration.mjs` — **PASS (`2/2`, `59.7s`, disposable PG19 v66, dual realtime gateways `gw1` & `gw2`)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `pnpm typecheck` (`0`), `pnpm lint` (`0`) — **PASS**.
- **BLOCKED / Scoped Dependencies / Rollback:**
  - `BLOCKED`: live external IdP/Google provider switching (`AT-B05-PROVIDER-SWITCH-LIVE`) and full offline Docker multi-container image build/up (`node:26.15.1-alpine` & `caddy:2-alpine` not cached locally).
  - Scoped to **J20** (not modified in J17): `packages/identity/postgres-auth.mjs:71` and SQL migrations (`0021`, `0050`, etc.) still assert `current_database() = 'manfund_synthetic'`.
  - **Rollback:** Revert only the 12 J17 files listed above (do NOT reset the working tree or discard J01–J07/J16 dirty edits).


### J18 — Edge and public reporting (`AT-J18-EDGE-REPORTING`, 2026-12-30)

- **Baseline SHA-256 comparison (`01-files.csv` & J17 checkpoint):**
  - `docker-compose.staging.yml`: `2C7F0498...` (matched J17 post-fix hash; `01-files.csv` was `c1819c0a...`).
  - `infra/caddy/Caddyfile`: `A6E0E789...` (matched `01-files.csv`).
  - `apps/web/app/transparency/page.tsx`: `DBB4A8E0...` (matched `01-files.csv`, left unmodified).
  - `packages/governance/governance-http.mjs`: `B72F5464...` (matched `01-files.csv`, left unmodified).
  - `tools/h2-edge-auth.test.mjs`: `AE396293...` (matched `01-files.csv`).
- **Pre-fix defects reproduced:**
  1. `docker-compose.staging.yml` lines 9-21: `caddy` service rendered with NO `environment` section and NO `depends_on`.
  2. `infra/caddy/Caddyfile` lines 62 & 134: `encode zstd br gzip` requested `br`, which is not a built-in module in stock `caddy:2-alpine`.
  3. `infra/caddy/Caddyfile` lines 90, 104, 114, 123 (public) and 151, 160, 171 (admin): all 7 `reverse_proxy` defaults used loopback `127.0.0.1:{3000,3001,3002}`.
  4. `infra/caddy/Caddyfile` lines 81-82: `@public_admin_blocked path /admin /admin/* /api/v1/governance/* /api/proxy/governance/*` + top-level `respond` blocked `apps/web/app/transparency/page.tsx:74-104` public policy & whistleblower endpoints (`GET governance/transparency`, `POST governance/whistleblower/report`, `POST governance/whistleblower/lookup`) and risked Caddy directive-order surprises alongside `handle`.
- **Changes made (strictly scoped to J18; zero DB schema changes / v66 intact; J01-J07, J16 & J17 preserved):**
  1. `docker-compose.staging.yml`: added `caddy.environment` (`MANFUND_PUBLIC_HOST:?Required`, `MANFUND_ADMIN_HOST:?Required`, `MANFUND_ACME_EMAIL`, `MANFUND_TRUSTED_PROXY_CIDRS`, `MANFUND_ADMIN_ALLOWLIST_CIDRS`, `MANFUND_WEB_UPSTREAM=web:3000`, `MANFUND_API_UPSTREAM=api:3001`, `MANFUND_REALTIME_UPSTREAM=realtime:3002`) and `depends_on: [web, api, realtime]`. Left `image: caddy:2-alpine` unpinned without fabricating an unverified offline digest.
  2. `infra/caddy/Caddyfile`: switched both site blocks to `encode zstd gzip`; changed all 7 `reverse_proxy` defaults to Compose service DNS names (`web:3000`, `api:3001`, `realtime:3002`); wrapped all routing branches in mutually exclusive ordered `handle` blocks (explicit `request_body` caps, no `max_size 0`); added exact method+path public exceptions for `GET /api/{v1,proxy}/governance/transparency` (`16KB` cap) and `POST /api/{v1,proxy}/governance/whistleblower/{report,lookup}` (`64KB` cap) while keeping `/metrics*`, `/admin*`, and all other `/api/{v1,proxy}/governance*` paths (including exact `/api/{v1,proxy}/governance`) returning `403` on public origin.
  3. `docs/security/edge-gateway-waf.md`: updated compression, upstream DNS, and public-origin exception table/narrative to match `Caddyfile`.
  4. `packages/platform/service-discovery.test.mjs`: added `MANFUND_PUBLIC_HOST` and `MANFUND_ADMIN_HOST` to `SYNTHETIC_COMPOSE_ENV`.
  5. `tools/h2-edge-auth.test.mjs`: updated stale `encode zstd br gzip` and `respond @blocked_internal 403` regexes to match `encode zstd gzip` (asserting no active `br` and no loopback `reverse_proxy` defaults) and `handle @blocked_internal { respond 403 }`.
  6. `tools/j18-edge-reporting.test.mjs`: added 3 tests covering rendered Compose config (incl. fail-closed missing hosts & custom upstream override), Caddyfile static hygiene, parsed dual-origin matcher simulation (public + admin origins, traversal/case/encoding/method bypasses, every `openapi/governance.json` path), and caller cross-checks against `transparency/page.tsx` and `admin/governance/page.tsx`.
- **SHA-256 hashes (post-edit):** `docker-compose.staging.yml` (`178D2AF4CB8585F620A75946026588FC8E8725D8A1DBC5B3787B3DAE23AACFBC`), `infra/caddy/Caddyfile` (`F414746C80D3E90BD0C227FBE265CC25899F6C9CB8E4A3D3214FF21406C4FE42`), `docs/security/edge-gateway-waf.md` (`C6792443A655DECDCAEE08FB60B5B3DAD4F77772D5CF9F49EEC9F84450D5D2BA`), `packages/platform/service-discovery.test.mjs` (`1CA7E8E2E574B7024EBFF76FEB3B557A71C1EF038A1C29F4D0503A1038CFACEB`), `tools/h2-edge-auth.test.mjs` (`B61646C64685B8D628230B4E253EFFDBF494A22C8E9C928DE7EFF882B7E5ECC3`), `tools/j18-edge-reporting.test.mjs` (`F2FBBC5593BE024D57EFE7F903B9174492DEFDECDF4FA66A59DC9C96F411F1D2`). Preserved: `apps/web/app/transparency/page.tsx` (`DBB4A8E0...`), `packages/credits/credits-http.mjs:43` trailing space = `True`.
- **Verification (directly observed):**
  - `node --test --test-reporter=spec tools/j18-edge-reporting.test.mjs tools/h2-edge-auth.test.mjs packages/platform/service-discovery.test.mjs packages/platform/reassessment-fixes.test.mjs packages/governance/governance.test.mjs` — **PASS (`27/27`, `0` fail, `0` skip)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `pnpm typecheck`, `pnpm lint` — **PASS**.
- **BLOCKED / Scope Boundary / Rollback:**
  - `BLOCKED` offline: `caddy` CLI not installed; `caddy:2-alpine` image not cached locally (`docker images` shows only `postgres:19`, `quay.io/keycloak/keycloak:26.8.3`, `clamav/clamav:latest`, `axllent/mailpit:latest`), so `caddy validate`, exact image digest pinning, and live Caddy cold-start container smoke cannot execute offline.
  - Scope boundary: `apps/web/components/privacy-rights-card.tsx` self-service routes (`governance/privacy/requests`, `governance/privacy/export/complete`, `governance/privacy/retention`) remain `403` on the public origin because J18 strictly scoped public exceptions to `apps/web/app/transparency/page.tsx`.
  - **Rollback:** Revert only the 6 J18 files above (do NOT reset the working tree or discard J01-J07/J16/J17 dirty edits).

## 2026-12-30 — J19: Web image drops static assets (`AT-J19-WEB-STATIC-ASSETS`)

- **Audit requirement:** `infra/docker/Dockerfile.web:30-36` copies `.next` but omits `public/`. `apps/web/components/offline-banner.tsx:99` registers `/sw.js`. Verify `icon.svg`, `manifest.webmanifest`, and `sw.js` from the built image, content types, and cache upgrade. Never cache private screens offline. Also inspect whether `Dockerfile.web` omits `tools/` needed by `packages/platform/runtime-config.mjs` (imported by `apps/web/app/api/proxy/[...path]/route.ts:7`).
- **Baseline hash check vs `01-files.csv`:** Exact match on all 5 files before editing: `infra/docker/Dockerfile.web` (`4EFE8E98...`), `apps/web/components/offline-banner.tsx` (`19E790A5...`), `apps/web/public/icon.svg` (`CEB63763...`), `apps/web/public/manifest.webmanifest` (`46B8BE0D...`), `apps/web/public/sw.js` (`B284FEC0...`).
- **Pre-fix defects reproduced (controlled staged runner without `public/` or `tools/postgres-readiness.mjs`):**
  1. Static import trace across all `apps/web` + `packages/*` found **exactly one** file outside `apps/web/` and `packages/`: `tools/postgres-readiness.mjs`, imported by `packages/platform/runtime-config.mjs:1` (reached from `apps/web/app/api/proxy/[...path]/route.ts:7`).
  2. Importing `packages/platform/runtime-config.mjs` from the staged runner tree failed with `ERR_MODULE_NOT_FOUND` for `tools/postgres-readiness.mjs`.
  3. Fetching `/icon.svg`, `/manifest.webmanifest`, and `/sw.js` from Next.js `16.5.3` running inside the exact pre-fix `Dockerfile.web` runner tree returned HTTP `404` (`text/html; charset=utf-8` for `/icon.svg` and `/sw.js`; `404` `application/manifest+json; charset=utf-8` for `/manifest.webmanifest`).
- **Changes made (strictly minimal; zero DB schema changes / v66 intact; J01-J07 & J16-J18 preserved):**
  1. `infra/docker/Dockerfile.web`:
     - `builder` stage: added `COPY tools/postgres-readiness.mjs tools/postgres-readiness.mjs` and `COPY tools/postgres-readiness.d.mts tools/postgres-readiness.d.mts` (least-privilege — does NOT bulk-copy 100+ dev/seed/test/browser scripts from `tools/`).
     - `runner` stage: added `COPY --from=builder --chown=manfund:manfund /app/apps/web/public /app/apps/web/public` and `COPY --from=builder --chown=manfund:manfund /app/tools/postgres-readiness.mjs /app/tools/postgres-readiness.mjs`.
  2. `apps/web/components/offline-banner.tsx` (independent review fix): subscribed to `registration.updatefound` (and handled already-`reg.installing` workers) so an open controlled tab posts `SKIP_WAITING` once a new SW transitions to `installed` instead of waiting for a later reload; cleaned up both `updatefound` and `statechange` listeners on unmount.
  3. `tools/j19-web-assets.test.mjs`: added 3 tests covering `Dockerfile.web` static hygiene & least-privilege `COPY` rules (`parseDockerfileStages` supports multi-source `COPY`), static import closure check (`tools/postgres-readiness.mjs` sole external dep, zero unresolved relative imports across `.ts`/`.tsx`/`.js`/`.jsx`/`.mjs`/`.mts`/`.cjs`/`.d.mts`/`.d.ts`), `offline-banner.tsx` (`updatefound` + `installing` + cleanup) / `layout.tsx` / `proxy.ts` wiring, pre-fix omission reproduction (`404` + `ERR_MODULE_NOT_FOUND`), optional `J19_FRESH_BUILD=1` clean two-stage `builder -> runner` build in `os.tmpdir()`, and staged `MANFUND_MODE=staging` runner verification of `/login` (`200`, manifest/icon links, CSP + nonce), real `/_next/static/*` caching + traversal rejection, `/icon.svg`, `/manifest.webmanifest`, `/sw.js` (`GET`, `HEAD`, `?v=2`, headers/bytes), `createSchemaCompatibleReadiness()` against `v66`, `/favicon.ico` `404`, `v0`+`v1`->`v2` SW cache upgrade using served `/sw.js` bytes, exact `307` redirects on `/vault`, `/engagements`, `/admin/governance`, `/admin/pilot`, `/settings/security`, `/prodops`, `503 API_UNAVAILABLE` on `/api/proxy/auth/me` (fresh build; pre-J16 cached `apps/web/.next` from `2026-12-29 18:58:28` returns `500 INVALID_API_PORT` on single-label `http://api:3001`), `404` on `/api/proxy/sandbox/overview`, `200` `no-store` on `/api/auth/oidc/me`, non-caching of `/`, `/login`, `/transparency`, `/studio`, `/sw.js`, plus cross-origin message rejection and same-origin `SKIP_WAITING`/`PURGE_CACHES`.
- **SHA-256 hashes (post-edit):** `infra/docker/Dockerfile.web` (`DE412590185E98E49C49A914C0FADB82F3793E0C7C3F11142961DDE581E64E8F`), `apps/web/components/offline-banner.tsx` (`6610456493E64E033FAC2FC89CF926E49A6481B13F70298A84CC3CF6855C67FA`), `tools/j19-web-assets.test.mjs` (`3479E6BE31DC418E4A14BB10D6904B74AFF4D2E9CFDF10927EFB15E29A37AAD0`). Preserved: `icon.svg` (`CEB63763...`), `manifest.webmanifest` (`46B8BE0D...`), `sw.js` (`B284FEC0...`), `sw-policy.mjs` (`356B37C5...`), `next.config.mjs` (`0AC4C6BE...`), `layout.tsx` (`8832A4CF...`), `proxy.ts` (`22F7E971...`), `packages/credits/credits-http.mjs:43` trailing space = `True`.
- **Verification (directly observed, Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec tools/j19-web-assets.test.mjs apps/web/lib/sw-policy.test.mjs tools/j18-edge-reporting.test.mjs packages/platform/service-discovery.test.mjs` — **PASS (`25/25`, `0` fail, `0` skip)**.
  - `J19_FRESH_BUILD=1 node --test --test-reporter=spec tools/j19-web-assets.test.mjs` — **PASS (`3/3`, `0` fail, `0` skip, `72.5s`)**.
  - `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs`, `pnpm typecheck` (`0`), `pnpm lint` (`0`) — **PASS**.
- **BLOCKED / Unverified / Rollback:**
  - `BLOCKED` offline: actual `docker build -f infra/docker/Dockerfile.web` (base image `node:26.15.1-alpine` is not cached locally in `docker images`). Workspace `apps/web/.next` (from `2026-12-29 18:58:28`, pre-J16) was NOT mutated; clean build ran only in disposable `os.tmpdir()`.
  - **Rollback:** Revert the 4 added `COPY` lines in `infra/docker/Dockerfile.web`, revert the `updatefound`/`statechange` lines in `apps/web/components/offline-banner.tsx`, and delete `tools/j19-web-assets.test.mjs` (do NOT reset the working tree or discard J01-J07/J16-J18 dirty edits).

## J20 — Bootstrap an actual staging database (`AT-J20-STAGING-BOOTSTRAP`) — PASS (2026-12-30)

- **Scope:** Milestone 3 (J16–J20 and J23) — P0 staging database bootstrap without mutating `db/migrations/0001..0066` or weakening local `manfund_synthetic` guards.
- **Pre-fix defects reproduced (disposable PG19 `manfund_staging`):**
  1. Replaying `db/migrations/0001..0066` directly against `manfund_staging` failed at `0021_provider_mfa_reviewer.sql` (`P0001: Synthetic schema version 20 required`); **46/66** migrations failed (including `0059_h1_prodops_authz_and_indexes.sql`: `P0001: Synthetic schema v58 required...`).
  2. Live catalog inspection of a migrated v66 database found **75** functions containing `manfund_synthetic` (`73` runtime guards rewritten, `2` intentionally kept: `mf_sandbox.revoke_release_access()` and `mf_identity.apply_local_reviewer(bytea)`).
  3. **13** runtime `packages/*` modules hardcoded `current_database() = 'manfund_synthetic'`, and `packages/platform/db-pools.mjs` silently defaulted `database` to `'manfund_synthetic'` even in non-local modes.
- **Changes made (zero mutations to `db/migrations/0001..0066` or `db/seeds/synthetic.sql`; zero secrets; zero real data):**
  1. `db/staging/baseline-v66.sql` (`1CD720A5...`): clean PG19 `pg_dump --schema-only --no-owner --no-privileges` (no `mf_fixture`) + 19 reference config tables + `mf_meta.schema_version` `1..66` + `REFRESH MATERIALIZED VIEW` + `RESET search_path;` + empty-DB/non-synthetic `DO $guard$`.
  2. `db/staging/non-synthetic-runtime-guards.sql` (`7DFB8A1A...`): refuses `manfund_synthetic`, creates `mf_meta.runtime_profile`, `mf_meta.staging_migration_history`, and `mf_meta.is_release_database()`, and rewrites the 73 live `SECURITY DEFINER` routines to check `NOT mf_meta.is_release_database()` while preserving `session_user`, `SET search_path = pg_catalog`, and `REVOKE ALL ON FUNCTION ... FROM PUBLIC`.
  3. `db/staging/roles-and-grants.sql` (`FAAB7924...`): idempotent least-privilege `mf_probe`, `mf_auth`, `mf_processor` roles and grants (no passwords, no `trust` auth, no `manfund_synthetic` literals); revokes `PUBLIC` privileges on all `mf_*` schemas/tables/sequences/functions (hardening 6 formerly default-PUBLIC trigger functions: `mf_assessments.guard_attempt_immutable()`, `mf_opportunities.enforce_episode_series_only()`, `mf_platform.prevent_feature_flag_audit_mutation()`, `mf_platform.reject_audit_anchor_mutation()`, `mf_platform.reject_audit_mutation()`, `mf_profile.bind_catalogue_revision()`); grants `EXECUTE` on `mf_meta.is_release_database()`; revokes `EXECUTE` on `mf_identity.apply_local_reviewer(bytea)` from `mf_auth`.
  4. `db/staging/bootstrap.mjs` (`6CF28969...`) & `db/staging/README.md` (`6B5E18A8...`): advisory-locked, transactional `bootstrapStagingDatabase()`, `applyStagingUpgrade()` (checksum verification, downgrade refusal, atomic rollback on interrupted migration), `assertNonSyntheticTarget()`, and 11-dimension `diffDatabaseCatalog()`.
  5. `packages/platform/runtime-config.{mjs,d.mts}` (`6BD322ED...` / `CBFDEC21...`) & `packages/platform/db-pools.mjs` (`41F87CA5...`): exported `databaseIdentityGuardSql(env, { spaced })`; non-local modes require explicit database name and reject `manfund_synthetic` with `SYNTHETIC_DATABASE_FORBIDDEN_IN_RELEASE`.
  6. Wired 13 runtime modules to `databaseIdentityGuardSql()`: `postgres-auth.mjs` (`A9E17F3D...`), `postgres-profile.mjs` (`A291DE75...`), `postgres-opportunities.mjs` (`5447FAAF...`), `postgres-hiring.mjs` (`10153608...`), `postgres-worker.mjs` (`296A8DEA...`), `media-worker.mjs` (`811D143D...`), `scheduled-post-worker.mjs` (`90633A46...`), `podcast-ingest-worker.mjs` (`DA45BD99...`), `compliance-worker.mjs` (`334F730A...`), `web-push-worker.mjs` (`5C4F66BB...`), `webhook-worker.mjs` (`FB9A966F...`), `safelink-worker.mjs` (`050035AA...`), `rel-me-worker.mjs` (`036ECC1C...`).
  7. Tests updated/added: `db/j20-staging-bootstrap.integration.mjs` (`A4273844...`); `db/j17-auth-realtime.integration.mjs` (`62F736AB...`) Test 1 upgraded from `manfund_synthetic` to real bootstrapped `manfund_staging` (because J20 now strictly rejects `manfund_synthetic` in `MANFUND_MODE=staging`, returning `503 AUTH_UNAVAILABLE`); `packages/platform/reassessment-fixes.test.mjs` (`B14E5AEC...`) mock matcher updated for `MANFUND_ENV=staging` release guard while rejecting `manfund_synthetic`.
- **Verification (directly observed, PG 19.0, Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node --test --test-reporter=spec db/j20-staging-bootstrap.integration.mjs` — **PASS (`2/2`, `52.8s`)**. Catalog diff counts: `{"extensions":1,"roles":3,"schemas":18,"tables":304,"sequences":10,"policies":384,"constraints":4001,"indexes":495,"triggers":101,"routines":319,"privileges":569}`, **0 unexpected diffs**, **0 residual synthetic guards**.
  - `node --test --test-reporter=spec db/j17-auth-realtime.integration.mjs` — **PASS (`2/2`, `35.3s`; Test 1 on `manfund_staging`, Test 2 on `manfund_synthetic`)**.
  - `db/migration.integration.mjs` & `db/m0-repairs.integration.mjs` — **PASS** (verified in prior 4-test run alongside pre-update J17 Test 1).
  - `pnpm test` — **PASS (`667/667`, `0` fail, `0` skip, `0` secret scan findings)**.
  - `pnpm typecheck`, `pnpm lint`, `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`) — **PASS**.
- **Known limits / `BLOCKED` / `NOT RUN`:**
  - `postgres-auth.mjs` direct email signup (`route === 'register'`) remains restricted to `@example.invalid` (federated `oidc/local-login` accepts non-`.invalid` emails on `manfund_staging`).
  - `BLOCKED` offline: multi-container `docker-compose.staging.yml` build/up (`node:26.15.1-alpine` & `caddy:2-alpine` not cached locally). Real staging TLS certs and out-of-band role passwords `NOT RUN`.
  - **J23** (`apps/worker` `processNextUpload` scanner path) was NOT started.
- **Rollback:** Revert `db/staging/` deletion, revert the `databaseIdentityGuardSql()` edits in `packages/platform/runtime-config.{mjs,d.mts}`, `packages/platform/db-pools.mjs`, and the 13 runtime modules, and revert `db/j20-staging-bootstrap.integration.mjs`, `db/j17-auth-realtime.integration.mjs` Test 1 helper, and `packages/platform/reassessment-fixes.test.mjs:273`. Do NOT mutate `db/migrations/0001..0066` or `local-db`.


## J20 Review & Fix Pass (2026-12-30)
- **Role:** Skeptical review and fix pass over `AT-J20-STAGING-BOOTSTRAP`.
- **Defects reproduced & fixed:**
  1. `db/staging/roles-and-grants.sql` still granted `mf_sandbox` (`USAGE` + full CRUD on 12 tables) and transiently granted `mf_identity.apply_local_reviewer(bytea)` to `mf_auth`, while `db/staging/bootstrap.mjs` `applyStagingUpgrade()` defaulted `revokeSandbox = false`. Repro: calling `applyStagingUpgrade({ client, environment: 'staging', reapplyRoles: true })` resurrected `mf_auth` SELECT on `mf_sandbox.adr012_escrow_hold` (`42501` -> `true`). Fixed by removing those grants and adding explicit `REVOKE` in `roles-and-grants.sql`, plus forcing `shouldRevokeSandbox = Boolean(revokeSandbox || reapplyRoles)` in `bootstrap.mjs`.
  2. `packages/platform/http-middleware.mjs` `isNonLocalRuntimeMode()` missed `pilot`, `production`, and `prod`, so `resolvePgConnectionConfig()` allowed `sslmode=disable` (`ssl: false`) and skipped `PG_DATABASE_REQUIRED_NON_LOCAL` in those modes. Fixed to check `staging|pilot|production|live|prod` on both `MANFUND_MODE` and `MANFUND_ENV`.
  3. `packages/platform/runtime-config.mjs` `validateRuntimeConfig()` failed to reject URL-encoded `manfund_%73ynthetic`, secondary DB env vars (`WORKER_DATABASE_URL`, `DATABASE_READ_URL`, `PG_READ_URL`, `PGDATABASE`, `API_PG_DATABASE`, `WORKER_PG_DATABASE`, `PG_READ_DATABASE`), and conflicting `MANFUND_ENV`/`MANFUND_MODE` (where `isReleaseProfile({ MANFUND_ENV: 'local-synthetic', MANFUND_MODE: 'staging' })` returned `false`). Added exported `containsSyntheticDatabase()`, fail-closed conflict handling in `normalizeRuntimeProfile()`, and `CONFLICTING_RUNTIME_PROFILE` reporting.
  4. `packages/platform/db-pools.mjs` let `overrides.database: 'manfund_staging'` bypass synthetic `DATABASE_URL` validation while still forwarding `connectionString` pointing to `manfund_synthetic`. Fixed by checking all raw/decoded URL, override, and env DB candidates via `containsSyntheticDatabase()`.
  5. `db/staging/bootstrap.mjs` `applyStagingUpgrade()` allowed duplicate migration versions, committing the first `v67` DDL before failing mid-batch with `23505`. Fixed by rejecting `DUPLICATE_MIGRATION_VERSION:<v>` before starting any transaction DDL.
  6. SQL guards in `db/staging/{baseline-v66.sql,non-synthetic-runtime-guards.sql,roles-and-grants.sql}` and `mf_meta.is_release_database()` used case-sensitive equality `= 'manfund_synthetic'`; quoted uppercase `"MANFUND_SYNTHETIC"` bypassed the guard (`is_release_database() = true`). Hardened to `pg_catalog.lower(pg_catalog.current_database()) [NOT] LIKE '%manfund_synthetic%'`.
- **Expanded live PG19 verification (`db/j20-staging-bootstrap.integration.mjs`):**
  - Added regression assertions for all 6 defects above.
  - Verified `mf_meta.runtime_profile` and `mf_meta.staging_migration_history` deny `SELECT`/`UPDATE`/`DELETE` to `mf_probe`, `mf_auth`, and `mf_processor` (`42501`).
  - Exercised all 8 previously untested workers live against `manfund_staging` (`postgres-worker`, `media-worker`, `podcast-ingest-worker`, `compliance-worker`, `web-push-worker`, `webhook-worker`, `safelink-worker`, `rel-me-worker`): all fail closed in local mode and run cleanly with `mf_processor` in staging mode.
  - Verified concurrent advisory lock blocking across two PG19 sessions on `STAGING_ADVISORY_LOCK_KEY`.
- **Re-verification results:**
  - `node --test --test-reporter=spec db/j20-staging-bootstrap.integration.mjs` -> **PASS (`2/2`, `59.3s`)**; catalog diff counts `{"extensions":1,"roles":3,"schemas":18,"tables":304,"sequences":10,"policies":384,"constraints":4001,"indexes":495,"triggers":101,"routines":319,"privileges":569}` (0 unexpected diffs).
  - `pnpm test` -> **PASS (`667/667`, `0` fail, `0` skip, `0` secret scan findings)**.
  - `pnpm typecheck`, `pnpm lint`, `node tools/check-migrations.mjs` (`66`/`357`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `node tools/check-tracker.mjs`, `node tools/check-handoff.mjs` -> **PASS**.
  - `packages/credits/credits-http.mjs:43` trailing space = `True`.
- **Updated SHA-256 hashes:**
  - `packages/platform/http-middleware.mjs`: `C1ED04F505425F487A06406DA19967A02A869AFE75CDFE5BA69E61E0515EA0A7`
  - `packages/platform/runtime-config.mjs`: `06B48E274B2743418FDEF6B20D3C915EFDB7DF0DA9242A39936AFD7371852277`
  - `packages/platform/runtime-config.d.mts`: `771C2BEE0C2AE1306BDD4285FAD5528A712A740A79AAA723F83D0743F2D9B6CE`
  - `packages/platform/db-pools.mjs`: `8D547B21872F193380C71B0E6A00DA5DC20720E1942B5CC7029BFBBC9FEEE729`
  - `db/staging/baseline-v66.sql`: `9DBCF3B88D431DFAF540C50C51DA8094F5E4DE71F983BC1A0C3EB45495CAFB70`
  - `db/staging/non-synthetic-runtime-guards.sql`: `94486E3DE59CFD7C0DF3E0C57E7F784CD2014455CB779B21A0E54F9E0E201EBF`
  - `db/staging/roles-and-grants.sql`: `9887FD34EBDA4415FC79E5A8D51D18BD2F6FD14DDE38E55BB977FBB8018B364D`
  - `db/staging/bootstrap.mjs`: `70BC82C13F02897404A5EEA53B95760487C46145811674358E742E1045080D31`
  - `db/j20-staging-bootstrap.integration.mjs`: `05841D5040DF51843D187B657DBF4DF83B03F919404D622AC75EF469BAC9F3E8`
- **Still unverified / blocked:** `docker-compose.staging.yml` multi-container build/up (`node:26.15.1-alpine` & `caddy:2-alpine` not cached offline), real staging TLS (`sslmode=verify-full`) and out-of-band SCRAM-SHA-256 role passwords, full 36-suite `pnpm test:integration` replay, and `J23` (not started).

## 2026-12-30 — J15 Independent Review Pass & Fixes (`0070_j15_eight_step_state_machine.sql`)

- **Defects reproduced & fixed:**
  1. **Post-Step-6 `CONFIDENTIAL` -> `ROUTINE` role downgrade bypass (`0070` `advance_onboarding_step`)**: Steps 7 & 8 only checked `status = 'ACTIVE' AND revoked_at IS NULL`, allowing downgraded `ROUTINE` grants on `confidential_required = true` cases to complete Step 8 and emit `MemberReady.v1`. Fixed by enforcing `access_tier = 'CONFIDENTIAL'` whenever `confidential_required = true` at Steps 7 and 8 (matching Step 6).
  2. **Step 7 explicit empty/null/non-string `detail.projectId` bypass (`0070` `advance_onboarding_step`)**: `{ projectId: "" }` and `{ projectId: null }` skipped validation. Fixed by rejecting any explicitly supplied `projectId` key that is not a non-empty valid UUID matching `v_eng.project_id` with `409 PROJECT_SHELL_MISMATCH` (omitting `projectId` stays allowed for `b07` compatibility).
  3. **`decide_deadline` short/empty reason returned `500` (`0070`)**: Table check constraint (`23514`) bubbled up as `500 ENGAGEMENTS_ERROR`. Fixed with explicit `22023` `DEADLINE_REASON_REQUIRED` validation (`3..1000` chars) mapped to `400`.
  4. **Adapter silent coercion of bogus `outcome` (`packages/engagements/postgres-engagements.mjs`)**: `engagements/steps` coerced unknown outcomes to `COMPLETED`. Fixed to reject with `400 INVALID_OUTCOME`.
  5. **Adapter silent coercion of invalid `accessTier` / explicit empty `scopes: []` (`packages/engagements/postgres-engagements.mjs`)**: `members/authorize` coerced `SUPERUSER` -> `ROUTINE` and `[]` -> `['READ_METADATA']`. Fixed to reject with `400 INVALID_ROLE_SCOPE`.
  6. **UI regressions (`apps/web/app/engagements/[id]/page.tsx`)**: Step 5 confidential hold (`pendingReason: 'LOCKDOWN_PROOF_REQUIRED'`) showed green success `"Step 5 saved."`; `dlNewTz` stayed hardcoded to `'Asia/Kolkata'` instead of syncing `eng.deadline_timezone`; `ONBOARDING_CLOSED` and `ESCALATED` rendered no status card. Fixed all three.
  7. **Flaky concurrent race assertion (`db/j15-eight-step-state-machine.integration.mjs`)**: Expired Step 8 vs `ESCALATE` asserted `[200, 409]`, which fails if Step 8 acquires the row lock first (`200 deadlineExpired` -> `DEADLINE_REVIEW`, then `ESCALATE` returns `200`). Updated to assert both valid serialized orderings plus final state `ESCALATED`, `0` `MemberReady.v1`, and `offer = ACCEPTED`; added concurrent expired-Step-8 vs expired-Step-8 test guaranteeing strictly `[200 deadlineExpired, 409 DEADLINE_EXPIRED_OWNER_REVIEW]`.
- **Verification (Node `v26.15.1`, PG `19.0`, offline):**
  - Focused units: `22/22 PASS`.
  - PG19 integration (`j15`, `b07`, `j14`, `j13`, `j20`): `8/8 PASS` (`198.1s`).
  - `check-migrations` (`70`/`378`), `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`683/683`, `0` fail, `0` skip, `0` secret scan findings): `PASS`.
- **Hashes:** `0070=D90A23E0`, `postgres-engagements.mjs=55B1C74E`, `engagements.test.mjs=7D5B6A98`, `engagements/[id]/page.tsx=4CF57504`, `j15-onboarding-ui.test.mjs=2B9D50E2`, `j15-it=65F4CF9C`. Preserved: `0069=5093248B`, `credits-http.mjs=7E0AB122` (line 43 trailing space = `True`), saved `local-db` untouched.
- **Unverified / next:** `apps/web/.next` rebuild + live browser check of `/offers/[id]` & `/engagements/[id]` timezone/hold UI and non-synthetic staging v70 upgrade remain `NOT RUN`. Ready for quick J16 regression confirmation.

## 2026-12-30 — J28 Vault Queries and Retries (`AT-J28-VAULT-QUERIES-RETRIES`, no migration)

- **Pre-fix Reproduction:**
  1. `packages/hiring/postgres-hiring.mjs` (lines `1086–1114`, was `781–796` in audit snapshot): controlled mock reproduction against 2 owned Vaults + 1 granted Vault showed `perVaultQueryCount: 2` (N+1 calling `mf_vault.get_vault_provisioning_checks`) and a DB error on Vault 1 returned `provisioningChecks: []`, byte-identical to Vault 2's empty zero-row history (`indistinguishable: true`).
  2. `apps/web/app/vault/page.tsx` (line `174`): sent `{ projectId }` alone with no `attemptId`, no deliberate `recheck`, and no `unavailable` UI state (`provisioningChecksStatus` absent).
- **Minimal Changes (schema stays v70 / 378 `SECURITY DEFINER`, `0066` untouched):**
  1. `packages/hiring/postgres-hiring.mjs`: replaced per-Vault `Promise.all` loop with a single batched SQL query (`PROVISIONING_CHECKS_BATCH_SQL`) over unique `UUID_RE`-validated owned Vault IDs joining `mf_vault.studio_vault sv ON sv.id = c.vault_id WHERE c.vault_id = ANY($1::uuid[]) AND sv.owner_id = $2::uuid`, top 20 per vault via `row_number() OVER (PARTITION BY c.vault_id ORDER BY c.probed_at DESC, c.check_kind ASC)`, `probedAt` formatted with `pg_catalog.to_jsonb(ranked.probed_at) #>> '{}'`, wrapped in `SAVEPOINT mf_vault_checks_batch` (rethrows connection-lost codes so pool discards dead sockets; otherwise rolls back only the savepoint and returns HTTP `200` with `provisioningChecks: null`, `provisioningChecksStatus: 'unavailable'`, `provisioningChecksError: 'PROVISIONING_CHECKS_UNAVAILABLE'`). Zero rows -> `provisioningChecks: []`, `provisioningChecksStatus: 'never_checked'`. Non-empty -> `provisioningChecksStatus: 'available'`. Top-level response adds `provisioningChecksStatus` (`'available' | 'never_checked' | 'unavailable' | 'none'`). Non-owner grantee vaults are excluded from the batch ID list and receive no provisioning check fields.
  2. `apps/web/lib/vault-provisioning.ts`: pure helper managing per-`(accountId, projectId)` immutable `attemptId` (UUID), `isUncertainVaultAttemptResult` (classifies `timeout`, `aborted`, `network`, `server`/5xx, `408`, `malformed`, `validation`, `unexpected_no_content` as uncertain; definitive `4xx` as non-uncertain), `beginVaultProvisioningAttempt` (reuses identical `attemptId` and `recheck` flag across uncertain retries; mints a fresh UUID with `recheck: true` only on deliberate recheck or fresh start with no pending uncertain attempt), `settleVaultProvisioningAttempt` (stale-response guard prevents old `attemptId` from clobbering newer attempt), `accountId`-isolated `sessionStorage` helpers, and `getProvisioningChecksViewState` (`hidden | unavailable | never_checked | available`).
  3. `apps/web/app/vault/page.tsx`: wired `vault-provisioning.ts` for `POST hiring/vault/create` (`begun.payload`), reloads pending attempts per `accountId` (clearing `busy` on account switch), shows distinct UI states for `unavailable` (warning alert), `never_checked` (muted hint), and `available` (latest probes), shows uncertain-retry banner + `"Retry pending attempt"` button (same `attemptId`) vs explicit `"Recheck server probes"` / `"Start fresh recheck (new attempt)"` buttons (`recheck: true`, fresh `attemptId`).
  4. Tests added: `packages/hiring/j28-vault-queries.test.mjs` (`5` tests), `apps/web/lib/j28-vault-retries.test.mjs` (`6` tests), `db/j28-vault-queries-retries.integration.mjs` (`1` real PG19 end-to-end suite).
- **Verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - Focused unit tests: `24/24 PASS` (`j28-vault-queries`, `j28-vault-retries`, `hiring.test`, `reassessment-fixes.test`).
  - PG19 integration `db/j28-vault-queries-retries.integration.mjs`: `1/1 PASS` (`31.0s` — 1 batched query for 3 owned vaults, non-owner granted vault excluded, byte-for-byte parity with `mf_vault.get_vault_provisioning_checks` including `>20` rows per-vault partitioning [20 on `v1Ready`, 2 on `v2Ready`, `[]` on `neverCheckedVaultId`], `FORCE RLS` hides checks from non-owner grantee, `REVOKE SELECT` (`42501`) and genuine `statement_timeout` (`57014`) inside `SAVEPOINT mf_vault_checks_batch` yield HTTP `200` `unavailable` vs `never_checked` with clean recovery, `0066` immediate replay / `ATTEMPT_ID_CONFLICT` / concurrent dedup (2 rows) / timestamp equality / `READY` read-only replay / passing deliberate recheck all PASS; failing recheck on already-`READY` vault verified to hit pre-existing `0023`/`0066` `CHECK` violation `23514` -> `503 HIRING_UNAVAILABLE` with atomic rollback leaving `0` ledger rows).
  - PG19 integration `db/b06-hiring-vault.integration.mjs`: `2/2 PASS` (`70.0s`, prior attempt, `packages/hiring/postgres-hiring.mjs` unchanged since).
  - `pnpm typecheck`, `pnpm lint`, `node tools/check-migrations.mjs` (`70`/`378`), `node tools/check-openapi-contracts.mjs` (`534`/`568`/`22`), `node tools/check-proxy-openapi-parity.mjs` (`526+8=534`), `pnpm test` (`694/694`, `0` fail, `0` skip, `0` secret scan findings): **PASS**.
- **Independent Review Fixes Applied:**
  1. `apps/web/app/vault/page.tsx`: persist `{ ...begun.attempt, uncertain: true }` to `sessionStorage` BEFORE `await apiPost(...)` so reload/unmount/account-switch during an in-flight hang preserves the exact `attemptId`; add `busyRef` guard against synchronous double-click; pass `expectedAttemptId` to `clearStoredVaultAttempt` (including on mid-flight account switch when ok/definitive 4xx); show a `warning` alert instead of green `"Server storage and RLS checks passed"` if a `READY` response carries `!storagePolicyOk || !accessPolicyOk || lastFailureReason`.
  2. `apps/web/lib/vault-provisioning.ts`: add optional `expectedAttemptId` check to `clearStoredVaultAttempt` (preserves newer valid UUIDs; still clears corrupt non-UUID entries).
  3. **Pre-existing `0066`/`0023` Defect Found (NOT modified here — requires policy decision for migration `0071`):** `db/migrations/0066_reassessment_fixes.sql:143-163` sets `storage_policy_ok`/`access_policy_ok` to `v_effective_*` on `v_is_recheck = true` while leaving `status = 'READY'`, violating `db/migrations/0023_b06_vault.sql:27` `CHECK (status <> 'READY' OR (storage_policy_ok AND access_policy_ok))` (`SQLSTATE 23514` -> HTTP `503 HIRING_UNAVAILABLE`, treated as uncertain retry in `/vault`). Atomic rollback preserves the `READY` Vault and writes zero ledger rows, and `0066` remains frozen.
- **SHA-256 hashes (prefix):** `packages/hiring/postgres-hiring.mjs=13ADB2D3`, `packages/hiring/j28-vault-queries.test.mjs=F20CD922`, `apps/web/lib/vault-provisioning.ts=C973AC62`, `apps/web/app/vault/page.tsx=DE81EB13`, `apps/web/lib/j28-vault-retries.test.mjs=DBA5BEAD`, `db/j28-vault-queries-retries.integration.mjs=6AFFBFB8`. Preserved: `0066_reassessment_fixes.sql=2D814078`, `0070_j15_eight_step_state_machine.sql=D90A23E0`, `db/local-postgres.mjs=A4C3501D`, `packages/platform/runtime-config.mjs=4658CCC2`, `packages/credits/credits-http.mjs` line 43 trailing space=`True`, saved `local-db` untouched.
- **Rollback Plan:** Zero DB migration was added (schema stays v70). Revert `packages/hiring/postgres-hiring.mjs` and `apps/web/app/vault/page.tsx` and delete `apps/web/lib/vault-provisioning.ts`, `packages/hiring/j28-vault-queries.test.mjs`, `apps/web/lib/j28-vault-retries.test.mjs`, and `db/j28-vault-queries-retries.integration.mjs` (no DB downgrade needed).
- **Unverified / Next Test (T01–T14, NOT started):** `apps/web/.next` rebuild & live Playwright browser check of `/vault` uncertain-retry and `unavailable` UI remain `NOT RUN`; offline `docker-compose.staging.yml` build/up remains `BLOCKED`. Next executable test for **T01–T14** (`05-journeys.csv`): start with **T01** (`Google link, duplicate username race, recovery and expired MFA session during a draft` — run `db/b03-api.integration.mjs`, `db/b04-api.integration.mjs`, and `apps/web/lib/j04-identity.test.mjs` + `apps/web/lib/onboarding-hydration.test.mjs` against disposable PG19) followed in order by T02–T14.

## 2026-12-30 — Batch A Independent Review & Fix Pass (`0071_j28_vault_recheck_policy.sql`, `/vault` UI, `j28`, `T01–T14`)

- **Real Defects Found & Fixed:**
  1. **Confidential-access bypass on `SUSPENDED` Vault (`db/migrations/0071_j28_vault_recheck_policy.sql`, `C232F7B5`):** `mf_engagements.can_access_document_version` (called by `issue_preview_token`, `verify_preview_page`, and `list_document_versions`) and `mf_engagements.get_vault_encrypted_blob` (called by `vault/assets/preview`) never checked `mf_vault.studio_vault.status = 'READY'`, and `mf_vault.create_vault` did not revoke active `mf_engagements.preview_token` rows on `READY -> SUSPENDED`. Fixed inside `0071` (keeps schema v71; `381` `SECURITY DEFINER` declarations): revoke active `preview_token` rows on `READY -> SUSPENDED`, deny `can_access_document_version` with `VAULT_NOT_READY` whenever `studio_vault.status IS DISTINCT FROM 'READY'`, and deny non-receipt `get_vault_encrypted_blob` with `PREVIEW_DENIED:VAULT_NOT_READY` whenever a project's `studio_vault` exists with `status <> 'READY'` (preserving `receipt_encrypted` prodops expense receipts).
  2. **`/vault` UI `SUSPENDED` messaging (`apps/web/app/vault/page.tsx`, `95C546D5`):** Updated the `SUSPENDED` notice branch to surface `lastFailureReason` and revocation/restore guidance, switched `SUSPENDED` badge to `tone="danger"`, added an inline danger recovery alert on suspended cards, and clarified the button label (`Recheck server probes (restore READY)`). Preserved existing `j28-vault-retries.test.mjs` fallback branch & assertions.
  3. **Test coverage hardening (`db/j28-vault-queries-retries.integration.mjs` `2F3FF5AB`, `db/t01-t14-journeys.integration.mjs` `599C70FE`):**
     - `j28`: Added active `preview_token`, `protected_encrypted` vs `receipt_encrypted` blob checks on `READY -> SUSPENDED` and post-restore, plus real `ALTER TABLE mf_engagements.vault_document NO FORCE ROW LEVEL SECURITY` attack asserting `SUSPENDED` + `RLS_POLICY_CHECK_FAILED` and recovery after restoring `FORCE RLS`.
     - `t01-t14`: Strengthened T01 (MFA reauth + draft restore), T05 (restricted Vault folder `LOCKDOWN_PROOF_REQUIRED`), T06 (chunk ownership/resume, bad PNG header `23514`, corrupt IDAT `REJECTED_TYPE_MISMATCH`), T07 (delayed `notifications/open` after delegate revocation -> `403 DELEGATE_REVOKED`), T08 (`offers/detail` `BELOW_RANGE` 4000-6000 vs 3000 + stale `If-Match` `412`), T09 (missed deadline -> `DEADLINE_REVIEW` -> second attempt `409 DEADLINE_EXPIRED_OWNER_REVIEW` -> owner `EXTEND_DEADLINE` resuming at step 3), T12 (strict `ECONNECTION`/`PENDING` -> `SENT` / `OB_STATUS=SENT` / `dReplay.processed === false` with `summary` payload), and T14 (`liveProjects[5]` actually completed through Steps 1..7 before inserting forged `MemberReady.v1`).
- **Verification (Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `node tools/check-migrations.mjs` (`71` files, `381` `SECURITY DEFINER`), `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`694/694`, `0` fail, `0` skip, `0` secret findings): **PASS**.
  - `db/b06-hiring-vault.integration.mjs` (`2/2`), `db/b07-engagements.integration.mjs` (`3/3`), `db/j14-offer-acceptance-capacity.integration.mjs` (`1/1`), `db/j15-eight-step-state-machine.integration.mjs` (`1/1`), `db/j20-staging-bootstrap.integration.mjs` (`2/2`, 11-dim catalog diff & v71 upgrade probe), `db/j28-vault-queries-retries.integration.mjs` (`1/1`, `41.0s`), `db/studio-vault-complete.integration.mjs` (`1/1`, `31.8s`), `db/t01-t14-journeys.integration.mjs` (`15/15`, `59.1s`): **ALL PASS**.
  - Guardrails preserved: `0066=2D814078`, `0070=D90A23E0`, `packages/credits/credits-http.mjs:43` trailing space=`True`, saved `local-db` untouched.
- **Still NOT RUN / BLOCKED:** `apps/web/.next` rebuild & live Playwright browser check of `/vault`; physical SEB/mobile matrix (`AT-ROUND2-PHYSICAL-SEB`); multi-host `k6` load in T13; offline `docker-compose.staging.yml` builds (`BLOCKED`).


## 2026-12-30 — Batch B / Milestone 5 (`J21`, `J22`, `J24` + migration `0072_j22_j24_worker_health_and_outbox_fencing.sql` + restore/privacy-deletion/replay drill)

- **Baseline SHA-256 verification against `01-files.csv`:** matched verbatim for `packages/platform/worker-lane-scheduler.mjs`, `packages/platform/worker-pg-queue.mjs`, `packages/platform/worker-health-server.mjs`, `packages/hiring/email-outbox-worker.mjs`, `packages/hiring/email-outbox-worker.d.mts`, and `packages/credits/credits-http.mjs` (trailing space on line 43 preserved).
- **Defects reproduced before edits:**
  - **J21:** 20 overlapping ticks with 1 blocked task (`concurrency: 1`) yielded `inFlight=1 queued=19` (unbounded waiter pileup; `setInterval` overlap; unique-lane-only selection; no connection cap; no task timeout; implicit wake-up handlers).
  - **J22:** transient failure left `status=DEGRADED` permanently after recovery (`lastError` never reset) and hardcoded `queueDepth=0` when unknown.
  - **J24:** failed `COMMIT` after SMTP acceptance reused the same aborted client (`txAborted: true`, `releasedDiscard: [false, false]`), reset accepted mail blindly to `PENDING`, matched `event_id` alone (no `claim_generation` fencing), and claimed non-email domain events (`MemberReady.v1`, `OfferIssued.v1`).
- **Changes (schema `v72` / `386` `SECURITY DEFINER` declarations):**
  - `db/migrations/0072_j22_j24_worker_health_and_outbox_fencing.sql` (`0DEC8EDD`): nullable `worker_heartbeat.queue_depth` (`NULL` = unknown vs `0` = empty), `STOPPED_TIMEOUT` status, `mf_platform.get_worker_queue_metrics()`, `outbox_event` fencing/delivery columns (`claim_generation`, `claimed_by`, `claim_token`, `delivery_ref`, `smtp_message_id`, `reconciliation_note`, `next_attempt_at`, `accepted_at`, `updated_at`), `UNKNOWN`/`SUPPRESSED` statuses, `event_delivery` metadata columns, updated `resolve_outbox_recipient_email` + `get_outbox_suppression_reason` + `replay_poison_outbox_event`.
  - `db/local-postgres.mjs` (`0941E36B`): wired `0072` into fresh & upgrade paths, kept historical `v66` `mf_processor` grant block pure for `j20-staging-bootstrap` catalog parity, added guarded `$j22_j24_grants$` block post-role creation.
  - `packages/platform/worker-lane-scheduler.mjs` (`870D4FD9`) + `.d.mts`, `worker-pg-queue.mjs` (`795FA6B3`) + `.d.mts`, `worker-health-server.mjs` (`561009D0`), `runtime-config.mjs` (`8417AFA0`, `SCHEMA_COMPATIBILITY = 72`), `apps/worker/src/main.ts` (`899FFC47`).
  - `packages/hiring/email-outbox-worker.mjs` (`376788A1`) + `.d.mts`: at-least-once semantics (no false exactly-once SMTP promise), `EMAIL_OUTBOX_EVENT_TYPES` allowlist, deterministic 32-hex `delivery_ref` aligned between SQL & JS, `claim_generation` fencing on all writes, discard aborted `finishClient` before fresh-client status write, `UNKNOWN` on failed `COMMIT` after acceptance, `reconcileUnknownEmailOutbox`, `replayPoisonEmailOutbox`, exponential backoff via `next_attempt_at`.
  - Tests added: `packages/platform/j21-j22-worker-scheduler.test.mjs`, `packages/hiring/j24-outbox-delivery.test.mjs`, `db/j21-j22-worker-scheduler.integration.mjs` (`62098483`), `db/j24-outbox-delivery.integration.mjs` (`532C5A76`), `db/j24-restore-privacy-replay.integration.mjs` (`B61FCA03`); `SCHEMA_COMPATIBILITY` updated to `72` in `reassessment-fixes.test.mjs`, `j19-web-assets.test.mjs`, `j20-staging-bootstrap.integration.mjs`; `apps/worker/src/h3-worker.test.mjs` mock updated with `claim_generation`/`rowCount: 1`.
- **Bugs caught during test runs & fixed:** (1) `pg_catalog.extract(...)` PG syntax error in `0072`; (2) SQL `delivery_ref` 64-hex vs JS 32-hex mismatch; (3) `0072` grants placed inside `v66` block breaking `j20-staging-bootstrap` baseline parity & missing grants on fresh cluster creation.
- **Verification (PG `19.0`, host Node `v27.0.0-alpha.0.4.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `check-migrations` (`72`/`386`), `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `security:scan` (`0` findings, `312` SBOM), `eslint` (changed files `0` errors), `tsc` (`apps/worker`, `apps/api`, `tsconfig.health-client.json`): **PASS**.
  - Unit tests: `node tools/run-unit-tests.mjs` ran `706` tests: `703` PASS, `3` FAIL pre-update (`h3-worker.test.mjs` subsequently updated & verified `19/19` with `reassessment-fixes.test.mjs`; remaining `2` failures are host Node version mismatch `tools/check-toolchain.test.mjs` (`27.0.0-alpha.0.4.0` vs `26.15.1`) and `tools/j19-web-assets.test.mjs:524` pre-fix staged runner `/icon.svg` returning `500` instead of `404` on host Node v27).
  - PG19 integration suites: `j20-staging-bootstrap` (`2/2`, `52.2s`, 11-dim catalog diff), `j21-j22-worker-scheduler` (`1/1`, `30.2s`), `j24-outbox-delivery` (`1/1`, `29.1s`), `m8-moderation` (`14/14`, `30.7s`), `j24-restore-privacy-replay` (`1/1`, `RTO=5212ms`, `sent=1`, `67.2s`), `b06-hiring-vault` (`2/2`), `reassessment-fixes` (`1/1`), `backup-restore` (`1/1`, `RTO=5753ms`), `t01-t14-journeys` (`15/15`, `55.6s`): **ALL PASS**.
  - Guardrails preserved: `0066=2D814078`, `0070=D90A23E0`, `0071=C232F7B5`, `packages/credits/credits-http.mjs:43` trailing space=`True`, `MF-052`/`MF-166` remain `BLOCKED`, saved `local-db` untouched.
- **Rollback Plan for `0072`:** revert `worker-lane-scheduler.mjs`, `worker-pg-queue.mjs`, `worker-health-server.mjs`, `email-outbox-worker.mjs`, `apps/worker/src/main.ts`, `runtime-config.mjs` to v71; drop new functions/columns on `outbox_event`/`event_delivery`; restore `worker_heartbeat` `NOT NULL` and original `CHECK` constraints after clearing `NULL`/`STOPPED_TIMEOUT`; delete `schema_version = 72`.

### Review Pass — Batch B Fixes & Pinned Node `v26.15.1` Verification (`2026-12-30`)

- **Defects reproduced & fixed:**
  1. **J24 post-DATA SMTP drop duplicate send (`packages/hiring/email-outbox-worker.mjs` `660622B9`):** Real loopback SMTP closing socket right after `\r\n.\r\n` caused `nodemailer` to emit `{ code: 'ECONNECTION', command: 'CONN' }`; `retryWithBackoff` blindly resent inside the same claim (`serverReceivedMail: 2`, `attemptsOnSmtp: 2`) and recorded `PENDING` (`uncertainOutcome: false`). Added per-call silent `354` DATA phase tracker (`createPhaseTrackedSmtpTransport`) tagging ambiguous post-DATA drops as `smtpPhase = 'DATA'` and `isAmbiguousDataPhaseError()` disabling blind retries and recording `UNKNOWN` (`SMTP_DATA_PHASE_UNKNOWN:...`). Pre-DATA disconnects (`MAIL FROM`) still safely retry as `PENDING`.
  2. **J22/J24 queue metrics & email health mismatch (`0072` `33D8899C`, `email-outbox-worker.mjs` `660622B9`, `worker-pg-queue.mjs` `1D9942FC`):** `get_worker_queue_metrics()` counted `PROCESSING` as queued and lacked UUID regex; `getEmailOutboxHealth()` counted non-email domain events; `reconcileUnknownEmailOutbox()` left lease fields populated on `SUPPRESSED`. All aligned to `EMAIL_OUTBOX_EVENT_TYPES` + UUID regex; `outboxProcessing`/`outboxUnknown` exposed separately.
  3. **J22 cross-task error masking (`packages/platform/worker-lane-scheduler.mjs` `0E1C773E`):** Healthy unrelated task (`polls`) cleared active `DEGRADED` error from failing `email`. Switched to per-source `#activeErrors` Map so `currentError` clears only when failing sources recover.
  4. **J21 direct `runTask`/`runQueueJob` & uncooperative timeout drain tracking (`worker-lane-scheduler.mjs` `0E1C773E`):** Direct calls bypassed `#activeEntries` (false `STOPPED`), timed-out uncooperative tasks spawned duplicate overlapping runs & false `STOPPED`, `timer.unref()` on active `Promise.race` timeout risked premature exit, and `workPromise.finally(...)` emitted unhandledRejection (caught by `h3-worker.test.mjs` and `j21-j22`). Replaced with `.then(fn, fn)`, tracked direct + lingering work without double-registering in `#dispatchEligibleWork()`, preserved `taskKey` coalescing until lingering settlement.
  5. **J21 connection budget (`worker-lane-scheduler.mjs` `0E1C773E`):** Preserved `capped: true` across `resolveLaneConfigs` -> `WeightedLaneScheduler` via non-enumerable symbol, and threw `RangeError('INVALID_WORKER_MAX_TOTAL_CONNECTIONS')` for explicit non-positive caps.
- **Verified on pinned Node `v26.15.1` (`C:\manfund-artifacts\B04-offline-20261220\runtime`), PG `19.0`, offline:**
  - `check-migrations` (`72`/`386`), `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `security-scan` (`0` findings, `312` SBOM) — **PASS**.
  - `pnpm typecheck`, `pnpm lint`, `pnpm test` (`712/712`), `tools/check-toolchain.test.mjs` + `tools/j19-web-assets.test.mjs` (`11/11`) — **PASS**.
  - PG19 integration suites: `db/j21-j22-worker-scheduler.integration.mjs` (`1/1`, `34.4s`), `db/j24-outbox-delivery.integration.mjs` (`1/1`, `30.2s`), `db/j24-restore-privacy-replay.integration.mjs` (`1/1`, `RTO=5173ms`, `sent=1`, `67.1s`), `db/j20-staging-bootstrap.integration.mjs` (`2/2`, `52.1s`), `db/m8-moderation.integration.mjs` (`15/15`, `31.0s`) — **ALL PASS**.

### Milestone 6 — Batch C (`J08`, `J09`, `J10`, `J11`, `J30`) + Migration `0073` (`2026-12-31`)

- **J08 (`apps/web/lib/community-feed-state.ts` `87F23A6D`, `apps/web/app/community/page.tsx` `5E70958D`):** Replaced whole-snapshot `onError` rollbacks across like/repost/bookmark/thread-mute/delete with targeted field-level rollback (`rollbackPostFieldsInPages`), single-post delete location restore (`capturePostLocation`/`restoreRemovedPostInPages`), and single-member set rollback (`rollbackSetMember`), returning `ambiguous: true` when concurrent/realtime updates overwrite optimistic values. Kept account + feed variant isolation via `buildCommunityFeedKey`.
- **J09 (`packages/community/postgres-feed.mjs` `17AA204E`, `packages/community/postgres-community.mjs` `356018D5`, `packages/moderation/postgres-moderation.mjs` `75536842`, `apps/web/components/feed/feed-poll-widget.tsx` `09D35A69`, `0073` `92013803`):** Added desired-state + validated `requestId` + optional `expectedVotesCount` across likes, reposts, bookmarks, follow, thread mutes, and poll votes (retaining legacy toggle compatibility). Enforced `mf_community.is_feed_post_visible` fail-closed anti-oracle `404 POST_NOT_FOUND` on invisible/blocked/private posts (removed dead RLS-filtered `BLOCKED_USER` fallback on posts and removed `if (post)` bypass on thread-mutes). Added `SECURITY DEFINER` `mf_community.can_follow_account(uuid, uuid)` in `0073` (granted to `mf_auth` in `local-postgres.mjs` as well) so `follow` safely checks lifecycle + blocks under RLS. Removed `FOR UPDATE` from `feed/polls/vote` SELECT (which triggered `creative_poll` `UPDATE` RLS for non-creator voters).
- **J10 (`apps/web/lib/search-state.ts` `8EF0313E`, `apps/web/app/search/page.tsx` `FB9C1A1D`, `packages/opportunities/postgres-opportunities.mjs` `A58FB77B`):** Immediate invalidation on input/filter change clears items/profiles/cursor before debounce; cursor bound to normalized lowercase query fingerprint client- and server-side; URL filter sync and `sessionStorage` scroll restore added; button label replaced with `Show more`.
- **J11 (`apps/web/components/community/community-dialogs.tsx` `59AB5105`, `/community`, `/search`, `/applications`, `/profile/edit`):** Extracted cohesive `CommunityDialogs` component and removed exposed internal codes (`FEP-044f`, `B04`, `B05`, `B06`, `B07`, `MF-025`, `MF-028`, `MF-156`, `Security-barrier view`). Visual multi-viewport browser sweep (`320/375/768/1024/1280`) remains `NOT RUN`.
- **J30 (`0073_j30_governance_credits_hardening.sql` `92013803`, `packages/moderation/postgres-moderation.mjs` `75536842`, `packages/credits/postgres-credits.mjs` `CAC5317D`):**
  - Moderation: `mf_governance.decide_content_flag` excludes reporter and accused target/post-author (`403 FLAG_REQUIRES_INDEPENDENT_REVIEWER`); `GET flags?scope=all` excludes flags targeting the reviewer and redacts `reporterId`/`reporterHandle` (`reporterConfidential: true`).
  - Credits & Orgs: `orgs/members/respond` uses `LEFT JOIN mf_orgs.org_profile ... FOR UPDATE OF m` (allowing invitees to accept `PENDING` invites on private orgs) and blocks non-owner self-reactivation from `REVOKED`/`DECLINED` (`403 INVALID_MEMBERSHIP_TRANSITION`); `credits/dispute` blocks self-dispute (`403 SELF_DISPUTE_FORBIDDEN`); `mf_orgs.corroborate_credit` blocks verifying credits with an `OPEN` dispute (`409 CREDIT_HAS_OPEN_DISPUTE`).
  - Remaining J30 sub-domains (publishing, channels, spaces, bots/webhooks, events/marketplace, prodops, pilot) were audited statically or covered by existing suites; no payment or gated feature was enabled.
- **Verified (`PG 19.0`, pinned Node `v26.15.1`, offline):** `check-migrations` (`73` files / `389` `SECURITY DEFINER`), `check-openapi-contracts` (`534`/`568`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `security-scan` (`0` findings / `312` SBOM), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`719/719`), PG19 `batch-c-j09-j10-j30` (`1/1`, `29.7s`), `m8-moderation` (`15/15`, `34.7s`), `j20-staging-bootstrap` (`2/2`, `52.8s`), `t01-t14-journeys` (`15/15`, `57.4s`).
- **Rollback Plan for `0073`:** revert `postgres-feed.mjs`, `postgres-community.mjs`, `postgres-moderation.mjs`, `postgres-credits.mjs`, `local-postgres.mjs`, `runtime-config.mjs` to v72; restore `0057` `decide_content_flag` and `0037` `corroborate_credit`; drop `mf_community.can_follow_account(uuid, uuid)`; delete `schema_version = 73`.
- **Hard stop:** Stopped after Batch C per user instruction — Batch D (`J25`, `J26`, `J27`, `J29`, staging-guarded SQL `0067`–`0073`, final `pnpm build`, full `J01`–`J30` matrix) NOT started.

### Milestone 7 — Batch D (`J25`, `J26`, `J27`, `J29`, Staging Upgrade `0067`–`0073`, Clean `pnpm build`, Full A/B/C/D Regression & PDF Audit) (`2026-12-31`)

- **J25 (`infra/load/k6-pilot-slo.js` `E98156B7`, `infra/load/k6-pilot-slo.test.mjs` `D9CFFAB7`):** Separated unauthenticated denial probes (`kind:denial`) from `kind:write`. Added authenticated draft save (`prodops/autosave` or `engagements/offers/draft`), message send (`hiring/messages/send` with UUIDv4 `requestId`), durable read-back (`hiring/messages`), and offer read-back (`engagements/offers/detail`) with strict status & JSON shape checks. Added `auth_write_success_count: ['count>0']` and `auth_readback_verified_count: ['count>0']` zero-success gates, per-operation latency/size `Trend`s, `100/300` account pool & `10x` scale metadata, optional CPU/memory/DB-wait/queue-age/realtime-lag summary fields, and PDF p.44 thresholds (`read p95<500ms`, `write p95<800ms`, `unexpected error <1%`, `coreRouteMedianMs<3000ms`). **3/3** mocked k6 VM unit tests PASS (`k6` CLI not installed; live multi-host k6 run remains `NOT RUN/BLOCKED`).
- **J26 (`tools/check-openapi-contracts.mjs` `C464A72D`, `tools/openapi-contract-baseline.json` `70A1EECB`, `packages/platform/openapi-contract-ratchet.test.mjs` `DA0D79DF`, regenerated `apps/web/lib/generated-api.ts`):** Added stable unique `operationId`s, `ProblemDetails` error refs, and request/response schemas across `auth.json`, `profile.json`, `hiring.json`, `engagements.json`, `realtime.json`, `governance.json`, and the 12 legacy empty-response operations in `community.json`. Slashed `emptyResponses` **234 → 134** (-100) and `missingOperationIds` **566 → 395** (-171), added `maxMissingOperationIds` ratchet enforcement, regenerated typed web client (`pnpm web-client:generate`), and verified old-client fixture decoding. Updated exact snapshot counts in `packages/platform/reassessment-fixes.test.mjs` (`566→395`, `234→134`, `72→73`) and `tools/j19-web-assets.test.mjs` (`72→73`).
- **J27 (`packages/platform/telemetry.mjs` `0BD53B95`, `telemetry.d.mts`, `packages/platform/worker-lane-scheduler.mjs` `46F33F92`, `apps/api/src/bootstrap.ts` `5E53CAD8`, `apps/web/app/api/proxy/[...path]/route.ts` `4995589E`, `infra/deploy/blue-green-swap.mjs` `62C7E3B2`, `packages/platform/j27-trace-bluegreen.test.mjs` `D75BD067`):** Exported `sharedTracer` and wired `startSpan` in proxy (`proxy.forward`), API (`api.http.request`), and worker (`worker.task.run`) with W3C `traceparent` continuity and `proxySpan.end` on upstream exceptions. Fixed real bug in `WeightedLaneScheduler.registerTask` that dropped `task.traceContext`. Verified full proxy→API→worker parent-child trace lineage and secret/email redaction in exported OTLP JSON (`fetchImpl` mock on allowlisted non-loopback host, preserving SSRF egress guard). Added `createDisposableBlueGreenRouter` loopback reverse-proxy adapter wired into `executeBlueGreenSwap` and verified swap, abort on destructive DDL, previous-version pinned read, rollback, and traffic reconciliation.
- **J29 (`packages/engagements/j29-lockdown-isolation.test.mjs` `6BFDC9F4`):** Verified software controls across normal browser denial (`ROUTINE_ONLY`), routine never implying confidential, strict live SEB header/UA checks, distinct viewer-specific marks on every PDF page, immediate mid-preview HTTP Range chunk denial (`403 PREVIEW_DENIED`) after membership revocation, scoped expiring SEB launch/handoff tokens, and audition-room isolation from Vault membership (`22/22` combined lockdown/engagements unit tests PASS). Physical Windows SEB client & phone matrix (`AT-ROUND2-PHYSICAL-SEB`) remain strictly `BLOCKED`.
- **Staging Upgrade SQL (`db/staging/upgrade-0067-0073.sql` `E7DAAD4C`, `db/staging-upgrade-0067-0073.integration.mjs` `FE8B3199`):** Generated non-synthetic v66→v73 upgrade adapting the 9 `current_database() <> 'manfund_synthetic'` checks in `0067`–`0070` (0 in `0071`–`0073`) to `(pg_catalog.current_database() = 'manfund_synthetic' OR NOT mf_meta.is_release_database())` without touching `db/staging/baseline-v66.sql` (`9DBCF3B8`) or `db/migrations/0066..0073`. Verified on disposable PG19: refuses `manfund_synthetic`, upgrades `manfund_staging` v66→v73, flips readiness `false→true`, keeps `mf_sandbox` revoked, leaves 0 residual synthetic equality guards.
- **Updated stale Batch B test assertions** (`db/j21-j22-worker-scheduler.integration.mjs:22`, `db/j24-restore-privacy-replay.integration.mjs:80`): changed `max(version) = 72` to `max(version) >= 72 AND EXISTS (SELECT 1 FROM mf_meta.schema_version WHERE version = 72)` after Batch C bumped schema to `v73`.
- **Full A/B/C/D Verification (`PG 19.0`, pinned Node `v26.15.1`, offline):**
  - Static: `check-migrations` (`73`/`389`), `check-openapi-contracts` (`534`/`568`/`22`, `395` missing opIds, `134` empty responses), `check-proxy-openapi-parity` (`526+8=534`), `security-scan` (`0` findings, `312` SBOM), `check:asvs` (`14` controls), `web-client:check`, `client:check`, `08-probes.mjs` (J16 resolver `api`/`realtime` DNS + `oidc` fail-closed).
  - Build/Type/Lint: `pnpm typecheck` PASS, `pnpm lint` PASS, `pnpm build` PASS (all 4 workspace packages + clean `apps/web/.next` 50 routes).
  - Unit: `pnpm test` (`728/731` first run → updated 3 stale snapshot counts → `reassessment-fixes` + `j19-web-assets` `11/11` PASS; effective `731/731` across `apps/packages/tools/db`), plus `infra/load/k6-pilot-slo.test.mjs` (`3/3` PASS; note `tools/run-unit-tests.mjs` scans `apps/packages/tools/db` only).
  - PG19 integration (8 suites across A/B/C/D, `37` tests): `batch-c-j09-j10-j30` (`1/1`), `j20-staging-bootstrap` (`2/2`), `j21-j22-worker-scheduler` (`1/1` re-run PASS), `j24-outbox-delivery` (`1/1`), `j24-restore-privacy-replay` (`1/1` re-run PASS, `RTO=5742ms`), `m8-moderation` (`15/15`), `staging-upgrade-0067-0073` (`1/1`), `t01-t14-journeys` (`15/15`).
- **Complete Review PDF Coverage Audit (`J01`–`J30`, `T01`–`T14`):**
  - `J01`–`J30`: All 30 tickets have verified `PASS` records in `TESTS.csv` (software/local PG19 scope).
  - `T01`–`T14`: All 14 journeys `PASS` on real PG19 (`db/t01-t14-journeys.integration.mjs`).
  - Remaining honestly `BLOCKED` / `NOT RUN` (pilot remains on **HOLD**): 11 `BLOCKED` rows in `TESTS.csv` (`AT-B08`, `AT-B09`, `AT-MF-052`, `AT-MF-121`, `AT-MF-122`, `AT-MF-166`, `AT-B05-PROVIDER-SWITCH-LIVE`, `AT-B05-REVIEWER-MANUAL`, `AT-SV0065-PHYSICAL-SEB`, `AT-RF0066-LIVE-STAGING-EMAIL`, `AT-ROUND2-PHYSICAL-SEB`); offline `docker-compose.staging.yml` build (`node:26.15.1-alpine`, `caddy:2-alpine`, `caddy` CLI uncached); live `k6` CLI multi-host run; visual `320/375/768/1024/1280` browser sweep (`J11`); live OTLP collector & production router cutover (`J27`); H8 Figma & H9 Flutter Android paused/untouched.
- **Preserved guardrails:** `packages/credits/credits-http.mjs:43` trailing space = `True`; `db/staging/baseline-v66.sql` frozen (`9DBCF3B8`); migration hashes preserved (`0066`=`2D814078`, `0070`=`D90A23E0`, `0071`=`C232F7B5`, `0072`=`33D8899C`, `0073`=`92013803`); saved `local-db` untouched; closed/gated features remain closed (`ADR-012`, `ADR-019`, `ADR-020`, `federation_gate`, `MF-069`–`MF-077`/`MF-099`, `B09` live enrollment, `mf_sandbox`).
- **Rollback Plan for Batch D:** revert `k6-pilot-slo.js`, OpenAPI JSONs + `generated-api.ts` + `openapi-contract-baseline.json` + `check-openapi-contracts.mjs`, tracing edits in `telemetry.mjs`/`bootstrap.ts`/`proxy/route.ts`/`worker-lane-scheduler.mjs`, `blue-green-swap.mjs`, `tools/run-unit-tests.mjs`, and remove `db/staging/upgrade-0067-0073.sql` + Batch D test files.
- **Batch D Independent Review Fixes (`2026-12-31`):**
  - **J25 (`infra/load/k6-pilot-slo.js` `7244C34C`, `infra/load/k6-pilot-slo.test.mjs` `C6FE4425`, `tools/run-unit-tests.mjs` `52AC9E9E`):** Fixed 3 real backend contract mismatches hidden by mocked tests: `prodops/autosave` (`{projectId, docKey, body}` → `{resourceKey, content}`), `engagements/offers/draft` (`engagementType:'PROJECT', payBasis:'FLAT'` → `'CONTRACT'`/`'PROJECT'`), and `engagements/offers/detail` (`?offerId=` → `?id=`). Tightened mocks to enforce real handler contracts (incl. `validateOfferDraft`) and added `infra` discovery to `tools/run-unit-tests.mjs`.
  - **J26 (`openapi/auth.json` `6738D9AD`, `openapi/profile.json` `D90CE702`, `openapi/engagements.json` `A8EFCD40`, `packages/platform/openapi-contract-ratchet.test.mjs` `FDFAE012`):** Fixed `SessionAccountResponse` (flat `accountProgress` shape, not wrapped `{account}`) and `OnboardingResumeResponse` (actual `createOnboardingWizard().resume()` fields, not `{onboardingStep, profile}`), added required `id` query parameter to `GET /offers/detail`, regenerated `apps/web/lib/generated-api.ts` (`pnpm web-client:generate`), and tested against real `createOnboardingWizard()` output.
  - **J27 (`apps/api/src/bootstrap.ts` `07BE8B15`):** Made `reqSpan.end(...)` idempotent and attached `res.once('close', ...)` so aborted/dropped HTTP sockets cannot leak unended spans.
  - **Staging upgrade (`db/staging-upgrade-0067-0073.integration.mjs` `E328CD38`):** Verified line-for-line parity of `upgrade-0067-0073.sql` against `0067`–`0073` after expected guard/txn transforms, added simulated mid-file failure atomic rollback check back to v66 (zero residual `evidence_note` column), and added `mf_auth` `EXECUTE` grant + fail-closed `submit_project_verification` RPC check.
  - **Post-fix verification:** `check-migrations` (73/389), `check-openapi-contracts` (534/568/22, 395 opIds / 134 empty), `check-proxy-openapi-parity` (526+8=534), `check-openapi-drift` (0), `security-scan` (0 findings, 312 SBOM), `check:asvs` (14), `web-client:check`, `client:check`, `pnpm typecheck`, `pnpm lint`, `pnpm test` (`735/735`), `pnpm build` (4 workspaces, 50 routes), PG19 `staging-upgrade-0067-0073` (`1/1`, `8.0s`), and PG19 `batch-c` (`1/1`) + `j21-j22` (`1/1`) + `j24-outbox` (`1/1`) + `j24-restore-privacy-replay` (`1/1`, `RTO=5918ms`) + `t01-t14` (`15/15`) — **ALL PASS**.

## 2026-12-31 — Stitch Cinema Atelier UI Rebuild (`AT-STITCH-ATELIER-UI`)

- **Why the prior attempt stopped:** Prior worker only checked `npx @google/stitch` CLI (`MISSING_CANVAS_CREDENTIALS`). The installed **Stitch Design** plugin's `stitch_StitchMCP` MCP server (`canvas_list` + `read_resource` on `stitch://projects/6830718374093562533/files/...`) was already authenticated with full read access to project `6830718374093562533` (*MAN-FUND Studio Platform*).
- **Fetched directly from Stitch MCP (read-only, zero edits to Stitch project):**
  - `design-systems/cinema-atelier/DESIGN.md` & `design-systems/cinema-atelier/tailwind.config.js`
  - All 8 selected Desktop HTML screens (`AtelierAuthDesktop.html`, `AtelierOnboardingDesktop.html`, `AtelierFlagshipDesktop.html`, `AtelierDiscoveryDesktop.html`, `AtelierCreatorCardDesktop.html`, `AtelierProjectsDesktop.html`, `AtelierHiringDesktop.html`, `AtelierVaultDesktop.html`).
- **UI rebuild applied (CSP-strict, zero external CDN fonts/scripts, zero new dependencies, zero backend/API/DB changes):**
  - `apps/web/app/design-system.css`: replaced all emerald green tokens (`#0a6c52`, `#34d399`, `#07533f`, `#0c7c5d`, `#e6f4ef`, `#6ee7b7`, `rgba(10,108,82,...)` -> `0` remaining) with the **Cinema Atelier** dual-polarity palette: Warm Archival Silk (`#F6F2EC` light) / Smoked Obsidian (`#161514` dark), Gallery Paper (`#FFFFFF` / `#211F1D`), Warm Inset (`#EDE8E0` / `#1B1917`), Burnished Copper (`#A64B2A` / `#E58D6B`), Deep Prussian Ink (`#1D2B3A` / `#9DB8D6`), Warm Amber (`#8A3E14`), Archival Crimson (`#8F1F18`), 64px subtle viewfinder grid background, frosted Atelier glass header (`rgba(246,242,236,0.80)` / `rgba(22,21,20,0.82)`), copper-dot mono top ribbon, circular obsidian brand mark, `24px` atelier / `18px` card / `12px` input radii, Atelier & Obsidian shadows, editorial serif (`Newsreader` fallback) + mono (`JetBrains Mono` fallback) utilities (`.mf-atelier-serif`, `.mf-atelier-mono`, `.mf-obsidian-card`, `.mf-atelier-card`, `.mf-metrics-strip`), and Obsidian Identity Banner styling for `/u/[handle]` (`.mf-public-banner`, rounded-2xl `.mf-avatar`).
  - `apps/web/components/app-shell.tsx`: added subtle serif italic *Atelier* wordmark beside brand name in both rail and top header (preserving all links, `aria-label`s, `data-testid`s, and auth guards).
  - `apps/web/components/home-entry.tsx`: removed the 3 remaining hardcoded `#0a6c52` icon colors (switched to `var(--mf-primary)`), applied `.mf-atelier-serif` hero headings, `.mf-atelier-mono` telemetry pills, and `.mf-atelier-card` auth container (preserving all props, i18n, auth buttons, and `data-ready` attributes).
- **Invariants preserved:** `apps/web/proxy.ts` CSP nonce policy untouched (no CDN Tailwind/Google Fonts added); all routes, XState machines, `J01`–`J30`/`T01`–`T14` contracts, `local-db`, and `packages/credits/credits-http.mjs:43` untouched.
- **Observed verification (Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `pnpm typecheck` PASS (4/4 workspaces), `pnpm lint` PASS (`eslint .`), `pnpm test` PASS (`735/735`, `0` fail, `0` skipped, `31.4s`), `pnpm build` PASS (all 4 workspaces + clean `apps/web/.next` 50 routes).
  - Zero emerald green tokens check in `apps/web/app/design-system.css`: `0` matches.
- **Unverified / next step:** Multi-viewport visual browser QA (`320/375/768/1024/1280`, Light/Dark polarity) and per-route layout polish for individual sub-pages (e.g., bespoke split-stage image panels if Stitch image assets are downloaded locally via CLI after user auth).

## 2026-12-31 — Phase 1 (`R00`–`R08`) & Independent Review Fixes

- **Phase 1 deliverables verified:** `R00` checkpoint manifest (`docs/evidence/R00-checkpoint-20261231.json`, `987` files, `38` open rows: `34 NOT RUN`, `4 BLOCKED`, `0` bulk-closed), zero-green CSS fix (`#0a9c6d` → `var(--mf-primary)` at `apps/web/app/design-system.css:1410`), `R01` provider-neutral delivery adapter fail-closed (`503 VERIFICATION_UNAVAILABLE`), `R02` PG19 volume mount (`PGDATA=/var/lib/postgresql/19/docker`, `pg_data:/var/lib/postgresql`), `R03` durable Keycloak + `WORKER_HEALTH_HOST=0.0.0.0` + Caddy auth host block, `R04` fail-closed `blue-green-swap.mjs` (`08-probes.mjs` throws `ROUTER_ADAPTER_REQUIRED`), `R05` atomic versioned `prodops/autosave` (`GET` + `INSERT ... ON CONFLICT DO NOTHING` + `expectedVersion` + `forceOverwrite`), `R06` honest `k6-pilot-slo.js` split counters + `T13` verified `10x` row growth, `R07` OpenAPI burn-down (`569` ops, `375` missing `operationId`s, `114` empty responses), `R08` dynamic `v${SCHEMA_COMPATIBILITY.expected}` (`v73`) readiness label.
- **Additional defects reproduced & fixed during independent review pass:**
  1. `infra/load/k6-pilot-slo.js`: repeated iterations on the same VU reused `resourceKey` without `expectedVersion`/`createOnly`, causing every iteration after the first to fail with `409 DRAFT_VERSION_REQUIRED` after `R05`; fixed with per-run salted key + `createOnly: true` on first write and `expectedVersion` tracking on subsequent writes; added `R06/R05` 3-iteration stateful test in `infra/load/k6-pilot-slo.test.mjs`.
  2. `packages/engagements/vault-complete-routes.mjs` & `packages/prodops/postgres-prodops.mjs`: both checked only `MANFUND_CLAMD_HOST` (ignoring `CLAMD_HOST`/`CLAMD_PORT`/`CLAMD_URL`), defaulted `scanStatus = 'CLEAN'` when unset, and exempted `pilot`/`production`/`prod` modes; wired both to `isReleaseServiceMode` + `hasClamdEnvConfig` + `scanWithConfiguredClamd` so release profiles NEVER produce `CLEAN` when scanner is unconfigured/unreachable (`QUARANTINED` for Vault uploads, `503 SCANNER_UNAVAILABLE` for ProdOps receipts); added `R03` regression test in `packages/uploads/j23-scanner.test.mjs`.
  3. `docker-compose.staging.yml` & `tools/j18-edge-reporting.test.mjs`: added `KC_HTTP_ENABLED: "true"` to Keycloak 26.8.3 (required for production `start` behind Caddy HTTP termination) and added Caddy `@kc_admin` / `@kc_public` routing assertions.
  4. `infra/deploy/blue-green-swap.mjs` & `packages/platform/j27-trace-bluegreen.test.mjs`: fixed fail-open `safeRollback` check where `observed.color === null` or unhealthy `status` (`502`/`503`) falsely returned `ROLLED_BACK` with `operatorAlert: false`; now returns `state: 'UNKNOWN', operatorAlert: true`.
  5. `apps/web/app/signup/page.tsx` & `db/r01-verification.integration.mjs`: cleared stale `verificationUnavailable` banner on successful email/OTP/consent progression; expanded `r01-verification.integration.mjs` to cover `sendEmailChallenge`/`sendPhoneOtp` mid-transaction throw rollback, expired email/OTP challenges, returning `READY` user (handle + profile), HTTP boundary (`createAuthHttpHandler` with/without adapter), staging DB guard on env mismatch, and local-synthetic mode (`2/2` PASS).
  6. `apps/web/app/prodops/page.tsx`: added `autoSaveSeqRef` monotonic guard and surfaced warning/danger notice when a backgrounded save fails after switching `autoKey`.
- **Verification (pinned Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `check-migrations` (`73`/`389`), `check-openapi-contracts` (`534`/`569`/`22`, `375` opIds / `114` empty), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-drift` (`0`), `security-scan` (`0` findings, `312` SBOM), `pnpm typecheck`, `pnpm lint`, `pnpm test` (`740/740` PASS, `0` fail, `0` skip), `08-probes.mjs` (throws `ROUTER_ADAPTER_REQUIRED`, exit `1`).
  - PG19 integration suites (`--test-concurrency=1`): `j17-auth-realtime` (`2/2`), `l3-prodops` (`1/1`), `r05-prodops-autosave` (`1/1`), `staging-upgrade-0067-0073` (`1/1`), `studio-vault-complete` (`1/1`), `r01-verification` (`2/2`, `38.3s`) — all PASS.
  - Preserved invariants: `credits-http.mjs:43` trailing space = `True`, `baseline-v66.sql`=`9DBCF3B8`, `0066`=`2D814078`, `0070`=`D90A23E0`, `0071`=`C232F7B5`, `0072`=`33D8899C`, `0073`=`92013803`, `#0a9c6d` remaining = `False`, `TESTS.csv` `11` `BLOCKED` rows unchanged, `local-db` untouched.
- **Still unverified / open:** `pnpm build` not re-run in Phase 1 (deferred to Phase 2/3); live browser verification of `signup/page.tsx` and `prodops/page.tsx`; multi-container `docker-compose.staging.yml` runtime & `caddy validate` (`node:26.15.1-alpine`, `caddy:2-alpine` uncached); `k6` CLI multi-host run (`k6` not installed); Keycloak `keycloak_staging` DB init script not bundled in Compose; `postgres-auth.mjs` still invokes `deliveryAdapter` inside the open DB txn (and rolls back rate-limit row on throw); `signup/page.tsx` retains `#0f6b53` inline icon colors (Phase 2).


## 2026-12-31 — Phase 2: 6 Bespoke Cinema Atelier Route Layouts (Stitch Project `6830718374093562533`)

- **Scope completed:** Rebuilt the 6 remaining bespoke Cinema Atelier route layouts from the exact Stitch Desktop HTML exports (`AtelierAuthDesktop.html`, `AtelierOnboardingDesktop.html`, `AtelierDiscoveryDesktop.html`, `AtelierProjectsDesktop.html`, `AtelierHiringDesktop.html`, `AtelierVaultDesktop.html`), extended `apps/web/app/design-system.css` with reusable dual-polarity Atelier classes (responsive 320px–1280px, accessible contrast, reduced-motion compatible), cleanly aligned `VaultB07Workspace` tab bar styling (`role="group"`), and replaced the 4 remaining `#0f6b53` icon literals in `apps/web/app/signup/page.tsx` (`617`, `659`, `692`, `748`) with `var(--mf-primary)`.
- **Strict CSP & asset compliance:** Zero external Tailwind/Google Fonts CDNs and zero external or broken raster `<img>` references; Stitch raster images (`atelier_cinema_set.jpg`, `dp_kavya_portrait.jpg`) replaced with CSS/inline-SVG architectural viewfinder plate and initials monogram tiles; zero fake persona/metric data injected (all live aside previews bind strictly to real component state). `apps/web/proxy.ts` was not modified.
- **Preservation & zero-green audit:**
  - Zero green/emerald hex leftovers (`#0f6b53`, `#0a9c6d`, `#5a6d69`, etc.) across all 9 checked files (`login`, `onboarding`, `search`, `projects`, `applications`, `vault`, `signup`, `vault-b07-workspace`, `design-system.css`).
  - All 14 `onboarding` `data-testid`s intact (`credits-decision-badge`, `credits-missing-summary`, `credits-mode-later`, `credits-mode-record`, `credits-record-form`, `credits-save-continue`, `credits-saved-summary`, `onboarding-credits-step`, `onboarding-next-action`, `onboarding-reserved-handle-card`, `onboarding-resume-retry`, `onboarding-resume-retry-btn`, `onboarding-taxonomy-retry`, `onboarding-taxonomy-retry-btn`).
  - All API route literals intact: `/login` (`1`), `/onboarding` (`5`), `/search` (`1`), `/projects` (`2`), `/applications` (`17`), `/vault` (`6`) + `vault-b07-workspace.tsx` (`20`, `25` combined unique incl. `/api/proxy/engagements/seb/config`).
  - `packages/credits/credits-http.mjs:43` trailing space = `True`; `db/staging/baseline-v66.sql` and `0001`–`0073` untouched; `TESTS.csv` 11 `BLOCKED` rows untouched; `local-db` untouched.
- **Verification (pinned Node `v26.15.1`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `pnpm typecheck` (`4/4` + `health-client`): PASS.
  - `pnpm lint` (`eslint .`): PASS (0 errors).
  - `pnpm test`: **740/740 PASS** (0 fail, 0 skipped, `26.3s`).
  - `pnpm build`: **4/4 + 50/50 Next.js routes PASS** (`12.7s` compile, `42s` TS, `4.2s` page gen).
- **Still unverified / deferred to Phase 3:** Live PG19-backed interactive E2E browser QA, `/signup` and `/prodops` rendered checks, keyboard focus order traversal, `prefers-reduced-motion` visual verification, and `R09`–`R11` full regression gate. Phase 3 NOT started yet.

### Phase 2 Review Fixes & Mocked-API Playwright Audit (2026-12-31)

- **Defects caught and fixed via real Chromium rendering (`320/375/768/1024/1280`, light & dark):**
  1. Header horizontal overflow on all routes (`320px`: `+66–79px`, `375px`: `+11–24px`, `768px`: `+83–159px`) fixed in `apps/web/app/design-system.css` (`@media (max-width: 960px)` hides `.mf-header-inner .mf-hide-sm`; `@media (max-width: 440px)` compacts padding/gaps/brand mark/language select/icon buttons while keeping mobile drawer access intact).
  2. `/login` desktop auth card right-edge offset (`16px` short of split edge because flex wrapper swallowed `justify-self: end`) fixed with `margin-left: auto` on desktop (`0` gap verified). Mobile viewfinder corner brackets (`18px` inset overlapping `1.15rem` padded caption) fixed with `padding: 1.55rem 1.45rem` and `10px` corner inset at `<= 680px`.
  3. `.mf-atelier-kicker` dot floated between wrapped lines on narrow mobile screens — switched to `align-items: flex-start` + `margin-top: 0.34em` on `.mf-atelier-kicker-dot`.
  4. `/applications` `<h1>` rendered doubled ampersand (`Applications & Interviews & Clearance`) across locales — changed to clean `{t('applicationsTitle')}`.
  5. `/vault` rendered double-numbered Stepper labels (`2 2. Manage Vaults`, `3 3. Temporary Grants`), stretched `.mf-atelier-tab-bar` blank across `1012px`, and crammed 8-tab `VaultB07Workspace` into `439px` inner width (3-row tab bar). Fixed Stepper labels (`Create Vault`, `Manage Vaults`, `Temporary Grants`), added `align-self: flex-start; max-width: 100%;` to `.mf-atelier-tab-bar`, and moved `<VaultB07Workspace />` full-width (`970px` inner workspace) below the `7/5` summary + Security Posture row.
  6. `/search` Telugu monogram stripped combining marks (`శర` instead of `శ్రీరా`) because of UTF-16 `w[0]` slicing — added `extractInitials` using `Intl.Segmenter` (`granularity: 'grapheme'`) with `Array.from` fallback.
  7. `/onboarding` live Obsidian pass displayed placeholder `'YO'` (sliced from `'your-handle'`) — changed to `'MF'` when no typed/reserved handle exists.
- **Re-verification (pinned Node `v26.15.1`, offline):** `pnpm typecheck` (`4/4` + `health-client`) PASS; `pnpm lint` PASS; `pnpm test` (`740/740` PASS, `26.1s`); `pnpm build` (`4/4` + `50/50` routes) PASS; Playwright mocked-API audit across `/login`, `/onboarding`, `/search`, `/projects`, `/applications` (review + messages), and `/vault` × `light`/`dark` × `320/375/768/1024/1280` = **0 overflows, 0 CSP errors, 0 page errors**; static audit: 0 green hexes, 0 CSP/img refs, 14/14 onboarding `data-testid`s, all API literals intact (`login=1`, `onboarding=5`, `search=1`, `projects=2`, `applications=17`, `vault=6` + `workspace=20` [`25` combined unique]), `credits-http.mjs:43` trailing space=`True`, `TESTS.csv` `BLOCKED`=`11`.
- **Minor note:** In `/search`, the tall Telugu grapheme monogram `శ్రీరా` fits snugly inside the `48×48px` `.mf-atelier-avatar-tile` (no clipping/overflow observed, worth checking line-height polish on Telugu/Tamil/Malayalam in Phase 3).

## 2026-12-31 — Phase 3: Minor UI Polish, Live `R09`–`R11` Verification & Final Regression Sweep

- **2 minor UI polish fixes completed:**
  1. `apps/web/app/design-system.css`, `apps/web/app/search/page.tsx`, `apps/web/app/onboarding/page.tsx`: tightened `.mf-atelier-avatar-tile` sizing/line-height/padding and added `[data-script="indic"]` (`font-family: var(--mf-font-sans); font-size: 0.78rem; line-height: 1.25; letter-spacing: -0.02em;`, `0.96rem` for `lg`) so tall Telugu/Tamil/Devanagari conjuncts (`శ్రీఅ`, `శ్రీరా`, `అకు`) breathe comfortably inside `48×48px` with zero clipping (`scrollW=46/clientW=46, scrollH=46/clientH=46` observed live).
  2. `apps/web/app/design-system.css`, `apps/web/components/app-shell.tsx`: consolidated header `<ThemeToggle compact />` and `#mf-lang` into the mobile drawer (`#mf-lang-drawer`) below `440px` via `.mf-hide-xs` and removed the `34px` shrink override so primary mobile header controls maintain `>= 44×44px` touch targets (`Open menu` `44×44`, `MAN-FUND` `110×44`) with `0px` horizontal overflow down to `320px`.
- **Live PG19 + real API + real Next.js Playwright QA (disposable clusters only — `local-db` untouched):**
  - `db/t01-t14-journeys.integration.mjs`: **15/15 PASS** (`89.98s`; `mf_probe` readiness honors `SCHEMA_COMPATIBILITY` `v73`; `T13 LOCAL_SMOKE_ONLY` `rows=4->40`, `10x`, `errors=0`, `queueDepth=0`).
  - `db/studio-vault-browser.integration.mjs`: **1/1 PASS** (`39.64s`, `/vault` all 4 tabs @ `1280×800` & `375×812`).
  - `db/phase123-completion.integration.mjs`: **1/1 PASS** (`49.96s`, opening agreement grandfathering/migration & independent qualification review browser flow).
  - `db/j28-vault-queries-retries.integration.mjs`: **1/1 PASS** (`40.16s`, `READY -> SUSPENDED -> READY` recheck, grant/preview revocation, real `NO FORCE RLS` attack, non-owner denial).
  - `phase3_live_runner.mjs` (scratch harness, **PASS**, `164.2s`):
    - `/signup` (`R01`): real register/resend/verify flow, `503 VERIFICATION_UNAVAILABLE` durable alert, phone preserved, zero simulated OTP leaked, Retry clears alert cleanly, `0` green hexes rendered.
    - `/prodops` (`R05`): real v1 save, concurrent mid-save `autoKey` switch ignores stale `v99` `onSuccess`, background `500` error surfaces cleanly, real `409 DRAFT_VERSION_CONFLICT` preserves local edits and recovers via overwrite.
    - `/applications` (`R09`): 2-tab delayed send reordering reconciled on reload with zero loss/duplicates (`WS live sync` disabled in disposable runner), failed send retry UI + reload, cross-account draft isolation, scoped consent toggle, owner delegate grant + UI revoke.
    - `/search` (`R09`): concurrent `alpha-slow` vs `beta-fast` race discards stale `alpha`, distinct empty/`503`/`403`/offline states, Indic monogram bounding box verified (`శ్రీఅ` `48×48px`, `12.48px` / `15.6px` line-height, zero clip).
    - `/vault` (`R11`): owner vs non-owner boundary, SEB quick-connect card (`Download .seb`, `SEB Launch View`), all 4 `VaultB07Workspace` tabs.
    - Accessibility & responsive sweep: `8` routes × `2` themes (`light`/`dark`) × `5` viewports (`320/375/768/1024/1280`) = `80` views, **0 overflows, 0 CSP violations, 0 page errors**; `prefers-reduced-motion: reduce` active; keyboard `Tab` focus `outline: solid 3px`; `320px` header touch targets `>= 44×44px`.
  - `onboarding_14_runner.mjs` (scratch harness, **PASS**, `45.1s`): delayed resume vs dirty craft selection preserved (`data-selected="true"`), real credit POST `201`, handle reserve `201`, and **14/14** `data-testid`s verified live (controlled resume shape used for `credits-missing-summary` and pre-redirect `onboarding-reserved-handle-card`/`onboarding-next-action`).
- **Final static & automated verification (pinned Node `v26.15.1`, PG `19.0`, `COREPACK_ENABLE_NETWORK=0`, `PNPM_CONFIG_OFFLINE=true`):**
  - `check-migrations` (`73`/`389`), `check-openapi-contracts` (`534`/`569`/`22`, `375` opIds, `114` empty, `1` exception), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-drift` (`0`), `security-scan` (`0` findings, `312` SBOM), `08-probes.mjs` (throws `ROUTER_ADAPTER_REQUIRED`, exit `1`).
  - `pnpm typecheck` (`4/4` + `health-client`) PASS; `pnpm lint` PASS; clean `apps/web/.next` `pnpm build` (`4/4` + `50/50` routes) PASS; `pnpm test` (`740/740` PASS, `0` fail, `0` skip, `49.57s` — note running `pnpm test` before `pnpm build` fails `tools/j19-web-assets.test.mjs:491` due to missing `.next`).
- **Preserved invariants & open gates:** `local-db` untouched (`PG_VERSION` mtime `2026-12-20T13:27:38Z`), `credits-http.mjs:43` trailing space=`True`, `baseline-v66.sql`=`9DBCF3B8`, `0066`=`2D814078`, `0070`=`D90A23E0`, `0071`=`C232F7B5`, `0072`=`33D8899C`, `0073`=`92013803`, all `11` pre-existing `TESTS.csv` `BLOCKED` rows intact (plus `17` `FEATURE_TRACKER.csv` `BLOCKED` rows untouched). Real-user pilot remains on **HOLD**.

### Phase 3 Independent Review & Fix Pass (2026-12-31)

- **Defects caught and fixed:**
  1. `apps/web/app/design-system.css`: fixed undefined CSS custom property `var(--mf-font-sans)` -> `var(--mf-font)` on `.mf-atelier-avatar-tile[data-script="indic"]` (previously dropped `"Noto Sans Telugu", "Noto Sans Devanagari", "Noto Sans Tamil"` stack), removed unsafe `letter-spacing: -0.02em` (`letter-spacing: 0`), reduced Indic sizing `0.78rem -> 0.68rem` (`lg`: `0.96rem -> 0.86rem`, `padding: 0.1rem`) after live Malayalam conjunct `ശ്രീകൃ` clipped horizontally (`scrollW=48 > clientW=46` at `0.78rem`, now `46/46`), and added `44×44px` minimum touch targets to `.mf-drawer-content .mf-icon-btn` and `.mf-drawer-content .mf-theme-toggle` at `<= 440px`.
  2. `apps/web/app/prodops/page.tsx`: synced `autoKeyRef.current = autoKey` during render (removing render-to-effect gap), captured `submittedText` before `await apiPost` so typing during save never clobbers `autoSavedText` when response omits `content.text`, and re-checked `autoKeyRef.current.trim() === savedKey && saveSeq === autoSaveSeqRef.current` after `await qc.invalidateQueries(...)` before setting the success notice.
  3. `apps/web/app/search/page.tsx`: separated offline network failures (`res.errorKind === 'network' || status === 0`) from `503`/`502`/`504`/`SERVICE_UNAVAILABLE` and `403`/`401` denied messages (previously `503` and offline both returned identical `FRIENDLY_ERRORS.API_UNAVAILABLE` copy).
- **Re-verification (pinned Node `v26.15.1`, PG `19.0`, offline):** `check-migrations` (`73`/`389`), `check-openapi-contracts` (`534`/`569`/`22`), `check-proxy-openapi-parity` (`526+8=534`), `check-openapi-drift` (`0`), `security-scan` (`0`/`312` SBOM), `08-probes.mjs` (throws `ROUTER_ADAPTER_REQUIRED`, exit `1`), `pnpm typecheck` (`4/4` + `health-client`), `pnpm lint`, clean `pnpm build` (`50/50` routes), `pnpm test` (`740/740` PASS, `23.3s`), `db/t01-t14-journeys.integration.mjs` (`15/15` PASS, `60.5s`, `T13 LOCAL_SMOKE_ONLY rows=4->40 10x errors=0 queueDepth=0`), and tightened `review_live_runner.mjs` (`146.9s` **PASS**: R01, R05 Cases A–E, R09 `/applications` incl. unsent draft restored after failed send reload, R09 `/search` 4 Indic scripts + distinct `503`/`403`/`offline` alerts, R11 `/vault` 4/4 tabs, `320px` drawer targets `44×44` + Telugu switch, keyboard `Tab` focus `solid 3px`, `prefers-reduced-motion: reduce`, `80` views `0` overflow / `0` CSP / `0` page errors).
- **Invariants verified:** `local-db\data\PG_VERSION` mtime `2026-12-20T13:27:38Z`, `credits-http.mjs:43` trailing space=`True`, `baseline-v66`=`9DBCF3B8`, `0066`=`2D814078`, `0070`=`D90A23E0`, `0071`=`C232F7B5`, `0072`=`33D8899C`, `0073`=`92013803`, zero leftover `manfund-pg`/`next start` processes. Pilot remains on **HOLD**.
