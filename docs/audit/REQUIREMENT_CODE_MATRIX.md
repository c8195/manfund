# Current B06 traceability supplement

Use the [82-row crosswalk](B06_TRACEABILITY_MATRIX.md) and [defect register](DEFECT_REGISTER.md) over historical statuses below. Crosswalk references are navigation hints, not proof. [Workflow paths](B06_WORKFLOW_DIAGRAMS.md) cover the changes. TESTS.csv distinguishes full acceptance from focused checks. B01–B05 individual human acceptance was not repeated.

| Requirements | Role, screen, action | API and enforcement | Persistence, feedback and gaps |
|---|---|---|---|
| 083–085, 096 | Applicant, opportunity detail, submit task and draft then consent. Applications shows status and withdrawal. | opportunities/detail, assessments/attempt, drafts, hiring/applications/submit, consent, withdraw. Active session, verified contacts, identity, qualifying evidence, RLS. | application_draft, attempt, application, owner inbox. Saved basis and opportunity version. Missing reusable qualification issuer and full terms snapshot. |
| 086, 098 | Owner, Applications review | applications/decide, version, human actor, state and role guard | Row lock, private note, candidate notice and reload. No separate immutable decision history or two delegated reviewers proven. |
| 087–088 | Shortlisted applicant and owner, interview view | interviews/schedule, owner, sequence, future time and meeting URL | interview_round and inbox. No plan migration, conflict reservation or change and cancellation journey. |
| 097 | Applicant or owner, Messages | messages/send with optional requestId and party check | inquiry_message and inbox, re-fetch thread. No delegate, receipt or message-read assertion. |
| 052, 166 | Account holder, notification preferences | notifications, preferences and read, own rows, mandatory lock | notification_preference and notification_inbox. Mail failure path untested. |
| 037, 119, 121, 122, 124 | Project owner and scoped advisor, Vault | vault/create, grant, revoke. Session, MFA, owner, approved project at create, readiness, active grant and candidate exclusion. | studio_vault, vault_grant. Suspended grant closed. Metadata only. Protected script, file, roster and operation-specific proof unverified. |

The following B01–B05 matrix is historical.

---

# MAN-FUND `B01`–`B05` Requirement-to-Code Traceability Matrix

**Baseline Revision:** `fc953b2` (`2026-12-20`)  
**Total `B01`–`B05` MF Requirements:** **60** (`B01`: 3 · `B02`: 14 · `B03`: 12 · `B04`: 19 · `B05`: 12) + 5 parent milestone rows (`B01`–`B05`).  
**Honest Status Legend:** `IMPLEMENTED_AND_VERIFIED` · `IMPLEMENTED_BUT_FAILING` · `PARTIALLY_IMPLEMENTED` · `BLOCKED` · `NOT_TESTED` · `NOT_IMPLEMENTED`.

*(Note: "Locally verified" always means disposable PostgreSQL 19 + synthetic loopback fixtures; hosted CI, live external providers, physical phones, and separate clean Windows VMs remain `NOT_RUN`.)*

