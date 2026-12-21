# Acceptance test matrix

PASS applies to the execution named. Partial evidence leaves the full requested scenario NOT RUN. Commands are in [results](B06_REGRESSION_RESULTS.md).

| Scenario | Result | Evidence boundary |
|---|---|---|
| AUTH-001 New user registration | NOT RUN | Synthetic API registration, not provider registration |
| AUTH-002 Existing user login | NOT RUN | OIDC saved-stage route test with local signed fixture |
| AUTH-003 Incorrect password | PASS | Real isolated Keycloak 26.8.3 token endpoint rejects wrong password with RFC 6749 HTTP `400` (`invalid_grant`, no token minted); valid password succeeds (`db/auth-matrix.integration.mjs`) |
| AUTH-004 Email verification required | NOT RUN | App account stage and email challenge model |
| AUTH-005 Email verification expired | NOT RUN | Model expiry |
| AUTH-006 MFA enrollment | PASS | Real isolated Keycloak browser |
| AUTH-007 Valid TOTP | PASS | Real isolated Keycloak browser |
| AUTH-008 Invalid TOTP | PASS | Real isolated Keycloak browser |
| AUTH-009 Expired TOTP | NOT RUN | Helper `providerMfa` rejects stale `auth_time` (>5 min) and accepts fresh (`db/auth-matrix.integration.mjs`); live expired TOTP prompt on Keycloak still pending |
| AUTH-010 Replayed authentication challenge | PASS | App email verification token replay and simulated OTP code replay both rejected `400` (`db/auth-matrix.integration.mjs`) |
| AUTH-011 Recovery code usage | NOT RUN | Needs isolated provider or failure fixture |
| AUTH-012 Recovery code reuse | NOT RUN | Needs isolated provider or failure fixture |
| AUTH-013 MFA credential revocation | PASS | Scoped PG 19 test: setting `mfa_assertion.revoked_at` immediately blocks `opportunities/admin/review` (`200` → `403`, `db/auth-matrix.integration.mjs`); Keycloak-side TOTP credential removal still pending |
| AUTH-014 Password reset | PASS | Real isolated Keycloak `26.8.3` + Mailpit SMTP delivers `UPDATE_PASSWORD` action-token email; Chromium follows real link, sets new password, old password returns `400`, new password returns `200` (`db/auth-lifecycle.integration.mjs`) |
| AUTH-015 Session expiration | PASS | PG 19 expired session (`expires_at < now()`) immediately denied `401` on `auth/me` (`db/auth-matrix.integration.mjs`) |
| AUTH-016 Refresh-token rotation | PASS | Real isolated Keycloak `26.8.3` (`revokeRefreshToken: true`, `refreshTokenMaxReuse: 0`) rotates refresh tokens and rejects reused old token `400 invalid_grant` (`db/auth-lifecycle.integration.mjs`); note BFF intentionally does not persist refresh tokens |
| AUTH-017 Logout | PASS | Real Chromium browser logout via Keycloak `26.8.3` `end_session_endpoint` lands on `post_logout_redirect_uri` and forces password re-entry on next visit (zero silent SSO; `db/auth-lifecycle.integration.mjs`) |
| AUTH-018 Logout from another device | PASS | PG 19 `auth/session/signin` (`201`) invalidates prior token (`401`) and `auth/session/revoke` revokes `device-two` (`401`) (`db/auth-matrix.integration.mjs`) |
| AUTH-019 Account suspension | PASS | PG 19 `lifecycle_status='TRUST_SUSPENDED'` immediately denies even a freshly extended session (`401`, `db/auth-matrix.integration.mjs`) |
| AUTH-020 Multiple browser tabs | PASS | Second Chromium tab shares active isolated Keycloak `26.8.3` SSO session cleanly without re-entering password (`db/auth-lifecycle.integration.mjs`) |
| AUTH-021 Browser refresh during login | PASS | Reloading Keycloak login page mid-flow preserves PKCE state and completes login cleanly (`db/auth-lifecycle.integration.mjs`) |
| AUTH-022 Network interruption during login | NOT RUN | Needs isolated provider or failure fixture |
| AUTH-023 Resume interrupted application workflow | NOT RUN | Real Keycloak return to Security, separate draft reload test |
| AUTH-024 Unauthorized API request | PASS | PostgreSQL API denies missing session |
| AUTH-025 Privilege revocation during session | PASS | Explicit reviewer assertion and Vault grant revocation |
| AUTH-026 Cross-project authorization | PASS | B05 foreign owner checks and B06 unrelated session |
| AUTH-027 Identity-provider outage | PASS | Unreachable loopback OIDC discovery port fails fast within `1.5s` timeout (`db/auth-matrix.integration.mjs`) |
| AUTH-028 Invalid redirect destination | PASS | Allowlisted page and query tests |
| AUTH-029 Social account linking | NOT RUN | Synthetic issuer linking only |
| AUTH-030 Duplicate identity linking | PASS | PG 19 duplicate `(issuer, subject)` registration rejected `400 DUPLICATE_EXTERNAL_IDENTITY` (`db/auth-matrix.integration.mjs`) |

## Journey coverage

* Candidate, owner and unrelated user run in separate Chromium contexts. The identity badge is a fixture. Assessment submission, resumed draft, privacy and interview presentation use real local routes. Independent reviewer enrollment and approval use a separate isolated Keycloak fixture. No single uninterrupted registration-to-collaboration journey is certified.
* Student, returning crew, producer, coordinator and platform administrator persona suites remain NOT RUN as distinct business journeys.
* Unit, database, API, state, contracts, browser, accessibility, responsive, concurrency, negative permission, replay and migration evidence is scoped in the results. Performance, broad failure injection, full backup restore, mobile hardware and manual accessibility review remain NOT RUN.
* See [crosswalk](B06_TRACEABILITY_MATRIX.md) and TESTS.csv for exact remaining cases. Do not count historical aggregate passes as proof of every acceptance statement.
