# B01–B09 local stabilization, 22 December 2026

Scope: finish the local hardening already present after B09; preserve the user's uncommitted application work. B09 live enrollment stays CLOSED. This is synthetic local verification, not production acceptance.

Base Git revision: `5577fef0ae297548aa4cb9ad3867152d58732e20` plus preserved uncommitted changes. [Complete working-tree file inventory](../evidence/B09-stabilization-files.txt). No commit or push was performed.

## Change and failure evidence

- Revoked crew could update an assigned task: regression returned 200 instead of 403. Migration 0036 now rechecks active membership before mutation; the test also proves the task remains unchanged after denial.
- Ordinary MFA users could read pilot overview data: regression returned 200 instead of 403. Pilot reads and mutations now share the timed database capability plus fresh MFA boundary.
- Validation errors released open transactions in engagements, governance and pilot adapters. All three now roll back before releasing the connection; a failed rollback discards it. Six focused unit tests cover these paths.
- Task-board dependency edges disclosed identifiers for tasks outside the crew member's projection. The failing PostgreSQL regression now passes with both endpoints filtered to visible tasks.
- Governance described a read-only view but enabled approval buttons. Chromium reproduced the enabled button. Actions now disable without permission, and the pilot console hides its controls when access is denied. Desktop and mobile checks pass.
- The release API inventory omitted members, document revisions and task read/status routes added by 0036. The inventory regression failed on GET /members and passes after adding the five missing paths.
- A final mutation-boundary review found that the kill switch was informational: actual enrollment still returned 201 while the gate was closed or a HIGH leak was open. Both new regressions failed. Migration 0036 now evaluates the cohort's release proof inside enrollment, returns a durable audited denial, and changes no cohort rows. The API maps this to 403. Direct RPC and HTTP denial, unchanged denominators and valid-proof enrollment PASS 5 in the focused B09 suite. The UI disables enrollment while stopped and queries the same selected build SHA.
- Offline export included downloaded research and failed with Git ENOBUFS before its filter ran. Git now excludes the reference tree and five root reference files during enumeration. The current source list contains 446 files and zero reference-tree entries at the time of that check. Source-selection tests pass; later documentation adds files to this count.

No dependency or lockfile change is required. Existing source and reference material is retained. Migration 0036 is uncommitted and builds on synthetic schema 35; old migrations remain unchanged. Saved owner data is not migrated or reseeded.

## Commands and observed results

Commands run from C:\manfund in PowerShell with this local tool environment:

```powershell
$env:Path='C:\ProgramData\nvm\v26.15.1;C:\Users\Admin\AppData\Local\Programs\Python\Python314;'+$env:Path
$env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
$env:STUDIO_PYTHON='C:\Users\Admin\AppData\Local\Programs\Python\Python314\python.exe'
$env:COREPACK_ENABLE_NETWORK='0'
$env:PNPM_CONFIG_OFFLINE='true'
```