| Wave | ID | Tracker | `TESTS.csv` | Primary Code / Route / Migration | Audit Status | Open Defect / Gap |
|---|---|---|---|---|---|---|
| B01 | `MF-169` | REVIEW | PASS | `docs/security/asvs-threat-model.md`, `tools/check-asvs.mjs` | `PARTIALLY_IMPLEMENTED` | `DEF-005` (`ASVS-V2-01` stale `PENDING_B03` text) |
| B01 | `MF-179` | REVIEW | PASS | `tools/check-tracker.mjs`, `FEATURE_TRACKER.csv`, `TESTS.csv` | `PARTIALLY_IMPLEMENTED` | `DEF-005` (`B05` `TESTS.csv` rows stale `NOT RUN`) |
| B01 | `MF-180` | REVIEW | PASS | `SESSION_HANDOFF.md`, `tools/check-handoff.mjs` | `IMPLEMENTED_AND_VERIFIED` | Local continuity check PASS |
| B02 | `MF-017` | REVIEW | PASS | `packages/platform/cors-csrf.mjs`, `apps/web/app/api/{proxy,upload}` | `PARTIALLY_IMPLEMENTED` | `DEF-006` (`x-mf-csrf: 1` skips `Origin` mismatch check) |
| B02 | `MF-039` | REVIEW | PASS | `packages/platform/i18n.mjs`, `apps/web/lib/i18n.tsx`, `/?lang=en|te|hi` | `IMPLEMENTED_AND_VERIFIED` | EN/TE/HI verified locally |
| B02 | `MF-127` | REVIEW | PASS | `packages/platform/crypto-envelope.mjs`, `docs/security/key-custody.md` | `IMPLEMENTED_AND_VERIFIED` | Local AES-256-GCM; external KMS deferred |
| B02 | `MF-160` | REVIEW | PASS | `.github/workflows/ci.yml`, `package.json` | `PARTIALLY_IMPLEMENTED` | `DEF-014`, `DEF-015`; hosted CI `NOT_RUN` |
| B02 | `MF-161` | REVIEW | PASS | `packages/platform/{idempotency,concurrency,outbox}.mjs`, `0002` | `IMPLEMENTED_AND_VERIFIED` | Local unit + PG 19 `0002` verified; `DEF-011` on `drafts/submit` |
| B02 | `MF-162` | REVIEW | PASS | `db/migrations/0002_b02_platform.sql`, `db/docker-parity.mjs` | `IMPLEMENTED_AND_VERIFIED` | `0001`–`0019` Docker parity PASS in `B02-docker-parity.json` |
| B02 | `MF-164` | REVIEW | PASS | `packages/platform/audit.mjs`, `0002_b02_platform.sql` | `IMPLEMENTED_AND_VERIFIED` | Append-only audit trigger verified in PG 19 |
| B02 | `MF-165` | REVIEW | PASS | `packages/platform/analytics.mjs` | `IMPLEMENTED_AND_VERIFIED` | Strict allowlist + HMAC pseudonymous keys |
| B02 | `MF-167` | REVIEW | PASS | `packages/platform/a11y-form-check.mjs`, `axe-core@4.14.1` | `IMPLEMENTED_AND_VERIFIED` | Full `axe-core` incl. `color-contrast` in `studio-check.py` |
| B02 | `MF-168` | REVIEW | PASS | `packages/platform/feature-flags.mjs` | `IMPLEMENTED_AND_VERIFIED` | Flags never override authz |
| B02 | `MF-170` | REVIEW | PASS | `tools/security-scan.mjs`, `pnpm audit` | `IMPLEMENTED_AND_VERIFIED` | `0` secrets, `0` vulns, SBOM `306` components |
| B02 | `MF-173` | REVIEW | PASS | `packages/platform/{logger,problem-details}.mjs` | `PARTIALLY_IMPLEMENTED` | `DEF-007` (no global NestJS exception filter / correlation ID header in `bootstrap.ts`) |
| B02 | `MF-175` | REVIEW | PASS | `packages/platform/i18n.mjs`, `apps/web/app/page.tsx` | `IMPLEMENTED_AND_VERIFIED` | EN/TE/HI SSR + client selector |
| B02 | `MF-177` | REVIEW | PASS | `packages/platform/authz-matrix.mjs`, forced RLS across `0001`–`0019` | `PARTIALLY_IMPLEMENTED` | `DEF-001`, `DEF-003`, `DEF-008`, `DEF-009`, `DEF-010` |
| B03 | `MF-001` | REVIEW | PASS | `packages/identity/{email-verification,postgres-auth}.mjs`, `/signup`, `0003` | `IMPLEMENTED_AND_VERIFIED` | Local single-use email + resend; live SMTP `NOT_RUN` |
| B03 | `MF-002` | REVIEW | PASS | `packages/identity/oidc-linking.mjs`, `/api/auth/*`, `0004`, `0013` | `PARTIALLY_IMPLEMENTED` | `DEF-007` (`FALLBACK_KEY` + `/onboarding` hardcode in callback) |
| B03 | `MF-003` | REVIEW | PASS | `packages/identity/{mobile-otp,sms-transport}.mjs`, `/signup`, `0004` | `IMPLEMENTED_AND_VERIFIED` | Simulated OTP verified; live DLT SMS `NOT_RUN` |
| B03 | `MF-004` | REVIEW | PASS | `packages/identity/totp-mfa.mjs`, `0004`, `0014`, `0015`, `0019` | `IMPLEMENTED_BUT_FAILING` | **`DEF-001` (`m.revoked_at IS NULL` missing in `review_badge`, `b04_admin`, `b05_admin`!)** |
| B03 | `MF-006` | REVIEW | PASS | `packages/identity/sessions.mjs`, `/settings/security`, `0005` | `IMPLEMENTED_AND_VERIFIED` | HttpOnly rotation/revocation + hard logout redirect |
| B03 | `MF-007` | REVIEW | PASS | `packages/identity/draft-resume.mjs`, `/onboarding`, `0005` | `IMPLEMENTED_AND_VERIFIED` | Verified in `6e704b3` (`B05-onboarding-recovery.json`) |
| B03 | `MF-009` | REVIEW | PASS | `packages/identity/security-events.mjs`, `/settings/security`, `0005` | `IMPLEMENTED_AND_VERIFIED` | Redacted bearer-scoped history |
| B03 | `MF-010` | REVIEW | PASS | `packages/identity/age-consent.mjs`, `/signup?step=consent`, `0005` | `IMPLEMENTED_AND_VERIFIED` | 18+ gate + separate marketing consent |
| B03 | `MF-014` | REVIEW | PASS | `packages/identity/account-status.mjs`, `0005` | `IMPLEMENTED_AND_VERIFIED` | Suspension revokes active sessions |
| B03 | `MF-018` | REVIEW | PASS | `packages/identity/link-conflict.mjs`, `0005` | `IMPLEMENTED_AND_VERIFIED` | Competing link yields one winner |
| B03 | `MF-034` | REVIEW | PASS | `packages/identity/staff-separation.mjs`, `0005`, `0019` | `PARTIALLY_IMPLEMENTED` | `DEF-001`, `DEF-004` (MFA revocation & case scoping in `b05_admin`) |
| B03 | `MF-163` | REVIEW | PASS | `packages/identity/case-management.mjs`, `0005`, `0006` | `IMPLEMENTED_AND_VERIFIED` | `cases/claim` checks `revoked_at IS NULL` + 5m recency |
| B04 | `MF-008` | REVIEW | PASS | `packages/profile/handles.mjs`, `/onboarding`, `/profile/edit`, `0007` | `IMPLEMENTED_AND_VERIFIED` | Canonical uniqueness + cooldown |
| B04 | `MF-011` | REVIEW | PASS | `packages/profile/onboarding.mjs`, `apps/web/lib/onboarding-machine.ts`, `/onboarding` | `IMPLEMENTED_AND_VERIFIED` | XState v5 + server resume + explicit skips (`6e704b3`) |
| B04 | `MF-012` | REVIEW | PASS | `packages/profile/contextual-help.mjs`, `/help` | `IMPLEMENTED_AND_VERIFIED` | Sanitized narrative default |
| B04 | `MF-019` | REVIEW | PASS | `packages/profile/{profiles,craft-schemas}.mjs`, `/profile/edit`, `0011` | `IMPLEMENTED_AND_VERIFIED` | 11 departments / 55 localized roles |
| B04 | `MF-020` | REVIEW | PASS | `packages/profile/postgres-profile.mjs`, `/u/[handle]`, `0012` | `IMPLEMENTED_AND_VERIFIED` | Private legal name blocked from anonymous view |
| B04 | `MF-021` | REVIEW | PASS | `packages/profile/profiles.mjs`, `/profile/edit` | `IMPLEMENTED_AND_VERIFIED` | Unsafe links rejected |
| B04 | `MF-022` | REVIEW | PASS | `packages/profile/craft-schemas.mjs`, `0011` | `IMPLEMENTED_AND_VERIFIED` | Per-department schema validation + private default |
| B04 | `MF-023` | **BLOCKED** | **BLOCKED** | `packages/profile/reel-url.mjs`, `/portfolio`, `/reviews/profile`, `0015` | `BLOCKED` | PNG pipeline PASS; full video/showreel acceptance incomplete |
| B04 | `MF-024` | REVIEW | PASS | `postgres-profile.mjs`, `/profile/edit`, `0010` | `IMPLEMENTED_AND_VERIFIED` | Availability + city + work mode persisted |
| B04 | `MF-025` | REVIEW | PASS | `postgres-profile.mjs`, `/profile/edit`, `0010` | `IMPLEMENTED_AND_VERIFIED` | Self-reported credentials persisted |
| B04 | `MF-028` | REVIEW | PASS | `0014_b04_processing_review.sql` (`review_badge`), `postgres-profile.mjs` | `IMPLEMENTED_BUT_FAILING` | **`DEF-001` (`m.revoked_at IS NULL` missing in `review_badge`)** |
| B04 | `MF-030` | REVIEW | PASS | `postgres-profile.mjs`, `0010`, `0019` | `IMPLEMENTED_AND_VERIFIED` | Publish gated by verified publisher + evidence |
| B04 | `MF-038` | REVIEW | PASS | `0008`, `0010`, `0018`, `0019` (`safety_block` filtering) | `IMPLEMENTED_AND_VERIFIED` | Blocks enforced in public profile & search views |
| B04 | `MF-040` | **BLOCKED** | **BLOCKED** | `0015`, `/reviews/profile`, `/admin/profile`, `tools/b04-admin-browser.py` | `PARTIALLY_IMPLEMENTED` | **`DEF-001` (`b04_admin` missing `m.revoked_at IS NULL`)** + `DEF-005` (stale tracker note) |
| B04 | `MF-126` | REVIEW | PASS | `packages/uploads/pipeline.mjs`, `/api/upload`, `0008` | `IMPLEMENTED_AND_VERIFIED` | PNG magic/size/quota checked before insert |
| B04 | `MF-130` | REVIEW | PASS | `packages/uploads/r2-config.mjs`, `0008`, `0014` | `IMPLEMENTED_AND_VERIFIED` | Quarantine separated locally; live R2 `NOT_RUN` |
| B04 | `MF-131` | REVIEW | PASS | `packages/uploads/normalize-image.mjs`, `sharp@0.35.6`, `0014` | `IMPLEMENTED_AND_VERIFIED` | Cleared PNG derivatives only |
| B04 | `MF-132` | REVIEW | PASS | `packages/uploads/clamd-client.mjs`, `postgres-worker.mjs`, `0014` | `PARTIALLY_IMPLEMENTED` | Works via `tools/local.mjs`; `apps/worker` still stub (`DEF-007`) |
| B04 | `MF-171` | REVIEW | PASS | `packages/uploads/pipeline.mjs`, `0008`, `0014` | `IMPLEMENTED_AND_VERIFIED` | SHA-256 integrity hash verified (not encryption) |
| B05 | `MF-079` | REVIEW | **NOT RUN** | `0016`, `0019`, `/projects`, `/reviews`, `/admin/review` | `IMPLEMENTED_BUT_FAILING` | **`DEF-001`, `DEF-002`, `DEF-005`** (`m.revoked_at`, `expectedVersion`, `TESTS.csv`) |
| B05 | `MF-080` | REVIEW | **NOT RUN** | `postgres-opportunities.mjs`, `/opportunities`, `/opportunities/[id]`, `0016` | `PARTIALLY_IMPLEMENTED` | **`DEF-002`, `DEF-005`, `DEF-011`, `DEF-012`** (double-submit, optional `expectedVersion`) |
| B05 | `MF-081` | REVIEW | **NOT RUN** | `packages/opportunities/opportunities.mjs`, `/opportunities`, `0016` | `NOT_TESTED` *(in `TESTS.csv`)* | `DEF-005` (`TESTS.csv` still `NOT RUN`) |
| B05 | `MF-082` | REVIEW | **NOT RUN** | `packages/opportunities/opportunities.mjs`, `/opportunities`, `0016` | `NOT_TESTED` *(in `TESTS.csv`)* | `DEF-005` (`TESTS.csv` still `NOT RUN`) |
| B05 | `MF-089` | REVIEW | **NOT RUN** | `packages/opportunities/assessments.mjs`, `/assessments`, `0017` | `IMPLEMENTED_BUT_FAILING` | **`DEF-001`, `DEF-009`** (task creation missing `opportunity.owner_id` check!) |
| B05 | `MF-090` | REVIEW | **NOT RUN** | `assessments.mjs`, `sharp@0.35.6`, `/assessments`, `0017` | `NOT_TESTED` *(in `TESTS.csv`)* | `DEF-005` (`TESTS.csv` still `NOT RUN`) |
| B05 | `MF-091` | REVIEW | **NOT RUN** | `postgres-opportunities.mjs`, `/assessments`, `0017`, `0019` | `IMPLEMENTED_BUT_FAILING` | **`DEF-008` (self-eval!), `DEF-003` (owner `FOR ALL` RLS), `DEF-013` (applicant `reviewerId`)** |
| B05 | `MF-120` | REVIEW | **NOT RUN** | `0016` (`episode_series_guard`), `/projects` | `NOT_TESTED` *(in `TESTS.csv`)* | `DEF-005` (`TESTS.csv` still `NOT RUN`) |
| B05 | `MF-150` | REVIEW | **NOT RUN** | `postgres-opportunities.mjs`, `0017`, `0019` | `IMPLEMENTED_BUT_FAILING` | **`DEF-010` (`room-invite` missing `task.owner_id` check!)** |
| B05 | `MF-156` | REVIEW | **NOT RUN** | `packages/opportunities/search.mjs`, `/search`, `0018`, `0019` | `NOT_TESTED` *(in `TESTS.csv`)* | `DEF-005`, `DEF-007` (`CURSOR_SECRET` fallback) |
| B05 | `MF-157` | REVIEW | **NOT RUN** | `0018` (`public_search_opportunities`), `0019` (`public_search_profiles`) | `NOT_TESTED` *(in `TESTS.csv`)* | `DEF-005` (`TESTS.csv` still `NOT RUN`) |
| B05 | `MF-158` | REVIEW | **NOT RUN** | `0018` (`search_vector` `'simple'` + GIN), `search.mjs` | `NOT_TESTED` *(in `TESTS.csv`)* | `DEF-005` (`TESTS.csv` still `NOT RUN`) |

