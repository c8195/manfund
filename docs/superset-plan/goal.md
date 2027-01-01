# MAN-FUND Superset Goal Specification (`/goal`)

**Target Workspace:** `C:\manfund`  
**Verified Baseline Revision:** `24adcbe` (*Move pg_ctl log outside data/ to prevent Windows crash-recovery sharing violation*)  
**Audit Date (UTC):** 2026-12-23  
**Mode:** Read-only planning specification (zero application, migration, CSV, or `local-db` changes made)

---

## 1. North-Star Product & Engineering Goal

Transform **MAN-FUND** from its current verified local baseline (`B01`–`B09` + `L1`–`L5`, PostgreSQL 19 migrations `0001`–`0041`, 14 `packages/*`, 199 API proxy allowlist paths, 34 Next.js page routes + 6 API route handlers) into a **production-grade, security-hardened superset** of all capabilities present across the four reference repositories in `C:\manfund\reference\`:

1. **`forem-main`** (Forem / dev.to `1.0.0`): Long-form publishing, series, co-authoring, subforems/multi-tenant org hubs, customizable algorithmic feeds, multi-format polls & surveys, podcasts, community events/calendars, badge automations, AI editorial/safety helpers, and non-monetary resource/classified patterns.
2. **`mastodon-main`** (Mastodon `5.1.0-alpha.4`): Real-time WebSocket/SSE streaming gateway (`streaming/`), FEP-044f consent-respecting quote posts & interaction policies, BlurHash/focal-point media pipelines, custom content filters (`warn`/`blur`/`hide`), notification filtering policies (`NotificationRequest`), curated profile collections, multi-axis moderation & appeals, outbound signed webhooks, and federation/FASP adapter ports.
3. **`mattermost-master`** (Mattermost `12.3.0`): Enterprise-grade channels/DMs/GMs, sharded WebSocket hubs with reliable reconnect buffers, threads/acknowledgements/priority notifications, server-synced drafts, scheduled/recurring posts, burn-on-read/ephemeral posts, custom profile attributes & typed property schemas, RBAC permission schemes & ABAC policy evaluation, compliance exports & retention rules, content flagging queues, bot/webhook/slash-command/interactive-dialog extension ports, and desktop/mobile OAuth PKCE handoffs.
4. **`social-app-main`** (Bluesky `bsky.app@1.140.0`): Multi-account session isolation (keyed caches, cross-tab token rescue), region/OS-aware age assurance, starter packs & interest onboarding, custom feeds & immersive media/thread composers, ALT-text enforcement, pluggable labelers & user moderation controls, i18n (`42+` locale architecture), and native Android/mobile patterns (Play Integrity, push notification channels, share intents, deep linking).

All consolidated backend features MUST run natively inside **MAN-FUND's TypeScript/Node (`apps/api`, `apps/worker`, `packages/*`) and PostgreSQL 19 (`db/migrations/`) modular-monolith architecture** (`ADR-003`–`ADR-006`), keeping **verified hiring and Studio Vault protection first** (`DECISIONS.md`, `MASTER.md`), while preserving strict `ADR-012` exclusions, `B09` closed enrollment, `AGENTS.md` slice governance, and software-license compliance.

---

## 2. Measurable Success Objectives

### Objective G1 — Baseline Integrity & Spec/Tracker Reconciliation (Phase 0)
- Reconcile every verified discrepancy uncovered during the 2026-12-23 codebase audit before adding new superset code:
  - Wire `apps/web/proxy.ts` `config.matcher` to cover all `PROTECTED_WORKSPACE_PREFIXES` (adding `/engagements/:path*`, `/offers/:path*`, `/credits/:path*`, `/prodops/:path*`).
  - Enforce `ENABLE/FORCE ROW LEVEL SECURITY` on `mf_identity.draft` (closing the sole non-system table gap among the 131 tables).
  - Globally wire `packages/platform/*` primitives (`problem-details.mjs` RFC 9457, `idempotency.mjs`, `cors-csrf.mjs`, `logger.mjs`, `audit.mjs`, `feature-flags.mjs`, `crypto-envelope.mjs`, `outbox.mjs`) across `apps/api/src/bootstrap.ts` and `packages/*/*-http.mjs`.
  - Add defensive HTTP security headers (`Content-Security-Policy`, `X-Frame-Options: DENY` / `frame-ancestors 'none'`, `Referrer-Policy`, `Permissions-Policy`) in `apps/web/next.config.mjs`.
  - Eliminate OpenAPI spec drift (document all 10 missing `opportunities`/`hiring` endpoints and 8 `*/openapi.json` paths across `openapi/*.json`).
  - Include `db/l1-credits-orgs.integration.mjs` through `db/l5-events-catalog.integration.mjs` in `package.json` `test:integration` so `pnpm verify:b021` (and future `verify:all`) executes 100% of PostgreSQL integration suites.
  - Reconcile stale claims across `FEATURE_TRACKER.csv` (populate `migration`/`api`/`last_commit`/`evidence` on `L1`–`L5`, `B07`, `B08`; fix `0023_vault.sql` typo; resolve `MF-088`), `REUSE.csv` (add `forem-main`, `mattermost-master`, `social-app-main`, `LOCAL-L1..L5-PATTERNS`), `TESTS.csv` (`NOT RUN` vs executed `AT-MF-*` scenarios), `SESSION_HANDOFF.md` (currently stuck at `0036`/`5577fef`), and `docs/security/asvs-threat-model.md` (`ASVS-V14-01` still `PENDING_B07`).

### Objective G2 — Backend Superset Consolidation & End-to-End Security (Phase 1)
- Consolidate all missing and partial capabilities from `forem-main`, `mastodon-main`, `mattermost-master`, and `social-app-main` into `packages/*`, `apps/api`, `apps/worker`, an isolated real-time gateway (`apps/realtime` or integrated WS/SSE module), and additive PostgreSQL migrations `0042`+.
- Maintain **zero unguarded `SECURITY DEFINER` functions** (`SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC`, `mf_auth`/`mf_processor` least-privilege DB roles, `current_database() = 'manfund_synthetic'` guard where required), **100% forced RLS** on user/tenant tables, **fresh MFA (`<= 5m`)** on privileged/Vault/transfer operations, **fail-closed `require_privileged_operator`**, and **zero spoofable privilege headers**.
- Achieve full OpenAPI v1 contract coverage, generated typed clients, `pnpm security:scan` (0 secrets), `node tools/check-asvs.mjs --release` (0 `PENDING_*` blockers), and `db/docker-parity.mjs` against `postgres:19 --network none`.

### Objective G3 — Software License & `REUSE.csv` Compliance
- **Zero undocumented code reuse**: Every copied, ported, or wrapped module from `reference/` or external registries MUST have a complete `REUSE.csv` row (`source, version, license, risk, test, reversal`) prior to integration.
- **AGPL-3.0 §13 Protection (`forem-main`, `mastodon-main`, `mattermost-master` server Go core)**:
  - Default strategy is **clean-room TypeScript/PostgreSQL re-implementation** in `packages/*` (preserving MAN-FUND's codebase autonomy without triggering AGPL-3.0 network copyleft).
  - Any direct source copy/port of AGPL-3.0 code MUST be either isolated as a standalone network service with full Corresponding Source disclosure (`AGPL-3.0 §13` prominent UI download link + buildable source bundle) OR formally approved under AGPL-3.0 for the combined distribution.
- **Mattermost Enterprise (`server/enterprise/LICENSE`) Prohibition**:
  - **Zero proprietary/Source-Available Mattermost Enterprise code** (`server/enterprise/`, `access_control` EE binary hooks, EE `elasticsearch`/`metrics`/`ldap`/`saml`/`compliance`/`data_retention`/`intune`/`push_proxy`) may be copied into MAN-FUND production code without a paid Mattermost E20 seat subscription; build clean-room MIT/Apache/in-house PostgreSQL+TS equivalents instead.
- **Bluesky Non-MIT Asset Replacement**:
  - If adapting MIT/Apache code from `social-app-main`, replace all commissioned illustrations (`assets/illustrations/`), Iconists UI icons (`assets/icons/ui/`), community artwork (`kawaii*.png`), and Bluesky brand marks (`ASSETS.md`) with MAN-FUND's own assets and preserve `NOTICE.md` / `APACHE-2.0` / `OFL-1.1` attributions.
- **License-Gated Tracker Rows (`MF-069`–`MF-077`, `MF-099`)**:
  - Keep `mf_events.licensed_source_gate.enabled = false` (`LICENSE_REQUIRED` / `DISABLED`) until commercial data licenses/entitlements are legally executed.

### Objective G4 — Non-Negotiable Safety, Privacy & Pilot Guardrails
- **ADR-012 Hard Boundary**: No runtime financial custody, escrow, payment processing, crowdfunding, paid ticketing/checkout, revenue-share waterfalls, or investment/SEBI execution (`MF-032`, `MF-066`, `MF-078`, `MF-184`–`MF-200` remain `DEFERRED`). Provide **non-executable TypeScript interface placeholders only** (throwing `ADR_012_DISABLED` and backed by immutable DB `CHECK (... = false)` invariants).
- **ADR-019 & ADR-020 Boundaries**: Zero biometric attendance (`biometric_collected = false`); zero unapproved mass public video hosting (bounded approved previews only).
- **ADR-018 Moderation Fairness**: No irreversible automated account bans from AI/spam classifiers; all automated holds are reversible with explanation and independent human appeal.
- **B09 Closed Enrollment**: Keep `enrollment_enabled = false` and `evaluate_pilot_kill_switch` active until real external providers, legal/DPDP review, clean-VM/physical-device verification, `DEF-004`/`REC-10`/`REC-11`/`REC-12`/`REC-13`, and 2 distinct named `MF-182` build-SHA approvals exist.
- **Local Data & Secret Safety**: Preserve `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` (backup-first `-UpgradeOnly` when operator chooses; never reset, reseed, or bypass fingerprint guards); keep `manfund_synthetic` (`@example.invalid`) strictly separate from live data; keep live external/paid services disabled; commit zero secrets, private evidence, or real identity data.

### Objective G5 — Minimal Web During Backend, Phase 2 Flutter Android, Phase 3 Full Web
- **Phase 1 (Backend Completion)**: Keep `apps/web` minimal (API-exerciser consoles, admin/governance/pilot/vault verification pages, Playwright E2E coverage) so engineering effort concentrates on backend completeness, security, and contract stability.
- **Phase 2 (Flutter Android App, `ADR-007`)**: Begin ONLY after Phase 1 backend & web release gates hold. Deliver native Android app in Flutter consuming OpenAPI v1 + WS/SSE streams, external-browser OIDC+PKCE (`AppAuth` / Custom Tabs, no embedded WebView), Android `FLAG_SECURE` on confidential Studio Vault previews (`REC-10`), Play Integrity warmup, FCM notification channels, share intents, and real-device testing.
- **Phase 3 (Full Production Web Frontend)**: Upgrade `apps/web` into a full WCAG 2.2 AA, multilingual (`i18n`), real-time responsive web platform with multi-account isolation, rich publishing/thread/poll composers, Studio Vault workspace, and production operations consoles.

---

## 3. Explicit Non-Goals (Out of Scope)

1. Enabling live payments, escrow, Stripe/Razorpay checkout, crowdfunding, paid tickets, or investment workflows (`ADR-012`).
2. Collecting biometric attendance (`ADR-019`) or operating a mass public video streaming host (`ADR-020`).
3. Opening `B09` live pilot enrollment or enabling paid external SaaS commitments (`MASTER.md:116, 276`).
4. Deploying Mattermost Enterprise (`server/enterprise/`) proprietary code or shipping unlicensed `TMDB`/`IMDb`/`BookMyShow` data (`MF-069`–`MF-077`).
5. Launching Flutter Android (`Phase 2`) before Phase 1 backend contracts and security gates are verified green.

---

## 4. Phase Exit Gates

| Phase | Entry Prerequisite | Mandatory Exit Criteria (All Must Be `PASS`) |
|---|---|---|
| **Phase 0: Baseline & Spec Sync** | Verified audit baseline (`24adcbe`) | `proxy.ts` matcher fixed; `mf_identity.draft` RLS enabled; `platform/*` primitives wired; `next.config.mjs` headers set; OpenAPI drift = 0; L1–L5 integration suites inside `test:integration`; `FEATURE_TRACKER.csv`, `REUSE.csv`, `TESTS.csv`, `SESSION_HANDOFF.md`, `asvs-threat-model.md` reconciled. |
| **Phase 1: Backend Superset** | Phase 0 Exit Gate `PASS` | Additive migrations `0042`+ pass `audit-schema.mjs` (0 exceptions) and `docker-parity.mjs`; all superset REST + WS/SSE endpoints covered by OpenAPI, unit tests, PG19 integration tests (happy + authz boundary + failure paths), and minimal web/Playwright checks; `ADR-012`/`018`/`019`/`020` invariants verified; `check-asvs.mjs --release` and `security:scan` pass; `REUSE.csv` complete for every ported/inspired module. |
| **Phase 2: Flutter Android (`ADR-007`)** | Phase 1 Exit Gate `PASS` + Web gates hold | Flutter Android build passes static/unit/widget/integration checks; OIDC+PKCE external browser flow verified; `FLAG_SECURE` verified on Vault previews; FCM channels + deep links + share intents verified on physical Android hardware (`MASTER.md:287`); zero secret/PII leakage. |
| **Phase 3: Full Web Frontend** | Phase 1 + Phase 2 Exit Gates `PASS` | All 34+ routes upgraded to full responsive Apple Studio / creator-first UX; real-time WS/SSE sync; multi-account query isolation; `axe-core` WCAG 2.2 AA (`1280x800` & `375x812`) `PASS`; multilingual i18n verified; full E2E suite `PASS`. |
| **Live Pilot Eligibility (`B09`)** | Phase 1–3 Gates + Runbook | `DEF-004`, `REC-10`, `REC-11`, `REC-12`, `REC-13` closed; clean Windows VM + physical devices + live OIDC/SMTP/SMS/R2 verified; DPDP/privacy counsel sign-off; 2 distinct named `MF-182` build-SHA approvals; `evaluate_pilot_kill_switch` = `OPEN` only upon explicit founder authorization. |
