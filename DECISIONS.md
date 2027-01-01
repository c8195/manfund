# What changes after the comparison
**Build the verified hire first.** The earlier report defines when the product has delivered value. The team blueprint supplies stable IDs, operational discipline and a broader roadmap. Combining them requires moving several Vault and trust tasks ahead of social features, Android and resource listings.
| Decision | Earlier report and team delta | Working resolution |
|---|---|---|
| Pilot | Earlier 50–100 people across 5–10 productions. Team 200–300 registrations and 10–30 users at once. | Invite the smaller cohort. Use 300 synthetic accounts for capacity. Hyderabad and age 18+ are team pilot proposals, with an all-format, all-department model. |
| Outcome | Earlier 60% verified hiring. Team 30 listings, 10 applications and 5 outcomes. | Keep the 60% rule. Display team counts as secondary demo targets. A collaboration counts as a verified hire only after all eight steps. |
| Enrollment | Team step-up phone and risk-based identity. Earlier verified email and phone. | Require both contacts at registration. Keep three application proof routes, higher assurance for publication and offer, and later risk-triggered renewal. |
| Hiring | Team phases place some offers and onboarding before workspace controls. | Advertise without a Vault. Verify the project first. Require a ready Vault before issue. Accept terms outside it, then open restricted onboarding. |
| Protection | Team Vault Lite covers access, marking and audit. Earlier requires lockdown for confidential operations. | Lite limits optional functions. Confidential material still requires approved client proof. A separate assessment room never confers membership. |
| Technology | Earlier Django and HTMX. Team Next.js and NestJS. | Recommend the team TypeScript stack with a PostgreSQL core. Retain Python as a fallback only if a measured spike changes the decision. |
| Devices | Team Android in six months. Earlier mobile and desktop web. | Deliver routine onboarding on both web form factors. Test actual phones. Start Flutter only after the web release gates hold. |
| Credits | Team badges and completed credits. Founder deferred credits. | Save work and assignment receipts. Leave badges, public credits, points, rewards and their economics deferred pending policy. |
| Time and money | Team 24-week ambition. Earlier observation period undecided and ₹0 target. | Use exit criteria over dates. No paid commitment. The pilot measurement window remains open. |

# Decision register
These are working recommendations. T464 reports general planning approval with a numbering error. No named license, security, identity or budget clearance follows from that note. Record a changed decision with author, date, evidence and affected tests.
| ID | Team proposal | Recommended disposition |
|---|---|---|
| ADR-001 | Creative-professional-first, film-fan mini-surface later | Keep creator hiring first. Delay fan features until moderation capacity is measured. |
| ADR-002 | One identity and multi-role persona memberships | One account, scoped roles. Never infer privileges from the selected persona. |
| ADR-003 | Modular monolith, not microservices | Adopt one application boundary. Split processes for isolated work. |
| ADR-004 | NestJS/TypeScript with hexagonal module interiors | Trial a typed API. Change only after comparing operational cost and test coverage. |
| ADR-005 | PostgreSQL/Prisma and migrations | Make SQL review part of acceptance, including policies and partial indexes. |
| ADR-006 | REST + OpenAPI and generated clients | Use /api/v1 and generate clients. The identity-provider reference at T464 belongs to ADR-008. |
| ADR-007 | Next.js web and Flutter Android | Deliver responsive web first. Native Android is conditional on parity and support. |
| ADR-008 | OIDC provider adapter, external identity source | Keep the vendor open. Compare Keycloak, ZITADEL and SuperTokens against common cases. |
| ADR-009 | Postgres full-text search initially | Test public-only search and multilingual aliases before running another index. |
| ADR-010 | R2/S3-compatible private storage via adapter | Use private storage through a port. No public signed links to confidential originals. |
| ADR-011 | Studio Vault Lite in six months | Keep all eight steps and confidential-client checks. Cut optional boards and reports. |
| ADR-012 | No client custody / escrow / investment in beta | Exclude runtime finance, escrow and investment code from this pilot. |
| ADR-013 | Risk-based verification, not blanket KYC | Retain mandatory contact and high-assurance gates. Risk controls decide repeat checks. |
| ADR-014 | Age 18+ beta | Use adult invitations for the proposed pilot and review age assurance before real intake. |
| ADR-015 | Invite-only 200–300 registered beta | Reserve 300 as synthetic capacity, then review expansion after the 50–100 pilot. |
| ADR-016 | Least-privilege contacts and no mandatory public phone | Keep phone private even after contact verification. Require specific consent. |
| ADR-017 | App and production phase names explicitly distinct | Use B for engineering waves, MF for features and named stages for film production. |
| ADR-018 | No automatic irreversible bans from content classifiers | Keep automated holds reversible with explanation and independent appeal. |
| ADR-019 | No mandated fingerprint/selfie attendance collection | No attendance biometrics. The separate ID check still requires live matching. |
| ADR-020 | No video hosting for initial mass feed | Keep large public video out. Allow bounded approved previews only. |

