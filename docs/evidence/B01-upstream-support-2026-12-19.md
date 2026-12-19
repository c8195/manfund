# B01 / B02 Dependency, Support & Advisory Check — 2026-12-19

**Observed UTC:** `2026-12-19T03:21:16Z`
**Base commit:** `8904baf75af49b2175118014218f1fbcb32509e9` (`main`)
**Application code changed:** **None** (only `apps/web/package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, and Next-generated `apps/web/next-env.d.ts`, plus docs/trackers/evidence).

## 1. Upstream Support & Runtime Findings

| Component | Local / Pinned | Upstream Status (2026-12-19) | Action / Disposition |
|---|---|---|---|
| **Node.js** | Repo pin `26.5.0` (bundled runtime `manfund-offline-b021-complete-v2/runtime/node.exe`, no LTS label). **Host PATH `C:\Program Files\nodejs\node.exe` unexpectedly changed to `v27.0.0-alpha.0.4.0` during this session.** `C:\ProgramData\nvm\v22.19.0\node.exe` (`Jod` LTS) also exists. | **`v26.15.1` (released 2026-12-17) is Active LTS (`Lithium`)**, entered Active LTS 2026-10-28, EOL 2029-04-30. `v26.15.0` (2026-12-07), `v26.13.1` (2026-11-10), and `v26.12.1` (2026-10-21) were **security releases** missing from `v26.5.0`. `v24` (`Krypton`) is Maintenance LTS (EOL 2028-04-30). | **BLOCKED (host runtime):** Do not overwrite global Node automatically. User must install **`v26.15.1` Active LTS** (or select it via nvm/Volta) and then repin `package.json`, `tools/toolchain.json`, `docs/evidence/B01-toolchain.txt`, and rebuild the offline bundle. Do not use `v27.0.0-alpha.0.4.0` for builds or releases. |
| **pnpm** | `12.30.1` | Latest in v12 line | Current; pin unchanged. |
| **Docker Desktop / Engine** | Desktop `4.103.0` (`249122`), CLI `29.9.3`, **Server Engine `29.10.2` (API `1.57`, linux/amd64)** | Now responding locally (`docker version` succeeded; `docker image ls` shows 0 local images). | Engine readiness **observed live**; container/Testcontainers (`R23`) parity remains **NOT RUN** (no images pulled yet). |
| **PostgreSQL** | `19.0` binaries (`C:\Program Files\PostgreSQL\19\bin`; `17` also installed). Existing service occupies port `5432`. | Released `2026-11-19`, **supported until `2031-11-19`**. | Supported current major. CI parity (`postgres:19` container) remains **NOT RUN**. |
| **Python** | `3.14.0` | Outside TypeScript runtime (Windows elevated standalone PG helper only) | Support review pending; unchanged. |
| **Git** | `2.50.1.windows.1` | On PATH | Unchanged. |
| **Next.js** | Upgraded `16.2.11` → **`16.5.3`** (exact pin) | Latest 16.x Active LTS release (npm latest `16.5.3`). Includes `postcss@8.5.23` and Dec 15, 2026 security fixes (`GHSA-4f2j-f7g9-g3gf`, `GHSA-rq6j-fh97-5944`) plus fixes for earlier 16.2–16.4 advisories. | **FIXED** (upgraded; zero advisories in `pnpm audit`). |
| **React / React DOM** | `19.2.7` | 0 advisories in `pnpm audit`; npm latest `19.3.1`. | Left at `19.2.7` (compatible peer for `next@16.5.3`, minimal change). |
| **NestJS** | `@nestjs/core`, `@nestjs/common`, `@nestjs/platform-express` at `11.2.12` | 0 advisories in `pnpm audit`; latest v11 patch `11.2.14`; major `12.7.3` exists. Already past `CVE-2026-102281` (`11.2.4`), `CVE-2026-54281` (`11.1.24`), `CVE-2026-35515` (`11.1.18`). | Left at `11.2.12` (major v12 migration requires a separate ticket/spike per Playbook §8). |
| **pg / pg-protocol** | `pg@8.23.1` / `pg-protocol@1.16.1` | Latest published on npm. **`CVE-2026-142201`** (Medium): NUL byte injection in `pg-protocol` `startup()` serializer (affects `pg <= 8.23.1`, `pg-protocol <= 1.16.1`). Not yet flagged by `pnpm audit` / no upstream patch released yet. | **MITIGATED / TRACKED:** Never pass untrusted input into connection parameters (`host`, `database`, `user`, `application_name`). Current harness uses static loopback literals only. Upgrade when patched > `8.23.1`. |
| **nanoid** | Transitive `<3.3.18` → pinned override **`3.3.20`** in `pnpm-workspace.yaml` | Fixes `GHSA-2v37-7h3g-55p8` (High: infinite loop when size is 0). | **FIXED** (0 advisories in `pnpm audit`). |
| **postcss** | Transitive via `next@16.5.3` → `8.5.23` | Fixes `GHSA-6g55-p6wh-862q`, `GHSA-r28c-9q8g-f849`, `GHSA-qx2v-qp2m-jg93`, `GHSA-fxqj-rqcc-2cmp`. | **FIXED** via `next@16.5.3`. |
| **brace-expansion** | Override `5.1.4` | Safe/patched against 5.0.x DoS CVEs; `5.1.6` also exists. | Retained `5.1.4` override. |
| **ESLint** | `10.17.0` | Latest (released 2026-12-11), 0 advisories. | Current. |
| **TypeScript** | `5.9.3` | Supported; npm latest `7.1.2` (major jump outside scope). | Left at `5.9.3`. |
| **`@types/node`** | `22.20.7` in `apps/api`, `apps/web`, `apps/worker` | Older major than Node 26 runtime (0 advisories, builds/typechecks cleanly). | Recorded skew; align when repinning to Node `26.15.1` LTS. |

## 2. `pnpm audit` Before vs After

- **Before (`next@16.2.11`):** **21 advisories** across 203 packages — `critical: 5`, `high: 5`, `moderate: 10`, `low: 1`, `info: 0`.
  - Critical: `GHSA-p293-qw3h-jr36`, `GHSA-2xp9-vwfh-vxw4`, `GHSA-vcvr-r3jv-pc5j`, `GHSA-2464-fhr4-w9xw`, `GHSA-673q-mjm6-r5xr` (all `next`).
  - High: `GHSA-6g55-p6wh-862q` (`postcss`), `GHSA-r28c-9q8g-f849` (`postcss`), `GHSA-2v37-7h3g-55p8` (`nanoid`), `GHSA-cjq9-62q9-8jv4` (`next`), `GHSA-p3m5-59mp-jv5r` (`next`).
  - Moderate: `postcss` (2), `next` (8).
  - Low: `GHSA-39w2-rjm5-chcv` (`next`).
- **After `next@16.5.3` + `nanoid@3.3.20` override:** **0 advisories** across 254 total dependencies (`dependencies: 111`, `devDependencies: 93`, `optionalDependencies: 51`) — `critical: 0`, `high: 0`, `moderate: 0`, `low: 0`, `info: 0`.

## 3. Verification Executed (with pinned Node `v26.5.0` on process PATH)

```powershell
$env:Path = 'C:\Users\Admin\manfund-offline-b021-complete-v2\runtime;' + $env:Path
$env:COREPACK_ENABLE_NETWORK='0'; $env:COREPACK_ENABLE_AUTO_PIN='0'; $env:COREPACK_DEFAULT_TO_LATEST='0'
$env:PNPM_CONFIG_OFFLINE='true'; $env:NEXT_TELEMETRY_DISABLED='1'; $env:PG_BIN='C:\Program Files\PostgreSQL\19\bin'
pnpm install --offline --frozen-lockfile --ignore-scripts
pnpm verify:b021
```

**Observed result:** exit `0` — `lint`, `build` (api, web `Next.js 16.5.3`, worker), `typecheck`, `test` (54/54), `test:integration` (2/2), `contract:check` (4/4), `client:check` (3/3 + strict compile), `test:scaffold` (5/5), `test:e2e` (2/2), `test:local` (worker + API + web + disposable PG + cleanup), and `node tools/check-tracker.mjs` (`PASS FEATURE_TRACKER.csv and TESTS.csv`).

**Offline bundle note:** Existing bundle `C:\Users\Admin\manfund-offline-b021-complete-v2` snapshots commit `84bcf99` (`next@16.2.11`) and must be rebuilt after committing the updated lockfile (and preferably after installing Node `26.15.1` LTS).

## 4. Immutable GitHub Actions SHAs Resolved (for next `B02` CI slice)

- `actions/checkout` (`v6.1.0`): `d23441a48e516b6c34aea4fa41551a30e30af803` (also `v6.0.3^{}`: `df4cb1c069e1874edd31b4311f1884172cec0e10`, `v4.4.0`: `11d5960a326750d5838078e36cf38b85af677262`)
- `pnpm/action-setup` (`v5.0.0^{}` / `v4.4.0^{}`): `fc06bc1257f339d1d5d8b3a19a8cae5388b55320`

## 5. Reversal

Restore `apps/web/package.json` (`next: "16.2.11"`), remove `nanoid: 3.3.20` from `pnpm-workspace.yaml`, regenerate `pnpm-lock.yaml`, and revert `apps/web/next-env.d.ts`. (Not recommended — reverts fixes for 21 known advisories.)
