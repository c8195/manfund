# B01 through B06 recovery baseline, 21 December 2026

Local main at fe25fafb0e487db86078d2ee1188dbd007fd534b plus uncommitted MFA, local tooling, B06, UI and package changes. HEAD alone cannot reproduce this work. No files staged or committed. B07 remains closed. The report below is historical.

The Downloads PDF and the archived copy identified below both hash to SHA-256 1DACFB936FBCD9B1923013E42850C03957E71FD412D5EF1498FEF8CAC1594B5C. No PDF is tracked in Git. Extracted B06 delivery order, pending review, concurrency and empty Vault language agree with MASTER.md Edition 01. This is a scope check, not page-by-page equivalence. The supplied brief's collaboration acceptance extends past B06 under the master. No candidate membership, offer or acceptance added.

[Inventory](B06_SYSTEM_INVENTORY.md) · [82-row crosswalk](B06_TRACEABILITY_MATRIX.md) · [architecture](B06_ARCHITECTURE_REVIEW.md) · [defects](DEFECT_REGISTER.md) · [readiness](B06_PRODUCTION_READINESS.md)

Default node was v27.0.0-alpha.0.4.0. Local tests use installed Node 26.15.1 and pnpm 12.30.1, PostgreSQL 19, Python 3.14 and cached Docker images. Configuration examples include identity, mail, SMS, scanning and object storage. Local secrets were not inventoried. GitHub Actions declares frozen install, audit, lint, build, typecheck, tests and Docker parity. No hosted run. No dependency or lockfile change by this repair.

---

# MAN-FUND Baseline Audit Report (`B01`–`B05`)

**Audit UTC:** `2026-12-20T11:25:00Z`  
**Git Branch / HEAD:** `main` @ `fc953b2` (`Record local review workflow checkpoint`; implementation checkpoints `588251b`, `6e704b3`, `5fe0d5b`, `f50a2a0`, `e543cb6`, `9dbf636`, `6f7fa6a`, `d3e32b3`, `9530f12`)  
**Specification Source:** `MAN-FUND-Final-PDF.pdf` (located at `C:/Users/Admin/.gemini/antigravity/brain/522f9921-7a82-4ef3-94fe-023636c17234/.user_uploaded/media_1797649421826_bd6bd31f.pdf`) and repo-local `MASTER.md` (`Edition 01 · 17 December 2026`)  
**Working Tree:** Clean tracked tree; 5 pre-existing untracked seed reference files preserved (`CROSSWALK.csv`, `EARLIER.md`, `Model.mmd`, `SOURCES.csv`, `TEAM.txt`).  
**Scope Boundary:** `B01`–`B05` audit only. `B06`–`B09` NOT authorized or started.

## 1. Actual Installed Stack (vs PDF Proposal)