## Key Milestone Verdicts (`B01`–`B05`)
- **B01** (`3/3 MF`): `PARTIALLY_IMPLEMENTED` — local checks PASS; minor `DEF-005` doc/tracker freshness.
- **B02** (`14/14 MF`): `PARTIALLY_IMPLEMENTED` — local platform solid; `DEF-006`/`DEF-007`/`DEF-014`/`DEF-015`, hosted CI `NOT_RUN`.
- **B03** (`12/12 MF`): `IMPLEMENTED_BUT_FAILING` — **`DEF-001` (`m.revoked_at IS NULL`)** affects `MF-004`/`MF-034`; live OIDC/SMS/SMTP `NOT_RUN`.
- **B04** (`19/19 MF`): `BLOCKED` — `MF-023` (reel approval acceptance), `MF-040` (`b04_admin` `DEF-001` + stale tracker), `MF-028` (`review_badge` `DEF-001`).
- **B05** (`12/12 MF`): `IMPLEMENTED_BUT_FAILING` — **`DEF-001`, `DEF-002`, `DEF-003`, `DEF-008`, `DEF-009`, `DEF-010`, `DEF-011`** + `TESTS.csv` all `NOT RUN` (`DEF-005`). **Do NOT mark `B05` complete or open `B06` until these P0/P1 defects are fixed and re-verified.**
