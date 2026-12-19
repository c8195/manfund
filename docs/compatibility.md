# B01.2 compatibility review

**Updated 2026-12-19 UTC.** Historical snapshot [toolchain.json](../tools/toolchain.json) and
[B01-toolchain.txt](evidence/B01-toolchain.txt) record the original `2026-12-18` offline baseline
(kept untouched for `check-toolchain.test.mjs`). Current upstream support and advisory checks are
recorded in [B01-upstream-support-2026-12-19.md](evidence/B01-upstream-support-2026-12-19.md).

**Overall B01.2 status: BLOCKED** solely until an officially supported Node LTS binary (`v26.15.1`
`Lithium`, Active LTS) is installed on the host and pinned, replacing `v26.5.0` (pre-LTS) and the
unexpected host PATH switch to `v27.0.0-alpha.0.4.0`.

| Component | Local / Pinned evidence | Upstream status & verification (2026-12-19) |
|---|---|---|
| Git | `2.50.1.windows.1` on PATH | Observed locally; support review pending |
| Node.js | Repo pin `26.5.0` (no LTS label; bundled copy still `26.5.0`). **Host `C:\Program Files\nodejs\node.exe` unexpectedly switched to `v27.0.0-alpha.0.4.0`.** `nvm` also has `v22.19.0` (`Jod` LTS). | **FAIL for LTS / BLOCKED.** Upstream Active LTS is **`v26.15.1` (`Lithium`, EOL 2029-04-30)**. `26.5.0` misses security releases `26.12.1`, `26.13.1`, `26.15.0`. Do not use `27.0.0-alpha.0.4.0`. |
| Corepack | `0.37.0` | PASS on same host (`e8e9c85`). Independent machine NOT RUN |
| pnpm | `12.30.1` | Latest in v12 line. Frozen offline install + supply-chain check PASS |
| Docker Desktop | `4.103.0.249122`, CLI `29.9.3`, Compose `5.8.1`, **Engine `29.10.2` (API `1.57`, linux/amd64)** | Engine verified running `2026-12-19` (`docker version` succeeded; 0 images pulled). Container/Testcontainers (`R23`) parity NOT RUN |
| PostgreSQL | `19.0` binaries (`C:\Program Files\PostgreSQL\19\bin`; `17` also installed). Existing service occupies `5432`. | Supported current major (`2026-11-19` to `2031-11-19`). Disposable local cluster PASS; CI container parity (`postgres:19`) NOT RUN |
| Python | `3.14.0` on PATH | Keep separate from Node runtime (Windows elevated standalone PG helper only) |
| Browser | No browser baseline selected | BLOCKED for Playwright stable and CI browser parity |
| Prisma (`R25`) | Not installed | Not yet adopted; evaluate before B03/domain persistence |
| Next.js (`R26`) | **`16.5.3`** in `apps/web` (upgraded from `16.2.11`) + `nanoid@3.3.20` override | **PASS `pnpm audit` (0 advisories)** and `pnpm verify:b021`. React/React DOM remain `19.2.7` (0 advisories; `19.3.1` latest). |
| NestJS (`R24`) | **`11.2.12`** in `apps/api` and `apps/worker` | **PASS `pnpm audit` (0 advisories)**. Latest v11 patch is `11.2.14`; major `12.7.3` exists (separate spike/ticket). |
| `pg` / `pg-protocol` | `pg@8.23.1` / `pg-protocol@1.16.1` | **Tracked advisory `CVE-2026-142201` (Medium, unpatched upstream).** NUL byte injection in `startup()` serializer. Mitigated by static loopback-only connection config; upgrade once patched > `8.23.1`. |
| ESLint / TypeScript | `eslint@10.17.0` (latest Dec 11, 2026), `typescript@5.9.3` (major `7.1.2` exists) | PASS `pnpm audit` (0 advisories) and `pnpm lint` / `pnpm typecheck`. `@types/node@22.20.7` skew noted (builds cleanly; align on Node `26.15.1` upgrade). |
| `brace-expansion` | Override `5.1.4` | Safe/patched against 5.0.x DoS CVEs (`5.1.6` latest); 0 advisories |
| Flutter (`R27`) | Outside current web scope | Deferred until web hiring gates pass |
| OpenAPI Generator (`R21`) | Custom subset generator `tools/generate-health-client.mjs` → `clients/health.mts` | PASS `pnpm client:check` and `pnpm contract:check`. Upstream R21 CLI remains unpinned/unevaluated |
| Playwright (`R22`) | Not installed | BLOCKED for browser E2E automation |
| External adapters | None implemented | Out of scope until local contract tests pass and pilot is approved |

## Recheck

With a matching `26.5.0` binary on PATH (until `26.15.1` LTS is installed and repinned):

```powershell
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'
$env:PNPM_CONFIG_OFFLINE='true'; $env:NEXT_TELEMETRY_DISABLED='1'; $env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm verify:b021
```

Run `node tools/check-lts.mjs` separately to evaluate the active Node runtime's LTS status.
Note: `manfund-offline-b021-complete-v2` snapshots commit `84bcf99` (`next@16.2.11`) and needs to be
rebuilt after committing the upgraded lockfile (and after installing Node `26.15.1` LTS).

### Node 24 candidate (historical)

A disposable copy previously passed the frozen install and 29 tests with Node `24.22.3`
(`Krypton`, Maintenance LTS) and pnpm `12.30.1`. See the [trial](../DEVELOPER_NOTES.md#b012-candidate-trial).
Prefer **`v26.15.1` (`Lithium`, Active LTS, EOL `2029-04-30`)** over `24.22.3` when repinning.