## Changes
2026-12-21 B06 phase 1–3 implementation uses the existing independently assigned officer plus fresh MFA as the trusted qualification issuer route. Education, identity and reusable craft assessments remain separate kinds. Qualification verification needs a source reference and expiry, and revocation is effective for future submissions. Opening plans are append-only and copied to application agreements, including deadlines. Existing applicants retain legacy snapshots until an owner explicitly migrates with notice. Recovery-code authentication revokes earlier application sessions and drops inherited OTP elevation. These are local implementation decisions under the approved scope, with live provider and production acceptance still unverified.
Append accepted changes with reviewer, date, rationale, affected IDs and superseded decision.

B04 local claim review uses narrowly scoped identity and organizational claims with expiry and withdrawal. Credit systems, rewards, public achievement badges and financial assurances stay deferred. Reviewer authority requires an explicit assignment, active grant and session-bound MFA. No default reviewer is provisioned.


2026-12-20T10:59:59.573109+00:00 B05: review access is a scoped user permission with current MFA, not a global administrator role. Use /reviews and /reviews/profile. Preserve independent verification, self-review prohibition and legacy API compatibility. Studio Vault is not a precondition. No implicit permission grants.

2026-12-20T13:35:00Z DEF-004 (B05 reviewer queue scoping): Working local default enforces timed `'opportunities'` capability grant + active non-revoked MFA (`m.revoked_at IS NULL`) + non-self prohibition + `LIMIT 200` on `mf_opportunities.b05_admin` `LIST`. Moving project/task review queues to per-case `officer_grant` assignment (matching `mf_profile.review_badge`) remains a required human approval gate before live intake.

2026-12-20T13:35:00Z 0020_audit_hardening.sql: Additive local hardening migration verified on disposable PG 19 and Docker `postgres:19` (`DEF-001` revoked MFA check, `DEF-002` required `expectedVersion`, `DEF-003` scoped `attempt` RLS + immutable trigger, `DEF-013` `submit_appeal`). Human sign-off required before applying to any shared or production database.

2026-12-20T13:45:00Z Human Sign-Off & B06 Authorization (Founder / User request): Approved and committed `c1b7978-wt-final-hardening` (incl. `0020_audit_hardening.sql` and `DEF-004` working policy: timed `'opportunities'` capability grant + active non-revoked MFA + non-self + `LIMIT 200` on `b05_admin` `LIST`; per-case `officer_grant` assignment deferred until live intake review). Explicitly authorized **`B06`** local implementation (applications, interview plans, review, owner-only Vault creation, step-up & notification settings; live services and `B07`–`B09` remain closed).

2026-12-28T01:30:00Z Local Portfolio Sandbox Mode for Gated Features (User request): Authorized additive local sandbox/mock implementations (`0053_sandbox_gated_features.sql`, `packages/sandbox/`, `openapi/sandbox.json`, `/sandbox` Web UI) covering `ADR-012` (escrow, ticketing, GST invoices/payouts, sponsors, investment waterfall), `ADR-019` (QR check-in + opt-in mock biometric SHA-256 token), `ADR-020` (bounded video preview + mock HLS `.m3u8` transcoder), `federation_gate` (local ActivityPub simulator + R06 Tombstone withdrawal + FASP mock), `MF-069`–`MF-077`/`MF-099` (mock licensed catalog ingest & takedown), and `B09` (sandbox pilot enrollment toggle). Zero real money, real biometrics, paid/external APIs, or live public intake are enabled; existing production `CHECK (... = false)` guards and `createFutureDisabledPorts()` remain strictly CLOSED. Milestone M5 not started.
