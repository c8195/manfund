# Recovery checkpoint on fe25faf working tree

The historical proposed remediation order below is superseded. Slice `0027_b06_hardening.sql` (2026-12-21T03:47Z) verified interview overlap/immutability/planVersion concurrency and expanded the auth matrix (56 tables, 432 columns, 16 definers, 0 exceptions; Docker `postgres:19` `0001`–`0027` PASS). DEF-001/002/003/008–013 have local regression evidence in db/b05-opportunities.integration.mjs, including revoked review MFA, version checks, tamper denial, task ownership, duplicate submit and appeal assignment. DEF-006 repeated at two widths. DEF-007 stage and correlation cases exercised, production key custody untested. DEF-014 runner renamed and DEF-015 service removed in source. DEF-004 global timed pool remains a local decision only. DEF-005 tracker accuracy synced through `0027`; see `TESTS.csv` (honest `NOT RUN`/`BLOCKED` retained for incomplete full scenarios). No inference of full ASVS compliance.

| ID | Risk | Observation and disposition | Evidence or next test |
|---|---|---|---|
| REC-01 | P1 | Logout retained in-flight transaction. Malformed expiry and coerced timestamps passed. Cleared cookie, stricter claims and authorized-party checks. | oidc-flow and reviewer-mfa |
| REC-02 | P0 | Non-ready Vault grant returned 201. Retry never progressed. Fixed grant guard, retry and suspension revocation in 0024. | b06-hiring-vault |
| REC-03 | P1 | Scheduling ignored shortlist and accepted past dates. UI fabricated tomorrow. Explicit local date, private outcome projection and stage check added. | multi-account and b06-hiring-vault |
| REC-04 | P1 | Duplicate message and notification possible on retry. Optional UUID bound to sender, application and text. UI reuses it while unchanged. | concurrent retry, conflict and outsider tests |
| REC-05 | P0 | Self-declared eligibility returned 201. Require identity and database evidence. No reusable pass issuer available. | no proof 403, pending assessment 201 |
| REC-06 | P0 | Direct restricted-role applicant update could shortlist itself. Migration 0025 limits changed fields and stages and binds interview and message parties. | direct update now 42501 |
| REC-07 | P1 | Login lost intended screen. Signed allowlisted read-only resume for ready sessions. | OIDC suite |
| REC-08 | P1 verified local | `0027` + `0028_b06_delegation_outbox.sql` add `project_delegate` (`COORDINATOR`), `interviewer_availability` weekly windows (Cal.com pattern), advisory-lock + `tstzrange` overlap guard (`23P01`), append-only revision ledger (`42501`), server-owned `plan_version = 1`, dual-coordinator race (`201`/`409`), immediate revoke (`404` under RLS), and `/applications` UI controls. | b06-hiring-vault (`0028` test) & docker-parity `0001`–`0028` |
| REC-09 | P1 verified local | `0028` adds `INBOX_RESPONDER` delegates, live permission recheck on `hiring/notifications/open` (`403 DELEGATE_REVOKED` immediately after revoke), and durable email outbox reusing `mf_platform.outbox_event` + `event_delivery` + `nodemailer@^10.6.7` in `apps/worker` (`FOR UPDATE SKIP LOCKED`, dead-port outage → recovery delivers exact `1` email, replay deduplicates). Local `manfund-keycloak` SMTP wired to `manfund-mailpit` (`1025`). | b06-hiring-vault (`0028` test) & email-outbox-worker.test.mjs |
| REC-10 | P1 open | Session-only elevation does not prove approved confidential client or operation-specific authorization. | MF-122 requires design review |
| REC-11 | P1 open | Vault policy booleans are local assertions. No infrastructure attestation, external compensation or production storage demonstrated. | MF-119 failure injection |
| REC-12 | P1 partial | `20/30` scoped `AUTH-*` checks PASS across real isolated Keycloak `26.8.3` + Mailpit + Chromium (`db/auth-matrix.integration.mjs` + `db/auth-lifecycle.integration.mjs`: `003/006/007/008/010/013/014/015/016/017/018/019/020/021/024/025/026/027/028/030`). Native recovery codes enabled on local `manfund` realm. **Open:** automated recovery-code use/reuse (`011/012`), live Google linking (`029`), live expired TOTP prompt (`009`), provider-side TOTP removal automation. | Remaining 10 AUTH matrix rows |
| REC-13 | P1 partial | `0028` revokes direct `SELECT` on `mf_hiring.application` (`internal_notes`, `advisory_suggestion`) from `mf_auth` (`42501` verified in PG 19 & Docker `postgres:19`) and adds least-privilege `mf_hiring.decide_application(...)` RPC. **Open:** legacy evidence provenance & broader read-audit before production. | Provenance review before deployment |
| REC-14 | P2 verified local | `0028` adds keyset cursor indexes + opaque `cursor` pagination on `hiring/messages` and `hiring/notifications`, separate `created_at`/`delivered_at`/`read_at` timestamps (`hiring/messages/read`), optimistic `temp_id` send + `"Failed · Retry"` reusing UUID `requestId`, and cross-tab `localStorage` draft conflict warning in `/applications`. | b06-hiring-vault (`0028` test) & email-outbox-worker.test.mjs |

