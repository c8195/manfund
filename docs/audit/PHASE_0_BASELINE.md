# Phase 0 verification checkpoint

Verification ran against commit 198a650ace83812a88fede85d5ff63d745f4bded and the existing uncommitted working tree on 2026-12-21.

The requested phases 0 through 7 remain in progress. This checkpoint establishes the baseline and records failures before extending authentication or social functionality.

## Observed results

| Command | Result |
| --- | --- |
| `pnpm verify:b021` | FAIL initially because ESLint loaded archived Mastodon configuration under reference. After fixing lint discovery, builds and type checks passed. Default unit discovery also executed upstream research tests. Explicit first-party discovery fixes that issue. The aggregate command has not subsequently passed. |
| `pnpm test` | PASS 189 tests after the final fixes |
| `pnpm lint` | PASS |
| `node --test db/backup-restore.integration.mjs` | PASS 1 test in 46.5 seconds. Restores a real pg_dump into a second disposable cluster and checks committed synthetic data, schema version, forced RLS and restricted DELETE privileges. |
| `pnpm test:integration` | FAIL with 14 passes and one failure. B04 expected CLEARED but received QUARANTINED_MALWARE. Both B06 tests passed, including delegation, revocation, scheduling races, pagination and outbox recovery. |
| `node --test packages/uploads/clamav-result.test.mjs` | PASS 2 tests. Docker exit 1 without a ClamAV detection is UNAVAILABLE. A signature detection remains INFECTED. |
| `node --test tools/security-scan.test.mjs` | PASS 3 tests including adopted-code scan coverage |
| `pnpm contract:check` | PASS 4 tests |
| `pnpm client:check` | PASS 3 tests |
| `pnpm test:scaffold` | PASS 5 tests |
| `pnpm test:e2e` | PASS 2 tests |
| `pnpm test:local` | PASS startup and cleanup |

## Scanner failure

Docker reports that its Linux engine named pipe is absent. The upload scanner previously interpreted Docker exit 1 as a malware finding. The adapter now requires a ClamAV FOUND result before recording malware. Infrastructure failure keeps the object pending through the existing worker rollback path. Real scanner clearing is BLOCKED until the local engine and pinned scanner image are available. The B04 integration test remains a real-scanner acceptance test.

## Reference source boundary

Root reference/ is an archive of downloaded upstream repositories. Lint and unit tests target application sources. Secret scanning excludes only the root archive, with a test confirming that copied code in packages/ remains scanned. References must stay outside release artifacts. The change does not certify those upstream repositories or their licenses.

## Remaining acceptance

Restore evidence covers a logical dump on two local fresh clusters. Repeated outbox delivery after restoration, disaster recovery timing, deleted-evidence persistence and a separate machine remain NOT RUN. Provider lifecycle, physical device, clean VM and hosted checks were not rerun. Phases 1 through 7 are NOT RUN by this checkpoint. No social functionality was added and no release approval is asserted.

## Reversal

Revert only this checkpoint's unit runner, lint and scanner changes if necessary. Keep all existing user edits and downloaded sources. The restore test creates disposable clusters and removes its own temporary dump. No saved owner database or migration was changed.

## Docker recovery update

The owner enabled Docker during verification. Docker ServerVersion is 29.10.2. The real B04 upload regression then passed 1/1 in 56 seconds. The scanner infrastructure blocker above is resolved locally. A final full verification is running.

The isolated authentication lifecycle suite passed 1/1 in 124 seconds, covering password reset, refresh rotation, provider logout, multi-tab SSO and mid-login reload. Running both Keycloak suites concurrently caused the authentication matrix container to miss its readiness window. That matrix is being rerun alone. This timeout is not accepted as application correctness evidence.

## Final observed checkpoint at 2026-12-21T14:15:02Z

`pnpm verify:b021` completed with exit 0 after Docker recovery. Lint, all three builds, typecheck, 189 unit tests, 15 PostgreSQL integration tests, 4 contract tests, 3 client tests, 5 scaffold tests, 2 E2E tests, local startup and tracker validation passed. `pnpm security:scan` reported zero findings and 312 SBOM components. `node --test db/auth-matrix.integration.mjs` passed alone in 98 seconds. No test containers remain from these provider suites. The earlier failures above are retained as historical evidence.

Phase 0 baseline verification is complete for the existing local application and this slice. The restore drill is additional scoped Phase 6 evidence. Phases 1 through 7 still require implementation and acceptance beyond the existing tests. MFA recovery codes, operation-specific Vault client trust, complete identity provenance and the new social workstream remain open.
