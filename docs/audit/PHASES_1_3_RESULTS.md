# Authentication and workflow stabilization

Final checkpoint UTC 2026-12-21T14:42:40Z. `pnpm verify:b021` exited 0 after the final changes. This includes all builds, lint/typecheck, 190 unit tests, 15 PostgreSQL regressions, 4 contract tests, 3 client tests, 5 scaffold tests, 2 E2E tests, local startup and tracker validation. The separate real-provider and multi-account run passed 2/2, including recovery use and reuse rejection. Security scan reported zero findings and 312 SBOM components. ASVS checks passed 11 configured controls. These are scoped local observations and leave the remaining acceptance items below open.

Current base revision is 198a650ace83812a88fede85d5ff63d745f4bded with the owner's existing working changes preserved. Work is limited to phases 1 through 3. Phases 4 through 7 remain outside this run.

## Implemented

- Account refreshes reject responses superseded by another refresh or logout. Open tabs recheck authentication on BroadcastChannel messages, browser focus, visibility and network recovery. Logout broadcasts a nonsecret session-change signal. Stable account data retains its React reference to avoid resetting unrelated forms.
- Security exposes Keycloak recovery-code enrollment through the existing session-bound OIDC action. The transaction binds subject and application session. Recovery return does not assert that enrollment succeeded. Codes remain with Keycloak and the user.
- The isolated reviewer setup enables the provider's existing recovery required action and recovery authentication execution. No passwords, recovery codes or seeds are written into repository evidence.
- Application drafts carry an integer version. Saves serialize per account and opportunity, then require the returned version before overwriting an existing draft. Competing edits yield one success and one 409. The UI retains rejected text and explains how to recover it. Ordinary account refreshes do not reload the editor.

## Evidence

The first focused run failed with the missing refresh guard and unsupported recovery action. The new implementation passed 7 focused tests. The first draft test failed because versions were absent. Real PostgreSQL tests then passed for draft edits, stale overwrites, competing writes, saved content after pause and submission replay.

| Command | Observed result |
| --- | --- |
| `node --test tools/session-refresh.test.mjs tools/oidc-flow.test.mjs` | PASS 7 |
| `pnpm typecheck` | PASS |
| `pnpm build` | PASS |
| `pnpm test` | PASS 190 |
| `pnpm lint` | PASS |
| `node --test db/b05-opportunities.integration.mjs db/b06-hiring-vault.integration.mjs` | PASS 3 |
| `node --test db/b05-opportunities.integration.mjs db/local-reviewer-upgrade.integration.mjs` | PASS 2 including concurrent draft edit |
| `node db/docker-parity.mjs` | PASS PostgreSQL 19 through migration 0029 |
| `node --test --test-concurrency=1 db/reviewer-mfa.integration.mjs db/multi-account.integration.mjs` | PASS 2 on the corrected final run. Real recovery-code enrollment, code use, reuse rejection, fresh MFA, reviewer approval and cross-tab logout were exercised. |
| `pnpm test:integration` | PASS 15 after migration 0029 |
| `node --test db/multi-account.integration.mjs` | PASS including cross-tab logout and independent-account isolation |

## Migration and compatibility

Migration 0029 follows schema 28 and adds version with default 1 to existing drafts. No reseeding occurs. GET draft responses now include version. Existing clients creating drafts remain compatible. Existing clients editing drafts must send expectedVersion and will otherwise receive a recoverable 409. This is intentional protection against silent overwrites. No generated health-client changes or new dependencies are required.

Saved owner databases were untouched. Upgrade only through the stopped launcher backup-first workflow. If application rollback is needed, keep the additive version column and use the compatible stopped backup with its matching code. Preserve edits and use forward repair for accepted data.

## Remaining acceptance

These changes do not complete every item in the approved phases. Provider-side lost-device replacement/revocation, the remaining AUTH scenarios, agreed opening-level interview plans with notices and grandfathering, and trusted reusable qualification issuers remain open. Cross-tab logout is verified, while multi-tab account switching has narrower implementation evidence. The existing per-round immutable ledger and delegated scheduling tests cover a narrower behavior. Live Google acceptance and physical devices remain BLOCKED under the local-only environment.

Official Keycloak 26.8.3 recovery templates informed the selectors used by the browser fixture. The maintained provider is reused under the existing R01 record. No upstream implementation was copied into the application.

Sources are the pinned [enrollment template](https://github.com/keycloak/keycloak/blob/26.8.3/themes/src/main/resources/theme/base/login/login-recovery-authn-code-config.ftl) and [recovery input template](https://github.com/keycloak/keycloak/blob/26.8.3/themes/src/main/resources/theme/base/login/login-recovery-authn-code-input.ftl). Keycloak remains Apache-2.0 under R01. Risk remains in realm flow configuration. Reverse the enrollment link and dedicated local flow changes to disable this integration while preserving provider-owned credentials and database data.

Extended browser attempts exposed theme differences in Keycloak's [authenticator chooser](https://github.com/keycloak/keycloak/blob/26.8.3/themes/src/main/resources/theme/keycloak.v2/login/select-authenticator.ftl). The fixture now selects the recovery method by its accessible button role and checks the visible invalid-code message. A prior attempt visibly rejected code reuse but the aggregate fixture failed while looking for an outdated error element ID. That attempt remains FAIL until the corrected complete fixture passes.