| Layer | PDF Proposal | Actual Installed | Notes / Deviation |
|---|---|---|---|
| Runtime | Node.js LTS | `Node.js v26.15.1` (`C:\ProgramData\nvm\v26.15.1`) | Global `C:\Program Files\nodejs` is alpha `v27`; pinned Node must be prepended to `PATH`. |
| Package manager | Single workspace lockfile | `pnpm@12.30.1` (`pnpm-lock.yaml`, `pnpm-workspace.yaml`) | Zero audit advisories (`pnpm audit --audit-level=low`, 2026-12-20). |
| Frontend | Next.js / TypeScript | `next@16.5.3`, `react@19.2.7`, `xstate@5.33.5`, `@radix-ui/*`, `lucide-react@1.94.0`, `react-hook-form@7.93.0`, `zod@4.6.7`, `@uppy/core@6.4.0`, `@uppy/xhr-upload@6.0.1` | Uses Next.js 16 `proxy.ts` edge guard + XState v5 progressive onboarding machine. |
| Backend API | NestJS modular monolith + hexagonal DI | `@nestjs/*@11.2.12` thin Express middleware wrapper (`apps/api/src/bootstrap.ts`) | **Deviation:** Domain handlers are raw Node HTTP functions mounted via `app.use(...)`; no NestJS controllers, DI modules, global exception filter, or correlation-ID middleware yet. |
| Worker | Isolated background worker | `apps/worker/src/main.ts` (startup check stub) | **Deviation:** Real quarantine scan worker (`packages/uploads/postgres-worker.mjs`) is scheduled inside `tools/local.mjs`, not inside `apps/worker`. |
| Database / ORM | PostgreSQL + Prisma + custom SQL | `PostgreSQL 19.0` (`pg@8.23.1`, raw reviewed SQL migrations `0001`–`0019`, NO Prisma) | **Deviation:** Prisma omitted; raw SQL + forced RLS + `SECURITY DEFINER` gateways used directly. `pg@8.23.1` carries tracked `CVE-2026-142201` (Medium, mitigated by static loopback literals). |
| Auth / OIDC | External OIDC adapter (`R01`–`R03`) | Local Keycloak `26.8.3` (`R01`) + HttpOnly cookie BFF (`mf_session`, `mf_oidc_session`) + RS256 JWKS verification | Live Google/SMTP/SMS/R2 external accounts NOT enabled in repo. |
| Media / Search | `sharp` (`R18`), ClamAV (`R19`), PG FTS (`R60`) | `sharp@0.35.6`, zero-dep TCP ClamAV client, `tsvector` + GIN (`'simple'` config) | FFmpeg (`R17`) and R2 (`MF-130`) live cloud integration NOT RUN. |
| Testing | Unit, DB, contract, E2E, a11y | `node --test`, disposable PG 19 (`db/disposable.mjs`), Docker `postgres:19` (`db/docker-parity.mjs`), Playwright Python `1.60.0` (`R22`), `axe-core@4.14.1` (`R62`) | Hosted GitHub Actions CI run deferred by user (`NOT_RUN`). |

## 2. Inventory

### 2.1 Packages & Apps
- `apps/web` — 20 `page.tsx` routes + 6 `/api/*` route handlers (`26` total routes)
  - Public/Auth: `/`, `/login`, `/signup`, `/u/[handle]`, `/help`, `/safety`, `/studio`
  - Progressive Onboarding: `/onboarding`, `/profile/edit`, `/portfolio`, `/settings/security`
  - B05 Workspace: `/search`, `/projects`, `/opportunities`, `/opportunities/[id]`, `/assessments`
  - Permission-Based Review Workspaces (aliases preserved): `/reviews`, `/reviews/profile`, `/admin/review`, `/admin/profile`
  - Web APIs: `/api/auth/{callback,oidc/start,oidc/me,oidc/logout}`, `/api/proxy/[...path]`, `/api/upload`
- `apps/api` — `bootstrap.ts` mounting `/api/v1/{health,auth,profile,opportunities}/*` and `/api/v1/docs`
- `apps/worker` — `main.ts` one-shot startup check
- `packages/platform` — 14 modules (`a11y-form-check`, `analytics`, `audit`, `authz-matrix`, `concurrency`, `cors-csrf`, `crypto-envelope`, `feature-flags`, `i18n`, `idempotency`, `logger`, `outbox`, `problem-details`)
- `packages/identity` — 15 modules (`account-status`, `age-consent`, `auth-http`, `case-management`, `draft-resume`, `email-verification`, `link-conflict`, `mobile-otp`, `oidc-linking`, `postgres-auth`, `security-events`, `sessions`, `sms-transport`, `smtp-transport`, `staff-separation`, `synthetic-proof`, `totp-mfa`)
- `packages/profile` — 10 modules (`badges-taxonomy`, `contextual-help`, `craft-schemas`, `handles`, `onboarding`, `portfolio-claims`, `postgres-profile`, `profile-http`, `profiles`, `reel-url`)
- `packages/uploads` — 5 modules (`clamd-client`, `normalize-image`, `pipeline`, `postgres-worker`, `r2-config`)
- `packages/opportunities` — 5 modules (`assessments`, `opportunities`, `opportunities-http`, `postgres-opportunities`, `search`)
- `openapi/` — `auth.json`, `health.json`, `opportunities.json`, `problem-details.json`, `profile.json`

