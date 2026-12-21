# Local recovery verification, 21 December 2026

## Slice `0028_b06_delegation_outbox.sql`, Keycloak SMTP/Mailpit & Auth Lifecycle — `2026-12-21T04:24Z`

Rollback checkpoint committed at **`198a650`** (`Checkpoint B01-B06 recovery baseline (0021-0027, auth matrix, MFA hardening)`). Zero `B07` started; `%LOCALAPPDATA%\MAN-FUND\local-db` untouched.

| Command | Observed |
|---|---|
| `node tools/configure-local-keycloak-smtp.mjs` | EXIT `0` (`{"status":"CONFIGURED","realm":"manfund","smtpHost":"host.docker.internal","smtpPort":"1025","mailpitUi":"http://127.0.0.1:8025","recoveryExecsUpdated":2,"requiredActionEnabled":true}`) |
| `node --test db/b06-hiring-vault.integration.mjs` | PASS `2/2` (`AT-B06-PG` + `0028` delegation, Cal.com availability window, dual-coordinator race `201`/`409`, delegate revoke `404`/`403 DELEGATE_REVOKED`, keyset pagination, `deliveredAt`/`readAt`, `REC-13` direct `internal_notes` denial `42501`, email outbox dead-port outage → recovery exact `1` email & replay dedup) |
| `node tools/audit-schema.mjs` | PASS (`58 tables, 451 columns, 24 definers. Inspect exceptions: []`; regenerated `docs/audit/B06_ER_DIAGRAM.mmd`) |
| `WRITE_EVIDENCE=1 node db/docker-parity.mjs` | PASS (`0001`–`0028` idempotent replay twice on `postgres:19`, `internal_notes` denial, self-delegate CHECK) |
| `node --test db/auth-lifecycle.integration.mjs` | PASS `1/1` in `45.2s` (`AUTH lifecycle PASS (AUTH-014/016/017/020/021)` on isolated Keycloak `26.8.3` + Mailpit + Chromium) |
| `pnpm verify:b021` (clean `apps/web/.next`) | PASS exit `0` (`eslint .`, 3 builds / 30 Next.js route entries, strict `typecheck`, `186/186` unit, `15/15` PG `19.0`, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, `test:local`, `check-tracker`) |
| `node --test db/multi-account.integration.mjs` | PASS `1/1` in `34.7s` (3 isolated Chromium contexts) |
| `node tools/local.mjs --studio-check` | PASS (`Studio PASS 1280` & `Studio PASS 375`) |
| `pnpm security:scan` | PASS (`0` findings, `SBOM components=308 sha256=5a65642551027fe9b4392c7406fa706ae51151862a6e35284bd8f06468df5d40`) |
| `pnpm check:asvs` | PASS (`11` mapped controls only) |
| `pnpm audit --audit-level=low` | PASS (`No known vulnerabilities found`) |

Note: `db/auth-matrix.integration.mjs` (`56.5s PASS`) and `db/reviewer-mfa.integration.mjs` (`72.35s PASS`) ran cleanly prior to Slice `0028` (untouched auth/MFA code paths).

## Slice `0027_b06_hardening.sql` & auth matrix rerun — `2026-12-21T03:47Z`

Base `fe25fafb0e487db86078d2ee1188dbd007fd534b` plus uncommitted working tree (all synthetic fixtures, zero live providers, `%LOCALAPPDATA%\MAN-FUND\local-db` untouched).

| Command | Observed |
|---|---|
| `node --test db/b06-hiring-vault.integration.mjs db/local-reviewer-upgrade.integration.mjs tools/local-lock.test.mjs` | PASS `4/4` (includes forged `planVersion: 99`, 15-min overlap `409 INTERVIEW_SLOT_CONFLICT`, cancel `400`/`409`/`200`, `DELETE` on `interview_plan_revision` blocked `42501 IMMUTABLE_REVISION_LEDGER`) |
| `node tools/audit-schema.mjs` | PASS (`56 tables, 432 columns, 16 definers. Inspect exceptions: []`; regenerated `docs/audit/B06_ER_DIAGRAM.mmd`) |
| `WRITE_EVIDENCE=1 node db/docker-parity.mjs` | PASS (`0001`–`0027`, `postgres@sha256:d11f64f5fe04413b7d4bf43d18aca59096bc6150926f310ee2b2dea9cfea8ba3`, `19.0 (Debian 19.0-2.pgdg13+1)`, updated `docs/evidence/B02-docker-parity.json`) |
| `node --test db/auth-matrix.integration.mjs` | PASS `1/1` in `56.5s` (`AUTH matrix PASS (AUTH-003/009/010/013/015/017/018/019/027/030)` on real isolated `quay.io/keycloak/keycloak:26.8.3` + disposable PG `19.0`). Initial runs caught test-fixture mismatches only (`invalid_grant` HTTP `400` per RFC 6749, Keycloak 26 `firstName`/`lastName`/`requiredActions: []`, `DUPLICATE_EXTERNAL_IDENTITY` `400`, `session/signin` `201`, `TRUST_SUSPENDED` lifecycle enum). |
| `pnpm verify:b021` (after clearing `apps/web/.next`) | PASS exit `0` (`eslint .`, 3 builds / 30 Next.js route entries incl. `/_not-found`, `typecheck`, `183/183` unit, `14/14` PG `19.0` integration incl. `AT-B06-PG` in `22.4s`, `4/4` contract, `3/3` client, `5/5` scaffold, `2/2` E2E, `test:local`, `check-tracker`) |
| `node --test db/multi-account.integration.mjs` | PASS `1/1` in `32.4s` (3 isolated Chromium contexts) |
| `node tools/local.mjs --studio-check` | PASS (`Studio PASS 1280` & `Studio PASS 375`) |
| `pnpm security:scan` | PASS (`0` findings, `SBOM components=308 sha256=5a65642551027fe9b4392c7406fa706ae51151862a6e35284bd8f06468df5d40`) |
| `pnpm check:asvs` | PASS (`11` mapped controls only) |
| `pnpm audit --audit-level=low` | PASS (`No known vulnerabilities found`) |