| Command | Observed result |
| --- | --- |
| `node --test packages/governance/transaction-cleanup.test.mjs db/b07-engagements.integration.mjs db/b08-governance.integration.mjs db/b09-pilot.integration.mjs` | Final PASS 15 tests after enrollment repair, including denial and no-change assertions. Initial baseline PASS 13. |
| `node --test db/b07-b09-browser.integration.mjs` | Final PASS 1 Chromium fixture at 1280×800 and 375×812; public receipt lookup, privileged/ordinary sessions, persisted cohorts, disabled approval and stopped-enrollment controls, denied pilot console. A test attempt first failed because saving a cohort collapses the optional form; the test now reopens the form before entering the next input. No browser egress allowed. |
| `node --test db/backup-restore.integration.mjs db/local-reviewer-upgrade.integration.mjs db/returning-user.integration.mjs` | PASS 3; restore and deletion tombstones RTO 1848ms; stopped upgrade backup and returning-user persistence. |
| `node --test tools/b09-contract.test.mjs tools/offline-bundle.test.mjs packages/governance/transaction-cleanup.test.mjs` | PASS 12 before the additional Git enumeration regression; the expanded bundle suite separately PASS 6. |
| `pnpm contract:check` | PASS 4 health contract tests. |
| `pnpm client:check` | PASS 3 generated health-client tests and TypeScript check; no generated-client diff. |
| `pnpm test:scaffold` | PASS 5 web/API/worker scaffold tests. |
| `pnpm test:e2e` | PASS 2 after supplying PG_BIN; initial missing-PG_BIN invocation failed with initdb ENOENT. |
| `pnpm security:scan` | PASS zero findings; 312 SBOM components. |
| `pnpm check:asvs` | PASS configured 11-control matrix; not a full independent security assessment. |
| `node tools/local.mjs --studio-check` | PASS Studio 1280 and 375: general application/browser and configured axe-core accessibility smoke checks against a disposable local database. |
| `node tools/load-test-b08.mjs` | PASS local 10/30 concurrent request benchmark; zero errors; warm10 p95 6.29ms, warm30 p95 14.31ms. This is not production capacity proof. Updated docs/evidence/B08-load-benchmark.json. |
| `node tools/audit-schema.mjs` | 96 tables, 819 columns, 90 definers, zero reported exceptions. |
| `$env:WRITE_EVIDENCE='1'; node db/docker-parity.mjs` | PASS cached PostgreSQL 19, migrations 0001–0036 replayed; no network or published ports. Evidence: docs/evidence/B02-docker-parity.json. |
| `pnpm test:phase123` | First aggregate: 5 PASS, 1 FAIL. Matrix, multi-account, grandfathering/qualifications, returning-user and real provider MFA/recovery/revocation passed. Registration lifecycle readiness timed out under concurrent heavy verification. |
| `node --test db/auth-lifecycle.integration.mjs` | PASS 1 standalone (74.19 seconds), covering registration, email verification and interrupted/expired-link scenarios. Together with the aggregate, all six suites have observed successful output. |
| `node --test db/b09-pilot.integration.mjs` after the enrollment repair | PASS 5, including closed-gate and active-leak mutation denials plus direct-RPC bypass denial. The final full repository rerun also passed after this repair. |
| `$env:MANFUND_OFFLINE_BUNDLE=Join-Path $env:TEMP 'manfund-b09-offline-20261222-final'; pnpm test:bundle:restore` | First exported code snapshot PASS 1, 545.59 seconds, using bundled runtimes and empty dependency stores with networking disabled. Exported 312 packages; tested manifest SHA256 22043d42a0796bf9614fa16d088c7531646a18dbd4bc8c189bbfe6903a9545b8. This preceded the final enrollment mutation repair; the refreshed current-code bundle must be retested. |
| Same command after refreshing the current-code bundle | PASS 1, exit 0, 559.08 seconds. Manifest `e746dae337b05e91b4b9d4198538de276c8b35d089f6837b2076ca47c9b9452c`; all 359 selected runtime/configuration files match the current checkout. Bundled runtimes restored into empty package stores and built/smoke-tested offline. This is the same Windows host, not a separate clean VM. Full restore log: `$env:TEMP\manfund-b09-offline-restore-final.log`. |
| `pnpm verify:b021` | Final post-enrollment-repair run PASS, exit 0: lint; API/worker/web builds; type checks; 211 unit checks; 25 PostgreSQL checks; 4 health contract, 3 generated client, 5 scaffold, 2 E2E checks; startup/cleanup and tracker validation. Earlier parallel runs failed at real upload scan: PENDING_SCAN instead of CLEARED. Docker was initially unavailable; later failures coincided with heavy concurrent fixtures and low available RAM. Direct offline scanner run returned stdin: OK, and the real upload regression passed in the serialized run. |

The integration script now uses `--test-concurrency=1` so disposable clusters and scanner initialization fit the local machine's memory budget. Provider/browser runs must not overlap a rebuild of apps/web/.next.

Runtime-source integrity check PASS: all 359 runtime/configuration files selected from apps, packages, tools, db, clients, openapi, infra and root build configuration match the refreshed bundle byte-for-byte. Source fingerprint: `7a3c7534ad8b7629a55c20483a109d7c024060fcaa167a1f6d9d029aa787df51`. Refreshed manifest SHA256: `e746dae337b05e91b4b9d4198538de276c8b35d089f6837b2076ca47c9b9452c`. Later continuity/report updates change documentation only; this tested bundle remains a frozen code snapshot with its pre-acceptance notes.

## Remaining verification and release gates

- Final serialized repository check after enrollment mutation repair PASS, exit 0 (211 unit and 25 PostgreSQL checks). The earlier failed runs remain recorded above.
- Export, refresh and current-code empty-store restore PASS. The first export's ENOBUFS failure is retained as historical evidence. The frozen bundle contains its pre-acceptance documentation; this report and the repository tracker contain the subsequent observed acceptance results.
- Separate clean Windows VM, physical authenticators, live identity/SMS/mail/storage providers, independent production security/load review and human acceptance: NOT RUN or BLOCKED. Local desktop/mobile Chromium and an empty-store restore are not separate-device or VM proof.
- B06 requirement-level gaps are retained where complete acceptance was not observed, including independent hiring reviewers, complete owner-specific contact disclosure, worker rejection denial, provisioning attestation and private metadata/search coverage. Aggregate module tests do not automatically satisfy every requirement.
- Live B09 remains BLOCKED by approved providers, confidential-client proof, policy/legal review, exact release evidence and two independent approvals. Hosted CI remains user-deferred; no remote is configured or required for local commits. No live invitations or external deliveries were enabled.

## Reversal and preservation

Preserve all current user edits, reference/, CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt. Revert only this hardening slice if needed. Retain immutable revisions and audit records. Any database that has applied 0036 needs a reviewed forward repair or a stopped, compatible backup restore followed by deletion-tombstone enforcement. Never downgrade a running database or reseed saved data.
