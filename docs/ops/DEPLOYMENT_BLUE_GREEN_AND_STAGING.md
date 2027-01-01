# Staging, Blue-Green Deployment & Automated Rollback

## Staging Environment
Use `docker-compose.staging.yml` with secrets supplied externally (never commit `.env.staging`):
- Isolated `manfund_internal` (`internal: true`) network for PostgreSQL, API, realtime, worker, optional Valkey, and optional GlitchTip.
- Edge tier (`caddy` + `web` + `keycloak` using `infra/keycloak/manfund-realm.prod.json`).
- Non-root multi-stage images: `infra/docker/Dockerfile.{api,realtime,worker,web}`.

## Blue-Green Deployment Workflow
1. Check migration safety with `classifyMigrationForBlueGreen(sql)` (`infra/deploy/blue-green-swap.mjs`). Destructive DDL (`DROP TABLE`, `DROP COLUMN`, `TRUNCATE`, `RENAME COLUMN`) must run in a separate contract release **after** traffic has drained.
2. Start candidate color (`green` when `blue` is active).
3. Run health/smoke checks (`/api/v1/health/live`, `/api/v1/health/ready`).
4. If both succeed, swap Caddy upstream to the candidate color (`action: 'SWAP'`).
5. On any failure or fast-burn alert (`ManfundErrorBudgetFastBurn`), execute immediate rollback to the previous color (`action: 'ROLLBACK'`).

## Supply Chain Security
- `.github/dependabot.yml` and `renovate.json` keep npm, Actions, and Docker images updated weekly.
- `.github/workflows/release-supply-chain.yml` runs `gitleaks`, builds each service image, fails CI on `CRITICAL`/`HIGH` `Trivy` findings, and supports opt-in keyless **`sigstore/cosign`** image signing when a registry is configured.