---

# MAN-FUND Defect Register (`B01`–`B05` Audit & Remediation @ `fc953b2-wt-hardening`)

**Last Updated:** `2026-12-20T12:29:30Z` · **Evidence:** `docs/evidence/B05-hardening.json`, `docs/evidence/B02-docker-parity.json`  
**Note:** `VERIFIED` means demonstrated locally via executed PostgreSQL 19, Docker `postgres:19`, and/or Playwright Chromium tests on synthetic fixtures. Human review gates remain required before production deployment or `B06`.

## Status Snapshot After Remediation Cycle 1

| ID | Sev | Status | Fix / Verification Summary |
|---|---|---|---|
| **DEF-001** | P0 | **VERIFIED** | `db/migrations/0020_audit_hardening.sql` adds `AND m.revoked_at IS NULL` to `review_badge`, `b04_admin`, and `b05_admin`. Verified `403` after revoking MFA assertion in `AT-B05-PG` + Docker `0001`–`0020` replay. |
| **DEF-002** | P0 | **VERIFIED** | `0020_audit_hardening.sql` requires integer `expectedVersion` (`400` missing, `409 REVISION_CONFLICT` stale) on `b05_admin` project review; `apps/web/app/admin/review/page.tsx` sends `project.version`. Red (`200 !== 400`) → green (`AT-B05-PG` + `.\tools\test-reviews.ps1` `1280/375`). |
| **DEF-008** | P0 | **VERIFIED** | `packages/opportunities/postgres-opportunities.mjs` checks `applicant_id === id` (`403 SELF_EVALUATION_DENIED`) and `task_owner_id !== id` (`403 FORBIDDEN`) before locking `FOR UPDATE`. Verified in `AT-B05-PG`. |
| **DEF-003** | P1 | **VERIFIED** | `0020_audit_hardening.sql` splits `attempt_owner` (`FOR ALL`) into `attempt_select`, `attempt_insert`, and `attempt_evaluate_update` + `attempt_immutable_guard` trigger (`42501`). Verified owner tamper blocked (`42501`) and applicant direct score update `0` rows in `AT-B05-PG`. |
| **DEF-009** | P1 | **VERIFIED** | `assessments/tasks` verifies `opportunity.owner_id = id` (`404 OPPORTUNITY_NOT_FOUND`). Verified in `AT-B05-PG`. |
| **DEF-010** | P1 | **VERIFIED** | `assessments/room-invite` verifies `assessment_task.owner_id = id` (`404 TASK_NOT_FOUND`). Verified in `AT-B05-PG`. |
| **DEF-011** | P1 | **VERIFIED** | `drafts/submit` rejects duplicate submission replay (`409 ALREADY_SUBMITTED`). Verified in `AT-B05-PG`. |
| **DEF-005** | P1 | **VERIFIED** | `TESTS.csv` (`AT-B05` + all 12 `AT-MF-*` → `PASS`), `FEATURE_TRACKER.csv` (`B05` + `MF-040` updated accurately), and `docs/security/asvs-threat-model.md` (`ASVS-V2-01` → `PASS_LOCAL`). `node tools/check-tracker.mjs` and `pnpm check:asvs` PASS. |
| **DEF-006** | P1 | **VERIFIED** | `apps/web/app/api/proxy/[...path]/route.ts` and `apps/web/app/api/upload/route.ts` reject mismatched `Origin` and cross-site `Sec-Fetch-Site` even when `x-mf-csrf: 1` is sent. Verified `403` on both routes in `./tools/studio.ps1 -Check` (`1280` & `375`). |
| **DEF-013** | P2 | **VERIFIED** | `0020_audit_hardening.sql` adds `mf_assessments.submit_appeal` (`SECURITY DEFINER`) keeping `reviewer_id = NULL, status = 'OPEN'` until trust-assigned. Verified in `AT-B05-PG`. |
| **DEF-014** | P3 | **VERIFIED** | Renamed `tools/test-review-flow.mjs` → `tools/review-flow-runner.mjs` (updated `package.json` & `tools/test-reviews.ps1`). `pnpm test` runs `163/163 PASS` with **zero** recursive `node:test` warnings. |
| **DEF-004** | P2 | **POLICY_GATE_OPEN** | `LIMIT 200` + `version` active in `0020_audit_hardening.sql`; policy decision recorded in `DECISIONS.md`. **Human approval gate:** confirm global-by-capability vs per-case `officer_grant` scoping before live intake. |
| **DEF-007** | P2 | **VERIFIED** | Fail-closed signing secrets (`OIDC_COOKIE_SECRET`, `SEARCH_CURSOR_SECRET` >= 32 chars in `MANFUND_MODE=live`); shared per-launch secrets in `tools/local.mjs`; validated `x-correlation-id` + redacted `application/problem+json` fallback in `apps/api/src/bootstrap.ts`; `apps/worker` `--poll` mode (`mf_processor`); OIDC callback honors server `stage` redirect. Verified via `pnpm verify:b021`, `test-returning-users.ps1`, and `AT-B05-PG`. |
| **DEF-012** | P2 | **VERIFIED** | `opportunities/transition` requires positive integer `expectedVersion` (`400 EXPECTED_VERSION_REQUIRED` missing, `409 VERSION_CONFLICT` stale). Verified in `AT-B05-PG`. |
| **DEF-015** | P3 | **VERIFIED** | Removed unused `services.postgres` from `.github/workflows/ci.yml` (hosted CI itself remains `NOT_RUN`, user-deferred). |

