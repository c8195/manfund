# MF-182 Release Signoff & Dual-Review Gate Runbook

**Requirement:** `MF-182` (`B08` Release Readiness) & `B09` Auto-Stop Kill-Switch  
**Database Contract:** `mf_governance.release_gate`, `mf_governance.release_approval`, `mf_governance.check_beta_gate(p_build_sha)` (`db/migrations/0034_b08_incidents_budgets_release.sql`), `mf_pilot.evaluate_pilot_kill_switch(p_build_sha)` (`db/migrations/0035_b09_pilot_ops.sql`), and `mf_governance.require_privileged_operator` (`db/migrations/0036_b07_b09_hardening.sql`).  
**CLI Gate Tool:** `tools/release-signoff-gate.mjs`

---

## 1. Default-Closed Invariant

Live beta enrollment (`B09`) is **CLOSED by default** (`enrollmentOpen: false`, `reason: 'BETA_GATE_CLOSED'`). Even when `enrollment_enabled` is configured to `true`, `check_beta_gate(p_build_sha)` and `evaluate_pilot_kill_switch(p_build_sha)` fail closed unless **all** of the following hold simultaneously:

1. **Exact `build_sha` match:** `release_gate.build_sha` (7–64 non-whitespace chars) matches the exact deployed Git commit SHA. Any code, migration, or dependency edit produces a new SHA, automatically closing enrollment until re-approved.
2. **Dual distinct named approvals:** At least `2` distinct reviewers (`reviewer_id`) have recorded non-revoked rows in `mf_governance.release_approval` for that exact `build_sha` via fresh MFA (`<= 5` minutes) and a real DB `governance` capability grant.
3. **Mandatory post-H10 evidence gates passed:** `pg19`, `dockerParity`, `zap`, `axe`, and `backupDrill` (plus `T01`–`T14` and `k6` pilot SLO) are all `PASS` for the exact `build_sha`.
4. **Zero open HIGH/CRITICAL leak incidents:** `mf_governance.security_incident` has zero `OPEN` rows with severity `HIGH` or `CRITICAL`.
5. **Fresh recovery drill (`<= 7` days):** `mf_pilot.pilot_recovery_check` has a verified tombstone replay check (`tombstones_verified = true`) within the last 7 days.
6. **Budget headroom active:** `mf_governance.cohort_budget_state.high_watermark_paused = false`.

---

## 2. Mandatory Post-H10 Pre-Signoff Evidence Gates

Before any reviewer signs off a candidate `build_sha`, execute and archive outputs for:

1. **Clean-checkout & lightweight gates:**
   - `node tools/clean-checkout-repro.mjs --execute`
   - `node tools/check-migrations.mjs`, `node tools/check-openapi-drift.mjs`, `node tools/check-proxy-openapi-parity.mjs`, `node tools/check-asvs.mjs --release`
   - `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm security:scan`
2. **PostgreSQL 19 & Docker parity:**
   - `pnpm test:integration`, `pnpm test:e2e`, `node db/docker-parity.mjs`
3. **`T01`–`T14` Cross-Module Acceptance & `k6` SLO:**
   - Live `T01`–`T14` integration/browser suite and `infra/load/k6-pilot-slo.js` (`10`/`20`/`30` concurrent VUs, `< 500ms` read p95, `< 800ms` write p95, `< 1%` error rate — never extrapolate local runs to multi-thousand-user claims).
4. **OWASP ZAP passive baseline (`R63`):**
   - `node tools/zap-baseline.mjs --target http://127.0.0.1:3000 --execute` (passive `zap-baseline.py` only against `infra/security/zap-baseline.conf`; zero unignored `Medium`/`High` alerts).
5. **`axe-core` WCAG 2.2 AA full matrix sweep (`R62`):**
   - `node tools/axe-wcag-sweep.mjs --base http://127.0.0.1:3000 --execute` across all `57` App Router pages × `light`/`dark` × `en`/`hi`/`te`/`ta` × `1280`/`375` (`0` critical/serious violations, `0` horizontal overflow, `0` raw-UUID inputs on non-sandbox routes).
6. **Backup/restore & tombstone drill:**
   - `node tools/backup-restore-drill.mjs --execute-pg` against disposable `manfund_synthetic` (never `AppData\Local\MAN-FUND\local-db`) and record via `/admin/pilot`.

---

## 3. Dual-Review Approval Procedure (`/admin/governance`)

1. Two distinct operators with active `mf_profile.admin_capability('governance')` grants authenticate and complete fresh MFA step-up (`/settings/security`, valid for 5 minutes).
2. Open `/admin/governance` on the isolated admin origin (`MANFUND_ADMIN_HOST`, never the public origin).
3. Enter the exact candidate `build_sha` (`git rev-parse --short=7 HEAD` or full 40-char SHA).
4. Reviewer 1 records approval (`POST /api/proxy/governance/release/approve` with `{ buildSha, roleLabel }`).
5. Reviewer 2 (distinct `account_id`) records approval for the same `buildSha`.
6. Configure gate `enrollmentEnabled: true` (`POST /api/proxy/governance/release/gate`) with explicit `rollbackOwner` and signoff notes.
7. Verify locally before enabling pilot cohort enrollment:
   ```powershell
   node tools/release-signoff-gate.mjs --sha <buildSha> --signoff <path-to-signoff.json> --require-open --json
   ```

---

## 4. Immediate Revocation & Kill-Switch Reversal

To close beta enrollment immediately (zero data loss, existing users preserved for safety/withdrawal/recovery):

- **Revoke one reviewer's approval:** Use `/admin/governance` -> **Revoke approval** (`POST /api/proxy/governance/release/revoke` with `{ buildSha, reviewerId }`). Dropping below `2` approvals immediately flips `check_beta_gate` to `BETA_GATE_CLOSED`.
- **Disable gate directly:** Call `POST /api/proxy/governance/release/gate` with `{ buildSha, enrollmentEnabled: false }`.
- **Incident containment:** Opening a `HIGH` or `CRITICAL` leak incident (`POST /api/proxy/governance/incidents/leak`) automatically revokes project preview tokens (never auto-bans) and trips `OPEN_LEAK_INCIDENT` in `evaluate_pilot_kill_switch`.
- **Blue-green rollback:** Swap Caddy upstream back to the previous verified color per `docs/ops/DEPLOYMENT_BLUE_GREEN_AND_STAGING.md`.
