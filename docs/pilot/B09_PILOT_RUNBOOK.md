# MAN-FUND B09 Controlled Pilot Launch Runbook

> **Status:** **`BLOCKED` — DO NOT ENABLE LIVE ENROLLMENT** until every checkbox below is verified by a named owner and recorded with evidence.
> **Cohort Target:** `50–100` adults (`18+`) across `5–10` independent productions (Hyderabad proposal, all-format, all-department; `300` synthetic capacity test).
> **Success Metric (`T14`):** `>= 60%` of distinct non-synthetic enrolled productions achieve at least one `MemberReady.v1` hire through all 8 Studio Vault onboarding steps inside the agreed observation window.

## 1. Free-Tier / `₹0` Monthly Cost Target Verification (`MASTER.md:276`)

| Service | Local Tested Stack | Proposed Pilot Tier | Free Quota / Limit | Pre-Launch Verification Required |
| --- | --- | --- | --- | --- |
| Identity Provider | Keycloak `26.8.3` (`manfund` realm) | Self-hosted container on existing hardware / free VM | CPU/RAM bounded | HTTPS reverse proxy + Google OAuth + WebAuthn/TOTP + recovery codes |
| Database | PostgreSQL `19.0` (`0001`–`0035`, forced RLS) | Self-hosted PG19 / free-tier managed PG | Storage cap recorded | Daily encrypted `pg_dump` + weekly `apply_deletion_tombstones()` drill |
| Email Verification | Mailpit (`R37`, loopback) | Resend / Postmark / SES free tier | Daily/monthly cap | Verified sender domain + SPF/DKIM/DMARC |
| Mobile OTP (SMS) | Local synthetic sandbox | DLT-registered Indian SMS (MSG91/Twilio/SNS) | Per-SMS billing — **hold until funded** | DLT header & template approval + rate limit (`MF-016`) |
| Edge / WAF / Storage | Local proxy + private quarantine | Cloudflare Free WAF/Tunnel + R2 private buckets | 10 GB R2 free tier | Separate quarantine vs cleared buckets; zero public quarantine URL |
| Malware Scanning | ClamAV `1.5.5` (`--network none`) + `sharp@0.35.6` | Dedicated local/container worker | Memory-bounded | EICAR smoke test + quarantine fail-closed verification |

## 2. Mandatory Pre-Launch Sign-Off Gates

- [ ] `DEF-004` policy signed off (`b05_admin` global capability vs per-case `officer_grant`).
- [ ] `REC-10` (`MF-122`) real confidential lockdown client proof verified on actual desktop + phone (`MASTER.md:287`).
- [ ] `REC-11` (`MF-119`) real R2 private storage policy attested.
- [ ] `REC-13` legacy application evidence provenance reviewed.
- [ ] Remaining `10/30` `AUTH-*` matrix cases verified on live HTTPS Keycloak realm.
- [ ] Privacy / DPDP / retention / 7-day appeal counsel review complete.
- [ ] Hosted CI pipeline green on exact release commit SHA.
- [ ] `backup-restore` drill receipt recorded in `mf_pilot.pilot_recovery_check` (`tombstones_verified = true`, `< 7 days`).
- [ ] **Two distinct named approvals** recorded in `mf_governance.release_approval` for the exact release build SHA (`MF-182`).
- [ ] `pilot_cohort` created, `5–10` real productions enrolled (`is_synthetic = false`), and cohort **frozen** (`mf_pilot.freeze_cohort`) before day 1.

## 3. Auto-Stop Kill-Switch & Rollback (`MASTER.md:116`)

Immediately **STOP** pilot enrollment (`mf_pilot.evaluate_pilot_kill_switch` enforces automatically) on:
1. Any `OPEN` `HIGH` or `CRITICAL` leak/security incident.
2. Any revoked or mismatched `MF-182` build-SHA approval.
3. Missing or stale (`> 7 days`) verified `backup_restore` + tombstone drill.
4. Any `MF-178` cohort high-watermark trigger (pauses optional media & new invites; preserves safety reports, withdrawals, and recovery).

**Rollback:** Keep additive schema migrations in place; disable enrollment via `release_gate.enrollment_enabled = false`, revoke affected preview tokens, preserve audit/tombstone logs, and restore only from a stopped verified backup followed immediately by `mf_governance.apply_deletion_tombstones()`.