---

## Original Audit Details (Historical Record Preserved Below)

All defects below were verified by direct source inspection at `fc953b2`. Zero speculative findings. Statuses: `OPEN`, `IN_PROGRESS`, `FIXED_PENDING_REVIEW`, `VERIFIED`.

## P0 — Security Exposure / Broken Authorization / Evaluation Integrity

| ID | Req | Location | Root Cause & Impact | Human Gate? | Fix / Test / Rollback |
|---|---|---|---|---|---|
| **DEF-001** | MF-004, MF-028, MF-040, MF-079, MF-089 | `db/migrations/0014_b04_processing_review.sql:63-66` (`mf_profile.review_badge`), `0015_b04_taxonomy_reels.sql:43-45` (`mf_profile.b04_admin`), `0019_b05_review_and_profile_search.sql:46-55` (`mf_opportunities.b05_admin`) | All three `SECURITY DEFINER` reviewer functions omit `AND m.revoked_at IS NULL` when validating `mf_identity.mfa_assertion`. (By contrast, `packages/identity/postgres-auth.mjs:290` `cases/claim` DOES check `AND revoked_at IS NULL`.) A **revoked** MFA assertion can still issue/revoke badges, edit/merge taxonomy, approve/withdraw reels, approve/reject/withdraw projects, and release/close held tasks until `expires_at`. | **YES** (authz / migration) | Add additive migration `0020_audit_hardening.sql` replacing all 3 functions with `AND m.revoked_at IS NULL` (+ check `verified_at >= clock_timestamp() - interval '5 minutes'` if policy requires fresh step-up — confirm in ADR). Regression test: revoke MFA assertion → expect `403` / `42501`. Rollback: revert function definitions. |
| **DEF-008** | MF-091 | `packages/opportunities/postgres-opportunities.mjs:626-653` (`POST /api/v1/opportunities/assessments/evaluate`) | Endpoint performs **NO** ownership or assigned-evaluator authorization check. Combined with `attempt_owner` RLS (`0019:196`), an **applicant** can score their own attempt `100/100`! | **YES** (authz) | Require caller to be the task owner (or assigned evaluator) AND strictly forbid `attempt.applicant_id === id` (`403 SELF_EVALUATION_DENIED`). Add red→green integration test in `db/b05-opportunities.integration.mjs`. Rollback: revert route check. |
| **DEF-002** | MF-079, MF-080 | `db/migrations/0019_b05_review_and_profile_search.sql:85-114` (`mf_opportunities.b05_admin`) | `APPROVE_PROJECT`, `REJECT_PROJECT`, and `WITHDRAW_PROJECT` do not check `expectedVersion` against `mf_opportunities.project.version`. Violates `MASTER.md:87` (*"binds evidence decision to a specific project revision"*). | **YES** (migration) | Require `expectedVersion` on project review transitions in `0020_audit_hardening.sql`; return `409 REVISION_CONFLICT` (`40001`) on mismatch. Regression test: stale `expectedVersion` rejected. Rollback: revert function body + client payload. |