### 2.2 Database Migrations (`0001`–`0019`)
`0001_bootstrap.sql` · `0002_b02_platform.sql` · `0003_b03_identity.sql` · `0004_b03_auth_controls.sql` · `0005_b03_governance.sql` · `0006_b03_auth_api.sql` · `0007_b04_handles.sql` · `0008_b04_profile_uploads.sql` · `0009_b04_profile_access.sql` · `0010_b04_policy_discovery.sql` · `0011_b04_craft_taxonomy.sql` · `0012_b04_public_handle_view.sql` · `0013_local_oidc_lookup.sql` · `0014_b04_processing_review.sql` · `0015_b04_taxonomy_reels.sql` · `0016_b05_opportunities.sql` · `0017_b05_assessments.sql` · `0018_b05_search.sql` · `0019_b05_review_and_profile_search.sql`

Schemas: `mf_meta`, `mf_identity`, `mf_profile`, `mf_uploads`, `mf_opportunities`, `mf_assessments`. Runtime DB role `mf_auth` (`NOBYPASSRLS`) is restricted via forced RLS and column-level privileges.

## 3. Current Architecture Diagrams (Actual Code, Not Aspirational)

### 3.1 System Context & Container Architecture
```mermaid
flowchart LR
  Browser["Browser (Desktop 1280 / Mobile 375)"] -->|"HTTP loopback, HttpOnly cookies"| Web["apps/web (Next.js 16.5.3 + proxy.ts + XState v5)"]
  Web -->|"BFF /api/proxy, /api/upload, /api/auth"| API["apps/api (NestJS 11 HTTP wrapper, 127.0.0.1:3001)"]
  Web -.->|"PKCE S256 (local trial)"| KC["Keycloak 26.8.3 (R01, optional Docker)"]
  API -->|"pg pool as mf_auth (NOBYPASSRLS)"| PG[("PostgreSQL 19.0\nmf_identity, mf_profile, mf_uploads,\nmf_opportunities, mf_assessments")]
  LocalRunner["tools/local.mjs"] -->|"Schedules postgres-worker.mjs"| PG
  LocalRunner -.->|"TCP zINSTREAM (optional)"| ClamAV["ClamAV 1.5.5 (R19)"]
  Worker["apps/worker (startup stub only)"]
```

### 3.2 Actual Progressive Auth & Authorization Flow
```mermaid
flowchart TD
  Req["Incoming request"] --> Proxy{"apps/web/proxy.ts\nprotected path?"}
  Proxy -->|"No cookie"| Login["307 /login?next=..."]
  Proxy -->|"Cookie or public"| Shell["AppShell + RouteGuardSync\n(XState v5 actor)"]
  Shell -->|"GET /api/proxy/auth/me"| AuthAPI["postgres-auth.mjs\n(mf_auth + RLS)"]
  AuthAPI -->|"Stage computed via SAVEPOINT"| Stage{"stage"}
  Stage -->|"NEEDS_EMAIL_VERIFY"| Email["/signup?step=email"]
  Stage -->|"NEEDS_PHONE_OTP"| OTP["/signup?step=otp"]
  Stage -->|"NEEDS_CONSENT"| Consent["/signup?step=consent"]
  Stage -->|"NEEDS_ONBOARDING"| OB["/onboarding"]
  Stage -->|"NEEDS_PROFILE"| Prof["/profile/edit"]
  Stage -->|"READY"| App["Unlocked B05 Workspace\n(API still enforces RLS + ownership)"]
```

