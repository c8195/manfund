# MAN-FUND Non-Synthetic Staging Database Path (J20)

This directory provides the reviewed, deterministic bootstrap and upgrade path for
non-synthetic databases (`manfund_staging`, pilot, production) while leaving
`db/migrations/0001_bootstrap.sql` through `0066_reassessment_fixes.sql` and
`db/seeds/synthetic.sql` untouched for local synthetic development and audit history.

## Files

- `baseline-v66.sql` — Clean PostgreSQL 19 schema v66 baseline (`pg_dump --schema-only`
  without `mf_fixture`) plus the 19 reference configuration tables (film craft taxonomy,
  age-assurance defaults, transparency policies, feature flags, closed federation gates,
  `mf_meta.schema_version` `1..66`). Zero synthetic accounts or fixture rows.
- `non-synthetic-runtime-guards.sql` — Refuses `manfund_synthetic`, creates
  `mf_meta.runtime_profile`, `mf_meta.staging_migration_history`, and
  `mf_meta.is_release_database()`, and rewrites the 73 live `SECURITY DEFINER` routines
  whose bodies previously checked `current_database() <> 'manfund_synthetic'`.
  Intentionally preserves:
  - `mf_sandbox.revoke_release_access()` (refuses synthetic; revokes `mf_sandbox` on staging/prod)
  - `mf_identity.apply_local_reviewer(bytea)` (local offline bootstrap only; `EXECUTE` revoked from `mf_auth`)
- `roles-and-grants.sql` — Idempotent least-privilege roles (`mf_probe`, `mf_auth`,
  `mf_processor`) and grants with zero passwords, zero `trust` auth, and zero
  `manfund_synthetic` literals. Also revokes `PUBLIC` privileges on all `mf_*` objects.
- `bootstrap.mjs` — Transactional, advisory-locked bootstrapper, incremental upgrade
  runner (with checksum verification and atomic rollback on failure), and full
  catalog diff utility (roles, privileges, policies, routines, constraints, extensions,
  indexes, schemas, tables, sequences, triggers).

## Security Invariants

1. `bootstrapStagingDatabase` and `applyStagingUpgrade` fail closed on `manfund_synthetic`,
   any URL containing `manfund_synthetic`, saved `local-db`, and non-release profiles.
2. Release-mode runtime modules (`MANFUND_MODE=staging|pilot|production`) use
   `databaseIdentityGuardSql()` from `packages/platform/runtime-config.mjs`, which enforces
   `current_database() <> 'manfund_synthetic' AND mf_meta.is_release_database()`.
3. Local/test mode continues to enforce `current_database() = 'manfund_synthetic'` verbatim.
4. `mf_sandbox` is revoked from `mf_auth` via `SELECT mf_sandbox.revoke_release_access();`.
5. `mf_identity.apply_local_reviewer(bytea)` is revoked from `mf_auth` and refuses non-synthetic DBs.
6. Set role passwords out-of-band via your secret manager (`ALTER ROLE ... PASSWORD ...`).
   Never commit passwords or `trust` `pg_hba.conf` rules.

## Verification

Run the real PostgreSQL 19 staging drill:

```powershell
$env:Path = "C:\ProgramData\nvm\v26.15.1;$env:Path"
$env:PG_BIN = 'C:\Program Files\PostgreSQL\19\bin'
node --test --test-reporter=spec db/j20-staging-bootstrap.integration.mjs
```

## Rollback

- Empty bootstrap failure rolls back cleanly inside its single transaction.
- Interrupted incremental migration rolls back atomically to the last committed version in
  `mf_meta.schema_version` / `mf_meta.staging_migration_history`.
- Disaster recovery uses `pg_dump -Fc` / `pg_restore` into a clean target cluster, verified
  by schema version, RLS/FORCE RLS, grants, and functional auth/realtime/domain smoke.
