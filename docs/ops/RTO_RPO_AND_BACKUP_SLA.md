# RTO, RPO & Automated Backup SLA (MAN-FUND)

Aligned to the 264-page **MAN-FUND Engineering Master** baseline and CERT-In / DPDP Act operational requirements:

| Metric | Target SLA | Verification Mechanism |
|---|---|---|
| **RTO** (Recovery Time Objective) | `<= 24 hours` (`86,400,000 ms`) | Timed restore + tombstone drill logged in `mf_platform.backup_verification_log` |
| **RPO** (Recovery Point Objective) | `<= 24 hours` (`86,400 s`) | Daily automated encrypted backup manifest age check (`tools/backup-verify.mjs`) |
| **ICT Log Retention Floor** | `>= 180 days` | Enforced in `0061` `drop_expired_partitions` & `tools/archive-retention.mjs` |
| **Post-Restore Erasure Safety** | `100%` tombstones replayed | `mf_governance.apply_deletion_tombstones()` executed before reopening traffic |
| **Pre-Investment Budget** | `₹0 / month` local/dev | Local encrypted dump verification (`--dry-run` / disposable clusters only; NEVER touch `local-db`) |

## Operational Cadence
1. Automated backup job dumps PostgreSQL (`pg_dump -Fc`), encrypts with the active AES-256-GCM key (`KeyRing`), and computes a SHA-256 manifest.
2. `tools/backup-verify.mjs` validates manifest integrity, file digest, and SLA thresholds (`rto_ms <= 86400000`, `rpo_s <= 86400`).
3. Weekly restore drill runs against a fresh disposable cluster (`db/backup-restore.integration.mjs`) and replays `mf_governance.deletion_tombstone` rows before recording pass telemetry.
