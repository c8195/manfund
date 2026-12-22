# MAN-FUND — Active Session Handoff

Finalized UTC: 2026-12-22T04:40:43Z.

- UTC: 2026-12-22T04:40:21.1969599Z
- Active ticket: B09 local stabilization through migration 0036.
- Change state: COMPLETE for this local hardening slice. B01–B09 requirement-level and production release acceptance remain open as listed below. Live B09 is BLOCKED/CLOSED; no next ticket started.
- Git revision: 5577fef0ae297548aa4cb9ad3867152d58732e20 plus preserved uncommitted user/stabilization changes. No commit, reset or push.
- Changed files: [complete working-tree inventory](docs/evidence/B09-stabilization-files.txt), including preexisting user work.
- Exact commands, results, red/green history and limitations: [stabilization report](docs/audit/B09_STABILIZATION_20261222.md).
- Prior continuity history: docs/archive/SESSION_HANDOFF_HISTORY.md.

## Observed verification

- `pnpm verify:b021` after the final enrollment repair: PASS, exit 0. Lint; all three builds/type checks; 211 unit; 25 PostgreSQL; 4 health contract; 3 generated-client; 5 scaffold; 2 E2E checks; startup/cleanup and tracker validation.
- Focused PostgreSQL/transaction cleanup command from the report: PASS 15.
- `node --test db/b07-b09-browser.integration.mjs`: PASS 1 at 1280×800 and 375×812, including ordinary-user denial, persisted cohorts and disabled stopped-enrollment controls.
- `node tools/local.mjs --studio-check`: PASS Studio 1280 and 375, including configured axe smoke checks.
- Auth matrix, multi-account, agreed plans/reusable qualifications, returning-user and native provider MFA/recovery/revocation fixtures: observed PASS. Registration lifecycle timed out during a busy aggregate run, then `node --test db/auth-lifecycle.integration.mjs` passed alone in 74.19 seconds.
- Backup/tombstone, explicit stopped-upgrade preservation and returning-user persistence: PASS 3, restore RTO 1848ms. No saved owner data touched.
- Docker PostgreSQL 19 migration replay 0001–0036: PASS after the final repair.
- Local 10/30-request benchmark: zero errors, warm10 p95 6.29ms and warm30 p95 14.31ms. Not production capacity proof.
- Secret scan: PASS zero findings, 312 SBOM components. Configured ASVS matrix PASS 11 controls; no independent full security assessment claimed.
- Last completed long-running command: `$env:MANFUND_OFFLINE_BUNDLE=Join-Path $env:TEMP 'manfund-b09-offline-20261222-final'; pnpm test:bundle:restore` — PASS 1, exit 0, 559.08 seconds. Empty package stores, bundled runtimes, offline install/build/smoke checks on this Windows host.
- Last validation command: `node tools/check-tracker.mjs; node tools/check-handoff.mjs; git diff --check` — PASS, exit 0. Secret scan and configured ASVS checks also PASS. A Git override initially misclassified Windows CRLF; the normal repository check passed, and no line endings were normalized. No test process remains running.

## Frozen offline artifact

`%TEMP%\manfund-b09-offline-20261222-final` contains 312 locked packages. Manifest SHA256:
`e746dae337b05e91b4b9d4198538de276c8b35d089f6837b2076ca47c9b9452c`.

All 359 selected runtime/configuration files match the checkout; fingerprint:
`7a3c7534ad8b7629a55c20483a109d7c024060fcaa167a1f6d9d029aa787df51`.

The bundle is a frozen code snapshot containing its pre-acceptance notes. The current repository report/tracker records its subsequent successful verification. This does not prove a separate clean Windows VM. Restore output: `$env:TEMP\manfund-b09-offline-restore-final.log`. Final repository output: `$env:TEMP\manfund-b09-verify-release-guard.log`.

## Preservation, compatibility and rollback

Migration 0036 extends the user's draft hardening migration. It now also rechecks membership, filters task dependency endpoints and enforces the actual enrollment stop inside the RPC. Denial returns 403 without adding a cohort row; its audit denial is committed. No historical migration, dependency pin, pnpm-lock.yaml or generated health client changed.

The saved owner database was not upgraded, reset or reseeded. After stopping its launcher with Ctrl+C, an operator can run `.\tools\setup-local-reviewer.ps1 -UpgradeOnly`, then `.\tools\studio.ps1`. Do not bypass the saved-database fingerprint guard. Tests verified stopped upgrade backup/preservation only on disposable data.

Preserve reference/, CROSSWALK.csv, EARLIER.md, Model.mmd, SOURCES.csv and TEAM.txt; none is exported as application source. Prefer reviewed forward repair for an applied migration. Preserve immutable revisions, audit records and deletion tombstones. Never revert to header-based privilege, reset user work or downgrade a running database.

## Blockers and tests NOT RUN

Exact B06 acceptance scenarios remain open for MF-086/096/098/119/124: independent hiring reviewers, full owner-specific disclosure, worker rejection denial, provisioning attestation and private search/metadata coverage. Do not replace these with aggregate PASS.

Separate clean Windows VM, physical authenticators/devices, live identity/SMS/mail/storage providers, approved confidential client, independent production security/load, privacy/policy review and human acceptance are NOT RUN/BLOCKED. Hosted CI is user-deferred; local-only development continues without a Git remote. Live B09 still needs exact release evidence and two independent approvals. No credentials or live external operations were added.

## Next safe action and exact command

Review the remaining acceptance gates; do not enable live enrollment or begin another ticket automatically. After applying the pinned local tool environment from the report:

```powershell
Import-Csv FEATURE_TRACKER.csv | Where-Object { $_.wave -in 'B06','B08','B09' -and $_.status -in 'IN_PROGRESS','BLOCKED' } | Select-Object id,feature,status,next_action
```
