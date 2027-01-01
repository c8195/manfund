Scan all source code under `C:\manfund\reference\` and compare it against the existing `C:\manfund` codebase, docs, and tracker to produce an exhaustive master implementation plan (`/plan`), goal specification (`/goal`), and self-contained copy-pasteable prompt for a new Antigravity session, without modifying application source code or databases.

Working directory: c:\manfund
Integrity mode: demo
The team must NOT: reuse existing tracker or crosswalk entries without verifying them against the actual C:\manfund and reference/ codebases

## Requirements

### R1. Exhaustive `reference/` and `C:\manfund` Codebase Comparison
Read and inventory every repository and source tree under `C:\manfund\reference\`, and compare each capability against the existing `C:\manfund` codebase (PostgreSQL migrations 0001–0041, 194 API proxy routes, 41 Next.js routes) and repository documents (`MASTER.md`, `FEATURE_TRACKER.csv`, `DECISIONS.md`, `CROSSWALK.csv`, `SOURCES.csv`, `REUSE.csv`, `TESTS.csv`, `SESSION_HANDOFF.md`, `AGENTS.md`, `docs/audit/`). Verify every tracker or crosswalk claim directly against the codebases.

### R2. Superset Master Implementation Plan (`/plan`) and Goal (`/goal`)
Produce an exhaustive, long-form `/plan` and `/goal` in `C:\Users\Admin\.gemini\antigravity\brain\522f9921-7a82-4ef3-94fe-023636c17234` to extend MAN-FUND into a superset of all `reference/` features consolidated into MAN-FUND's existing TypeScript/Node and PostgreSQL backend stack, with end-to-end backend security and production-grade code quality. Support copying code directly across all `reference/` repositories while explicitly documenting all resulting software license obligations (MIT, Apache, GPL, AGPL, `REUSE.csv`, and license-gated rows in `FEATURE_TRACKER.csv`). Keep the minimal frontend during backend completion and include Phase 2 (Flutter Android application) and Phase 3 (Web frontend) plans.

### R3. ADR-012 and Local Safety Guardrails
Keep ADR-012 exclusions (financial custody, escrow, payments, investment), B09 closed enrollment, and live external/paid operations disabled, while including non-executable interface placeholders in the plan for future phases. Preserve `C:\Users\Admin\AppData\Local\MAN-FUND\local-db`, keep secrets, private evidence, and real identity data out of the repository, and align all planned work with `AGENTS.md`.

### R4. Copy-Pasteable New-Session Prompt
Produce a complete, ready-to-paste prompt for starting a new Antigravity session that guides the next session to compare MAN-FUND and `reference/`, follow `AGENTS.md` and `REUSE.csv` governance, keep ADR-012 and live external/paid operations disabled, preserve `local-db`, and execute the phased superset implementation.

### R5. Read-Only Planning Constraint
Do not modify any application source code, database migrations, tracker CSVs, or local databases during this run; write plan, goal, and prompt artifacts only in `C:\Users\Admin\.gemini\antigravity\brain\522f9921-7a82-4ef3-94fe-023636c17234`.

## Verification Resources
- Existing `C:\manfund` codebase (migrations 0001–0041, API routes, Next.js routes), `AGENTS.md`, `MASTER.md`, `FEATURE_TRACKER.csv`, `DECISIONS.md`, `CROSSWALK.csv`, `SOURCES.csv`, `REUSE.csv`, `TESTS.csv`, `SESSION_HANDOFF.md`, `docs/audit/`, and `C:\manfund\reference\`.

## Acceptance Criteria

### Codebase Inventory & Verification
- [ ] Every repository and top-level project under `C:\manfund\reference\` is inventoried with verified file paths, architecture summary, and feature breakdown derived directly from reading its source files
- [ ] Every `reference/` feature is mapped against existing `C:\manfund` migrations (0001–0041), API routes, and Next.js routes (present, partial, or missing/superset-new), with `FEATURE_TRACKER.csv` and `CROSSWALK.csv` entries verified against actual code
- [ ] License obligations (MIT, Apache, GPL, AGPL, `REUSE.csv` metadata, and `FEATURE_TRACKER.csv` license-gated rows) are documented per `reference/` repository and copied/ported module

### Superset Plan, Guardrails & Frontend Phases
- [ ] `/plan` artifact in `C:\Users\Admin\.gemini\antigravity\brain\522f9921-7a82-4ef3-94fe-023636c17234` details consolidating all `reference/` backend features into MAN-FUND's TypeScript/Node + PostgreSQL stack, including end-to-end backend security controls, migration/API phases, and verification gates
- [ ] ADR-012 exclusions (custody, escrow, payments, investment) and live external/paid operations remain disabled in the plan, with non-executable interface placeholders specified for future phases
- [ ] Minimal current frontend scope during backend completion, Phase 2 (Flutter Android app), and Phase 3 (Web frontend) are planned

### Goal, Prompt & Read-Only Safety
- [ ] `/goal` artifact and a self-contained copy-pasteable prompt for a new Antigravity session are saved in `C:\Users\Admin\.gemini\antigravity\brain\522f9921-7a82-4ef3-94fe-023636c17234`
- [ ] No files in `C:\manfund` or `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` are modified during this run
