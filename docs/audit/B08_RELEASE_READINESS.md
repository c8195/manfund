# MAN-FUND B08 Release Readiness Report

- **Base checkpoint:** `d4aa0d3` (`B07` offers, 8-step onboarding, Vault docs, previews, roster, DAG board)
- **Migrations:** `0033_b08_privacy_safety_ratelimit.sql` & `0034_b08_incidents_budgets_release.sql` (schema `mf_governance`, 13 RLS-enforced tables; total `90 tables, 771 columns, 70 definers, 0 exceptions`)
- **Beta enrollment default:** **`CLOSED` (`enrollment_enabled = false`)** — requires two distinct named reviewer approvals matching the exact build SHA (`MF-182`).
- **Overall production / pilot status:** **`HOLD / NOT READY FOR LIVE B09 PILOT`** until human review, live external providers, Cloudflare/WAF edge deployment, clean VM, legal/privacy sign-off, and exact build-SHA approvals are completed.

## Implemented B08 Controls (14 `MF-*` Cards + Parent `B08`)

- `MF-013` / `MF-176`: Separate privacy export / withdrawal / deletion requests, regeneration against current rights (excludes other participants' private messages), retention policy matrix (raw originals excluded from backups), and 7-day case-scoped appeal hold before purge.
- `MF-016`: Zero-new-infra PostgreSQL rolling-window rate limiter returning `429` + `Retry-After` even without edge proxy, keyed by account and hashed network.
- `MF-055` / `MF-151` / `MF-183`: Independent confidential whistleblower queue with SHA-256-hashed 16-digit receipt code, conflict-of-interest exclusion (named owners/delegates never see reporter, list, or evidence), and public `/transparency` policy v1.0.
- `MF-056`: Moderation hide separating classifier suggestions from human decisions + independent appeal reversal restoring authorized revision only.
- `MF-123`: Web-only privileged session guard rejecting spoofed `x-client: web` headers with durable `DENY` audit events.
- `MF-149` / `MF-174`: Leak incident triage revoking active preview tokens and routing attribution for human review (**no automatic ban**).
- `MF-172`: Backup & `pg_restore` drill re-applying `mf_governance.deletion_tombstone` before reconnecting clients so erased accounts remain `TRUST_SUSPENDED`.
- `MF-178`: Cohort budget high-watermark circuit-breaker pausing optional media & new invitations while preserving safety reports, withdrawals, and account recovery.
- `MF-181` / `T13`: Local Node 26 synthetic benchmark (`10` vs `30` concurrent requests, warm & cold) recorded in `docs/evidence/B08-load-benchmark.json`. **Caveat:** local single-machine runs do **not** prove multi-thousand-user capacity.
- `MF-182`: Default-closed beta gate tied to exact build SHA + named approvals.

## Open Gates Before `B09` Controlled Pilot

1. Human review & commit of this `B08` slice over `d4aa0d3` (preserving 5 untracked seed refs and `reference/`).
2. Founder sign-off on `DEF-004` policy decision, `REC-10` (real SEB/lockdown client proof), `REC-11` (real R2 storage attestation), and `REC-13` legacy evidence provenance.
3. Live external provider configuration & legal review: Cloudflare WAF/Turnstile/R2, DLT SMS OTP, production SMTP SPF/DKIM/DMARC, privacy/retention counsel sign-off, clean staging VM, hosted CI, and 2 distinct named `MF-182` approvals for the release SHA.
