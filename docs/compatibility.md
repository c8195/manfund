# B01.2 compatibility review

**BLOCKED** as of 2026-12-18 UTC. The [inventory](../tools/toolchain.json) records one
Windows workstation. Only Node and pnpm are pinned in the project manifest.
The [offline preflight](evidence/B01-toolchain.txt) records commands and observations.

| Component | Local evidence | Outstanding verification |
|---|---|---|
| Git | 2.50.1.windows.1 on PATH | BLOCKED for current support |
| Node.js | 26.5.0 runs the harness. The binary reports no LTS label. | FAIL for LTS. Advisory review BLOCKED |
| Corepack | 0.37.0 downloaded pnpm into a fresh Corepack home at e8e9c85 | PASS on the same host. Independent machine BLOCKED |
| pnpm | 12.30.1 accepts the dependency-free frozen lock with scripts disabled | BLOCKED for upstream support and clean-machine reproduction |
| Docker Desktop | 4.103.0.249122 with CLI 29.9.3 and Compose 5.8.1. User listed images through a local pipe. No images were listed. | BLOCKED for engine readiness, eligibility and loopback isolation |
| PostgreSQL | 19.0 binaries. Existing service occupies 5432. psql requires full path. | BLOCKED for a disposable instance and matching CI major |
| Python | 3.14.0 on PATH | BLOCKED for support review. Keep separate from the Node runtime. |
| Browser | No browser baseline selected | BLOCKED for stable and CI browser parity |
| Prisma | No project dependency | BLOCKED for Node and database compatibility |
| Next.js | No project dependency | BLOCKED for Node compatibility |
| NestJS | No project dependency | BLOCKED for Node compatibility |
| Flutter | Outside the current web scope | BLOCKED for mobile parity |
| OpenAPI Generator | No generated client | BLOCKED for client compatibility |
| Playwright | No project dependency | BLOCKED for browser compatibility |
| External adapters | None implemented | BLOCKED for provider compatibility |

## Recheck

Use the offline environment in the preflight. Run
`pnpm install --offline --frozen-lockfile --ignore-scripts` and `pnpm run check:tools`.
The tests compare recorded observations with the project pins and reject approval
claims in this local inventory. They cannot authenticate evidence or establish support.

Before approval, review dated official release and advisory evidence, prove an eligible
isolated runtime and reproduce the install on a clean machine. Keep the existing database
untouched. Record any version change separately with test results and a reversal plan.

Run `node tools/check-lts.mjs` separately to evaluate the actual runtime.
The unit suite verifies rejection behavior even when the selected runtime fails.
See [the recheck](../DEVELOPER_NOTES.md#b012-recheck) for the same-host clone result.

### Node 24 candidate

A disposable copy passed the frozen install and 29 tests with Node 24.22.3
(Krypton) and pnpm 12.30.1. See the [trial](../DEVELOPER_NOTES.md#b012-candidate-trial).
The executable came from Codex. Independent installation, official support and
advisory review remain BLOCKED. The active 26.5.0 pin still fails the LTS check.
