# MAN-FUND Superset Master Implementation Plan (`/plan`)

**Workspace:** `C:\manfund`  
**Verified Baseline Commit:** `24adcbe` (*Move pg_ctl log outside data/ to prevent Windows crash-recovery sharing violation*)  
**Audit Date (UTC):** 2026-12-23  
**Integrity Mode:** Demo / Read-Only Planning (zero application code, database migrations, CSV trackers, or `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` modified)

---

## Table of Contents
1. [Verified Ground-Truth Audit of `C:\manfund`](#1-verified-ground-truth-audit-of-cmanfund)
2. [Verified Tracker, Crosswalk, Reuse & Document Discrepancies](#2-verified-tracker-crosswalk-reuse--document-discrepancies)
3. [Exhaustive `C:\manfund\reference\` Inventory & Comparison Matrix](#3-exhaustive-cmanfundreference-inventory--comparison-matrix)
4. [Software License Obligations & `REUSE.csv` Governance](#4-software-license-obligations--reusecsv-governance)
5. [Superset Master Architecture & Phased Implementation Roadmap](#5-superset-master-implementation-roadmap)
6. [End-to-End Backend Security & Production Code Quality Controls](#6-end-to-end-backend-security--production-code-quality-controls)
7. [ADR-012, B09 & Non-Executable Placeholder Specifications](#7-adr-012-b09--non-executable-placeholder-specifications)
8. [Frontend Phasing: Minimal Web -> Phase 2 Flutter Android -> Phase 3 Web](#8-frontend-phasing-minimal-web---phase-2-flutter-android---phase-3-web)
9. [Verification Gates & `AGENTS.md` Execution Protocol](#9-verification-gates--agentsmd-execution-protocol)

---

## 1. Verified Ground-Truth Audit of `C:\manfund`

Every figure below was verified directly by inspecting source files in `C:\manfund` on 2026-12-23 (never trusting stale counts in trackers or handoffs).

### 1.1 Runtime Stack & Workspace Topology
- **Toolchain (`tools/toolchain.json`, `package.json`, `pnpm-workspace.yaml`):**
  - Node `26.15.1` (`C:\ProgramData\nvm\v26.15.1`; host default `PATH` has `v27.0.0-alpha.0.4.0`, so `PATH` and `PG_BIN=C:\Program Files\PostgreSQL\19\bin` must be pinned).
  - `pnpm@12.30.1`, TypeScript `5.9.3`, NestJS `11.2.12`, Next.js `16.5.3`, PostgreSQL `19.0` (`pg@8.23.1`), `sharp@0.35.6`, `nodemailer@^10.6.7`, `axe-core@^4.14.1`.
  - Security overrides (`pnpm-workspace.yaml`): `brace-expansion: 5.1.4`, `nanoid: 3.3.20` (`GHSA-2v37-7h3g-55p8`).
- **Backend Entrypoints (`apps/api/`, `apps/worker/`):**
  - `apps/api/src/app.module.ts` is currently an empty `@Module({})` shell; `apps/api/src/bootstrap.ts` mounts framework-free Express/Node HTTP routers on `127.0.0.1` across **13 prefixes**: `/api/v1/health/`, `/api/v1/auth/` (+ `/api/v1/docs`), `/api/v1/profile/`, `/api/v1/opportunities/`, `/api/v1/hiring/`, `/api/v1/engagements/`, `/api/v1/governance/`, `/api/v1/pilot/`, `/api/v1/credits/`, `/api/v1/marketplace/`, `/api/v1/prodops/`, `/api/v1/community/`, `/api/v1/events/`.
  - `apps/worker/src/app.module.ts` is an empty `@Module({})` shell; `apps/worker/src/main.ts` connects as `mf_processor` to run `packages/uploads/postgres-worker.mjs` (ClamAV + `sharp` pipeline) and `packages/hiring/email-outbox-worker.mjs`.
- **Domain Packages (`packages/` — 14 packages):**
  - B02–B09: `platform`, `identity`, `profile`, `uploads`, `opportunities`, `hiring`, `engagements`, `governance`, `pilot`.
  - L1–L5 (added in commit `e6e0b4d`): `credits`, `marketplace`, `prodops`, `community`, `events`.
  - **Code reuse check:** Zero files in `packages/` or `apps/` were copied from `C:\manfund\reference\`; all existing implementations are clean-room TypeScript/MJS + PostgreSQL SQL.

### 1.2 PostgreSQL 19 Schema Inventory (`db/migrations/0001`–`0041`)
- **41 sequential SQL migrations** creating **17 schemas**, **131 unique tables**, **14 `security_barrier` views**, **104 unique functions** (**92 unique `SECURITY DEFINER`** functions, all setting `SET search_path = pg_catalog` and revoking `PUBLIC`), and **23 triggers**.
- **RLS Coverage:** **123 / 131** tables enforce `ENABLE ROW LEVEL SECURITY` + `FORCE ROW LEVEL SECURITY` + `REVOKE ALL FROM PUBLIC`. The **8** tables without `ENABLE ROW LEVEL SECURITY` are `mf_meta.schema_version`, `mf_platform.{audit_event, event_delivery, idempotency_key, outbox_event, versioned_record}`, `mf_identity.local_reviewer_assignment`, and **`mf_identity.draft`** (note: `mf_identity.draft` has `REVOKE ALL FROM PUBLIC` and no `mf_auth` grants, but should receive `FORCE RLS` in Phase 0 for consistency).
- **Schema Breakdown:**
  - `mf_meta` (1 table): `schema_version` (`0001`).
  - `mf_platform` (5 tables): `audit_event` (immutable trigger), `event_delivery`, `idempotency_key`, `outbox_event`, `versioned_record` (`0002`).
  - `mf_identity` (12 tables): `account`, `consent_event`, `draft`, `email_challenge`, `external_identity`, `local_reviewer_assignment`, `mfa_assertion`, `officer_grant`, `phone_challenge`, `review_case`, `security_event`, `session` (`0003`–`0006`, `0013`, `0020`, `0021`).
  - `mf_profile` (18 tables) + `mf_uploads` (1 table): 11-department / 55-craft taxonomy, `handle_reservation`, `retired_handle`, `person_profile`, `profile_craft_detail`, `portfolio_item`, `badge`, `badge_review_event`, `credential`, `availability`, `account_skill`, `coordinator`, `safety_block`, `support_request`, `admin_capability`, `admin_event`, `onboarding_step`, `media_object` (`0007`–`0012`, `0014`–`0015`).
  - `mf_opportunities` (5 tables) + `mf_assessments` (5 tables): `project`, `episode`, `opportunity`, `opportunity_version`, `application_draft`, `assessment_task`, `room_invite`, `attempt` (immutable trigger), `evaluation_appeal`, `watermarked_sample`, FTS GIN views `public_search_opportunities` and `public_search_profiles` (`0016`–`0020`).
  - `mf_hiring` (12 tables) + `mf_vault` (2 tables): `application`, `opening_plan`, `application_plan`, `qualification`, `qualification_review`, `interview_round`, `interview_plan_revision` (immutable), `interviewer_availability`, `inquiry_message`, `notification_inbox`, `notification_preference`, `project_delegate`, `studio_vault`, `vault_grant` (`0022`–`0030`).
  - `mf_engagements` (15 tables, 30 functions): `vacancy_capacity`, `offer`, `offer_version`, `offer_acceptance` (SHA-256 `terms_hash`), `engagement`, `onboarding_step_event`, `onboarding_step_receipt`, `deadline_decision`, `project_member_role`, `vault_folder`, `vault_document`, `document_version`, `preview_token`, `project_task`, `task_dependency` (DAG cycle check) (`0031`–`0032`, `0036`).
  - `mf_governance` (13 tables, 25 functions): `rate_limit_hit`, `privacy_request`, `deletion_tombstone`, `retention_policy`, `evidence_retention_case`, `whistleblower_report`, `moderation_action`, `moderation_appeal`, `security_incident`, `cohort_budget_state`, `release_gate`, `release_approval`, `transparency_policy`, `require_privileged_operator` (`0033`–`0034`, `0036`).
  - `mf_pilot` (6 tables, 8 functions): `pilot_cohort`, `pilot_cohort_production`, `pilot_adjudication_reversal`, `pilot_score_snapshot`, `pilot_recovery_check`, `pilot_cost_entry`, `evaluate_pilot_kill_switch` (`0035`–`0036`).
  - `mf_orgs` (`0037_l1_credits_orgs.sql`, 9 tables, 3 functions): `org_profile`, `fan_critic_profile`, `org_role_group`, `org_member`, `screen_credit`, `credit_dispute`, `owner_transfer_request`, `passkey_credential_meta`, `org_audit_event`, `public_project_crew_credits`, `corroborate_credit`, `finalize_owner_transfer`.
  - `mf_marketplace` (`0038_l2_marketplace.sql`, 4 tables, 1 function): `resource_listing`, `resource_hold` (`tstzrange` overlap trigger `guard_overlapping_holds`), `resource_enquiry`, `resource_dispute`, `public_listings`.
  - `mf_prodops` (`0039_l3_vault_ops.sql`, 8 tables, 1 function): `production_baseline`, `doc_change_approval`, `draft_autosave`, `budget_line`, `expense_claim` (`CHECK (payment_execution_enabled = false)`), `attendance_checkin` (`CHECK (biometric_collected = false)`), `lookbook_item`, `activity_event`, `approve_expense_claim`.
  - `mf_community` (`0040_l4_community.sql`, 10 tables): `follow_edge`, `connection_request`, `feed_post`, `post_comment`, `saved_item`, `dm_thread`, `dm_message`, `creative_poll` (`CHECK (is_financial_offering = false)`), `poll_vote`, `newsletter_pref`, `public_feed`.
  - `mf_events` (`0041_l5_events_catalog.sql`, 5 tables, 1 function): `community_event` (`CHECK (ticket_price_enabled = false)`), `event_rsvp`, `saved_search_alert`, `licensed_source_gate` (8 rows seeded `enabled = false`), `attribution_takedown`, `rsvp_event`, `public_events`.

### 1.3 API Proxy, OpenAPI & Next.js Route Counts (Verified Corrections)
- **BFF Proxy (`apps/web/app/api/proxy/[...path]/route.ts`):** **199** entries in `ALLOWED_PATHS` (187 domain routes + 12 `*/openapi.json` spec routes), NOT 194 as cited in the prompt.
- **Backend HTTP Handlers (`packages/*/*-http.mjs` + `postgres-*.mjs` + `tools/health.mjs`):** **217** `(METHOD, path)` handlers across the 13 prefixes.
- **OpenAPI Specs (`openapi/*.json`):** 14 files (`13` path-bearing + `problem-details.json`), **185 normalized paths / 198 operations**. **Drift found:** 10 implemented functional routes (`opportunities`: `assessments/{room-open,attempt,evaluate,appeal}`, `detail`, `drafts/submit`, `admin/review`; `hiring`: `interviews/{cancel,reschedule}`, `notifications/open`) are missing from `openapi/*.json`, and 8 domains omit their `/openapi.json` self-route from their spec.
- **Next.js App Router (`apps/web/`):** **34 `page.tsx` routes** + **6 `/api/**/route.ts`** route handlers (`/api/auth/{callback,oidc/start,oidc/me,oidc/logout}`, `/api/proxy/[...path]`, `/api/upload`) = **40 App Router route files** (+ `apps/web/proxy.ts` edge matcher = 41), NOT 41 `page.tsx` routes. Of the 34 pages, 32 are live API-backed interactive/SSR pages (including L1–L5 `/credits`, `/marketplace`, `/prodops`, `/community`, `/events`) and 2 are 1-line re-export aliases (`/reviews`, `/reviews/profile`).

---

## 2. Verified Tracker, Crosswalk, Reuse & Document Discrepancies

Direct verification against `C:\manfund` revealed **9 concrete discrepancies** that MUST be repaired in Phase 0:

| # | Artifact / File | Claim / Current State | Verified Codebase Ground Truth | Required Action |
|---|---|---|---|---|
| 1 | `FEATURE_TRACKER.csv` (L1–L5, 66 rows) | `status=REVIEW` (flipped in `e6e0b4d`), but `api`, `migration`, `last_commit`, `evidence` are blank and `next_action` says *"Reopen only after a separate scope review."* | Fully implemented in `0037`–`0041`, `packages/{credits,marketplace,prodops,community,events}`, `/credits`..`/events`. Individual `AT-MF-*` rows in `TESTS.csv` are all `NOT RUN`. | Populate `migration`/`api`/`last_commit`/`evidence`, update `next_action`, and execute individual `AT-MF-*` tests. |
| 2 | `FEATURE_TRACKER.csv` (10 license-gated `Later` rows: `MF-069`–`MF-077`, `MF-099`) | `status=BLOCKED`, `migration` and `api` blank | `0041_l5_events_catalog.sql` built `mf_events.licensed_source_gate` (8 gates seeded `enabled=false`) + `attribution_takedown` + `/events/catalog-gates` & `/events/takedown`. Hourly ingest (`MF-076`) unbuilt. | Keep `BLOCKED` pending commercial licenses; document `0041` gate scaffolding in `migration`/`api`. |
| 3 | `FEATURE_TRACKER.csv` (`B06`, `B07`, `B08`) | `B06` row cites typo `0023_vault.sql`; `MF-088=REVIEW` while `AT-MF-088=NOT RUN`; B07 (14 `MF-*`) & B08 (14 `MF-*`) marked `REVIEW` with blank `api`/`migration`. | `0023_b06_vault.sql` + `0027`–`0030` + `0036` exist; B07/B08 aggregate tests pass, but **28 individual `AT-MF-*` rows** in `TESTS.csv` are `NOT RUN`. | Fix typo, reconcile `MF-088`, fill `api`/`migration`, execute/record individual `AT-MF-*` scenarios. |
| 4 | `package.json` (`test:integration`) & `TESTS.csv` | `TESTS.csv`: `141 PASS`, `8 BLOCKED`, `145 NOT RUN`. `pnpm verify:b021` stops at `db/b09-pilot.integration.mjs`. | `db/l1-credits-orgs.integration.mjs` through `db/l5-events-catalog.integration.mjs` exist in `db/` but are omitted from `test:integration`. | Add `db/l1..l5-*.integration.mjs` to `test:integration` (and `verify:all`). |
| 5 | `CROSSWALK.csv` (936 rows) | Reconciles `TEAM.txt` (`T001`–`T476`) & `EARLIER.md` (`E01`–`E460`) against `MASTER.md` / `R01`–`R67`. | **Not** a code crosswalk to `C:\manfund\reference\`: `forem-main`, `mattermost-master`, `social-app-main` are absent; only `T059` / `R06` mentions Mastodon. | Keep `CROSSWALK.csv` as planning-lineage archive; maintain code crosswalk in `/plan` & `REUSE.csv`. |
| 6 | `REUSE.csv` (100 rows) | Lists `R06` (`mastodon/mastodon`, `Avoid`, `UNPINNED`) and `LOCAL-B07/B08/B09-*`. | `forem-main`, `mattermost-master`, `social-app-main`, and `LOCAL-L1..L5-PATTERNS` are completely missing from `REUSE.csv`. | Add verified entries (`source, version, license, risk, test, reversal`) before any `reference/` reuse. |
| 7 | `SESSION_HANDOFF.md` | Claims active ticket is `B09` through `0036` at `5577fef`. | Actual HEAD is `24adcbe` (+4 commits `8db09b6`, `e6e0b4d`, `bd31a66`, `24adcbe`), `0001`–`0041`, L1–L5 packages & UIs. | Update `SESSION_HANDOFF.md` after Phase 0 verification. |
| 8 | `docs/security/asvs-threat-model.md` | `ASVS-V14-01` still says `PENDING_B07 | Vault/preview not yet built` (blocks `check-asvs.mjs --release`). | Vault & preview tokens exist (`0032`, `0036`, `vault-docs.mjs`), though real client attestation (`REC-10`) remains open. | Update `ASVS-V14-01` status accurately in Phase 0. |
| 9 | `apps/web/proxy.ts` & `apps/web/next.config.mjs` & `packages/platform/*` | `proxy.ts` `config.matcher` lists 12 prefixes; `next.config.mjs` sets only `outputFileTracingRoot`; `packages/platform/*` has unit-tested primitives. | `proxy.ts` omits `/engagements`, `/offers`, `/credits`, `/prodops` (`PROTECTED_WORKSPACE_PREFIXES`); HTML pages lack CSP/`X-Frame-Options`; `*-http.mjs` handlers don't globally use `problem-details.mjs` or `idempotency.mjs`. | Fix matcher, add Next.js security headers, and wire `packages/platform/*` globally in `apps/api/src/bootstrap.ts`. |

---

## 3. Exhaustive `C:\manfund\reference\` Inventory & Comparison Matrix

### 3.1 Repository 1: `C:\manfund\reference\forem-main\` (Forem / dev.to `1.0.0`)
- **Verified Stack:** Ruby `3.3.14` (`.ruby-version`), Rails `8.0.5` (`Gemfile`), Node `22.24.0` (`.nvmrc`), Preact `^10.20.2` + Stimulus `3.2.2` + `esbuild`, PostgreSQL (`pgvector` HNSW, `citext`, `ltree`, `pg_trgm`, `pgcrypto`, `unaccent`, `hairtrigger` triggers), Redis, Sidekiq (`6` queues, `37` cron jobs in `config/schedule.yml`), CarrierWave/S3/Cloudinary/`imgproxy`, Fastly VCL (`config/fastly/snippets/`), Algolia, in-process Rust extension `forem_native` / `forem_core` (`gems/forem_native/`).
- **Verified Paths:** `LICENSE.md`, `CLA.md`, `config/routes.rb`, `config/routes/api.rb`, `config/routes/listing.rb`, `db/schema.rb`, `app/models/{article,comment,reaction,organization,subforem,poll,podcast,event,billboard,agent_session,feedback_message,audit_log,badge,user,user_block,spam_report}.rb`, `app/policies/authorizer.rb`, `app/services/ai/*`, `app/liquid_tags/*.rb`, `app/views/layouts/_footer.html.erb`.

| Forem Capability (Verified Source) | MAN-FUND Current (`0001`–`0041`) | Status | Superset Consolidation Plan |
|---|---|---|---|
| Devise + OmniAuth (GitHub/Google/Apple/MLH) + Captcha (Turnstile/hCaptcha) + Mobile JWT exchange (`api/v0/mobile_auth_controller.rb`) | OIDC+PKCE (`0003`–`0006`, `packages/identity`), TOTP/recovery, no Turnstile runtime or mobile token exchange | **PARTIAL** | Add Turnstile verification port & mobile OAuth PKCE code-exchange (`Wave S1`). |
| `Rolify` + `Pundit` granular roles & `SubPermissions` (`authorizer.rb`) | `admin_capability` + `officer_grant` + `org_role_group` (`0036`, `0037`) | **PARTIAL** | Unify into RBAC schemes + capability permissions (`Wave S1`). |
| `User` + custom `ProfileField`/`ProfileFieldGroup`, `ProfilePin`, `UserEmbedPage` | `person_profile`, `profile_craft_detail`, `portfolio_item` (`0007`–`0015`) | **PARTIAL** | Add custom profile fields & pinned portfolio/post items (`Wave S1`/`S3`). |
| `Organization` custom domains, org pages, lead forms (`OrganizationLeadForm`), credits | `mf_orgs.{org_profile, org_member, org_role_group, screen_credit}` (`0037`) | **PARTIAL** | Add org showcase pages & consent-gated lead enquiry forms (`Wave S3`/`S4`). |
| `Subforem` multi-tenant sub-communities, custom nav/pages, `CommunityBot`, `ScheduledAutomation` | Single-tenant MAN-FUND (`0001`–`0041`) | **MISSING** | Add `mf_community.subcommunity` scoped spaces + scheduled prompts (`Wave S4`). |
| `Badge` & `BadgeAutomation` cron awarders | `mf_profile.badge` (`0010` — trust/identity checks only; credits/achievement badges deferred in `DECISIONS.md`) | **PARTIAL** | Keep identity/trust badges strict (`DECISIONS.md`); support craft milestone receipts without financial/ranking promises (`Wave S4`). |
| `Article` (`full_post`, `status`, `fullscreen_embed`), `Collection` (series), `CoAuthorInvitation`, `ContextNote`, `ArticleNotice`, `ai_disclosure_level`, ~80 Liquid embeds, Markdown/KaTeX sanitizer (`forem_core`) | `mf_community.feed_post` (short posts/news submissions), `mf_prodops.lookbook_item` (`0039`–`0040`) | **PARTIAL** | Add long-form articles, series (`Collection`), co-authoring, context notes, AI disclosure tags, safe Markdown/KaTeX/embed sanitizer (`Wave S3`). |
| Customizable `FeedConfig` + `LEVER_CATALOG` + `FieldTest` A/B experiments + `pgvector` semantic search | Chronological `public_feed` (`0040`) + PG FTS (`0018`–`0019`, `ADR-009`) | **PARTIAL** | Add tunable feed configs + opt-in semantic similarity (`pgvector` behind FTS-first `ADR-009` gate) (`Wave S3`). |
| `Poll` (single/multi/numeric/text) + `Survey` + `SurveyCompletion` | `creative_poll` single/choice (`0040`, `is_financial_offering = false`) | **PARTIAL** | Extend `creative_poll` with multi-choice, numeric scale, text responses, structured surveys (`Wave S3`). |
| `Comment` tree (`ancestry`), `DiscussionLock`, mod hide/unhide, `Reaction` + `ReactionRingDetector`, `Spam::DomainDetector` | Flat/1-level `post_comment` (`0040`), `moderation_action` (`0033`) | **PARTIAL** | Add threaded comments, discussion locks, reversible (`ADR-018`) spam/ring heuristics (`Wave S3`/`S4`). |
| `Podcast`, `PodcastEpisode`, RSS feed ingestion (`feedjira`), RSS outputs (`/feed`, `/rss`) | None | **MISSING** | Add non-monetized Podcast/Audio RSS directory & RSS/Atom feeds (`Wave S3`/`S5`). |
| `Event` + `EventMembership` + `EventSignup` + Calendar | `mf_events.{community_event, event_rsvp}` (`0041`) | **PRESENT/PARTIAL** | Add hierarchical multi-session events/festivals & calendar views (`Wave S5`). |
| `classified_listings` (stubbed/retired in Forem itself: `listings_controller.rb` returns `[]`) | `mf_marketplace.{resource_listing, resource_hold, resource_enquiry}` (`0038`) | **SUPERSET IN MF** | MAN-FUND `0038` already surpasses Forem; retain non-monetary rules (`ADR-012`). |
| `Billboard` / `BillboardCampaign` (ad server), Stripe billing, `base_subscriber` paid memberships | None (`MF-189`, `MF-190`, `MF-191` `Excluded` by `ADR-012`) | **EXCLUDED (`ADR-012`)** | Non-executable `SponsorBillingPort` interface placeholder only (`Section 7`). |
| `AgentSession` (AI coding transcript share) + `app/services/ai/*` (moderation/summary/quality/context notes) + `/llms.txt` | None | **MISSING** | Add optional AI moderation-assist (reversible `ADR-018` only, never auto-ban) & article summarization ports (`Wave S3`/`S4`). |

---

### 3.2 Repository 2: `C:\manfund\reference\mastodon-main\` (Mastodon `5.1.0-alpha.4`)
- **Verified Stack:** Ruby `4.0.10` (`.ruby-version`), Rails `~> 8.1.0` (`Gemfile`), Node `26.15` (`.nvmrc`), React `19.3.1` + Redux Toolkit + Vite `8.4.1` + Haml, PostgreSQL (Snowflake `timestamp_id` PKs, `scenic` views), Redis (`FeedManager` + pub/sub), Sidekiq (`7` queues, `19` scheduled jobs), Paperclip/S3/`ruby-vips`/`blurhash`/FFmpeg, Elasticsearch/OpenSearch (`chewy` + `stoplight`), dedicated Node.js `streaming/` server (`Express 5.3.0`, `ws 8.23.2`, `ioredis`, `pg`, SSE + WS).
- **Verified Paths:** `LICENSE`, `AUTHORS.md`, `lib/mastodon/version.rb`, `config/routes.rb`, `config/routes/fasp.rb`, `config/initializers/{3_omniauth,doorkeeper}.rb`, `streaming/index.js`, `app/models/{account,status,quote,poll,media_attachment,custom_filter,notification_policy,user_role,domain_block,appeal,account_warning,webhook,fasp/*}.rb`, `app/controllers/activitypub/*`, `app/lib/{activitypub,fasp,webhooks}/*`, `app/chewy/*`, `FEDERATION.md`.

| Mastodon Capability (Verified Source) | MAN-FUND Current (`0001`–`0041`) | Status | Superset Consolidation Plan |
|---|---|---|---|
| `streaming/` Node.js WebSocket & SSE gateway (`user`, `notification`, `list`, `direct`, `public`, `hashtag` streams enforcing blocks/mutes/filters) | Polling/SSR HTTP only | **MISSING** | Build clean-room Node.js TS WS/SSE gateway (`apps/realtime`) enforcing `mf_auth`/RLS/blocks/mutes (`Wave S2`). |
| Devise + WebAuthn (`WebauthnCredential`) + TOTP + Backup Codes + Doorkeeper OAuth2 PKCE + OIDC/SAML/LDAP | OIDC+PKCE (`0003`–`0006`), `passkey_credential_meta` metadata (`0037` — no WebAuthn ceremony yet) | **PARTIAL** | Complete WebAuthn Passkey registration/assertion ceremonies & OAuth2 scoped tokens (`Wave S1`). |
| `UserRole` 23-bitmask permissions + Pundit policies (`app/models/user_role.rb`) | `admin_capability` + `officer_grant` (`0006`, `0036`) | **PARTIAL** | Add composable permission sets/bitmasks in `mf_identity` (`Wave S1`). |
| `Account` `rel="me"` link verification (`VerifyAccountLinksWorker`), `AccountPin`, `AccountNote`, `Collection` (curated featured collections), `Backup` archive, `BulkImport` CSV | `person_profile`, `portfolio_item`, `privacy_request` export (`0033`) | **PARTIAL** | Add `rel="me"` link verification, curated profile collections, private account notes, CSV block/follow import (`Wave S1`/`S3`). |
| `Status` visibilities (`public`/`unlisted`/`private`/`direct`), `spoiler_text` CW, `StatusEdit` history, `ScheduledStatus`, `PreviewCard`, FEP-044f consent-respecting `Quote` + `InteractionPolicy` | `feed_post` (`0040`, basic text/link) | **PARTIAL** | Add visibility scopes, content warnings, edit history, scheduled posts, OG preview cards, consent-respecting quotes (`Wave S2`/`S3`). |
| `MediaAttachment` (`blurhash`, focal point `focus`, color extraction, ALT text, `ruby-vips` / FFmpeg transcoding) | `media_object` (`0008`, `sharp` image normalization + ClamAV + `MF-<alias>` watermark) | **PARTIAL** | Add `blurhash`, focal points, ALT-text metadata, bounded preview video transcoding (`ADR-020`) (`Wave S3`). |
| `CustomFilter` (`warn`/`blur`/`hide` keywords across home/notifications/search/threads) | `safety_block` (`0010`), `moderation_action` (`0033`) | **PARTIAL** | Add user-defined keyword/tag content filters (`warn`/`blur`/`hide`) (`Wave S4`). |
| `NotificationPolicy` + `NotificationRequest` (filter non-followers, new accounts, bots, limited accounts) + VAPID Web Push | `notification_inbox` + `notification_preference` (`0022`) | **PARTIAL** | Add notification filtering rules/inbox requests + VAPID Web Push worker (`Wave S4`). |
| `TranslationService` (DeepL/LibreTranslate) + `SearchQueryParser` operators + `AccountSuggestions` | `i18n.mjs`, PG FTS (`0018`–`0019`) | **PARTIAL** | Add structured search query operators & opt-in translation port (`disabled` until external key/consent) (`Wave S3`). |
| `Report`, `Appeal`, `AccountWarning` (strikes), `DomainBlock` (`silence`/`suspend`), `ModerationSubscription`, `Admin::ActionLog`, `Admin::Metrics` (retention cohorts) | `whistleblower_report`, `moderation_action`, `moderation_appeal`, `audit_event`, `pilot_score_snapshot` (`0033`–`0035`) | **PARTIAL** | Add strike presets, domain blocks, retention cohort analytics, admin action explorer (`Wave S4`). |
| Outbound signed `Webhook` (`account.*`, `report.*`, `status.*`) | `outbox_event` / `event_delivery` (`0002`, `0028` internal email outbox) | **PARTIAL** | Add HMAC/Ed25519 signed outbound webhook dispatcher (`Wave S4`). |
| ActivityPub S2S (`WebFinger`, `NodeInfo`, HTTP Signatures, `Relay`, FEP-8b32/044f/8fcf) + `FASP` external providers (`config/routes/fasp.rb`) | None (`R06` explicitly warns federation conflicts with media withdrawal / `ADR-010`) | **MISSING (GATED)** | Implement clean-room **federation/FASP port interfaces** disabled by feature flag by default; require explicit privacy/media-withdrawal guarantee before enabling (`Wave S4`). |

---

### 3.3 Repository 3: `C:\manfund\reference\mattermost-master\` (Mattermost `12.3.0`)
- **Verified Stack:** Go `1.27.5` (`server/go.mod`), PostgreSQL-only (`249` migrations `000001`–`000249` via `mattermost/morph`), `gorilla/mux` + `gorilla/websocket`, `rueidis` Redis + striped LRU cache, `hashicorp/go-plugin` RPC (`62` hooks), `docextractor`, S3/MinIO/Azure/local `filestore`, `webapp/` React `19.3.1` + Redux `5` + TipTap `3.35.1` + `@mui/material 5.18` + Monaco + PDF.js. *(Note: Bleve is NOT present; Playbooks/Boards/Calls/Agents are external plugins in `server/Makefile:164-178`; `server/enterprise/` is Commercial Source-Available.)*
- **Verified Paths:** `LICENSE.txt`, `LICENSE.enterprise`, `NOTICE.txt`, `server/Makefile`, `server/enterprise/{LICENSE,local_imports.go,external_imports.go}`, `server/channels/api4/` (66 handler files), `server/channels/wsapi/`, `server/channels/app/platform/{web_hub,web_conn,websocket_router}.go`, `server/channels/db/migrations/postgres/`, `server/channels/jobs/`, `server/channels/audit/`, `server/public/model/{license,role,websocket_message}.go`, `webapp/channels/src/plugins/registry.ts`.

| Mattermost Capability (Verified Source) | MAN-FUND Current (`0001`–`0041`) | Status | Superset Consolidation Plan (Clean-Room / License-Safe) |
|---|---|---|---|
| **Team Edition (Apache-2.0 `webapp/` / Go core clean-room)**: Channels (Public/Private/DM/GM), sidebar categories, channel join requests, channel bookmarks, pinned posts, threads (`threadmemberships`), emoji reactions, custom emojis | `dm_thread`/`dm_message` (`0040`), `inquiry_message` (`0022`), `project_member_role` (`0031`) | **PARTIAL** | Add workspace channels, categories, join requests, bookmarks, pins, threads, custom emoji & reactions in `mf_community`/`mf_vault` (`Wave S2`). |
| Sharded WebSocket Hubs (`web_hub.go`), `deadQueue` reliable resume (`web_conn.go`), typing indicators, online/away/DND/custom status, 90+ WS event types | None | **MISSING** | Clean-room TS sharded WS hub + circular reconnect buffer + presence/typing events (`Wave S2`). |
| Server-synced `drafts`, `scheduledposts` (one-off + recurring), post edit history & version restore, post reminders | `draft_autosave` (`0039` prodops only), `document_version` (`0031`) | **PARTIAL** | Add unified server drafts, scheduled/recurring posts, post edit/restore history, reminders (`Wave S2`). |
| Post priority (`urgent`/`important`), persistent notifications, `postacknowledgements` (`/ack`), `TemporaryPosts` / `ReadReceipts` (burn-on-read `/reveal`, `/burn`, ephemeral wipe audit) | `notification_inbox` (`0022`) | **PARTIAL** | Add post priority, read acknowledgements, and Vault/DM burn-on-read ephemeral posts with immutable audit (`Wave S2`). |
| `fileinfo` + chunked `uploadsessions` + `docextractor` (PDF/Office/text indexing) + `imageproxy` | `media_object` (`0008`, <=40 KiB upload route `/api/upload`, ClamAV + `sharp`), `vault_document` (`0032`) | **PARTIAL** | Add chunked resumable upload sessions + clean-room TS document text extraction (`Wave S3`). |
| `roles` + `schemes` + `usergroups` (Team/Channel/System schemes) | `org_role_group` (`0037`), `admin_capability` (`0036`) | **PARTIAL** | Add hierarchical RBAC schemes & user-group `@mention`/access syncing (`Wave S1`). |
| `PropertyGroups`/`PropertyFields`/`PropertyValues` + `CustomProfileAttributes` (`CPA`) | `profile_craft_detail` (`0011`) | **PARTIAL** | Add typed custom property groups/fields for profiles, projects, and Vault assets (`Wave S1`). |
| Bots (`bots`), Incoming/Outgoing Webhooks, Slash Commands (`/commands`), Interactive Dialogs (`open`/`submit`), OAuth2 Apps + Outgoing OAuth | None | **MISSING** | Add clean-room Bot accounts, webhooks, slash commands, interactive dialogs, OAuth2 client apps (`Wave S2`/`S4`). |
| **Enterprise-Gated in Mattermost (`server/enterprise/LICENSE` — DO NOT COPY)**: ABAC/CEL `AccessControlPolicies`, `Compliance` reports, `DataRetention` policies, `ContentFlagging` queues, `DeliveryTracking`, `IPFiltering`, `AutoTranslation`, `LDAP`/`SAML`, `Metrics` (`/metrics`), `Elasticsearch`, `SharedChannels`/`RemoteCluster`, `IDLoadedPush`, `Intune` | `privacy_request`/`deletion_tombstone`/`retention_policy` (`0033`), `moderation_action` (`0033`), `audit_event` (`0002`) | **PARTIAL / EE-RESTRICTED** | **Never copy `server/enterprise/`!** Implement clean-room TS/PG equivalents: ABAC rule evaluator, compliance CSV/JSON export jobs, granular retention worker, flagging reviewer queue, CIDR IP allowlists, Prometheus `/metrics` (`prom-client`), guest magic-links (`Wave S1`/`S4`). |
| **External Plugins (`Playbooks`, `Boards`, `Calls`, `Agents`)** + `go-plugin` RPC | `project_task`/`task_dependency` (`0032`), `engagement` 8-step onboarding (`0031`), `approve_expense_claim` (`0039`) | **SUPERSET / PARTIAL** | Keep Playbooks/Boards native inside `mf_engagements` (`project_task` + 8-step `engagement` workflows); provide webhook/dialog integration ports + placeholder `VoiceCallPort` (`ADR-003` monolith, no Go binary RPC) (`Wave S2`). |
| Desktop OAuth token exchange (`/login/desktop_token`), Mobile SSO PKCE `/login/sso/code-exchange`, Guest accounts (`Promote`/`Demote`) | Web OIDC+PKCE (`/api/auth/callback`) | **PARTIAL** | Add mobile/desktop PKCE code-exchange endpoints & scoped time-bounded guest accounts (`Wave S1`). |

---

### 3.4 Repository 4: `C:\manfund\reference\social-app-main\` (Bluesky `bsky.app@1.140.0`)
- **Verified Stack:** React `19.3.0`, React Native `0.88.1`, Expo `58.0.23`, React Native Web `^0.21.4`, TypeScript + React Compiler + Reanimated `4.8.1`, TanStack Query `^5.96.2` (keyed by `currentDid`), MMKV + AsyncStorage/localStorage + `BroadcastChannel`, `@atproto/lex` + `@bsky/sdk`, Lingui `5.9.2` (44 locales / 42 user languages), native modules (`bottom-sheet`, `expo-bluesky-swiss-army`, `expo-bluesky-gif-view`, `expo-bluesky-image-compressor`, `expo-emoji-picker`, `expo-receive-android-intents`, `Share-with-Bluesky`, `BlueskyNSE`, `BlueskyClip`, `TrendingTopicsWidget`), auxiliary servers (`bskyweb/` Go/Echo SSR, `bskyembed/` Preact, `bskylink/` Node/Kysely short-linker + safelink, `bskyogcard/` Satori/Resvg PNG card generator).
- **Verified Paths:** `LICENSE`, `NOTICE.md`, `ASSETS.md`, `licenses/APACHE-2.0.txt`, `package.json`, `app.config.js`, `lexicons.json`, `src/state/{session/session-core.ts,persisted/*,messages/*,preferences/*}`, `src/ageAssurance/*`, `src/screens/{Onboarding,StarterPack,Messages,Moderation,ModerationInbox,Search,VideoFeed,Settings}/*`, `src/view/com/composer/Composer.tsx`, `src/features/{polls,editPost,postImage,liveNow,feedFeedback,gifPicker,profileLinks}/*`, `bskylink/src/`, `bskyogcard/src/`, `bskyembed/src/`.

| Bluesky Capability (Verified Source) | MAN-FUND Current (`0001`–`0041`) | Status | Superset Consolidation Plan |
|---|---|---|---|
| Multi-account `SessionBundle`, `<Fragment key={did}>` full tree reset, `QueryProvider` keyed by DID, `BroadcastChannel` multi-tab sync | Single active cookie session (`apps/web/lib/auth-context.tsx`), `db/multi-account.integration.mjs` | **PARTIAL** | Add backend multi-session switcher endpoints + client keyed Query/BroadcastChannel isolation (`Wave S1`, `Phase 3`). |
| Region/OS/birthdate `ageAssurance` policy engine (`expo-age-range`, IP/GPS region rules, gating DMs/adult content) | `age-consent.mjs` (`0003` — 18+ consent gate `ADR-014`) | **PARTIAL** | Expand backend region/policy age-assurance state machine (preserving `ADR-014` 18+ & `ADR-019` no biometrics) (`Wave S1`). |
| Multi-step Onboarding + **Starter Packs** (People/Feeds/Posts bundle + "Follow all" + QR share + wizard) | `onboarding_step` (`0007`–`0009` profile/craft steps) | **PARTIAL** | Add Starter Packs (curated craft/crew/feed packs with bulk follow & QR/short-link share) (`Wave S3`). |
| Multi-post Thread Composer, >4 image gallery promotion, ALT-text requirement, post edit history, threadgate/postgate, `app.bsky.draft.*` | `feed_post` (`0040`, single post) | **PARTIAL** | Add thread composer API, ALT-text metadata enforcement, reply/quote gates (`threadgate`/`postgate`), edit history (`Wave S3`). |
| `bskylink` short links + **Link Safety Interstitials (`safelink`)** + Apple/Android site associations | None | **MISSING** | Build `packages/platform` short-link & safe-link warning service + `.well-known/{assetlinks,apple-app-site-association}` (`Wave S3`, `Phase 2`). |
| `bskyogcard` Satori/Resvg dynamic OG PNG cards & `bskyembed` Preact post embed widget | Basic SSR `/u/[handle]` | **MISSING** | Add clean-room Satori/Sharp dynamic OG card endpoint + embeddable public post widget (`Wave S3`). |
| Pluggable Labelers (`MAX_LABELERS=20`), `tools.ozone.inbox.*` moderation inbox, muted words/tags, modlists, thread mutes | `moderation_action` + `whistleblower_report` (`0033`) | **PARTIAL** | Add user-subscribed advisory labelers, muted words/tags, reusable modlists, thread mutes (`Wave S4`). |
| Group Chat join links & approval queues (`MessagesJoinRequests`), message reactions, inbox requests | `dm_thread`/`dm_message` (`0040`, 1:1 request/accept) | **PARTIAL** | Add group DM threads, invite links with owner approval, message reactions (`Wave S2`). |
| Live Now status indicator (`src/features/liveNow/`), Automation/Bot label (`BotBadge`), Verification / Trusted Verifier badges | `badge` (`0010`), `credential` (`0030`) | **PARTIAL** | Add Bot/Automation disclosure label & Live Event indicator (`Wave S4`/`S5`). |
| Native Android/Mobile: App Links, `ACTION_SEND` intent, FCM channels (`messages`/`activity`/`moderation`), Play Integrity warmup, `Lingui` 42-locale architecture, `PrivacySensitive` | Web-only (`i18n.mjs` basic) | **MISSING (PHASE 2)** | Map directly to **Phase 2 Flutter Android** (`AppAuth`, `FLAG_SECURE`, Play Integrity, FCM channels, share intents) & **Phase 3 Web i18n** (`Section 8`). |

---

## 4. Software License Obligations & `REUSE.csv` Governance

Support for copying or porting code across all four `reference/` repositories MUST obey strict legal boundaries per repository and subtree (`AGENTS.md`, `MASTER.md:729-732`):

| Repository & Subtree | Exact Verified License | Copyleft / Commercial Scope | Mandatory Obligations When Copying or Porting Code |
|---|---|---|---|
| **`social-app-main`** (root TS/JS/RN code, `modules/expo-emoji-picker`) | **MIT** (`LICENSE`, `modules/expo-emoji-picker/LICENSE`) | Permissive | Retain Bluesky copyright notice (`Copyright 2023–2026 Bluesky Social PBC`) & MIT permission text. Strip ATProto federation assumptions when adapting to PG RLS. |
| **`social-app-main`** (`licenses/APACHE-2.0.txt`, Material Icons, `bskyweb` Go deps) | **Apache-2.0** (`NOTICE.md`) | Permissive + Patent/Notice | Preserve `NOTICE` attributions (`Copyright 2018 Google, Inc.`, etc.), state changes in modified files, respect patent termination clause. |
| **`social-app-main`** (`assets/fonts/inter/`, `bskyogcard/.../OFL-NOTO.txt`) & `mastodon-main` (`cal-sans-ui`) | **SIL OFL 1.1** | Font copyleft | Fonts may be bundled/distributed free, never sold standalone; preserve `OFL.txt` and Reserved Font Name rules (`Source` for CJK). |
| **`social-app-main` NON-MIT CARVE-OUTS** (`ASSETS.md`) | **Proprietary / Bluesky-Only** | **DO NOT COPY** | **MUST REPLACE**: `assets/illustrations/` (Owen D. Pomery), `assets/icons/ui/` (Iconists), `assets/kawaii*.png`, `assets/app-icons/`, `assets/splash/`, `src/view/icons/Logo*.tsx`, `assets/images/` (undocumented provenance), third-party brand marks, and Sentry/GrowthBook keys. |
| **`mattermost-master`** (`webapp/`, `server/templates/`, `server/i18n/`, `server/public/`, `webapp/platform/eslint-plugin`) | **Apache-2.0** (`LICENSE.txt:14-15`, `webapp/channels/LICENSE.txt`) | Permissive **ONLY IF DECOUPLED** | Preserve `NOTICE.txt` (13,766 lines of upstream attributions) & copyright headers; **do not** link/modify Mattermost Platform Go server or you void the AGPL non-enforcement promise (`LICENSE.txt:14-20`). Replace all "Mattermost" trademarks. |
| **`mattermost-master`** (`server/channels/`, `server/platform/`, `server/cmd/` source builds) | **AGPL-3.0** (`LICENSE.txt:9-12`) or Commercial | **Strong Network Copyleft (§13)** | Any direct copy/port of Go `server/` logic into MAN-FUND's backend triggers **AGPL-3.0 §13** Corresponding Source disclosure for the entire Combined Work served over a network. **Preferred:** Clean-room TypeScript/PG re-implementation; **if copied:** isolate service + comply with AGPL §13 or relicense repo under AGPL-3.0. |
| **`mattermost-master`** (`server/enterprise/`, `LICENSE.enterprise`) | **Mattermost Source Available / Commercial EE** | **PROHIBITED IN PROD WITHOUT E20 LICENSE** | **NEVER copy** `server/enterprise/{metrics,elasticsearch,message_export}` or closed EE hooks (`access_control`, `compliance`, `data_retention`, `ldap`, `saml`, `ip_filtering`, `autotranslation`, `intune`, `push_proxy`) into MAN-FUND without a paid Mattermost E20 seat subscription. Build clean-room TS/PG modules instead. |
| **`forem-main`** (`gems/forem_native/crates/forem_core`) | **MIT** (`Cargo.toml:7`, `forem_native.gemspec:15`) | Permissive | Retain copyright/MIT notice if porting Rust Markdown/sanitizer/RSS/social-image logic (or compiling to WASM/Node N-API). |
| **`forem-main`** (entire Rails/JS app) | **AGPL-3.0-or-later** (`LICENSE.md`, `package.json:50`) | **Strong Network Copyleft (§13)** | Direct copy/port of Ruby/JS logic into MAN-FUND backend requires prominent UI/network Corresponding Source download (`app/views/layouts/_footer.html.erb:33-41`) and AGPL-3.0 licensing of the Combined Work (`CLA.md` governs upstream PRs). **Preferred:** Clean-room TS/PG re-implementation (zero AGPL contagion), OR isolated unmodified/§13-compliant companion microservice. |
| **`mastodon-main`** (Rails app + Node `streaming/`) | **AGPL-3.0-or-later** (`LICENSE`, `streaming/package.json:3`) | **Strong Network Copyleft (§13)** | Direct copy/port (especially `streaming/index.js`) triggers AGPL-3.0 §13 source-link disclosure (`Mastodon::Version.source_url`) for the Combined Work. **Preferred:** Clean-room TS/PG re-implementation of `apps/realtime` WS/SSE hub, OR isolated unmodified/§13-compliant service. |
| **`FEATURE_TRACKER.csv` License-Gated Rows** (`MF-069`–`MF-077`, `MF-099`) | **External Commercial Data Licenses** | **BLOCKED (`enabled = false`)** | Keep `mf_events.licensed_source_gate.enabled = false` for `TMDB`, `IMDb`, `BookMyShow`, release calendars, trailers, critic summaries, box office, and enterprise mass auditions until commercial agreements are signed. |

### Required `REUSE.csv` Governance Workflow
Before copying or adapting ANY file/module from `reference/`, add a row to `REUSE.csv` with all 7 columns (`id, source, version_or_commit, license, risk_and_notes, verification_test, reversal_path`):
1. Immediately in Phase 0, add inventory baseline rows for `forem-main`, `mattermost-master`, `social-app-main`, and `LOCAL-L1..L5-PATTERNS` (matching `LOCAL-B07/B08/B09`).
2. For each ported or adapted module (e.g., `REUSE-SOC-SESSION`, `REUSE-SOC-BSKYLINK`, `REUSE-MM-WEB-CLIENT`, `REUSE-FOREM-CORE-MIT`), record the **exact subtree SPDX license**, whether it is **MIT/Apache direct copy** vs **clean-room TS/PG re-implementation of AGPL/EE concept**, attribution notice path, unit/integration test command, and exact deletion/revert instructions (`reversal_path`).

---

## 5. Superset Master Architecture & Phased Implementation Roadmap

All new backend functionality consolidates into **MAN-FUND's TypeScript/Node (`apps/api`, `apps/worker`, new `apps/realtime`, `packages/*`) and PostgreSQL 19 (`db/migrations/`)** stack (`ADR-003` modular monolith + isolated worker/realtime processes).

```mermaid
flowchart TB
  subgraph Clients["Clients (Phased)"]
    WMin["Phase 1: Minimal Web Console (apps/web)"]
    Mob["Phase 2: Flutter Android (ADR-007)"]
    WFull["Phase 3: Full Web App (apps/web)"]
  end

  subgraph Edge["Edge & BFF"]
    Proxy["Next.js Proxy / OIDC PKCE / Security Headers"]
    RT["apps/realtime: TS WebSocket & SSE Gateway (Sharded Hubs + deadQueue)"]
  end

  subgraph Core["apps/api: NestJS + Framework-Free Domain Packages (TS/MJS)"]
    Plat["packages/platform (RFC9457, Idempotency, Audit, Crypto, SafeLink, OGCard)"]
    Id["packages/identity + profile + uploads (Passkeys, ABAC/RBAC, AgeAssurance, Properties)"]
    Hire["packages/opportunities + hiring + engagements (Vault, 8-Step, Offers, Tasks)"]
    Comm["packages/community + events + marketplace + credits + prodops (Articles, Threads, Quotes, Channels, Polls, Podcasts, Feeds)"]
    Gov["packages/governance + pilot (Labelers, Filters, Retention, Appeals, T14, KillSwitch)"]
    Port["Non-Executable Ports: ADR-012 Finance | Federation/FASP | Licensed Catalogs"]
  end

  subgraph Workers["apps/worker (mf_processor)"]
    W1["ClamAV + sharp + BlurHash + DocExtractor"]
    W2["Email Outbox + WebPush + Signed Webhooks + Retention"]
  end

  DB["PostgreSQL 19 (17+ Schemas, 100% Forced RLS, SECURITY DEFINER SET search_path=pg_catalog, pgvector opt-in)"]

  WMin & Mob & WFull --> Proxy & RT
  Proxy --> Core
  RT <-->|"PG LISTEN/NOTIFY or Valkey PubSub"| Core
  Core --> DB
  Workers --> DB
```

### Phase 0: Baseline Hygiene, Security Wiring & Tracker Reconciliation (`0042`)
1. **Security & Edge Fixes:**
   - `apps/web/proxy.ts`: Add `/engagements/:path*`, `/offers/:path*`, `/credits/:path*`, `/prodops/:path*` to `config.matcher`.
   - `apps/web/next.config.mjs`: Add `Content-Security-Policy`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`.
   - `db/migrations/0042_phase0_security_rls_sync.sql`: `ALTER TABLE mf_identity.draft ENABLE ROW LEVEL SECURITY; ALTER TABLE mf_identity.draft FORCE ROW LEVEL SECURITY;` (plus `mf_auth` deny-by-default verification).
   - `apps/api/src/bootstrap.ts` & `packages/*/*-http.mjs`: Globally wire `packages/platform/problem-details.mjs` (RFC 9457 `application/problem+json`), `idempotency.mjs`, `logger.mjs`, `audit.mjs`, and `cors-csrf.mjs`.
2. **Contract, Test Runner & Doc Sync:**
   - Repair OpenAPI drift across `openapi/{opportunities,hiring,engagements,governance,pilot,credits,marketplace,prodops,community,events}.json` (add the 10 missing routes + 8 `/openapi.json` paths).
   - Add `db/l1-credits-orgs.integration.mjs`..`db/l5-events-catalog.integration.mjs` to `package.json` `test:integration`.
   - Update `FEATURE_TRACKER.csv`, `REUSE.csv`, `TESTS.csv`, `docs/security/asvs-threat-model.md` (`ASVS-V14-01`), and `SESSION_HANDOFF.md`.

### Phase 1: Backend Superset Consolidation (`0043`–`0055`+)

| Wave | Migrations & Target Packages | Consolidated Capabilities (from `reference/`) | License Strategy |
|---|---|---|---|
| **S1: Identity, RBAC/ABAC, Properties & Age Assurance** | `0043`–`0045`<br>`packages/identity`, `packages/profile`, `packages/governance` | • WebAuthn Passkey register/login/revoke ceremonies (completing `0037` `passkey_credential_meta`, Mattermost + Mastodon)<br>• Multi-account active session switching & desktop/mobile PKCE code-exchange (`social-app`, Mattermost)<br>• Composable RBAC permission schemes & user groups (`mattermost` clean-room)<br>• ABAC rule engine (clean-room TS/PG evaluator replacing Mattermost EE CEL)<br>• Typed Property Groups/Fields/Values (`CustomProfileAttributes`, `mattermost`) + `rel="me"` link verification (`mastodon`) + pinned profile items (`forem`)<br>• Region/birthdate/OS-signal Age Assurance state machine (`social-app`, `ADR-014` 18+, `ADR-019` no biometrics)<br>• CIDR IP allowlists/blocks (`mattermost`/`mastodon` clean-room) + scoped time-limited Guest accounts (`mattermost`) + Turnstile verification port (`forem`) | **Clean-room TS/PG** (Mattermost server/EE & Mastodon are AGPL/Commercial; `social-app` state machine patterns MIT) |
| **S2: Realtime WS/SSE Gateway, Channels, DMs & Rich Collaboration** | `0046`–`0048`<br>New `apps/realtime/`, `packages/community`, `packages/engagements`, `packages/hiring` | • **Clean-room TS WebSocket + SSE Gateway** (`apps/realtime`) with sharded hubs, 128-event circular `deadQueue` reconnect resume, JSON framing, PG `LISTEN/NOTIFY` (or Valkey) fanout, strictly enforcing RLS/blocks/mutes/filters (`mastodon/streaming` + `mattermost/wsapi` architecture)<br>• Channels (Public/Private/DM/Group DM), sidebar categories, join requests + approval queues, channel bookmarks, pinned posts, typing indicators, presence/custom status (`mattermost`, `social-app`)<br>• Server-synced drafts, scheduled & recurring posts, post edit/restore history, reminders (`mattermost`)<br>• Post priority (`urgent`/`important`), persistent read acks, **Burn-on-read / Ephemeral posts** with immutable wipe audit (`mattermost` clean-room)<br>• Custom emojis & reactions (`mattermost`), Bot accounts, Incoming/Outgoing Webhooks, Slash Commands, Interactive Dialogs, OAuth2 apps (`mattermost` clean-room) | **Clean-room TS/PG** (Avoids AGPL contagion from `mastodon/streaming` & Mattermost Go `server/`) |
| **S3: Rich Publishing, Threads, Media, Discovery & Link Services** | `0049`–`0051`<br>`packages/community`, `packages/uploads`, `packages/opportunities`, `packages/platform` | • Long-form Articles, Series (`Collection`), Co-author invitations, Context Notes, AI disclosure tags (`forem`)<br>• Safe Markdown/KaTeX/oEmbed sanitizer (evaluate MIT `forem_core` crate via WASM/N-API OR clean-room TS `remark`/`sanitize-html`)<br>• Multi-post Threads, >4 image gallery schema, ALT-text enforcement, `threadgate`/`postgate` interaction policies, FEP-044f consent-respecting Quote Posts + quote detachment (`mastodon`, `social-app`)<br>• Multi-format Polls (multi-choice, numeric, text) & Surveys (`forem`)<br>• Curated Collections & Starter Packs (bulk follow + QR) (`mastodon`, `social-app`)<br>• Tunable Feed Configs (`LEVER_CATALOG`), Trending topics/cards, Search query operators, opt-in `pgvector` semantic similarity (`ADR-009` FTS-first gate) (`forem`, `mastodon`)<br>• Chunked/resumable upload sessions (`tus`/`mattermost`), `blurhash` + focal points (`mastodon`), bounded approved preview video pipeline (`ADR-020`), PDF/text `docextractor` (`mattermost` clean-room TS)<br>• Short-links + **SafeLink warning interstitials** + **Dynamic OG PNG cards** (`bskylink`/`bskyogcard` MIT adaptation via `sharp`/`satori`) + RSS/Atom feeds | **MIT** (`social-app`, `forem_core` optional) + **Clean-room TS/PG** |
| **S4: Moderation, Labelers, Notifications, Subcommunities & Federation Ports** | `0052`–`0053`<br>`packages/governance`, `packages/community`, `packages/orgs`, `apps/worker` | • User-subscribed Labelers (`MAX_LABELERS=20`), muted words/tags, reusable modlists, thread mutes (`social-app`)<br>• `CustomFilter` (`warn`/`blur`/`hide` contexts), `NotificationPolicy` inbox filtering for non-followers/bots/new accounts (`mastodon`)<br>• Content Flagging reviewer queues, `AccountWarning` strikes/presets, Domain blocks (`silence`/`suspend`), Retention cohort analytics (`mattermost`/`mastodon`)<br>• **Reversible** spam/domain/reaction-ring heuristics + optional AI moderation assist (`forem`, `ADR-018` — never auto-ban)<br>• VAPID Web Push, grouped push payloads, RFC 8058 one-click email unsubscribe, scheduled digests (`mastodon`, `forem`, `social-app`)<br>• Data Retention & Compliance Export worker (`mattermost` clean-room) + Prometheus `/metrics` (`prom-client`, non-EE)<br>• `Subcommunity` scoped spaces (`forem` `Subforem`) + Outbound HMAC/Ed25519 Webhooks (`mastodon`)<br>• **Gated Federation / FASP Port Interfaces** (default `enabled=false` per `R06` & `ADR-010` withdrawal safety) | **Clean-room TS/PG** + **MIT** (`social-app` moderation concepts) |
| **S5: Non-Monetary Podcasts, Calendars, Catalog Gates & ADR-012 Ports** | `0054`–`0055`<br>`packages/events`, `packages/marketplace`, `packages/prodops`, `packages/platform` | • Non-monetized Podcast/Audio RSS directories & episodes (`forem`)<br>• Hierarchical multi-session Events & Calendar exports (`forem` + `0041`)<br>• Org Showcase Pages & consent-gated Lead Forms (`forem`)<br>• Hourly catalog ingest worker **scaffolding** for `MF-076` behind `mf_events.licensed_source_gate` (all 8 gates remain `enabled=false`)<br>• **Non-Executable ADR-012 Interface Placeholders** (`Section 7`) | **Clean-room TS/PG** |

---

## 6. End-to-End Backend Security & Production Code Quality Controls

Every slice in Phase 0 and Phase 1 MUST enforce these non-negotiable controls:

1. **Identity, Session & Step-Up Authentication:**
   - OIDC + PKCE (`S256`) + `RS256` JWKS verification (`apps/web/app/api/auth/callback/route.ts`) + WebAuthn Passkeys + TOTP MFA + recovery codes (revoking prior sessions & dropping elevated OTP claims per `DECISIONS.md` 2026-12-21).
   - Fresh MFA (`<= 5 minutes`, `m.revoked_at IS NULL`) mandatory for Studio Vault creation/document upload/preview grant, privileged governance/pilot/review RPCs, and org owner transfers.
   - Multi-account isolation: server sessions strictly scoped by `account_id` + `session_epoch`; zero cross-account cache bleed.
2. **Database Isolation & Authorization:**
   - Runtime DB connections use least-privilege `mf_auth` (`NOBYPASSRLS`) for API/realtime and `mf_processor` for background workers; superuser roles forbidden in runtime pools.
   - **100% forced RLS** (`ENABLE` + `FORCE ROW LEVEL SECURITY`) on all user/tenant/domain tables keyed to transaction-local `manfund.account_id` and `manfund.bearer_hash`.
   - Every `SECURITY DEFINER` function MUST declare `SET search_path = pg_catalog`, `REVOKE ALL FROM PUBLIC`, grant `EXECUTE` only to `mf_auth`/`mf_processor`, and pass `node tools/audit-schema.mjs` with **0 exceptions**.
   - **DB-Backed Privilege Checks:** `mf_governance.require_privileged_operator` verifies DB capability + active session + fresh MFA; edge proxy strips spoofable headers (`x-mf-privileged-session`, `x-client`).
   - **ABAC + Anti-Self-Approval:** Enforce `actor <> subject` on reviews, credit corroborations, two-person expense claim approvals (`0039`), and dual `MF-182` release approvals (`0034`).
3. **API Edge, Validation & Real-Time Security:**
   - Global RFC 9457 `application/problem+json` error serializer (`packages/platform/problem-details.mjs`), strict Zod schema validation, correlation IDs (`x-correlation-id`), `Idempotency-Key` + `If-Match` `expectedVersion` optimistic concurrency (`0029`, `0031`).
   - Same-origin CSRF (`Origin` vs `Host`, `Sec-Fetch-Site`, `x-mf-csrf`), rolling-window PostgreSQL rate limiting (`429`, `0033`), Next.js `CSP` + `X-Frame-Options: DENY` + `Referrer-Policy`.
   - Real-time WS/SSE gateway authenticates per connection, re-validates session revocation/block/mute changes, and enforces channel/Vault membership on every broadcast.
4. **Media, Vault & Privacy Hardening:**
   - Upload quarantine vs cleared bucket separation (`ADR-010`), magic-byte verification, ClamAV scan (`packages/uploads/clamd-client.mjs`), `sharp` re-encoding + EXIF strip, `MF-<alias>` dynamic watermarked previews (`packages/engagements/vault-docs.mjs`), live per-page `preview_token` verification.
   - Confidential Vault lock-down: active applicants barred from temporary Vault grants (`NO_CANDIDATE_VAULT_MEMBERSHIP`), `deletion_tombstone` post-restore scrubbing (`AT-MF-172`), encrypted sensitive tokens (`crypto-envelope.mjs`).
5. **Production Code Quality Gates:**
   - TypeScript strict mode (`tsc --noEmit`), ESLint (`pnpm lint`), deterministic builds, parameterized SQL only (zero string-interpolated SQL), structured JSON logging (`logger.mjs`) with PII redaction, Prometheus non-EE metrics (`/metrics`), OpenTelemetry tracing hooks, zero secrets (`pnpm security:scan`), and `node tools/check-asvs.mjs --release`.

---

## 7. ADR-012, B09 & Non-Executable Placeholder Specifications

### 7.1 Mandatory Runtime Exclusions (Never Executable in Pilot/Current Code)
- **ADR-012 (`MF-032`, `MF-066`, `MF-078`, `MF-184`–`MF-200`):** No financial custody, escrow, payment processing, crowdfunding, paid ticketing, GST payouts, revenue waterfalls, sponsor cash/ad billing, or SEBI investment flows. Enforced at DB level via `CHECK (payment_execution_enabled = false)` (`0039`), `CHECK (is_financial_offering = false)` (`0040`), `CHECK (ticket_price_enabled = false)` (`0041`), and `off_platform_disclaimer` (`0038`).
- **B09 Closed Enrollment (`MF-182`):** `enrollment_enabled = false` by default; `mf_pilot.enroll_production` executes `evaluate_pilot_kill_switch(build_sha)` blocking enrollment unless 2 distinct human approvals exist for the exact SHA, zero open `HIGH`/`CRITICAL` security incidents exist, recovery drill is `<= 7d` fresh, and budget circuit-breaker is not tripped.
- **ADR-019 & ADR-020:** `biometric_collected = false` (`0039`); no mass public video hosting.
- **License-Gated Catalogs (`MF-069`–`MF-077`, `MF-099`):** `mf_events.licensed_source_gate.enabled = false` (`LICENSE_REQUIRED`/`DISABLED`).

### 7.2 Non-Executable Interface Placeholders (for Future Post-Pilot Phases)
Define strongly-typed TypeScript interfaces in `packages/platform/future-ports.d.mts` and fail-closed stub adapters in `packages/platform/future-ports.mjs` that unconditionally throw `new DisabledPortError('ADR_012_DISABLED')` (logged to `audit_event` if invoked):
1. `PaymentEscrowPort` (`authorizeHold`, `releaseMilestone`, `refundEscrow` — `MF-186`)
2. `TicketingCheckoutPort` (`createCheckoutSession`, `issuePaidTicket`, `reconcileRefund` — `MF-066`, `MF-197`)
3. `ExpensePayoutPort` (`executeVendorPayout`, `generateGstInvoice`, `extractOcrReceipt` — `MF-192`, `MF-193`)
4. `SponsorBillingPort` (`createBillboardCampaign`, `chargeSubscription`, `allocatePatronCredit` — `MF-185`, `MF-189`–`MF-191`)
5. `InvestmentCompliancePort` (`verifyInvestorEligibility`, `calculateRecoupmentWaterfall`, `recordIpRightsPackage` — `MF-032`, `MF-187`, `MF-188`, `MF-196`, `MF-200`)
6. `ExternalFederationPort` (`publishActivityPubObject`, `syncFaspProvider` — feature-flagged OFF per `R06`/`ADR-010`)
7. `VoiceCallPort` (`createCallSession`, `issueTurnCredentials` — placeholder for future Mattermost Calls equivalent)

---

## 8. Frontend Phasing: Minimal Web -> Phase 2 Flutter Android -> Phase 3 Web

### 8.1 During Phase 0 & Phase 1 — Minimal Web UI (`apps/web`)
- Keep `apps/web` (`Next.js 16` + Apple Studio Porcelain CSS) intentionally lean as a **verification harness and admin/Vault operator console**.
- Only add minimal controls to existing pages (or minimal test routes) required to exercise new S1–S5 APIs and run Playwright acceptance gates (`b07-b09-browser.integration.mjs` style). Defer visual polish, rich feed cards, and custom design overhaul to Phase 3.

### 8.2 Phase 2 — Flutter Android Application (`apps/mobile_android/`, `ADR-007`)
**Strict Entry Gate (`DECISIONS.md` ADR-007):** Do NOT start Phase 2 until Phase 1 backend APIs, OpenAPI v1 specs, security audits, and web release gates hold.
- **Core Architecture:**
  - Flutter (Dart, stable channel) with Clean Architecture (`core/network`, `core/auth`, `core/storage`, `features/*`), Riverpod or Bloc state management, and **OpenAPI-generated typed Dart/Dio clients** (`openapi/*.json`) + WebSocket/SSE stream client (`apps/realtime`).
- **Security & Mobile Identity (`social-app` + `mattermost` + `MASTER.md`):**
  - **OIDC + PKCE External Browser Login** (`flutter_appauth` / Android Custom Tabs): explicitly forbids embedded WebViews per Google OAuth native-app policy (`SOURCES.csv` line 80).
  - **Secure Storage & Multi-Account Isolation:** `flutter_secure_storage` backed by Android Keystore; full state/cache reset on account switch (`social-app` `<Fragment key={did}>` pattern).
  - **Confidential Vault Protection (`REC-10` / `MF-122`):** Enforce native Android `WindowManager.LayoutParams.FLAG_SECURE` (`flutter_windowmanager` / Kotlin `MethodChannel`) on all Studio Vault document preview, watermarked image, and assessment room routes (`SOURCES.csv` line 81) + live `preview_token` verification.
  - **Play Integrity & Device Attestation:** Play Integrity API warmup on signup/sensitive ops (`social-app` pattern), zero biometric attendance (`ADR-019`).
- **Native Android Features (ported conceptually from `social-app-main` & `mattermost-master`):**
  - **FCM Push Channels:** Separate Android notification channels (`hiring_offers`, `vault_security`, `messages`, `activity`, `moderation`) with deep-link routing (`manfund://` + HTTPS App Links via `/.well-known/assetlinks.json`).
  - **Share Target & Media:** Android `ACTION_SEND` / `ACTION_SEND_MULTIPLE` intent receiver into composer/portfolio draft; client-side JPEG/WebP compression + ALT-text prompt; chunked upload client.
  - **Offline Drafts & Accessibility:** Local encrypted/SQLite draft queue for production notes/autosaves; TalkBack `Semantics` + WCAG contrast + `intl` (`en`, `hi`, `te`, `ta`).
  - **Verification (`MASTER.md:287`):** Unit/widget tests, integration tests against local API, and **mandatory physical Android hardware verification** (including `FLAG_SECURE` screenshot-block check & Custom Tabs PKCE).

### 8.3 Phase 3 — Full Production Web Frontend (`apps/web/`, Next.js 16 + React 19)
**Entry Gate:** Phase 1 and Phase 2 exit gates pass.
- **Architecture & Capabilities:**
  - Upgrade all 34+ Next.js App Router pages to full production responsive UX (Desktop + Mobile Web) using generated OpenAPI TypeScript clients + TanStack Query (cache keyed strictly by `accountId`) + `BroadcastChannel` multi-tab session/account sync (`social-app` pattern) + Realtime WS/SSE store (`mattermost`/`mastodon` pattern).
  - **Creator & Production Consoles:** Rich long-form/thread/poll/ALT-text composer, drag-and-drop Studio Vault folder & watermarked preview viewer, interactive DAG task board, production lookbook & EPK exporter, starter packs & curated collections, user custom filters (`warn`/`blur`/`hide`) & labeler preferences.
  - **Quality & Accessibility Gates:** `axe-core` WCAG 2.2 AA (`1280x800` & `375x812`), full multilingual i18n (`en`, `hi`, `te`, `ta`, etc.), CSP strictness, Playwright full-journey E2E suite.

---

## 9. Verification Gates & `AGENTS.md` Execution Protocol

1. **Per-Slice `AGENTS.md` Loop:**
   - Check `git status` and diff before edits; preserve user work.
   - Pick **one ready, reversible slice**; record its `MF-*` ID and next test before writing code.
   - Test **happy path + authorization boundary (401/403/cross-account/self-approval denial) + failure path** (rollback/overlap/rate-limit/kill-switch).
   - Keep synthetic (`manfund_synthetic`, `@example.invalid`) and live data strictly separate; never touch/reset/reseed `C:\Users\Admin\AppData\Local\MAN-FUND\local-db` (use backup-first `.\tools\setup-local-reviewer.ps1 -UpgradeOnly` only when intentionally upgrading).
   - After every slice, update `TESTS.csv` (`PASS`/`FAIL`/`BLOCKED`/`NOT RUN` with exact commands), `FEATURE_TRACKER.csv`, `REUSE.csv`, `DEVELOPER_NOTES.md`, and `SESSION_HANDOFF.md`.
2. **Mandatory Pinning & Verification Commands (PowerShell 5.1):**
   ```powershell
   $env:Path = "C:\ProgramData\nvm\v26.15.1;$env:Path"
   $env:PG_BIN = 'C:\Program Files\PostgreSQL\19\bin'
   $env:STUDIO_PYTHON = 'C:\Users\Admin\AppData\Local\Programs\Python\Python314\python.exe'
   $env:COREPACK_ENABLE_NETWORK = '0'

   node tools/audit-schema.mjs
   pnpm verify:b021
   node --test --test-concurrency=1 db/l1-credits-orgs.integration.mjs db/l2-marketplace.integration.mjs db/l3-prodops.integration.mjs db/l4-community.integration.mjs db/l5-events-catalog.integration.mjs
   $env:WRITE_EVIDENCE = '1'; node db/docker-parity.mjs
   pnpm security:scan; node tools/check-asvs.mjs --release
   node tools/check-tracker.mjs; node tools/check-handoff.mjs; git diff --check
   ```