### 3.3 Core Actual ER Relationships (`mf_identity` / `mf_profile` / `mf_uploads` / `mf_opportunities` / `mf_assessments`)
```mermaid
erDiagram
  ACCOUNT ||--o{ EXTERNAL_IDENTITY : binds
  ACCOUNT ||--o{ SESSION : owns
  ACCOUNT ||--o{ MFA_ASSERTION : asserts
  ACCOUNT ||--o{ CONSENT_EVENT : records
  ACCOUNT ||--o| HANDLE_RESERVATION : reserves
  ACCOUNT ||--o| PERSON_PROFILE : owns
  ACCOUNT ||--o{ PORTFOLIO_ITEM : submits
  PORTFOLIO_ITEM ||--o{ MEDIA_OBJECT : stores
  ACCOUNT ||--o{ ADMIN_CAPABILITY : granted
  ACCOUNT ||--o{ PROJECT : owns
  PROJECT ||--o{ EPISODE : "series only"
  PROJECT ||--o{ OPPORTUNITY : publishes
  OPPORTUNITY ||--o{ OPPORTUNITY_VERSION : snapshots
  OPPORTUNITY ||--o{ APPLICATION_DRAFT : receives
  OPPORTUNITY ||--o{ ASSESSMENT_TASK : defines
  ASSESSMENT_TASK ||--o{ ROOM_INVITE : invites
  ASSESSMENT_TASK ||--o{ ATTEMPT : collects
  ATTEMPT ||--o{ EVALUATION_APPEAL : appeals
  ATTEMPT ||--o{ WATERMARKED_SAMPLE : marks
```

## 4. Baseline Verification Observed This Session (`fc953b2`)

| Command | Result | Observed Output |
|---|---|---|
| `pnpm security:scan` | `PASS` | `0 findings`, `SBOM components=306 sha256=1b162576f5bf87987b31de8a225bc5bd9e26a6f6d679fb11bda973ce6ab9914c` |
| `pnpm check:asvs` | `PASS` | `PASS ASVS threat model (11 controls)` *(file content stale on `ASVS-V2-01` — see `DEF-005`)* |
| `pnpm check:handoff` | `PASS` | `activeTicket: B05`, `lastVerifiedRevision: 588251b311fbd796af7e83d6c2b6ac342cea0262` |
| `node tools/check-tracker.mjs` | `PASS` | `PASS FEATURE_TRACKER.csv and TESTS.csv` |
| `pnpm audit --audit-level=low` | `PASS` | `No known vulnerabilities found` |
| `pnpm test` | `PASS` | `164/164 pass`, `0 fail` *(1 recursive `node:test` warning on `tools/test-review-flow.mjs` — `DEF-014`)* |
| `pnpm test:integration` | `NOT_RUN` (this turn) | Last recorded `PASS 13/13` in `docs/evidence/B05-permission-review.json` (`588251b`). |
| `.\tools\test-reviews.ps1` | `NOT_RUN` (this turn) | Last recorded `PASS 1280/375` + `1/1 PG` in `docs/evidence/B05-permission-review.json` (`588251b`). |
| `node tools/local.mjs --studio-check` | `NOT_RUN` (this turn) | Last recorded `Studio PASS 1280/375` in `docs/evidence/B05-permission-review.json` (`588251b`). |
| Hosted CI / live providers / clean VM | `NOT_RUN` | Deferred / outside local authorization. |

## 5. Summary Assessment
The repository is a **working, well-tested local `B01`–`B05` synthetic baseline** with strong PostgreSQL RLS foundations — **NOT** ready to be called production-hardened yet due to **4 real `P0`/`P1` authorization/integrity defects** (`DEF-001` revoked MFA bypass in `SECURITY DEFINER` admin functions, `DEF-002` missing `expectedVersion` in `b05_admin`, `DEF-003` overly broad `attempt_owner` RLS policy, `DEF-008` self-evaluation + missing ownership check on `assessments/evaluate`) plus **tracker/ASVS desync** (`DEF-005`), **missing ownership checks on task/invite creation** (`DEF-009`, `DEF-010`), and **operational deviations** documented in `docs/audit/DEFECT_REGISTER.md`.