Notes: `db/reviewer-mfa.integration.mjs` was not rerun in this final pass (prior `2026-12-21` run passed `72.35s` in `docs/evidence/B05-reviewer-mfa.json` history; code paths untouched since). One early `docker-parity.mjs` run caught `APPLICATION_UPDATE_DENIED` on a raw test setup `UPDATE`, confirming `0025`'s `guard_application_update()` works strictly. Node emits `[MODULE_TYPELESS_PACKAGE_JSON]` warnings for `onboarding-machine.ts` and `workflow-machine.ts`.

## Earlier recovery pass (historical)

Base fe25fafb0e487db86078d2ee1188dbd007fd534b plus mixed working tree. [SHA-256 snapshot](B06_RECOVERY_SHA256.txt) lists this pass's source and test files. It excludes pre-existing work and is not a complete build artifact. All fixtures synthetic. No live sign-in, paid service, hosted CI or shared environment change.

PowerShell setup for the command rows below, from C:\manfund

~~~powershell
$env:Path="$env:ProgramData\nvm\v26.15.1;$env:LOCALAPPDATA\Programs\Python\Python314;$env:Path"
$env:STUDIO_PYTHON="$env:LOCALAPPDATA\Programs\Python\Python314\python.exe"
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
$env:NEXT_TELEMETRY_DISABLED='1'
~~~

| Command | Observed |
|---|---|
| node --test db/b05-opportunities.integration.mjs db/b06-hiring-vault.integration.mjs tools/oidc-flow.test.mjs | Baseline PASS 7/7 before added cases |
| pnpm verify:b021 | Final exit 0. Lint, production build, typecheck, 181 unit, 14 database, 4 health contract, 3 client, 5 scaffold, 2 E2E, worker and local startup, tracker. 209 tests across these groups. No hiring schema conformance claim. |
| node --test tools/oidc-flow.test.mjs tools/reviewer-mfa.test.mjs apps/web/lib/workflow-machine.test.mjs db/provider-mfa.integration.mjs db/local-reviewer-upgrade.integration.mjs | PASS 15/15 including fresh proof, denial, route restoration and saved upgrade backup |
| node --test db/reviewer-mfa.integration.mjs | PASS 1/1. Fresh isolated Keycloak 26.8.3, browser enrollment, invalid OTP rejection, return to Security, verified step-up, independent approval. Final 72.35 s. |
| node --test db/multi-account.integration.mjs | PASS 1/1, three Chromium contexts, public discovery, assessment, draft reload, apply, privacy, shortlist, chosen time, conversation and outsider denial. Owner review permission and candidate badge are synthetic fixtures. |
| node tools/local.mjs --studio-check | PASS 1280 and 375, suite includes axe checks, origin denial and logout on covered screens |
| node db/docker-parity.mjs | PASS PostgreSQL 19.0 linux/amd64, isolated replay to 25. Historical stored parity JSON untouched. |
| node tools/audit-schema.mjs | PASS disposable database, 55 tables and 422 columns. 14 definer functions, zero PUBLIC execute or search path exceptions. No diagram rendering claim. |
| pnpm security:scan | PASS 0 pattern findings, 308 SBOM components. No current registry-wide advisory audit. |
| pnpm check:asvs | PASS 11 mapped controls only |
| node --test db/b06-hiring-vault.integration.mjs | Final expanded assertions PASS 1/1 in 22.86 s. Identity and evidence 403, provisional pending work visible to both parties, outsider empty, stale update 409, withdrawal and distinct reapply, same-owner concurrent decisions 200/409 and one notice, confidential notes filtered, simultaneous message replay one row and notice, Vault race one ID, retry READY, revoked and expired grant invisible while adjacent live grant remains visible. |
| pnpm lint | PASS after schema generator array display adjustment |

Runs overlap. The final full run log was %TEMP%\mf-recovery-01a29675-36ca-764b-a11e-b66794a18321.log. Subsequent changes were extra integration assertions, schema diagram array display and documentation. Focused checks repeated. Historical failed checks included the following.

* Logout transaction cookie maxAge undefined instead of zero, malformed expiry and timestamp accepted, unready grant returned 201 instead of 403. A pending owner could enter the grant screen.
* Scheduling before shortlist returned 201 instead of 409. A past time returned 201 instead of 400. Missing identity returned 201 instead of 403. The original callback ignored the next screen.
* Applicant self-shortlist unexpectedly succeeded through restricted SQL. The red test also failed a concurrent aggregate run. After adding the role and field guard the focused test and full suite passed.
* One isolated Keycloak startup timed out while other suites ran. Separate runs passed without extending the timeout. Node emitted TypeScript module reparse warnings.
* [Authentication matrix](B06_TEST_MATRIX.md) and TESTS.csv list remaining gaps. No aggregate suite substitutes for a full requirement scenario.
