# Phase 1–3 completion evidence

Base revision is 198a650ace83812a88fede85d5ff63d745f4bded with existing user changes preserved. This report supersedes the open implementation items in PHASES_1_3_RESULTS.md as each acceptance result is recorded below. Phase 4 is not implemented by this change.

## Changes

- Migration 0030 adds immutable opening plan versions and application agreement history. Existing applications receive a legacy snapshot of their current rounds. New applications capture the selected opening plan and closing time. Owners can migrate an applicant only with an expected agreement revision and an explicit notice. The change and notice remain visible to the applicant. Optional rounds may be skipped, while required prior rounds and submitted assessments remain enforced.
- Owners configure ordered rounds, authorized evaluator accounts, optional rounds, required assessments and UTC closing times through the role-call page. Applicants see their own agreed plan. Active coordinators can schedule from it. The original agreement remains available in history.
- Qualifications begin as self-reported identity, education or craft-assessment claims. An independently assigned officer with an active subject case and fresh session-bound MFA can verify them with an opaque source reference and expiry. An approved assessment qualifies only for the matching craft. Training alone does not establish identity. Revocation and expiry prevent subsequent use, while historical applications retain their recorded evidence reference.
- Account-wide recovery increments the revocation epoch and revokes every prior application session and MFA assertion. A freshly verified native recovery-code claim triggers this reset before issuing the new session. Recovery never carries historical OTP elevation into the recovered session. Security exposes revoke-all and the provider's own sign-in/linked-account management.
- Transient account-service outages preserve editor state and show a retry action. Confirmed session denial still clears the account. A private route remounts when the account changes.

## Decisions and compatibility

The existing assigned-officer review route is the trusted issuer route allowed by MASTER.md. This does not automatically convert project-local assessments into reusable qualifications. No default reviewer permission or issuer credential is created. Subject case assignments remain a prerequisite to professional review.

Applications submitted before configurable opening plans retain legacy version 0 snapshots. Creating a new opening plan never silently rewrites their agreement. A migration is an owner action with a recorded notice, not an automatic policy update.

The application epoch reset is account-scoped. Provider authenticator deletion is performed by the provider's maintained credential-management workflow. Its real API deletion and the application's old-session denial are tested separately. Native and brokered recovery flows require the explicit recovery-code AMR configuration in the local provider setup tools. Live Google remains outside the permitted local test boundary.

There are no new dependencies. Migration 0030 follows 0029 and is additive. Saved owner data has not been migrated. Existing staff/issuer grants are preserved. Reversal should retain additive tables and accepted application history or restore a compatible stopped-cluster backup with matching code. Never reseed an existing saved database.

## Observed evidence

| Command | Result and scope |
| --- | --- |
| `node --test db/phase123-completion.integration.mjs` | PASS opening-plan grandfathering/migration, qualification review and reuse, wrong-craft/expired/revoked denial, interrupted draft recovery and owner-only account reset. With STUDIO_PYTHON, real Chromium also exercises plan editing and migration plus independent claim review. |
| `node --test db/b06-hiring-vault.integration.mjs` | PASS 2 existing hiring, delegation, overlap, privacy, notification and Vault regressions after coordinator-lock repair |
| `node db/docker-parity.mjs` | PASS PostgreSQL 19 through migration 0030 |
| `node --test db/local-reviewer-upgrade.integration.mjs db/returning-user.integration.mjs` | PASS 2 stopped upgrade/data preservation and returning-user tests |
| `pnpm verify:b021` | PASS 191 unit, 16 PostgreSQL tests, all builds/typecheck/lint, contract/client/scaffold/E2E/local startup. Final provider acceptance is recorded separately. |

The first completion test failed because the opening-plan route did not exist. Migration development caught an ambiguous policy column and the delegate regression caught an owner-only row-lock restriction. Both were corrected and rerun. Provider tests caught a shared-cookie probe clearing the recovered cookie and expired fixture administrator tokens. The probe now uses a separate request context and the fixture renews its operator token before credential deletion.

2026-12-22 follow-up: `node --test db/auth-lifecycle.integration.mjs` PASS 1/1 in 74.19 seconds against isolated cached Keycloak and Mailpit. The broader `pnpm test:phase123` run observed PASS for the other five suites, including recovery-code use/reuse rejection and provider-side lost-authenticator removal. Its lifecycle cold-start readiness failure is retained in the new evidence report; the standalone rerun passed. See [B09 stabilization evidence](B09_STABILIZATION_20261222.md). Physical devices, live providers, hosted CI and release approval remain unverified gates.
