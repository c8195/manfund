# MAN-FUND — Active Session Handoff

- **Active ticket:** `B09` (local Pilot Ops & `T14` verified; **live controlled pilot enrollment remains `BLOCKED` / `CLOSED`**).
- **Last verified revision:** **`3ed19fa`** (`B08`) + this `B09` (`0035`) checkpoint (clean working tree once committed; 5 untracked seed refs and `reference/` preserved untouched).
- **Historical log:** Archived intact at [docs/archive/SESSION_HANDOFF_HISTORY.md](docs/archive/SESSION_HANDOFF_HISTORY.md).

## Current Milestone Summary (`FEATURE_TRACKER.csv` — 209 rows)

| Wave | Status | Migrations / Commit |
| --- | --- | --- |
| `B01`–`B05` | `REVIEW` (65/65) | `0001`–`0020` (`198a650`) |
| `B06` | `4 REVIEW`, `8 IN_PROGRESS`, `5 BLOCKED` *(external/policy gates)* | `0021`–`0030` (`481846e`) |
| `B07` | `REVIEW` (15/15) | `0031`–`0032` (`d4aa0d3`) |
| `B08` | `REVIEW` (15/15) — **beta gate default `CLOSED`** | `0033`–`0034` (`3ed19fa`) |
| `B09` | **`BLOCKED`** *(local `T14`/kill-switch verified; live pilot gated)* | `0035` *(this commit)* |
| `Later` / `Excluded` | `DEFERRED` (76 post-pilot + 20 `ADR-012` financial excluded) | — |

## Verified Local Baseline (`0001`–`0035`)

- Schema: `96 tables, 819 columns, 78 SECURITY DEFINER functions, 0 exceptions` (`node tools/audit-schema.mjs`).
- Docker `postgres:19.0` replay parity: `PASS` (`0001`–`0035`, forced RLS verified).
- Integration suites: `B06` + `0028` + `B07` + `B08` + `B09 T14` → `5/5 PASS`; `backup-restore` + deletion tombstone drill → `PASS` (`RTO=2099ms`).
- Unit suites: `packages/engagements` (`5/5`), `packages/governance` (`4/4`), `packages/pilot` (`2/2`).
- Load benchmark (`tools/load-test-b08.mjs`): `0` errors (`warm10 p95=7.13ms`, `warm30 p95=21.22ms`, local single-machine only).
- Quality & security: `pnpm lint`, `typecheck`, `@manfund/api build`, `@manfund/web build` (`36` routes), `studio-check` (`1280` & `375`), `security:scan` (`0` findings, `312` SBOM), `check:asvs` (`11` controls), `pnpm audit --audit-level=moderate` (`0` vulns).

## Local Database Note

Saved `%LOCALAPPDATA%\MAN-FUND\local-db` is never modified automatically. Before starting `.\tools\studio.ps1`:

```powershell
.\tools\setup-local-reviewer.ps1 -UpgradeOnly
.\tools\studio.ps1
```

## Exact Next Safe Action

1. Walk through the app locally using `.\tools\studio.ps1` and the test checklist in `walkthrough.md`.
2. Resolve the external/policy gates in [docs/pilot/B09_PILOT_RUNBOOK.md](docs/pilot/B09_PILOT_RUNBOOK.md) (`DEF-004`, `REC-10` lockdown client, `REC-11` R2 storage, `REC-13` provenance, live Keycloak/SMTP/DLT SMS/Cloudflare, legal review, hosted CI, and 2 distinct `MF-182` approvals for the exact release SHA) before authorizing any live `B09` pilot cohort.
3. Exact recovery check: `node --test packages/pilot/pilot.test.mjs db/b09-pilot.integration.mjs`.
