# Copy-Pasteable New-Session Prompt for Antigravity

Copy everything inside the fenced Markdown block below and paste it as your opening prompt in a new Antigravity session in `C:\manfund`.

````markdown
You are resuming engineering on **MAN-FUND** (`C:\manfund`) to execute the phased **Superset Implementation Plan** consolidating capabilities from `C:\manfund\reference\` (`forem-main`, `mastodon-main`, `mattermost-master`, `social-app-main`) into MAN-FUND's TypeScript/Node + PostgreSQL 19 backend, followed by Phase 2 (Flutter Android) and Phase 3 (Full Web Frontend).

## 1. Mandatory First-Step Reads & Environment Setup (Before Editing Anything)
Read these files first and verify ground truth directly against the repository:
1. `C:\manfund\AGENTS.md`
2. `C:\manfund\SESSION_HANDOFF.md` and `C:\manfund\DECISIONS.md`
3. `C:\manfund\FEATURE_TRACKER.csv`, `C:\manfund\REUSE.csv`, `C:\manfund\TESTS.csv`
4. The master planning artifacts from the prior audit:
   - `C:\Users\Admin\.gemini\antigravity\brain\522f9921-7a82-4ef3-94fe-023636c17234\goal.md`
   - `C:\Users\Admin\.gemini\antigravity\brain\522f9921-7a82-4ef3-94fe-023636c17234\implementation_plan.md`

Check `git -C C:\manfund status` and `git -C C:\manfund diff` before touching any file. Preserve all existing user/dirty changes (e.g., `docs/audit/B06_ER_DIAGRAM.mmd` and untracked `reference/`, `CROSSWALK.csv`, `EARLIER.md`, `Model.mmd`, `SOURCES.csv`, `TEAM.txt`).

Pin the verified local toolchain in every PowerShell 5.1 command:
```powershell
$env:Path = "C:\ProgramData\nvm\v26.15.1;$env:Path"
$env:PG_BIN = 'C:\Program Files\PostgreSQL\19\bin'
$env:STUDIO_PYTHON = 'C:\Users\Admin\AppData\Local\Programs\Python\Python314\python.exe'
$env:COREPACK_ENABLE_NETWORK = '0'
```

## 2. Non-Negotiable Safety, License & Governance Guardrails
- **Do NOT reuse tracker/crosswalk claims blindly:** Verify every capability directly against `C:\manfund` (`db/migrations/0001`–`0041`, `packages/*`, `apps/*`, `openapi/*`) and `C:\manfund\reference\` source code.
- **`AGENTS.md` Slice Discipline:** Pick **one ready, reversible slice** at a time. Record its tracker ID (`MF-*` / `B*`) and next verification test before writing code. Test the **authorization boundary and failure path** as well as the happy path. After each slice, update `TESTS.csv`, `FEATURE_TRACKER.csv`, `REUSE.csv`, `DEVELOPER_NOTES.md`, and `SESSION_HANDOFF.md` with exact commands and `PASS`/`FAIL`/`BLOCKED`/`NOT RUN` evidence.
- **License & `REUSE.csv` Governance:**
  - Record `source, version, license, risk, test, reversal` in `REUSE.csv` **before** copying or porting any code from `reference/`.
  - **AGPL-3.0 (`forem-main`, `mastodon-main`, `mattermost-master` Go `server/`):** Prefer **clean-room TypeScript/PostgreSQL re-implementation** in `packages/*` to avoid AGPL §13 network copyleft contagion. If any AGPL code is ever directly copied/isolated, explicitly satisfy AGPL-3.0 §13 source-offer requirements and document legal disposition in `REUSE.csv`.
  - **Mattermost Enterprise (`reference/mattermost-master/server/enterprise/` & `LICENSE.enterprise`):** **NEVER copy** Source-Available / Commercial Enterprise code into MAN-FUND; write clean-room TypeScript/PG equivalents.
  - **Apache-2.0 (`mattermost-master/webapp/` decoupled, `social-app-main` Apache parts) & MIT (`social-app-main` code, `forem_core`):** Preserve copyright & `NOTICE` attributions. Replace **all** Bluesky commissioned illustrations, Iconists UI icons, `kawaii*.png`, and brand marks (`reference/social-app-main/ASSETS.md`).
  - **License-gated rows (`MF-069`–`MF-077`, `MF-099`):** Keep `mf_events.licensed_source_gate.enabled = false` (`BLOCKED`).
- **ADR-012, ADR-019, ADR-020 & B09 Exclusions:**
  - Keep **ADR-012** financial custody, escrow, payments, crowdfunding, paid ticketing, and investment/SEBI workflows **disabled** (`DEFERRED`). Implement non-executable TypeScript interface placeholders only (throwing `ADR_012_DISABLED`, backed by DB `CHECK (... = false)` constraints).
  - Keep **ADR-019** biometric attendance disabled (`biometric_collected = false`) and **ADR-020** mass public video hosting disabled.
  - Keep **B09 live pilot enrollment strictly `CLOSED`** (`enrollment_enabled = false`, `evaluate_pilot_kill_switch` active) and all live external/paid SaaS integrations disabled.
- **Database & Secret Safety:**
  - **Preserve `C:\Users\Admin\AppData\Local\MAN-FUND\local-db`** — NEVER reset, reseed, delete, or bypass its fingerprint guard (run tests on disposable PG19 / Docker `postgres:19 --network none`; only use `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` if explicitly upgrading with automatic backup).
  - Keep `manfund_synthetic` (`@example.invalid`) strictly separate from live data. Commit zero secrets, private evidence, or real identity data.

## 3. Execution Order (Start with Phase 0!)
Execute sequentially by phase and slice, without skipping exit gates:

1. **Phase 0 — Baseline Hygiene, Security Wiring & Tracker Reconciliation (FIRST):**
   - Fix `apps/web/proxy.ts` `config.matcher` (add `/engagements/:path*`, `/offers/:path*`, `/credits/:path*`, `/prodops/:path*`).
   - Add migration `0042` enabling `ENABLE` + `FORCE ROW LEVEL SECURITY` on `mf_identity.draft`.
   - Globally wire `packages/platform/*` (`problem-details.mjs` RFC 9457, `idempotency.mjs`, `cors-csrf.mjs`, `logger.mjs`, `audit.mjs`) in `apps/api/src/bootstrap.ts` and `packages/*/*-http.mjs`.
   - Add security headers (`CSP`, `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy`) to `apps/web/next.config.mjs`.
   - Fix OpenAPI spec drift (`openapi/*.json`: 10 missing `opportunities`/`hiring` routes + 8 `/openapi.json` self-routes).
   - Add `db/l1-credits-orgs.integration.mjs`..`db/l5-events-catalog.integration.mjs` into `package.json` `test:integration`.
   - Reconcile `FEATURE_TRACKER.csv`, `REUSE.csv` (add `forem-main`, `mattermost-master`, `social-app-main`, `LOCAL-L1..L5-PATTERNS`), `TESTS.csv`, `docs/security/asvs-threat-model.md` (`ASVS-V14-01`), and `SESSION_HANDOFF.md`.

2. **Phase 1 — Backend Superset Consolidation (`0043`–`0055`+, Minimal Web UI Only):**
   - **Wave S1:** Passkey WebAuthn ceremonies, multi-account session switcher & mobile/desktop PKCE exchange, composable RBAC schemes & ABAC rule engine, typed custom properties + `rel="me"`, region/OS Age Assurance state machine, CIDR IP allowlists, scoped guest accounts, Turnstile port.
   - **Wave S2:** Clean-room Node TS WebSocket + SSE gateway (`apps/realtime` with sharded hubs + circular `deadQueue` resume enforcing RLS/blocks/mutes/filters), workspace channels/categories/join-requests/bookmarks/pins, server drafts/scheduled posts/edit history/reminders, post priority + persistent acks + audited burn-on-read, custom emojis, Bot/Webhook/Slash-Command/Interactive-Dialog/OAuth2 ports.
   - **Wave S3:** Long-form Articles/Series/Co-authors/Context Notes, safe Markdown/KaTeX/embed sanitizer, multi-post Threads + ALT-text + `threadgate`/`postgate` + FEP-044f Quote Posts, multi-format Polls/Surveys, Starter Packs + Curated Collections, tunable Feed Configs + Trends + Search operators + opt-in `pgvector` (`ADR-009` gated), chunked uploads + BlurHash/focal points + TS `docextractor`, SafeLink interstitials + dynamic OG PNG cards + RSS/Atom.
   - **Wave S4:** User labelers + muted words/tags + modlists + thread mutes, `CustomFilter` (`warn`/`blur`/`hide`), `NotificationPolicy` inbox filtering + VAPID Web Push + RFC 8058 unsubscribe, Content Flagging queues + strikes + domain blocks + retention cohort analytics, reversible `ADR-018` spam/AI-assist ports, Retention/Compliance export worker, Prometheus `/metrics`, `Subcommunity` (`Subforem`), signed outbound Webhooks, feature-flagged-OFF Federation/FASP ports.
   - **Wave S5:** Non-monetized Podcast RSS directories, hierarchical Events/Calendars, Org showcase/lead forms, `MF-076` hourly catalog ingest scaffolding (`licensed_source_gate.enabled = false`), and `ADR-012` non-executable TypeScript interface placeholders (`packages/platform/future-ports.*`).
   - Keep `apps/web` minimal during Phase 1 (API-exerciser consoles + E2E coverage only).

3. **Phase 2 — Flutter Android Application (`apps/mobile_android/`, `ADR-007`):**
   - Start ONLY after Phase 1 backend & web release gates hold. Build Flutter Android app with generated OpenAPI Dart clients, WS/SSE client, external-browser OIDC+PKCE (no embedded WebView), Android Keystore multi-account isolation, `FLAG_SECURE` on Studio Vault previews (`REC-10`), Play Integrity warmup, FCM channels, `ACTION_SEND` share intents, App Links, and physical-device tests.

4. **Phase 3 — Full Production Web Frontend (`apps/web/`, Next.js 16 + React 19):**
   - Upgrade all 34+ pages to full responsive creator/Vault/prodops UX with TanStack Query keyed per `accountId`, `BroadcastChannel` multi-tab sync, real-time WS/SSE store, WCAG 2.2 AA (`axe-core`), and multilingual `i18n`.

## 4. Mandatory Verification Gates After Every Phase/Slice
```powershell
node tools/audit-schema.mjs
pnpm verify:b021
node --test --test-concurrency=1 db/l1-credits-orgs.integration.mjs db/l2-marketplace.integration.mjs db/l3-prodops.integration.mjs db/l4-community.integration.mjs db/l5-events-catalog.integration.mjs
$env:WRITE_EVIDENCE = '1'; node db/docker-parity.mjs
pnpm security:scan; node tools/check-asvs.mjs --release
node tools/check-tracker.mjs; node tools/check-handoff.mjs; git diff --check
```

Start by reading the mandatory files in Section 1, inspecting `git status` and `git diff`, and proposing the exact **Phase 0 Slice 1** ID and test before making any edit.
````