## P1 — Broken Ownership Checks, RLS Over-Broad Policies & Record Integrity

| ID | Req | Location | Root Cause & Impact | Human Gate? | Fix / Test / Rollback |
|---|---|---|---|---|---|
| **DEF-003** | MF-091, MF-150 | `db/migrations/0019_b05_review_and_profile_search.sql:195-204` (`attempt_owner`) | Default `FOR ALL` RLS policy on `mf_assessments.attempt` grants project owner `UPDATE`/`DELETE`/`INSERT` on applicants' `attempt` rows (not just `SELECT`). | **YES** (RLS migration) | Split into scoped `FOR SELECT`, applicant-only `FOR INSERT` (`applicant_id = account`), and narrow evaluator `FOR UPDATE` (only via authorized evaluator check / `SECURITY DEFINER`). Test cross-actor mutation denial. |
| **DEF-009** | MF-089 | `packages/opportunities/postgres-opportunities.mjs:511-536` (`POST /api/v1/opportunities/assessments/tasks`) | Does not verify caller owns `opportunityId` (`WHERE id=$1 AND owner_id=$2`). Any verified user who learns an `opportunityId` could attach a task to someone else's role call. | No (local bugfix) | Check `SELECT id FROM mf_opportunities.opportunity WHERE id=$1 AND owner_id=$2`; return `404 OPPORTUNITY_NOT_FOUND` on miss. Add negative test. |
| **DEF-010** | MF-150 | `packages/opportunities/postgres-opportunities.mjs:538-553` (`POST /api/v1/opportunities/assessments/room-invite`) | Does not verify caller owns `taskId`. Because `task_visible` RLS (`0019:182`) allows reading `OPEN` non-confidential tasks, any user could create a `room_invite` on another owner's task. | No (local bugfix) | Check `SELECT id FROM mf_assessments.assessment_task WHERE id=$1 AND owner_id=$2`; return `404 TASK_NOT_FOUND` on miss. Add negative test. |
| **DEF-011** | MF-080 | `packages/opportunities/postgres-opportunities.mjs:597-611` (`POST /api/v1/opportunities/drafts/submit`) | Double-submit overwrites `updated_at` with no `status === 'SUBMITTED'` guard (`409` or idempotent replay). | No (local bugfix) | Return existing submitted record idempotently OR `409 ALREADY_SUBMITTED` via `WHERE id=$1 AND status='DRAFT'`. Add duplicate-submit test. |
| **DEF-005** | MF-040, MF-079..158, MF-169 | `TESTS.csv`, `FEATURE_TRACKER.csv`, `docs/security/asvs-threat-model.md:8` | `FEATURE_TRACKER.csv` marks `B05` + 12 `MF-*` rows `REVIEW`, yet `TESTS.csv` leaves `AT-B05` and all 12 `AT-MF-*` as **`NOT RUN`**. `MF-040` still says "administrative edit UI remains pending" despite `/admin/profile` + `/reviews/profile`. `asvs-threat-model.md:8` still says `ASVS-V2-01 PENDING_B03`. | No (docs/tracker) | Reconcile ONLY after re-running exact verification commands on current revision; record exact command, SHA, and evidence file. |
| **DEF-006** | MF-017 | `apps/web/app/api/proxy/[...path]/route.ts:60`, `apps/web/app/api/upload/route.ts:8` | `isSameOriginPost` / `isSameOrigin` returns `true` whenever `x-mf-csrf: 1` is present without validating `Origin`/`Host` or `Sec-Fetch-Site`. Defense-in-depth weakness if CORS is ever misconfigured. | No (local hardening) | Require matching `Origin`/`Host` (or `Sec-Fetch-Site === 'same-origin'`) when `Origin` is present; reject mismatched `Origin` even if `x-mf-csrf: 1` is sent. Add unit/Playwright test. |

## P2 — Concurrency, Reliability, Architecture & CI Gaps

| ID | Req | Location | Root Cause & Impact | Human Gate? | Fix / Test / Rollback |
|---|---|---|---|---|---|
| **DEF-012** | MF-080 | `packages/opportunities/postgres-opportunities.mjs:463` | `expectedVersion` is optional on `opportunities/transition` — omitting it bypasses optimistic concurrency locking. | No (minor API contract — check UI callers) | Pass `expectedVersion` from UI and enforce on transition (or require `If-Match` / `expectedVersion`). |
| **DEF-013** | MF-091 | `packages/opportunities/postgres-opportunities.mjs:661-671` | `assessments/appeal` lets an applicant pass an arbitrary `reviewerId`, granting that account RLS read visibility on `evaluation_appeal` without trust assignment. | **YES** (authz design) | Keep new appeals `OPEN` with `reviewer_id = NULL` until assigned by an authorized reviewer/grant. |
| **DEF-007** | MF-002, MF-156, MF-161, MF-173 | `apps/web/lib/oidc-server.ts:6`, `packages/opportunities/postgres-opportunities.mjs:9`, `apps/api/src/bootstrap.ts:21-35`, `apps/web/app/api/auth/callback/route.ts:143`, `apps/worker/src/main.ts:1-10` | Ephemeral `randomBytes(32)` fallbacks break OIDC cookies and search cursors across restarts/workers; `authPool` not closed on Nest shutdown; no correlation-ID header or global exception filter; OIDC callback hardcodes `/onboarding` instead of `bridgeData.account.stage`; `apps/worker` is a stub while `tools/local.mjs` runs `postgres-worker.mjs`. | No (staged tasks) | Address sequentially after P0/P1. |
| **DEF-004** | MF-034, MF-079 | `db/migrations/0019_b05_review_and_profile_search.sql:62-83` | `b05_admin` `LIST` returns all projects without pagination/`LIMIT`, and exposes `ownerId`/`evidenceRef` globally to any active `'opportunities'` reviewer without per-case assignment. | **YES** (policy decision) | Confirm whether reviewer pool is global-by-capability or per-case assigned (`officer_grant`); add cursor pagination. |

## P3 — Hygiene & Tooling

| ID | Req | Location | Root Cause & Impact | Human Gate? | Fix / Test / Rollback |
|---|---|---|---|---|---|
| **DEF-014** | MF-160 | `tools/test-review-flow.mjs` | Filename matches `node --test` default discovery glob (`*test*.mjs`), triggering `Warning: node:test run() is being called recursively` during `pnpm test`. | No | Rename or move runner entry (updating `package.json` `test:reviews` and `tools/test-reviews.ps1`). |
| **DEF-015** | MF-160 | `.github/workflows/ci.yml:15-28,72` | Declares unused `services.postgres` alongside `node db/docker-parity.mjs` (which spawns its own container); omits `pnpm test:reviews` and Playwright checks. | No | Clean up CI workflow when hosted CI is re-enabled. |

## Recommended Remediation Order
1. **`DEF-001` + `DEF-002` + `DEF-003`** (single additive migration proposal `0020_audit_hardening.sql` — **STOP for human approval before applying schema/authz change!**)
2. **`DEF-008` + `DEF-009` + `DEF-010` + `DEF-011`** (`packages/opportunities/postgres-opportunities.mjs` + red→green integration tests — **first safe local remediation ticket**!)
3. **`DEF-006`** (tighter CSRF `Origin`/`Sec-Fetch-Site` check in BFF routes)
4. **`DEF-005`** (run `pnpm verify:b021` + `.\tools\test-reviews.ps1` + `node tools/local.mjs --studio-check` and reconcile `TESTS.csv`, `FEATURE_TRACKER.csv`, `docs/security/asvs-threat-model.md`)
5. **`DEF-012`, `DEF-013`, `DEF-007`, `DEF-004`, `DEF-014`, `DEF-015`**
